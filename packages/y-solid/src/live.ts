// AUTHORED-BY Claude Fable 5.2
/**
 * Live mode transport (ADR-006 D1): a short-lived sync ticket from the storage's
 * `CrdtSyncService`, then the y-websocket message protocol (sync 0, awareness 1, auth 2,
 * query-awareness 3) over one WebSocket. The service is the persistence authority, so this
 * module writes nothing to the pod; the owner falls back to the update log whenever the
 * socket is down.
 */

import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
  type Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { writeSyncStep1, writeSyncStep2, writeUpdate } from "y-protocols/sync";
import type { Doc } from "yjs";
import { applyUntrusted, toError } from "./apply.js";
import { readBodyCapped } from "./body.js";
import type { ProviderTimers } from "./provider.js";

/** The profile a `CrdtSyncService` must conform to. */
export const Y_PROTOCOL_V1 = "https://jeswr.org/ns/solid-sd#y-protocol-v1";

/** y-websocket message types. */
export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;
export const MESSAGE_AUTH = 2;
export const MESSAGE_QUERY_AWARENESS = 3;

const MAX_TICKET_BYTES = 64 * 1024;
const DEFAULT_MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
const DEFAULT_UNCONFIRMED_WINDOW_MS = 30_000;

/** The browser WebSocket surface this module uses; a fake needs nothing more. */
export interface WebSocketLike {
  binaryType: string;
  send(data: Uint8Array): void;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

/** Socket state as the owner sees it. */
export type LiveStatus = "connecting" | "connected" | "disconnected";

/** Live sync cannot work with this service; retrying would not help. */
export class LiveUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "LiveUnavailableError";
  }
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * Validate the advertised ticket endpoint: an absolute `https:` URL on the storage's own
 * origin, without credentials or fragment. `http:` is accepted only for a loopback storage
 * when `allowInsecureLoopback` is set. Returns `null` for anything else.
 */
export function validateTicketEndpoint(
  endpoint: unknown,
  storageRoot: string,
  allowInsecureLoopback = false,
): URL | null {
  if (typeof endpoint !== "string") return null;
  let url: URL;
  let root: URL;
  try {
    url = new URL(endpoint);
    root = new URL(storageRoot);
  } catch {
    return null;
  }
  const insecure = url.protocol === "http:" && allowInsecureLoopback && isLoopback(url.hostname);
  if (url.protocol !== "https:" && !insecure) return null;
  if (url.origin !== root.origin || url.username || url.password || url.hash) return null;
  return url;
}

/** Expand a `roomTemplate` (`wss://host/sync/{room}`) for a container. */
export function expandRoomTemplate(template: string, container: string): string {
  return template.replaceAll("{room}", encodeURIComponent(container));
}

/** Validate a socket URL: `wss:` on the ticket endpoint's host, no credentials or fragment. */
function socketUrl(raw: string, endpoint: URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LiveUnavailableError("the sync service returned an invalid socket URL");
  }
  const insecure = url.protocol === "ws:" && endpoint.protocol === "http:";
  if (
    (url.protocol !== "wss:" && !insecure) ||
    url.host !== endpoint.host ||
    url.username ||
    url.password ||
    url.hash
  ) {
    // The URL carries the ticket, so it is never echoed.
    throw new LiveUnavailableError("the sync service returned a socket URL on another host");
  }
  return url;
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

function message(type: number, write: (encoder: encoding.Encoder) => void): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, type);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

/** Construction options of {@link LiveConnection}. */
export interface LiveConnectionOptions {
  doc: Doc;
  awareness: Awareness;
  /** The document's update-log container URL; it names the room. */
  container: string;
  /** The validated ticket endpoint (see {@link validateTicketEndpoint}). */
  endpoint: URL;
  /** The authenticated fetch for the ticket request. */
  fetch: typeof globalThis.fetch;
  /** `extra.roomTemplate` of the service, when the app knows it. */
  roomTemplate?: string;
  socketFactory: (url: string) => WebSocketLike;
  timers: ProviderTimers;
  /** Jitter source in [0, 1). */
  random: () => number;
  now: () => number;
  /** Largest accepted socket message. Default 64 MiB. */
  maxMessageBytes?: number;
  /**
   * How long a local update sent over the socket counts as unconfirmed. If the socket drops
   * within this window the update is handed to `onDrop`. Default 30 000.
   */
  unconfirmedWindowMs?: number;
  onStatus(status: LiveStatus): void;
  onSynced(synced: boolean): void;
  onError(error: Error): void;
  /** Local updates the service may not have stored when the socket went away. */
  onDrop(updates: Uint8Array[]): void;
  /** Live sync is not usable (denied, not offered, or misconfigured). No retry follows. */
  onUnavailable(reason: string): void;
}

/**
 * One document's live connection. `start()` requests a ticket and opens the socket;
 * a lost socket is re-opened with a fresh ticket after a jittered exponential delay
 * (1 s floor, 60 s ceiling). Incoming updates are validated on a scratch document before
 * they reach the live one and carry this object as their transaction origin.
 */
export class LiveConnection {
  /** The socket is open and the handshake has been sent. */
  connected = false;
  /** The service's state has been received (sync step 2) on the current socket. */
  synced = false;
  /** The service refused this client's updates; local edits must go to the log. */
  readOnly = false;

  private wanted = false;
  private generation = 0;
  private attempts = 0;
  private reported = false;
  private socket: WebSocketLike | undefined;
  private retryTimer: unknown;
  private abort: AbortController | undefined;
  private unconfirmed: { at: number; update: Uint8Array }[] = [];
  private readonly awarenessHandler: (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => void;

  constructor(private readonly options: LiveConnectionOptions) {
    this.awarenessHandler = ({ added, updated, removed }, origin) => {
      // States that arrived over the socket are not sent back.
      if (origin === this) return;
      this.send(this.awarenessMessage([...added, ...updated, ...removed]));
    };
    options.awareness.on("update", this.awarenessHandler);
  }

  /** Connect, and keep reconnecting until {@link stop}. */
  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    void this.open();
  }

  /** Skip the current backoff delay (for example on the browser's `online` event). */
  retryNow(): void {
    if (!this.wanted || this.retryTimer === undefined) return;
    this.options.timers.clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    void this.open();
  }

  /** Close the socket and stop reconnecting. Unconfirmed local updates go to `onDrop`. */
  stop(): void {
    if (!this.wanted && !this.socket) return;
    this.wanted = false;
    this.generation++;
    this.abort?.abort();
    if (this.retryTimer !== undefined) this.options.timers.clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    const socket = this.socket;
    if (!socket) {
      this.options.onStatus("disconnected");
      return;
    }
    // Tell the other clients this one is gone before the socket closes.
    const { awareness, doc } = this.options;
    this.send(
      message(MESSAGE_AWARENESS, (encoder) =>
        encoding.writeVarUint8Array(
          encoder,
          encodeAwarenessUpdate(awareness, [doc.clientID], new Map()),
        ),
      ),
    );
    this.closed(socket);
  }

  /** {@link stop}, and detach from the awareness instance. */
  destroy(): void {
    this.stop();
    this.options.awareness.off("update", this.awarenessHandler);
  }

  /**
   * Send one document update. Returns `false` when it was not sent (socket down, or a local
   * update on a read-only connection); the caller then writes it to the log.
   *
   * @param local whether the update originates in this client (not a replay of the log).
   */
  sendUpdate(update: Uint8Array, local: boolean): boolean {
    if (local && this.readOnly) return false;
    if (!this.send(message(MESSAGE_SYNC, (encoder) => writeUpdate(encoder, update)))) return false;
    if (local) {
      const now = this.options.now();
      const window = this.options.unconfirmedWindowMs ?? DEFAULT_UNCONFIRMED_WINDOW_MS;
      this.unconfirmed = this.unconfirmed.filter((entry) => now - entry.at < window);
      this.unconfirmed.push({ at: now, update });
    }
    return true;
  }

  private send(bytes: Uint8Array): boolean {
    const socket = this.socket;
    if (!socket || !this.connected) return false;
    try {
      socket.send(bytes);
      return true;
    } catch {
      this.closed(socket);
      return false;
    }
  }

  private awarenessMessage(clients: number[]): Uint8Array {
    return message(MESSAGE_AWARENESS, (encoder) =>
      encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(this.options.awareness, clients)),
    );
  }

  private async open(): Promise<void> {
    const generation = ++this.generation;
    const abort = new AbortController();
    this.abort = abort;
    this.options.onStatus("connecting");
    let socket: WebSocketLike;
    try {
      const url = await this.requestTicket(abort.signal);
      if (generation !== this.generation) return;
      socket = this.options.socketFactory(url);
    } catch (cause) {
      if (generation !== this.generation) return;
      this.options.onStatus("disconnected");
      if (cause instanceof LiveUnavailableError) {
        this.wanted = false;
        this.options.onUnavailable(cause.message);
        return;
      }
      // One report per outage, not one per retry.
      if (!this.reported) {
        this.reported = true;
        this.options.onError(
          new Error(`[y-solid] live sync is not reachable: ${toError(cause).message}`),
        );
      }
      this.retry();
      return;
    }
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    const current = (): boolean => generation === this.generation && this.socket === socket;
    socket.onopen = () => {
      if (current()) this.opened();
    };
    socket.onmessage = (event) => {
      if (current()) this.received(socket, event.data);
    };
    socket.onclose = socket.onerror = () => {
      if (current()) this.closed(socket);
    };
  }

  /** POST `{ room }` to the ticket endpoint and return the validated socket URL. */
  private async requestTicket(signal: AbortSignal): Promise<string> {
    const { endpoint, container, roomTemplate } = this.options;
    const response = await this.options.fetch(endpoint.href, {
      method: "POST",
      redirect: "manual",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ room: container }),
      signal,
    });
    const { status } = response;
    if (response.type === "opaqueredirect" || (status >= 300 && status < 400)) {
      throw new LiveUnavailableError("the ticket request was redirected");
    }
    if (status === 401 || status === 403) {
      throw new LiveUnavailableError("the sync service denied access to this document");
    }
    if (status === 404 || status === 405 || status === 410 || status === 501) {
      throw new LiveUnavailableError("the sync service does not issue tickets");
    }
    if (!response.ok) throw new Error(`ticket request failed with status ${status}`);
    const bytes = await readBodyCapped(response, MAX_TICKET_BYTES, endpoint.href);
    const body = JSON.parse(new TextDecoder().decode(bytes)) as {
      url?: unknown;
      ticket?: unknown;
      expires?: unknown;
    } | null;
    const expected = roomTemplate
      ? socketUrl(expandRoomTemplate(roomTemplate, container), endpoint)
      : undefined;
    let url: URL;
    if (typeof body?.url === "string") {
      url = socketUrl(body.url, endpoint);
      if (expected && (url.origin !== expected.origin || url.pathname !== expected.pathname)) {
        throw new LiveUnavailableError("the ticket does not match the advertised room template");
      }
    } else if (expected && typeof body?.ticket === "string") {
      url = expected;
      url.searchParams.set("ticket", body.ticket);
    } else {
      throw new Error("the ticket response has no socket URL");
    }
    const expires = body?.expires;
    const expiresAt =
      typeof expires === "number"
        ? // Seconds or milliseconds since the epoch.
          expires < 1e11
          ? expires * 1000
          : expires
        : typeof expires === "string"
          ? Date.parse(expires)
          : Number.NaN;
    if (expiresAt <= this.options.now()) throw new Error("the sync ticket has already expired");
    return url.href;
  }

  private retry(): void {
    if (!this.wanted) return;
    const ceiling = Math.min(60_000, 1000 * 2 ** Math.min(this.attempts++, 16));
    const delay = Math.max(1000, this.options.random() * ceiling);
    this.retryTimer = this.options.timers.setTimeout(() => {
      this.retryTimer = undefined;
      if (this.wanted) void this.open();
    }, delay);
  }

  private opened(): void {
    this.attempts = 0;
    this.reported = false;
    // A new ticket may carry different access.
    this.readOnly = false;
    this.connected = true;
    this.options.onStatus("connected");
    const { awareness, doc } = this.options;
    this.send(message(MESSAGE_SYNC, (encoder) => writeSyncStep1(encoder, doc)));
    // Re-setting the state advances its clock, so peers that saw this client leave accept
    // it again; the awareness listener then sends it.
    const state = awareness.getLocalState();
    if (state !== null) awareness.setLocalState(state);
  }

  private closed(socket: WebSocketLike): void {
    if (this.socket !== socket) return;
    this.socket = undefined;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
    this.connected = false;
    if (this.synced) {
      this.synced = false;
      this.options.onSynced(false);
    }
    // Remote cursors must not linger while nothing can update them.
    const { awareness, doc } = this.options;
    const remote = [...awareness.getStates().keys()].filter((client) => client !== doc.clientID);
    removeAwarenessStates(awareness, remote, this);
    const dropped = this.unconfirmed.map((entry) => entry.update);
    this.unconfirmed = [];
    if (dropped.length > 0) this.options.onDrop(dropped);
    this.options.onStatus("disconnected");
    this.retry();
  }

  private received(socket: WebSocketLike, data: unknown): void {
    const bytes = toBytes(data);
    if (!bytes) return;
    if (bytes.byteLength > (this.options.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES)) {
      this.options.onError(new Error("[y-solid] closed the sync socket: message too large"));
      this.closed(socket);
      return;
    }
    try {
      this.handle(bytes);
    } catch (cause) {
      // The service is not trusted with the document: a bad frame is dropped, not applied.
      this.options.onError(
        new Error(`[y-solid] ignored a malformed sync message: ${toError(cause).message}`),
      );
    }
  }

  private handle(bytes: Uint8Array): void {
    const { doc, awareness } = this.options;
    const decoder = decoding.createDecoder(bytes);
    switch (decoding.readVarUint(decoder)) {
      case MESSAGE_SYNC: {
        const step = decoding.readVarUint(decoder);
        const payload = decoding.readVarUint8Array(decoder);
        if (step === 0) {
          // Step 1: the service's state vector. Answer with everything it lacks, which
          // includes edits made while the socket was down.
          this.send(message(MESSAGE_SYNC, (encoder) => writeSyncStep2(encoder, doc, payload)));
        } else if (step === 1 || step === 2) {
          const result = applyUntrusted(doc, [[payload]], this);
          for (const error of result.errors) this.options.onError(error);
          if (step === 1 && !this.synced) {
            this.synced = true;
            this.options.onSynced(true);
          }
        }
        break;
      }
      case MESSAGE_AWARENESS:
        applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), this);
        break;
      case MESSAGE_AUTH:
        if (decoding.readVarUint(decoder) === 0) {
          const reason = decoding.readVarString(decoder);
          this.readOnly = true;
          this.options.onError(
            new Error(`[y-solid] the sync service refused this client's updates: ${reason}`),
          );
        }
        break;
      case MESSAGE_QUERY_AWARENESS:
        this.send(this.awarenessMessage([...awareness.getStates().keys()]));
        break;
      default:
        // An unknown message type from a newer service is ignored.
        break;
    }
  }
}
