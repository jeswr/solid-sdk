// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { encodeRef } from "../../../lib/refs";
import {
  type CalendarEvent,
  CalendarHttpError,
  calendarIO,
  exportICal,
  isEntryDocument,
  type StoredItem,
} from "../lib/model";
import type { CalendarAccount } from "./repository";
import type { Deletion } from "./trash";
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
  /** What the calendar last got. With null that is unknown and an existing entry is read only. */
  was?: CalendarEntry | null | undefined;
  /** A previous DELETE may still reach the pod after the person changed their mind. */
  reinstate?: boolean | undefined;
}

/** The document an entry lives in, whichever calendar it is in: derived from its source alone. */
export function entryDocumentName(source: string): string {
  return `from-${bytesToHex(sha256(utf8ToBytes(source))).slice(0, 40)}.ttl`;
}
export { isEntryDocument };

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
  // Calendar files hold whole seconds.
  const whole = (date: Date) => new Date(Math.floor(+date / 1000) * 1000);
  const start = whole(entry.start);
  const end =
    typeof entry.end === "string"
      ? localDate(addDays(entry.end, 1))
      : entry.end && whole(entry.end);
  return { ...shared, start, end: end && +end > +start ? end : new Date(+start + 3600000) };
}

export interface AddedEntry {
  url: string;
  outcome: "added" | "updated" | "unchanged";
  calendar: CalendarInfo;
  start: CalendarEvent["start"];
  /** Undo may remove only the version added by this action. */
  etag?: string | null;
  /** An unknown baseline or a personal series. Only its owner can decide what to change. */
  existing?: StoredItem<CalendarEvent>;
}
const COMPARED = ["name", "start", "end", "location", "description"] as const;
type Compared = (typeof COMPARED)[number];
const comparable = (value: CalendarEvent[Compared]) =>
  value instanceof Date ? +value : (value ?? "");
const equal = (a: CalendarEvent, b: CalendarEvent, key: Compared) =>
  comparable(a[key]) === comparable(b[key]);
export const sameEntry = (a: CalendarEvent, b: CalendarEvent) =>
  COMPARED.every((key) => equal(a, b, key));

/** `next`, but with what the person changed in the calendar since it said `was`. */
function keepChanges(mine: CalendarEvent, was: CalendarEvent, next: CalendarEvent): CalendarEvent {
  const kept = { ...next };
  for (const key of ["name", "location", "description"] as const)
    if (!equal(mine, was, key)) Object.assign(kept, { [key]: mine[key] });
  // One without the other could end before it starts.
  if (!equal(mine, was, "start") || !equal(mine, was, "end"))
    Object.assign(kept, { start: mine.start, end: mine.end });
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
  denied?: true;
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
      const written = { ...event, inCalendar: `${target.url}#it` };
      let etag = await io.saveEvent(url, written, { create: true });
      if (!etag || etag.startsWith("W/")) {
        // Some pods only name their version on a read. Never guess at Undo time.
        etag = await import("./undo-change")
          .then(({ versionOf }) => versionOf(io.loadEvent, url, written))
          .catch(() => null);
      }
      return { url, outcome: "added", calendar: target, start: event.start, etag };
    }
    const item = await io.loadEvent(found.url);
    if (!item || item.url !== found.url || item.data.uid !== entry.source)
      throw new TypeError("The earlier entry is not the expected event");
    if (entry.reinstate && !item.data.recurrence) {
      item.etag = await io.renewEntry(item.url, item.etag as string);
    }
    if (entry.was === null || item.data.recurrence)
      return { ...found, start: item.data.start, outcome: "unchanged", existing: item };
    if (entry.was) event = keepChanges(item.data, entryEvent(entry.was), event);
    const placed = { ...found, start: event.start };
    if (sameEntry(item.data, event)) return { ...placed, outcome: "unchanged" };
    await io.saveEvent(found.url, { ...item.data, ...event }, { etag: item.etag as string });
    return { ...placed, outcome: "updated" };
  }
  const result: AddResult = { entries: [], failed: [] };
  for (const entry of entries)
    try {
      const added = await add(entry);
      if (added) result.entries.push(added);
    } catch (error) {
      if ((error as { status?: number }).status === 403) result.denied = true;
      result.failed.push(entry.name);
    }
  return result;
}

export type EntryVersion = Pick<StoredItem<CalendarEvent>, "url" | "etag">;
export type CalendarSeries = Pick<AddedEntry, "url" | "start"> & { name: string };

/** An unknown baseline or any personal change needs a separate decision. Bind that decision
 * to the exact document and version shown, even if the entry moves to another calendar. */
export async function removeEntry(
  account: CalendarAccount,
  calendars: readonly CalendarInfo[],
  next: CalendarEntry,
  was: CalendarEntry | undefined,
  confirmed?: EntryVersion,
  onRemoving?: () => void,
): Promise<
  | "none"
  | { changed: EntryVersion; differs: boolean }
  | { series: CalendarSeries }
  | { removed: Deletion }
> {
  const { source } = next;
  const io = calendarIO(account.fetch, account.storageUrl);
  const found = await findAdded(account, calendars, source);
  const item = found && (await io.loadEvent(found.url));
  if (!item || item.url !== found.url || item.data.uid !== source) return "none";
  const { url, etag, data } = item;
  // An answer to one invitation can never decide the scope of a series deletion.
  if (data.recurrence) return { series: { url, start: data.start, name: data.name } };
  if (!etag || etag === "*" || etag.startsWith("W/")) throw new Error("The entry has no version");
  if (confirmed) {
    if (confirmed.url !== url || confirmed.etag !== etag) throw new CalendarHttpError(412, etag);
  } else if (!was || !sameEntry(data, entryEvent(was)) || data.timeZone || data.reminders?.length)
    return { changed: { url, etag }, differs: !sameEntry(data, entryEvent(next)) };
  const { deleteEntry } = await import("./deletion");
  onRemoving?.();
  return { removed: await deleteEntry(account, url, etag) };
}

/** Takes back only what this call added. A later edit must survive an old Undo. */
export async function removeAdded(
  account: CalendarAccount,
  entries: readonly AddedEntry[],
): Promise<void> {
  const io = calendarIO(account.fetch, account.storageUrl);
  for (const { url, outcome, etag } of entries) {
    if (outcome !== "added") continue;
    try {
      const item = await io.loadEvent(url);
      if (!item) continue;
      if (item.url !== url || !etag || etag !== item.etag)
        throw new CalendarHttpError(412, item.etag);
      await io.removeEvent(url, etag);
    } catch (error) {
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

/** The earliest entry, opened in the week it starts. */
export function addedHref(entries: readonly Pick<AddedEntry, "url" | "start">[]): string {
  const [first] = [...entries].sort((a, b) => (dateKey(a.start) < dateKey(b.start) ? -1 : 1));
  if (!first) return "/calendar";
  return `/calendar/week?${new URLSearchParams({ d: dateKey(first.start), event: encodeRef(first.url) })}`;
}

export function entriesICal(entries: readonly CalendarEntry[], now = new Date()): string {
  return exportICal({ events: entries.map(entryEvent), now });
}
