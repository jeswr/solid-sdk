// AUTHORED-BY Claude Opus 5.6
/**
 * Next.js loads the generated next.config.ts through require(). A framework package whose
 * exports offer only the "import" condition cannot be resolved that way, so `pnpm build`
 * failed with ERR_PACKAGE_PATH_NOT_EXPORTED in a fresh project. Every entry point of every
 * package the generated repo installs from this workspace must also carry a "default".
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

interface Manifest {
  exports?: Record<string, string | Record<string, unknown>>;
  dependencies?: Record<string, string>;
}

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = resolve(pkgRoot, "..");
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Manifest;

const FRAMEWORK_ROOTS = [
  "@jeswr/solid-showcase",
  "@jeswr/solid-showcase-kit",
  "@jeswr/solid-pod-guard",
  "@jeswr/synthetic-rdf",
  "@jeswr/solid-seed",
];

const packages = new Map<string, Manifest>();
const queue = [...FRAMEWORK_ROOTS];
for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
  if (packages.has(name)) continue;
  const manifest = readJson(join(packagesDir, name.replace("@jeswr/", ""), "package.json"));
  packages.set(name, manifest);
  for (const [dep, range] of Object.entries(manifest.dependencies ?? {})) {
    if (range.startsWith("workspace:")) queue.push(dep);
  }
}

test.each([...packages])("%s: every entry point has a default condition", (_name, manifest) => {
  const entries = Object.entries(manifest.exports ?? {});
  expect(entries.length).toBeGreaterThan(0);
  for (const [subpath, target] of entries) {
    if (typeof target === "string") continue;
    expect(Object.keys(target).at(-1), subpath).toBe("default");
  }
});

test("require() resolves what the generated next.config.ts imports", () => {
  const config = readFileSync(join(pkgRoot, "template/apps/tour/next.config.ts"), "utf8");
  const imported = [...config.matchAll(/from "(@jeswr\/[^"]+)"/g)].map(
    (match) => match[1] as string,
  );
  expect(imported).toEqual(["@jeswr/solid-showcase", "@jeswr/solid-showcase/next"]);
  const require = createRequire(import.meta.url);
  for (const specifier of imported) expect(() => require.resolve(specifier)).not.toThrow();
});
