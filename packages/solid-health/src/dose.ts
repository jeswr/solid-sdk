// AUTHORED-BY Claude Opus 5.6
import { isSafeAbsoluteIri, subjectIri } from "@jeswr/model-runtime";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { entities, type DoseData as GeneratedData, nodes } from "./generated/model.js";
import { focusDataset } from "./identity.js";
import { MAX_RECORDS, moment, parseRecords, timesHaveZone } from "./records.js";
import { DOSE_STATUS, HEALTH } from "./vocab.js";

/** A generated constructor, never a handwritten accessor subclass. */
export const HealthDose = nodes.Dose.dose.Wrapper;
export type HealthDose = InstanceType<typeof HealthDose>;
const TIMES = ["scheduledTime", "startTime", "created"] as const;
type Times = (typeof TIMES)[number];
const TIME_PREDICATES = [`${NS.SCHEMA}scheduledTime`, `${NS.SCHEMA}startTime`, `${NS.DCT}created`];

export interface DoseData extends Omit<GeneratedData, Times> {
  /** Who the dose is for, such as the pod owner's WebID. */
  patient: string;
  /** When it was due. Left out for a medicine taken as needed. */
  scheduledTime?: string | Date | undefined;
  /** When it was taken. Only a taken dose has it. */
  startTime?: string | Date | undefined;
  /** When it was recorded: for a skipped dose, when it was marked skipped. */
  created?: string | Date | undefined;
}
export interface ParsedDose extends GeneratedData {
  id: string;
  patient: string;
}

/** Kept as written: the generated `links` guard would respell an address, which then matches no record. */
const isWebAddress = (iri: string | undefined): iri is string =>
  iri !== undefined && isSafeAbsoluteIri(iri) && /^https?:\/\//i.test(iri);
/** Without one of these, nothing says which day the dose belongs to. */
const isDated = (data: GeneratedData) =>
  ((data.status === DOSE_STATUS.taken ? data.startTime : data.created) ?? data.scheduledTime) !==
  undefined;

function parseAt(id: string, dataset: DatasetCore): Omit<ParsedDose, "id"> | undefined {
  if (!isSafeAbsoluteIri(id) || !timesHaveZone(dataset, id, TIME_PREDICATES)) return undefined;
  const data = entities.Dose.parse(id, focusDataset(dataset, entities.Dose.subject(id), id));
  const { patient } = new HealthDose(id, dataset, DataFactory);
  if (!data || !isDated(data) || !isWebAddress(data.statement) || !isWebAddress(patient))
    return undefined;
  const { medication, ...rest } = data;
  // As the runtime does with other optional values, an unusable one is left out.
  return { ...rest, patient, ...(isWebAddress(medication) && { medication }) };
}

/** Build one dose at an explicit document fragment, and check it by reading it back. */
export function buildDose(id: string, data: DoseData): Store {
  subjectIri(id);
  if (!id.split("#")[1]) throw new TypeError("Dose requires a document fragment");
  if (data.status !== DOSE_STATUS.taken && data.startTime !== undefined)
    throw new TypeError("Only a dose that was taken has a start time");
  const store = new Store();
  const dose = new HealthDose(id, store, DataFactory).mark();
  dose.statement = data.statement;
  dose.patient = data.patient;
  dose.medication = data.medication;
  dose.status = data.status;
  for (const time of TIMES) {
    const value = data[time];
    if (value !== undefined) dose[time] = moment(value, "Dose");
  }
  const parsed = parseAt(id, store);
  // A generated setter drops an address it can't take, which must not pass for "no medicine named".
  if (!parsed || parsed.medication !== data.medication) throw new TypeError("Invalid health dose");
  return store;
}

/** The doses in a document, under the same limits as `parseObservations`. Invalid ones are left out. */
export function parseDoses(dataset: DatasetCore, maxDoses = MAX_RECORDS): ParsedDose[] {
  return parseRecords(dataset, HEALTH.Dose, "dose", maxDoses, parseAt);
}
