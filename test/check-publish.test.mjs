// AUTHORED-BY Claude Opus 5.6
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { assetEntryPoints, EXCEPTIONS, problemsOf } from "../scripts/check-publish.mjs";

const script = join(import.meta.dirname, "..", "scripts", "check-publish.mjs");
const good = {
  ".": { types: "./dist/index.d.ts", import: "./dist/index.js", default: "./dist/index.js" },
  "./theme.css": "./dist/theme.css",
};

/** Runs the script on a workspace with one package per entry, `exports` by directory name. */
function runOn(packages, args = []) {
  const root = mkdtempSync(join(tmpdir(), "check-publish-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, manifest] of Object.entries(packages)) {
    const directory = join(root, "packages", name);
    mkdirSync(join(directory, "dist"), { recursive: true });
    writeFileSync(join(directory, "dist", "index.js"), "export const one = 1;\n");
    writeFileSync(join(directory, "dist", "index.d.ts"), "export declare const one: number;\n");
    writeFileSync(join(directory, "dist", "theme.css"), "body { margin: 0 }\n");
    writeFileSync(
      join(directory, "package.json"),
      JSON.stringify({
        name: `@fixture/${name}`,
        version: "1.0.0",
        type: "module",
        license: "MIT",
        files: ["dist"],
        exports: good,
        ...manifest,
      }),
    );
  }
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, "--root", root, ...args],
    { encoding: "utf8" },
  );
  return { status, output: `${stdout}${stderr}` };
}

describe("check-publish", () => {
  it("accepts a sound package, its stylesheet included, and passes over private ones", () => {
    const { status, output } = runOn({
      sound: {},
      hidden: { private: true, exports: { ".": "./dist/missing.js" } },
    });
    expect(output).toContain("Publish check passed (1 packages).");
    expect(output).not.toContain("hidden");
    expect(status).toBe(0);
  }, 60_000);

  it("reports what publint and attw each find, and goes on to the other packages", () => {
    const { status, output } = runOn({
      // The types condition after the code condition is never reached.
      "late-types": {
        exports: { ".": { default: "./dist/index.js", types: "./dist/index.d.ts" } },
      },
      untyped: { exports: { ".": "./dist/index.js", "./other": "./dist/other.js" } },
      sound: {},
    });
    expect(status).toBe(1);
    expect(output).toContain("packages/late-types: publint failed");
    expect(output).toContain("packages/untyped: publint failed");
    expect(output).toMatch(/\] sound: ok/);
  }, 60_000);

  it("reports a package whose types cannot be found", () => {
    const { status, output } = runOn({
      broken: { exports: { ".": "./dist/index.js", "./sub": { import: "./dist/theme.js" } } },
    });
    expect(status).toBe(1);
    expect(output).toContain("packages/broken: attw failed");
  }, 60_000);

  it("rejects a name that is not a publishable package", () => {
    const { status, output } = runOn({ sound: {} }, ["sund"]);
    expect(status).toBe(1);
    expect(output).toContain("Not a publishable package: sund");
  });

  it("lists asset entry points and expands patterns against the packed files", () => {
    expect(
      assetEntryPoints(
        {
          ".": good["."],
          "./theme.css": "./dist/theme.css",
          "./shapes/*": { default: "./shapes/*" },
          "./code/*": "./dist/*.js",
          "./gone": null,
        },
        ["./shapes/task.ttl", "./shapes/helper.js", "./dist/index.js"],
      ),
    ).toEqual(["./theme.css", "./shapes/task.ttl"]);
    expect(assetEntryPoints("./dist/index.js", [])).toEqual([]);
    expect(assetEntryPoints({ import: "./dist/index.css" }, [])).toEqual([]);
  });

  it("honours an exception for its own tool only, and fails one that is no longer needed", () => {
    const exceptions = { demo: { attw: "nothing to import" } };
    expect(problemsOf("demo", { publint: undefined, attw: "bad" }, exceptions)).toEqual([]);
    expect(problemsOf("demo", { publint: "bad", attw: "bad" }, exceptions)).toHaveLength(1);
    expect(problemsOf("demo", { pack: "bad" }, exceptions)).toHaveLength(1);
    expect(problemsOf("demo", { publint: undefined, attw: undefined }, exceptions)).toEqual([
      expect.stringContaining("remove its exception"),
    ]);
  });

  it("gives every exception a reason, for a package that is still published", () => {
    for (const [name, tools] of Object.entries(EXCEPTIONS)) {
      const manifest = JSON.parse(
        readFileSync(join(import.meta.dirname, "..", "packages", name, "package.json"), "utf8"),
      );
      expect(manifest.private).not.toBe(true);
      for (const reason of Object.values(tools)) expect(reason.length).toBeGreaterThan(20);
    }
  });
});
