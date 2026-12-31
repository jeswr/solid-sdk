// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import type { Store } from "n3";
import type { Context, Finding } from "../model.ts";
import { ANS, NS, RDF, RDFS } from "../names.ts";
import { eventCode, fields } from "./graph.ts";
import { type Row, requirementRows } from "./table.ts";
import { eventInventory } from "./traces.ts";

export { compareTraces, hasTraces } from "./traces.ts";

const key = ({
  type,
  risks,
  title,
  statement,
}: Pick<Row, "type" | "risks" | "title" | "statement">) =>
  JSON.stringify([type, risks.toSorted(), title, statement]);

function recordedEvents(data: Store, findings: Finding[]) {
  const events = new Map<
    string,
    {
      key: string;
      kind?: string;
      reason?: string;
      verdict?: string;
      outcome?: string;
      same: string[];
    }
  >();
  for (const iri of eventInventory(data, findings)) {
    const read = fields(data, iri, findings);
    const file = read.text(`${ANS}traceFile`) ?? "";
    const run = file.replace(/--baseline$/, "");
    const seq = read.integer("eventNumber");
    if (!file.endsWith("--baseline") || iri !== `${NS}recorded-event/${run}_${seq}`)
      findings.push({
        where: iri,
        what: "events must identify their scenario and baseline sequence",
      });
    const kind = read.text(`${ANS}eventKind`);
    if (!kind || !/^[0-9a-f]{64}$/.test(read.text(`${ANS}eventIdentity`) ?? ""))
      findings.push({ where: iri, what: "expected an event kind and identity" });
    const code = (property: string) => eventCode(data, iri, property, findings);
    code("eventCheck");
    events.set(iri, {
      key: `${run}#${seq}`,
      kind,
      reason: code("eventReason"),
      verdict: code("eventVerdict"),
      outcome: code("eventOutcome"),
      same: read.iris("sameActionAs"),
    });
  }
  return events;
}

function compareRow(
  data: Store,
  iri: string,
  row: Row,
  events: ReturnType<typeof recordedEvents>,
  findings: Finding[],
) {
  const where = iri.slice(NS.length);
  const given = fields(data, iri, findings);
  const fail = (what: string) => findings.push({ where, what });
  const compare = (what: string, text: string[], rdf: string[]) => {
    if (JSON.stringify(text.toSorted()) !== JSON.stringify(rdf.toSorted()))
      fail(`${what}: the text has ${text.join(", ")}, the RDF ${rdf.join(", ")}`);
  };
  compare(
    "clauses",
    row.clauses.map((id) => `${NS}clause/${id}`),
    given.iris("reliesOnClause"),
  );
  if (row.citations !== given.text(`${ANS}citationText`, true))
    fail("the clauses and their qualifications differ");
  const evidence = row.evidence;
  if (evidence?.text !== given.text(`${ANS}evidenceText`, true))
    fail(`evidence differs from the text: ${evidence?.text}`);
  if ((evidence && ANS + evidence.status) !== given.iri("evidenceStatus"))
    fail("the evidence status differs");
  compare("whole runs", evidence?.runs ?? [], given.literals("traceFile"));
  const links = given.iris("evidenceEvent");
  const cited = new Map(links.map((link) => [events.get(link)?.key, link]));
  compare(
    "events",
    evidence?.citations.flatMap(({ events }) => events) ?? [],
    links.map((link) => events.get(link)?.key ?? "?"),
  );
  for (const citation of evidence?.citations ?? []) {
    const group = citation.events.map((key) => events.get(cited.get(key) ?? ""));
    const { reason, verdict, outcome } = citation;
    const at = citation.events.join(", ");
    if (verdict) {
      const check = group.find((event) => event?.kind === "check");
      if (check?.verdict !== verdict || (reason && check.reason !== reason))
        fail(`expected verdict ${verdict} with reason ${reason} at ${at}`);
    } else if (reason && !group.some((event) => event?.reason === reason)) {
      fail(`expected reason ${reason} at ${at}`);
    }
    if (outcome) {
      const decision = group.find((event) => event?.kind === "decision");
      if (decision?.outcome !== outcome || (reason && decision.reason !== reason))
        fail(`expected outcome ${outcome} with reason ${reason} at ${at}`);
    }
    if (citation.sameAction && !group[0]?.same.includes(cited.get(citation.events[1]) ?? ""))
      fail(`expected sameActionAs for ${citation.events.join(", ")}`);
  }
}

/** Every entry has one row in the right table and vice versa. */
export function compareRows(context: Context, markdown: string, known: readonly string[]) {
  const { data } = context;
  const findings: Finding[] = [];
  const events = recordedEvents(data, findings);
  const runs = new Set([...events.values()].map(({ key }) => key.slice(0, key.lastIndexOf("#"))));
  let rows: Row[];
  try {
    rows = requirementRows(markdown, known, runs);
  } catch (error) {
    return {
      findings: [...findings, { where: "tables", what: (error as Error).message }],
      rows: 0,
    };
  }
  const open = new Map(rows.map((row) => [key(row), row]));
  if (open.size !== rows.length) findings.push({ where: "tables", what: "print a row twice" });
  const subjects = new Set<string>();
  for (const type of ["RiskClaim", "AddedRequirement"] as const) {
    for (const term of data.getSubjects(`${RDF}type`, ANS + type, null)) {
      const iri = term.value;
      const where = iri.slice(NS.length);
      const prefix = type === "RiskClaim" ? "risk-claim/" : "added-requirement/";
      if (term.termType !== "NamedNode" || !iri.startsWith(NS + prefix) || subjects.has(iri))
        findings.push({ where, what: "expected one entry in the corresponding table" });
      subjects.add(iri);
      const given = fields(data, iri, findings);
      const risks = given.iris("answersRisk");
      const labels = (risks.length ? risks : [iri]).map((subject) =>
        fields(data, subject, findings).text(`${RDFS}label`),
      );
      const id = key({
        type,
        risks,
        title: labels[0],
        statement: given.text(`${ANS}statement`) ?? "",
      });
      const row = open.get(id);
      if (!row || labels.some((title) => title !== row.title)) {
        findings.push({ where, what: `no row prints: ${id}` });
        continue;
      }
      open.delete(id);
      compareRow(data, iri, row, events, findings);
    }
  }
  for (const row of open.keys()) findings.push({ where: "text", what: `not in the RDF: ${row}` });
  return { findings, rows: rows.length };
}
