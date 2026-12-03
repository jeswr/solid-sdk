// AUTHORED-BY Claude Fable 5.2
/**
 * `YSolidProvider` — the ADR-006 D1 provider: one object that binds a `Y.Doc` to a pod
 * container in `log` mode (the append-only update log) or `live` mode (a y-websocket
 * connection to the storage's CRDT sync service, with the log as the fallback).
 */

import type { NotificationsClient } from "@jeswr/pod-notifications";
import type { StorageClient } from "@jeswr/storage-client";
import { Awareness } from "y-protocols/awareness";
import type { Doc } from "yjs";
import { toError } from "./apply.js";
import {
  LiveConnection,
  type LiveStatus,
  validateTicketEndpoint,
  type WebSocketLike,
  Y_PROTOCOL_V1,
} from "./live.js";
import { type CompactionOptions, type ProviderTimers, SolidPersistence } from "./provider.js";
import { SolidUpdateStore } from "./store.js";

/** Options for {@link YSolidProvider}. */
export interface YSolidOptions {
  storage: StorageClient;
  notifications?: NotificationsClient;
  /**
   * The document's update-log container URL. On LWS, where names are server-chosen, the app
   * obtains it from its index and the container must already exist.
   */
  container: string;
  doc: Doc;
  /** Presence state; created (and destroyed with the provider) when absent. */
  awareness?: Awareness;
  /**
   * `auto` (default) and `live` use live sync when the storage advertises
   * `features.realtimeCollab` and a `fetch` is supplied, and the log otherwise. `log` never
   * opens a socket.
   */
  mode?: "auto" | "live" | "log";
  /** Automatic log compaction thresholds, or `false` to compact only on request. */
  compaction?: CompactionOptions | false;
  /** How long local updates are batched before one log write. Default 300. */
  debounceMs?: number;
  /** Connect in the constructor. Default `true`. */
  connect?: boolean;
  /**
   * Live mode: the authenticated (pod-auth) fetch for the sync-ticket request. This is the
   * only request the provider issues outside the StorageClient.
   */
  fetch?: typeof globalThis.fetch;
  /** Live mode: the service's `extra.roomTemplate`, e.g. `wss://host/sync/{room}`. */
  roomTemplate?: string;
  /** Live mode: socket constructor. Default `globalThis.WebSocket`. */
  socketFactory?: (url: string) => WebSocketLike;
  /** Live mode: accept an `http:`/`ws:` service on a loopback storage (development). */
  allowInsecureLoopback?: boolean;
  timers?: ProviderTimers;
  now?: () => number;
  random?: () => number;
}

/** Payload of the `status` event. */
export interface YSolidStatus {
  status: LiveStatus;
  /** The mode in effect. A provider that asked for live sync reports `log` once it degraded. */
  mode: "live" | "log";
  /** Why live sync is not in use, when it was requested. */
  reason?: string;
}

/** Events emitted by {@link YSolidProvider}. */
export interface YSolidEvents {
  status: (status: YSolidStatus) => void;
  /** The document holds the stored state (`true`), or the provider disconnected (`false`). */
  synced: (synced: boolean) => void;
  /** A compaction delete was refused because the resource changed (HTTP 412). */
  conflict: (conflict: { url: string }) => void;
  error: (error: Error) => void;
}

type Listener = (...args: never[]) => void;

const defaultTimers: ProviderTimers = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Bind a `Y.Doc` to a pod.
 *
 * @example
 * ```ts
 * const provider = new YSolidProvider({ storage, notifications, container, doc, fetch });
 * await provider.whenSynced;
 * provider.on("status", ({ status, mode }) => render(status, mode));
 * ```
 */
export class YSolidProvider {
  readonly doc: Doc;
  readonly awareness: Awareness;
  /** The update log, on the supplied StorageClient. */
  readonly store: SolidUpdateStore;
  /** Resolves when the document first holds the stored state. */
  readonly whenSynced: Promise<void>;
  destroyed = false;

  private currentMode: "live" | "log";
  private reason: string | undefined;
  private currentStatus: LiveStatus = "disconnected";
  private currentSynced = false;
  private logLoaded = false;
  private liveSynced = false;
  private loadFailed = false;
  private persistence: SolidPersistence | undefined;
  private live: LiveConnection | undefined;
  private connecting: Promise<void> | undefined;
  /** Local updates made while disconnected, written on the next connect. */
  private offline: Uint8Array[] = [];
  private readonly ownsAwareness: boolean;
  private readonly endpoint: URL | null;
  private readonly listeners = new Map<keyof YSolidEvents, Set<Listener>>();
  private resolveSynced: () => void = () => {};
  private readonly updateHandler = (update: Uint8Array, origin: unknown): void => {
    // Updates that arrived over the socket are stored by the service.
    if (this.live && origin === this.live) return;
    // Updates replayed from the log are forwarded to the service but never written again.
    const local = !this.persistence || origin !== this.persistence;
    if (this.live?.sendUpdate(update, local)) return;
    if (local) this.toLog(update);
  };

  constructor(private readonly options: YSolidOptions) {
    this.doc = options.doc;
    this.store = new SolidUpdateStore({
      container: options.container,
      storage: options.storage,
      ...(options.now ? { now: options.now } : {}),
    });
    this.ownsAwareness = !options.awareness;
    this.awareness = options.awareness ?? new Awareness(options.doc);
    this.endpoint = null;
    this.currentMode = "log";
    if ((options.mode ?? "auto") !== "log") {
      const resolved = this.resolveLive();
      if (resolved instanceof URL) {
        this.endpoint = resolved;
        this.currentMode = "live";
      } else this.reason = resolved;
    }
    this.whenSynced = new Promise((resolve) => {
      this.resolveSynced = resolve;
    });
    this.doc.on("update", this.updateHandler);
    if (options.connect !== false) {
      // Failures are reported on "error"; `connect()` can be awaited for the rejection.
      void this.connect().catch(() => {});
    }
  }

  /** The mode in effect: `live` only while the sync service is in use. */
  get mode(): "live" | "log" {
    return this.currentMode;
  }

  /** Why a provider that asked for `auto` or `live` runs in `log` mode. */
  get modeReason(): string | undefined {
    return this.reason;
  }

  /** `true` once the document holds the stored state. */
  get synced(): boolean {
    return this.currentSynced;
  }

  /** `connected` means the socket is open (live) or the log is loaded (log). */
  get status(): LiveStatus {
    return this.currentStatus;
  }

  /** `true` while local edits are not yet written to the log. */
  get hasPendingWrites(): boolean {
    return this.offline.length > 0 || (this.persistence?.hasPendingWrites ?? false);
  }

  /** Gate live mode on the advertised capability; a string is the reason it is unavailable. */
  private resolveLive(): URL | string {
    const { storage, fetch, socketFactory, allowInsecureLoopback } = this.options;
    const feature = storage.features?.realtimeCollab;
    if (feature?.state !== "available") return "the storage does not advertise realtimeCollab";
    if (!feature.detail.protocols.includes(Y_PROTOCOL_V1)) {
      return "the sync service does not conform to y-protocol-v1";
    }
    const endpoint = validateTicketEndpoint(
      feature.detail.endpoint,
      storage.root,
      allowInsecureLoopback,
    );
    if (!endpoint) return "the sync service endpoint is not on the storage origin";
    if (typeof fetch !== "function") return "no fetch was supplied for the sync ticket";
    if (!socketFactory && typeof globalThis.WebSocket !== "function") {
      return "no WebSocket implementation is available";
    }
    return endpoint;
  }

  /**
   * Load the update log and, in live mode, open the socket. Resolves when the log is loaded.
   * In live mode a failed log load is reported on `"error"` and the socket still syncs the
   * document; in log mode it rejects.
   */
  connect(): Promise<void> {
    if (this.destroyed) return Promise.reject(new Error("[y-solid] the provider is destroyed"));
    this.connecting ??= this.open().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  private async open(): Promise<void> {
    if (this.persistence) return;
    const { options } = this;
    this.setStatus("connecting");
    const persistence = new SolidPersistence({
      doc: this.doc,
      store: this.store,
      autoPersist: false,
      ...(options.notifications ? { notifications: options.notifications } : {}),
      ...(options.compaction === undefined ? {} : { compaction: options.compaction }),
      ...(options.debounceMs === undefined ? {} : { debounceMs: options.debounceMs }),
      ...(options.now ? { now: options.now } : {}),
      ...(options.timers ? { timers: options.timers } : {}),
    });
    this.persistence = persistence;
    persistence.on("error", (error) => this.emit("error", error));
    persistence.on("conflict", (conflict) => this.emit("conflict", conflict));
    for (const update of this.offline.splice(0)) persistence.persistUpdate(update);
    if (this.endpoint && this.currentMode === "live") this.startLive(this.endpoint);
    try {
      await persistence.whenSynced;
    } catch (cause) {
      if (this.persistence !== persistence) return;
      if (this.currentMode === "live") {
        this.loadFailed = true;
        this.emit("error", toError(cause));
        return;
      }
      this.close(persistence);
      throw cause;
    }
    if (this.persistence !== persistence) return;
    this.logLoaded = true;
    this.refreshSynced();
    if (this.currentMode === "log") this.setStatus("connected");
  }

  private startLive(endpoint: URL): void {
    const { options } = this;
    const live = new LiveConnection({
      doc: this.doc,
      awareness: this.awareness,
      container: this.store.container,
      endpoint,
      fetch: options.fetch as typeof globalThis.fetch,
      ...(options.roomTemplate ? { roomTemplate: options.roomTemplate } : {}),
      socketFactory:
        options.socketFactory ??
        ((url) => new globalThis.WebSocket(url) as unknown as WebSocketLike),
      timers: options.timers ?? defaultTimers,
      random: options.random ?? Math.random,
      now: options.now ?? Date.now,
      onStatus: (status) => {
        if (this.live !== live) return;
        // The service compacts while it is the persistence authority.
        this.pacePersistence(status !== "connected");
        this.setStatus(status);
      },
      onSynced: (synced) => {
        if (this.live !== live) return;
        this.liveSynced = synced;
        this.refreshSynced();
      },
      onError: (error) => this.emit("error", error),
      onDrop: (updates) => {
        for (const update of updates) this.toLog(update);
      },
      onUnavailable: (reason) => {
        if (this.live !== live) return;
        // Degrade for good: the log keeps working, and no socket is tried again.
        this.live = undefined;
        live.destroy();
        this.currentMode = "log";
        this.reason = reason;
        this.liveSynced = false;
        this.pacePersistence(true);
        // A log load that failed while the socket was expected to sync can be retried.
        if (this.loadFailed && this.persistence) this.close(this.persistence, true);
        else this.setStatus(this.logLoaded ? "connected" : "connecting", true);
      },
    });
    this.live = live;
    this.pacePersistence(false);
    live.start();
  }

  private pacePersistence(logIsAuthority: boolean): void {
    if (this.persistence) {
      this.persistence.autoCompact = logIsAuthority && this.options.compaction !== false;
    }
  }

  private toLog(update: Uint8Array): void {
    if (this.persistence) this.persistence.persistUpdate(update);
    else this.offline.push(update);
  }

  /** Flush the log, close the socket and stop following the container. */
  async disconnect(): Promise<void> {
    await this.connecting?.catch(() => {});
    const persistence = this.persistence;
    if (!persistence) return;
    // Stopping the socket hands its unconfirmed updates to the log first.
    this.live?.destroy();
    this.live = undefined;
    await persistence.flush();
    if (this.persistence === persistence) this.close(persistence);
  }

  private close(persistence: SolidPersistence, announce = false): void {
    // What could not be written stays queued for the next connect.
    this.offline.push(...persistence.takePending());
    persistence.destroy();
    this.persistence = undefined;
    this.logLoaded = false;
    this.liveSynced = false;
    this.loadFailed = false;
    this.refreshSynced();
    this.setStatus("disconnected", announce);
  }

  /** Write a snapshot and delete the log resources it replaces. */
  async compact(): Promise<void> {
    await this.requirePersistence().compact();
  }

  /** Await the log writes queued so far. Never rejects; failures arrive on `"error"`. */
  async flush(): Promise<void> {
    await this.persistence?.flush();
  }

  /** Read what other clients appended to the log since the last read. */
  async sync(): Promise<number> {
    return this.requirePersistence().sync();
  }

  /** Append the whole document state to the log (for a document built before connecting). */
  async persistFullState(): Promise<{ url: string }> {
    return this.requirePersistence().persistFullState();
  }

  /** Skip the reconnect delay of a lost socket (for example on the `online` event). */
  reconnect(): void {
    this.live?.retryNow();
  }

  private requirePersistence(): SolidPersistence {
    if (!this.persistence) throw new Error("[y-solid] the provider is not connected");
    return this.persistence;
  }

  /**
   * Stop for good. The open write batch is handed to the writer, the socket is closed and
   * an awareness instance the provider created is destroyed. The `Y.Doc` is not destroyed.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.live?.destroy();
    this.live = undefined;
    this.destroyed = true;
    this.doc.off("update", this.updateHandler);
    this.persistence?.destroy();
    this.persistence = undefined;
    if (this.ownsAwareness) this.awareness.destroy();
    this.currentStatus = "disconnected";
    this.currentSynced = false;
    this.listeners.clear();
  }

  private refreshSynced(): void {
    const synced = this.logLoaded || this.liveSynced;
    if (synced === this.currentSynced) return;
    this.currentSynced = synced;
    if (synced) this.resolveSynced();
    this.emit("synced", synced);
  }

  /** @param announce emit even when the status is unchanged (the mode changed). */
  private setStatus(status: LiveStatus, announce = false): void {
    if (status === this.currentStatus && !announce) return;
    this.currentStatus = status;
    this.emit("status", {
      status,
      mode: this.currentMode,
      ...(this.reason ? { reason: this.reason } : {}),
    });
  }

  /** Subscribe to a provider event. Returns an unsubscribe function. */
  on<K extends keyof YSolidEvents>(event: K, listener: YSolidEvents[K]): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener);
    return () => this.off(event, listener);
  }

  /** Unsubscribe a previously registered listener. */
  off<K extends keyof YSolidEvents>(event: K, listener: YSolidEvents[K]): void {
    this.listeners.get(event)?.delete(listener as Listener);
  }

  private emit<K extends keyof YSolidEvents>(event: K, ...args: Parameters<YSolidEvents[K]>): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      (listener as unknown as (...a: Parameters<YSolidEvents[K]>) => void)(...args);
    }
  }
}
