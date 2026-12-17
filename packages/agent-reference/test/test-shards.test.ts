// AUTHORED-BY Claude Opus 5.5
// The CI shard plan (scripts/test-shards.mjs): every test file runs on exactly one shard,
// every file that reads the regenerated artefacts runs on a shard that regenerates them,
// and a shard that does not regenerate them withholds them from its tests.
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  ARTEFACTS,
  generatedReaders,
  namesGenerated,
  parseShard,
  plan,
  readerModules,
  readsGenerated,
  regenerates,
  restoreGenerated,
  root,
  SUITES,
  suiteFiles,
  WITHHELD,
  withholdGenerated,
} from "../scripts/test-shards.mjs";

describe("readsGenerated", () => {
  it.each([
    "test/traces.test.ts",
    "test/labels.test.ts",
    "test/scenario-runs.test.ts",
    // Through test/helpers/state-corpus.ts and test/helpers/model-corpus.ts.
    "test/state-corpus-part-1.test.ts",
    "test/record-corpus.test.ts",
  ])("finds %s", (file) => {
    expect(readsGenerated(file)).toBe(true);
  });

  it.each([
    "test/confinement-part-1.test.ts",
    "test/configuration-matrix-part-1.test.ts",
    // It reads only the committed outlines, which are reviewed inputs and never withheld.
    "test/platform/scenarios.browser.test.ts",
  ])("passes over %s", (file) => {
    expect(readsGenerated(file)).toBe(false);
  });

  it("follows the helpers and scripts that read them", () => {
    expect(readerModules()).toEqual(
      expect.arrayContaining([
        "scripts/generate-traces.mjs",
        "scripts/run-scenarios.mjs",
        "test/helpers/state-corpus.ts",
        "test/helpers/model-corpus.ts",
      ]),
    );
  });

  it.each([
    ['join(root, "traces")', true],
    ["`traces/$" + "{name}`", true],
    ['new URL("../outlines/", import.meta.url)', false],
    ['"scenario-runs.json"', true],
    ['"scripts/run-scenarios.mjs"', true],
    ["result.traces", false],
    ["the traces of a run", false],
  ])("reads %s as naming an artefact: %s", (text, names) => {
    expect(namesGenerated(text)).toBe(names);
  });

  // The derivation follows test helpers and scripts but not package source; this keeps it
  // true that source names no artefact path. The one hit is a description string.
  it("finds no artefact path in package source", () => {
    const naming = globSync("src/**/*.ts", { cwd: root })
      .map((path) => path.split("\\").join("/"))
      .filter((path) => !path.endsWith(".test.ts"))
      .filter((path) => namesGenerated(readFileSync(join(root, path), "utf8")));
    expect(naming).toEqual(["src/profile/description.ts"]);
    expect(readFileSync(join(root, "src/profile/description.ts"), "utf8")).toMatch(
      /evidence: "scenario-runs\.json",/,
    );
  });
});

describe.each([1, 2, 3, 4, 6, 8])("with %i shards", (count) => {
  it("runs every file once and every reader on a regenerating shard", () => {
    const { shardOf, regenerating } = plan(count);
    const files = Object.keys(SUITES).flatMap((suite) => suiteFiles(suite as keyof typeof SUITES));
    expect(files.length).toBeGreaterThan(200);
    expect(new Set(files).size).toBe(files.length);
    expect([...shardOf.keys()].sort()).toEqual([...files].sort());
    for (const file of files) {
      const shard = shardOf.get(file) as number;
      expect(shard).toBeGreaterThanOrEqual(0);
      expect(shard).toBeLessThan(count);
      if (readsGenerated(file)) expect(shard, file).toBeLessThan(regenerating);
    }
    for (let index = 1; index <= count; index++)
      if (!regenerates({ index, count }))
        expect(generatedReaders({ index, count }), `shard ${index}`).toEqual([]);
  });
});

it("skips the regeneration on some of four shards", () => {
  expect([1, 2, 3, 4].filter((index) => !regenerates({ index, count: 4 })).length).toBeGreaterThan(
    0,
  );
});

it("parses shards", () => {
  expect(parseShard(undefined)).toBeUndefined();
  expect(parseShard("")).toBeUndefined();
  expect(parseShard("2/4")).toEqual({ index: 2, count: 4 });
  expect(() => parseShard("5/4")).toThrow();
  expect(() => parseShard("0/4")).toThrow();
  expect(() => parseShard("x")).toThrow();
});

describe("withholdGenerated", () => {
  function fixture(): string {
    const directory = mkdtempSync(join(tmpdir(), "withhold-"));
    mkdirSync(join(directory, ARTEFACTS[0] as string));
    writeFileSync(join(directory, ARTEFACTS[0] as string, "a.json"), "{}");
    writeFileSync(join(directory, ARTEFACTS[1] as string), "{}");
    mkdirSync(join(directory, "outlines"));
    return directory;
  }

  it("makes every artefact unreadable until restored", () => {
    const directory = fixture();
    try {
      const restore = withholdGenerated(directory);
      for (const name of ARTEFACTS) expect(existsSync(join(directory, name))).toBe(false);
      // Reviewed expectations stay readable: every configuration compares with them (H11).
      expect(existsSync(join(directory, "outlines"))).toBe(true);
      expect(() => readFileSync(join(directory, ARTEFACTS[0] as string, "a.json"))).toThrow(
        /ENOENT/,
      );
      restore();
      for (const name of ARTEFACTS) expect(existsSync(join(directory, name))).toBe(true);
      expect(existsSync(join(directory, WITHHELD))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("puts back what a killed run left withheld", () => {
    const directory = fixture();
    try {
      withholdGenerated(directory);
      restoreGenerated(directory);
      for (const name of ARTEFACTS) expect(existsSync(join(directory, name))).toBe(true);
      // Withholding twice in a row (no teardown between) still ends with one copy aside.
      withholdGenerated(directory);
      withholdGenerated(directory)();
      for (const name of ARTEFACTS) expect(existsSync(join(directory, name))).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
