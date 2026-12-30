// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { ANS, FORMAL, NS } from "../src/names.ts";
import drafts from "../src/parts/drafts.ts";
import { inspect } from "../src/run.ts";

const RULES = `${FORMAL}/rules/04-unstructured-content.ttl`;

/** Add statements about an invented flow to a file of rules. */
async function faults(statement = "") {
  const text = `${openContext().read(RULES)}\n${statement}\n`;
  const { findings } = await inspect([drafts], openContext(undefined, { [RULES]: text }));
  return findings.map(({ where, what }) => `${where} ${what}`);
}

it("lets clauses and rules name a draft", async () => {
  expect(await faults()).toEqual([]);
});

it.each([
  ["directly", "<urn:x:flow> ans:appliesRule rule:free-text-asked."],
  [
    "in a list",
    "<urn:x:flow> ans:appliesRule ( rule:reading-method-unlisted rule:free-text-asked ).",
  ],
  ["in a node without a name", "<urn:x:flow> ans:appliesRule [ ans:rule rule:free-text-asked ]."],
])("refuses anything else that names one %s", async (_, statement) => {
  expect(await faults(statement)).toEqual([
    `urn:x:flow relies with ${ANS}appliesRule on ${NS}rule/free-text-asked, which is still a draft`,
  ]);
});

it("accepts a rule that isn't a draft", async () => {
  expect(await faults("<urn:x:flow> ans:appliesRule rule:reading-method-unlisted.")).toEqual([]);
});
