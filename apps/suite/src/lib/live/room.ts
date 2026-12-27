// AUTHORED-BY GPT-6.3 Astra
import { LiveError } from "@jeswr/y-solid";
import { YSolidProvider } from "@jeswr/y-solid/provider";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { accountScope, accountSocket } from "./account";
import type { LiveMode, Services } from "./services";

export interface LiveRoomOptions {
  /** The application's Yjs document. It stays alive when the room closes. */
  doc: Doc;
  /** The authorised update log, also the exact room requested in the sync ticket. */
  container: string;
  services: Services;
  changed?(): void;
  /** Install any app-specific log checks before connection and initial loading. */
  prepare?(provider: YSolidProvider, signal: AbortSignal): void;
  /** Throw before a remote change reaches the app. The replica includes the proposed change. */
  validate?(replica: Doc, update: Uint8Array): void;
}

/** The server checks permissions. Before we send any content we must also be
 * able to check that the returned socket is for this particular log. A host
 * alone cannot distinguish rooms. URL parsing may even remove a path segment. */
function identifiesRoom(services: Services, container: string) {
  if (services.mode === "log") return false;
  const feature = services.storage.features.realtimeCollab;
  const described = feature.state === "available" ? feature.detail : undefined;
  const endpoint = services.live?.endpoint ?? described?.endpoint;
  const template =
    services.live?.roomTemplate ??
    (endpoint === described?.endpoint ? described?.roomTemplate : undefined);
  if (!template?.includes("{room}")) return false;
  try {
    const path = (room: string) =>
      new URL(template.replaceAll("{room}", encodeURIComponent(room))).pathname;
    // The SDK also checks the service origin, protocol, host and exact expanded socket path.
    return path(container) !== path(`${container}x`);
  } catch {
    return false;
  }
}

/**
 * One writer per open editor. Only the access-controlled log and its ticketed relay
 * feed the replica. Presence and browser messages are never sources of content.
 */
export class LiveRoom {
  readonly doc: Doc;
  readonly provider: YSolidProvider;
  readonly whenSynced: Promise<void>;
  private readonly replica: Doc;
  private readonly open: () => boolean;
  private subscribed = false;
  private reconnecting = false;
  private released = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<(error: Error) => void>();
  private readonly subscription = new AbortController();
  protected readonly stop = new AbortController();
  private readonly local = (update: Uint8Array, origin: unknown) => {
    if (origin !== this && this.open()) applyUpdate(this.replica, update, this);
  };
  constructor({ doc, services, container, prepare, validate, changed }: LiveRoomOptions) {
    this.doc = doc;
    this.open = accountScope(services.active, () => this.destroy());
    this.replica = new Doc();
    const socket = services.active && accountSocket(this.open, services.live?.WebSocket);
    applyUpdate(this.replica, encodeStateAsUpdate(doc));
    const notifications = services.notifications;
    const provider = new YSolidProvider({
      ...services,
      ...(!identifiesRoom(services, container) && { mode: "log" as const }),
      doc: this.replica,
      container,
      live: { timeoutMs: 30_000, ...services.live, ...(socket && { WebSocket: socket }) },
      connect: false,
      compaction: false,
      ...(notifications && {
        notifications: {
          subscribe: async (topics, options) => {
            const { signal } = this.subscription;
            signal.throwIfAborted();
            const sub = await notifications.subscribe(topics, {
              ...options,
              pollIntervalMs: 0,
              signal,
            });
            if (signal.aborted) {
              await sub.close();
              signal.throwIfAborted();
            }
            const state = (value: string) => {
              if (this.destroyed || signal.aborted) return;
              this.subscribed = value === "live";
              if (this.subscribed) void provider.sync().catch((error) => this.fail(error));
              changed?.();
            };
            const off = sub.on("state", state);
            state(sub.state);
            signal.addEventListener("abort", off, { once: true });
            return sub;
          },
        },
      }),
    });
    this.provider = provider;
    try {
      prepare?.(provider, this.stop.signal);
    } catch (error) {
      this.destroy();
      throw error;
    }
    this.replica.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this || this.destroyed || !this.open()) return;
      try {
        validate?.(this.replica, update);
        applyUpdate(doc, update, this);
      } catch (error) {
        this.fail(error);
        this.destroy();
      }
    });
    doc.on("update", this.local);
    provider.on("status", () => {
      if (this.released || this.destroyed) return;
      if (
        provider.status === "connected" ||
        provider.mode === "log" ||
        provider.status === "denied"
      ) {
        clearTimeout(this.timer);
        this.timer = undefined;
        this.reconnecting = false;
      } else if (!this.timer) {
        this.timer = setTimeout(() => {
          this.reconnecting = true;
          changed?.();
        }, 10000);
      }
      changed?.();
    });
    provider.on("error", (error) => {
      if (!(error instanceof LiveError) && !(this.released && error.name === "AbortError"))
        this.fail(error);
    });
    this.whenSynced = provider
      .connect()
      .then(() => {
        this.stop.signal.throwIfAborted();
        if (!this.open()) throw new DOMException("Account closed", "AbortError");
      })
      .catch((error) => {
        this.destroy();
        throw error;
      });
  }
  get mode(): LiveMode {
    if (this.destroyed || this.released) return "poll";
    if (this.provider.status === "connected") return "live";
    if (this.reconnecting) return "reconnecting";
    return this.subscribed ? "updates" : "poll";
  }
  get shouldPoll() {
    // A connected relay cannot see a log-only writer on a different device.
    return this.destroyed || this.released || !this.subscribed;
  }
  get synced() {
    return !this.destroyed && this.provider.synced;
  }
  get destroyed() {
    return this.provider.destroyed;
  }
  on(_event: "error", listener: (error: Error) => void) {
    this.listeners.add(listener);
  }
  private fail(error: unknown) {
    if (!this.destroyed)
      for (const listener of this.listeners)
        listener(error instanceof Error ? error : new Error("Sync failed"));
  }
  sync() {
    if (!this.open()) return Promise.reject(new DOMException("Account closed", "AbortError"));
    return this.provider.sync();
  }
  flush() {
    if (!this.open()) return Promise.reject(new DOMException("Account closed", "AbortError"));
    return this.provider.flush();
  }
  leave() {
    if (this.destroyed || this.released || !this.open()) return;
    this.released = true;
    this.subscription.abort();
    this.provider.awareness.setLocalState(null);
    clearTimeout(this.timer);
    void this.provider.disconnect().catch(() => {});
  }
  destroy() {
    if (this.destroyed) return;
    this.provider.awareness.setLocalState(null);
    this.subscription.abort();
    this.stop.abort();
    clearTimeout(this.timer);
    this.doc.off("update", this.local);
    this.listeners.clear();
    void this.provider.destroy({ flush: false });
    this.replica.destroy();
  }
}
