// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { encodeRef } from "../../../lib/refs";
import { registerOpenCopy } from "../../../lib/session/open-copies";
import {
  type CalendarEvent,
  CalendarHttpError,
  calendarIO,
  expandEvent,
  exportICal,
  isEntryDocument,
  ruleFromICal,
  type StoredItem,
} from "../lib/model";
import type { CalendarAccount } from "./repository";
import type { Deletion } from "./trash";
import { versionOf } from "./undo-change";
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
  /** Why this source's dates cannot be represented by a calendar rule. */
  unavailable?: string | undefined;
  /** What it said when the calendar last got it: what the person changed there since is kept.
   * With null that is unknown and an existing entry is read only. */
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
  /** Only the version made by this add can be undone. */
  createdVersion?: string | undefined;
  outcome: "added" | "updated" | "unchanged";
  calendar: CalendarInfo;
  start: CalendarEvent["start"];
  /** An unknown baseline or a personal series. Only its owner can decide what to change. */
  existing?: StoredItem<CalendarEvent>;
  /** Only when Calendar kept a different schedule. Open an occurrence it actually has. */
  different?: {
    saved: CalendarEvent;
    /** Without the earlier offer the person must decide whether to replace the dates. */
    review?: { offered: CalendarEvent; version: string | null };
  };
}
const COMPARED = ["name", "start", "end", "location", "description"] as const;
type Compared = (typeof COMPARED)[number];
const comparable = (value: CalendarEvent[Compared]) =>
  value instanceof Date ? +value : (value ?? "");
const equal = (a: CalendarEvent, b: CalendarEvent, key: Compared) =>
  comparable(a[key]) === comparable(b[key]);
/** What an invitation says, whatever else the person keeps with their copy of it. */
export const sameEntry = (a: CalendarEvent, b: CalendarEvent) =>
  COMPARED.every((key) => equal(a, b, key));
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
const same = (a: CalendarEvent, b: CalendarEvent) => sameEntry(a, b) && series(a) === series(b);
export const sameSchedule = (a: CalendarEvent, b: CalendarEvent) =>
  equal(a, b, "start") && equal(a, b, "end") && series(a) === series(b);
/** The person made a single thing repeat. No news about it can say which dates to change. */
const madeSeries = (mine: CalendarEvent, next: CalendarEntry, was?: CalendarEntry | null) =>
  !!mine.recurrence && !next.repeats && !was?.repeats;
const scheduleOf = ({ start, end, recurrence, timeZone }: CalendarEvent) => ({
  start,
  end,
  recurrence,
  timeZone,
});

/**
 * An invitation can supply its own previous version. Manual adds cannot. Keep only enough to
 * recognise what was offered last time, never a second copy of a booking or a person's notes.
 * The source and account are part of each comparison, even if the browser record is misplaced.
 */
type Offered = Partial<Record<Compared | "series", string>>;
const historyKey = ({ webId, storageUrl }: CalendarAccount) =>
  `suite:calendar:offered:v1:${webId}\u0000${storageUrl}`;
function offers(key: string): Map<string, Offered> {
  try {
    return new Map(JSON.parse(localStorage.getItem(key) ?? "[]"));
  } catch {
    return new Map();
  }
}
/** A partial or damaged device record is no evidence of a personal edit. */
function knownOffer(value: Offered | undefined): Offered | undefined {
  if (!value) return undefined;
  const fields = [value.start, value.end];
  if (value.series !== undefined) fields.push(value.series);
  return fields.every((hash) => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))
    ? value
    : undefined;
}
function fingerprints(key: string, event: CalendarEvent): Offered {
  const digest = (field: Compared | "series", value: unknown) =>
    bytesToHex(sha256(utf8ToBytes(JSON.stringify([key, event.uid, field, value]))));
  const result: Offered = {};
  for (const field of COMPARED) result[field] = digest(field, event[field] || "");
  // Match the pod's unordered sets and implicit defaults. Existing single-event records
  // have no series field and still compare exactly as before.
  const schedule = series(event);
  if (schedule !== undefined) result.series = digest("series", schedule);
  return result;
}
function remember(key: string, name: string, event: CalendarEvent) {
  const recent = offers(key);
  recent.delete(name);
  recent.set(name, fingerprints(key, event));
  try {
    localStorage.setItem(key, JSON.stringify([...recent].slice(-500)));
  } catch {
    // Without a record the next add will leave differences alone.
  }
}

/** A write finishing after sign-out must not put this account's history back. */
function openHistory(account: CalendarAccount) {
  const key = historyKey(account);
  let live = true;
  const close = registerOpenCopy(account.webId, async () => {
    live = false;
  });
  return {
    key,
    close,
    record(name: string, event: CalendarEvent) {
      if (live) remember(key, name, event);
    },
  };
}

/** Without a known previous value, any difference could be the person's own edit. */
function keepChanges(
  mine: CalendarEvent,
  current: Offered,
  was: Offered | undefined,
  next: CalendarEvent,
): CalendarEvent {
  // Explicit undefined removes the old rule when the offered series becomes a single event.
  const kept = { ...next, recurrence: next.recurrence, timeZone: next.timeZone };
  for (const key of ["name", "location", "description"] as const)
    if (current[key] !== was?.[key]) Object.assign(kept, { [key]: mine[key] });
  // Exceptions and weekdays refer to this start and zone. Preserve a personal schedule together,
  // including the choice to stop repeating. A source change can still update the other fields.
  if (current.start !== was?.start || current.end !== was?.end || current.series !== was?.series)
    Object.assign(kept, scheduleOf(mine));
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
  const { key, close, record } = openHistory(account);
  try {
    const existing = await entryDocuments(io, calendars);
    async function add(
      entry: CalendarEntry,
      name: string,
      offered: CalendarEvent,
    ): Promise<AddedEntry | undefined> {
      const found = existing.get(name);
      if (!found) {
        if (!target) return undefined;
        const url = new URL(name, target.container).href;
        const written = { ...offered, inCalendar: `${target.url}#it` };
        const tag = await io.saveEvent(url, written, { create: true });
        // Some pods only name their version on a read. Never guess at Undo time.
        const createdVersion =
          tag && !tag.startsWith("W/")
            ? tag
            : await versionOf(io.loadEvent, url, written).catch(() => undefined);
        return { url, outcome: "added", calendar: target, start: offered.start, createdVersion };
      }
      const item = await io.loadEvent(found.url);
      if (!item || item.url !== found.url || item.data.uid !== entry.source)
        throw new TypeError("The earlier event could not be identified");
      // A manual add without a baseline has its own review of the dates below.
      const personal = entry.was !== undefined && madeSeries(item.data, entry, entry.was);
      if (entry.reinstate && !personal)
        item.etag = await io.renewEntry(item.url, item.etag as string);
      if (entry.was === null || personal)
        return { ...found, start: item.data.start, outcome: "unchanged", existing: item };
      const was = entry.was
        ? fingerprints(key, entryEvent(entry.was))
        : knownOffer(offers(key).get(name));
      const event = keepChanges(item.data, fingerprints(key, item.data), was, offered);
      const placed: Omit<AddedEntry, "outcome"> = { ...found, start: event.start };
      if (!sameSchedule(event, offered)) {
        placed.different = { saved: item.data };
        if (!was) {
          placed.different.review = { offered, version: item.etag };
          return { ...placed, outcome: "unchanged" };
        }
      }
      if (same(item.data, event)) return { ...placed, outcome: "unchanged" };
      await io.saveEvent(found.url, { ...item.data, ...event }, { etag: item.etag as string });
      return { ...placed, outcome: "updated" };
    }
    const result: AddResult = { entries: [], failed: [] };
    for (const entry of entries)
      try {
        if (entry.unavailable) throw new TypeError(entry.unavailable);
        const name = entryDocumentName(entry.source);
        const offered = entryEvent(entry);
        const added = await add(entry, name, offered);
        if (added) {
          result.entries.push(added);
          if (!added.existing && !added.different?.review) record(name, offered);
        }
      } catch (error) {
        if ((error as { status?: number }).status === 403) result.denied = true;
        result.failed.push(entry.name);
      }
    return result;
  } finally {
    close();
  }
}

/** Replace just the dates the person reviewed, over exactly the version they saw.
 * saveEvent rechecks the document before its conditional PUT. Never recreate a removed entry. */
export async function updateSchedule(
  account: CalendarAccount,
  entry: AddedEntry,
): Promise<AddedEntry> {
  const { different, url, calendar } = entry;
  if (!different?.review) throw new EntryChangedError();
  const { offered, version } = different.review;
  if (!version || version.startsWith("W/") || version === "*")
    throw new EntryChangedError("Calendar can't verify this version. Your dates haven't changed.");
  const { close, record } = openHistory(account);
  try {
    const io = calendarIO(account.fetch, account.storageUrl);
    const next = { ...different.saved, ...scheduleOf(offered) };
    await io.saveEvent(url, next, { etag: version });
    record(entryDocumentName(offered.uid as string), offered);
    return { url, calendar, start: next.start, outcome: "updated" };
  } catch (error) {
    if ((error as { status?: number }).status === 412) throw new EntryChangedError();
    throw error;
  } finally {
    close();
  }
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
  // An answer to one invitation can never decide the scope of a series the person made.
  if (madeSeries(data, next, was)) return { series: { url, start: data.start, name: data.name } };
  if (!etag || etag === "*" || etag.startsWith("W/")) throw new Error("The entry has no version");
  if (confirmed) {
    if (confirmed.url !== url || confirmed.etag !== etag) throw new CalendarHttpError(412, etag);
  } else if (!was || !same(data, entryEvent(was)) || data.reminders?.length)
    return { changed: { url, etag }, differs: !same(data, entryEvent(next)) };
  const { deleteEntry } = await import("./deletion");
  onRemoving?.();
  return { removed: await deleteEntry(account, url, etag) };
}

export class EntryChangedError extends Error {
  constructor(message = "An event changed in Calendar. We kept it.") {
    super(message);
  }
}

/** Takes back only what this call added, over the exact version it wrote. */
export async function removeAdded(
  account: CalendarAccount,
  entries: readonly AddedEntry[],
): Promise<void> {
  const io = calendarIO(account.fetch, account.storageUrl);
  let changed = false;
  for (const { url, outcome, createdVersion } of entries) {
    if (outcome !== "added") continue;
    try {
      const item = await io.loadEvent(url);
      if (!item) continue;
      if (item.url !== url || !createdVersion || item.etag !== createdVersion) changed = true;
      else await io.removeEvent(url, createdVersion);
    } catch (error) {
      // Already gone, as after a first try that stopped half way.
      const { status } = error as { status?: number };
      if (status === 412) changed = true;
      else if (status !== 404) throw error;
    }
  }
  if (changed) throw new EntryChangedError();
}

export function resultMessage({ entries }: AddResult): string {
  const different = entries.find((entry) => entry.different?.review);
  if (different) return `${different.calendar.title} has a different schedule.`;
  const { length } = entries;
  const things = length === 1 ? "" : `${length} events `;
  const titles = [...new Set(entries.map((entry) => entry.calendar.title))].join(" and ");
  if (entries.every((entry) => entry.outcome === "unchanged"))
    return `${things ? `${things}already` : "Already"} in ${titles}`;
  if (entries.some((entry) => entry.outcome === "added"))
    return `${things ? `${things}added` : "Added"} to ${titles}`;
  return `${things ? `${things}updated` : "Updated"} in ${titles}`;
}

/** A person can keep a different time, drop a date, or shorten a series. If the
 * picked day doesn't exist there, omit "at" to open the saved event itself. */
function savedTime(entry: Pick<AddedEntry, "different">, openAt: Date) {
  if (!entry.different) return whole(openAt);
  const { saved } = entry.different;
  if (!saved.recurrence || typeof saved.start === "string") return undefined;
  const day = dateKey(openAt);
  try {
    const dates = expandEvent(
      saved,
      localDate(day),
      localDate(addDays(day, 1)),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      { maxDates: 25_000 },
    );
    const at = dates.find(({ start }) => dateKey(start) === day)?.start;
    return at instanceof Date ? at : undefined;
  } catch {
    // The saved series can exceed the expansion budget. Its own document still opens.
    return undefined;
  }
}

/** Open one series at the picked occurrence, otherwise the earliest entry in its first week. */
export function addedHref(
  entries: readonly Pick<AddedEntry, "url" | "start" | "different">[],
  openAt?: Date,
): string {
  const [first] = [...entries].sort((a, b) => (dateKey(a.start) < dateKey(b.start) ? -1 : 1));
  if (!first) return "/calendar";
  const at = openAt && entries.length === 1 ? savedTime(first, openAt) : undefined;
  const params = new URLSearchParams({
    d: dateKey(at ?? first.start),
    event: encodeRef(first.url),
  });
  if (at) params.set("at", at.toISOString());
  return `/calendar/week?${params}`;
}

export function entriesICal(entries: readonly CalendarEntry[], now = new Date()): string {
  for (const entry of entries) if (entry.unavailable) throw new TypeError(entry.unavailable);
  return exportICal({ events: entries.map(entryEvent), now });
}
