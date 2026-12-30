// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL, SPECS } from "../src/names.ts";
import wire from "../src/parts/wire.ts";
import { inspect } from "../src/run.ts";

const TEXT = `${SPECS}/05-model-and-wire.md`;
const RDF = `${FORMAL}/wire/05-model-and-wire.ttl`;

async function faults(path?: string, before = "", after = "") {
  const changes: Record<string, string> = {};
  if (path) {
    const text = openContext().read(path);
    expect(text).toContain(before);
    changes[path] = text.replace(before, after);
  }
  const { findings } = await inspect([wire], openContext(undefined, changes));
  return findings.map(({ where }) => where);
}

describe("the tables of the wire format", () => {
  it("are printed row for row", async () => {
    expect(await faults()).toEqual([]);
  });

  it.each([
    ["a number in the text", TEXT, "| 65,536 |", "| 65,537 |", "limits"],
    ["a number in the RDF", RDF, "ans:atMost 512", "ans:atMost 513", "limits"],
    ["a duration", RDF, "PT5M", "PT6M", "limits"],
    ["a code", RDF, "r:lifetime-too-long", "r:expired", "limits"],
    ["a row left out", RDF, " limit:clock-allowance", "", "limits"],
    [
      "a row added to the text",
      TEXT,
      "  | A mandate |",
      "  | B | `b` |\n  | A mandate |",
      "signature-types",
    ],
    ["a typ", RDF, "awp-mandate+jws", "awp-mandates+jws", "signature-types"],
  ])("a change of %s is a finding", async (_, path, before, after, table) => {
    expect(await faults(path, before, after)).toEqual([`table ${table}`]);
  });
});
