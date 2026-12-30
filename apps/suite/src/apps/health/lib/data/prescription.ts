// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { shift } from "../diary-time";
import { generateDueDoses, type MedicationSchedule } from "../medication";
import type { CalendarRule } from "../medication/calendar-rule";
import { wallAt } from "../medication/schedule";
import type { DoseRecord } from "../model";
import type { ClinicalRecord, RecordDraft } from "./records";

export function scheduleFor(
  id: string,
  input: CalendarRule & Pick<RecordDraft, "date" | "endDate" | "times">,
): MedicationSchedule {
  const base = {
    id,
    startDate: input.date,
    ...(input.endDate ? { endDate: input.endDate } : {}),
  };
  if (input.frequency === "none" || input.frequency === "other")
    return { ...base, kind: "as-needed" };
  if (input.frequency === "weekdays")
    return { ...base, kind: "weekdays", weekdays: input.weekdays as number[], times: input.times };
  if (input.frequency === "monthly") return { ...base, kind: "month-date", times: input.times };
  if (input.frequency === "days" || input.frequency === "weeks") {
    if (!Number.isInteger(input.interval) || Number(input.interval) > 99999)
      throw new TypeError("Choose a whole interval");
    return {
      ...base,
      kind: "interval",
      everyDays: Number(input.interval) * (input.frequency === "weeks" ? 7 : 1),
      times: input.times,
    };
  }
  if (input.frequency === "weekly")
    return { ...base, kind: "interval", everyDays: 7, times: input.times };
  return { ...base, kind: "daily", times: input.times };
}
const DAY = 86_400_000;
const CLOSE = 2 * 3_600_000;
const second = (ms: number) => Math.floor(ms / 1000) * 1000;

/** Include all slots of each prescription day touched by the window before
 * assigning answers. A reader's midnight can split any one of those days. */
export function dueTimes(
  record: ClinicalRecord,
  start: number,
  end: number,
  scope: "window" | "schedule-days" = "window",
): Date[] {
  if (!record.date) return record.reminders.filter((at) => +at >= start && +at < end);
  try {
    const result = new Set<number>();
    const plan = scheduleFor(record.iri, record);
    // No more than 24 times per day, with room for the two boundary days.
    const limit = Math.min(second(end), Date.parse("2099-12-31T23:59:59Z"));
    for (
      let from = Math.max(second(start), Date.parse("2000-01-01"));
      from < limit;
      from += 28 * DAY
    ) {
      const window = { start: from, end: Math.min(from + 28 * DAY, limit) };
      for (const dose of generateDueDoses(plan, window, record.timeZone, scope))
        result.add(dose.scheduledAt);
    }
    return [...result].sort((a, b) => a - b).map((ms) => new Date(ms));
  } catch {
    // A time zone, date or repeat Health cannot follow is shown for review.
    return [];
  }
}
interface Period {
  plan: ClinicalRecord;
  previous?: ClinicalRecord | undefined;
  from: number;
  until: number;
}

function periods(record: ClinicalRecord) {
  const result: Period[] = [];
  let from = -Infinity;
  let previous: ClinicalRecord | undefined;
  for (const version of record.past ?? []) {
    const plan = {
      ...record,
      ...version,
      past: undefined,
      scheduleChanged: version.scheduleChanged,
      endDate: version.endDate,
    };
    result.push({ plan, previous, from, until: +version.until });
    previous = plan;
    from = +version.until;
  }
  result.push({ plan: record, previous, from, until: Infinity });
  return result;
}

export interface MatchedTime {
  scheduledAt: Date;
  dose: DoseRecord | null;
}

/** Assign answers to the period containing their original scheduled instant,
 * never to two versions. Reserve exact answers before looking for a move.
 * A changed number of doses only permits short moves on the day of the edit.
 * An existing, separate slot never inherits a removed slot's answer. */
function matchPeriod(
  { plan, previous, from, until }: Period,
  logged: readonly DoseRecord[],
  start: number,
  end: number,
  today: number,
): MatchedTime[] {
  const due = dueTimes(plan, Math.max(start, from), Math.min(end, until), "schedule-days").filter(
    (at) => +at >= from && +at < until,
  );
  if (!due.length) return [];
  const since = plan.scheduleChanged?.getTime() ?? -Infinity;
  const oldSlots = new Set(
    previous && since > from && since >= start - 2 * DAY && since < end + 2 * DAY
      ? dueTimes(previous, from, since + DAY).map(Number)
      : [],
  );
  const open = new Set(due.map(Number));
  const answers = new Map<number, DoseRecord>();
  const moved: DoseRecord[] = [];
  for (const dose of logged) {
    if (!dose.scheduledAt) continue;
    const was = +dose.scheduledAt;
    if (was < from || was >= until || was < start - 2 * DAY || was >= end + 2 * DAY) continue;
    if (open.has(was)) answers.set(was, dose);
    else if (plan.date) moved.push(dose);
  }
  if (moved.length) {
    const day = (ms: number) => wallAt(second(ms), plan.timeZone).slice(0, 10);
    const times = [...open].filter((at) => !answers.has(at)).map((at) => ({ at, date: day(at) }));
    const pairs = moved
      .flatMap((dose) => {
        const was = +(dose.scheduledAt as Date);
        const date = day(was);
        return times
          .filter((t) => t.date === date)
          .map(({ at }) => ({ at, dose, apart: Math.abs(at - was) }))
          .filter(
            ({ at, apart }) =>
              (was >= since && +dose.at >= since) ||
              (apart <= CLOSE &&
                Math.min(was, at) <= since &&
                Math.max(was, at) >= since - DAY &&
                !oldSlots.has(at)),
          );
      })
      .sort((a, b) => a.apart - b.apart);
    const used = new Set<DoseRecord>();
    for (const { at, dose } of pairs) {
      if (!answers.has(at) && !used.has(dose)) {
        answers.set(at, dose);
        used.add(dose);
      }
    }
  }
  return due.flatMap((scheduledAt) => {
    const at = +scheduledAt;
    const dose = answers.get(at) ?? null;
    // A new pattern cannot create a missed morning on a former day off.
    // For a legacy edit without saved history, only earlier logs are known.
    if (!dose && at < since && (previous ? !oldSlots.has(at) : at < today)) return [];
    return [{ scheduledAt, dose }];
  });
}

export function matchedTimes(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  start: Date,
  end: Date,
  now: Date,
): MatchedTime[] {
  const today = +shift(now, 0);
  const own = logged.filter((dose) => dose.statement === record.iri);
  return periods(record).flatMap((period) =>
    period.from < +end && period.until > +start
      ? matchPeriod(period, own, +start, +end, today)
      : [],
  );
}
