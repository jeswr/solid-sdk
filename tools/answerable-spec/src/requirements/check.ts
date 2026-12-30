// AUTHORED-BY Claude Opus 5.6
import { DataFactory, type Store } from "n3";
import type { Context, Finding } from "../model.ts";
import { ANS, NS, RDF, RDFS, SKOS } from "../names.ts";
import { type Row, requirementRows } from "./table.ts";

const { namedNode } = DataFactory;
const TRACES = "packages/agent-reference/traces";
const BASELINE = "--baseline";

interface TraceEvent {
  seq: number;
  kind: string;
  check?: string;
  verdict?: string;
  reason?: string;
  outcome?: string;
  actionDigest?: string;
}

/** What a recorded event has to state for each property, by the name the trace uses. */
const FIELDS = {
  eventCheck: "check",
  eventVerdict: "verdict",
  eventReason: "reason",
  eventOutcome: "outcome",
} as const;

const values = (data: Store, subject: string, property: string) =>
  data.getObjects(subject, property, null).map((term) => term.value);
const all = (data: Store, type: string) =>
  data.getSubjects(`${RDF}type`, ANS + type, null).map((term) => term.value);
const list = (items: Iterable<string>) => [...new Set(items)].sort().join(", ") || "none";
const local = (iri: string) => iri.slice(iri.lastIndexOf("/") + 1).replace(ANS, "");

/** A code of a closed list, as a trace and the text print it. */
const notation = (data: Store, code: string) => values(data, code, `${SKOS}notation`)[0] ?? code;

const eventKey = (data: Store, event: string) =>
  `${(values(data, event, `${ANS}traceFile`)[0] ?? "").replace(BASELINE, "")}#${values(data, event, `${ANS}eventNumber`)[0]}`;

/** An entry of the RDF in the same form as a row of the text, and what its events say. */
function entry(data: Store, iri: string): Row & { codes: string[]; outcomes: string[] } {
  const risks = values(data, iri, `${ANS}answersRisk`);
  const events = values(data, iri, `${ANS}evidenceEvent`);
  const codes = (property: string) =>
    events.flatMap((event) =>
      values(data, event, ANS + property).map((code) => notation(data, code)),
    );
  const status = values(data, iri, `${ANS}evidenceStatus`)[0];
  return {
    risks: risks.map(local),
    title: values(data, risks[0] ?? iri, `${RDFS}label`)[0],
    statement: values(data, iri, `${ANS}statement`)[0] ?? "",
    clauses: values(data, iri, `${ANS}reliesOnClause`).map(local),
    ...(status && {
      evidence: {
        status: status.slice(ANS.length),
        events: events.map((event) => eventKey(data, event)),
        names: [],
        outcomes: [],
      },
    }),
    codes: codes("eventReason"),
    outcomes: codes("eventOutcome"),
  };
}

const key = ({ risks, title, statement }: Row) => `${list(risks)} | ${title} | ${statement}`;

/** The entries of the RDF and the rows of the text say the same. */
export function compareRows(context: Context, markdown: string, known: readonly string[]) {
  const { data } = context;
  const findings: Finding[] = [];
  const files = [...data.match(null, namedNode(`${ANS}traceFile`), null)].map(
    ({ object }) => object.value,
  );
  const runs = new Set(files.map((file) => file.replace(BASELINE, "")));
  const reasons = new Set(
    data
      .getSubjects(`${SKOS}inScheme`, `${NS}reason-codes`, null)
      .map(({ value }) => notation(data, value)),
  );
  const rows = requirementRows(markdown, known, runs);
  const open = new Map(rows.map((row) => [key(row), row]));
  if (open.size !== rows.length) findings.push({ where: "tables", what: "print a row twice" });
  for (const iri of [...all(data, "RiskClaim"), ...all(data, "AddedRequirement")]) {
    const given = entry(data, iri);
    const row = open.get(key(given));
    const where = iri.slice(NS.length);
    if (!row) {
      findings.push({ where, what: `no row prints: ${key(given)}` });
      continue;
    }
    open.delete(key(given));
    const compare = (what: string, text: Iterable<string>, rdf: Iterable<string>) => {
      if (list(text) !== list(rdf))
        findings.push({ where, what: `${what}: the text has ${list(text)}, the RDF ${list(rdf)}` });
    };
    compare("clauses", row.clauses, given.clauses);
    if (!row.evidence && !given.evidence) continue;
    compare("status", [row.evidence?.status ?? "?"], [given.evidence?.status ?? "?"]);
    compare("events", row.evidence?.events ?? [], given.evidence?.events ?? []);
    for (const name of row.evidence?.names ?? [])
      if (reasons.has(name) && !given.codes.includes(name))
        findings.push({ where, what: `no event of the RDF has the reason ${name}` });
    for (const outcome of row.evidence?.outcomes ?? [])
      if (!given.outcomes.includes(outcome))
        findings.push({ where, what: `no event of the RDF has the outcome ${outcome}` });
  }
  for (const row of open.keys()) findings.push({ where: "text", what: `not in the RDF: ${row}` });
  return { findings, rows: rows.length };
}

/** Each recorded event says what the committed trace holds at its number. */
export function compareTraces(context: Context) {
  const { data } = context;
  const findings: Finding[] = [];
  const traces = new Map<string, Map<number, TraceEvent>>();
  const open = (name: string) => {
    let events = traces.get(name);
    if (!events) {
      const { events: recorded } = JSON.parse(context.read(`${TRACES}/${name}.json`)) as {
        events: TraceEvent[];
      };
      events = new Map(recorded.map((event) => [event.seq, event]));
      traces.set(name, events);
    }
    return events;
  };
  const recorded = (event: string) => {
    const [name = "", number] = [
      ...values(data, event, `${ANS}traceFile`),
      ...values(data, event, `${ANS}eventNumber`),
    ];
    return open(name).get(Number(number));
  };
  for (const { object } of data.match(null, namedNode(`${ANS}traceFile`), null))
    if (!context.exists(`${TRACES}/${object.value}.json`))
      findings.push({ where: object.value, what: "is not a committed trace" });
  if (findings.length) return { findings, events: 0 };

  const events = all(data, "RecordedEvent");
  for (const event of events) {
    const where = local(event);
    const found = recorded(event);
    if (!found) {
      findings.push({ where, what: "the trace has no event with this number" });
      continue;
    }
    const differ = (what: string, trace: string | undefined, rdf: string | undefined) => {
      if (trace !== rdf)
        findings.push({ where, what: `${what}: the trace has ${trace}, the RDF ${rdf}` });
    };
    differ("kind", found.kind, values(data, event, `${ANS}eventKind`)[0]);
    for (const [property, field] of Object.entries(FIELDS)) {
      // A decision repeats the verdict of the check that decided it. The RDF has its outcome.
      if (field === "verdict" && found.kind !== "check") continue;
      const [code] = values(data, event, ANS + property);
      differ(field, found[field], code && notation(data, code));
    }
    for (const other of values(data, event, `${ANS}sameActionAs`))
      if (!found.actionDigest || recorded(other)?.actionDigest !== found.actionDigest)
        findings.push({ where, what: `does not carry the action digest of ${local(other)}` });
  }
  return { findings, events: events.length };
}

/** False where the recorded runs were not checked out, as in some jobs of CI. */
export const hasTraces = (context: Context) => context.list(`${TRACES}/*.json`).length > 0;
