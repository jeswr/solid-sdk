// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { blockIds, closing, opening, placeBlock } from "../src/blocks.ts";
import { openContext } from "../src/context.ts";
import { printIds } from "../src/ids.ts";
import type { Finding, Part } from "../src/model.ts";
import { FORMAL, SPECS } from "../src/names.ts";
import { allParts } from "../src/parts.ts";
import { inspect } from "../src/run.ts";

const parts = await allParts();
const only = (name: string) => parts.filter((part) => part.name === name);
const THREATS = `${FORMAL}/threats/threat-model.ttl`;

async function changed(name: string, path: string, before: string, after: string) {
  const text = openContext().read(path);
  expect(text).toContain(before);
  return inspect(only(name), openContext(undefined, { [path]: text.replace(before, after) }));
}

describe("the repository", () => {
  it("agrees with its RDF", async () => {
    const { findings, drift } = await inspect(parts, openContext());
    expect(findings).toEqual([]);
    expect([...drift.keys()]).toEqual([]);
  });
});

describe("the terms", () => {
  it.each([
    ["a term that nobody declared", "ans:waysToHold", "ans:waysToKeep"],
    ["a clause that no document prints", "c:UNS-19;", "c:UNS-1900;"],
    ["an assumption that nobody described", "assumption:ASM-1,", "assumption:ASM-22,"],
  ])("refuse %s", async (_, before, after) => {
    const { findings } = await changed("terms", THREATS, before, after);
    expect(findings.filter(({ what }) => what.endsWith("no graph describes"))).toHaveLength(1);
  });
});

describe("identifiers in a table", () => {
  it("give ranges of three or more, one family after another", () => {
    const ids = ["B-2", "A-10", "A-1", "A-2", "A-3", "A-9", "A-9a", "B-1"];
    expect(printIds(ids, ["A", "B"])).toBe("A-1 to A-3, A-9, A-9a, A-10; B-1, B-2");
    const known = ["A-1", "A-2", "A-2a", "A-3"];
    expect(printIds(["A-1", "A-2", "A-2a"], ["A"], known)).toBe("A-1 to A-2a");
    expect(printIds(["A-1", "A-2", "A-3"], ["A"], known)).toBe("A-1, A-2, A-3");
    expect(() => printIds(["C-1"], ["A", "B"])).toThrow("No order for C");
  });
});

describe("generated blocks", () => {
  const file = "x.md";
  const source = `before\n${opening("t")}\nold\n${closing("t")}\nafter\n`;

  it("replace only what stands between their markers", () => {
    expect(placeBlock(source, { file, id: "t", text: "new\nlines" })).toBe(
      source.replace("old", "new\nlines"),
    );
    expect(blockIds(source)).toEqual(["t"]);
  });

  it("need their markers, once", () => {
    expect(() => placeBlock("text", { file, id: "t", text: "" })).toThrow("has no block t");
    expect(() => placeBlock(source + source, { file, id: "t", text: "" })).toThrow("twice");
  });

  it("are reported when they are out of date, unknown or given twice", async () => {
    const path = `${SPECS}/99-test.md`;
    const context = openContext(undefined, { [path]: source });
    const give = (name: string, text: string): Part => ({
      name,
      run: () => ({ files: [{ file: "a.txt", text }], blocks: [{ file: path, id: "t", text }] }),
    });
    const none: Part = { name: "none", run: () => ({}) };
    // The documents of the repository have blocks too, and these parts fill none of them.
    const here = (findings: Finding[]) =>
      findings.filter(({ where, what }) => where === path || !what.startsWith("nothing"));
    const stale = await inspect([give("a", "new"), none], context);
    expect([...stale.drift.keys()].sort()).toEqual(["a.txt", path]);
    expect(here(stale.findings)).toEqual([]);
    const twice = await inspect([give("a", "new"), give("b", "new")], context);
    expect(here(twice.findings)).toEqual([{ where: "a.txt", what: "also written by b" }]);
    const unknown = await inspect([none, none], context);
    expect(here(unknown.findings)).toEqual([{ where: path, what: "nothing generates block t" }]);
  });

  it("are reported when a folder holds a file that nothing generates", async () => {
    const context = openContext(undefined, { "gen/old.txt": "" });
    const part: Part = { name: "a", run: () => ({ owns: ["gen"] }) };
    const { findings } = await inspect([part], context);
    expect(findings.map((finding) => finding.where)).toEqual(["gen/old.txt"]);
  });
});
