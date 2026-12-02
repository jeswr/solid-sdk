// AUTHORED-BY Claude Opus 5.5
// Which workspace packages the Suite's unit tests may load as plain Node modules.
//
// Vitest transforms every file it inlines, and it inlines a workspace package's dist/ by
// default because the pnpm symlink resolves outside node_modules. Transforming those
// dists is most of the Suite's import time, so a package is externalized (loaded by
// Node directly) unless a test needs Vitest to see inside it:
// - a test mocks it (`vi.mock`/`vi.doMock`) or anything it depends on, since Node's own
//   imports from an external package never see a Vitest mock;
// - a test spies on its module namespace (`vi.spyOn` on `import * as`/`await import`),
//   which only works on a module Vitest loaded;
// - a test mocks a Node builtin (`vi.mock("node:...")`) and imports it, directly or
//   through another workspace package.
// Anything that depends on an inlined package is inlined too, so one module instance
// serves both. The set is computed from the test sources on every run.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;

function files(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return SOURCE.test(name) ? [path] : [];
  });
}

const packageName = (specifier: string) => specifier.split("/").slice(0, 2).join("/");

/** Workspace package names (`@jeswr/...`) whose dist/ the tests must inline. */
export function inlinedWorkspacePackages(app: string, packagesDir: string): Set<string> {
  const dependencies = new Map<string, string[]>();
  for (const directory of readdirSync(packagesDir)) {
    let manifest: Record<string, Record<string, string> | string | undefined>;
    try {
      manifest = JSON.parse(readFileSync(join(packagesDir, directory, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const names = ["dependencies", "peerDependencies", "optionalDependencies"].flatMap((field) =>
      Object.keys((manifest[field] as Record<string, string> | undefined) ?? {}),
    );
    dependencies.set(String(manifest.name), names);
  }
  const reached = new Set<string>(["@jeswr/y-solid"]);
  const mocked = new Set<string>();
  const builtinMockers: string[] = [];
  for (const file of files(join(app, "test"))) {
    const text = readFileSync(file, "utf8");
    for (const [, specifier] of text.matchAll(/vi\.(?:mock|doMock)\(\s*["'](@jeswr\/[^"']+)["']/g))
      mocked.add(packageName(specifier as string));
    const imported = [
      ...text.matchAll(/from\s+["'](@jeswr\/[^"']+)["']/g),
      ...text.matchAll(/import\(\s*["'](@jeswr\/[^"']+)["']\s*\)/g),
    ].map(([, specifier]) => packageName(specifier as string));
    // A namespace bound by `import * as name` or `const name = await import(...)` and
    // then spied on.
    for (const [, binding, specifier] of [
      ...text.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s+["'](@jeswr\/[^"']+)["']/g),
      ...text.matchAll(/(\w+)\s*=\s*await\s+import\(\s*["'](@jeswr\/[^"']+)["']\s*\)/g),
    ])
      if (new RegExp(`vi\\.spyOn\\(\\s*${binding}\\s*,`).test(text))
        reached.add(packageName(specifier as string));
    if (/vi\.(?:mock|doMock)\(\s*["']node:/.test(text)) builtinMockers.push(...imported);
  }
  // A package that reaches a mocked or inlined package is inlined, to a fixed point.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, names] of dependencies)
      if (!reached.has(name) && names.some((dep) => mocked.has(dep) || reached.has(dep))) {
        reached.add(name);
        changed = true;
      }
  }
  // With a mocked builtin, the imported packages and everything they depend on. These
  // need no upward closure: only the builtin is mocked, not a workspace module.
  const inlined = new Set(reached);
  const visited = new Set<string>();
  for (const queue = [...builtinMockers]; queue.length; ) {
    const name = queue.pop() as string;
    if (visited.has(name)) continue;
    visited.add(name);
    inlined.add(name);
    queue.push(...(dependencies.get(name) ?? []));
  }
  return inlined;
}

/** Patterns for the dist/ files of every workspace package the tests may externalize. */
export function externalWorkspaceDists(app: string, packagesDir: string): RegExp[] {
  const inlined = inlinedWorkspacePackages(app, packagesDir);
  return readdirSync(packagesDir).flatMap((directory) => {
    try {
      const { name } = JSON.parse(
        readFileSync(join(packagesDir, directory, "package.json"), "utf8"),
      ) as { name: string };
      return inlined.has(name) ? [] : [new RegExp(`/packages/${directory}/dist/`)];
    } catch {
      return [];
    }
  });
}
