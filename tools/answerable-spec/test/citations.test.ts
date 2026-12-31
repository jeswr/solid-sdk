// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import { strictCitations } from "../src/clauses/prose.ts";
import { openContext } from "../src/context.ts";
import { SPECS } from "../src/names.ts";
import citations from "../src/parts/citations.ts";
import { inspect } from "../src/run.ts";

const file = `${SPECS}/99-citations.md`;

async function findings(text: string) {
  const context = openContext(undefined, { [file]: text });
  return (await inspect([citations], context)).findings;
}

describe("clause references in the documents", () => {
  it.each(["CORE-OU-1", "MWW-15"])("reports an unknown family in %s", async (id) => {
    expect(await findings(`See (${id}).`)).toContainEqual({
      where: file,
      what: expect.stringContaining(id),
    });
  });

  it.each([
    "MW-11 to MW-9",
    "CORE-C-1c to CORE-C-1a",
    "CORE-OUT-1 to CORE-IN-3",
    "MW-9 to 11",
    "MW-9 to MW-",
    "MW-9–MW-11",
    "MW-9 through MW-11",
  ])("checks both ends of the range %s", async (range) => {
    expect(await findings(`See ${range}.`)).toContainEqual({
      where: file,
      what: expect.stringContaining(range),
    });
  });

  it.each([
    "EX-1 to EX-3",
    "EX-1 to\nEX-3",
    "`EX-1` to `EX-3`",
  ])("checks the interior of %s against printed clauses", async (range) => {
    const text = `- **EX-1.** First.\n- **EX-3.** Third.\n\nSee ${range}.\n`;
    expect(await findings(text)).toContainEqual({
      where: file,
      what: expect.stringContaining("EX-2"),
    });
  });

  it("allows suffixes, prose after a citation and other kinds of identifiers", async () => {
    const text =
      "See CORE-C-1a\n  to CORE-C-1c, DER-14 to DER-14d and `CORE-K-1` to `CORE-K-4`. " +
      "Apply TA-11 to it. See ASM-1 to ASM-3 and TH-13 for G-1. Use UTF-8.";
    expect(await findings(text)).toEqual([]);
  });

  it("includes only the letters between the two ends", () => {
    const known = ["AB-1", "AB-1a", "AB-1b", "AB-1c", "AB-1d"];
    expect(strictCitations("AB-1a to AB-1c", known)).toEqual(["AB-1a", "AB-1b", "AB-1c"]);
  });

  it("checks integer labels separately from their lettered additions", () => {
    expect(() => strictCitations("EX-1 to EX-3", ["EX-1", "EX-2a", "EX-3"])).toThrow("EX-2");
  });

  it("requires a printed clause for each identifier in a clause column", () => {
    expect(() => strictCitations("MW-1, TH-13", ["MW-1"])).toThrow("TH-13");
  });
});
