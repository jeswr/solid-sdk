// AUTHORED-BY Claude Fable 5.2
/**
 * Bead sst-ggoj: `./testing` exports `ownerOnlyFixtureChecks`, a privacy verifier that always
 * answers true. It exists for fixtures only. This guard fails when any production source file
 * reaches it, or when the set of export paths that resolve to it (wildcard patterns included)
 * changes from the pinned one.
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

type ExportTarget = string | null | { readonly [condition: string]: ExportTarget };
type ExportMap = Record<string, ExportTarget>;

/** Every file a target can select, under any condition. */
function targets(target: ExportTarget | undefined): string[] {
  if (target === null || target === undefined) return [];
  return typeof target === "string" ? [target] : Object.values(target).flatMap(targets);
}

/**
 * The files `subpath` resolves to, following Node's package-exports rules: an exact key wins,
 * otherwise the single-`*` pattern key with the longest prefix (then the longest key). A null
 * target blocks the subpath.
 */
function resolveExport(exports: ExportMap, subpath: string): string[] {
  if (Object.hasOwn(exports, subpath) && !subpath.includes("*")) return targets(exports[subpath]);
  let best: { key: string; prefix: string; match: string } | undefined;
  for (const key of Object.keys(exports)) {
    const star = key.indexOf("*");
    if (star < 0 || star !== key.lastIndexOf("*")) continue;
    const prefix = key.slice(0, star);
    const suffix = key.slice(star + 1);
    if (
      subpath.length <= prefix.length + suffix.length ||
      !subpath.startsWith(prefix) ||
      !subpath.endsWith(suffix)
    )
      continue;
    if (
      best &&
      (best.prefix.length > prefix.length ||
        (best.prefix.length === prefix.length && best.key.length >= key.length))
    )
      continue;
    best = { key, prefix, match: subpath.slice(prefix.length, subpath.length - suffix.length) };
  }
  if (!best) return [];
  const { match } = best;
  return targets(exports[best.key]).map((path) => path.replaceAll("*", match));
}

/** Every export subpath that resolves to a test-double module, sorted. */
function exposures(exports: ExportMap): string[] {
  const files = [...TEST_SUPPORT].flatMap((file) => {
    const module = `./dist/${file.replace(/\.ts$/, "")}`;
    return [`${module}.js`, `${module}.d.ts`];
  });
  const candidates = new Set<string>();
  for (const [key, target] of Object.entries(exports))
    for (const pattern of targets(target)) {
      const star = pattern.indexOf("*");
      if (star < 0) {
        if (files.includes(pattern)) candidates.add(key);
        continue;
      }
      // Invert the pattern: the `*` value that makes this target name a test-double file.
      const prefix = pattern.slice(0, star);
      const suffix = pattern.slice(star + 1).replaceAll("*", "");
      for (const file of files)
        if (
          file.length > prefix.length + suffix.length &&
          file.startsWith(prefix) &&
          file.endsWith(suffix)
        )
          candidates.add(key.replace("*", file.slice(prefix.length, file.length - suffix.length)));
    }
  return [...candidates]
    .filter((subpath) => resolveExport(exports, subpath).some((path) => files.includes(path)))
    .sort();
}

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

  it("resolves export subpaths as Node does, wildcards and null targets included", () => {
    const exports = {
      ".": "./dist/index.js",
      "./testing": { types: "./dist/core/testing.d.ts", default: "./dist/core/testing.js" },
      "./core/blocked": null,
      "./core/*": { types: "./dist/core/*.d.ts", default: "./dist/core/*.js" },
      "./core/internal/*": null,
      "./nested/*": { node: { import: "./dist/n/*.mjs" }, default: "./dist/n/*.js" },
      "./assets/*.json": "./dist/assets/*.json",
    };
    expect(resolveExport(exports, "./testing")).toEqual([
      "./dist/core/testing.d.ts",
      "./dist/core/testing.js",
    ]);
    expect(resolveExport(exports, "./core/testing")).toEqual([
      "./dist/core/testing.d.ts",
      "./dist/core/testing.js",
    ]);
    // An exact null entry, and a longer null pattern, win over the shorter wildcard.
    expect(resolveExport(exports, "./core/blocked")).toEqual([]);
    expect(resolveExport(exports, "./core/internal/testing")).toEqual([]);
    expect(resolveExport(exports, "./nested/a")).toEqual(["./dist/n/a.mjs", "./dist/n/a.js"]);
    expect(resolveExport(exports, "./assets/a.json")).toEqual(["./dist/assets/a.json"]);
    expect(resolveExport(exports, "./assets/a.txt")).toEqual([]);
    expect(resolveExport(exports, "./missing")).toEqual([]);
    expect(resolveExport(exports, "./core/")).toEqual([]);
    expect(exposures(exports)).toEqual(["./core/storage-testing", "./core/testing", "./testing"]);
    // A null target removes exactly the path it names.
    expect(exposures({ ...exports, "./core/testing": null })).toEqual([
      "./core/storage-testing",
      "./testing",
    ]);
    expect(
      exposures({ ...exports, "./core/testing": null, "./core/storage-testing": null }),
    ).toEqual(["./testing"]);
    expect(exposures({ "./x/*": "./dist/*.js" })).toEqual([
      "./x/core/storage-testing",
      "./x/core/testing",
    ]);
  });

  it("is reachable only through ./testing and the ./core/testing path one app still uses", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as {
      exports: ExportMap;
      bin: Record<string, string>;
    };
    // `./core/*` would expose both test-double modules. `./core/storage-testing` is blocked by
    // a null target. `./core/testing` stays open only because
    // apps/pod-manager/src/lib/integrations/core/testing.ts re-exports it for that app's tests;
    // block it with `"./core/testing": null` once that file imports `./testing` instead.
    expect(exposures(manifest.exports)).toEqual(["./core/testing", "./testing"]);
    expect(resolveExport(manifest.exports, "./core/storage-testing")).toEqual([]);
    expect(manifest.exports["./core/storage-testing"]).toBeNull();
    expect(Object.values(manifest.bin).some((path) => /testing/.test(path))).toBe(false);
  });
});
