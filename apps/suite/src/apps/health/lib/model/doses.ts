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
import type { Term } from "@rdfjs/types";
import { DatasetWrapper, TermWrapper } from "@rdfjs/wrapper";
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
  /** Named doses only: a dose without an address can't be undone. */
  get doses(): HealthDose[] {
    return [...this.instancesOf(HEALTH.Dose, TermWrapper)]
      .filter((term) => (term as Term).termType === "NamedNode")
      .map((term) => new HealthDose(term.value, this, DataFactory));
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
/** Doses with a medication record, a clear outcome and a time; anything else isn't a dose log. */
export function doses(document: HealthDocument): DoseRecord[] {
  const result: DoseRecord[] = [];
  for (const dose of new DoseDocument(document, DataFactory).doses) {
    const outcome =
      dose.status === DOSE_STATUS.taken
        ? "taken"
        : dose.status === DOSE_STATUS.skipped
          ? "skipped"
          : undefined;
    const scheduledAt = dose.scheduledTime ?? null;
    const at = (outcome === "taken" ? dose.startTime : dose.created) ?? scheduledAt;
    if (!outcome || !dose.statement || !at) continue;
    result.push({ iri: dose.id, statement: dose.statement, outcome, scheduledAt, at });
  }
  return result.sort((a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri));
}
