// AUTHORED-BY Claude Opus 5.6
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
  type EventData,
  eventDocumentUrl,
  type Invitation,
  RSVP_RESPONSE,
  type RsvpData,
} from "@jeswr/solid-events";

import { type WhenWhere, whenWhere } from "./changes";

/** What a host's notice says, word for word. An inbox may be readable by others, so it names
 * neither the event nor its date; the guest reads those by opening it. */
export const NOTICES = {
  changed: "An event you were invited to has changed",
  cancelled: "An event you were invited to is cancelled",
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

/** The folder that holds one event and nothing else, for an event that is where events are kept. */
export const eventFolder = (document: string): string | undefined =>
  EVENT_PATH.test(new URL(document).pathname) ? new URL(".", document).href : undefined;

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

const date = (input: unknown) => {
  const parsed = typeof input === "string" ? new Date(input) : undefined;
  return parsed && Number.isFinite(+parsed) ? parsed : undefined;
};
function parseKnown(value: unknown): KnownInvitation | undefined {
  const row = value as Record<string, unknown> | null;
  const startDate = date(row?.startDate);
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
    endDate: date(row.endDate),
    location: typeof row.location === "string" ? row.location : undefined,
    organizer: row.organizer,
    cancelled: row.cancelled === true,
    hidden: row.hidden === true,
    seen: date(row.seen),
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

/** The reply this device sent, kept because nobody but the host can read it from the pod. */
export interface Receipt {
  guestKey?: string;
  response?: RsvpData["response"];
  displayName?: string;
  additionalGuests?: number;
  comment?: string;
  /** When and where the event was to be, when they answered. */
  about?: WhenWhere;
}
export function readReceipt(webId: string | undefined, url: string): Receipt | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(receiptKey(webId, url)) ?? "null");
    if (!value || typeof value !== "object") return undefined;
    const text = (key: string, from = value) =>
      typeof from[key] === "string" ? { [key]: from[key] as string } : {};
    const about = Object(value.about);
    const startDate = date(about.startDate);
    return {
      ...text("guestKey"),
      ...text("displayName"),
      ...text("comment"),
      ...(Object.values(RSVP_RESPONSE).includes(value.response)
        ? { response: value.response }
        : {}),
      ...(Number.isSafeInteger(value.additionalGuests) && value.additionalGuests >= 0
        ? { additionalGuests: value.additionalGuests }
        : {}),
      ...(startDate
        ? {
            about: {
              startDate,
              endDate: date(about.endDate),
              ...text("location", about),
              ...text("address", about),
              ...text("onlineUrl", about),
            },
          }
        : {}),
    };
  } catch {
    return undefined;
  }
}
export function writeReceipt(
  webId: string | undefined,
  url: string,
  reply: RsvpData,
  event?: EventData,
): void {
  try {
    localStorage.setItem(
      receiptKey(webId, url),
      JSON.stringify(event ? { ...reply, about: whenWhere(event) } : reply),
    );
  } catch {
    /* The reply is already with the host. */
  }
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
