// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2

import {
  type Belief,
  type BodySystem,
  classifyBodySystem,
  endInstant,
  type HealthCode,
  type HealthFact,
  type HealthFactKind,
  type HealthGraphView,
  type HealthPeriod,
  observationSeries,
} from "@jeswr/pkg-health";
import type { TemporalValue } from "@jeswr/pkg-memory";
import { toTime } from "@jeswr/suite-charts/scale";
import { dateLocale } from "@/lib/dates";

/**
 * Largest local file the view will read. It matches the repository's 16 MiB RDF parse cap, so a
 * file the view accepts is also one the parser is meant to handle. It is parsed in a Web Worker
 * (`parse-client.ts`), off the UI thread.
 */
export const MAX_KNOWLEDGE_FILE_BYTES = 16 * 1024 * 1024;
/** Most facts the view will hold; a file projecting to more is refused rather than rendered. */
export const MAX_KNOWLEDGE_FACTS = 20_000;
/** Rows, notes or charts shown before a "Show more" action. */
export const KNOWLEDGE_PAGE_SIZE = 50;
/** Items drawn per timeline lane; the rest stay available in Facts. */
export const MAX_TIMELINE_ITEMS_PER_LANE = 200;

type Flagged = { affectedBySkipped?: true; provenanceUnavailable?: true };
/** True when a later update could not be read or the source records are missing. */
export const isUncertain = (fact: Flagged): boolean =>
  !!fact.affectedBySkipped || !!fact.provenanceUnavailable;
/**
 * The short caveat for a flagged fact. The two flags mean different things: an unread later
 * update may have changed the fact, while missing source records leave the fact itself intact.
 */
export function uncertaintyLabel(fact: Flagged): string {
  return fact.affectedBySkipped
    ? "May be out of date"
    : fact.provenanceUnavailable
      ? "Source details missing"
      : "";
}
/** {@link uncertaintyLabel} as a suffix for a label that has no room for a badge. */
export function uncertaintySuffix(fact: Flagged): string {
  const label = uncertaintyLabel(fact);
  return label ? ` (${label.charAt(0).toLowerCase()}${label.slice(1)})` : "";
}
export function uncertaintyNote(fact: Flagged): string {
  return [
    fact.affectedBySkipped ? "A later update to this could not be read." : "",
    fact.provenanceUnavailable ? "Its source details could not be read." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** What "Needs your review" says beside the badge, or nothing where that would repeat the badge. */
export function reviewNote(fact: HealthFact): string {
  const note =
    uncertaintyNote(fact) ||
    (fact.validity === "Contradicted" ? "Conflicts with another fact" : (fact.hedge ?? ""));
  return note.trim().toLowerCase() === beliefLabel(fact.belief).toLowerCase() ? "" : note;
}

/** Chart coordinates use the first instant of partial dates; Facts retain their precision. */
export function timelineCoordinate(value?: string): number | undefined {
  if (!value) return undefined;
  const full = /^\d{4}$/.test(value)
    ? `${value}-01-01`
    : /^\d{4}-\d{2}$/.test(value)
      ? `${value}-01`
      : value;
  try {
    return toTime(full);
  } catch {
    return undefined;
  }
}

/**
 * Where a timeline item is drawn. The instants the reader already parsed are used when they
 * belong to this item, so zoned dates are placed too; a partial end covers its whole period, so
 * an item that starts mid-month and ends "that month" keeps its end after its start.
 */
export function timelineSpan(
  item: { start?: string | undefined; end?: string | undefined },
  period?: HealthPeriod,
): { start?: number; end?: number } {
  const parsed = (value: string | undefined, known: string | undefined, time: number | undefined) =>
    (value !== undefined && value === known ? time : undefined) ?? timelineCoordinate(value);
  const start = parsed(item.start, period?.start, period?.startTime);
  const end = parsed(item.end, period?.end, period?.endTime);
  return {
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { end: endInstant(item.end as string, end) }),
  };
}
/**
 * True when an entered end lies wholly before the start. Values are compared as instants, with
 * a partial end covering its whole period: March 2025 to 2025 is in order. Values that cannot
 * be placed are left to the date validation.
 */
export function endsBeforeStart(start: string, end: string): boolean {
  const from = timelineCoordinate(start);
  const to = timelineCoordinate(end);
  if (from === undefined || to === undefined) return false;
  return end.includes("T") ? to < from : endInstant(end, to) <= from;
}

export const BELIEFS: { id: Belief; label: string }[] = [
  { id: "definitely", label: "Definitely" },
  { id: "might", label: "Might" },
  { id: "mentioned", label: "Mentioned" },
  { id: "past", label: "Past" },
];
export const KINDS: { id: HealthFactKind; label: string }[] = [
  { id: "condition", label: "Condition" },
  { id: "allergy", label: "Allergy" },
  { id: "medication", label: "Medicine" },
  { id: "observation", label: "Observation" },
  { id: "immunization", label: "Immunisation" },
  { id: "encounter", label: "Encounter" },
  { id: "note", label: "Note" },
  { id: "document", label: "Document" },
];
const SYSTEMS: BodySystem[] = [
  "cardiovascular",
  "respiratory",
  "digestive",
  "endocrine and metabolic",
  "musculoskeletal",
  "nervous system",
  "mental health",
  "skin",
  "immune and allergy",
  "eyes and ears",
  "kidney and urinary",
  "reproductive and sexual health",
  "sleep",
  "general",
];
export const factKey = (fact: HealthFact) => JSON.stringify([fact.id, fact.subject, fact.kind]);
export const kindLabel = (kind: HealthFactKind) => KINDS.find((k) => k.id === kind)?.label ?? kind;
export const beliefLabel = (belief: Belief) =>
  BELIEFS.find((b) => b.id === belief)?.label ?? belief;
export function formatKnowledgeDate(value?: string): string {
  if (!value) return "Not recorded";
  if (/^\d{4}$/.test(value)) return value;
  if (!/^\d{4}-\d{2}(?:$|-\d{2}(?:$|T))/.test(value)) return value;
  const [year, month, day = "01"] = value.slice(0, 10).split("-");
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCMonth() + 1 !== Number(month) ||
    date.getUTCDate() !== Number(day)
  )
    return value;
  // A value with a time (and perhaps an offset) is shown as the calendar day that was recorded,
  // not the day that instant falls on in UTC. The whole value must still be a valid date-time.
  if (value.length !== 7 && timelineCoordinate(value) === undefined) return value;
  return date.toLocaleDateString(dateLocale(), {
    ...(value.length === 7 ? {} : { day: "numeric" }),
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
export function factPeriod(fact: HealthFact): string {
  const start =
    fact.period.start ??
    (fact.kind === "observation"
      ? fact.effectiveTime
      : fact.kind === "document"
        ? fact.dateCreated
        : fact.kind === "immunization" || fact.kind === "encounter"
          ? fact.date
          : undefined);
  return `${formatKnowledgeDate(start)}${fact.period.end ? ` – ${formatKnowledgeDate(fact.period.end)}` : ""}`;
}
export function knowledgeStats(view: HealthGraphView) {
  const current = view.facts.filter(
    // Only an unread later update can make a claim stale; missing source records cannot.
    (f) => f.belief === "definitely" && f.validity === "Current" && !f.affectedBySkipped,
  );
  return {
    conditions: current.filter((f) => f.kind === "condition").length,
    medications: current.filter((f) => f.kind === "medication").length,
    results: observationSeries(view).series.length,
    sources: view.sources.length,
  };
}
function evidenceTime(fact: HealthFact) {
  const times = fact.provenance.evidence
    .map((e) => Date.parse(e.timestamp ?? ""))
    .filter(Number.isFinite);
  if (!times.length) return Date.parse(fact.provenance.generatedAt) || 0;
  let latest = times[0] as number;
  for (const time of times) if (time > latest) latest = time;
  return latest;
}
export function needsReview(view: HealthGraphView) {
  return view.facts
    .filter(
      (f) => f.belief === "might" || f.validity === "Contradicted" || !!f.hedge || isUncertain(f),
    )
    .sort((a, b) => evidenceTime(b) - evidenceTime(a) || a.label.localeCompare(b.label));
}
export function bodySystemGroups(view: HealthGraphView) {
  return SYSTEMS.map((id) => {
    const facts = view.facts.filter((f) => classifyBodySystem(f) === id);
    return { id, count: facts.length, labels: [...new Set(facts.map((f) => f.label))].slice(0, 3) };
  });
}
export function sourceCounts(view: HealthGraphView) {
  const counts = new Map<string, number>();
  for (const fact of view.facts)
    for (const iri of new Set(fact.provenance.sources.map((s) => s.iri)))
      counts.set(iri, (counts.get(iri) ?? 0) + 1);
  return view.sources.map((source) => ({ ...source, count: counts.get(source.iri) ?? 0 }));
}

/**
 * Re-creates the recorded temporal literal for a date the user did not touch in a correction.
 * The projection keeps only the lexical form, so the datatype is read back from it. Returns
 * "unsupported" for forms the memory writer cannot store unchanged (for example zoned dates).
 */
export function preserveTemporal(
  value: string | undefined,
): TemporalValue | undefined | "unsupported" {
  if (!value) return undefined;
  if (/^\d{4}$/.test(value)) return { value, datatype: "gYear" };
  if (/^\d{4}-\d{2}$/.test(value)) return { value, datatype: "gYearMonth" };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { value, datatype: "date" };
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return { value, datatype: "dateTime" };
  return "unsupported";
}
/**
 * Why a fact cannot be corrected without losing recorded data, or "" when it can. A correction
 * rewrites the whole fact, so anything the writer cannot reproduce blocks it.
 */
export function correctionBlocker(fact: HealthFact): string {
  const reason =
    "This fact has details the correction form cannot keep, so correcting it here would lose data.";
  for (const bound of [fact.period.start, fact.period.end])
    if (preserveTemporal(bound) === "unsupported") return reason;
  if (fact.kind === "allergy" && fact.substance !== undefined && fact.substance !== fact.label)
    return reason;
  // The code is rewritten on its own concept node; a blank concept cannot be named again.
  if (fact.kind === "condition" && fact.code && !correctionCode(fact.code)) return reason;
  if (fact.kind === "medication") {
    if (fact.doseSchedule !== undefined && !fact.dose) return reason;
    if (fact.dose && !/^\d+(?:\.\d+)?$/.test(fact.dose.value.trim())) return reason;
    // The replacement writes the product's ATC code only. A code of the medication's own is
    // projected in its place, so anything other than that ATC code would be dropped.
    if (
      fact.code &&
      (fact.code.iri !== undefined ||
        fact.code.system !== "atc" ||
        fact.code.value !== fact.product.atcCode)
    )
      return reason;
  }
  return "";
}
/**
 * The product node a medication correction writes: the recorded one when the fact has it and it
 * is another node of the subject's own document, so the correction keeps describing the same
 * product. A recorded node anywhere else (another document, the subject itself) is not reused:
 * the correction would state facts about a node that is not this medication's product.
 * Otherwise it is derived from the whole subject, so two medications that differ only in their
 * fragment never share a product.
 */
export function correctionProductIri(subject: string, recorded?: string): string {
  const document = (iri: string) => iri.split("#", 1)[0];
  if (
    recorded !== undefined &&
    recorded !== subject &&
    recorded.includes("#") &&
    document(recorded) === document(subject)
  )
    return recorded;
  return subject.includes("#") ? `${subject}-product` : `${subject}#product`;
}
/**
 * The code a condition correction writes: the recorded concept node, its value and its
 * exactMatch link, each as recorded. Undefined when the concept cannot be written back whole.
 */
export function correctionCode(
  code: HealthCode,
): { id: string; value: string; exactMatch?: string } | undefined {
  if (!code.concept || !code.value) return undefined;
  return {
    id: code.concept,
    value: code.value,
    ...(code.exactMatch === undefined ? {} : { exactMatch: code.exactMatch }),
  };
}
export function filterFacts(
  view: HealthGraphView,
  filters: { beliefs?: readonly string[]; kinds?: readonly string[]; text?: string },
) {
  const query = filters.text?.trim().toLocaleLowerCase("en-GB") ?? "";
  return view.facts.filter(
    (f) =>
      (!filters.beliefs?.length || filters.beliefs.includes(f.belief)) &&
      (!filters.kinds?.length || filters.kinds.includes(f.kind)) &&
      (!query ||
        [
          f.label,
          f.kind,
          f.kind === "note" ? f.value : "",
          ...f.provenance.sources.flatMap((s) => [s.title ?? "", s.model ?? ""]),
        ]
          .join(" ")
          .toLocaleLowerCase("en-GB")
          .includes(query)),
  );
}
