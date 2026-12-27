// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * Events that repeat. One document holds them all: it says when the first date is, how it repeats
 * (an iCalendar rule), by which time zone's clock, and which days are left out. Every date is known
 * by the day it starts on in that zone, so that a reply to it survives a new starting time.
 */
import type { EventData, RsvpData } from "./model.js";

const DAY = 86_400_000;
/** No event is looked at further than this many dates from its first. */
const MAX_DATES = 20_000;
/** The most dates a rule may count. */
export const MAX_REPEATS = 730;
const MAX_INTERVAL = 99;
/** Only dates between these years are worked out: a day has a year of four digits. */
const [EARLIEST, LATEST] = [Date.UTC(1000, 0, 1), Date.UTC(9999, 0, 1)];

export interface Repeat {
  every: "day" | "week" | "month";
  /** 2 with "week" is every other week. */
  interval: number;
  /** For "month": on the same day of the month, or the same weekday in it ("second Tuesday"). */
  by?: "date" | "weekday";
  /** How many dates there are in all. Never with `until`. */
  count?: number;
  /** The last moment a date may start. */
  until?: Date;
}
/** One date of an event. */
export interface EventDate {
  /** The day it starts on in the event's time zone, "2027-01-07". */
  day: string;
  start: Date;
  end?: Date;
  /** When replies for it are due. */
  deadline?: Date;
  /** The host has called this one off. */
  skipped: boolean;
}
type Timing = Pick<
  EventData,
  "startDate" | "endDate" | "rsvpDeadline" | "repeats" | "timeZone" | "skippedDates"
>;

const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string): Intl.DateTimeFormat {
  let found = clocks.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      calendar: "iso8601",
      numberingSystem: "latn",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    clocks.set(zone, found);
  }
  return found;
}
/** What the zone's clock shows then, as if it were UTC. */
function wallOf(instant: number, zone: string): number {
  const part = Object.fromEntries(
    clock(zone)
      .formatToParts(instant)
      .map(({ type, value }) => [type, Number(value)]),
  ) as Record<string, number>;
  return Date.UTC(
    part.year as number,
    (part.month as number) - 1,
    part.day,
    part.hour,
    part.minute,
    part.second,
  );
}
/** When the zone's clock shows that: the first time if it does twice, and as much later as the
 * clocks jump if it never does. */
function resolveWall(wall: number, zone: string) {
  if (zone === "UTC") return { instant: wall, shifted: false };
  // At a repeated time the offset from the day before gives the first occurrence.
  const before = wall - (wallOf(wall - DAY, zone) - (wall - DAY));
  if (wallOf(before, zone) === wall) return { instant: before, shifted: false };
  const after = wall - (wallOf(wall + DAY, zone) - (wall + DAY));
  if (wallOf(after, zone) === wall) return { instant: after, shifted: false };
  return { instant: before, shifted: true };
}
const instantOf = (wall: number, zone: string): number => resolveWall(wall, zone).instant;
export const dayKey = (date: Date): string => date.toISOString().slice(0, 10);
/** The value a day has in the model. */
export const dayDate = (day: string): Date => new Date(`${day}T00:00:00Z`);

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** Which of its weekdays in the month a day is: 1 to 4, or -1 for the last. */
const ordinalOf = (date: number) => (date > 28 ? -1 : Math.ceil(date / 7));
const ruleInstant = (date: Date) => date.toISOString().replace(/[-:]|\.\d+/g, "");

/** The rule for an event that starts at `start`. */
export function repeatRule(repeat: Repeat, start: Date, zone: string): string {
  const first = new Date(wallOf(+start, zone));
  const freq = { day: "DAILY", week: "WEEKLY", month: "MONTHLY" }[repeat.every];
  return [
    `FREQ=${freq}`,
    repeat.interval > 1 && `INTERVAL=${repeat.interval}`,
    repeat.every === "month" &&
      repeat.by === "weekday" &&
      `BYDAY=${ordinalOf(first.getUTCDate())}${WEEKDAYS[first.getUTCDay()]}`,
    repeat.count !== undefined && `COUNT=${repeat.count}`,
    repeat.count === undefined && repeat.until && `UNTIL=${ruleInstant(repeat.until)}`,
  ]
    .filter(Boolean)
    .join(";");
}

/** How an event repeats; undefined when it doesn't, or in a way that isn't understood here. */
export function repeatOf(event: Timing): Repeat | undefined {
  if (!event.repeats || !event.timeZone) return undefined;
  const named = event.repeats.split(";").map((part) => part.split("=") as [string, string]);
  if (named.some((part) => part.length !== 2)) return undefined;
  const parts = new Map(named);
  const known = ["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL"];
  if (parts.size !== named.length) return undefined;
  if ([...parts.keys()].some((key) => !known.includes(key))) return undefined;
  const every = new Map<string | undefined, Repeat["every"]>([
    ["DAILY", "day"],
    ["WEEKLY", "week"],
    ["MONTHLY", "month"],
  ]).get(parts.get("FREQ"));
  const number = (key: string, most: number) => {
    const value = parts.get(key) ?? "";
    return /^[1-9]\d{0,3}$/.test(value) && Number(value) <= most ? Number(value) : undefined;
  };
  const interval = parts.has("INTERVAL") ? number("INTERVAL", MAX_INTERVAL) : 1;
  const count = number("COUNT", MAX_REPEATS);
  const until = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(parts.get("UNTIL") ?? "");
  const last = until && new Date(until[0].replace(/^(.{4})(..)(..)T(..)(..)/, "$1-$2-$3T$4:$5:"));
  if (!every || !interval) return undefined;
  if (parts.has("COUNT") && (!count || parts.has("UNTIL"))) return undefined;
  for (const date of [event.startDate, event.endDate, event.rsvpDeadline])
    if (date && !(+date >= EARLIEST && +date < LATEST)) return undefined;
  // A rule has whole seconds. Don't accept a date that JavaScript normalized into another day.
  if (
    parts.has("UNTIL") &&
    !(
      last &&
      +last >= Math.floor(+event.startDate / 1000) * 1000 &&
      ruleInstant(last) === parts.get("UNTIL")
    )
  )
    return undefined;
  let first: Date;
  try {
    first = new Date(wallOf(+event.startDate, event.timeZone));
  } catch {
    // Not a time zone this device knows.
    return undefined;
  }
  const by = parts.get("BYDAY");
  // The first date has to be one that the rule names.
  if (
    by !== undefined &&
    (every !== "month" || by !== `${ordinalOf(first.getUTCDate())}${WEEKDAYS[first.getUTCDay()]}`)
  )
    return undefined;
  return {
    every,
    interval,
    ...(every === "month" && { by: by === undefined ? ("date" as const) : ("weekday" as const) }),
    ...(count && { count }),
    ...(last && { until: last }),
  };
}

/** The clock times of its dates in order, as `wallOf` gives them. */
function* walls(first: number, repeat: Repeat): Generator<number> {
  const at = new Date(first);
  // The remainder of a negative timestamp would move every monthly date one day back.
  const time = first - Math.floor(first / DAY) * DAY;
  for (let step = 0; step < MAX_DATES; step++) {
    if (repeat.every !== "month") {
      yield first + step * repeat.interval * (repeat.every === "week" ? 7 : 1) * DAY;
      continue;
    }
    const [year, month] = [at.getUTCFullYear(), at.getUTCMonth() + step * repeat.interval];
    const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    let day = at.getUTCDate();
    if (repeat.by === "weekday") {
      const ordinal = ordinalOf(day);
      const begins = new Date(Date.UTC(year, month, 1)).getUTCDay();
      day = 1 + ((at.getUTCDay() - begins + 7) % 7) + (ordinal === -1 ? 28 : (ordinal - 1) * 7);
      if (day > length) day -= 7;
    }
    // A month without a 31st has no date.
    if (day <= length) yield Date.UTC(year, month, day) + time;
  }
}

/** Which days its dates are on, the ones that are left out included. Quick, however many there are:
 * nothing is looked up in the time zone, except near the end of the rule. */
function* daysOf(event: Timing, repeat: Repeat): Generator<{ day: string; wall: number }> {
  const zone = event.timeZone as string;
  const last = repeat.until && wallOf(+repeat.until, zone);
  let nth = 0;
  for (const wall of walls(wallOf(+event.startDate, zone), repeat)) {
    if (nth === repeat.count || wall >= LATEST) return;
    if (nth && repeat.until && last !== undefined && wall > last - DAY)
      if (instantOf(wall, zone) > +repeat.until) return;
    nth++;
    yield { day: dayKey(new Date(wall)), wall };
  }
}
/** Works out one of its dates. */
function dateAt(
  event: Timing,
  { day, wall }: { day: string; wall: number },
): Omit<EventDate, "skipped"> {
  const { startDate, endDate, rsvpDeadline } = event;
  const zone = event.timeZone as string;
  const first = wallOf(+startDate, zone);
  const start = wall === first ? startDate : new Date(instantOf(wall, zone));
  let deadline = rsvpDeadline;
  if (rsvpDeadline && wall !== first) {
    const due = instantOf(wall - first + wallOf(+rsvpDeadline, zone), zone);
    // A missing local time can jump past the meeting. Keep the first date's lead time then.
    deadline = new Date(due > +start ? +start - (+startDate - +rsvpDeadline) : due);
  }
  return {
    day,
    start,
    ...(endDate && { end: new Date(+start + +endDate - +startDate) }),
    ...(deadline && { deadline }),
  };
}

/** Its dates from `from` on, one that is still going included, up to `most` of them. `only`
 * restricts the result to the given days without converting every other date to an instant. */
export function eventDates(
  event: Timing,
  {
    from,
    only,
    most = only?.size ?? 100,
    skipped = false,
  }: {
    from?: Date;
    only?: ReadonlySet<string>;
    most?: number;
    skipped?: boolean;
  } = {},
): EventDate[] {
  const repeat = repeatOf(event);
  const { startDate, endDate, rsvpDeadline } = event;
  if (!repeat) {
    const once = {
      day: dayKey(startDate),
      start: startDate,
      ...(endDate && { end: endDate }),
      ...(rsvpDeadline && { deadline: rsvpDeadline }),
      skipped: false,
    };
    return (only && !only.has(once.day)) || (from && (endDate ?? startDate) < from) ? [] : [once];
  }
  const length = endDate ? +endDate - +startDate : 0;
  const left = new Set(event.skippedDates?.map(dayKey));
  const dates: EventDate[] = [];
  if (most < 1) return dates;
  for (const each of daysOf(event, repeat)) {
    if (only && !only.has(each.day)) continue;
    // The clock can be a day away from UTC; only dates near enough are worked out.
    if (from && each.wall + length + 2 * DAY < +from) continue;
    if (left.has(each.day) && !skipped) continue;
    const date = dateAt(event, each);
    if (from && (date.end ?? date.start) < from) continue;
    dates.push({ ...date, skipped: left.has(each.day) });
    if (dates.length >= most) break;
  }
  return dates;
}

/** The date that is on or comes next; undefined when all are over. */
export const nextDate = (event: Timing, now = new Date()): EventDate | undefined =>
  eventDates(event, { from: now, most: 1 })[0];

/** The last date, ignoring called-off dates unless asked for. Only that date needs to be
 * converted from the event's local clock to an instant. */
export function lastDate(event: Timing, { skipped = false } = {}): EventDate | undefined {
  const repeat = repeatOf(event);
  if (!repeat) return eventDates(event)[0];
  const left = new Set(event.skippedDates?.map(dayKey));
  let last: { day: string; wall: number } | undefined;
  for (const each of daysOf(event, repeat)) if (skipped || !left.has(each.day)) last = each;
  return last && { ...dateAt(event, last), skipped: left.has(last.day) };
}

/** The event as it is on one of its dates. */
export function onDate<Event extends Timing>(event: Event, date: EventDate): Event {
  const { endDate: _end, rsvpDeadline: _deadline, ...rest } = event;
  return {
    ...rest,
    startDate: date.start,
    ...(date.end && { endDate: date.end }),
    ...(date.deadline && { rsvpDeadline: date.deadline }),
  } as Event;
}
/** The event on the date that is on or comes next, or on its last when all are over. */
export function currentDate<Event extends Timing>(event: Event, now = new Date()): Event {
  if (!repeatOf(event)) return event;
  const date = nextDate(event, now) ?? lastDate(event);
  return date ? onDate(event, date) : event;
}

/** The replies that count for one date: those about every date, and those about this one. The
 * newest of a person's then says whether they come, so answering for all dates later replaces
 * what they said about one. With no day (a one-off invitation), only undated answers count. */
export function repliesOn<Reply extends Pick<RsvpData, "onDate">>(
  replies: readonly Reply[],
  day: string | undefined,
): Reply[] {
  return replies.filter((reply) => !reply.onDate || dayKey(reply.onDate) === day);
}

/** Both checks use the original schedule, including dates that can be restored.
 * Keep a few results so rendering or changing the end needn't scan a long series again. */
const schedules = new Map<string, { shortest: number; shifted: boolean }>();
function inspectSchedule(event: Timing, repeat: Repeat) {
  const zone = event.timeZone as string;
  const key = JSON.stringify([+event.startDate, zone, event.repeats]);
  const known = schedules.get(key);
  if (known) return known;
  let previous: number | undefined;
  let shortest = Infinity;
  let shifted = false;
  for (const { wall } of daysOf(event, repeat)) {
    if (previous === undefined) {
      previous = +event.startDate;
      continue;
    }
    const resolved = resolveWall(wall, zone);
    shortest = Math.min(shortest, resolved.instant - previous);
    shifted ||= resolved.shifted;
    previous = resolved.instant;
  }
  const result = { shortest, shifted };
  if (schedules.size >= 32) schedules.clear();
  schedules.set(key, result);
  return result;
}

/** Does Events move a missing local start forward where iCalendar would omit it? */
export function hasClockGap(event: Timing): boolean {
  const repeat = repeatOf(event);
  return !!repeat && inspectSchedule(event, repeat).shifted;
}

/** Refuses a repetition that can't be kept to. */
export function validateRepeat(event: Timing): void {
  if (event.repeats === undefined) {
    if (event.timeZone !== undefined || event.skippedDates?.length)
      throw new TypeError("Only an event that repeats has a time zone or skipped dates");
    return;
  }
  const repeat = repeatOf(event);
  if (!repeat) throw new TypeError("Choose how the event repeats");
  if (!event.endDate) return;
  const length = +event.endDate - +event.startDate;
  // Each offset is less than a day from UTC. Short events cannot overlap across this gap.
  const days = { day: 1, week: 7, month: 28 }[repeat.every] * repeat.interval;
  if (length > (days - 2) * DAY && length > inspectSchedule(event, repeat).shortest)
    throw new TypeError("Each date has to end before the next one starts");
}
