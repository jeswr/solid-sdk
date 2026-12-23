// AUTHORED-BY Claude Opus 5.6
//
// One dose of a medicine, taken or skipped. The health sector describes that somebody takes a
// medicine (health:MedicationStatement) but has no term for one occasion of taking it, so a dose
// is a schema:ConsumeAction ("the act of ingesting ..."): health:medication and health:patient
// have no domain and apply to acts, schema:scheduledTime says when it was due, schema:startTime
// when it was taken and schema:actionStatus whether it happened. dcterms:references points at
// the statement whose schedule it answers. The model is @jeswr/solid-health's, made in Concord.
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { DOSE_STATUS, HEALTH, HealthDose } from "@jeswr/solid-health";
import { NS } from "@jeswr/suite-vocab";
import type { Term } from "@rdfjs/types";
import { DatasetWrapper, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { validDate } from "./metrics.js";
import type { HealthDocument } from "./model.js";

export type DoseOutcome = "taken" | "skipped";
export interface DoseRecord {
  iri: string;
  /** The medication record (health:MedicationStatement) this dose belongs to. */
  statement: string;
  outcome: DoseOutcome;
  /** When it was due; null for a medicine taken as needed. */
  scheduledAt: Date | null;
  /** When it was taken, or when it was marked skipped. */
  at: Date;
}
export interface DoseInput extends DoseRecord {
  patient: string;
  /** The medicinal product, when the medication record names one. */
  medication?: string | undefined;
}
class DoseDocument extends DatasetWrapper {
  get acts(): Iterable<TermWrapper> {
    return this.instancesOf(HEALTH.Dose, TermWrapper);
  }
}
type Field =
  | "statement"
  | "patient"
  | "medication"
  | "status"
  | "scheduledTime"
  | "startTime"
  | "created";
/** Sets every field this app writes, so nothing of an earlier outcome stays behind. */
const setFields = (dose: HealthDose, fields: { [K in Field]: HealthDose[K] | undefined }) =>
  Object.assign(dose, fields);
/** Writes the dose, replacing an earlier outcome recorded under the same address. */
export function putDose(document: HealthDocument, input: DoseInput): void {
  for (const iri of [input.iri, input.statement, input.patient, input.medication])
    if (iri !== undefined && safeHttpIri(iri) !== iri) throw new TypeError("Invalid dose IRI");
  validDate(input.at);
  if (input.scheduledAt) validDate(input.scheduledAt);
  setFields(new HealthDose(input.iri, document, DataFactory).mark(), {
    statement: input.statement,
    patient: input.patient,
    medication: input.medication,
    status: DOSE_STATUS[input.outcome],
    scheduledTime: input.scheduledAt ?? undefined,
    startTime: input.outcome === "taken" ? input.at : undefined,
    created: input.at,
  });
}
/** Forgets a dose. Statements about it that this app doesn't write are left alone. */
export function dropDose(document: HealthDocument, iri: string): boolean {
  const dose = new HealthDose(iri, document, DataFactory);
  if (!dose.types.delete(HEALTH.Dose)) return false;
  setFields(dose, {
    statement: undefined,
    patient: undefined,
    medication: undefined,
    status: undefined,
    scheduledTime: undefined,
    startTime: undefined,
    created: undefined,
  });
  return true;
}
const objects = (act: TermWrapper, predicate: string): Term[] => [
  ...SetFrom.subjectPredicate(act, predicate, TermAs.term, TermFrom.itself),
];
const links = (act: TermWrapper, predicate: string): string[] =>
  objects(act, predicate).flatMap((term) => (term.termType === "NamedNode" ? [term.value] : []));
function firstTime(act: TermWrapper, predicate: string): Date | undefined {
  return objects(act, predicate)
    .filter((term) => term.termType === "Literal")
    .map((term) => new Date(term.value))
    .find((date) => !Number.isNaN(date.getTime()));
}
/**
 * Doses with a medication record, a clear outcome and a time; anything else isn't a dose log.
 * The model reads a repeated or loosely written value as missing. Here that would show a dose
 * somebody has taken as still due, so another app's values are read as far as they make sense.
 */
export function doses(document: HealthDocument): DoseRecord[] {
  const result: DoseRecord[] = [];
  for (const act of new DoseDocument(document, DataFactory).acts) {
    if ((act as Term).termType !== "NamedNode" || !safeHttpIri(act.value)) continue;
    const status = links(act, `${NS.SCHEMA}actionStatus`);
    const outcome = status.includes(DOSE_STATUS.taken)
      ? "taken"
      : status.includes(DOSE_STATUS.skipped)
        ? "skipped"
        : undefined;
    const [statement] = links(act, `${NS.DCT}references`);
    const scheduledAt = firstTime(act, `${NS.SCHEMA}scheduledTime`) ?? null;
    const at =
      firstTime(act, outcome === "taken" ? `${NS.SCHEMA}startTime` : `${NS.DCT}created`) ??
      scheduledAt;
    if (!outcome || !statement || !at) continue;
    result.push({ iri: act.value, statement, outcome, scheduledAt, at });
  }
  return result.sort((a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri));
}
