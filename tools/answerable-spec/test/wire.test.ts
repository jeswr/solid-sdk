// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL, SPECS } from "../src/names.ts";
import wire from "../src/parts/wire.ts";
import { inspect } from "../src/run.ts";

const TEXT = `${SPECS}/05-model-and-wire.md`;
const RDF = `${FORMAL}/wire/05-model-and-wire.ttl`;

/** The lines of the document that are not what the RDF gives, after one change. */
async function drift(path?: string, before = "", after = "") {
  const changes: Record<string, string> = {};
  if (path) {
    const text = openContext().read(path);
    expect(text).toContain(before);
    changes[path] = text.replace(before, after);
  }
  const report = await inspect([wire], openContext(undefined, changes));
  expect(report.findings).toEqual([]);
  const today = (changes[TEXT] ?? openContext().read(TEXT)).split("\n");
  return (report.drift.get(TEXT) ?? "").split("\n").filter((line) => line && !today.includes(line));
}

describe("the tables of the wire format", () => {
  it("are what the document prints", async () => {
    const report = await inspect([wire], openContext());
    expect([report.findings, [...report.drift.keys()]]).toEqual([[], []]);
  });

  it.each([
    ["a number in the text", TEXT, "| 65,536 |", "| 65,537 |", "| 65,536 |"],
    ["a number in the RDF", RDF, "ans:atMost 512", "ans:atMost 513", "| 513 |"],
    ["a duration", RDF, "PT5M", "PT6M", "| 6 minutes |"],
    ["a code", RDF, "r:lifetime-too-long", "r:expired", "| 24 hours | `expired` |"],
    ["a typ", RDF, "awp-mandate+jws", "awp-mandates+jws", "`awp-mandates+jws`"],
  ])("follow a change of %s", async (_, path, before, after, printed) => {
    expect(await drift(path, before, after)).toEqual([expect.stringContaining(printed)]);
  });

  it("lose a row that the RDF doesn't have", async () => {
    const text = openContext().read(RDF).replace(" limit:clock-allowance", "");
    const report = await inspect([wire], openContext(undefined, { [RDF]: text }));
    expect(report.drift.get(TEXT)).not.toContain("| 5 minutes |");
  });
});
