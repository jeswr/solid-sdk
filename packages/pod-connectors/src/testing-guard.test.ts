// AUTHORED-BY Claude Fable 5.2
/**
 * Bead sst-ggoj: `./testing` exports `ownerOnlyFixtureChecks`, a privacy verifier that always
 * answers true. It exists for fixtures only. This guard fails when any production source file,
 * or any export path other than `./testing`, reaches it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const PACKAGE = resolve(SRC, "..");
/** The test-double modules. Nothing else in `src/` may import them. */
const TEST_SUPPORT = new Set(["core/testing.ts", "core/storage-testing.ts"]);
const TESTING = "core/testing.ts";

function productionSources(directory = SRC): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith("__") ? [] : productionSources(path);
    return /\.(?:ts|tsx|mts|js|mjs)$/.test(entry.name) && !/\.test\.[a-z]+$/.test(entry.name)
      ? [relative(SRC, path).replaceAll("\\", "/")]
      : [];
  });
}

/** Every module specifier of a static or dynamic import, re-export or `import type`. */
function specifiers(source: string): string[] {
  return [
    ...source.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'`])([^"'`\n]+)\1/g,
    ),
  ].map((match) => match[2] as string);
}

/** The `src/`-relative file a specifier names, for relative and self-referencing imports. */
function target(file: string, specifier: string): string | undefined {
  const self = /^@jeswr\/pod-connectors(?:\/(.*))?$/.exec(specifier);
  if (self) return self[1] === "testing" ? TESTING : `${self[1] ?? "index"}.ts`;
  if (!specifier.startsWith(".")) return undefined;
  return relative(SRC, resolve(SRC, dirname(file), specifier))
    .replaceAll("\\", "/")
    .replace(/\.(?:js|mjs)$/, ".ts");
}

function importers(files: readonly string[], read: (file: string) => string): string[] {
  return files.filter(
    (file) =>
      !TEST_SUPPORT.has(file) &&
      specifiers(read(file)).some((specifier) => {
        const found = target(file, specifier);
        return found !== undefined && TEST_SUPPORT.has(found);
      }),
  );
}

const read = (file: string) => readFileSync(join(SRC, file), "utf8");

describe("the always-true fixture verifier stays out of production code", () => {
  const files = productionSources();

  it("still guards the module that defines it", () => {
    expect(files.length).toBeGreaterThan(200);
    for (const file of TEST_SUPPORT) expect(files).toContain(file);
    expect(read(TESTING)).toMatch(
      /export const ownerOnlyFixtureChecks = \{\s*verifyPrivateDestination: async \(\) => true,/,
    );
  });

  it("is imported by no production source file", () => {
    expect(importers(files, read)).toEqual([]);
    // No copy, alias or re-export of the verifier outside its own module.
    expect(
      files.filter((file) => file !== TESTING && read(file).includes("ownerOnlyFixtureChecks")),
    ).toEqual([]);
  });

  it("recognises every import form, so the scan cannot pass by missing one", () => {
    const sources: Record<string, string> = {
      "a/static.ts": 'import { ownerOnlyFixtureChecks } from "../core/testing.js";',
      "a/type.ts": 'import type { MemoryPod } from "../core/testing.js";',
      "a/reexport.ts": 'export * from "../core/testing.js";',
      "a/dynamic.ts": 'const checks = await import("../core/testing.js");',
      "a/side-effect.ts": "import '../core/storage-testing.js';",
      "a/self.ts": 'import { testPodWriter } from "@jeswr/pod-connectors/testing";',
      "a/self-core.ts": 'export { x } from "@jeswr/pod-connectors/core/testing";',
      "core/sibling.ts": 'import { createMemoryPod } from "./testing.js";',
      "a/clean.ts": 'import { runImport } from "../core/import-runner.js";\nimport "vitest";',
      "core/testing.ts": 'import { storageMemoryPod } from "./storage-testing.js";',
    };
    expect(importers(Object.keys(sources), (file) => sources[file] as string)).toEqual([
      "a/static.ts",
      "a/type.ts",
      "a/reexport.ts",
      "a/dynamic.ts",
      "a/side-effect.ts",
      "a/self.ts",
      "a/self-core.ts",
      "core/sibling.ts",
    ]);
  });

  it("is reachable only through the ./testing export path", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as {
      exports: Record<string, Record<string, string>>;
      bin: Record<string, string>;
    };
    const support = [...TEST_SUPPORT].map((file) => file.replace(/\.ts$/, ""));
    const exposing = Object.entries(manifest.exports)
      .filter(([, conditions]) =>
        Object.values(conditions).some((path) =>
          support.some((module) => path.replace(/\.d\.ts$|\.js$/, "") === `./dist/${module}`),
        ),
      )
      .map(([name]) => name);
    expect(exposing).toEqual(["./testing"]);
    expect(Object.values(manifest.bin).some((path) => /testing/.test(path))).toBe(false);
  });
});
