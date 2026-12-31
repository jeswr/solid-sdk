// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL, SPECS } from "../src/names.ts";
import part from "../src/parts/profiles.ts";
import { inspect } from "../src/run.ts";

const WRITTEN = `${SPECS}/10-transport.md`;
const COMPARED = `${SPECS}/18-commitments.md`;
const TABLES = `${FORMAL}/profiles/tables.ttl`;
const IRI = "https://answerableagents.org/ns/profile/transport";

async function changed(path: string, before: string, after: string) {
  const text = openContext().read(path);
  expect(text).toContain(before);
  return inspect([part], openContext(undefined, { [path]: text.replace(before, after) }));
}

it("finds every profile in the tables of the layer documents", async () => {
  const { findings, drift } = await inspect([part], openContext());
  expect(findings).toEqual([]);
  expect([...drift.keys()]).toEqual([]);
});

it.each([
  ["a changed cell in the document", WRITTEN, "| A2A | Defined |", "| A2A | Baseline |"],
  ["a changed cell in RDF", TABLES, "A2A 1.0 data parts", "A2A 1.1 data parts"],
  [
    "another order of rows in RDF",
    TABLES,
    `        <${IRI}/a2a>\n        <${IRI}/mcp>`,
    `        <${IRI}/mcp>\n        <${IRI}/a2a>`,
  ],
])("writes the table again for %s", async (_, path, before, after) => {
  const { findings, drift } = await changed(path, before, after);
  expect(findings).toEqual([]);
  expect([...drift.keys()]).toEqual([WRITTEN]);
});

it.each([
  ["left out of its table", `        <${IRI}/a2a>\n`, "", "no layer document has this row"],
  ["twice in its table", `        <${IRI}/a2a>\n`, `<${IRI}/a2a> <${IRI}/a2a>`, "has a row twice"],
])("reports a profile that is %s", async (_, before, after, what) => {
  const { findings } = await changed(TABLES, before, after);
  expect(findings.map((finding) => finding.what)).toEqual([expect.stringContaining(what)]);
});

it("reports a table of a document that doesn't exist", async () => {
  const { findings } = await changed(TABLES, "layer/transport/0.5>", "layer/transport/9.9>");
  expect(findings[0]?.what).toBe(
    "no document is https://answerableagents.org/ns/spec/layer/transport/9.9",
  );
});

it("reports the row and the profile for a changed status in a compared document", async () => {
  const { findings } = await changed(COMPARED, "| x402 | Sketch |", "| x402 | Defined |");
  expect(findings).toHaveLength(2);
});
