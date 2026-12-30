// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { isSafeAbsoluteIri, subjectIri } from "@jeswr/model-runtime";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import model, { entities, type ScheduleData as GeneratedData } from "./generated/model.js";
import { MAX_RECORDS, moment, parseRecords, timesHaveZone } from "./records.js";
import { HEALTH } from "./vocab.js";

/** A generated constructor, never a handwritten accessor subclass. */
export const HealthSchedule = entities.Schedule.Wrapper;
export type HealthSchedule = InstanceType<typeof HealthSchedule>;

export interface ScheduleData extends Omit<GeneratedData, "modified"> {
  /** When the days doses fall on, or how many there are, last changed. Needs a timezone. */
  modified?: string | Date | undefined;
}
export interface ParsedSchedule extends GeneratedData {
  id: string;
}

// Keep the field and predicate list tied to the generated profile.
const fields = model.manifest.entities.flatMap((entity) =>
  entity.name === entities.Schedule.name && entity.kind !== "composite" ? entity.fields : [],
);
const instants = fields
  .filter(({ name }) => name === "modified" || name === "supersededAt")
  .map(({ predicate }) => predicate);

/** The profile leaves each value optional. A time says nothing without its repeat and time zone. */
const isWhole = ({
  time,
  repeat,
  timeZone,
  modified,
  doseRule,
  firstDay,
  lastDay,
  supersededAt,
}: GeneratedData) =>
  time === undefined
    ? doseRule === undefined &&
      repeat === undefined &&
      (supersededAt
        ? !!firstDay && !!timeZone?.trim() && (!lastDay || lastDay >= firstDay)
        : !firstDay && !lastDay && modified !== undefined && timeZone === undefined)
    : (doseRule === undefined
        ? repeat !== undefined
        : !!doseRule.trim() && repeat === undefined && !!firstDay) &&
      !!timeZone?.trim() &&
      (!lastDay || (!!firstDay && lastDay >= firstDay));

function parseAt(id: string, dataset: DatasetCore): GeneratedData | undefined {
  if (!isSafeAbsoluteIri(id) || !timesHaveZone(dataset, id, instants)) return undefined;
  const parsed = entities.Schedule.parse(id, dataset);
  if (!parsed) return undefined;
  const data = { ...parsed };
  const subject = DataFactory.namedNode(id);
  // Generated optional fields can disappear on a bad value or failed
  // cardinality. A lost cutoff would make an archive look current.
  for (const { name, predicate } of fields) {
    const values = dataset.match(subject, DataFactory.namedNode(predicate));
    if (values.size > 1) return undefined;
    if (values.size === 0 || data[name as keyof GeneratedData] !== undefined) continue;
    // Concord accepts both xsd:dateTime and its timezone-required subtype.
    // Only the former is in the generated model. Validate the lexical form
    // through the same runtime before interpreting the latter as an instant.
    if (name !== "modified" && name !== "supersededAt") return undefined;
    for (const { object } of values) {
      if (object.termType !== "Literal" || object.datatype.value !== `${NS.XSD}dateTimeStamp`)
        return undefined;
      try {
        data[name] = moment(object.value, "Schedule");
      } catch {
        return undefined;
      }
    }
  }
  return isWhole(data) ? data : undefined;
}

/**
 * Build one time of day a medicine is due, at an explicit document fragment. Without a time it
 * records an archived as-needed period or when the schedule last changed. The medication record links to it with dcterms:hasPart.
 */
export function buildSchedule(id: string, data: ScheduleData): Store {
  subjectIri(id);
  if (!id.split("#")[1]) throw new TypeError("Schedule requires a document fragment");
  const store = new Store();
  const schedule = new HealthSchedule(id, store, DataFactory).mark();
  const { time, repeat, timeZone, modified, doseRule, firstDay, lastDay, supersededAt } = data;
  Object.assign(schedule, { time, repeat, timeZone, doseRule, firstDay, lastDay, supersededAt });
  if (modified !== undefined) schedule.modified = moment(modified, "Schedule");
  const parsed = parseAt(id, store);
  // A generated setter drops a value it can't take, which must not pass for one left out.
  if (
    !parsed ||
    parsed.doseRule !== doseRule ||
    parsed.firstDay?.getTime() !== firstDay?.getTime() ||
    parsed.lastDay?.getTime() !== lastDay?.getTime() ||
    parsed.supersededAt?.getTime() !== supersededAt?.getTime() ||
    parsed.time !== time ||
    parsed.repeat !== repeat ||
    parsed.timeZone !== timeZone
  )
    throw new TypeError("Invalid medication schedule");
  return store;
}

/** The schedules in a document, under the same limits as `parseObservations`. Invalid ones are left out. */
export function parseSchedules(dataset: DatasetCore, maxSchedules = MAX_RECORDS): ParsedSchedule[] {
  return parseRecords(dataset, HEALTH.Schedule, "schedule", maxSchedules, parseAt);
}
