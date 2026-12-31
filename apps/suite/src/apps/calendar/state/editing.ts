// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { asDate, validateEvent } from "@jeswr/solid-scheduling/events";
import { decodeRef, encodeRef } from "../../../lib/refs";
import {
  type CalendarDate,
  type CalendarEvent,
  calendarIO,
  expandEvent,
  fromWallClock,
  importICal,
  type RecurrenceRule,
  type StoredItem,
  wallClock,
} from "../lib/model";
import { EventQuickAddError, namesClock, parseEventQuickAdd } from "../lib/quickadd";
import { entryDocumentName, isEntryDocument } from "./add-to-calendar";
import type { WrittenChange } from "./outbox";
import type { CalendarAccount, EventWrite } from "./repository";
import { accountOf, type CalendarInfo, dateKey, type Occurrence } from "./view";
import { isRefusal } from "./write-status";

/** The calendar whose events folder an address is in. */
export const calendarHolding = (
  calendars: readonly CalendarInfo[],
  url: string,
): CalendarInfo | undefined =>
  calendars.find((c) => podScopedUrl(c.container, url, { allowRoot: false }));
/** The account that reads and writes the event at an address. */
export const accountHolding = (
  account: CalendarAccount,
  calendars: readonly CalendarInfo[],
  url: string,
): CalendarAccount => accountOf(account, calendarHolding(calendars, url) ?? {});
export function eventDocument(
  url: string,
  pod: string,
  calendars: readonly CalendarInfo[],
): string {
  const parsed = new URL(url);
  const calendar = calendarHolding(calendars, url);
  if (
    parsed.hash ||
    parsed.search ||
    parsed.pathname.endsWith("/") ||
    !calendar ||
    !podScopedUrl(calendar.shared?.account.storageUrl ?? pod, url, { allowRoot: false })
  )
    throw new TypeError("Event is outside your calendars");
  return parsed.href;
}
export function decodeEventRef(
  ref: string,
  pod: string,
  calendars: readonly CalendarInfo[],
): string {
  return eventDocument(decodeRef(ref), pod, calendars);
}
export function editorHref(url: string, start: CalendarDate, returnTo: string): string {
  return `/calendar/e/${encodeRef(url)}?${new URLSearchParams({ occurrence: typeof start === "string" ? start : start.toISOString(), return: returnTo })}`;
}
/** The editor on a new event; a reload still has its time and calendar. */
export function newEventHref(
  { start, end, inCalendar }: Pick<CalendarEvent, "start" | "end" | "inCalendar">,
  returnTo: string,
): string {
  const text = (date: CalendarDate) => (typeof date === "string" ? date : date.toISOString());
  return `/calendar/e/new?${new URLSearchParams({
    start: text(start),
    ...(end === undefined ? {} : { end: text(end) }),
    ...(inCalendar ? { cal: inCalendar } : {}),
    return: returnTo,
  })}`;
}
/** The event the words make, or an event called that at the time chosen (`timeUnread`). */
export function quickDraft(
  title: string,
  slot: CalendarEvent,
  now: Date,
  tz: string,
): CalendarEvent {
  try {
    const parsed = parseEventQuickAdd(title, { now, tz, date: dateKey(slot.start) });
    const start = parsed.allDay ? parsed.start : new Date(parsed.start);
    const end = parsed.end
      ? parsed.allDay
        ? parsed.end
        : new Date(parsed.end)
      : parsed.allDay
        ? new Date(+asDate(start) + 86400000).toISOString().slice(0, 10)
        : new Date(+asDate(start) + 3600000);
    const recurrence = parsed.rrule
      ? importICal(
          `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:quick\nSUMMARY:Quick\nDTSTART;VALUE=DATE:20261101\nRRULE:${parsed.rrule}\nEND:VEVENT\nEND:VCALENDAR`,
        ).events[0]?.recurrence
      : undefined;
    return {
      ...slot,
      name: parsed.title,
      start,
      end,
      location: parsed.location,
      recurrence,
    };
  } catch (error) {
    // Words that make no time, "Review the 2027 plan", are what the event is called. When it is
    // stays as chosen, and the form says so.
    if (error instanceof EventQuickAddError && error.code !== "invalid-input")
      return { ...slot, name: title.trim() };
    throw error;
  }
}
/**
 * What a typed title says about when the event is, on top of what the form holds; undefined when
 * it says nothing, or repeats an event that already repeats. A place already filled in stays, and
 * the one in the title stays in the title.
 */
export function readTitle(
  title: string,
  slot: CalendarEvent,
  now: Date,
  tz: string,
): CalendarEvent | undefined {
  let read: CalendarEvent;
  try {
    read = quickDraft(title, slot, now, tz);
    validateEvent({ ...read, inCalendar: undefined });
  } catch {
    return undefined;
  }
  // `quickDraft` gives back the title itself when it found no time in it.
  if (read.name === title.trim() || (read.recurrence && slot.recurrence)) return undefined;
  return {
    ...read,
    recurrence: read.recurrence ?? slot.recurrence,
    ...(slot.location
      ? {
          location: slot.location,
          name: read.location ? `${read.name} at ${read.location}` : read.name,
        }
      : {}),
  };
}
/** The words name a time of day that `quickDraft` could not use, so it isn't when the event is. */
export const timeUnread = (title: string, draft: Pick<CalendarEvent, "name">): boolean =>
  draft.name === title.trim() && namesClock(title);
export type SeriesMode = "this" | "following" | "all";
export interface SeriesPlan {
  original: CalendarEvent | null;
  created?: CalendarEvent;
}
/** Match the editor's inclusive civil end date to the DTSTART kind, at second precision. */
export function editorRecurrence(
  rule: RecurrenceRule | undefined,
  start: CalendarDate,
  timeZone: string,
): RecurrenceRule | undefined {
  if (!rule || rule.until === undefined) return rule;
  const until =
    typeof start === "string"
      ? typeof rule.until === "string"
        ? rule.until
        : wallClock(rule.until, timeZone).toISOString().slice(0, 10)
      : typeof rule.until === "string"
        ? fromWallClock(new Date(+asDate(rule.until) + 86399000), timeZone)
        : rule.until;
  return { ...rule, until };
}
/** Pure plan; persist any replacement before touching the original. */
export function planSeriesEdit(
  master: CalendarEvent,
  occurrence: CalendarDate,
  edited: CalendarEvent | null,
  mode: SeriesMode,
  timeZone: string,
): SeriesPlan {
  if (edited) validateEvent(edited);
  const rule = master.recurrence;
  if (!rule) return { original: edited };
  validateEvent(master);
  timeZone = master.timeZone ?? timeZone;
  const at = asDate(occurrence);
  // Civil dates have no UTC offset. Interpret them in the target timed zone on conversion.
  const floating = (date: CalendarDate) =>
    typeof date === "string" ? asDate(date) : wallClock(date, timeZone);
  const delta = edited ? +floating(edited.start) - +floating(occurrence) : 0;
  const shift = (date: CalendarDate): CalendarDate => {
    const wall = new Date(+floating(date) + delta);
    return typeof edited?.start === "string"
      ? wall.toISOString().slice(0, 10)
      : fromWallClock(wall, timeZone);
  };
  const shiftedRule = (event: CalendarEvent, exceptions = event.recurrence?.exceptDate) =>
    event.recurrence ? { ...event.recurrence, exceptDate: exceptions?.map(shift) } : undefined;
  const generated = expandEvent(
    { ...master, recurrence: { ...rule, exceptDate: [] } },
    asDate(master.start),
    new Date(+at + 1),
    timeZone,
  );
  const index = generated.findIndex((e) => +asDate(e.start) === +at);
  if (index < 0) throw new TypeError("Occurrence is outside this series");
  if (mode === "all") {
    if (!edited) return { original: null };
    const start = shift(master.start);
    const duration =
      edited.end === undefined ? undefined : +asDate(edited.end) - +asDate(edited.start);
    const end =
      duration === undefined
        ? undefined
        : typeof start === "string"
          ? new Date(+asDate(start) + duration).toISOString().slice(0, 10)
          : new Date(+asDate(start) + duration);
    return {
      original: { ...edited, start, end, recurrence: shiftedRule(edited), uid: master.uid },
    };
  }
  if (mode === "this")
    return {
      original: {
        ...master,
        recurrence: { ...rule, exceptDate: [...(rule.exceptDate ?? []), occurrence] },
      },
      ...(edited ? { created: { ...edited, uid: undefined, recurrence: undefined } } : {}),
    };
  const zone = typeof occurrence === "string" ? "UTC" : timeZone;
  const day = wallClock(at, zone).toISOString().slice(0, 10);
  const until =
    typeof occurrence === "string"
      ? new Date(+asDate(day) - 86400000).toISOString().slice(0, 10)
      : new Date(Math.floor(+at / 1000) * 1000 - 1000);
  const original =
    index === 0 ? null : { ...master, recurrence: { ...rule, count: undefined, until } };
  if (!edited) return { original };
  const nextRule = edited.recurrence;
  return {
    original,
    created: {
      ...edited,
      uid: undefined,
      recurrence: nextRule
        ? {
            ...nextRule,
            count:
              nextRule.count !== undefined && nextRule.count === rule.count
                ? nextRule.count - index
                : nextRule.count,
            exceptDate: (nextRule.exceptDate ?? rule.exceptDate)
              ?.filter((ex) => +asDate(ex) >= +at)
              .map(shift),
          }
        : undefined,
    },
  };
}
// AUTHORED-BY Claude Opus 5.5
/** The event mutation surface (`useEventMutations`) that series saves need. */
export interface SeriesMutations {
  /** A durable compound writer; false falls back to in-memory compensation. */
  compound?:
    | ((
        created: Extract<EventWrite, { kind: "create" }>,
        original: Exclude<EventWrite, { kind: "create" }>,
        replacement: SeriesReplacement,
        operation: { mode: SeriesMode; action: "edit" | "delete" },
      ) => Promise<boolean>)
    | undefined;
  resolve(url: string, etag: string | null, requireConfirmation?: boolean): Promise<string>;
  create(url: string, data: CalendarEvent, requireConfirmation?: boolean): Promise<void>;
  update(
    url: string,
    data: CalendarEvent,
    etag: string,
    requireConfirmation?: boolean,
    /** Replaces the version named and no other, whatever this tab has saved since. */
    exact?: boolean,
  ): Promise<void>;
  delete(
    url: string,
    etag: string,
    requireConfirmation?: boolean,
    exact?: boolean,
    /** Where in Trash a copy goes first. */
    keep?: string,
  ): Promise<void>;
  /** The change that saved exactly this data at this address from here. */
  written?(url: string, data: CalendarEvent): WrittenChange | undefined;
  /** What takes back a deletion that has not been sent; undefined when none is waiting. */
  withdrawal?(url: string): (() => boolean) | undefined;
  /** Display a write without sending it; returns the function that removes the preview. */
  preview?(write: EventWrite): () => void;
}
/** A confirmed replacement created by an unfinished compound save; removed on failure/retry. */
export interface SeriesReplacement {
  current: { url: string; etag: string | null; durable?: boolean } | undefined;
  /** A caller with more work to do can check a move whose last response was lost. */
  trackMove?(check: () => Promise<string | undefined>, finish?: () => Promise<void>): void;
}
export async function removeReplacement(
  mutations: SeriesMutations,
  replacement: SeriesReplacement,
): Promise<void> {
  const pending = replacement.current;
  if (!pending) return;
  if (!pending.durable) await mutations.delete(pending.url, pending.etag ?? "", true);
  replacement.current = undefined;
}
/**
 * Persist a `planSeriesEdit` plan (shared by the editor and drag-and-drop): any replacement
 * is confirmed before the original changes, and compound saves require confirmed prerequisites.
 * Return the address of the edited event, which may be new for a move or split.
 */
export async function applySeriesPlan({
  plan,
  source,
  mode,
  target,
  mutations,
  replacement,
  invitation,
  newId = () => crypto.randomUUID(),
}: {
  plan: SeriesPlan;
  source: StoredItem<CalendarEvent>;
  mode: SeriesMode;
  target: CalendarInfo;
  mutations: SeriesMutations;
  replacement: SeriesReplacement;
  /** Save a single event under its invitation's identity, confirmed before anyone is invited. */
  invitation?: string;
  newId?: () => string;
}): Promise<string> {
  let written = source.url;
  // Finish a failed compensation before retrying, so a retry cannot duplicate replacements.
  await removeReplacement(mutations, replacement);
  // A document split off a stored series keeps the series' Place or IRI location (sst-j7vy).
  const retained = source.url ? { retainFrom: source.url } : {};
  const moving =
    source.url &&
    plan.original &&
    (plan.original.inCalendar !== source.data.inCalendar ||
      (invitation && source.data.uid !== invitation)) &&
    mode === "all";
  // An event added from another app keeps its name and source when it moves to another calendar,
  // so that adding it again there finds it instead of making a second. In someone else's calendar
  // nothing says where in the person's own storage it came from.
  const added = moving && !target.shared && isEntryDocument(source.url);
  const createUrl = () => {
    const name = invitation
      ? entryDocumentName(invitation)
      : added
        ? (source.url.split("/").at(-1) as string)
        : `${newId()}.ttl`;
    return new URL(name, target.container).href;
  };
  const newUid = () => invitation ?? (added ? source.data.uid : newId());
  const create = async (event: CalendarEvent, compound: boolean) => {
    const url = createUrl();
    written = url;
    await mutations.create(url, { ...event, uid: newUid(), ...retained }, compound || !!invitation);
    if (compound) {
      replacement.current = { url, etag: null };
      replacement.current.etag = await mutations.resolve(url, null);
    }
    return url;
  };
  const compound = Boolean(plan.created || moving);
  // Compound operations require confirmed prerequisites; ordinary edits can stay queued offline.
  const etag = source.url
    ? await mutations.resolve(source.url, source.etag, compound || !!invitation)
    : "";
  // The replacement is written before the series changes; preview the series change at once
  // so the old occurrence doesn't sit beside its replacement while that write confirms.
  const release =
    compound && source.url
      ? mutations.preview?.(
          plan.original && !moving
            ? { kind: "update", url: source.url, data: plan.original, etag }
            : { kind: "delete", url: source.url, etag },
        )
      : undefined;
  const createdData = moving ? plan.original : plan.created;
  if (createdData && source.url && mutations.compound) {
    try {
      const url = createUrl();
      const handled = await mutations.compound(
        {
          kind: "create",
          url,
          data: { ...createdData, uid: newUid(), ...retained },
        },
        plan.original && !moving
          ? { kind: "update", url: source.url, data: plan.original, etag }
          : { kind: "delete", url: source.url, etag },
        replacement,
        { mode, action: "edit" },
      );
      if (handled) {
        release?.();
        return url;
      }
    } catch (error) {
      release?.();
      throw error;
    }
  }
  try {
    if (moving && plan.original) await create(plan.original, true);
    else if (plan.created) await create(plan.created, true);
    if (source.url) {
      if (plan.original && !moving)
        await mutations.update(source.url, plan.original, etag, compound || !!invitation);
      else await mutations.delete(source.url, etag, compound);
    } else if (plan.original) await create(plan.original, false);
  } catch (failure) {
    const version = replacement.current?.etag;
    if (moving && version && !isRefusal(failure)) {
      // The copy is confirmed, but the original DELETE may still land. The editor
      // must verify the copy before it can finish the move without a journal.
      replacement.current = undefined;
      replacement.trackMove?.(
        async () => version,
        () => mutations.delete(source.url, etag, true, true),
      );
      throw failure;
    }
    // Compensate before the preview goes, so the old occurrence never shows beside a
    // replacement; if that delete fails, `replacement` keeps it for the caller to retry.
    await removeReplacement(mutations, replacement).catch(() => undefined);
    throw failure;
  } finally {
    release?.();
  }
  replacement.current = undefined;
  return written;
}
/**
 * The latest local intent for an event: its item, null while its deletion is under way, undefined
 * if there is none. Once deleted, only the pod knows: it may have been put back since.
 */
export function localEventItem(
  url: string,
  writes: readonly EventWrite[],
): StoredItem<CalendarEvent> | null | undefined {
  const local = [...writes].reverse().find((w) => w.url === url);
  if (!local) return undefined;
  if (local.kind === "delete") return local.confirmation ? undefined : null;
  return {
    url,
    etag: local.confirmation?.etag ?? (local.kind === "update" ? local.etag : null),
    data: local.data,
  };
}
/** Fill a stored event's calendar from the container that holds it. */
export function withSourceCalendar(
  item: StoredItem<CalendarEvent>,
  calendars: readonly CalendarInfo[],
): StoredItem<CalendarEvent> {
  const source = calendarHolding(calendars, item.url);
  const held = source ? `${source.url}#it` : undefined;
  // In another person's calendar, what an event says about its calendar is not relied on.
  const inCalendar = source?.shared ? held : (item.data.inCalendar ?? held);
  return { ...item, data: { ...item.data, inCalendar } };
}
const datesOf = ({ start, end, timeZone, recurrence }: CalendarEvent) =>
  JSON.stringify([start, end, timeZone, recurrence]);

/** Rebase an open form on a newer version. Only take fields the person left alone.
 * The start, end, zone and repeat rule belong together. A changed series may no longer
 * contain the occurrence being edited, so it needs a new choice from the calendar. */
export function reviewChanges(
  before: CalendarEvent,
  latest: CalendarEvent,
  draft: CalendarEvent,
  editedWhen: boolean,
) {
  const fields = (["name", "location", "description", "reminders"] as const).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(latest[key]),
  );
  const dates = datesOf(before) !== datesOf(latest);
  const blocked =
    before.uid !== latest.uid ||
    before.inCalendar !== latest.inCalendar ||
    (dates && Boolean(before.recurrence || latest.recurrence));
  const event = { ...draft };
  const takeDates = dates && !editedWhen && datesOf(before) === datesOf(draft);
  if (!blocked) {
    for (const key of fields) {
      if (JSON.stringify(draft[key]) === JSON.stringify(before[key]))
        Object.assign(event, { [key]: latest[key] });
    }
    if (takeDates) {
      event.start = latest.start;
      event.end = latest.end;
      event.timeZone = latest.timeZone;
    }
  }
  return { event, fields, latest, dates, takeDates, blocked };
}
/** The stored event, or undefined when there is none there any more. */
export async function storedEvent(
  account: CalendarAccount,
  url: string,
): Promise<StoredItem<CalendarEvent> | undefined> {
  try {
    return await calendarIO(account.fetch, account.storageUrl).loadEvent(url);
  } catch (error) {
    const { status } = error as { status?: number };
    if (status === 404 || status === 410) return undefined;
    throw error;
  }
}
/** What a change to an occurrence is planned against: the event itself, or its series' master. */
export async function occurrenceSource(
  account: CalendarAccount,
  calendars: readonly CalendarInfo[],
  writes: readonly EventWrite[],
  { url, etag, data }: Pick<Occurrence, "url" | "etag" | "data">,
): Promise<StoredItem<CalendarEvent>> {
  if (!data.recurrence) return withSourceCalendar({ url, etag, data }, calendars);
  const local = localEventItem(url, writes);
  const item =
    local === undefined
      ? await storedEvent(calendarHolding(calendars, url)?.shared?.reader ?? account, url)
      : local;
  if (!item) throw new Error("This event is no longer here.");
  return withSourceCalendar(item, calendars);
}
