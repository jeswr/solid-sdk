// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { encodeRef } from "../../../lib/refs";
import { type CalendarEvent, calendarIO, exportICal, ruleFromICal } from "../lib/model";
import type { CalendarAccount } from "./repository";
import { addDays, type CalendarInfo, dateKey, localDate } from "./view";

/** A dated thing in another app (a flight, a public event) offered to the person's calendar. */
export interface CalendarEntry {
  /** Stable IRI of the thing the entry is about. Adding it again updates that entry instead of making a second. */
  source: string;
  name: string;
  /** A Date for a timed entry, "YYYY-MM-DD" for all day. An all-day `end` is the last day, inclusive. */
  start: Date | string;
  end?: Date | string | undefined;
  location?: string | undefined;
  description?: string | undefined;
  /** An iCalendar rule for a timed series. Exceptions are the instants the dates would start. */
  repeats?: string | undefined;
  timeZone?: string | undefined;
  exceptDate?: Date[] | undefined;
  /** What it said when the calendar last got it: what the person changed there since is kept. */
  was?: CalendarEntry | undefined;
}

/** The document an entry lives in, whichever calendar it is in: derived from its source alone. */
export function entryDocumentName(source: string): string {
  return `from-${bytesToHex(sha256(utf8ToBytes(source))).slice(0, 40)}.ttl`;
}
export function isEntryDocument(url: string): boolean {
  return /\/from-[0-9a-f]{40}\.ttl$/.test(url);
}

/** The calendar used last in Calendar itself; the same key its editor writes. */
export const lastCalendarKey = (webId: string) => `suite:calendar:last:${webId}`;
/** Where a new entry goes unless the person says otherwise: the calendar they used last. */
export function usualCalendar(
  webId: string,
  calendars: readonly CalendarInfo[],
): CalendarInfo | undefined {
  let last: string | null = null;
  try {
    last = localStorage.getItem(lastCalendarKey(webId));
  } catch {
    /* Private browsing: nothing was kept. */
  }
  return calendars.find(({ url }) => url === last) ?? calendars[0];
}

// Both the file and the link to an occurrence use whole seconds.
const whole = (date: Date) => new Date(Math.floor(+date / 1000) * 1000);

/** The calendar event for an entry. The model's end is exclusive and must follow the start. */
export function entryEvent(entry: CalendarEntry): CalendarEvent {
  const text = (value: string | undefined) => value?.trim() || undefined;
  const shared = {
    name: entry.name.trim() || "Untitled event",
    location: text(entry.location),
    description: text(entry.description),
    uid: entry.source,
  };
  if (typeof entry.start === "string") {
    const last = entry.end === undefined ? entry.start : dateKey(entry.end);
    return {
      ...shared,
      start: entry.start,
      end: addDays(last < entry.start ? entry.start : last, 1),
    };
  }
  const start = whole(entry.start);
  const end =
    typeof entry.end === "string"
      ? localDate(addDays(entry.end, 1))
      : entry.end && whole(entry.end);
  return {
    ...shared,
    start,
    end: end && +end > +start ? end : new Date(+start + 3600000),
    ...(entry.repeats &&
      entry.timeZone && {
        timeZone: entry.timeZone,
        recurrence: {
          ...ruleFromICal(entry.repeats, entry.timeZone),
          exceptDate: entry.exceptDate?.map(whole),
        },
      }),
  };
}

export interface AddedEntry {
  url: string;
  outcome: "added" | "updated" | "unchanged";
  calendar: CalendarInfo;
  start: CalendarEvent["start"];
}
const COMPARED = ["name", "start", "end", "location", "description"] as const;
type Compared = (typeof COMPARED)[number];
const equal = (a: CalendarEvent, b: CalendarEvent, key: Compared) =>
  (a[key] ? String(a[key]) : "") === (b[key] ? String(b[key]) : "");
/** The pod stores sets in no particular order and may return an empty set for an absent field. */
function series({ recurrence: rule, timeZone }: CalendarEvent) {
  if (!rule) return timeZone;
  const sorted = (values: readonly (string | number | Date)[] = []) =>
    values.map((value) => (value instanceof Date ? +value : value)).sort();
  return JSON.stringify([
    timeZone,
    rule.frequency,
    rule.interval ?? 1,
    rule.count,
    rule.until,
    sorted(rule.byDay),
    sorted(rule.byMonthDay),
    sorted(rule.byMonth),
    sorted(rule.exceptDate),
  ]);
}
const same = (a: CalendarEvent, b: CalendarEvent) =>
  COMPARED.every((key) => equal(a, b, key)) && series(a) === series(b);

/** `next`, but with what the person changed in the calendar since it said `was`. */
function keepChanges(mine: CalendarEvent, was: CalendarEvent, next: CalendarEvent): CalendarEvent {
  const kept = { ...next };
  for (const key of ["name", "location", "description"] as const)
    if (!equal(mine, was, key)) Object.assign(kept, { [key]: mine[key] });
  // Keep a personal schedule together. Exceptions and weekdays refer to that start and zone.
  if (!equal(mine, was, "start") || !equal(mine, was, "end") || series(mine) !== series(was))
    Object.assign(kept, {
      start: mine.start,
      end: mine.end,
      recurrence: mine.recurrence,
      timeZone: mine.timeZone,
    });
  return kept;
}

/** Every entry document already in the person's calendars, by its file name. */
async function entryDocuments(
  io: ReturnType<typeof calendarIO>,
  calendars: readonly CalendarInfo[],
): Promise<Map<string, { url: string; calendar: CalendarInfo }>> {
  const lists = await Promise.all(
    calendars.map(async (calendar) => {
      try {
        return (await io.listResources(calendar.container)).map((url) => ({ url, calendar }));
      } catch (error) {
        // A calendar without an events folder yet has nothing in it.
        if ((error as { status?: number }).status === 404) return [];
        throw error;
      }
    }),
  );
  return new Map(
    lists
      .flat()
      .filter(({ url }) => isEntryDocument(url))
      .map((found) => [new URL(found.url).pathname.split("/").at(-1) as string, found]),
  );
}

/** The event that was made for this source before, wherever the person has moved it since. */
export async function findAdded(
  account: CalendarAccount,
  calendars: readonly CalendarInfo[],
  source: string,
): Promise<{ url: string; calendar: CalendarInfo } | undefined> {
  const io = calendarIO(account.fetch, account.storageUrl);
  return (await entryDocuments(io, calendars)).get(entryDocumentName(source));
}

export interface AddResult {
  entries: AddedEntry[];
  /** Names of the entries that could not be saved; adding again retries them. */
  failed: string[];
}
/**
 * Adds each entry to `target`, or brings the event made for it earlier up to date in whichever
 * calendar it now is. The person's own reminders, time zone and calendar are kept. Entries go
 * one at a time, and one that fails does not stop the rest. Without a `target`, only entries that
 * are already there change.
 */
export async function addEntries(
  account: CalendarAccount,
  calendars: readonly CalendarInfo[],
  target: CalendarInfo | undefined,
  entries: readonly CalendarEntry[],
): Promise<AddResult> {
  const io = calendarIO(account.fetch, account.storageUrl);
  const existing = await entryDocuments(io, calendars);
  async function add(entry: CalendarEntry): Promise<AddedEntry | undefined> {
    let event = entryEvent(entry);
    const name = entryDocumentName(entry.source);
    const found = existing.get(name);
    if (!found) {
      if (!target) return undefined;
      const url = new URL(name, target.container).href;
      await io.saveEvent(url, { ...event, inCalendar: `${target.url}#it` }, { create: true });
      return { url, outcome: "added", calendar: target, start: event.start };
    }
    const item = await io.loadEvent(found.url);
    if (!item) throw new TypeError("The earlier entry is not a readable event");
    // A series that became a single invitation loses its old rule. Other sources do not
    // offer schedules and leave the person's own zone and recurrence alone.
    if (!event.recurrence) {
      if (entry.was?.repeats || ("repeats" in entry && item.data.recurrence))
        Object.assign(event, { recurrence: undefined, timeZone: undefined });
      else Object.assign(event, { recurrence: item.data.recurrence, timeZone: item.data.timeZone });
    }
    if (entry.was) event = keepChanges(item.data, entryEvent(entry.was), event);
    const placed = { ...found, start: event.start };
    if (same(item.data, event)) return { ...placed, outcome: "unchanged" };
    await io.saveEvent(found.url, { ...item.data, ...event }, { etag: item.etag as string });
    return { ...placed, outcome: "updated" };
  }
  const result: AddResult = { entries: [], failed: [] };
  for (const entry of entries)
    try {
      const added = await add(entry);
      if (added) result.entries.push(added);
    } catch {
      result.failed.push(entry.name);
    }
  return result;
}

/**
 * Takes the entry for `source` out of whichever calendar it is in. With `was`, one that the
 * person has changed since it said that stays.
 */
export async function removeEntry(
  account: CalendarAccount,
  calendars: readonly CalendarInfo[],
  source: string,
  was?: CalendarEntry,
): Promise<"none" | "removed" | "changed"> {
  const io = calendarIO(account.fetch, account.storageUrl);
  const found = (await entryDocuments(io, calendars)).get(entryDocumentName(source));
  const item = found && (await io.loadEvent(found.url));
  if (!item) return "none";
  if (was && !same(item.data, entryEvent(was))) return "changed";
  await io.removeEvent(found.url, item.etag as string);
  return "removed";
}

/** Takes back only what this call added, and only the version that is there now. */
export async function removeAdded(
  account: CalendarAccount,
  entries: readonly AddedEntry[],
): Promise<void> {
  const io = calendarIO(account.fetch, account.storageUrl);
  for (const { url, outcome } of entries) {
    if (outcome !== "added") continue;
    try {
      const item = await io.loadEvent(url);
      if (item) await io.removeEvent(url, item.etag as string);
    } catch (error) {
      // Already gone, as after a first try that stopped half way.
      if ((error as { status?: number }).status !== 404) throw error;
    }
  }
}

export function resultMessage({ entries }: AddResult): string {
  const { length } = entries;
  const things = length === 1 ? "" : `${length} events `;
  const titles = [...new Set(entries.map((entry) => entry.calendar.title))].join(" and ");
  if (entries.every((entry) => entry.outcome === "unchanged"))
    return `${things ? `${things}already` : "Already"} in ${titles}`;
  if (entries.some((entry) => entry.outcome === "added"))
    return `${things ? `${things}added` : "Added"} to ${titles}`;
  return `${things ? `${things}updated` : "Updated"} in ${titles}`;
}

/** Open one series at the picked occurrence, otherwise the earliest entry in its first week. */
export function addedHref(entries: readonly AddedEntry[], openAt?: Date): string {
  const [first] = [...entries].sort((a, b) => (dateKey(a.start) < dateKey(b.start) ? -1 : 1));
  if (!first) return "/calendar";
  const at = openAt && entries.length === 1 ? whole(openAt) : undefined;
  const params = new URLSearchParams({
    d: dateKey(at ?? first.start),
    event: encodeRef(first.url),
  });
  if (at) params.set("at", at.toISOString());
  return `/calendar/week?${params}`;
}

export function entriesICal(entries: readonly CalendarEntry[], now = new Date()): string {
  return exportICal({ events: entries.map(entryEvent), now });
}
