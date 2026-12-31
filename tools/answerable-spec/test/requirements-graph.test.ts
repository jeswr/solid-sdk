// AUTHORED-BY Codex GPT-6
import { DataFactory, type Store } from "n3";
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { printedClauses } from "../src/ids.ts";
import { ANS, AWP, NS, RDF, RDFS, SKOS, SPECS } from "../src/names.ts";
import requirements from "../src/parts/requirements.ts";
import { compareRows } from "../src/requirements/check.ts";

const { namedNode, literal } = DataFactory;
const context = openContext();
const text = context.read(`${SPECS}/50-requirements.md`);
const known = [...printedClauses(context)];
const first = namedNode(`${NS}risk-claim/ASI01-1`);
const risk = namedNode(`${NS}threat-list/owasp-agentic-2026/ASI01`);
const check = namedNode(`${NS}recorded-event/mortgage-injected-fee_198`);
const ans = (id: string) => namedNode(ANS + id);
const label = namedNode(`${RDFS}label`);
const type = namedNode(`${RDF}type`);
const mandate = namedNode(`${AWP}check/mandate`);

describe("the three Markdown tables", () => {
  it("reads a final row at EOF", () => {
    const end = text.split("\n\nA second pass")[0] as string;
    expect(compareRows(context, end, known).findings).toEqual([]);
  });
  it.each([
    ["ASI01 Agent goal hijack", "ASI01 Agent goal hijack | extra"],
    ["|---|---|---|---|", "|---|---|---|"],
    ["| ASI02 |", "| ASI02 | |"],
    ["| A contained core |", "| A contained core | extra |"],
  ])("checks the column count at %s", (before, after) => {
    expect(text).toContain(before);
    expect(
      compareRows(context, text.replace(before, after), known).findings.length,
    ).toBeGreaterThan(0);
  });
});

const changes: Record<string, (data: Store) => void> = {
  "table class": (data) => {
    data.removeQuad(first, type, ans("RiskClaim"));
    data.addQuad(first, type, ans("AddedRequirement"));
  },
  "risk list": (data) => {
    const wrong = namedNode("https://example.org/ASI01");
    data.removeQuad(first, ans("answersRisk"), risk);
    data.addQuad(first, ans("answersRisk"), wrong);
    data.addQuad(wrong, label, literal("Agent goal hijack"));
  },
  "clause IRI": (data) => {
    data.removeQuad(first, ans("reliesOnClause"), namedNode(`${NS}clause/CORE-IN-16`));
    data.addQuad(first, ans("reliesOnClause"), namedNode("https://example.org/CORE-IN-16"));
  },
  "label count": (data) => data.addQuad(risk, label, literal("Another title")),
  "statement count": (data) => data.addQuad(first, ans("statement"), literal("Another claim")),
  "status count": (data) => data.addQuad(first, ans("evidenceStatus"), ans("ByDesign")),
  "status type": (data) => {
    data.removeQuad(first, ans("evidenceStatus"), ans("Shown"));
    data.addQuad(first, ans("evidenceStatus"), literal(`${ANS}Shown`));
  },
  "number datatype": (data) => {
    data.removeQuad(check, ans("eventNumber"), literal(198));
    data.addQuad(check, ans("eventNumber"), literal("198"));
  },
  "code count": (data) =>
    data.addQuad(check, ans("eventCheck"), namedNode(`${AWP}check/recipient`)),
  "code notation": (data) => data.addQuad(mandate, namedNode(`${SKOS}notation`), literal("other")),
  "code registry count": (data) =>
    data.addQuad(mandate, namedNode(`${SKOS}inScheme`), namedNode(`${NS}verdicts`)),
  "code registry": (data) => {
    data.removeQuad(mandate, namedNode(`${SKOS}inScheme`), namedNode(`${NS}checks`));
  },
  "code IRI": (data) => {
    const wrong = namedNode("https://example.org/check/mandate");
    data.removeQuad(check, ans("eventCheck"), mandate);
    data.addQuad(check, ans("eventCheck"), wrong);
    for (const { predicate, object } of data.getQuads(mandate, null, null, null))
      data.addQuad(wrong, predicate, object);
  },
};
it.each(Object.keys(changes))("checks the %s within the requirements part", (name) => {
  const changed = openContext();
  changes[name]?.(changed.data);
  expect(compareRows(changed, text, known).findings.length).toBeGreaterThan(0);
});

it("keeps an escaped pipe within the same cell", () => {
  const before = "The core holds no keys";
  const after = "The core holds no keys \\| other keys";
  const changed = openContext();
  const claim = namedNode(`${NS}risk-claim/ASI03-3`);
  changed.data.removeQuad(claim, ans("statement"), literal(before));
  changed.data.addQuad(claim, ans("statement"), literal(after));
  expect(compareRows(changed, text.replace(before, after), known).findings).toEqual([]);
});

it("names both claims marked Partly without numbered events", async () => {
  const fixture = openContext();
  for (const id of ["ASI07-3", "ASI10-3"]) {
    const row = namedNode(`${NS}risk-claim/${id}`);
    for (const field of ["evidenceStatus", "evidenceEvent"])
      fixture.data.removeQuads(fixture.data.getQuads(row, ans(field), null, null));
    fixture.data.addQuad(row, ans("evidenceStatus"), ans("PartlyShown"));
  }
  const notes = (await requirements.run(fixture)).notes?.join("\n");
  expect(notes).toContain("ASI07-3");
  expect(notes).toContain("ASI10-3");
  expect(notes).toContain("no numbered event");
});

it("checks the code schemes and outcome vocabulary", () => {
  const { data } = context;
  for (const [field, scheme] of Object.entries({
    eventCheck: "checks",
    eventVerdict: "verdicts",
    eventReason: "reason-codes",
    eventOutcome: "outcomes",
  })) {
    expect(data.countQuads(ans(field), `${RDFS}range`, `${SKOS}Concept`, null)).toBe(1);
    expect(data.countQuads(ans(field), `${RDFS}seeAlso`, NS + scheme, null)).toBe(1);
  }
  expect(data.countQuads(ans("eventOutcome"), `${RDFS}subPropertyOf`, ans("outcome"), null)).toBe(
    1,
  );
});
