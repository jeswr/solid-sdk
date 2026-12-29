// AUTHORED-BY Claude Opus 5.5
// Which workspace packages the Suite's unit tests may load as plain Node modules.
//
// Vitest transforms every file it inlines, and it inlines a workspace package's dist/ by
// default because the pnpm symlink resolves outside node_modules. Transforming those
// dists is most of the Suite's import time, so a package is externalized (loaded by
// Node directly) unless a test needs Vitest to see inside it. A package stays inlined if
// - a test mocks it or any of its subpaths (`vi.mock`/`vi.doMock`);
// - a test spies on its module namespace (`vi.spyOn` on `import * as`/`await import`),
//   which only works on a module Vitest loaded;
// - a test mocks a Node builtin (`vi.mock("node:...")`), imports the package directly
//   or through other workspace packages, and the package's source names that builtin;
// - it depends on a package that stays inlined, or on any module a test mocks (npm
//   modules such as react included), since Node's own imports never see a Vitest mock.
// The last rule keeps the inlined set closed upward: no external package imports an
// inlined one, so no package loads as two module instances (one native, one inlined).
// The set is computed from the test sources on every run.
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

/** The package a bare specifier names: `@scope/name` or `name`. */
const packageName = (specifier: string) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

interface WorkspacePackage {
  readonly directory: string;
  readonly dependencies: readonly string[];
}

function workspacePackages(packagesDir: string): Map<string, WorkspacePackage> {
  const packages = new Map<string, WorkspacePackage>();
  for (const directory of readdirSync(packagesDir)) {
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(readFileSync(join(packagesDir, directory, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const dependencies = ["dependencies", "peerDependencies", "optionalDependencies"].flatMap(
      (field) => Object.keys((manifest[field] as Record<string, string> | undefined) ?? {}),
    );
    packages.set(String(manifest.name), { directory: join(packagesDir, directory), dependencies });
  }
  return packages;
}

/** Whether any source file of the package names the builtin (`node:crypto` or `crypto`). */
function namesBuiltin(directory: string, builtin: string): boolean {
  const bare = builtin.slice("node:".length);
  const pattern = new RegExp(`["'](?:node:)?${bare.replace(/[/.]/g, "\\$&")}["']`);
  for (const sub of ["src", "dist"]) {
    let sources: string[];
    try {
      sources = files(join(directory, sub));
    } catch {
      continue;
    }
    if (sources.some((file) => pattern.test(readFileSync(file, "utf8")))) return true;
  }
  return false;
}

/** Workspace package names (`@jeswr/...`) whose dist/ the tests must inline. */
export function inlinedWorkspacePackages(app: string, packagesDir: string): Set<string> {
  const packages = workspacePackages(packagesDir);
  const inlined = new Set<string>(["@jeswr/y-solid"]);
  const mocked = new Set<string>();
  const builtinMocks: { builtins: string[]; imported: string[] }[] = [];
  for (const file of files(join(app, "test"))) {
    const text = readFileSync(file, "utf8");
    const mocks = [...text.matchAll(/vi\.(?:mock|doMock)\(\s*["']([^"'.][^"']*)["']/g)].map(
      ([, specifier]) => specifier as string,
    );
    for (const specifier of mocks)
      if (!specifier.startsWith("node:")) mocked.add(packageName(specifier));
    // A namespace bound by `import * as name` or `const name = await import(...)` and
    // then spied on.
    for (const [, binding, specifier] of [
      ...text.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s+["'](@jeswr\/[^"']+)["']/g),
      ...text.matchAll(/(\w+)\s*=\s*await\s+import\(\s*["'](@jeswr\/[^"']+)["']\s*\)/g),
    ])
      if (new RegExp(`vi\\.spyOn\\(\\s*${binding}\\s*,`).test(text))
        inlined.add(packageName(specifier as string));
    const builtins = mocks.filter((specifier) => specifier.startsWith("node:"));
    if (builtins.length)
      builtinMocks.push({
        builtins,
        imported: [
          ...text.matchAll(/from\s+["'](@jeswr\/[^"']+)["']/g),
          ...text.matchAll(/import\(\s*["'](@jeswr\/[^"']+)["']\s*\)/g),
        ].map(([, specifier]) => packageName(specifier as string)),
      });
  }
  for (const name of mocked) if (packages.has(name)) inlined.add(name);
  // A test that mocks a builtin needs every package it reaches that uses the builtin.
  for (const { builtins, imported } of builtinMocks) {
    const visited = new Set<string>();
    for (const queue = [...imported]; queue.length; ) {
      const name = queue.pop() as string;
      const entry = packages.get(name);
      if (!entry || visited.has(name)) continue;
      visited.add(name);
      if (builtins.some((builtin) => namesBuiltin(entry.directory, builtin))) inlined.add(name);
      queue.push(...entry.dependencies);
    }
  }
  // Close upward, to a fixed point.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, { dependencies }] of packages)
      if (!inlined.has(name) && dependencies.some((dep) => mocked.has(dep) || inlined.has(dep))) {
        inlined.add(name);
        changed = true;
      }
  }
  return inlined;
}

/** Patterns for the dist/ files of every workspace package the tests may externalize. */
export function externalWorkspaceDists(app: string, packagesDir: string): RegExp[] {
  const inlined = inlinedWorkspacePackages(app, packagesDir);
  return [...workspacePackages(packagesDir)]
    .filter(([name]) => !inlined.has(name))
    .map(([, { directory }]) => {
      const base = directory.split(/[\\/]/).pop() as string;
      return new RegExp(`/packages/${base}/dist/`);
    });
}
