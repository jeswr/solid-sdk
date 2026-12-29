// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { RRule } from "./rrule.js";
import {
  type CalendarDate,
  type CalendarEvent,
  isMonthlyWeekday,
  type RecurrenceRule,
  WEEKDAYS,
  type Weekday,
} from "./types.js";
import { asDate, durationMilliseconds, validateEvent, validateRule } from "./validation.js";

/** Building a formatter costs far more than using one, and a long series converts every date. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatters.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    // Zone names come from stored events, so keep only a few.
    if (formatters.size >= 32) formatters.clear();
    formatters.set(timeZone, cached);
  }
  return cached;
}
/** Encode the zone's wall-clock fields as UTC fields for rrule's floating-date API. */
export function wallClock(date: Date, timeZone: string): Date {
  const parts = formatter(timeZone).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return new Date(
    Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
      get("second"),
      date.getUTCMilliseconds(),
    ),
  );
}
/** Resolve the first occurrence; explicit ICS gap times may use the pre-transition offset. */
export function fromWallClock(
  wall: Date,
  timeZone: string,
  gap: "reject" | "offset-before" = "reject",
): Date {
  return resolveWall(wall, (at) => +wallClock(new Date(at), timeZone) - at, gap);
}
function resolveWall(
  wall: Date,
  offsetAt: (at: number) => number,
  gap: "reject" | "offset-before" = "reject",
): Date {
  let earliest = Infinity;
  let afterGap = Infinity;
  // Sample both sides of a transition, then test each observed offset explicitly.
  // An overlap has two matching instants; a gap has none.
  for (const delta of [-86400000, 0, 86400000]) {
    const candidate = +wall - offsetAt(+wall + delta);
    const resolved = candidate + offsetAt(candidate);
    if (resolved === +wall) earliest = Math.min(earliest, candidate);
    // In a gap, applying the old offset shifts the wall time forward by the gap.
    if (resolved > +wall) afterGap = Math.min(afterGap, candidate);
  }
  if (Number.isFinite(earliest)) return new Date(earliest);
  if (gap === "offset-before" && Number.isFinite(afterGap)) return new Date(afterGap);
  throw new TypeError("Local time does not exist in this timezone");
}
export function toRRule(rule: RecurrenceRule, start: CalendarDate, timeZone = "UTC"): RRule {
  validateRule(rule);
  const dtstart = typeof start === "string" ? asDate(start) : wallClock(asDate(start), timeZone);
  return new RRule({
    freq: RRule[rule.frequency],
    dtstart,
    interval: rule.interval ?? 1,
    count: rule.count ?? null,
    until:
      rule.until === undefined
        ? null
        : typeof rule.until === "string"
          ? new Date(+asDate(rule.until) + 86399999)
          : wallClock(asDate(rule.until), timeZone),
    byweekday: rule.byDay?.length
      ? rule.byDay.map((day) =>
          isMonthlyWeekday(day)
            ? RRule[day.slice(-2) as Weekday].nth(Number(day.slice(0, -2)))
            : RRule[day],
        )
      : null,
    bymonthday: rule.byMonthDay?.length ? rule.byMonthDay : null,
    bymonth: rule.byMonth?.length ? rule.byMonth : null,
  });
}
const DAY = 86_400_000;
const LONGEST_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const WEEK = Object.keys(WEEKDAYS) as Weekday[];
const given = <T>(values: readonly T[] | undefined): readonly T[] | undefined =>
  values?.length ? values : undefined;
const commonFactor = (a: number, b: number): number => (b ? commonFactor(b, a % b) : a);

/** rrule looks for a date that can never come until the year 9999, which takes seconds. */
function neverHappens(rule: RecurrenceRule, start: Date): boolean {
  const { frequency, interval = 1 } = rule;
  const byDay = given(rule.byDay);
  if (frequency === "DAILY" && interval % 7 === 0 && byDay)
    if (!byDay.includes(WEEK[(start.getUTCDay() + 6) % 7] as Weekday))
      // Every date is the same weekday as the first.
      return true;
  const fixedDay = !byDay && !given(rule.byMonthDay);
  const month = start.getUTCMonth() + 1;
  let months = given(rule.byMonth) ?? LONGEST_MONTH.map((_, at) => at + 1);
  if (frequency === "YEARLY" && fixedDay && !given(rule.byMonth)) months = [month];
  if (frequency === "MONTHLY") {
    const step = commonFactor(interval, 12);
    months = months.filter((value) => (value - month) % step === 0);
  }
  const days =
    given(rule.byMonthDay) ??
    (fixedDay && (frequency === "MONTHLY" || frequency === "YEARLY")
      ? [start.getUTCDate()]
      : undefined);
  return !months.some(
    (value) => !days || days.some((day) => day <= (LONGEST_MONTH[value - 1] as number)),
  );
}

/**
 * The same series from a later start: a whole number of intervals on, and before `after`, so
 * every date from `after` is unchanged. Only right when nothing counts from the first date.
 */
function startNear(rule: RecurrenceRule, start: Date, after: Date): [RecurrenceRule, Date] {
  const { frequency, interval = 1 } = rule;
  if (frequency === "DAILY" || frequency === "WEEKLY") {
    const step = interval * (frequency === "DAILY" ? DAY : 7 * DAY);
    const skip = Math.floor((+after - +start) / step) - 1;
    return [rule, skip > 0 ? new Date(+start + skip * step) : start];
  }
  const step = interval * (frequency === "MONTHLY" ? 1 : 12);
  const gone =
    (after.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    after.getUTCMonth() -
    start.getUTCMonth();
  const skip = Math.floor(gone / step) - 1;
  if (skip <= 0) return [rule, start];
  // The first of the month exists in every month; what the old start stood for is spelled out.
  const near = new Date(start);
  near.setUTCDate(1);
  near.setUTCMonth(near.getUTCMonth() + skip * step);
  const fixedDay = !given(rule.byDay) && !given(rule.byMonthDay);
  return [
    {
      ...rule,
      ...(fixedDay ? { byMonthDay: [start.getUTCDate()] } : {}),
      ...(fixedDay && frequency === "YEARLY" && !given(rule.byMonth)
        ? { byMonth: [start.getUTCMonth() + 1] }
        : {}),
    },
    near,
  ];
}

/**
 * Half-open range; exceptions do not extend COUNT, and UNTIL is inclusive.
 * `maxDates` bounds the dates worked through, for a caller that cannot wait: past it this throws
 * a RangeError, never a partial answer. 25,000 is a daily event for 68 years.
 */
export function expandEvent(
  event: CalendarEvent,
  from: Date,
  to: Date,
  timeZone = "UTC",
  { maxDates = Infinity }: { maxDates?: number } = {},
): CalendarEvent[] {
  validateEvent(event);
  asDate(from);
  asDate(to);
  if (+to <= +from) return [];
  const start = asDate(event.start);
  const duration =
    event.end === undefined
      ? typeof event.start === "string"
        ? 86400000
        : 0
      : +asDate(event.end) - +start;
  const overlaps = (date: Date) =>
    +date < +to && (duration ? +date + duration > +from : +date >= +from);
  if (!event.recurrence) return overlaps(start) ? [event] : [];
  const zone = typeof event.start === "string" ? "UTC" : (event.timeZone ?? timeZone);
  const floatingStart = wallClock(start, zone);
  if (neverHappens(event.recurrence, floatingStart)) return [];
  // A day has at most one date, so a COUNT no smaller than the days up to the range changes
  // nothing, and the series need not be counted from its start.
  const uncounted = (event.recurrence.count ?? 0) > (+to - +start) / DAY + 3;
  const rule = uncounted ? { ...event.recurrence, count: undefined } : event.recurrence;
  const floatingFrom = wallClock(new Date(+from - duration), zone);
  const floatingTo = wallClock(to, zone);
  // Pad for offset changes at range boundaries; exact filtering follows conversion.
  const dates: { wall: Date; date: Date }[] = [];
  // COUNT applies to valid local times from DTSTART, before EXDATE/range filtering.
  // Let rrule bound the search by the range, and stop once that valid count is met.
  // An instant cutoff can map behind a valid candidate during rollback.
  // UTC UNTIL plus a day bounds wall times for offsets on either side of zero;
  // keep the exact instant comparison after conversion. Set rrule's own UNTIL
  // so it also stops while seeking a range that starts beyond the cutoff.
  const after = rule.count === undefined ? new Date(+floatingFrom - DAY) : floatingStart;
  const [near, nearStart] = startNear(rule, floatingStart, after);
  const generation = toRRule(
    { ...near, count: undefined, until: typeof rule.until === "string" ? rule.until : undefined },
    nearStart,
  );
  // Neighbouring dates share their samples of the zone, which are slow to take.
  const offsets = new Map<number, number>();
  const offsetAt = (at: number) => {
    let offset = zone === "UTC" ? 0 : offsets.get(at);
    if (offset === undefined) {
      offset = +wallClock(new Date(at), zone) - at;
      offsets.set(at, offset);
    }
    return offset;
  };
  let visited = 0;
  const bounded =
    rule.until === undefined || typeof rule.until === "string"
      ? generation
      : new RRule({
          ...generation.origOptions,
          until: asDate(new Date(Math.min(+rule.until + 86400000, +floatingTo + 86400000))),
        });
  bounded.between(after, new Date(+floatingTo + 86400000), true, (wall) => {
    if (++visited > maxDates) throw new RangeError("Recurrence is too long to expand");
    let date: Date;
    try {
      // DTSTART identifies an explicit instant, including the later overlap.
      date = +wall === +floatingStart ? start : resolveWall(wall, offsetAt);
    } catch {
      return true;
    }
    dates.push({ wall, date });
    return rule.count === undefined || dates.length < rule.count;
  });
  const until =
    rule.until === undefined
      ? Infinity
      : typeof rule.until === "string"
        ? +fromWallClock(new Date(+asDate(rule.until) + 86399999), zone)
        : +asDate(rule.until);
  const exceptions = new Set(
    (rule.exceptDate ?? []).map((ex) => (typeof ex === "string" ? ex : +ex)),
  );
  return dates.flatMap(({ wall, date }) => {
    if (
      +date > until ||
      !overlaps(date) ||
      (exceptions.size &&
        (exceptions.has(+date) || exceptions.has(wall.toISOString().slice(0, 10))))
    )
      return [];
    const convert = (d: Date): CalendarDate =>
      typeof event.start === "string" ? d.toISOString().slice(0, 10) : d;
    return [
      {
        ...event,
        start: convert(date),
        end: event.end === undefined ? undefined : convert(new Date(+date + duration)),
      },
    ];
  });
}
export function computeFireTimes(event: CalendarEvent): Date[] {
  validateEvent(event);
  return (event.reminders ?? [])
    .map(
      (reminder) =>
        reminder.triggerTime ??
        new Date(+asDate(event.start) + durationMilliseconds(reminder.triggerOffset as string)),
    )
    .sort((a, b) => +a - +b);
}
