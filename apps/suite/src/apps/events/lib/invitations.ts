// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * Invitations that other people sent. They come from the inbox, where anyone may post, so all an
 * offer says (its sender, its text) is a claim: it gives an address to open and nothing else. The
 * event's own details are read only when the person opens it, and are then remembered on this
 * device beside the reply, because a guest can never read their replies back from the host.
 */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import type { InboxNotification } from "@jeswr/pod-access/notify";
import {
  dayKey,
  EVENT_STATUS,
  type EventDate,
  entities,
  eventDates,
  eventDocumentUrl,
  hostedTarget,
  type Invitation,
  lastDate,
  laterReply,
  nextDate,
  onDate,
  type Reply,
  RSVP_RESPONSE,
  type RsvpData,
  repeatOf,
  validHostingWebId,
} from "@jeswr/solid-events";

import type { CalendarEntry } from "@/apps/calendar/state/add-to-calendar";
import { dateLocale } from "@/lib/dates";
import { coHostHref, eventInvitationHref } from "@/lib/event-invitation";
import { nameList, period } from "./format";
import { repeatText } from "./repeat-text";
import { replyKeys, savedReply, saveReply } from "./reply-session";

/** What a host's notice says, word for word. It names neither the event nor its date: an inbox can
 * be readable by others, and the event page says them. */
export const NOTICES = {
  update: "An event you were invited to has an update",
  cancelled: "An event you were invited to is cancelled",
  changed: "The time or place of an event you were invited to has changed",
} as const;
export type News = keyof typeof NOTICES;

const MAX_ADDRESS = 2000;
/** Where an event's document is in its pod: `events/<id>/<document>`. */
const EVENT_PATH = /\/events\/[^/]+\/[^/]+$/;
/** Most invitations remembered for one account. */
export const MAX_KNOWN = 200;

/** The event document an inbox offer names, or undefined for a room, one's own pod or nonsense. */
export function offeredEvent(object: string | undefined, storage: string): string | undefined {
  if (!object || object.length > MAX_ADDRESS) return undefined;
  try {
    const url = eventDocumentUrl(object);
    if (url.includes("/hosted/events/") && !eventInvitationHref(object)) return undefined;
    if (!EVENT_PATH.test(new URL(url).pathname) || isWithinPodScope(storage, url)) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

/**
 * Whether the pod the event is in is its organiser's own. Then the organiser wrote the event;
 * otherwise the event only says who its host is. Comparing hosts would not do: many pods can
 * share one, each under its own path. So the event must be where this app keeps events, which
 * says where its pod starts, and the organiser's profile must be where a pod keeps its owner's:
 * at its top or in `profile/`. Deeper down it can belong to another pod, when somebody has a pod
 * called "events" on a host whose pods are paths. When in doubt the host is only a claim.
 */
export function inOrganisersPod({ url, organizer }: Pick<Invitation, "url" | "organizer">) {
  if (!EVENT_PATH.test(new URL(url).pathname)) return false;
  const pod = new URL("../../", url).href;
  return (
    isWithinPodScope(pod, organizer) &&
    /^(?:profile\/)?[^/]*$/.test(new URL(organizer).href.slice(pod.length).replace(/[?#].*$/, ""))
  );
}

/** One claim that an event was offered. */
export interface Claim {
  url: string;
  sender: string | undefined;
  received: Date | undefined;
  /** What it says has happened to the event since. */
  news?: News | undefined;
  /** A co-host claim points at a briefing. This is its separate invitation. */
  hosting?: string;
}
/** For `projectInbox`: the same sender offering an event again is one claim, another sender's is not. */
export function claimOf(
  notification: InboxNotification,
  storage: string,
): { key: string; value: Claim } | null {
  const { object, actor } = notification;
  const briefing = object && coHostHref(object) ? hostedTarget(object) : undefined;
  if (
    briefing &&
    (!actor || !validHostingWebId(actor) || isWithinPodScope(storage, briefing.eventUrl))
  )
    return null;
  const url = briefing ? object : offeredEvent(object, storage);
  if (!url) return null;
  const received = new Date(notification.published ?? "");
  const news = (Object.keys(NOTICES) as News[]).find(
    (key) => NOTICES[key] === notification.summary?.trim(),
  );
  return {
    key: JSON.stringify([url, notification.actor ?? ""]),
    value: {
      url,
      sender: notification.actor,
      ...(briefing && { hosting: briefing.eventUrl }),
      received: Number.isFinite(+received) ? received : undefined,
      ...(news && { news }),
    },
  };
}

/** When an event is, first and again. */
export interface Times {
  startDate: Date;
  endDate?: Date | undefined;
  repeats?: string | undefined;
  timeZone?: string | undefined;
  skippedDates?: Date[] | undefined;
}
const timesOf = ({ startDate, endDate, repeats, timeZone, skippedDates }: Times) => ({
  startDate,
  ...(endDate && { endDate }),
  ...(repeats && { repeats }),
  ...(timeZone && { timeZone }),
  ...(skippedDates?.length && { skippedDates }),
});
/** The same from storage, where anything can be: what isn't understood is left out. */
function repetitionFrom(row: Record<string, unknown>) {
  const skipped = Array.isArray(row.skippedDates)
    ? row.skippedDates.flatMap((date) => dateFrom(date) ?? [])
    : [];
  return {
    ...(typeof row.repeats === "string" && { repeats: row.repeats }),
    ...(typeof row.timeZone === "string" && { timeZone: row.timeZone }),
    ...(skipped.length && { skippedDates: skipped }),
  };
}
/** The date of an event that starts on that day, called off or not. */
export function dateOn(
  { rsvpDeadline, ...event }: Times & { rsvpDeadline?: Date | undefined },
  day: string,
): EventDate | undefined {
  return eventDates(
    { ...timesOf(event), ...(rsvpDeadline && { rsvpDeadline }) },
    { only: new Set([day]), skipped: true },
  )[0];
}
/** The date a host or guest sees first. If all were called off, show the last one crossed out. */
export function firstDate(
  event: Parameters<typeof eventDates>[0],
  now = new Date(),
): EventDate | undefined {
  if (!repeatOf(event)) return undefined;
  return nextDate(event, now) ?? lastDate(event) ?? lastDate(event, { skipped: true });
}
/** Its day according to the event's clock. */
export function currentDay(event: Times, now = new Date()): string | undefined {
  return firstDate(timesOf(event), now)?.day;
}
/** The event as if it were on that date alone. */
export function onlyOn(event: Invitation, date: EventDate): Invitation {
  const { repeats: _repeats, timeZone: _zone, skippedDates: _skipped, ...once } = event;
  return onDate(once, date);
}
/** "Thursday 14 January". */
export const dayText = (date: Date, now = new Date(), locale = dateLocale()): string =>
  date
    .toLocaleDateString(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    })
    .replace(",", "");

/** What this device remembers about an invitation the person opened. */
export interface KnownInvitation extends Times {
  url: string;
  name: string;
  location?: string | undefined;
  organizer: string;
  cancelled: boolean;
  hidden: boolean;
  /** When the person last opened it. */
  seen?: Date | undefined;
}
export function knownFrom(event: Invitation, now = new Date()): KnownInvitation {
  return {
    url: event.url,
    name: event.name,
    ...timesOf(event),
    location: event.location ?? (event.onlineUrl ? "Online" : undefined),
    organizer: event.organizer,
    cancelled: event.eventStatus === EVENT_STATUS.cancelled,
    hidden: false,
    seen: now,
  };
}

/** Sign-out clears every key that starts `events:reply:<webId>:` (`app-draft-cleanup.tsx`). */
const knownKey = (webId: string) => `events:reply:${webId}:@known`;
export const receiptKey = (webId: string | undefined, url: string) =>
  `events:reply:${webId ?? "anonymous"}:${url}`;

// A host can read their own previous invitation. All we need to remember is whether
// that exact version reached this calendar. A private draft or failed write cannot count.
type Host = { webId: string; storageUrl: string };
const hostKey = ({ webId, storageUrl }: Host, { url }: Invitation) =>
  receiptKey(webId, `@host:${JSON.stringify([storageUrl, url])}`);
export const usableVersion = (etag: string | null): etag is string =>
  !!etag && etag.length <= 512 && etag !== "*" && !etag.startsWith("W/");

export function hostOffered(host: Host, event: Invitation): boolean {
  try {
    return usableVersion(event.etag) && localStorage.getItem(hostKey(host, event)) === event.etag;
  } catch {
    return false;
  }
}
export function rememberHostOffer(host: Host, event: Invitation, offered: boolean): void {
  try {
    const key = hostKey(host, event);
    if (offered && usableVersion(event.etag)) localStorage.setItem(key, event.etag);
    else localStorage.removeItem(key);
  } catch {
    // The next device or visit will still be able to compare the times.
  }
}

function dateFrom(input: unknown): Date | undefined {
  const parsed = typeof input === "string" ? new Date(input) : undefined;
  return parsed && Number.isFinite(+parsed) ? parsed : undefined;
}
function parseKnown(value: unknown): KnownInvitation | undefined {
  const row = value as Record<string, unknown> | null;
  const startDate = dateFrom(row?.startDate);
  if (
    !row ||
    !startDate ||
    typeof row.url !== "string" ||
    typeof row.name !== "string" ||
    typeof row.organizer !== "string"
  )
    return undefined;
  return {
    url: row.url,
    name: row.name,
    startDate,
    endDate: dateFrom(row.endDate),
    ...repetitionFrom(row),
    location: typeof row.location === "string" ? row.location : undefined,
    organizer: row.organizer,
    cancelled: row.cancelled === true,
    hidden: row.hidden === true,
    seen: dateFrom(row.seen),
  };
}
/** Unreadable or absent storage is an empty memory: invitations still open from the inbox. */
export function readKnown(webId: string): KnownInvitation[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(knownKey(webId)) ?? "[]");
    return Array.isArray(rows) ? rows.flatMap((row) => parseKnown(row) ?? []) : [];
  } catch {
    return [];
  }
}
function writeKnown(webId: string, rows: KnownInvitation[]): KnownInvitation[] {
  const kept = rows.slice(0, MAX_KNOWN);
  try {
    localStorage.setItem(knownKey(webId), JSON.stringify(kept));
  } catch {
    /* Storage is optional; the list still shows for this visit. */
  }
  return kept;
}
/** Remember the latest details; opening a hidden invitation again brings it back. */
export function remember(webId: string, event: Invitation): KnownInvitation[] {
  return writeKnown(webId, [
    knownFrom(event),
    ...readKnown(webId).filter(({ url }) => url !== event.url),
  ]);
}
/** Take a row off the list, or put it back. Unopened offers are remembered by address alone. */
export function setHidden(
  webId: string,
  row: Pick<InvitedRow, "url" | "known">,
  hidden: boolean,
): KnownInvitation[] {
  const stored = readKnown(webId);
  const others = stored.filter(({ url }) => url !== row.url);
  if (!row.known && !hidden) return writeKnown(webId, others);
  // A row of an event that repeats says when its next date is; what is kept says its first.
  const known = stored.find(({ url }) => url === row.url) ??
    row.known ?? {
      url: row.url,
      name: "",
      startDate: new Date(0),
      organizer: "",
      cancelled: false,
    };
  return writeKnown(webId, [{ ...known, hidden }, ...others]);
}

/** When and where an event is: what somebody who said yes is counting on. */
export interface Plan extends Times {
  where?: string | undefined;
}
export const planOf = (event: Invitation): Plan => ({
  ...timesOf(event),
  endDate: event.endDate,
  where: [event.location, event.address, event.onlineUrl].filter(Boolean).join(", ") || undefined,
});
export interface PlanChange {
  /** Any difference in when it is. */
  when: boolean;
  where: boolean;
  /** For an event that repeats, or did: what differs in its dates still to come. */
  dates?: DatesChange;
}
interface DatesChange {
  /** The first of them as it was. */
  before: EventDate | undefined;
  /** Called off since. */
  off: EventDate[];
  /** Called off before, and on again. */
  on: EventDate[];
  /** The same days at another time, or other days. */
  other: "time" | "dates" | undefined;
}
/** How many dates ahead are compared. */
const AHEAD = 100;
/** Its dates still to come, or only the one on `day`, by their days. */
function ahead(plan: Times, now: Date, day: string | undefined): Map<string, EventDate> {
  const dates = day
    ? [dateOn(plan, day)].flatMap((date) => (date && (date.end ?? date.start) >= now ? date : []))
    : eventDates(timesOf(plan), { from: now, most: AHEAD, skipped: true });
  return new Map(dates.map((date) => [date.day, date]));
}
function datesChange(
  before: Times,
  after: Times,
  now: Date,
  day: string | undefined,
): DatesChange | undefined {
  const [was, is] = [ahead(before, now, day), ahead(after, now, day)];
  // Changing the time can bring the first date back from the past, or take it there: how far each
  // list reaches says nothing by itself. Only days that both could show are compared.
  const reach = (dates: Map<string, EventDate>) =>
    dates.size < AHEAD ? "9999" : ([...dates.keys()].at(-1) as string);
  const until = reach(was) < reach(is) ? reach(was) : reach(is);
  // A host can pick a date beyond the preview. Include explicit exceptions out there without
  // assuming anything about other dates past the end of either preview.
  const only = new Set(
    [...(before.skippedDates ?? []), ...(after.skippedDates ?? [])]
      .map(dayKey)
      .filter((one) => one > until),
  );
  if (only.size) {
    const extra = (plan: Times) => eventDates(timesOf(plan), { from: now, skipped: true, only });
    for (const date of extra(before)) was.set(date.day, date);
    for (const date of extra(after)) is.set(date.day, date);
  }
  const days = [...new Set([...was.keys(), ...is.keys()])]
    .filter((one) => one <= until || only.has(one))
    .sort();
  const [off, on]: [EventDate[], EventDate[]] = [[], []];
  let [moved, others] = [false, false];
  for (const one of days) {
    const [old, current] = [was.get(one), is.get(one)];
    if (old && current) {
      if (current.skipped && !old.skipped) off.push(current);
      else if (old.skipped && !current.skipped) on.push(current);
      else if (!current.skipped)
        moved ||= +old.start !== +current.start || +(old.end ?? 0) !== +(current.end ?? 0);
    } else if (!(old ?? current)?.skipped) {
      // The other plan can have that day too, at a time that is over by now.
      const over = dateOn(old ? after : before, one);
      if (over && !over.skipped) moved = true;
      else others = true;
    }
  }
  const other = others ? "dates" : moved ? "time" : undefined;
  if (!other && !off.length && !on.length) return undefined;
  return { before: [...was.values()].find(({ skipped }) => !skipped), off, on, other };
}
/** What is different now from the plan somebody saw before, or undefined when nothing is. For an
 * event that repeats only its dates still to come count, or only the one on `day`. */
export function planChange(
  before: Plan | undefined,
  event: Invitation,
  now = new Date(),
  day?: string,
): PlanChange | undefined {
  if (!before) return undefined;
  const after = planOf(event);
  const where = before.where !== after.where;
  if (repeatOf(timesOf(before)) || repeatOf(timesOf(after))) {
    const dates = datesChange(before, after, now, day);
    // Where it was matters to nobody once all of it is over.
    const matters = where && ahead(after, now, day).size > 0;
    return dates || matters
      ? { when: !!dates, where: matters, ...(dates && { dates }) }
      : undefined;
  }
  const when =
    +before.startDate !== +after.startDate || +(before.endDate ?? 0) !== +(after.endDate ?? 0);
  return when || where ? { when, where } : undefined;
}

/** "Thursday 14 January is called off." */
export function skippedText(
  { off, on }: Pick<DatesChange, "off" | "on">,
  now = new Date(),
): string {
  const put = (list: readonly EventDate[], words: string) =>
    list.length > 0 &&
    `${nameList(list.map(({ start }) => dayText(start, now)))} ${list.length > 1 ? "are" : "is"} ${words}.`;
  return [put(off, "called off"), put(on, "on again")].filter(Boolean).join(" ");
}
/** The same in words, for somebody who answered the earlier plan. */
export function changeText(
  before: Plan | undefined,
  event: Invitation,
  now = new Date(),
  day?: string,
): { title: string; before: string } | undefined {
  const change = planChange(before, event, now, day);
  if (!before || !change) return undefined;
  const { where, dates } = change;
  const when = dates ? dates.other : change.when ? "time" : undefined;
  const parts = [when, where && "place"].filter(Boolean);
  const plural = parts.length > 1 || when === "dates";
  const place = before.where ? `at ${before.where}` : "without a place";
  let time = "";
  if (when) {
    const { start: startDate, end: endDate } = dates?.before ?? {};
    const rule = when === "dates" && !day ? repeatText(timesOf(before)) : undefined;
    time = !dates
      ? period(before, now)
      : startDate
        ? [period({ startDate, endDate }, now), rule?.replace(/^E/, "e")].filter(Boolean).join(", ")
        : "";
  }
  const was = [time, where && place].filter(Boolean).join(", ");
  return {
    title: [
      parts.length &&
        `The ${parts.join(" and ")} ${plural ? "have" : "has"} changed since you replied.`,
      dates && skippedText(dates, now),
    ]
      .filter(Boolean)
      .join(" "),
    before: was && `It was ${was}.`,
  };
}

/** The reply this device sent, kept because nobody but the host can read it from the pod. */
export interface Receipt {
  /** A fresh identity even when two tabs give the same answer in the same millisecond. */
  revision?: string;
  /** What a calendar in this particular storage heard, including a later cancellation. */
  calendar?: {
    storage: string;
    modified: Date;
    leftOut: boolean;
    version?: string;
    /** The last removal may have reached the calendar even if its answer never arrived. */
    removing?: boolean;
  };
  guestKey?: string;
  repliedAt?: Date;
  receivedAt?: Date;
  url?: string;
  response?: RsvpData["response"];
  displayName?: string;
  additionalGuests?: number;
  comment?: string;
  /** The event as it was when they answered. */
  plan?: Plan;
  /** What Calendar last received. This can differ from the plan the guest answered. */
  offered?: CalendarEntry;
  /** Calendar has not yet handled this reply, or the host cancelled an accepted event. */
  due?: boolean;
}
// A host controls the length of its description and address. Keep complete values or
// leave the snapshot out. A shortened value would be unsafe to compare with an edit.
const MAX_RECEIPT_BYTES = 16_384;
const fits = (text: string) =>
  text.length <= MAX_RECEIPT_BYTES &&
  new TextEncoder().encode(text).byteLength <= MAX_RECEIPT_BYTES;

export function readReceipt(webId: string | undefined, url: string): Receipt | undefined {
  try {
    const raw = savedReply(webId, receiptKey(webId, url)) ?? "null";
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const repliedAt = dateFrom(value.repliedAt);
    const receivedAt = dateFrom(value.receivedAt);
    const text = (key: string) =>
      typeof value[key] === "string" ? { [key]: value[key] as string } : {};
    const modified = dateFrom(value.calendar?.modified);
    const calendar =
      modified &&
      modified.toISOString() === value.calendar.modified &&
      typeof value.calendar.storage === "string" &&
      typeof value.calendar.leftOut === "boolean"
        ? {
            storage: value.calendar.storage,
            modified,
            leftOut: value.calendar.leftOut,
            ...(typeof value.calendar.version === "string" && { version: value.calendar.version }),
            ...(value.calendar.removing === true && { removing: true }),
          }
        : undefined;
    // A broken record of which pod heard the reply isn't an older receipt without one.
    // Keep the person's answer, but it can't authorise a change in this calendar.
    const usable = fits(raw) && (value.calendar === undefined || calendar !== undefined);
    return {
      ...(calendar && { calendar }),
      ...text("revision"),
      ...text("guestKey"),
      ...text("url"),
      ...(repliedAt && { repliedAt }),
      ...(receivedAt && { receivedAt }),
      ...text("url"),
      ...(repliedAt && { repliedAt }),
      ...(receivedAt && { receivedAt }),
      ...text("displayName"),
      ...text("comment"),
      ...(Object.values(RSVP_RESPONSE).includes(value.response)
        ? { response: value.response }
        : {}),
      ...(Number.isSafeInteger(value.additionalGuests) && value.additionalGuests >= 0
        ? { additionalGuests: value.additionalGuests }
        : {}),
      ...parsePlan(value.plan),
      ...(usable && parseOffered(value.offered, url)),
      ...(usable && value.due === true && { due: true }),
    };
  } catch {
    return undefined;
  }
}
function parsePlan(value: unknown): Pick<Receipt, "plan"> {
  const row = value as Record<string, unknown> | null | undefined;
  const startDate = dateFrom(row?.startDate);
  if (!row || !startDate) return {};
  return {
    plan: {
      startDate,
      endDate: dateFrom(row.endDate),
      ...repetitionFrom(row),
      where: typeof row.where === "string" ? row.where : undefined,
    },
  };
}
/** Restore calendarEntry's dates and field order so reopening an unchanged event is a no-op.
 * Anything incomplete is no baseline: a guess could overwrite the person's own edit. */
function parseOffered(value: unknown, url: string): Pick<Receipt, "offered"> {
  const row = value as Record<string, unknown> | null | undefined;
  const start = dateFrom(row?.start);
  const end = dateFrom(row?.end);
  if (
    !row ||
    !start ||
    start.toISOString() !== row.start ||
    (row.end !== undefined && (!end || end.toISOString() !== row.end || end <= start)) ||
    row.source !== entities.Event.subject(url) ||
    typeof row.name !== "string" ||
    !row.name.trim() ||
    (row.location !== undefined && typeof row.location !== "string") ||
    (row.description !== undefined && typeof row.description !== "string")
  )
    return {};
  const timing = repetitionFrom(row);
  if (row.repeats !== undefined && !repeatOf({ startDate: start, ...timing })) return {};
  const { repeats, timeZone } = timing;
  const exceptDate = Array.isArray(row.exceptDate)
    ? row.exceptDate.flatMap((date) => dateFrom(date) ?? [])
    : [];
  return {
    offered: {
      source: row.source,
      name: row.name,
      start,
      end,
      location: row.location,
      description: row.description,
      repeats,
      ...(repeats && { timeZone, exceptDate }),
    },
  };
}

function saveReceipt(webId: string | undefined, key: string, receipt: Receipt) {
  const { offered, plan, ...reply } = receipt;
  const whole = JSON.stringify(receipt);
  if (fits(whole)) return saveReply(webId, key, whole);
  // The person's own words take priority, then the plan they answered.
  const answer = JSON.stringify({ ...reply, plan });
  const small = fits(answer) ? answer : JSON.stringify(reply);
  return saveReply(webId, key, fits(small) ? small : null);
}

/** Observing a change retires older prompts even when all we do is compare the two times.
 * It doesn't settle an outstanding answer or say the calendar changed. */
export function noteInvitation(
  webId: string,
  key: string,
  receipt: Receipt,
  calendar: NonNullable<Receipt["calendar"]>,
): void {
  saveReceipt(webId, key, { ...receipt, calendar });
}

export function writeReceipt(
  webId: string | undefined,
  url: string,
  reply: RsvpData & Partial<Pick<Reply, "receivedAt" | "url">>,
  event: Invitation,
): boolean {
  const { offered, calendar } = readReceipt(webId, url) ?? {};
  const { guestKey, displayName, response, additionalGuests, comment, repliedAt } = reply;
  return saveReceipt(webId, receiptKey(webId, url), {
    revision: crypto.randomUUID(),
    ...(guestKey && { guestKey }),
    ...(reply.url && { url: reply.url }),
    repliedAt,
    ...(reply.receivedAt && { receivedAt: reply.receivedAt }),
    ...(displayName !== undefined && { displayName }),
    response,
    additionalGuests,
    ...(comment !== undefined && { comment }),
    plan: planOf(event),
    ...(offered && { offered }),
    ...(calendar && { calendar }),
    due: true,
  });
}
/** Note beside the reply what the calendar now has, or that it has nothing. The plan the guest
 * answered stays as it was. */
export function writeOffered(
  webId: string,
  url: string,
  offered: CalendarEntry | undefined,
  removed = false,
  progress?: { revision: string | undefined; calendar: NonNullable<Receipt["calendar"]> },
): void {
  const kept = readReceipt(webId, url);
  if (!kept) return;
  // Taken out after a yes, it was the host who called it off: it returns if the event does.
  // If another reply arrived during the write, it must still be applied. The entry
  // that write left behind is the starting point for the newer answer.
  if (!progress || progress.revision === kept.revision)
    kept.due = removed && kept.response !== RSVP_RESPONSE.no;
  if (progress) kept.calendar = progress.calendar;
  if (offered) kept.offered = offered;
  else delete kept.offered;
  saveReceipt(webId, receiptKey(webId, url), kept);
}

/** Where a reply to one date of an event is kept: beside the one to all of its dates. */
const dateAddress = (url: string, day: string) => `${url}#${day}`;
/** The days that this device sent a reply about by itself. */
function answeredDays(webId: string | undefined, url: string): string[] {
  const start = receiptKey(webId, dateAddress(url, ""));
  return replyKeys(webId)
    .filter((key) => key.startsWith(start))
    .map((key) => key.slice(start.length))
    .filter((day) => /^\d{4}-\d\d-\d\d$/.test(day))
    .sort();
}
/** What this device sent to an event: its answer for all dates, and those for one. */
export interface Answers {
  all: Receipt | undefined;
  /** By day. One is here only while no answer for all dates was sent after it. */
  dates: ReadonlyMap<string, Receipt>;
}
const newer = (kept: Receipt | undefined, than: Receipt) => !!kept && laterReply(kept, than);

export function readAnswers(webId: string | undefined, url: string): Answers {
  const all = readReceipt(webId, url);
  return {
    all,
    dates: new Map(
      answeredDays(webId, url).flatMap((day) => {
        const receipt = readReceipt(webId, dateAddress(url, day));
        return receipt && !newer(all, receipt) ? [[day, receipt] as const] : [];
      }),
    ),
  };
}
/** The answer that counts for a date. */
export const answerOn = ({ all, dates }: Answers, day: string | undefined): Receipt | undefined =>
  (day ? dates.get(day) : undefined) ?? all;
/** Two tabs can finish sending in either order. Only replace receipts for earlier answers.
 * A false result means this device couldn't remember the reply. */
export function keepAnswer(
  webId: string | undefined,
  reply: RsvpData & Partial<Pick<Reply, "receivedAt" | "url">>,
  event: Invitation,
): boolean {
  if (newer(readReceipt(webId, event.url), reply)) return true;
  if (reply.onDate) {
    const address = dateAddress(event.url, dayKey(reply.onDate));
    return newer(readReceipt(webId, address), reply) || writeReceipt(webId, address, reply, event);
  }
  if (!writeReceipt(webId, event.url, reply, event)) return false;
  // readAnswers also checks the times, in case the browser refuses a removal.
  for (const day of answeredDays(webId, event.url)) {
    const address = dateAddress(event.url, day);
    if (!newer(readReceipt(webId, address), reply))
      saveReply(webId, receiptKey(webId, address), null);
  }
  return true;
}
/** What changed since the person answered: for all dates, or else for one they answered alone. */
export function changeSince(
  _webId: string | undefined,
  { all, dates }: Answers,
  event: Invitation,
  now = new Date(),
): ReturnType<typeof changeText> {
  const whole = changeText(all?.plan, event, now);
  if (whole) return whole;
  for (const [day, { plan }] of dates) {
    const one = changeText(plan, event, now, day);
    if (one) return one;
  }
  return undefined;
}

export interface InvitedRow {
  url: string;
  /** Who the offers claim to be from; empty when the invitation was opened from a link. */
  senders: string[];
  received: Date | undefined;
  known: KnownInvitation | undefined;
  response: RsvpData["response"] | undefined;
  /** Whether the event is over or called off, as far as this device knows. */
  over: boolean;
  /** What a notice says has happened since the person last opened it. */
  news?: News | undefined;
  /** A co-host claim points at a briefing. This is its separate invitation. */
  hosting?: string;
}
/** A remembered event that repeats, as it is on one of its dates. */
function onDay(known: KnownInvitation, day: string): KnownInvitation {
  const { start, end } = dateOn(known, day) as EventDate;
  return { ...known, startDate: start, endDate: end };
}
/** A sender's clock may be a little ahead; a notice from further ahead would never grow old. */
const CLOCK_SKEW = 5 * 60_000;
/** Offers and remembered invitations as one list: unanswered first, then upcoming, then over. */
export function invitedRows(
  claims: readonly Claim[],
  known: readonly KnownInvitation[],
  /** `day` is the date that is on or comes next, for an event that repeats. */
  response: (url: string, day?: string) => RsvpData["response"] | undefined,
  now: Date,
): InvitedRow[] {
  const details = new Map(known.map((row) => [row.url, row]));
  const urls = new Set([...claims.map(({ url }) => url), ...details.keys()]);
  const rows = [...urls].flatMap((url): InvitedRow[] => {
    const kept = details.get(url);
    if (kept?.hidden) return [];
    const day = kept && currentDay(kept, now);
    const about = kept && day ? onDay(kept, day) : kept;
    const offers = claims.filter((claim) => claim.url === url);
    const latest = offers.find(
      ({ news, received }) =>
        news && received && about?.seen && received > about.seen && +received < +now + CLOCK_SKEW,
    );
    return [
      {
        url,
        senders: [...new Set(offers.flatMap(({ sender }) => sender ?? []))],
        received: offers.flatMap(({ received }) => received ?? [])[0],
        known: about,
        response: day ? response(url, day) : response(url),
        over: !!about && (about.cancelled || (about.endDate ?? about.startDate) < now),
        news: latest?.news,
      },
    ];
  });
  // An answer given before a change may no longer be right, so it is asked for again.
  const rank = (row: InvitedRow) => (row.over ? 2 : row.response && !row.news ? 1 : 0);
  // Something not opened yet has no date, so it comes first among those that need an answer.
  const start = (row: InvitedRow) => +(row.known?.startDate ?? 0);
  return rows.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.over ? start(b) - start(a) : start(a) - start(b)) ||
      a.url.localeCompare(b.url),
  );
}

/** Who an invitation says it is from. Nothing in an inbox proves it, so the words never do either. */
export function senderText(senders: readonly string[]): string {
  const hosts = senders.map((sender) => {
    try {
      return new URL(sender).host;
    } catch {
      return "";
    }
  });
  if (!hosts[0]) return "Unknown sender";
  return hosts.length > 1
    ? `Invitations claim ${hosts.length} different senders`
    : `Claims to be from ${hosts[0]}`;
}
export function responseText(response: RsvpData["response"]): string {
  return response === RSVP_RESPONSE.yes
    ? "Going"
    : response === RSVP_RESPONSE.no
      ? "Can't go"
      : "Maybe";
}
