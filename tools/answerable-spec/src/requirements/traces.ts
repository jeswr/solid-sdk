// AUTHORED-BY Codex GPT-6
import { createHash } from "node:crypto";
import type { Store } from "n3";
import { sorted, TRACES, type TraceEvent } from "../flows/traces.ts";
import type { Context, Finding } from "../model.ts";
import { ANS, NS, RDF } from "../names.ts";
import { eventCode, fields } from "./graph.ts";

const files = (context: Context) =>
  context.list(`${TRACES}/*.json`).filter((path) => !path.endsWith("/index.json"));
export const hasTraces = (context: Context) => files(context).length > 0;

/** The complete JSON event, independent of indentation and object key order. */
export const eventIdentity = (event: TraceEvent) =>
  createHash("sha256").update(sorted(event)).digest("hex");

const local = (iri: string) => iri.replace(`${NS}recorded-event/`, "");

/** The two events of an action link must identify the same action in the same recording. */
function compareActions(data: Store, events: Map<string, TraceEvent>, findings: Finding[]) {
  for (const [event, found] of events) {
    const where = local(event);
    const source = fields(data, event, findings);
    for (const target of source.iris("sameActionAs")) {
      const other = events.get(target);
      if (
        !other ||
        fields(data, target, findings).text(`${ANS}traceFile`) !== source.text(`${ANS}traceFile`)
      )
        findings.push({ where, what: "sameActionAs must name a cited event of the same trace" });
      else if (!found.actionDigest || other.actionDigest !== found.actionDigest)
        findings.push({ where, what: `does not carry the action digest of ${local(target)}` });
    }
  }
}

/** A single event can appear in several claims. Each trace and sequence has just one node. */
export function eventInventory(data: Store, findings: Finding[]): string[] {
  const cited = new Set<string>();
  const events: string[] = [];
  const seen = new Set<string>();
  for (const { subject, object: term } of data.getQuads(null, `${ANS}evidenceEvent`, null, null)) {
    const event = term.value;
    const where = local(event);
    if (
      subject.termType !== "NamedNode" ||
      !data.countQuads(subject, `${RDF}type`, `${ANS}RiskClaim`, null)
    ) {
      findings.push({ where, what: "an event citation must belong to a RiskClaim" });
      continue;
    }
    if (
      term.termType !== "NamedNode" ||
      !data.countQuads(term, `${RDF}type`, `${ANS}RecordedEvent`, null)
    ) {
      findings.push({ where, what: "a citation must name a RecordedEvent" });
      continue;
    }
    cited.add(event);
  }
  for (const node of data.getSubjects(`${RDF}type`, `${ANS}RecordedEvent`, null)) {
    const event = node.value;
    const where = local(event);
    if (!cited.has(event)) {
      findings.push({ where, what: "recorded event not cited by a row" });
      continue;
    }
    const source = fields(data, event, findings);
    const name = source.text(`${ANS}traceFile`);
    const seq = source.integer("eventNumber");
    if (!name || !seq || !/^\d+$/.test(seq) || !Number.isSafeInteger(Number(seq))) {
      findings.push({ where, what: "a recorded event needs one trace and one sequence number" });
      continue;
    }
    const key = `${name}#${Number(seq)}`;
    if (seen.has(key)) {
      findings.push({ where, what: "another event has the same trace and number" });
      continue;
    }
    seen.add(key);
    events.push(event);
  }
  return events;
}

function readTrace(context: Context, path: string, findings: Finding[]) {
  const events = new Map<number, TraceEvent>();
  const run = JSON.parse(context.read(path)) as { events: TraceEvent[] };
  for (const event of run.events) {
    if (events.has(event.seq)) {
      findings.push({ where: path, what: `duplicate sequence number ${event.seq}` });
      continue;
    }
    events.set(event.seq, event);
  }
  return events;
}

const CODES = {
  eventCheck: "check",
  eventVerdict: "verdict",
  eventReason: "reason",
  eventOutcome: "outcome",
} as const;

/** Compare the events cited by the rows against the recordings in this checkout. */
export function compareTraces(context: Context) {
  const { data } = context;
  const findings: Finding[] = [];
  const available = new Set(files(context));
  const traces = new Map<string, Map<number, TraceEvent>>();
  for (const { value: name } of data.getObjects(null, `${ANS}traceFile`, null)) {
    const path = `${TRACES}/${name}.json`;
    if (!available.has(path) || !context.exists(path))
      findings.push({ where: name, what: "not a committed trace in this checkout" });
    else traces.set(name, readTrace(context, path, findings));
  }

  const compared = new Map<string, TraceEvent>();
  for (const event of eventInventory(data, findings)) {
    const where = local(event);
    const source = fields(data, event, findings);
    const trace = traces.get(source.text(`${ANS}traceFile`) ?? "");
    const seq = source.integer("eventNumber");
    if (!trace) continue;
    const found = trace.get(Number(seq));
    if (!found) {
      findings.push({ where, what: "the trace has no event with this number" });
      continue;
    }
    compared.set(event, found);
    if (source.text(`${ANS}eventIdentity`) !== eventIdentity(found))
      findings.push({ where, what: "event identity differs from the trace" });
    if (found.kind !== source.text(`${ANS}eventKind`))
      findings.push({ where, what: `the trace has kind ${found.kind}` });
    for (const [property, field] of Object.entries(CODES)) {
      const code = eventCode(data, event, property, findings);
      // A decision always gives its outcome. The verdict is optional in the graph.
      if (field === "verdict" && found.kind === "decision" && code === undefined) continue;
      if (found[field] !== code)
        findings.push({ where, what: `${field}: the trace has ${found[field]}, the RDF ${code}` });
    }
  }
  compareActions(data, compared, findings);
  return { findings, events: compared.size };
}
