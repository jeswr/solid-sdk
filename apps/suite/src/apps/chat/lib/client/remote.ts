// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// Rooms kept in other people's pods. Nothing here sends a request on its own, and nothing sends one
// to another pod before the person agreed to open that exact room (`RoomGrants`). Everything read
// from such a room is treated as hostile: its server chooses every byte.
import { createPodScopedFetch, isWithinPodScope, refuseRedirects } from "@jeswr/guarded-fetch";
import { MAX_ROOM_URL_LENGTH } from "../../../../lib/chat-invitation-room";
import { invitationRoom, roomContainer } from "../model";

/** Bytes read for one of the room's documents. A longer one is left out, as unreadable data. */
export const MAX_REMOTE_BYTES = 1024 * 1024;
/** Member folders one page of a room may read; a room that asks for more is not opened. */
export const MAX_REMOTE_FOLDERS = 64;
/** Members shown for a room, and files listed. */
export const MAX_REMOTE_LIST = 200;
/** Messages kept from one page, the newest ones. */
export const MAX_REMOTE_MESSAGES = 5000;
/** Characters kept of one message, and of a room's name. */
export const MAX_REMOTE_TEXT = 20_000;
export const MAX_REMOTE_NAME = 200;
/** How long the other pod may take to answer in full. */
export const REMOTE_TIMEOUT_MS = 15_000;
/** The same for a file going up or down. */
export const REMOTE_FILE_TIMEOUT_MS = 120_000;

/** Why Chat did not ask another pod, or stopped asking it. */
export class RemoteRoomError extends Error {
  override name = "RemoteRoomError";
  constructor(
    readonly code: /** The person has not agreed to open the room, or that ended: no request was sent. */
      | "closed"
      /** The room lists more folders than Chat reads. */
      | "too-large",
  ) {
    super(
      code === "closed"
        ? "This conversation is in another pod and has not been opened"
        : "This conversation is too large to open",
    );
  }
}

/** The session's answer to one consent; `revoke` stops the account being used there. */
export interface RoomGrant {
  revoke(): void;
}

/**
 * The rooms in other pods the person agreed to open in this session. One entry is one room's own
 * folder: it never covers another room or path on that host. Closing a room also aborts what is
 * still on its way there.
 */
export class RoomGrants {
  private readonly rooms = new Map<string, { grant: RoomGrant; lifetime: AbortController }>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  isOpen(room: string): boolean {
    return this.rooms.has(room);
  }
  openRooms(): string[] {
    return [...this.rooms.keys()];
  }
  /** The open room that holds `url`, if any. */
  holding(url: string): string | undefined {
    for (const room of this.rooms.keys()) if (isWithinPodScope(room, url)) return room;
    return undefined;
  }
  /** Ends when the room is closed; undefined for a room that is not open. */
  lifetime(room: string): AbortSignal | undefined {
    return this.rooms.get(room)?.lifetime.signal;
  }
  open(room: string, grant: RoomGrant): void {
    const previous = this.rooms.get(room);
    if (previous) previous.grant.revoke();
    this.rooms.set(room, { grant, lifetime: previous?.lifetime ?? new AbortController() });
    this.changed();
  }
  close(room: string): void {
    const entry = this.rooms.get(room);
    if (!entry) return;
    this.rooms.delete(room);
    entry.lifetime.abort(new RemoteRoomError("closed"));
    entry.grant.revoke();
    this.changed();
  }
  closeAll(): void {
    for (const room of [...this.rooms.keys()]) this.close(room);
  }
  private changed(): void {
    this.revision++;
    for (const listener of [...this.listeners]) listener();
  }
  snapshot = (): number => this.revision;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

/** solid-logic 6.2.0 util/utils.ts:48 uses the invitee's host, including a port if present. */
export function individualChat(value: string, recipient?: string): string | undefined {
  const peer = /\/IndividualChats\/([a-z0-9.-]+(?:(?::|%3A)\d{1,5})?)\/$/.exec(value)?.[1];
  if (!peer || value.length > MAX_ROOM_URL_LENGTH) return undefined;
  if (recipient && peer.replace("%3A", ":") !== new URL(recipient).host) return undefined;
  return new URL(value).href === value && roomContainer(value) === value ? value : undefined;
}

/** Offer consent only for a room folder in its one canonical spelling, never a whole pod. */
export function remoteRoom(value: string, storage: string): string | undefined {
  try {
    const room = individualChat(value) ?? invitationRoom(value);
    return new URL(room).href === room && !isWithinPodScope(storage, room) ? room : undefined;
  } catch {
    return undefined;
  }
}

/** An answer whose body Chat never reads, without it. An opaque redirect has none to begin with. */
function headOf(response: Response): Response {
  if (response.status === 0) return response;
  void response.body?.cancel().catch(() => undefined);
  return new Response(null, { status: response.status, headers: response.headers });
}

/** Reads at most `max` bytes; undefined when there are more. */
async function readAll(response: Response, max: number): Promise<Uint8Array | undefined> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      return undefined;
    }
    parts.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.byteLength;
  }
  return body;
}

export interface RemoteFetchOptions {
  /** Requests this fetch may send in all: one operation's budget. */
  requests?: number;
  /** A file: the body is handed on as it arrives, for the caller to bound. */
  file?: boolean;
  timeoutMs?: number;
}
/**
 * The only way Chat reaches a room in another pod. Each request is checked when it is sent: inside
 * the room's own folder, no redirect followed, and only while the person's consent stands. It
 * gives up after a while, and never holds more of an answer than `MAX_REMOTE_BYTES`.
 */
export function remoteRoomFetch(
  sessionFetch: typeof globalThis.fetch,
  grants: RoomGrants,
  room: string,
  {
    requests = Number.POSITIVE_INFINITY,
    file = false,
    timeoutMs = file ? REMOTE_FILE_TIMEOUT_MS : REMOTE_TIMEOUT_MS,
  }: RemoteFetchOptions = {},
): typeof globalThis.fetch {
  let left = requests;
  const send: typeof globalThis.fetch = async (input, init) => {
    const lifetime = grants.lifetime(room);
    if (!lifetime) throw new RemoteRoomError("closed");
    if (left-- <= 0) throw new RemoteRoomError("too-large");
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([lifetime, timeout, init?.signal].filter((one) => !!one));
    try {
      const response = await sessionFetch(input, { ...init, signal });
      // Errors carry nothing to read; a redirect is refused by the wrapper below.
      if (response.status < 200 || response.status >= 300) return headOf(response);
      if (init?.method !== undefined && init.method !== "GET") return headOf(response);
      if (file) return response;
      const body = await readAll(response, MAX_REMOTE_BYTES);
      // Too much to read counts as data Chat can't use (415), so one member's oversized day is
      // left out like any other unreadable one instead of failing the whole room.
      if (!body) return new Response(null, { status: 415 });
      return new Response(body.byteLength ? (body as BodyInit) : null, {
        status: response.status,
        headers: response.headers,
      });
    } catch (error) {
      // As a lost connection reads: the pod did not answer.
      if (timeout.aborted) throw new TypeError("The other pod took too long to answer");
      if (lifetime.aborted) throw new RemoteRoomError("closed");
      throw error;
    }
  };
  return createPodScopedFetch(room, { fetch: refuseRedirects(send), maxRedirects: 0 });
}

/** Text from another pod for a single line: no line breaks, controls or direction overrides. */
export function plainLine(value: string, max: number): string {
  return value
    .replace(/[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/gu, " ")
    .trim()
    .slice(0, max)
    .toWellFormed();
}

/**
 * The time a message may claim: within the day it is stored under, and never still to come. A room
 * in another pod could otherwise date a message ahead, and everything after it would count as read.
 */
export function withinDay(
  id: string,
  published: string | undefined,
  now: number = Date.now(),
): string | undefined {
  const day = /\/(\d{4})\/(\d{2})\/(\d{2})(?:\.ttl|\/chat\.ttl)#/.exec(id);
  if (!day || published === undefined) return published;
  const start = Date.parse(`${day[1]}-${day[2]}-${day[3]}T00:00:00.000Z`);
  if (Number.isNaN(start)) return undefined;
  const last = Math.max(start, Math.min(start + 86_400_000 - 1, now));
  return new Date(Math.min(Math.max(Date.parse(published), start), last)).toISOString();
}

/**
 * Whether a person's address may be asked for their name. Member lists and message authors come
 * from whoever keeps the room, so an address on this machine or a private network is never asked.
 */
export function publicHost(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  return (
    protocol === "https:" &&
    hostname.includes(".") &&
    !/^[\d.]+$/.test(hostname) &&
    !/\.(?:localhost|local|internal|lan|home|arpa)\.?$/.test(hostname)
  );
}
