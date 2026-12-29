// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import { Details, validDate } from "./metrics.js";
import type { HealthDocument } from "./model.js";
import { HealthProp } from "./vocab.js";

export type DoseOutcome = "taken" | "skipped";
export interface Regimen {
  name: string;
  directions: string;
}
export interface DoseRecord {
  iri: string;
  /** The medication record (health:MedicationStatement) this dose belongs to. */
  statement: string;
  /** What the person was taking: the name and the amount. Older doses have only the statement link. */
  regimen?: Regimen;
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
/** Writes the dose, replacing an earlier outcome recorded under the same address. */
export function putDose(document: HealthDocument, input: DoseInput): void {
  for (const iri of [input.iri, input.statement, input.patient, input.medication])
    if (iri !== undefined && safeHttpIri(iri) !== iri) throw new TypeError("Invalid dose IRI");
  validDate(input.at);
  if (input.scheduledAt) validDate(input.scheduledAt);
  clearFields(new TermWrapper(input.iri, document, DataFactory));
  const dose = new HealthDose(input.iri, document, DataFactory).mark();
  dose.statement = input.statement;
  dose.patient = input.patient;
  if (input.medication) dose.medication = input.medication;
  dose.status = DOSE_STATUS[input.outcome];
  if (input.scheduledAt) dose.scheduledTime = input.scheduledAt;
  if (input.outcome === "taken") dose.startTime = input.at;
  dose.created = input.at;
  if (input.regimen?.directions && ownDose(input.iri)) {
    const details = new Details(input.iri, document, DataFactory);
    details.name = input.regimen.name;
    details.note = input.regimen.directions;
  }
}
// Scope the action's name and description to Health's own dose IDs. Another
// app's labels need not be directions and must survive a change of outcome.
const ownDose = (iri: string) => /#dose-[0-9a-f-]{36}$/.test(iri);
const FIELDS = [
  `${NS.DCT}references`,
  HealthProp.patient,
  HealthProp.medication,
  `${NS.SCHEMA}actionStatus`,
  `${NS.SCHEMA}scheduledTime`,
  `${NS.SCHEMA}startTime`,
  `${NS.DCT}created`,
];
const objects = (act: TermWrapper, predicate: string): Set<Term> =>
  SetFrom.subjectPredicate(act, predicate, TermAs.term, TermFrom.itself);
const clearFields = (act: TermWrapper) => {
  for (const predicate of FIELDS) objects(act, predicate).clear();
  if (ownDose(act.value)) {
    objects(act, `${NS.SCHEMA}name`).clear();
    objects(act, `${NS.SCHEMA}description`).clear();
  }
};
/** Forgets a dose. Statements about it that this app doesn't write are left alone. */
export function dropDose(document: HealthDocument, iri: string): boolean {
  // Not through the model, which refuses the odd addresses another app may have used.
  const act = new TermWrapper(iri, document, DataFactory);
  if (!objects(act, `${NS.RDF}type`).delete(DataFactory.namedNode(HEALTH.Dose))) return false;
  clearFields(act);
  return true;
}
const links = (act: TermWrapper, predicate: string): string[] =>
  [...objects(act, predicate)].flatMap((term) =>
    term.termType === "NamedNode" ? [term.value] : [],
  );
function firstTime(act: TermWrapper, predicate: string): Date | undefined {
  return [...objects(act, predicate)]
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
    if ((act as Term).termType !== "NamedNode") continue;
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
    const dose: DoseRecord = { iri: act.value, statement, outcome, scheduledAt, at };
    if (ownDose(act.value)) {
      const details = new Details(act.value, document, DataFactory);
      if (details.name && details.note)
        dose.regimen = { name: details.name, directions: details.note };
    }
    result.push(dose);
  }
  return result.sort((a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri));
}
