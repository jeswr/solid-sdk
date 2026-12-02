// AUTHORED-BY Claude Opus 5.5
//
// Test-only (not exported, excluded from the build): an in-process y-protocol-v1 relay. It
// issues tickets over a fake fetch, accepts fake sockets carrying a valid ticket and speaks the
// y-websocket server protocol with the real y-protocols encoders: on connect it sends sync step 1
// and the awareness states, answers step 1 with step 2, applies and broadcasts updates, and
// relays awareness. Optionally it persists every room update into the room's log container
// (the ADR-006 persistence-authority role). Delivery is asynchronous (microtasks).

import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { readSyncMessage, writeSyncStep1, writeUpdate } from "y-protocols/sync";
import * as Y from "yjs";
import type { YWebSocket } from "./live.js";
import type { SolidLogStore } from "./log-store.js";

type Listener = (event: never) => void;

export class FakeSocket implements YWebSocket {
  binaryType = "blob";
  readyState = 0;
  readonly url: string;
  readonly sent: Uint8Array[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();
  /** Server side of this socket (set by the relay on accept). */
  peer: ServerConn | undefined;
  closeArgs: [number | undefined, string | undefined] | undefined;

  constructor(url: string, relay: FakeRelay) {
    this.url = url;
    relay.sockets.push(this);
    queueMicrotask(() => relay.accept(this));
  }

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    return count;
  }

  dispatch(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      (listener as (event: unknown) => void)(event);
    }
  }

  send(data: Uint8Array): void {
    if (this.readyState !== 1) throw new Error("socket not open");
    const copy = Uint8Array.from(data);
    this.sent.push(copy);
    const peer = this.peer;
    queueMicrotask(() => peer?.receive(copy));
  }

  /** Client-initiated close. */
  close(code?: number, reason?: string): void {
    this.closeArgs = [code, reason];
    if (this.readyState >= 2) return;
    this.readyState = 2;
    queueMicrotask(() => this.serverClose(code ?? 1000, reason ?? ""));
  }

  /** Server-initiated (or completed) close. */
  serverClose(code: number, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.peer?.closed();
    this.dispatch("close", { code, reason });
  }

  /** Deliver raw data to the client. */
  deliver(data: unknown): void {
    if (this.readyState !== 1) return;
    queueMicrotask(() => this.dispatch("message", { data }));
  }
}

interface Room {
  doc: Y.Doc;
  awareness: Awareness;
  conns: Set<ServerConn>;
}

class ServerConn {
  readonly controlled = new Set<number>();
  constructor(
    readonly socket: FakeSocket,
    readonly room: Room,
    readonly relay: FakeRelay,
    readonly writable: boolean,
  ) {}

  sendBytes(bytes: Uint8Array): void {
    this.socket.deliver(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }

  receive(bytes: Uint8Array): void {
    if (this.socket.readyState !== 1) return;
    this.relay.received.push(bytes);
    const decoder = decoding.createDecoder(bytes);
    const type = decoding.readVarUint(decoder);
    if (type === 0) {
      const peek = decoding.createDecoder(bytes);
      decoding.readVarUint(peek);
      const step = decoding.readVarUint(peek);
      if (step !== 0 && !this.writable) {
        this.socket.serverClose(4403, "read-only");
        return;
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      readSyncMessage(decoder, encoder, this.room.doc, this);
      if (encoding.length(encoder) > 1) this.sendBytes(encoding.toUint8Array(encoder));
    } else if (type === 1) {
      const update = decoding.readVarUint8Array(decoder);
      applyAwarenessUpdate(this.room.awareness, update, this);
    } else if (type === 3 && this.relay.answerQueries) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint8Array(
        encoder,
        encodeAwarenessUpdate(this.room.awareness, [...this.room.awareness.getStates().keys()]),
      );
      this.sendBytes(encoding.toUint8Array(encoder));
    }
  }

  closed(): void {
    this.room.conns.delete(this);
    removeAwarenessStates(this.room.awareness, [...this.controlled], null);
  }
}

export interface FakeRelayOptions {
  endpoint?: string;
  roomBase?: string;
  /** Persist room updates into this log store (the relay as persistence authority). */
  store?: (room: string) => SolidLogStore | undefined;
  /** Agents (by ticket request header `x-agent`) that may only observe. */
  readOnly?: Set<string>;
}

/** An in-process y-protocol-v1 relay with a ticket endpoint. */
export class FakeRelay {
  readonly endpoint: string;
  readonly roomBase: string;
  readonly rooms = new Map<string, Room>();
  readonly sockets: FakeSocket[] = [];
  readonly received: Uint8Array[] = [];
  readonly tickets = new Map<string, { room: string; writable: boolean }>();
  ticketRequests = 0;
  /** Override the next ticket responses (status/body). */
  ticketResponses: (() => Response | Promise<Response>)[] = [];
  /** Refuse socket opens with this close code while set. */
  refuseOpen: number | undefined;
  /** Answer query-awareness (type 3) messages. */
  answerQueries = true;
  /** Do not send sync step 1 on accept; the test calls `sendStep1` later. */
  holdStep1 = false;
  readonly persisted: Promise<unknown>[] = [];
  private readonly options: FakeRelayOptions;

  constructor(options: FakeRelayOptions = {}) {
    this.options = options;
    this.endpoint = options.endpoint ?? "https://pod.example/.sync/tickets";
    this.roomBase = options.roomBase ?? "wss://pod.example/.sync/rooms/";
  }

  get roomTemplate(): string {
    return `${this.roomBase}{room}`;
  }

  /** The socket constructor to inject into providers. */
  get socketClass(): new (
    url: string,
  ) => FakeSocket {
    const relay = this;
    return class extends FakeSocket {
      constructor(url: string) {
        super(url, relay);
      }
    };
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : String(input);
    if (url !== this.endpoint || init?.method !== "POST") {
      return new Response(null, { status: 404 });
    }
    this.ticketRequests++;
    const override = this.ticketResponses.shift();
    if (override) return override();
    const body = JSON.parse(String(init.body)) as { room: string };
    const agent = new Headers(init.headers).get("x-agent") ?? "";
    const ticket = crypto.randomUUID();
    this.tickets.set(ticket, {
      room: body.room,
      writable: !this.options.readOnly?.has(agent),
    });
    return Response.json({
      url: `${this.roomBase}${encodeURIComponent(body.room)}?ticket=${ticket}`,
      expires: Date.now() + 60_000,
    });
  };

  room(name: string): Room {
    let room = this.rooms.get(name);
    if (!room) {
      const doc = new Y.Doc();
      const awareness = new Awareness(doc);
      awareness.setLocalState(null);
      const created: Room = { doc, awareness, conns: new Set() };
      doc.on("update", (update: Uint8Array, origin: unknown) => {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        writeUpdate(encoder, update);
        const message = encoding.toUint8Array(encoder);
        for (const conn of created.conns) conn.sendBytes(message);
        const store = this.options.store?.(name);
        if (store && origin !== "seed") this.persisted.push(store.append(update));
      });
      awareness.on(
        "update",
        (
          { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
          origin: unknown,
        ) => {
          const changed = [...added, ...updated, ...removed];
          if (origin instanceof ServerConn) {
            for (const id of [...added, ...updated]) origin.controlled.add(id);
            for (const id of removed) origin.controlled.delete(id);
          }
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, 1);
          encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, changed));
          const message = encoding.toUint8Array(encoder);
          for (const conn of created.conns) conn.sendBytes(message);
        },
      );
      this.rooms.set(name, created);
      room = created;
    }
    return room;
  }

  accept(socket: FakeSocket): void {
    if (socket.readyState !== 0) return;
    const parsed = new URL(socket.url);
    const ticket = this.tickets.get(parsed.searchParams.get("ticket") ?? "");
    const roomName = decodeURIComponent(
      parsed.pathname.slice(new URL(this.roomBase).pathname.length),
    );
    if (this.refuseOpen !== undefined || !ticket || ticket.room !== roomName) {
      socket.serverClose(this.refuseOpen ?? 4401, "bad ticket");
      return;
    }
    this.tickets.delete(parsed.searchParams.get("ticket") as string);
    const room = this.room(roomName);
    const conn = new ServerConn(socket, room, this, ticket.writable);
    socket.peer = conn;
    room.conns.add(conn);
    socket.readyState = 1;
    socket.dispatch("open", {});
    if (!this.holdStep1) this.sendStep1(socket);
    const states = [...room.awareness.getStates().keys()];
    if (states.length > 0) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(room.awareness, states));
      conn.sendBytes(encoding.toUint8Array(encoder));
    }
  }

  /** Send the room's sync step 1 (its current state vector) on `socket`. */
  sendStep1(socket: FakeSocket): void {
    const conn = socket.peer;
    if (!conn) return;
    const step1 = encoding.createEncoder();
    encoding.writeVarUint(step1, 0);
    writeSyncStep1(step1, conn.room.doc);
    conn.sendBytes(encoding.toUint8Array(step1));
  }

  /** Drop every open socket (network loss). */
  dropAll(code = 1006): void {
    for (const socket of this.sockets) {
      if (socket.readyState === 1) socket.serverClose(code, "dropped");
    }
  }

  openSockets(): FakeSocket[] {
    return this.sockets.filter((socket) => socket.readyState === 1);
  }

  destroy(): void {
    for (const room of this.rooms.values()) {
      room.awareness.destroy();
      room.doc.destroy();
    }
  }
}
