// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)

import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { readContainerMembers } from "@jeswr/ldp-container";
import {
  createNotify,
  type InboxReader,
  projectInbox,
  roomInvitation,
  withAbortSignal,
} from "@jeswr/pod-access/notify";
import type { DatasetCore } from "@rdfjs/types";
import {
  ChatModelError,
  invitationRoom,
  loadRooms,
  NS,
  propertyCount,
  RDF_TYPE,
  roomContainer,
  singleRef,
} from "../model";
import { individualChat } from "./remote";

const LONG_CHAT_INVITE = `${NS.MEETING}LongChatInvite`;

/** solid-logic 6.2.0 chat/chatLogic.ts:204–207 uses rdf:seeAlso on the document itself. */
export function solidOsInvitation(url: string, data: DatasetCore) {
  if (singleRef(data, url, RDF_TYPE) !== LONG_CHAT_INVITE) return;
  const actual = `${NS.RDF}seeAlso`;
  const standard = `${NS.RDFS}seeAlso`;
  if (propertyCount(data, url, actual) + propertyCount(data, url, standard) !== 1) return;
  const link = singleRef(data, url, actual) ?? singleRef(data, url, standard);
  if (!link?.endsWith("/index.ttl#this")) return;
  return { type: LONG_CHAT_INVITE, object: link.slice(0, -"index.ttl#this".length) };
}

export interface InvitationDelivery {
  webId: string;
  delivered: boolean;
  reason?: string;
}
export interface Invitation {
  room: string;
  /**
   * A sender claim. On a verified row it is a listed member other than the user. On an
   * unverified row it is set only when every Offer for the room claims the same sender.
   */
  actor?: string;
  /**
   * Unverified rows only: how many different sender claims the room's Offers carry, when more
   * than one. No single claim is shown then, so a forged newer Offer cannot replace the
   * sender of a genuine one.
   */
  senders?: number;
  /** Own-pod rooms that loaded: the room's name. */
  name?: string;
  /**
   * True only for an own-pod room that loaded and lists a claimed sender, other than the user,
   * as a member. It means "the room exists and a claimed sender is a member", not "this sender
   * sent it": the claim is not authenticated. Foreign claims, unreachable rooms and rows from a
   * scan that could not check rooms are false.
   */
  verified: boolean;
}

/**
 * Recipient discovery reads other people's profile documents, which the recipient's server
 * chooses: those reads go through `discoveryFetch`, which must carry no credentials. Only the
 * inbox POST uses `fetch`, the session transport.
 */
export function deliveryFetch(
  fetch: typeof globalThis.fetch,
  discoveryFetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return (input, init) => {
    // A request without an explicit POST is treated as a read and sent without credentials.
    return init?.method?.toUpperCase() === "POST"
      ? fetch(input, init)
      : discoveryFetch(input, { ...init, credentials: "omit" });
  };
}

export async function deliverInvitations(
  fetch: typeof globalThis.fetch,
  actor: string,
  room: { url: string; name: string; isDirect: boolean; members: readonly string[] },
  displayName: string,
  /** The sender's own storage: a member's profile cannot name an inbox inside it. */
  storage: string,
  signal?: AbortSignal,
): Promise<InvitationDelivery[]> {
  // The sender is the signed-in actor; the notifier refuses activities asserting anyone else.
  const notify = createNotify({
    webId: actor,
    fetch: signal ? withAbortSignal(fetch, signal) : fetch,
    ownStorageRoots: [storage],
  });
  const members = [...new Set(room.members)].filter((member) => member !== actor);
  const results: InvitationDelivery[] = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, members.length) }, async () => {
      while (cursor < members.length) {
        const index = cursor++;
        const webId = members[index] as string;
        if (signal?.aborted) {
          results[index] = { webId, delivered: false, reason: "aborted" };
          continue;
        }
        const result = await notify(webId, {
          ...roomInvitation(room.url),
          actor,
          summary: room.isDirect
            ? `${displayName} started a conversation with you`
            : `${displayName} invited you to ${room.name}`,
        });
        results[index] = {
          webId,
          delivered: result.delivered,
          ...(signal?.aborted
            ? { reason: "aborted" }
            : result.reason
              ? { reason: result.reason }
              : {}),
        };
      }
    }),
  );
  return results;
}

/** The own-pod room metadata an invitation check needs. */
export interface InvitationRoom {
  name: string;
  members: readonly string[];
}
/**
 * Own-pod room checks shared across scans; a scan keeps only rooms its inbox still offers.
 * `at` is when the check started: after ROOM_CHECK_TTL_MS a scan checks the room again, so a
 * room created or given the sender as a member later is found without a reload.
 */
export type InvitationRoomCache = Map<
  string,
  { at: number; pending: Promise<InvitationRoom | null> }
>;
/** How long a room check is reused while the inbox still offers the room. */
export const ROOM_CHECK_TTL_MS = 5 * 60_000;

/**
 * Rooms in the user's pod are created by that user, who is never invited: an index the owner
 * cannot read (4xx other than auth, timeout or rate limit) or that holds no room does not exist.
 */
function missingRoom(error: unknown): boolean {
  if (error instanceof ChatModelError) return true;
  const status: unknown = Object(error).status;
  return (
    typeof status === "number" && status >= 400 && status < 500 && ![401, 408, 429].includes(status)
  );
}

/**
 * New inbox children read per scan, in listing order (the listing carries no dates, so the
 * reader cannot choose the newest before fetching). Kind filtering happens after the fetch, so
 * this is the scan's request bound, not a result cap. The client's reader remembers children it
 * has read, so the next scan reads the next ones; until every child is read the scan reports
 * `truncated`.
 */
export const INBOX_SCAN_LIMIT = 300;
/** Own-pod rooms whose index is loaded for verification in one scan. */
const MAX_ROOM_CHECKS = 100;
/** Bytes read from the user's own rooms listing. */
const MAX_ROOMS_LISTING_BYTES = 1024 * 1024;
/**
 * Requests one scan makes beyond inbox discovery: the joined-rooms document, the inbox listing,
 * at most INBOX_SCAN_LIMIT inbox children, the own rooms listing and at most MAX_ROOM_CHECKS
 * room indexes. No limit is keyed on a claimed sender or any other poster-chosen value.
 */
export const MAX_SCAN_REQUESTS = 1 + 1 + INBOX_SCAN_LIMIT + 1 + MAX_ROOM_CHECKS;

/** Why the inbox reader left children unread: too many children, or a too-large listing. */
export type InboxCut = false | "items" | "bytes";

/** What a scan found, and whether valid rows were left out. */
export interface InvitationScan {
  /**
   * Every candidate the scan found, deduplicated by room URL: verified rows first, then
   * unverified ones. The client applies no row cap; the UI decides what to show.
   */
  invitations: Invitation[];
  /** True only when the scan itself was cut off: unread inbox children or the room-check budget. */
  truncated: boolean;
  /** True when the own rooms listing failed, so own-pod claims could not be checked. */
  ownUnchecked: boolean;
  /**
   * Set when the inbox listing itself exceeded its byte budget: children past the cut are never
   * listed, so later scans cannot reach them (unlike an item cut, which they read further).
   */
  listingCut?: true;
  /**
   * Per listed room, the inbox items (server-assigned URLs) behind its row. Dismissals are
   * keyed by these, so a later Offer for a dismissed room shows the row again.
   */
  notifications?: Record<string, string[]>;
}

export async function readInvitations({
  reader,
  joinedFetch,
  storage,
  webId,
  signal,
  loadRoom,
  cache,
  inboxTruncated,
}: {
  reader: InboxReader;
  joinedFetch: typeof globalThis.fetch;
  storage: string;
  webId: string;
  signal: AbortSignal;
  loadRoom(room: string, signal: AbortSignal): Promise<InvitationRoom>;
  cache: InvitationRoomCache;
  /** Read after the inbox listing: did the reader leave children unread, and why? */
  inboxTruncated(): InboxCut;
}): Promise<InvitationScan> {
  signal.throwIfAborted();
  const joined = new Set((await loadRooms(withAbortSignal(joinedFetch, signal), storage)).rooms);
  // Claims are kept per room and sender, so a forged newer Offer cannot displace another
  // sender's Offer for the same room, before membership is checked or in what is shown.
  const items = await projectInbox({
    reader,
    webId,
    signal,
    // No result cap: the reader returns remembered children from earlier scans as well, and a
    // cap filled in poster-chosen date order could hide them again. The inbox listing's byte
    // budget bounds how many there can be.
    limit: Number.MAX_SAFE_INTEGER,
    normalise(item) {
      const individual = item.type === LONG_CHAT_INVITE;
      if (!item.object || (!individual && item.type !== "Offer")) return null;
      const room = individual
        ? individualChat(item.object, webId)
        : invitationRoom(item.object, storage);
      if (!room || joined.has(room)) return null;
      const own = isWithinPodScope(storage, room);
      // SolidOS supplies no sender. Never use such a link to check files in our own pod.
      if (individual && own) return null;
      // Every room keeps one item per claimed sender, so a newer Offer never displaces another
      // sender's Offer for the same room.
      return {
        key: JSON.stringify([room, item.actor ?? ""]),
        value: {
          room,
          own,
          notification: item.url,
          ...(item.actor ? { actor: item.actor } : {}),
        },
      };
    },
  });
  signal.throwIfAborted();
  const inboxCut = inboxTruncated();
  let truncated = inboxCut !== false;
  const claimed = new Set(items.filter((item) => item.own).map((item) => item.room));
  // An own-pod claim can only name a room that exists in the user's own rooms container, which
  // is listed once. Claims for rooms that do not exist cost nothing, however many are posted.
  const existing = new Set<string>();
  let ownUnchecked = false;
  if (claimed.size) {
    try {
      const listing = await readContainerMembers(
        withAbortSignal(joinedFetch, signal),
        `${roomContainer(storage)}chat/rooms/`,
        {
          scope: roomContainer(storage),
          signal,
          package: "chat",
          maxBytes: MAX_ROOMS_LISTING_BYTES,
        },
      );
      for (const member of listing ?? []) if (claimed.has(member.url)) existing.add(member.url);
    } catch {
      signal.throwIfAborted();
      // A listing failure (403, 5xx, non-RDF, oversized) must not fail the scan or lose foreign
      // rows: own-pod claims stay, unverified, and the UI says they could not be checked.
      ownUnchecked = true;
    }
  }
  // Every sender claim per room ("" is an Offer with no actor), for unverified rows.
  const senders = new Map<string, Set<string>>();
  for (const item of items) {
    const known = senders.get(item.room) ?? new Set<string>();
    senders.set(item.room, known.add(item.actor ?? ""));
  }
  const unverified = (room: string): Invitation => {
    const [first, ...others] = senders.get(room) as Set<string>;
    if (others.length) return { room, senders: others.length + 1, verified: false };
    return { room, ...(first ? { actor: first } : {}), verified: false };
  };
  const claims = new Map<string, (string | undefined)[]>();
  const overBudget = new Set<string>();
  // One clock reading per scan, so a room counted as cached is not read past the budget.
  const now = Date.now();
  const fresh = (room: string) => {
    const cached = cache.get(room);
    return cached && now - cached.at < ROOM_CHECK_TTL_MS ? cached : undefined;
  };
  if (!ownUnchecked) {
    // The budget bounds index reads, so a room whose check is still cached costs nothing. The
    // rest are taken in room-URL order, never in the poster-chosen date order, and a later scan
    // reaches the ones this scan could not (E4).
    let budget = MAX_ROOM_CHECKS;
    const owned = items.filter((item) => item.own && existing.has(item.room));
    const rooms = [...new Set(owned.map((item) => item.room))].sort();
    for (const room of rooms) {
      if (fresh(room)) continue;
      if (budget > 0) budget--;
      else {
        truncated = true;
        overBudget.add(room);
      }
    }
    for (const item of owned)
      if (!overBudget.has(item.room))
        claims.set(item.room, [...(claims.get(item.room) ?? []), item.actor]);
  }
  for (const room of cache.keys()) {
    if (!claims.has(room)) cache.delete(room);
  }
  const check = (room: string) => {
    const cached = fresh(room);
    if (cached) return cached.pending;
    const entry = {
      at: now,
      pending: loadRoom(room, signal).catch((error: unknown) => {
        if (missingRoom(error)) return null;
        // The client runs scans one at a time and every load settles before its scan returns,
        // so no later scan can have replaced this entry yet.
        cache.delete(room);
        throw error;
      }),
    };
    cache.set(room, entry);
    return entry.pending;
  };
  const rooms = [...claims.keys()];
  const verified = new Map<string, Invitation | null>();
  let cursor = 0;
  // Settle every worker before returning, so no load of this scan outlives it and touches the
  // cache a later scan owns.
  await Promise.allSettled(
    Array.from({ length: Math.min(4, rooms.length) }, async () => {
      while (cursor < rooms.length) {
        const room = rooms[cursor++] as string;
        const actors = claims.get(room) as (string | undefined)[];
        let loaded: InvitationRoom | null;
        try {
          loaded = await check(room);
        } catch {
          signal.throwIfAborted();
          // Unreachable or 5xx: keep the room, unverified, with the fallback name.
          verified.set(room, unverified(room));
          continue;
        }
        signal.throwIfAborted();
        // The user's own WebID is never a verifying claim: anyone can write it, and the owner
        // is not invited to their own room.
        const actor = actors.find(
          (claim) => claim && claim !== webId && loaded?.members.includes(claim),
        );
        verified.set(
          room,
          loaded && actor ? { room, actor, name: loaded.name, verified: true } : null,
        );
      }
    }),
  );
  signal.throwIfAborted();
  // Every candidate, deduplicated by room URL. Rooms the check budget did not reach, and every
  // own-pod claim when the listing failed, stay as unverified rows; claims for rooms that do
  // not exist, or that loaded without naming the claimed sender, are dropped.
  const candidates = new Map<string, Invitation>();
  for (const item of items) {
    let invitation: Invitation | null | undefined;
    if (!item.own || ownUnchecked || overBudget.has(item.room)) invitation = unverified(item.room);
    else invitation = verified.get(item.room);
    if (!invitation || candidates.has(invitation.room)) continue;
    candidates.set(invitation.room, invitation);
  }
  const all = [...candidates.values()];
  const notifications: Record<string, string[]> = {};
  for (const item of items) {
    if (!candidates.has(item.room)) continue;
    notifications[item.room] = [...(notifications[item.room] ?? []), item.notification];
  }
  const rank = (invitation: Invitation) => (isWithinPodScope(storage, invitation.room) ? 0 : 1);
  // Verified rows keep inbox order. Unverified rows are ordered own-pod first, then by room URL
  // (unique, as rows are keyed by room), never by the poster-supplied date, so a poster cannot
  // choose which rows are listed first.
  const invitations = [
    ...all.filter((invitation) => invitation.verified),
    ...all
      .filter((invitation) => !invitation.verified)
      .sort((a, b) => rank(a) - rank(b) || (a.room < b.room ? -1 : 1)),
  ];
  return {
    invitations,
    truncated,
    ownUnchecked,
    ...(inboxCut === "bytes" ? { listingCut: true as const } : {}),
    notifications,
  };
}
