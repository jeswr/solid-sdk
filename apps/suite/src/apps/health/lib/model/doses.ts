// AUTHORED-BY Claude Opus 5.6
//
// One dose of a medicine, taken or skipped. The health sector describes that somebody takes a
// medicine (health:MedicationStatement) but has no term for one occasion of taking it, so a dose
// is a schema:ConsumeAction ("the act of ingesting ..."): health:medication and health:patient
// have no domain and apply to acts, schema:scheduledTime says when it was due, schema:startTime
// when it was taken and schema:actionStatus whether it happened. dcterms:references points at
// the statement whose schedule it answers. No term here is minted.
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { NS } from "@jeswr/suite-vocab";
import type { Term } from "@rdfjs/types";
import {
  DatasetWrapper,
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { HealthTerm } from "./canonical-vocab.js";
import { validDate } from "./metrics.js";
import type { HealthDocument } from "./model.js";
import { HealthProp } from "./vocab.js";

const INTAKE = `${NS.SCHEMA}ConsumeAction`;
const COMPLETED = `${NS.SCHEMA}CompletedActionStatus`;
const NOT_DONE = `${NS.SCHEMA}FailedActionStatus`;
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
class Dose extends HealthTerm {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${NS.RDF}type`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get statement(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.DCT}references`, NamedNodeAs.string);
  }
  set statement(value: string | undefined) {
    OptionalAs.object(this, `${NS.DCT}references`, value, NamedNodeFrom.string);
  }
  set patient(value: string | undefined) {
    OptionalAs.object(this, HealthProp.patient, value, NamedNodeFrom.string);
  }
  set medication(value: string | undefined) {
    OptionalAs.object(this, HealthProp.medication, value, NamedNodeFrom.string);
  }
  get status(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}actionStatus`, NamedNodeAs.string);
  }
  set status(value: string | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}actionStatus`, value, NamedNodeFrom.string);
  }
  get scheduled(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}scheduledTime`, LiteralAs.date);
  }
  set scheduled(value: Date | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}scheduledTime`, value, LiteralFrom.dateTime);
  }
  get taken(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}startTime`, LiteralAs.date);
  }
  set taken(value: Date | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}startTime`, value, LiteralFrom.dateTime);
  }
  get recorded(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.DCT}created`, LiteralAs.date);
  }
  set recorded(value: Date | undefined) {
    OptionalAs.object(this, `${NS.DCT}created`, value, LiteralFrom.dateTime);
  }
}
class DoseDocument extends DatasetWrapper {
  get doses(): Iterable<Dose> {
    return this.instancesOf(INTAKE, Dose);
  }
}
/** Writes the dose, replacing an earlier outcome recorded under the same address. */
export function putDose(document: HealthDocument, input: DoseInput): void {
  for (const iri of [input.iri, input.statement, input.patient, input.medication])
    if (iri !== undefined && safeHttpIri(iri) !== iri) throw new TypeError("Invalid dose IRI");
  validDate(input.at);
  if (input.scheduledAt) validDate(input.scheduledAt);
  const dose = new Dose(input.iri, document, DataFactory);
  dose.types.add(INTAKE);
  dose.statement = input.statement;
  dose.patient = input.patient;
  dose.medication = input.medication;
  dose.status = input.outcome === "taken" ? COMPLETED : NOT_DONE;
  dose.scheduled = input.scheduledAt ?? undefined;
  dose.taken = input.outcome === "taken" ? input.at : undefined;
  dose.recorded = input.at;
}
/** Forgets a dose. Statements about it that this app doesn't write are left alone. */
export function dropDose(document: HealthDocument, iri: string): boolean {
  const dose = new Dose(iri, document, DataFactory);
  if (!dose.types.has(INTAKE)) return false;
  dose.types.delete(INTAKE);
  dose.statement = undefined;
  dose.patient = undefined;
  dose.medication = undefined;
  dose.status = undefined;
  dose.scheduled = undefined;
  dose.taken = undefined;
  dose.recorded = undefined;
  return true;
}
/** Doses with a medication record, a clear outcome and a time; anything else isn't a dose log. */
export function doses(document: HealthDocument): DoseRecord[] {
  const result: DoseRecord[] = [];
  for (const dose of new DoseDocument(document, DataFactory).doses) {
    const outcome =
      dose.status === COMPLETED ? "taken" : dose.status === NOT_DONE ? "skipped" : undefined;
    const scheduledAt = dose.scheduled ?? null;
    const at = (outcome === "taken" ? dose.taken : dose.recorded) ?? scheduledAt;
    if ((dose as Term).termType !== "NamedNode" || !outcome || !dose.statement || !at) continue;
    result.push({ iri: dose.value, statement: dose.statement, outcome, scheduledAt, at });
  }
  return result.sort((a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri));
}
