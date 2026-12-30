// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL } from "../src/names.ts";
import part from "../src/parts/key-change.ts";

const CASES = `${FORMAL}/key-change/cases.ttl`;
const original = openContext().read(CASES);

/** The findings after one change to one case, or to what stands before the first case. */
async function withChange(number: number, before: string, instead: string) {
  const start = number ? original.indexOf(`k:case-${number} a`) : 0;
  const end = original.indexOf("\nk:case-", start + 1);
  const block = original.slice(start, end);
  expect(block).toContain(before);
  const text = original.slice(0, start) + block.replace(before, instead) + original.slice(end);
  const { findings = [] } = await part.run(openContext(undefined, { [CASES]: text }));
  return findings.map(({ where, what }) => `${where.replace(/^.*\//, "")}: ${what}`);
}

const VALID = "<https://w3id.org/jeswr/awp#result/authority-valid>";

describe("the cases of a change of key", () => {
  it("agree with the rules", async () => {
    const { findings, blocks } = await part.run(openContext());
    expect(findings).toEqual([]);
    expect(blocks?.[0]?.text.split("\n")).toHaveLength(20);
  });

  it.each([
    [2, `ans:proposedResult ${VALID}`, "ans:proposedResult r:unknown-key", "proposed"],
    [
      2,
      "ans:publishedResult r:representation-invalid",
      `ans:publishedResult ${VALID}`,
      "published",
    ],
    // Received before the change, the late message would have been accepted.
    [3, 'receivedAt "2027-06-01T12:01', 'receivedAt "2027-06-01T11:59', "proposed"],
    [7, "ans:sentAs <https://agents.example/other#agent>", "ans:sentAs k:nobody", "proposed"],
    [6, "k:withdrawn", "k:in-force", "proposed"],
    [12, "k:withdrawn", "k:in-force", "published"],
    [13, "k:blocked", "k:current", "proposed"],
    [16, "k:second-mandate", "k:mandate", "published"],
    [17, "k:renamed-mandate", "k:second-mandate", "proposed"],
  ])("case %i notices %s changed to %s", async (number, before, instead, rule) => {
    const findings = await withChange(number, before, instead);
    expect(findings.join("\n")).toContain(`case-${number}: the ${rule} rule gives`);
  });

  it("end the old key at the moment the new one starts", async () => {
    expect(
      await withChange(3, 'receivedAt "2027-06-01T12:01', 'receivedAt "2027-06-01T12:00'),
    ).toEqual([]);
  });

  it.each([
    [5, 'sentAt "2027-06-01T11:58', 'sentAt "2027-06-01T11:59', "times are not in order"],
    [14, 'UsableUntil "2027-06-02T11:00', 'UsableUntil "2027-06-01T13:01', "may not be used"],
    [14, 'keysAskedAt "2027-06-01T11:00', 'keysAskedAt "2027-06-01T12:00', "replaced before"],
    // Made after the receipt, and before the message was taken up again (AU-7a).
    [6, 'statusMadeAt "2027-06-01T14:00', 'statusMadeAt "2027-06-01T13:00', "for this decision"],
  ])("case %i refuses evidence that may not be used: %s", async (number, before, instead, what) => {
    expect(await withChange(number, before, instead)).toEqual([expect.stringContaining(what)]);
  });

  it("name a theorem that exists", async () => {
    expect(await withChange(1, '"change_witness"', '"change_witnes"')).toEqual([
      expect.stringContaining("has no theorem change_witnes"),
    ]);
  });

  it("quote the published rule as the document has it", async () => {
    expect(await withChange(0, "by its key thumbprint", "by its key's thumbprint")).toEqual([
      expect.stringContaining("does not say so"),
    ]);
  });
});
