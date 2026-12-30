// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { ANS, FORMAL, NS } from "../src/names.ts";
import drafts from "../src/parts/drafts.ts";
import { inspect } from "../src/run.ts";

const RULES = `${FORMAL}/rules/04-unstructured-content.ttl`;

/** Two invented rules, so that the test does not depend on how far the reviews are. */
const INVENTED = `rule:draft a ans:CheckRule; vs:term_status "testing".
  rule:reviewed a ans:CheckRule; vs:term_status "unstable"; ans:givesWayTo rule:draft.`;

/** Add statements about an invented flow to a file of rules. */
async function faults(statement = "") {
  const text = `${openContext().read(RULES)}\n${INVENTED}\n${statement}\n`;
  const { findings } = await inspect([drafts], openContext(undefined, { [RULES]: text }));
  return findings.map(({ where, what }) => `${where} ${what}`);
}

it("lets clauses and rules name a draft", async () => {
  expect(await faults()).toEqual([]);
});

it.each([
  ["directly", "<urn:x:flow> ans:appliesRule rule:draft."],
  ["in a list", "<urn:x:flow> ans:appliesRule ( rule:reviewed rule:draft )."],
  ["in a node without a name", "<urn:x:flow> ans:appliesRule [ ans:rule rule:draft ]."],
])("refuses anything else that names one %s", async (_, statement) => {
  expect(await faults(statement)).toEqual([
    `urn:x:flow relies with ${ANS}appliesRule on ${NS}rule/draft, which is still a draft`,
  ]);
});

it("accepts a rule that isn't a draft", async () => {
  expect(await faults("<urn:x:flow> ans:appliesRule rule:reviewed.")).toEqual([]);
});

it("counts a reviewed rule as a draft when one of its cases is a draft", async () => {
  const reviewed = `rule:outer a ans:CheckRule; vs:term_status "unstable"; ans:orderedCases ( rule:inner ).
    rule:inner a ans:CheckRule; vs:term_status "unstable"; ans:orderedCases ( rule:draft ).`;
  expect(await faults(`${reviewed} <urn:x:flow> ans:appliesRule rule:outer.`)).toEqual([
    `urn:x:flow relies with ${ANS}appliesRule on ${NS}rule/outer, which is still a draft`,
  ]);
});

it.each([
  ["no status", ""],
  ["two statuses", 'vs:term_status "testing", "unstable";'],
  ["another status", 'vs:term_status "stable";'],
])("refuses a rule with %s", async (_, status) => {
  expect(await faults(`rule:new a ans:CheckRule; ${status} ans:atCheck check:terms.`)).toEqual([
    expect.stringContaining(`${NS}rule/new does not say once`),
  ]);
});
