// AUTHORED-BY GPT-6.3 Astra
import { fingerprint } from "../browser/chunks";
import type { MedicationInput, MedicationStatementResource } from "../fhir";
import { FHIR_DAYS, type Timing } from "../fhir/timing";
import { validateSchedule } from "../medication";
import { type CalendarRule, DAYS, ruleText } from "../medication/calendar-rule";
import { effectiveStart } from "../medication/schedule";
import {
  type ClinicalRecord,
  followsSchedule,
  isRecordDate,
  type RecordDraft,
  schedule,
  scheduleFor,
} from "./records";

/** Keep a course identifiable across corrections to its name, date and repeat
 * without sharing a pod URL, document name or the person's WebID. */
export const medicineSource = (id: string) => (/^health-m-[a-f0-9]{48}$/.test(id) ? id : undefined);
export async function medicineExportId(record: ClinicalRecord) {
  return (
    (record.iri.endsWith(`/${record.id}.ttl#it`) && medicineSource(record.id)) ||
    `health-m-${(await fingerprint(record.iri)).slice(0, 48)}`
  );
}

const wordsOnly = "Schedule in words only";
const weekday = (date: string) => new Date(date).getUTCDay() || 7;

function timingFor(record: ClinicalRecord, start: string, end?: string): Timing | undefined {
  const { frequency, times } = record;
  if (frequency === "other" || frequency === "none" || !times.length || !followsSchedule(record))
    return;
  const weekdays = frequency === "weekly" ? [weekday(record.date)] : record.weekdays;
  // In the typed backup representation, Timing.code.text gives the complete
  // cadence for a calendar that can't be described by a list of weekdays.
  const words = frequency === "days" || frequency === "weeks" || frequency === "monthly";
  return {
    ...(words ? { code: { text: schedule(record) } } : {}),
    repeat: {
      boundsPeriod: { start, ...(end ? { end } : {}) },
      timeOfDay: times.map((time) => `${time}:00`),
      ...(weekdays && !words
        ? { dayOfWeek: weekdays.map((day) => FHIR_DAYS[day - 1] as string) }
        : {}),
    },
  };
}

/** The treatment may predate its current directions. Only an unchanged
 * rule with a corrected end may extend back across a version boundary. */
function currentStart(record: ClinicalRecord) {
  const from = record.past?.findLast(
    (version) =>
      version.date !== record.date ||
      version.frequency !== record.frequency ||
      version.timeZone !== record.timeZone ||
      ruleText(version) !== ruleText(record) ||
      version.times.join() !== record.times.join() ||
      (version.endDate && version.endDate !== record.endDate),
  )?.until;
  if (!from && !record.scheduleChanged) return record.date;
  try {
    return effectiveStart(
      scheduleFor(record.iri, record),
      record.timeZone,
      Math.max(from?.getTime() ?? -Infinity, record.scheduleChanged?.getTime() ?? -Infinity),
    );
  } catch {
    return undefined;
  }
}
export function medicationFile(record: ClinicalRecord, id: string): MedicationInput {
  const first = currentStart(record);
  const applicable =
    first && (!record.endDate || first.slice(0, 10) <= record.endDate) ? first : undefined;
  const start = applicable ?? record.date;
  const end =
    record.endDate && isRecordDate(record.endDate) && record.endDate >= start.slice(0, 10)
      ? record.endDate
      : undefined;
  const timing = applicable ? timingFor(record, start, end) : undefined;
  const label = schedule(record);
  const needsReview =
    !timing &&
    (!applicable || record.frequency !== "none") &&
    label !== wordsOnly &&
    (!applicable || (record.frequency !== "other" && record.timeZone.trim() !== ""));
  return {
    id,
    name: record.name,
    start,
    ...(end ? { end } : {}),
    dosageText: [
      record.dose.trim(),
      applicable ? label : `Last recorded directions (${label})`,
      needsReview ? wordsOnly : "",
    ]
      .filter(Boolean)
      .join(", "),
    ...(timing ? { timing } : {}),
  };
}
/** A receiving application may use timeOfDay on its own as a daily repeat.
 * For intervals and month dates the downloaded statement uses only the
 * complete, reversible directions, never a partial machine-readable rule. */
export function forDownload({ timing, ...input }: MedicationInput): MedicationInput {
  return timing && !timing.code ? { ...input, timing } : input;
}

const rulePattern =
  /(?:^|, )(Daily|Weekly|Monthly on day \d{1,2}|Every \d{1,5} (?:day|week)s?|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:(?:, | and )(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)){0,6}) at ([\d:, and]+) \(([^()]+)\)$/u;
function ruleIn(label: string): CalendarRule {
  if (label === "Daily") return { frequency: "daily" };
  if (label === "Weekly") return { frequency: "weekly" };
  if (label.startsWith("Monthly")) return { frequency: "monthly" };
  if (label.startsWith("Every"))
    return {
      frequency: label.includes("week") ? "weeks" : "days",
      interval: Number(label.split(" ")[1]),
    };
  return {
    frequency: "weekdays",
    weekdays: label.split(/, | and /u).map((name) => DAYS.indexOf(name) + 1),
  };
}
/** Extract only Health's exact suffix. An arbitrary clinical instruction is never a calendar. */
function described(text: string, draft: RecordDraft): RecordDraft | undefined {
  const match = rulePattern.exec(text);
  if (!match) return;
  const [, label, times, zone] = match as RegExpExecArray & [string, string, string, string];
  const plan = {
    ...draft,
    ...ruleIn(label),
    times: times.split(/, | and /u),
    timeZone: zone,
    dose: text.slice(0, match.index),
  };
  return [plan.dose, schedule(plan)].filter(Boolean).join(", ") === text ? plan : undefined;
}
function readRule({ dayOfWeek, period, periodUnit }: Timing["repeat"]): CalendarRule {
  if (dayOfWeek)
    return { frequency: "weekdays", weekdays: dayOfWeek.map((day) => FHIR_DAYS.indexOf(day) + 1) };
  if (periodUnit === "mo") return { frequency: "monthly" };
  if (!period || period === 1) return { frequency: periodUnit === "wk" ? "weekly" : "daily" };
  return { frequency: periodUnit === "wk" ? "weeks" : "days", interval: period };
}
function equivalent(rule: CalendarRule, date: string) {
  if (rule.frequency === "weekly" || (rule.frequency === "weeks" && rule.interval === 1))
    return `days-of-week ${weekday(date)}`;
  if (rule.frequency === "weekdays") return `days-of-week ${rule.weekdays?.toSorted().join()}`;
  if (rule.frequency === "days" && rule.interval === 1) return "daily";
  return rule.interval ? `${rule.frequency} ${rule.interval}` : rule.frequency;
}
const inCalendar = (date: string) => isRecordDate(date) && date.startsWith("20");
function valid(plan: RecordDraft) {
  try {
    validateSchedule(scheduleFor("prescription", plan));
    new Intl.DateTimeFormat("en", { timeZone: plan.timeZone });
    return true;
  } catch {
    return false;
  }
}

export function medicineDraft(
  resource: MedicationStatementResource,
  zone: string,
  unsupported: boolean,
): RecordDraft | undefined {
  const { text, timing } = resource.dosage[0];
  const { start: effective, end } = resource.effectivePeriod;
  const partialDay = effective.length > 10 && medicineSource(resource.id);
  const start = partialDay ? effective.slice(0, 10) : effective;
  if (!inCalendar(start) || (end && !inCalendar(end)) || text.length > 4096) return;
  const draft: RecordDraft = {
    ...(partialDay ? { firstDoseAt: new Date(effective) } : {}),
    name: resource.medicationCodeableConcept.text.trim(),
    date: start,
    endDate: end,
    dose: text,
    note: "",
    frequency: "other",
    times: ["08:00"],
    timeZone: zone,
  };
  if (unsupported) return draft;
  if (!timing) {
    if (text === wordsOnly || text.endsWith(`, ${wordsOnly}`))
      return { ...draft, dose: text.slice(0, Math.max(0, text.length - wordsOnly.length - 2)) };
    if (text === "As needed" || text.endsWith(", As needed"))
      return { ...draft, frequency: "none", dose: text.slice(0, -", As needed".length) };
    const plan = described(text, draft);
    if (plan && valid(plan)) return plan;
    return medicineSource(resource.id) ? draft : undefined;
  }
  const { boundsPeriod, timeOfDay } = timing.repeat;
  const date = boundsPeriod?.start === effective ? start : (boundsPeriod?.start ?? start);
  const last = boundsPeriod?.end ?? end;
  if (
    !inCalendar(date) ||
    date < start ||
    (last && (!inCalendar(last) || last < date || (end && last > end)))
  )
    return draft;
  const bounded = { ...draft, date, endDate: last };
  const times = timeOfDay.map((time) => time.slice(0, 5)).sort();
  const words = described(text, bounded);
  const rule = readRule(timing.repeat);
  if (words) {
    const agrees = timing.code
      ? timing.code.text === schedule(words)
      : equivalent(rule, date) === equivalent(words, date);
    if (agrees && words.times.toSorted().join() === times.join() && valid(words)) return words;
    return draft;
  }
  // A recognisable, conflicting or malformed schedule must not be combined
  // with a repeat in the importing device's time zone.
  if (
    timing.code ||
    /(?:^|, )(?:As needed|Schedule in words only|Repeats as recorded elsewhere|Daily at |Weekly at |Every \d+ |Monthly on day )|\d\d:\d\d.*\([^()]+\)$/u.test(
      text,
    )
  )
    return draft;
  const plan = { ...bounded, ...rule, times };
  return valid(plan) ? plan : draft;
}
