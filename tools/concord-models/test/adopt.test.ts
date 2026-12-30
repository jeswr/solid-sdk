// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adopt } from "../src/adopt.ts";

const original =
  "node node_modules/@jeswr/federation-codegen/dist/cli.js gen --ontology codegen/concord/ontology.ttl --shapes codegen/shapes.ttl --config codegen.config.json --out src/generated";
const replacement =
  "node node_modules/@jeswr/concord-models/src/cli.ts federation-codegen --out src/generated";

describe("moving one pinned package", () => {
  let dir: string;
  let file: string;
  const read = () => readFileSync(file, "utf8");
  const manifest = (codegen: string) =>
    JSON.stringify(
      {
        name: "example",
        scripts: { codegen, test: "vitest run" },
        devDependencies: {
          "@jeswr/concord-models": "workspace:*",
          "@jeswr/federation-codegen": "workspace:*",
        },
      },
      null,
      4,
    );
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "adopt model "));
    file = join(dir, "package.json");
    writeFileSync(file, manifest(original));
    mkdirSync(join(dir, "codegen"));
    writeFileSync(join(dir, "codegen/concord.json"), "{}");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    original,
    original.replace("concord/", "").replace("--config ", "--config codegen/"),
  ])("checks the bytes before changing only the script and runs the whole suite for %s", (script) => {
    writeFileSync(file, manifest(script));
    const run = vi.fn((cwd: string) => {
      expect(read()).toBe(manifest(cwd === dir ? replacement : script));
    });
    expect(adopt("/concord", dir, run)).toBe(true);
    expect(run.mock.calls).toEqual([
      [join("/concord", "packages/core"), ["run", "solid-model", "--package", dir, "--check"]],
      [dir, ["run", "lint"]],
      [dir, ["run", "typecheck"]],
      [dir, ["run", "test", "--maxWorkers=1"]],
    ]);
    expect(read()).toBe(manifest(replacement));
    expect(adopt("/concord", dir, run)).toBe(false);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("leaves the script alone when the bytes differ or another writer changed the file", () => {
    expect(() =>
      adopt("/concord", dir, () => {
        throw new Error("model.js differs");
      }),
    ).toThrow(/differs/);
    expect(read()).toBe(manifest(original));
    expect(() => adopt("/concord", dir, () => writeFileSync(file, "{}"))).toThrow(/changed/);
    expect(read()).toBe("{}");
  });

  it("undoes only its own change if a package test fails", () => {
    expect(() =>
      adopt("/concord", dir, (_cwd, args) => {
        if (args[1] === "test") {
          writeFileSync(file, read().replace("example", "another"));
          throw new Error("failed test");
        }
      }),
    ).toThrow(/failed test/);
    expect(read()).toBe(manifest(original).replace("example", "another"));
  });

  it("leaves custom scripts and packages without a Concord pin alone", () => {
    const run = vi.fn();
    writeFileSync(file, manifest(`${original} --update-lock`));
    expect(() => adopt("/concord", dir, run)).toThrow(/script/);
    writeFileSync(file, manifest(original));
    rmSync(join(dir, "codegen/concord.json"));
    expect(() => adopt("/concord", dir, run)).toThrow(/pin/);
    expect(run).not.toHaveBeenCalled();
  });
});
