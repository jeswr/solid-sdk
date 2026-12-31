// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { describe, expect, it } from "vitest";
import { closing, opening } from "../src/blocks.ts";
import { clauseDocuments } from "../src/clauses/documents.ts";
import { buildClauses } from "../src/clauses/index.ts";
import { citedClauses, clauseLevel, proseClauses } from "../src/clauses/prose.ts";
import { openContext } from "../src/context.ts";
import { ANS, DCTERMS, FORMAL, NS, SPECS } from "../src/names.ts";
import clauses from "../src/parts/clauses.ts";
import terms from "../src/parts/terms.ts";
import { inspect } from "../src/run.ts";

const IDENTITY = `${SPECS}/12-identity.md`;
const IDENTITY_RDF = `${FORMAL}/clauses/12-identity.ttl`;

/** Run the part with one file changed. */
async function changed(path: string, before: string, after: string, part = clauses) {
  const text = openContext().read(path);
  expect(text).toContain(before);
  const { findings, drift } = await inspect(
    [part],
    openContext(undefined, { [path]: text.replace(before, after) }),
  );
  return {
    faults: findings.map(({ where, what }) => `${where} ${what}`),
    drift: [...drift.keys()],
  };
}

describe("reading a document", () => {
  it("takes everything indented under a bullet, and nothing after it", () => {
    const markdown =
      "## 1. One\n\n- **AB-1. Title.** First\n  line.\n\n  | a |\n  |---|\n\n  Last.\n\nNot a clause.\n" +
      "### Two\n- **AB-1a.** Next.\n- **Not numbered.** No.\n";
    expect(proseClauses(markdown)).toEqual([
      {
        id: "AB-1",
        section: "1. One",
        text: "Title. First\n  line.\n\n  | a |\n  |---|\n\n  Last.",
      },
      { id: "AB-1a", section: "Two", text: "Next." },
    ]);
  });

  it("leaves out the markers of a generated block", () => {
    const text = (open: string, close: string) =>
      `- **X-1. A.** B.\n\n${open}  | c |\n${close}\n  D.\n`;
    const marked = text(`  ${opening("t")}\n`, `  ${closing("t")}\n`);
    expect(proseClauses(marked)).toEqual(proseClauses(text("", "")));
    expect(proseClauses(marked)[0]?.text).toContain("D.");
  });

  it("gives the first keyword of the strongest family", () => {
    expect(clauseLevel("It MAY, SHOULD NOT and MUST NOT, and MUST")).toBe("MUST NOT");
    expect(clauseLevel("It SHOULD, or MAY")).toBe("SHOULD");
    expect(clauseLevel("It must")).toBe("informative");
  });

  it("resolves a range to the clauses between its ends", () => {
    const known = ["AB-1", "AB-2", "AB-2a", "AB-3", "AB-4", "CD-2"];
    expect(citedClauses("AB-1 to AB-3, and CD-2 or RFC 7515", known).sort()).toEqual([
      "AB-1",
      "AB-2",
      "AB-2a",
      "AB-3",
      "CD-2",
    ]);
  });
});

describe("a clause file", () => {
  const document = { name: "99-test", iri: `${NS}spec/test/0.2`, published: false };
  const markdown =
    "# Test (draft)\n\nDraft 0.2.\n\n## One\n\n- **AB-1.** It MUST, with `expired` (AB-2, AB-9).\n- **AB-2.** No.\n";
  const source =
    "# A comment\n@prefix ans: <https://answerableagents.org/ns#> .\n" +
    '<https://answerableagents.org/ns/clause/AB-1> ans:formalisation ans:ProseOnly ; ans:proseOnlyBecause "Why." .';
  const targets = { clauses: ["AB-1", "AB-2"], codes: new Map([["expired", `${NS}x/expired`]]) };

  it("is filled in from the document, and keeps what is written by hand", async () => {
    const { text, findings } = await buildClauses(document, markdown, source, targets);
    const graph = parseRdfSync(text);
    const values = (property: string) =>
      graph.getObjects(`${NS}clause/AB-1`, property, null).map(({ value }) => value);
    expect(text.startsWith("# A comment\n@prefix")).toBe(true);
    expect(values(`${ANS}text`)).toEqual(["It MUST, with `expired` (AB-2, AB-9)."]);
    expect(values(`${ANS}level`)).toEqual([`${NS}level/MUST`]);
    expect(values(`${ANS}proseOnlyBecause`)).toEqual(["Why."]);
    expect(values(`${DCTERMS}references`)).toEqual([`${NS}clause/AB-2`, `${NS}x/expired`]);
    expect(findings).toEqual([{ where: "AB-1", what: "cites AB-9, which no document prints" }]);
    expect((await buildClauses(document, markdown, text, targets)).text).toBe(text);
  });
});

describe("the clauses of the repository", () => {
  it("notice a changed word, and a new draft", async () => {
    const word = await changed(IDENTITY, "A blocked key MUST fail", "A blocked key SHOULD fail");
    expect(word).toEqual({ faults: [], drift: [IDENTITY_RDF] });
    const draft = await changed(IDENTITY, "Draft 0.5", "Draft 0.6");
    expect(draft.faults[0]).toContain("the Markdown is draft 0.6");
  });

  it("notice a clause that was removed, and one that was added without a status", async () => {
    const removed = await changed(IDENTITY, "- **ID-7. Who must be named.**", "- Who:");
    expect(removed.faults.join()).toContain("ID-7 is in the RDF of 12-identity");
    const added = await changed(IDENTITY, "- **ID-8.", "- **ID-9.** New.\n- **ID-8.");
    expect(added.drift).toEqual([IDENTITY_RDF]);
  });

  it("notice an identifier used twice, and a document that nobody listed", async () => {
    const twice = await changed(IDENTITY, "- **ID-8.", "- **TR-1.");
    expect(twice.faults.join()).toMatch(/prints TR-1, as .*10-transport\.md does/);
    const path = `${SPECS}/99-new.md`;
    const { findings } = await inspect(
      [clauses],
      openContext(undefined, { [path]: "# New\n\nDraft 0.1.\n\n- **ZZ-1.** New.\n" }),
    );
    expect(findings).toEqual([
      { where: path, what: "has numbered clauses and is not in documents.ts" },
    ]);
  });

  it("notice a link to nothing", async () => {
    const { faults } = await changed(IDENTITY_RDF, "rule:public-request", "rule:public-reqest");
    expect(faults).toEqual([`${NS}clause/ID-8 links to ${NS}rule/public-reqest, which is nowhere`]);
  });

  it.each([
    ["no reason", / {4}ans:formalisedBy rule:public-request;\n {4}ans:proseOnlyBecause .*\./, ""],
    ["prose only with a link", "ans:PartlyFormalised", "ans:ProseOnly"],
    ["a level that BCP 14 doesn't have", "level:MUST;", "level:MIGHT;"],
  ])("refuse %s", async (_, before, after) => {
    const text = openContext().read(IDENTITY_RDF);
    const broken = text.replace(before, after).replace(/;\n\s*$/, ".\n");
    expect(broken).not.toBe(text);
    const { findings } = await inspect([terms], openContext(undefined, { [IDENTITY_RDF]: broken }));
    expect(findings.length).toBeGreaterThan(0);
  });

  it("lists each document once", () => {
    for (const key of ["name", "iri"] as const)
      expect(new Set(clauseDocuments.map((item) => item[key])).size).toBe(clauseDocuments.length);
  });
});
