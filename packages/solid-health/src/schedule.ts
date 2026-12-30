// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { isSafeAbsoluteIri, subjectIri } from "@jeswr/model-runtime";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { entities, type ScheduleData as GeneratedData } from "./generated/model.js";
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

const TIME_FIELDS = ["startTime", "repeatFrequency", "scheduleTimezone"];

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
  if (!isSafeAbsoluteIri(id) || !timesHaveZone(dataset, id, [`${NS.DCT}modified`]))
    return undefined;
  const data = entities.Schedule.parse(id, dataset);
  if (!data || !isWhole(data)) return undefined;
  // The model reads a value it can't take as missing, which must not pass for "only modified".
  const subject = DataFactory.namedNode(id);
  const holds = (name: string) =>
    dataset.match(subject, DataFactory.namedNode(`${NS.SCHEMA}${name}`)).size > 0;
  if (
    data.time === undefined &&
    TIME_FIELDS.some((key) => !(key === "scheduleTimezone" && data.supersededAt) && holds(key))
  )
    return undefined;
  return data;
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
