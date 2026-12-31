// AUTHORED-BY GPT-6.3 Astra
import {
  asDate,
  type CalendarDate,
  type CalendarEvent,
  durationMilliseconds,
  expandEvent,
  fromWallClock,
  validateEvent,
  validateReminder,
  wallClock,
} from "@jeswr/solid-scheduling/events";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { unescapeText } from "../ics/content";
import {
  type EventComponent,
  eventUid,
  type ImportedICal,
  type Property,
  parseEventProperties,
  parseICalAlarm,
  parseICalDate,
  propertyDate,
  propertyZone,
  readICalComponents,
} from "./ical";

class FileProblem extends Error {}
type FileEvent = CalendarEvent & { uid: string };
type FileImport = Omit<ImportedICal, "events"> & { events: FileEvent[] };
const DAY = 86_400_000;
const at = (date: CalendarDate) => +asDate(date);
const field = (item: EventComponent, name: string) => item.properties.find((p) => p.name === name);
const property = (name: string, value: string): Property => ({ name, value, params: "" });
const cancelled = (item: EventComponent) =>
  field(item, "STATUS")?.value.toUpperCase() === "CANCELLED";
const fingerprint = (value: unknown) => bytesToHex(sha256(utf8ToBytes(JSON.stringify(value))));
const shifted = (start: CalendarDate, ms: number) => {
  const end = new Date(at(start) + ms);
  return typeof start === "string" ? end.toISOString().slice(0, 10) : end;
};

// Common Outlook exports use Windows names in place of IANA identifiers.
const zones = new Map([
  ["GMT Standard Time", "Europe/London"],
  ["W. Europe Standard Time", "Europe/Berlin"],
  ["Romance Standard Time", "Europe/Paris"],
  ["Central Europe Standard Time", "Europe/Budapest"],
  ["Eastern Standard Time", "America/New_York"],
  ["Central Standard Time", "America/Chicago"],
  ["Mountain Standard Time", "America/Denver"],
  ["Pacific Standard Time", "America/Los_Angeles"],
  ["US Mountain Standard Time", "America/Phoenix"],
  ["AUS Eastern Standard Time", "Australia/Sydney"],
  ["New Zealand Standard Time", "Pacific/Auckland"],
  ["India Standard Time", "Asia/Kolkata"],
  ["Tokyo Standard Time", "Asia/Tokyo"],
  ["China Standard Time", "Asia/Shanghai"],
]);
const weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
function normalise(p: Property, item: EventComponent): Property {
  // Some exports omit VALUE=DATE on civil dates, especially exception lists.
  if (
    ["DTSTART", "DTEND", "RECURRENCE-ID", "EXDATE", "RDATE"].includes(p.name) &&
    !/;VALUE=/i.test(p.params) &&
    /^\d{8}(?:,\d{8})*$/.test(p.value)
  )
    p = { ...p, params: `${p.params};VALUE=DATE` };
  const zone = propertyZone(p);
  const known = zone && zones.get(zone);
  if (known) return { ...p, params: p.params.replace(zone, known) };
  if (p.name !== "RRULE") return p;
  const value = p.value.toUpperCase();
  // WKST affects which weekdays share an interval in a multi-week rule. The model starts on Monday.
  const start = /(?:^|;)WKST=(MO|TU|WE|TH|FR|SA|SU)(?:;|$)/.exec(value)?.[1];
  const days = /(?:^|;)BYDAY=([^;]+)/.exec(value)?.[1];
  const first = field(item, "DTSTART");
  if (
    start &&
    start !== "MO" &&
    /FREQ=WEEKLY/.test(value) &&
    Number(/INTERVAL=(\d+)/.exec(value)?.[1] ?? 1) > 1 &&
    days &&
    first
  ) {
    // A fortnightly Monday and Wednesday stays together in a Sunday-first calendar.
    // A Sunday and Monday would instead fall in different weeks. Use the local start day.
    const boundary = weekdays.indexOf(start);
    const anchor = (asDate(parseICalDate(first.value.slice(0, 8))).getUTCDay() + 6) % 7;
    if (days.split(",").some((day) => weekdays.indexOf(day) < boundary !== anchor < boundary))
      throw new FileProblem("This repeat uses a different first day of the week.");
  }
  return {
    ...p,
    value: value
      .split(";")
      .filter((part) => !start || !part.startsWith("WKST="))
      .join(";"),
  };
}

/** iCalendar adds weeks and days on the local clock, then hours, minutes and seconds as elapsed time. */
function endAfter(start: CalendarDate, raw: string, zone: string): CalendarDate {
  const duration = raw.replace(/^\+/, "");
  const ms = durationMilliseconds(duration);
  if (!Number.isSafeInteger(ms) || ms <= 0 || (typeof start === "string" && duration.includes("T")))
    throw new FileProblem("The event length is invalid.");
  const days = /^P(\d+)([DW])/.exec(duration);
  if (!days || typeof start === "string" || zone === "UTC") return shifted(start, ms);
  const nominal = Number(days[1]) * (days[2] === "W" ? 7 : 1) * DAY;
  const wall = new Date(+wallClock(start, zone) + nominal);
  return new Date(+fromWallClock(wall, zone, "offset-before") + ms - nominal);
}

function eventZone(start: Property, fallback: string) {
  return start.value.endsWith("Z") ? "UTC" : (propertyZone(start) ?? fallback);
}

type Warn = (message: string) => void;
function inheritedEnd(
  start: CalendarDate,
  master: CalendarEvent,
  duration: string | undefined,
  zone: string,
) {
  if (duration) return endAfter(start, duration, zone);
  return master.end && shifted(start, at(master.end) - at(master.start));
}
/** A change may omit unchanged details. Only the master carries a repeat rule. */
function readEvent(
  item: EventComponent,
  fallback: string,
  warn: Warn,
  master?: CalendarEvent,
  masterDuration?: string,
) {
  const properties = item.properties.filter(
    (p) => !["RECURRENCE-ID", "RDATE", "EXDATE", "DURATION"].includes(p.name),
  );
  const id = field(item, "RECURRENCE-ID");
  // A change of title or location alone can identify the date without moving it.
  const originalTime = id && !field(item, "DTSTART");
  if (originalTime) properties.push({ ...id, name: "DTSTART" });
  if (
    field(item, "EXRULE") ||
    properties.filter((p) => p.name === "RRULE").length > 1 ||
    (id && (field(item, "RRULE") || field(item, "RDATE") || field(item, "EXDATE")))
  )
    throw new FileProblem("This repeat pattern can't be read.");
  const duration = field(item, "DURATION");
  if (duration && field(item, "DTEND"))
    throw new FileProblem("The event gives both an end and a length.");
  const title = field(item, "SUMMARY");
  if (!title?.value.trim()) properties.unshift(property("SUMMARY", "(no title)"));
  // A zero-length appointment is how some calendars export a point in time.
  const end = field(item, "DTEND");
  const { event } = parseEventProperties(
    properties.filter((p) => p !== end),
    [],
    fallback,
  );
  if (end) {
    const date = propertyDate(end, fallback);
    if (typeof date === "string" || typeof event.start === "string" || at(date) !== at(event.start))
      event.end = date;
  }
  const start = properties.find((p) => p.name === "DTSTART") as Property;
  // The original date can be named in UTC even though the series counts local days.
  const zone = originalTime && master ? fallback : eventZone(start, fallback);
  if (event.start instanceof Date && !event.timeZone && !start.value.endsWith("Z"))
    event.timeZone = fallback;
  if (originalTime && master && event.start instanceof Date) event.timeZone = master.timeZone;
  if (
    typeof event.recurrence?.until !== "undefined" &&
    typeof event.recurrence.until !== typeof event.start
  )
    throw new FileProblem("The last repeat and the start use different kinds of date.");
  if (master) {
    if (!title) event.name = master.name;
    event.location ??= master.location;
    event.description ??= master.description;
    if (!item.alarms.length) event.reminders = master.reminders;
    if (!end && !duration && typeof master.start === typeof event.start)
      event.end = inheritedEnd(event.start, master, masterDuration, zone);
  }
  if (duration) {
    event.end = endAfter(event.start, duration.value, zone);
    if (
      event.recurrence &&
      event.start instanceof Date &&
      zone !== "UTC" &&
      /[WD]/.test(duration.value)
    )
      warn("Repeats keep the length of the first event, even when the clocks change.");
  }
  for (const alarm of item.alarms) {
    try {
      // DISPLAY alarms from Apple and Google often say "the day before". The model stores
      // elapsed time, so say when a clock change could make the local hour different.
      const trigger = alarm.find((p) => p.name === "TRIGGER");
      const nominal = trigger && /^[-+]?P.*[WD]/.test(trigger.value);
      const reminder = parseICalAlarm(
        !nominal
          ? alarm
          : alarm.map((p) =>
              p !== trigger
                ? p
                : {
                    ...p,
                    value: `${p.value.startsWith("-") ? "-" : ""}PT${Math.abs(durationMilliseconds(p.value.replace(/^\+/, ""))) / 1000}S`,
                  },
            ),
      );
      validateReminder(reminder);
      event.reminders?.push(reminder);
      if (nominal && zone !== "UTC")
        warn("A day’s notice is 24 hours. Check this reminder when the clocks change.");
    } catch {
      warn("A reminder couldn't be read. The event is still included.");
    }
  }
  validateEvent(event);
  return event;
}

/** Multiple revisions of one meeting can be present in a single export. */
function latest(items: EventComponent[]) {
  return items.reduce((best, next) => {
    const sequence = (item: EventComponent) => Number(field(item, "SEQUENCE")?.value ?? 0);
    const stamp = (item: EventComponent) => field(item, "DTSTAMP")?.value ?? "";
    const order = sequence(next) - sequence(best);
    return order > 0 || (order === 0 && stamp(next) >= stamp(best)) ? next : best;
  });
}

function datesOf(master: CalendarEvent, item: EventComponent, zone: string) {
  const removed = new Map<number, CalendarDate>();
  const extra = new Map<number, CalendarEvent>();
  for (const p of item.properties) {
    if (p.name !== "RDATE" && p.name !== "EXDATE") continue;
    for (const value of p.value.split(",")) {
      const [first, last, ...rest] = value.split("/");
      const date = propertyDate({ ...p, value: first as string }, zone);
      // A date-only exclusion on a timed rule means the meeting on that day in the event's zone.
      const start =
        p.name === "EXDATE" && typeof date === "string" && master.start instanceof Date
          ? fromWallClock(
              new Date(at(date) + (((+wallClock(master.start, zone) % DAY) + DAY) % DAY)),
              zone,
              "offset-before",
            )
          : date;
      if (typeof start !== typeof master.start)
        throw new FileProblem("A repeat uses a different kind of date.");
      if (p.name === "EXDATE") {
        if (last !== undefined) throw new FileProblem("A date to leave out couldn't be read.");
        removed.set(at(start), start);
        continue;
      }
      if (
        rest.length ||
        (last !== undefined) !== /;VALUE=PERIOD(?:;|$)/i.test(p.params) ||
        (last !== undefined && typeof start === "string")
      )
        throw new FileProblem("An extra date couldn't be read.");
      const end =
        last !== undefined
          ? /^\+?P/.test(last)
            ? endAfter(start, last, eventZone({ ...p, value: first as string }, zone))
            : propertyDate({ ...p, value: last }, zone)
          : inheritedEnd(start, master, field(item, "DURATION")?.value, zone);
      const occurrence = { ...master, start, end, recurrence: undefined };
      validateEvent(occurrence);
      extra.set(at(start), occurrence);
      if (extra.size > 10_000) throw new FileProblem("There are more than 10,000 extra dates.");
    }
  }
  return { removed, extra };
}

/** The model stores exceptions, but has no RDATE or RECURRENCE-ID. As in a one-date edit,
 * leave the rule intact and store only genuinely additional or changed dates separately. */
function series(uid: string, items: EventComponent[], fallback: string, warn: Warn) {
  const bases = items.filter((item) => !field(item, "RECURRENCE-ID"));
  const base = bases.length ? latest(bases) : undefined;
  if (bases.length > 1) warn("Only the latest version of this event is included.");
  const master = base && readEvent(base, fallback, warn);
  const duration = base && field(base, "DURATION")?.value;
  const start = base && field(base, "DTSTART");
  const zone = start ? eventZone(start, fallback) : fallback;
  // A changed date keeps its identity if it moves, including on a device in another zone.
  const floating = start && !propertyZone(start) && !start.value.endsWith("Z");
  const seriesId = fingerprint(uid);
  const detachedUid = (original: CalendarDate) => {
    const date = floating && original instanceof Date ? wallClock(original, zone) : original;
    return `occurrence-${fingerprint([seriesId, date])}`;
  };
  const { removed, extra } =
    base && master
      ? datesOf(master, base, zone)
      : { removed: new Map<number, CalendarDate>(), extra: new Map<number, CalendarEvent>() };
  const changes = new Map<number, EventComponent[]>();
  for (const item of items) {
    const id = field(item, "RECURRENCE-ID");
    if (!id) continue;
    if (/;RANGE=/i.test(id.params))
      throw new FileProblem("A change to this and all later repeats couldn't be read.");
    const original = propertyDate(id, zone);
    if (master && typeof original !== typeof master.start)
      throw new FileProblem("A changed repeat uses a different kind of date.");
    const key = at(original);
    removed.set(key, original);
    const revisions = changes.get(key) ?? [];
    revisions.push(item);
    changes.set(key, revisions);
  }
  const singles: FileEvent[] = [];
  if (master && extra.size) {
    const keys = Array.from(extra.keys());
    const generated = new Map(
      expandEvent(master, new Date(Math.min(...keys)), new Date(Math.max(...keys) + 1), zone, {
        maxDates: 25_000,
      }).map((e) => [at(e.start), e]),
    );
    for (const [key, occurrence] of extra) {
      if (removed.has(key)) continue;
      const match = generated.get(key);
      if (match) {
        if (String(match.end) === String(occurrence.end)) continue;
        removed.set(key, occurrence.start);
      }
      singles.push({ ...occurrence, uid: detachedUid(occurrence.start) });
    }
  }
  for (const [key, revisions] of changes) {
    const change = latest(revisions);
    if (cancelled(change)) continue;
    const period = extra.get(key);
    const moved = readEvent(change, zone, warn, period ?? master, period ? undefined : duration);
    singles.push({ ...moved, uid: detachedUid(removed.get(key) as CalendarDate) });
  }
  if (!master) {
    warn("The original series is missing. Only the dates in this file are included.");
    return singles;
  }
  if (master.recurrence) master.recurrence.exceptDate = [...removed.values()];
  else if (removed.has(at(master.start))) return singles;
  return [{ ...master, uid }, ...singles];
}

function problem(error: unknown) {
  const message = (error as Error).message;
  if (error instanceof FileProblem || message.includes("numbered weekdays")) return message;
  if (message.includes("Cancelled")) return "This event was cancelled.";
  if (message.includes("time zone")) return "The time zone wasn't recognised.";
  if (message.includes("duration")) return "The event length is invalid.";
  if (/RRULE|recurrence|weekday/i.test(message)) return "This repeat pattern can't be read.";
  return "The date or time couldn't be read.";
}

/** Read each file separately so an incomplete one cannot swallow the next. One calendar
 * export can put the master in one file and the changed dates in others. Group them together. */
export function importCalendarFile(
  text: string | readonly { name: string; text: string }[],
  floatingTimeZone: string,
): FileImport {
  const files = typeof text === "string" ? [{ name: "", text }] : text;
  const result: FileImport = { events: [], timeZones: [], warnings: [], skipped: 0 };
  const components: EventComponent[] = [];
  for (const file of files) {
    const part = readICalComponents(file.text);
    if (part.result.title) result.title ??= part.result.title;
    for (const event of part.components) components.push(event);
    if (!part.components.length && !part.result.warnings.length)
      result.warnings.push(
        file.name
          ? `${file.name} — No events were found in this file.`
          : "No events were found in this file.",
      );
    for (const warning of part.result.warnings)
      result.warnings.push(
        warning.includes("VTIMEZONE")
          ? "Calendar uses the time zone rules on this device. Check the times after import."
          : `${file.name ? `${file.name} — ` : ""}Part of the calendar file is incomplete.`,
      );
  }
  result.warnings = [...new Set(result.warnings)];
  const groups = new Map<string, EventComponent[]>();
  for (const item of components) {
    const uid = eventUid(item.properties)?.trim() || `event-${fingerprint(item)}`;
    const group = groups.get(uid) ?? [];
    group.push(item);
    groups.set(uid, group);
  }
  for (const [uid, items] of groups) {
    const name = items.map((item) => field(item, "SUMMARY")?.value).find(Boolean);
    const warn = (message: string) =>
      result.warnings.push(name ? `${unescapeText(name)} — ${message}` : message);
    try {
      for (const item of items) item.properties = item.properties.map((p) => normalise(p, item));
      const events = series(uid, items, floatingTimeZone, warn);
      for (const event of events) {
        result.events.push(event);
        result.timeZones.push(event.timeZone);
      }
    } catch (error) {
      result.skipped += items.length;
      const message = (error as Error).message;
      if (message === "Invalid IANA time zone" && components.length === 1)
        result.warnings.push(message);
      else warn(problem(error));
    }
  }
  return result;
}
