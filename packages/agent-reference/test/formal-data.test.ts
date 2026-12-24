// AUTHORED-BY Codex GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import SHACLValidator from "rdf-validate-shacl";
import { describe, expect, it } from "vitest";
import { checkConsistency } from "../src/formal/check.js";
import { refreshClauses } from "../src/formal/clauses.js";
import {
  documents,
  loadGraph,
  loadSemantics,
  proseClauses,
  readProse,
} from "../src/formal/load.js";
import { compareTables, renderMarkdown, renderTables } from "../src/formal/render.js";
import { packageText } from "../src/platform/index.js";
import { INBOUND_CHECKS, OUTBOUND_CHECKS, OUTLINE_KINDS } from "../src/trace/types.js";

const model = loadSemantics(packageText);
const prose = readProse(packageText);
const clauses = proseClauses(prose);
const ns = "https://answerableagents.org/ns/";
const ans = "https://answerableagents.org/ns#";
const rule = `${ns}rule/`;
const statusCounts = [
  [0, 32, 38],
  [5, 30, 15],
];
const changed = (before: string, after: string) => (path: string) =>
  path.startsWith("../../docs/specs/agent/formal/")
    ? packageText(path).replace(before, after)
    : packageText(path);

describe("Answerable formal graphs", () => {
  it("matches both numbered inventories, evidence maps, sections and verbatim bullet bodies", () => {
    expect(clauses).toHaveLength(120);
    expect(
      model.clauses.map(({ id, text, document, section }) => ({ id, text, document, section })),
    ).toEqual(clauses);
    for (const [index, { iri, file }] of documents.entries()) {
      const rows = model.clauses.filter((c) => c.document === iri);
      const evidence = JSON.parse(packageText(`conformance/${file.replace(".md", ".json")}`));
      // The evidence map lists CORE-C-5 before CORE-C-7; the prose has them the other way round.
      expect(rows.map((c) => c.id).sort()).toEqual(
        evidence.requirements.map((row: { id: string }) => row.id).sort(),
      );
      expect(
        ["Formalised", "PartlyFormalised", "ProseOnly"].map(
          (status) => rows.filter((c) => c.status === status).length,
        ),
      ).toEqual(statusCounts[index]);
      for (const c of rows) {
        expect(c.because === undefined, c.id).toBe(c.status === "Formalised");
        expect(c.formalisedBy.length > 0, c.id).toBe(c.status !== "ProseOnly");
      }
    }
    expect(model.clauses.filter((c) => c.carriedBy.length)).toHaveLength(15);
    expect(new Set(model.clauses.map((c) => c.id)).size).toBe(120);
  });
  it("keeps the clause graph exactly as the generator writes it from the Markdown", async () => {
    const path = "../../docs/specs/agent/formal/answerable-clauses.ttl";
    expect(await refreshClauses(packageText(path), clauses)).toBe(packageText(path));
  });
  it("reuses the registry, split check identifiers, result crosswalk and CF-7 fields", () => {
    expect(model.gates.inbound.order).toEqual(INBOUND_CHECKS);
    expect(model.gates.outbound.order).toEqual(
      OUTBOUND_CHECKS.filter((id) => !model.checks.find((c) => c.id === id)?.settlement),
    );
    expect(model.checks.find((c) => c.id === "limits-approval")?.secondPartOf).toBe("mandate");
    expect(model.verdicts).toHaveLength(6);
    expect(model.outcomes).toHaveLength(6);
    expect(new Set(model.verdicts.map((v) => v.result))).toEqual(
      new Set(["established", "not-established", "not-decided", "does-not-arise"]),
    );
    const lists = model.data.extractLists();
    const values = (property: string) => {
      const head = model.data.getObjects(`${rule}comparison`, ans + property, null)[0];
      return head && lists[head.value]?.map((t) => t.value);
    };
    expect(values("eventKinds")).toEqual(expect.arrayContaining([...OUTLINE_KINDS]));
    expect(values("fields")).toEqual(["agent", "part", "kind", "check", "verdict", "reason"]);
  });
  it("matches all reference exceptions to context v1 and their actual SKOS parents", () => {
    const context = JSON.parse(packageText("vocab/context/v1.jsonld"))["@context"][1].reason[
      "@context"
    ];
    expect(model.reasons.size).toBe(98);
    const mapped = [];
    for (const [id, reason] of model.reasons) {
      if (reason.iri.includes("#result/")) continue;
      expect(context[reason.context], id).toEqual(model.reasons.get(reason.context)?.iri);
      if (reason.context === id) continue;
      expect(context[id]).toBeUndefined();
      expect(
        model.data
          .getObjects(reason.iri, "http://www.w3.org/2004/02/skos/core#broader", null)
          .map((term) => term.value),
      ).toContain(context[reason.context]);
      mapped.push([id, reason.context]);
    }
    expect(mapped.sort()).toEqual([
      ["amount-differs", "no-agreement"],
      ["payee-differs", "no-agreement"],
      ["receipt-mismatch", "evidence-invalid"],
    ]);
    expect(model.reasons.get("grant-invalid")?.checks).toContain("authority");
    expect(model.reasons.get("evidence-missing")?.checks).toContain("fitness");
    expect(model.reasons.get("source-accepted")?.groups).toHaveLength(2);
    expect(model.reasons.has("interaction")).toBe(false);
  });
  it("preserves the eight candidate reasons and the order of the item exceptions", () => {
    const paragraph =
      prose[1]?.source.split("**Replaceable failures.**")[1]?.split("A candidate is")[0] ?? "";
    expect(model.candidates.size).toBe(8);
    expect(model.candidates).toEqual(
      new Set([...paragraph.matchAll(/`([^`]+)`/g)].map((m) => m[1])),
    );
    // Curability comes first, before the configured cases and the coverage rule.
    expect(model.itemOrder).toEqual(
      [
        "not-curable",
        "configured",
        "needed-replaceable",
        "uncovered",
        "precondition",
        "other-item",
      ].map((id) => rule + id),
    );
    expect(model.coverageOrder).toEqual(
      ["source-blocked", "unstructured", "absent"].map((id) => rule + id),
    );
  });
  it("validates the union with SHACL, including non-head list cells and scheme identity", async () => {
    expect((await new SHACLValidator(model.shapes).validate(model.data)).conforms).toBe(true);
    const wrongCheck = changed("check:authority", "v:pass");
    const { data, shapes } = loadGraph((path) =>
      wrongCheck(path).replace("r:structured-form-required", "ok:no-principal"),
    );
    const remove = (iri: string, prop: string) =>
      data.removeQuads(data.getQuads(iri, ans + prop, null, null));
    remove(`${ns}clause/CORE-D-1`, "proseOnlyBecause");
    remove(`${ns}clause/CORE-C-2`, "formalisedBy");
    remove(`${ns}clause/CORE-C-3`, "text");
    remove(`${rule}stop`, "gate");
    remove(`${rule}refer`, "outcome");
    remove(`${rule}resolve`, "clause");
    const report = await new SHACLValidator(shapes).validate(data);
    expect(report.results.map((result) => result.focusNode?.value)).toEqual(
      expect.arrayContaining([
        `${ns}checks/inbound`,
        "https://w3id.org/jeswr/awp#result/no-principal",
        `${ns}clause/CORE-D-1`,
        `${ns}clause/CORE-C-2`,
        `${ns}clause/CORE-C-3`,
        `${rule}stop`,
        `${rule}refer`,
        `${rule}resolve`,
      ]),
    );
  });
  it("finds no conflicting inputs under the order of outcomes of CORE-C-3", () => {
    expect(checkConsistency(model, clauses)).toEqual([]);
    const highest = (outcome: string, gate: string) =>
      Math.max(
        ...model.rules
          .filter((r) => r.gate === gate && r.outcome === outcome)
          .map((r) => r.precedence),
      );
    const inbound = ["refuse", "ask-principal", "ask-more"].map((o) => highest(o, "inbound"));
    const outbound = ["stop", "ask-more", "ask-principal"].map((o) => highest(o, "outbound"));
    for (const order of [inbound, outbound])
      expect(order).toEqual([...new Set(order)].sort((a, b) => b - a));
  });
  it("detects conflicting inputs, with curability and approval per verdict", () => {
    // Without the order of CORE-C-3, every row below the two that always win is a tie.
    const flat = loadSemantics((path) =>
      path.endsWith("answerable-decision-semantics.ttl")
        ? packageText(path).replace(
            /(ans:outcome o:(?:stop|ask-principal|ask-more) ; ans:precedence )[23]/g,
            "$11",
          )
        : packageText(path),
    );
    const issues = checkConsistency(flat, clauses);
    expect(issues.map((i) => i.kind)).toEqual(Array(11).fill("overlap"));
    const pairs = issues
      .filter((i) => i.kind === "overlap")
      .map((i) => i.detail.split(" at ")[0]?.replaceAll(rule, ""));
    // Curability comes first: a failure the sender cannot cure beats any ask for more.
    expect(pairs).not.toContain("challenge / refuse");
    expect(pairs).not.toContain("challenge / unresolved");
    // Two undecided verdicts, one an approver may decide and one not (finding 4 of the review).
    expect(pairs).toContain("blocked / refer");
    expect(pairs).toEqual(
      expect.arrayContaining([
        "hold-objection / replace",
        "ask-other-party / stop",
        "step-up / stop",
      ]),
    );
  });
  it("detects two orders of failure codes that rank the same codes differently", () => {
    // CORE-E-1a, CORE-IN-1 and CORE-IN-2a agree: the audience before the time window.
    const swapped = loadSemantics(
      changed(
        'integrity check of a public request." ;\n    ans:reasonOrder ( r:malformed r:unsigned-not-allowed r:wrong-audience r:expired',
        'integrity check of a public request." ;\n    ans:reasonOrder ( r:malformed r:unsigned-not-allowed r:expired r:wrong-audience',
      ),
    );
    expect(
      checkConsistency(swapped, clauses)
        .filter((i) => i.kind === "reason-order")
        .map((i) => i.detail),
    ).toEqual([
      `${rule}public-request puts wrong-audience before expired; ${rule}public-request-integrity the reverse`,
      `${rule}public-request-integrity puts expired before wrong-audience; ${rule}delivery-order the reverse`,
    ]);
  });
  it("checks every outcome row against the gates and the clauses that alone allow it", () => {
    expect(model.gates.inbound.rows.map((r) => [r.name, r.outcome, r.hold])).toEqual(
      expect.arrayContaining([["Hold for the principal", "ask-principal", true]]),
    );
    const altered = loadSemantics(
      changed(
        "ans:atCheck check:fitness ;\n    ans:anyVerdict v:ask-more ; ans:outcome o:ask-more ; ans:precedence 2 ; ans:clause c:CORE-OUT-15",
        "ans:atCheck check:fitness ;\n    ans:anyVerdict v:ask-more ; ans:outcome o:ask-more ; ans:precedence 2 ; ans:clause c:CORE-E-9",
      ),
    );
    expect(checkConsistency(altered, clauses).filter((i) => i.kind === "outcome-clause")).toEqual([
      {
        kind: "outcome-clause",
        detail: `${rule}ask-other-party gives Stop and ask for more under CORE-E-9`,
      },
    ]);
  });
  it("detects shadowing, impossible patterns, broken links and both directions of ID drift", () => {
    const altered = loadSemantics(
      changed("rule:admit, rule:gate-run", "rule:absent-link, rule:gate-run"),
    );
    const admit = altered.rules.find((row) => row.outcome === "admit");
    if (!admit) throw new Error("Missing admit row");
    altered.rules.push(
      { ...admit, iri: `${rule}shadow`, precedence: 0 },
      { ...admit, iri: `${rule}impossible`, verdicts: ["ask-principal"] },
    );
    const changedProse = clauses.map((c) => (c.id === "CORE-D-1" ? { ...c, id: "CORE-D-99" } : c));
    const issues = checkConsistency(altered, changedProse);
    expect(issues.filter((i) => i.kind === "unreachable").map((i) => i.detail)).toEqual([
      `${rule}shadow`,
      `${rule}impossible`,
    ]);
    expect(issues.map((i) => i.kind)).toEqual(
      expect.arrayContaining(["extra-clause", "missing-clause", "undefined-concept"]),
    );
    expect(issues.some((i) => i.detail.includes("absent-link"))).toBe(true);
  });
});

it("renders the six sections and reports stable differences from the corresponding prose", () => {
  const tables = renderTables(model);
  const markdown = renderMarkdown(tables);
  expect(markdown.match(/^## /gm)).toHaveLength(6);
  expect(markdown).toContain("5. **Mandate (limits and approval)** (`limits-approval`)");
  expect(markdown).toContain("CORE-OUT-2a");
  const report = compareTables(tables, prose, clauses);
  console.log("Answerable Markdown comparison", report);
  expect(report).toEqual({
    inbound: [],
    outbound: [
      "generated only: Mandate (limits and approval)",
      "order: Mandate / Recipient / Disclosure / Conditions of use / Accountability -> Mandate / Recipient / Disclosure / Conditions of use / Mandate (limits and approval) / Accountability",
    ],
    verdicts: [
      "prose only: `indeterminate` | The question could not be decided: a term was not understood, a lookup failed, a required fact was missing",
      "generated only: `indeterminate` | The question could not be decided: a term was not understood, a lookup failed, or a required fact was missing",
    ],
    outcomes: [],
    reasons: [],
    clauses: [],
  });
  const drift = compareTables(
    {
      ...tables,
      inbound: tables.inbound.replace("Integrity", "Other"),
      outcomes: tables.outcomes.replace("Step-up authorization", "Stop"),
      reasons: tables.reasons.replace("replay-conflict", "unknown"),
      clauses: tables.clauses.replace("CORE-D-2", "CORE-D-1"),
    },
    prose,
    clauses,
  );
  for (const differences of Object.values(drift)) expect(differences.length).toBeGreaterThan(0);
});
