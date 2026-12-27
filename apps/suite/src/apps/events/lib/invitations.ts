// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * Invitations that other people sent. They come from the inbox, where anyone may post, so all an
 * offer says (its sender, its text) is a claim: it gives an address to open and nothing else. The
 * event's own details are read only when the person opens it, and are then remembered on this
 * device beside the reply, because a guest can never read their replies back from the host.
 */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import type { InboxNotification } from "@jeswr/pod-access/notify";
import {
  EVENT_STATUS,
  entities,
  eventDocumentUrl,
  type Invitation,
  RSVP_RESPONSE,
  type RsvpData,
} from "@jeswr/solid-events";

import type { CalendarEntry } from "@/apps/calendar/state/add-to-calendar";
import { period } from "./format";
import { savedReply, saveReply } from "./reply-session";

/** What a host's notice says, word for word. It names neither the event nor its date: an inbox can
 * be readable by others, and the event page says them. */
export const NOTICES = {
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
}
/** For `projectInbox`: the same sender offering an event again is one claim, another sender's is not. */
export function claimOf(
  notification: InboxNotification,
  storage: string,
): { key: string; value: Claim } | null {
  const url = offeredEvent(notification.object, storage);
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
      received: Number.isFinite(+received) ? received : undefined,
      ...(news && { news }),
    },
  };
}

/** What this device remembers about an invitation the person opened. */
export interface KnownInvitation {
  url: string;
  name: string;
  startDate: Date;
  endDate?: Date | undefined;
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
    startDate: event.startDate,
    endDate: event.endDate,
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
  const others = readKnown(webId).filter(({ url }) => url !== row.url);
  if (!row.known && !hidden) return writeKnown(webId, others);
  const known = row.known ?? {
    url: row.url,
    name: "",
    startDate: new Date(0),
    organizer: "",
    cancelled: false,
  };
  return writeKnown(webId, [{ ...known, hidden }, ...others]);
}

/** When and where an event is: what somebody who said yes is counting on. */
export interface Plan {
  startDate: Date;
  endDate?: Date | undefined;
  where?: string | undefined;
}
export const planOf = (event: Invitation): Plan => ({
  startDate: event.startDate,
  endDate: event.endDate,
  where: [event.location, event.address, event.onlineUrl].filter(Boolean).join(", ") || undefined,
});
/** What is different now from the plan somebody saw before, or undefined when nothing is. */
export function planChange(
  before: Plan | undefined,
  event: Invitation,
): { when: boolean; where: boolean } | undefined {
  if (!before) return undefined;
  const now = planOf(event);
  const when =
    +before.startDate !== +now.startDate || +(before.endDate ?? 0) !== +(now.endDate ?? 0);
  const where = before.where !== now.where;
  return when || where ? { when, where } : undefined;
}

/** The same in words, for somebody who answered the earlier plan. */
export function changeText(
  before: Plan | undefined,
  event: Invitation,
  now = new Date(),
): { title: string; before: string } | undefined {
  const change = planChange(before, event);
  if (!before || !change) return undefined;
  const { when, where } = change;
  const place = before.where ? `at ${before.where}` : "without a place";
  return {
    title: `The ${[when && "time", where && "place"].filter(Boolean).join(" and ")} ${when && where ? "have" : "has"} changed since you replied.`,
    before: `It was ${[when && period(before, now), where && place].filter(Boolean).join(", ")}.`,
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
  response?: RsvpData["response"];
  displayName?: string;
  additionalGuests?: number;
  comment?: string;
  /** The event as it was when they answered. */
  plan?: Plan;
  /** What the person's calendar last got of the event. */
  offered?: CalendarEntry;
  /** The calendar has yet to hear of the answer, or the host called off what they had accepted. */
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
      where: typeof row.where === "string" ? row.where : undefined,
    },
  };
}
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
  return {
    offered: {
      source: row.source,
      name: row.name,
      start,
      end,
      location: row.location,
      description: row.description,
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
  reply: RsvpData,
  event: Invitation,
): boolean {
  const { offered, calendar } = readReceipt(webId, url) ?? {};
  const { guestKey, displayName, response, additionalGuests, comment } = reply;
  return saveReceipt(webId, receiptKey(webId, url), {
    revision: crypto.randomUUID(),
    ...(guestKey && { guestKey }),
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
/** Note beside the reply what the calendar now has, or that it has nothing. */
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
}
/** A sender's clock may be a little ahead; a notice from further ahead would never grow old. */
const CLOCK_SKEW = 5 * 60_000;
/** Offers and remembered invitations as one list: unanswered first, then upcoming, then over. */
export function invitedRows(
  claims: readonly Claim[],
  known: readonly KnownInvitation[],
  response: (url: string) => RsvpData["response"] | undefined,
  now: Date,
): InvitedRow[] {
  const details = new Map(known.map((row) => [row.url, row]));
  const urls = new Set([...claims.map(({ url }) => url), ...details.keys()]);
  const rows = [...urls].flatMap((url): InvitedRow[] => {
    const about = details.get(url);
    if (about?.hidden) return [];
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
        response: response(url),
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
