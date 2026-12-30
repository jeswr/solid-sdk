// AUTHORED-BY Codex GPT-6.1-Sol
import { isSafeAbsoluteIri, subjectIri } from "@jeswr/model-runtime";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { entities, type ObservationData as GeneratedData, nodes } from "./generated/model.js";
import { code } from "./helpers.js";
import { focusDataset } from "./identity.js";
import { MAX_RECORDS, moment, parseRecords, timesHaveZone } from "./records.js";
import { HEALTH, UNITS } from "./vocab.js";

export { buildDose, type DoseData, HealthDose, type ParsedDose, parseDoses } from "./dose.js";
export { code, loincCode, monthlyDocumentPath } from "./helpers.js";
export { MAX_RECORD_QUADS as MAX_OBSERVATION_QUADS } from "./records.js";
export {
  buildSchedule,
  HealthSchedule,
  type ParsedSchedule,
  parseSchedules,
  type ScheduleData,
} from "./schedule.js";
export { CODE_SCHEMES, DOSE_STATUS, HEALTH, UNITS } from "./vocab.js";
export const MAX_OBSERVATIONS = MAX_RECORDS;
// These are generated constructors, never handwritten accessor subclasses.
export const HealthObservation = nodes.Observation.observation.Wrapper;
export const HealthCode = nodes.Observation.code.Wrapper;
export const HealthInstant = nodes.Observation.instant.Wrapper;
export const HealthPatient = nodes.Observation.patient.Wrapper;
export type HealthObservation = InstanceType<typeof HealthObservation>;
export type HealthCode = InstanceType<typeof HealthCode>;
export type HealthInstant = InstanceType<typeof HealthInstant>;
export type HealthPatient = InstanceType<typeof HealthPatient>;
export type ObservationType =
  | typeof HEALTH.Observation
  | typeof HEALTH.HeartRate
  | typeof HEALTH.Steps
  | typeof HEALTH.Sleep;
export interface ObservationData extends Omit<GeneratedData, "dateTime"> {
  dateTime: string | Date;
  type?: ObservationType;
}
export interface ParsedObservation extends GeneratedData {
  id: string;
}
function parseAt(id: string, dataset: DatasetCore): GeneratedData | undefined {
  if (!isSafeAbsoluteIri(id)) return undefined;
  const observation = new HealthObservation(id, dataset, DataFactory);
  if (observation.patient === id || observation.patient !== `${id.split("#")[0]}#subject`)
    return undefined;
  for (const [type, entity] of [
    [HEALTH.HeartRate, entities.HeartRate],
    [HEALTH.Steps, entities.Steps],
    [HEALTH.Sleep, entities.Sleep],
  ] as const) {
    if (observation.types.has(type) && !entity.parse(id, dataset)) return undefined;
  }
  if (!timesHaveZone(dataset, observation.time ?? "", [`${NS.TIME}inXSDDateTimeStamp`]))
    return undefined;
  return entities.Observation.parse(
    id,
    focusDataset(dataset, entities.Observation.subject(id), id),
  );
}
/** Build one observation at an explicit, document-local fragment; validate every
 * generated MUST before returning. Code/time IDs preserve existing connector RDF.
 */
export function buildObservation(id: string, data: ObservationData): Store {
  subjectIri(id);
  if (!id.includes("#") || !id.split("#")[1])
    throw new TypeError("Observation requires a document fragment");
  const dateTime = moment(data.dateTime, "Observation");
  const store = new Store();
  const observation = new HealthObservation(id, store, DataFactory).mark();
  const type = data.type ?? HEALTH.Observation;
  if (![HEALTH.Observation, HEALTH.HeartRate, HEALTH.Steps, HEALTH.Sleep].includes(type))
    throw new TypeError("Unknown observation type");
  observation.types.add(HEALTH.ClinicalEntry);
  observation.types.add(type);
  if (type === HEALTH.HeartRate) observation.types.add(HEALTH.VitalSign);
  observation.measuredValue = data.measuredValue;
  observation.unit =
    data.unit ??
    (type === HEALTH.HeartRate
      ? UNITS.pulse
      : type === HEALTH.Steps
        ? UNITS.count
        : type === HEALTH.Sleep
          ? UNITS.seconds
          : undefined);
  observation.unitCode = data.unitCode;
  observation.name = data.name;
  observation.description = data.description;
  observation.source = data.source;
  observation.code = `${id}-code`;
  observation.time = `${id}-time`;
  observation.patient = `${id.split("#")[0]}#subject`;
  const concept = new HealthCode(observation.code, store, DataFactory).mark();
  concept.codeValue = data.codeValue;
  concept.display = data.display;
  concept.scheme = code(data.codeValue, data.display, data.scheme).scheme;
  const instant = new HealthInstant(observation.time, store, DataFactory).mark();
  instant.types.add(HEALTH.TemporalEntity);
  instant.dateTime = dateTime;
  new nodes.Observation.patient.Wrapper(observation.patient, store, DataFactory).mark();
  if (!parseAt(id, store) || (data.unit !== undefined && observation.unit !== data.unit))
    throw new TypeError("Invalid health observation");
  return store;
}
/** Bounded reads fail closed on oversized documents. Each candidate is validated
 * by the generated composite against unchanged raw RDF terms and linked classes.
 */
export function parseObservations(
  dataset: DatasetCore,
  maxObservations = MAX_OBSERVATIONS,
): ParsedObservation[] {
  return parseRecords(dataset, HEALTH.Observation, "observation", maxObservations, parseAt);
}

// AUTHORED-BY GPT-6.3 Astra
export const HealthAllergy = entities.Allergy;
export const NoKnownAllergies = entities.NoKnownAllergies;
export type { AllergyData } from "./generated/model.js";
