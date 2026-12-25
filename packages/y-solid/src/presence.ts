// AUTHORED-BY Claude Opus 5.6
/**
 * Presence without a document: who else has the same thing open, for an app that keeps its
 * edits by other means. Nothing here reads or writes the pod.
 *
 * It travels two ways. Between devices it needs a `y-protocol-v1` relay on the storage's server
 * (`live.ts`), and only awareness messages are exchanged there: the relay's sync messages are
 * ignored and none are sent. Between tabs of one browser it uses a `BroadcastChannel`.
 */
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { Doc } from "yjs";
import {
  CLOSE_FORBIDDEN,
  LiveError,
  type LiveService,
  MESSAGE_AUTH,
  MESSAGE_AWARENESS,
  MESSAGE_QUERY_AWARENESS,
  requestTicket,
  type YWebSocket,
  type YWebSocketConstructor,
} from "./live.js";

export { Y_PROTOCOL_V1 } from "./live.js";

/** Presence is a name and a place. Anything larger is not that, and is dropped. */
const MAX_MESSAGE_BYTES = 64 * 1024;
const SOCKET_OPEN = 1;

/** The part of `BroadcastChannel` a room uses. */
export interface PresenceChannel {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

export interface PresenceRoomOptions {
  /** What the people are looking at: the room of the relay, and the name between tabs. */
  container: string;
  /** The relay, when the storage has one. Without it only this browser's tabs meet. */
  relay?: LiveService & { fetch: typeof globalThis.fetch };
  /** Default: `globalThis.WebSocket`. */
  webSocket?: YWebSocketConstructor;
  /** Default: a `BroadcastChannel` where the browser has it. `false` for none. */
  channel?: ((name: string) => PresenceChannel) | false;
  /** Backoff between attempts to reach the relay. Default 1 s doubling to 60 s. */
  reconnect?: { initialMs?: number; maxMs?: number };
}

const bytesOf = (data: unknown) =>
  data instanceof Uint8Array
    ? data
    : data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : undefined;

export class PresenceRoom {
  /** Every state in it but one's own comes from someone else and is untrusted. */
  readonly awareness = new Awareness(new Doc());
  private readonly tabs: PresenceChannel | undefined;
  private readonly initialMs: number;
  private readonly maxMs: number;
  private socket: YWebSocket | undefined;
  private listeners: [string, (event: never) => void][] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private readonly stop = new AbortController();
  /** Who is known through the relay alone, and so is unknown once it goes. */
  private readonly remote = new Set<number>();
  /** What to say again if the browser brings this page back after it was left. */
  private left: Record<string, unknown> | null = null;
  // A closed or reloaded page takes nothing down by itself: others would see its person for as
  // long as it takes to give up on them.
  private readonly leave = () => {
    this.left = this.awareness.getLocalState();
    this.awareness.setLocalState(null);
  };
  private readonly back = () => {
    if (this.left && !this.awareness.getLocalState()) this.awareness.setLocalState(this.left);
    this.left = null;
  };
  private readonly changed = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    // Everyone sends their own state. Passing on another's would send it round in circles.
    if (origin === this || ![...added, ...updated, ...removed].includes(this.awareness.clientID))
      return;
    this.announce();
  };

  constructor(private readonly options: PresenceRoomOptions) {
    this.initialMs = Math.max(1, options.reconnect?.initialMs ?? 1000);
    this.maxMs = Math.max(this.initialMs, options.reconnect?.maxMs ?? 60_000);
    this.awareness.setLocalState(null);
    this.awareness.on("update", this.changed);
    const open =
      options.channel ??
      (typeof BroadcastChannel === "function" && ((name: string) => new BroadcastChannel(name)));
    if (open) {
      this.tabs = open(`y-solid-presence:${options.container}`);
      this.tabs.onmessage = ({ data }) => {
        if (data === "who") this.toTabs();
        else this.receive(bytesOf(data), false);
      };
      this.tabs.postMessage("who");
    }
    globalThis.addEventListener?.("pagehide", this.leave);
    globalThis.addEventListener?.("pageshow", this.back);
    if (options.relay) void this.connect();
  }

  /** Whether people on other devices can be seen now. */
  get connected(): boolean {
    return this.socket?.readyState === SOCKET_OPEN;
  }

  destroy(): void {
    if (this.stop.signal.aborted) return;
    globalThis.removeEventListener?.("pagehide", this.leave);
    globalThis.removeEventListener?.("pageshow", this.back);
    this.awareness.setLocalState(null);
    this.stop.abort();
    clearTimeout(this.timer);
    this.detach()?.close(1000);
    this.tabs?.close();
    this.awareness.off("update", this.changed);
    this.awareness.destroy();
    this.awareness.doc.destroy();
  }

  private own() {
    return encodeAwarenessUpdate(this.awareness, [this.awareness.clientID]);
  }

  private toTabs() {
    if (this.awareness.meta.has(this.awareness.clientID)) this.tabs?.postMessage(this.own());
  }

  private toRelay() {
    if (!this.connected || !this.awareness.meta.has(this.awareness.clientID)) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(encoder, this.own());
    this.socket?.send(encoding.toUint8Array(encoder));
  }

  private announce() {
    this.toTabs();
    this.toRelay();
  }

  private receive(update: Uint8Array | undefined, relayed: boolean) {
    if (!update || update.byteLength > MAX_MESSAGE_BYTES) return;
    const note = ({ added, updated }: { added: number[]; updated: number[] }) => {
      for (const id of [...added, ...updated])
        if (id !== this.awareness.clientID) this.remote[relayed ? "add" : "delete"](id);
    };
    this.awareness.on("update", note);
    try {
      applyAwarenessUpdate(this.awareness, update, this);
    } catch {
      // Not presence. Nobody is shown because of it.
    } finally {
      this.awareness.off("update", note);
    }
  }

  private async connect() {
    const { relay, container, webSocket } = this.options;
    const { signal } = this.stop;
    const Socket = webSocket ?? (globalThis as { WebSocket?: YWebSocketConstructor }).WebSocket;
    if (!relay || !Socket || signal.aborted) return;
    try {
      const { fetch, ...service } = relay;
      const url = await requestTicket({ fetch, service, container, now: Date.now, signal });
      if (signal.aborted) return;
      const socket = new Socket(url);
      socket.binaryType = "arraybuffer";
      this.socket = socket;
      const listen = (type: "open" | "message" | "close", handler: (event: never) => void) => {
        socket.addEventListener(type, handler);
        this.listeners.push([type, handler]);
      };
      listen("open", () => {
        // Said anew: a relay that still remembers this person going would ignore the same words.
        const state = this.awareness.getLocalState();
        if (state) this.awareness.setLocalState(state);
      });
      listen("message", ({ data }: { data: unknown }) => this.message(data));
      listen("close", ({ code }: { code?: number }) => {
        this.lost();
        if (code !== CLOSE_FORBIDDEN) this.later();
      });
    } catch (error) {
      if (!(error instanceof LiveError) || error.retry) this.later();
    }
  }

  private message(data: unknown) {
    const bytes = bytesOf(data);
    if (!bytes) return;
    try {
      const decoder = decoding.createDecoder(bytes);
      const type = decoding.readVarUint(decoder);
      if (type === MESSAGE_AWARENESS) {
        this.attempts = 0;
        this.receive(decoding.readVarUint8Array(decoder), true);
      } else if (type === MESSAGE_QUERY_AWARENESS) this.toRelay();
      else if (type === MESSAGE_AUTH) this.lost()?.close(1000);
    } catch {
      // A message cut short says nothing.
    }
  }

  private detach() {
    const { socket } = this;
    for (const [type, handler] of this.listeners.splice(0))
      socket?.removeEventListener(type as "open", handler);
    this.socket = undefined;
    return socket;
  }

  /** The relay has gone, and with it whoever was only known through it. */
  private lost() {
    const socket = this.detach();
    removeAwarenessStates(this.awareness, [...this.remote], this);
    // The relay repeats what it knows when it is back, which must not count as old news.
    for (const id of this.remote) this.awareness.meta.delete(id);
    this.remote.clear();
    return socket;
  }

  private later() {
    if (this.stop.signal.aborted) return;
    const wait = Math.min(this.maxMs, this.initialMs * 2 ** Math.min(this.attempts++, 20));
    this.timer = setTimeout(() => void this.connect(), wait);
  }
}
