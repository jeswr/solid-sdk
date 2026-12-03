// AUTHORED-BY Claude Fable 5.2
/**
 * An in-process stand-in for the storage's CRDT sync service, for tests of live mode.
 *
 * `FakeSyncServer` issues sync tickets through a fetch handler and serves the y-websocket
 * message protocol over in-memory sockets: sync step 1/2 and updates (type 0), awareness
 * (type 1), a permission-denied auth message for read-only tickets (type 2) and
 * query-awareness (type 3). It opens no network connection and needs no Node-only module.
 * Given a StorageClient it also acts as the persistence authority and appends what it
 * receives to the document's update log.
 */

import type { StorageClient } from "@jeswr/storage-client";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { writePermissionDenied } from "y-protocols/auth";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { writeSyncStep1, writeSyncStep2, writeUpdate } from "y-protocols/sync";
import { applyUpdate, Doc } from "yjs";
import {
  MESSAGE_AUTH,
  MESSAGE_AWARENESS,
  MESSAGE_QUERY_AWARENESS,
  MESSAGE_SYNC,
  type WebSocketLike,
  Y_PROTOCOL_V1,
} from "./live.js";
import { SolidUpdateStore } from "./store.js";

/** What a ticket allows: send updates, only observe, or nothing (HTTP 403). */
export type FakeAccess = "write" | "read" | "deny";

/** Options for {@link FakeSyncServer}. */
export interface FakeSyncServerOptions {
  /** Origin of the storage the service belongs to. Default `https://memory.example`. */
  origin?: string;
  /** Access decision per room (container URL). Default: everyone may write. */
  authorize?: (room: string) => FakeAccess;
  /** Ticket lifetime. Default 60 000 ms. */
  ticketTtlMs?: number;
  now?: () => number;
  /** Store received updates in each room's update-log container, as the real service does. */
  storage?: StorageClient;
}

function frame(type: number, write: (encoder: encoding.Encoder) => void): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, type);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

/** The client end of an in-memory socket. Delivery is asynchronous and ordered. */
class FakeSocket implements WebSocketLike {
  binaryType = "blob";
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  /** Set by the server once the connection is accepted. */
  toServer: ((bytes: Uint8Array) => void) | undefined;
  serverClosed: (() => void) | undefined;

  send(data: Uint8Array): void {
    if (this.readyState !== 1) throw new Error("the socket is not open");
    const copy = data.slice();
    queueMicrotask(() => this.toServer?.(copy));
  }

  close(): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    queueMicrotask(() => {
      this.serverClosed?.();
      this.onclose?.({});
    });
  }

  /** Server side: complete the handshake. */
  accept(): void {
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.({});
    });
  }

  /** Server side: deliver one binary message. */
  deliver(bytes: Uint8Array): void {
    const copy = bytes.slice();
    queueMicrotask(() => {
      if (this.readyState === 1) this.onmessage?.({ data: copy.buffer });
    });
  }

  /** Server side: the connection is lost (or was never accepted). */
  fail(): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    queueMicrotask(() => {
      this.serverClosed?.();
      this.onerror?.({});
      this.onclose?.({});
    });
  }
}

interface Connection {
  socket: FakeSocket;
  write: boolean;
  /** Awareness client ids this connection announced. */
  clients: Set<number>;
}

interface Room {
  doc: Doc;
  awareness: Awareness;
  connections: Set<Connection>;
  ready: Promise<void>;
  store: SolidUpdateStore | undefined;
  tail: Promise<void>;
}

/** A y-websocket-compatible sync service that lives in the test process. */
export class FakeSyncServer {
  /** The ticket endpoint, as `features.realtimeCollab.detail.endpoint` would advertise it. */
  readonly endpoint: string;
  /** The service's `extra.roomTemplate`. */
  readonly roomTemplate: string;
  /** Every room the ticket endpoint was asked for, in order. */
  readonly ticketRequests: string[] = [];
  /** Errors of the optional log persistence. */
  readonly errors: unknown[] = [];
  /** While `true` the ticket endpoint fails like a dead network and sockets are refused. */
  offline = false;
  /** When set, the ticket endpoint answers with this status and no body. */
  ticketStatus: number | undefined;
  /** When set, the ticket endpoint answers 200 with this JSON instead of a real ticket. */
  ticketBody: unknown;

  private readonly rooms = new Map<string, Room>();
  private readonly tickets = new Map<
    string,
    { room: string; access: FakeAccess; expires: number }
  >();
  private readonly socketBase: string;
  private readonly options: FakeSyncServerOptions;
  private sequence = 0;

  constructor(options: FakeSyncServerOptions = {}) {
    this.options = options;
    const origin = new URL(options.origin ?? "https://memory.example").origin;
    this.endpoint = `${origin}/.sync/ticket`;
    this.socketBase = `${origin.replace(/^http/, "ws")}/.sync/rooms/`;
    this.roomTemplate = `${this.socketBase}{room}`;
  }

  /** The feature entry a storage with this service advertises. */
  get realtimeCollab(): {
    state: "available";
    evidence: string;
    detail: { endpoint: string; protocols: string[] };
  } {
    return {
      state: "available",
      evidence: `test:CrdtSyncService:${this.endpoint}`,
      detail: { endpoint: this.endpoint, protocols: [Y_PROTOCOL_V1] },
    };
  }

  /** A view of `storage` whose features advertise this service. */
  advertise<T extends StorageClient>(storage: T): T {
    return Object.create(storage, {
      features: { value: { ...storage.features, realtimeCollab: this.realtimeCollab } },
    }) as T;
  }

  /** The fetch that answers the ticket endpoint (and nothing else). */
  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (this.offline) throw new TypeError("fetch failed");
    if (url !== this.endpoint) return new Response(null, { status: 404 });
    if ((init?.method ?? "GET").toUpperCase() !== "POST") {
      return new Response(null, { status: 405 });
    }
    let room: unknown;
    try {
      room = (JSON.parse(String(init?.body)) as { room?: unknown }).room;
    } catch {
      room = undefined;
    }
    if (typeof room !== "string") return new Response(null, { status: 400 });
    this.ticketRequests.push(room);
    if (this.ticketStatus !== undefined) return new Response(null, { status: this.ticketStatus });
    if (this.ticketBody !== undefined) return Response.json(this.ticketBody);
    const access = this.options.authorize?.(room) ?? "write";
    if (access === "deny") return new Response(null, { status: 403 });
    const ticket = `t${++this.sequence}-${crypto.randomUUID()}`;
    const expires = this.now() + (this.options.ticketTtlMs ?? 60_000);
    this.tickets.set(ticket, { room, access, expires });
    return Response.json({
      url: `${this.socketBase}${encodeURIComponent(room)}?ticket=${ticket}`,
      expires,
    });
  };

  /** The socket constructor to inject as `socketFactory`. */
  readonly socketFactory = (url: string): WebSocketLike => {
    const socket = new FakeSocket();
    const parsed = new URL(url);
    const ticket = this.tickets.get(parsed.searchParams.get("ticket") ?? "");
    // A ticket opens one socket, for its own room, before it expires.
    this.tickets.delete(parsed.searchParams.get("ticket") ?? "");
    if (
      this.offline ||
      !ticket ||
      ticket.expires <= this.now() ||
      !url.startsWith(this.socketBase) ||
      decodeURIComponent(parsed.pathname.slice(new URL(this.socketBase).pathname.length)) !==
        ticket.room
    ) {
      socket.fail();
      return socket;
    }
    const room = this.room(ticket.room);
    void room.ready.then(() => this.accept(room, socket, ticket.access === "write"));
    return socket;
  };

  /** The service's copy of a room's document. */
  docFor(room: string): Doc {
    return this.room(room).doc;
  }

  /** The service's awareness for a room (its own local state is always `null`). */
  awarenessFor(room: string): Awareness {
    return this.room(room).awareness;
  }

  /** Number of open sockets, in one room or in all. */
  connectionCount(room?: string): number {
    let count = 0;
    for (const [name, entry] of this.rooms) {
      if (room === undefined || room === name) count += entry.connections.size;
    }
    return count;
  }

  /** Lose every open socket, as a network failure would. */
  dropConnections(): void {
    for (const room of this.rooms.values()) {
      for (const connection of [...room.connections]) connection.socket.fail();
    }
  }

  /** Await the log writes the service has queued (see `storage`). */
  async settle(): Promise<void> {
    await Promise.all([...this.rooms.values()].map((room) => room.ready.then(() => room.tail)));
  }

  /** Close every socket and release the rooms. */
  close(): void {
    this.dropConnections();
    for (const room of this.rooms.values()) {
      room.awareness.destroy();
      room.doc.destroy();
    }
    this.rooms.clear();
    this.tickets.clear();
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private room(name: string): Room {
    let room = this.rooms.get(name);
    if (room) return room;
    const doc = new Doc();
    const awareness = new Awareness(doc);
    awareness.setLocalState(null);
    const store = this.options.storage
      ? new SolidUpdateStore({ container: name, storage: this.options.storage })
      : undefined;
    const created: Room = {
      doc,
      awareness,
      connections: new Set(),
      store,
      tail: Promise.resolve(),
      // The authority starts from what the log already holds.
      ready: store
        ? store.loadLog().then(
            (records) => {
              for (const record of records) applyUpdate(doc, record.update, "log");
            },
            (cause) => {
              this.errors.push(cause);
            },
          )
        : Promise.resolve(),
    };
    room = created;
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === "log") return;
      const bytes = frame(MESSAGE_SYNC, (encoder) => writeUpdate(encoder, update));
      for (const connection of created.connections) {
        if (connection !== origin) connection.socket.deliver(bytes);
      }
      if (store) {
        created.tail = created.tail
          .then(async () => {
            await store.appendUpdate(update);
          })
          .catch((cause: unknown) => {
            this.errors.push(cause);
          });
      }
    });
    awareness.on(
      "update",
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const changed = [...added, ...updated, ...removed];
        const from = [...created.connections].find((connection) => connection === origin);
        if (from) {
          for (const client of [...added, ...updated]) from.clients.add(client);
          for (const client of removed) from.clients.delete(client);
        }
        const bytes = frame(MESSAGE_AWARENESS, (encoder) =>
          encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, changed)),
        );
        for (const connection of created.connections) {
          if (connection !== origin) connection.socket.deliver(bytes);
        }
      },
    );
    this.rooms.set(name, room);
    return room;
  }

  private accept(room: Room, socket: FakeSocket, write: boolean): void {
    if (socket.readyState !== 0) return;
    const connection: Connection = { socket, write, clients: new Set() };
    room.connections.add(connection);
    socket.toServer = (bytes) => this.receive(room, connection, bytes);
    socket.serverClosed = () => {
      room.connections.delete(connection);
      removeAwarenessStates(room.awareness, [...connection.clients], null);
    };
    socket.accept();
    socket.deliver(frame(MESSAGE_SYNC, (encoder) => writeSyncStep1(encoder, room.doc)));
    const present = [...room.awareness.getStates().keys()];
    if (present.length > 0) socket.deliver(this.awarenessFrame(room, present));
  }

  private awarenessFrame(room: Room, clients: number[]): Uint8Array {
    return frame(MESSAGE_AWARENESS, (encoder) =>
      encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(room.awareness, clients)),
    );
  }

  private receive(room: Room, connection: Connection, bytes: Uint8Array): void {
    if (!room.connections.has(connection)) return;
    const decoder = decoding.createDecoder(bytes);
    const type = decoding.readVarUint(decoder);
    if (type === MESSAGE_SYNC) {
      const step = decoding.readVarUint(decoder);
      const payload = decoding.readVarUint8Array(decoder);
      if (step === 0) {
        connection.socket.deliver(
          frame(MESSAGE_SYNC, (encoder) => writeSyncStep2(encoder, room.doc, payload)),
        );
      } else if (connection.write) {
        applyUpdate(room.doc, payload, connection);
      } else if (payload.byteLength > 2) {
        // A read ticket observes; a non-empty update from it is refused.
        connection.socket.deliver(
          frame(MESSAGE_AUTH, (encoder) => writePermissionDenied(encoder, "read-only ticket")),
        );
      }
    } else if (type === MESSAGE_AWARENESS) {
      applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(decoder), connection);
    } else if (type === MESSAGE_QUERY_AWARENESS) {
      connection.socket.deliver(this.awarenessFrame(room, [...room.awareness.getStates().keys()]));
    }
  }
}
