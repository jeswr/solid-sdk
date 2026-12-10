// AUTHORED-BY Claude Opus 5.5
/**
 * `YSolidProvider`: the ADR-006 D1 v2 provider. It binds a `Y.Doc` to an update-log container
 * through `@jeswr/storage-client` and picks one of two modes.
 *
 * **log** (no relay, or `mode: 'log'`): load every snapshot and update in the container
 * (re-listing members that vanish mid-load), append local edits as headered `.yupdate`
 * resources after a 300 ms debounce, ingest new members when a notifications client reports a
 * change, and compact into a `.ysnap` once the log grows, deleting only what was folded and
 * only with `If-Match`.
 *
 * **live** (`features.realtimeCollab` available, or `mode: 'live'` with a service): load the log
 * first (offline-first), then obtain a ticket and speak the y-websocket protocol with awareness.
 * The relay is the persistence authority, so a connected client writes nothing to the pod.
 * When the socket drops, edits not known to have reached the relay are appended to the log and
 * later edits use log mode until a reconnect, whose sync step 1/2 reconciles both sides.
 */

import type { StorageClient } from "@jeswr/storage-client";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { ObservableV2 } from "lib0/observable";
import { readAuthMessage } from "y-protocols/auth";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { writeSyncStep1, writeSyncStep2 } from "y-protocols/sync";
import {
  applyUpdate,
  Doc,
  decodeStateVector,
  decodeUpdate,
  encodeStateAsUpdate,
  encodeStateVector,
  mergeUpdates,
} from "yjs";
import { applyUntrusted, isDecodableUpdate, toError } from "./apply.js";
import { type Deletions, diffSince } from "./delete-set.js";
import { compareOrder } from "./header.js";
import {
  CLOSE_FORBIDDEN,
  CLOSE_PROTOCOL_ERROR,
  LiveError,
  type LiveService,
  liveServiceFrom,
  MESSAGE_AUTH,
  MESSAGE_AWARENESS,
  MESSAGE_QUERY_AWARENESS,
  MESSAGE_SYNC,
  requestTicket,
  roomTemplateProblem,
  type ServiceDescriptionLike,
  Y_PROTOCOL_V1,
  type YWebSocket,
  type YWebSocketConstructor,
} from "./live.js";
import { type LogItem, SolidLogStore } from "./log-store.js";

/** Injectable one-shot scheduler (defaults to the global timers). */
export interface YSolidTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The part of a `@jeswr/pod-notifications` subscription the provider uses. */
export interface YSolidSubscription {
  on(event: "change", handler: (change: { type: string; object: string }) => void): () => void;
  on(event: "resync", handler: (since: Date) => void): () => void;
  close(): Promise<void>;
}

/** The part of a `@jeswr/pod-notifications` client the provider uses. */
export interface YSolidNotifications {
  subscribe(
    topics: readonly string[],
    options?: { depth?: "resource" | "members" | "recursive" },
  ): Promise<YSolidSubscription>;
}

/** Connection status reported on the `status` event. */
export type YSolidStatus =
  | "connecting"
  | "connected"
  | "disconnected"
  /** Log mode: no relay in use. */
  | "log"
  /** The storage refused a log write (401/403): edits stay local until `flush()` succeeds. */
  | "read-only"
  /** The relay refused this agent; the provider stays in log mode. */
  | "denied";

/** Options for {@link YSolidProvider} (ADR-006 D1 plus marked extensions). */
export interface YSolidOptions {
  storage: StorageClient;
  notifications?: YSolidNotifications;
  /** The document's update-log container URL. */
  container: string;
  doc: Doc;
  /** Presence; created (and destroyed with the provider) if absent. */
  awareness?: Awareness;
  /** Default `'auto'`: live only when `storage.features.realtimeCollab` is available. */
  mode?: "auto" | "live" | "log";
  /** Log compaction policy; `false` disables automatic compaction. */
  compaction?: { afterUpdates?: number; minIntervalMs?: number } | false;
  /** Extension: the pod-auth fetch used for the sync ticket. Live mode needs it. */
  fetch?: typeof globalThis.fetch;
  /**
   * Extension: relay details. `endpoint` defaults to the `realtimeCollab` feature's endpoint;
   * `roomTemplate` defaults to the feature's validated template for that endpoint, or, for
   * another endpoint, to the template of that service in `description`.
   */
  live?: Partial<LiveService> & {
    WebSocket?: YWebSocketConstructor;
    /** Reconnect backoff. Default 250 ms doubling to 30 s. */
    reconnect?: { initialMs?: number; maxMs?: number };
    /** Cap on one socket message. Default 64 MiB. */
    maxMessageBytes?: number;
    /**
     * Treat the socket as dead when nothing arrives for this long (ms) and reconnect, so a
     * half-open connection cannot hide unconfirmed edits. Peers' awareness renewals (every 15 s)
     * normally keep it alive. Default 0 (off).
     */
    timeoutMs?: number;
  };
  /**
   * Extension: the storage description (`createPodClient(...).description`), for the
   * `roomTemplate` of a relay endpoint other than the one `features.realtimeCollab` chose.
   */
  description?: ServiceDescriptionLike;
  /** Extension: cap on the bytes one load, sync or compaction pass buffers. Default 256 MiB. */
  maxLoadBytes?: number;
  /** Extension: write debounce in ms. Default 300. */
  debounceMs?: number;
  /** Extension: cap on one log resource. Default 64 MiB. */
  maxUpdateBytes?: number;
  /** Extension: start immediately. Default true; otherwise call {@link YSolidProvider.connect}. */
  connect?: boolean;
  /** Extension: injectable timers, clock and randomness (tests). */
  timers?: YSolidTimers;
  clock?: () => number;
  random?: () => Uint8Array;
}

/** Events of {@link YSolidProvider}. */
export interface YSolidEvents {
  status: (event: { status: YSolidStatus; reason?: string }) => void;
  synced: (synced: boolean) => void;
  /** Reserved by ADR-006; Yjs logs are append-only, so no conflict is ever emitted today. */
  conflict: (detail: unknown) => void;
  error: (error: Error) => void;
}

const DEFAULT_AFTER_UPDATES = 200;
const DEFAULT_MIN_INTERVAL_MS = 60_000;
const MAX_LOAD_ROUNDS = 5;
const DEFAULT_MAX_LOAD_BYTES = 256 * 1024 * 1024;
const SOCKET_OPEN = 1;

const defaultTimers: YSolidTimers = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function sortForApply(items: readonly LogItem[]): LogItem[] {
  // Snapshot-first, then header order. Order is only for determinism: Yjs is commutative.
  return [...items].sort(
    (a, b) => Number(b.kind === "snapshot") - Number(a.kind === "snapshot") || compareOrder(a, b),
  );
}

/** A pass would buffer more than `maxLoadBytes`. */
export class LoadBudgetError extends Error {
  override name = "LoadBudgetError";
}

/** Per-client maximum of two encoded state vectors. */
function maxVector(a: Uint8Array, b: Uint8Array | undefined): Uint8Array {
  if (!b) return a;
  const merged = decodeStateVector(a);
  for (const [client, clock] of decodeStateVector(b)) {
    if ((merged.get(client) ?? 0) < clock) merged.set(client, clock);
  }
  return encodeStateVector(merged);
}

function sameVector(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && a.every((byte, index) => byte === b[index]);
}

/** A Yjs provider over a Solid or LWS update-log container, with an optional live relay. */
export class YSolidProvider extends ObservableV2<YSolidEvents> {
  readonly doc: Doc;
  readonly awareness: Awareness;
  readonly store: SolidLogStore;
  readonly container: string;
  /** Effective mode. A relay that refuses this agent switches it to `'log'`. */
  mode: "live" | "log";
  /** True once the log has loaded (and again after each live sync). */
  synced = false;
  /** Current connection status. */
  status: YSolidStatus;
  /** Why live mode was requested but not used, when it was. */
  readonly fallbackReason: string | undefined;
  /** Resolves after the first complete log load; rejects if it fails. */
  readonly whenSynced: Promise<void>;
  destroyed = false;

  private readonly storage: StorageClient;
  private readonly notificationsClient: YSolidNotifications | undefined;
  private readonly ownsAwareness: boolean;
  private readonly timers: YSolidTimers;
  private readonly clock: () => number;
  private readonly debounceMs: number;
  private readonly compaction: { afterUpdates: number; minIntervalMs: number } | false;
  private readonly liveService: LiveService | undefined;
  private readonly liveFetch: typeof globalThis.fetch | undefined;
  private readonly socketCtor: YWebSocketConstructor | undefined;
  private readonly reconnectInitialMs: number;
  private readonly reconnectMaxMs: number;
  private readonly maxMessageBytes: number;

  /** Log members already applied (or skipped as invalid). */
  private readonly known = new Set<string>();
  /** Recognised log members currently in the container (the compaction threshold counts these). */
  private readonly logMembers = new Set<string>();
  private readonly maxLoadBytes: number;
  private readOnly = false;
  /** Last connection status, independent of a refused write. */
  private baseStatus: YSolidStatus = "log";
  /** Auto compaction is suspended after a pass exceeded `maxLoadBytes`. */
  private compactionOverBudget = false;
  /** State vector of what this live session already appended to the log. */
  private logVector: Uint8Array | undefined;
  /** A local deletion went to the relay since unconfirmed state was last queued. */
  private liveDeletes = false;
  /** Deletions this session has already queued for the log. */
  private writtenDeletions: Deletions = new Map();
  /** Aborts storage writes after `destroy({ flush: false })` or the caller's signal. */
  private readonly ioAbort = new AbortController();
  private destroyRun: Promise<void> | undefined;
  private heartbeatTimer: unknown;
  private lastMessageAt = 0;
  private pinged = false;
  private readonly heartbeatMs: number;
  private lastCompaction: number;
  private pending: Uint8Array[] = [];
  private flushTimer: unknown;
  private writeTail: Promise<void> = Promise.resolve();
  private writeFailures = 0;
  private syncRun: Promise<number> | undefined;
  private syncAgain = false;
  private syncTimer: unknown;
  private compactRun: Promise<string | undefined> | undefined;
  private loaded = false;
  private loadRun: Promise<void> | undefined;
  private resolveSynced!: () => void;
  private rejectSynced!: (error: Error) => void;
  private settledSynced = false;

  private subscription: YSolidSubscription | undefined;
  private subscribing = false;
  private unsubscribers: (() => void)[] = [];

  private socket: YWebSocket | undefined;
  private socketListeners: [string, (event: never) => void][] = [];
  /**
   * The newest state the relay is known to hold: our state vector at socket open, replaced by
   * the relay's own state vector from its sync step 1. Never advanced by the relay's step 2,
   * which acknowledges nothing we sent.
   */
  private liveBaseline: Uint8Array | undefined;
  private reconnectTimer: unknown;
  private reconnectAttempts = 0;
  private liveAbort: AbortController | undefined;
  private wantLive = false;

  private readonly onDocUpdate: (update: Uint8Array, origin: unknown) => void;
  private readonly onAwarenessUpdate: (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => void;

  constructor(options: YSolidOptions) {
    super();
    this.doc = options.doc;
    this.storage = options.storage;
    this.container = options.container;
    this.timers = options.timers ?? defaultTimers;
    this.clock = options.clock ?? Date.now;
    this.store = new SolidLogStore({
      storage: options.storage,
      container: options.container,
      clock: this.clock,
      ...(options.maxUpdateBytes === undefined ? {} : { maxUpdateBytes: options.maxUpdateBytes }),
      ...(options.random ? { random: options.random } : {}),
    });
    this.notificationsClient = options.notifications;
    this.ownsAwareness = options.awareness === undefined;
    this.awareness = options.awareness ?? new Awareness(this.doc);
    this.debounceMs = Math.max(0, options.debounceMs ?? 300);
    this.maxLoadBytes = Math.max(1, options.maxLoadBytes ?? DEFAULT_MAX_LOAD_BYTES);
    this.compaction =
      options.compaction === false
        ? false
        : {
            afterUpdates: Math.max(2, options.compaction?.afterUpdates ?? DEFAULT_AFTER_UPDATES),
            minIntervalMs: Math.max(
              0,
              options.compaction?.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS,
            ),
          };
    this.lastCompaction = Number.NEGATIVE_INFINITY;
    this.liveFetch = options.fetch;
    this.socketCtor =
      options.live?.WebSocket ?? (globalThis as { WebSocket?: YWebSocketConstructor }).WebSocket;
    this.reconnectInitialMs = Math.max(1, options.live?.reconnect?.initialMs ?? 250);
    this.reconnectMaxMs = Math.max(
      this.reconnectInitialMs,
      options.live?.reconnect?.maxMs ?? 30_000,
    );
    this.maxMessageBytes = Math.max(1, options.live?.maxMessageBytes ?? 64 * 1024 * 1024);
    this.heartbeatMs = Math.max(0, options.live?.timeoutMs ?? 0);

    const selection = this.selectMode(options);
    this.liveService = selection.service;
    this.mode = selection.service ? "live" : "log";
    this.status = this.mode === "live" ? "disconnected" : "log";
    this.baseStatus = this.status;
    this.fallbackReason = selection.reason;

    this.whenSynced = new Promise<void>((resolve, reject) => {
      this.resolveSynced = resolve;
      this.rejectSynced = reject;
    });
    // Callers that only listen to events must not see an unhandled rejection.
    this.whenSynced.catch(() => {});

    this.onDocUpdate = (update, origin) => {
      if (this.destroyed || origin === this) return;
      if (this.socketOpen()) {
        if (!this.liveDeletes && decodeUpdate(update).ds.clients.size > 0) this.liveDeletes = true;
        this.send(MESSAGE_SYNC, (encoder) => {
          encoding.writeVarUint(encoder, 2);
          encoding.writeVarUint8Array(encoder, update);
        });
        return;
      }
      this.pending.push(update);
      if (!this.readOnly) this.scheduleFlush(this.debounceMs);
    };
    this.doc.on("update", this.onDocUpdate);

    this.onAwarenessUpdate = ({ added, updated, removed }, origin) => {
      if (origin === this || !this.socketOpen()) return;
      const changed = [...added, ...updated, ...removed];
      this.send(MESSAGE_AWARENESS, (encoder) => {
        encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(this.awareness, changed));
      });
    };
    this.awareness.on("update", this.onAwarenessUpdate);

    if (options.connect !== false) {
      this.connect().catch(() => {
        // Reported through `error`, `status` and `whenSynced`.
      });
    }
  }

  private selectMode(options: YSolidOptions): { service?: LiveService; reason?: string } {
    const requested = options.mode ?? "auto";
    if (requested === "log") return {};
    const feature = options.storage.features.realtimeCollab;
    const advertised =
      feature.state === "available" && feature.detail.protocols.includes(Y_PROTOCOL_V1);
    if (requested === "auto" && !advertised) return {};
    const endpoint = options.live?.endpoint ?? (advertised ? feature.detail.endpoint : undefined);
    // The template of the service the feature chose: storage-capabilities validates and carries
    // it (sst-am9b). For that service the feature is authoritative: a template it dropped is never
    // taken back from the description. The description serves only another endpoint.
    const featured = advertised && endpoint === feature.detail.endpoint;
    const roomTemplate =
      options.live?.roomTemplate ??
      (featured
        ? feature.detail.roomTemplate
        : endpoint && options.description
          ? liveServiceFrom(options.description, endpoint)?.roomTemplate
          : undefined);
    const missing = !endpoint
      ? "no sync service endpoint"
      : !options.fetch
        ? "no fetch for the sync ticket"
        : !this.socketCtor
          ? "no WebSocket implementation"
          : roomTemplate === undefined
            ? undefined
            : roomTemplateProblem(roomTemplate, endpoint);
    if (missing) return { reason: missing };
    return {
      service: {
        endpoint: endpoint as string,
        ...(roomTemplate ? { roomTemplate } : {}),
      },
    };
  }

  /**
   * The connection status is tracked separately from a refused write: while writes are refused
   * the visible status stays `read-only`, and it returns to the tracked status on recovery.
   */
  private setStatus(status: YSolidStatus, reason?: string): void {
    if (status !== "read-only") this.baseStatus = status;
    const visible: YSolidStatus = this.readOnly ? "read-only" : status;
    if (this.status === visible && reason === undefined) return;
    this.status = visible;
    this.emit("status", [reason === undefined ? { status: visible } : { status: visible, reason }]);
  }

  /** True while the storage refuses log writes (401/403); edits are kept in memory. */
  get writesRefused(): boolean {
    return this.readOnly;
  }

  private report(cause: unknown): void {
    if (this.destroyed) return;
    this.emit("error", [toError(cause)]);
  }

  // ---------------------------------------------------------------- lifecycle

  /** Load the log (once), start change ingestion and, in live mode, open the relay socket. */
  async connect(): Promise<void> {
    if (this.destroyed) throw new Error("[y-solid] provider is destroyed");
    // An explicit connect retries a relay that refused or failed earlier.
    if (this.liveService) this.mode = "live";
    this.wantLive = this.mode === "live";
    try {
      await this.load();
    } catch (error) {
      this.report(error);
      throw error;
    }
    if (this.destroyed) return;
    // A refused write is retried on an explicit connect (e.g. after the session was refreshed).
    if (this.readOnly && this.pending.length > 0) this.flush().catch(() => {});
    // Watch the log in both modes: log-mode writers keep appending while this client is live,
    // and what they append is forwarded to the relay as it is ingested.
    void this.subscribe();
    if (this.wantLive) this.openLive();
  }

  /** Close the relay socket and notifications, and write pending edits to the log. */
  async disconnect(): Promise<void> {
    this.wantLive = false;
    this.stopLive("disconnect");
    await this.closeSubscription();
    if (this.baseStatus !== "denied") {
      this.setStatus(this.mode === "live" ? "disconnected" : "log");
    }
    await this.flush();
  }

  /**
   * Release every timer, socket, subscription and listener, then make one final best-effort
   * append of queued edits and of live edits the relay has not confirmed. Does not destroy the
   * `Y.Doc`.
   *
   * The returned promise settles (never rejects) when that final write, and any compaction
   * already running, has finished, failed or been aborted, so `destroy()` stays usable as a fire-and-forget cleanup (y-protocols, React).
   * Await `flush()` first to learn whether edits were written. Pass `{ flush: false }` to discard
   * queued edits and abort any write still in flight: a "delete this document" flow must
   * `await provider.destroy({ flush: false })` before deleting the container, or a late write
   * can recreate it. `signal` aborts the final write. Calling `destroy({ flush: false })` again
   * aborts a final write started by an earlier `destroy()`.
   */
  override destroy(options: { flush?: boolean; signal?: AbortSignal } = {}): Promise<void> {
    if (options.flush === false) {
      this.pending = [];
      this.ioAbort.abort();
    }
    if (this.destroyed) return this.destroyRun ?? Promise.resolve();
    this.wantLive = false;
    this.stopLive("destroy");
    this.destroyed = true;
    this.timers.clearTimeout(this.flushTimer);
    this.timers.clearTimeout(this.syncTimer);
    this.flushTimer = undefined;
    this.syncTimer = undefined;
    void this.closeSubscription();
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("update", this.onAwarenessUpdate);
    if (this.ownsAwareness) this.awareness.destroy();
    // Unless discarding, never drop queued edits (including the unconfirmed live diff `stopLive`
    // just queued): one final best-effort append, abortable through the caller's signal.
    if (options.flush === false) this.pending = [];
    const signal = options.signal;
    if (signal) {
      if (signal.aborted) this.ioAbort.abort();
      else signal.addEventListener("abort", () => this.ioAbort.abort(), { once: true });
    }
    const finalWrite =
      this.pending.length > 0 && !this.ioAbort.signal.aborted
        ? this.flush().catch(() => {})
        : this.writeTail;
    // A compaction already running finishes (or, after `{ flush: false }`, is aborted) before
    // the returned promise settles.
    const compaction = this.compactRun?.then(
      () => {},
      () => {},
    );
    this.destroyRun = Promise.all([finalWrite, compaction]).then(() => {});
    if (!this.settledSynced) {
      this.settledSynced = true;
      this.rejectSynced(new Error("[y-solid] provider destroyed before sync"));
    }
    super.destroy();
    return this.destroyRun;
  }

  // ---------------------------------------------------------------- log mode

  private load(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    this.loadRun ??= this.ingest()
      .then(() => {
        this.loaded = true;
        if (this.destroyed) return;
        this.synced = true;
        if (!this.settledSynced) {
          this.settledSynced = true;
          this.resolveSynced();
        }
        this.emit("synced", [true]);
        this.maybeCompact();
      })
      .catch((cause: unknown) => {
        this.loadRun = undefined;
        const error = toError(cause);
        if (!this.settledSynced) {
          this.settledSynced = true;
          this.rejectSynced(error);
        }
        throw error;
      });
    return this.loadRun;
  }

  /**
   * Read every member not yet applied and fold it in. A member that vanishes between listing
   * and reading was folded by a compactor into a snapshot this pass may not have seen, so the
   * log is re-listed until a pass sees no vanished member (bounded).
   */
  private async ingest(): Promise<number> {
    let applied = 0;
    for (let round = 0; round < MAX_LOAD_ROUNDS; round++) {
      if (this.destroyed) return applied;
      const urls = await this.store.list();
      const listed = new Set(urls);
      for (const member of this.logMembers) if (!listed.has(member)) this.logMembers.delete(member);
      const items: LogItem[] = [];
      let vanished = false;
      let budget = this.maxLoadBytes;
      for (const url of urls) {
        if (this.known.has(url)) continue;
        const outcome = await this.store.read(url);
        if (outcome.status === "gone") vanished = true;
        else if (outcome.status === "invalid") {
          this.known.add(url);
          this.report(outcome.error);
        } else {
          budget = this.spend(budget, outcome.item);
          items.push(outcome.item);
        }
      }
      if (this.destroyed) return applied;
      const ordered = sortForApply(items);
      const before = encodeStateVector(this.doc);
      const result = applyUntrusted(
        this.doc,
        ordered.map((item) => item.update),
        this,
      );
      this.forwardToRelay(before);
      for (const error of result.errors) this.report(error);
      if (!result.complete) throw new Error("[y-solid] log updates failed to integrate");
      for (const item of ordered) {
        this.known.add(item.url);
        if (item.recognised) this.logMembers.add(item.url);
      }
      applied += result.applied;
      if (!vanished) return applied;
    }
    throw new Error(
      `[y-solid] log ${this.container} kept changing during load (${MAX_LOAD_ROUNDS} rounds)`,
    );
  }

  private spend(budget: number, item: LogItem): number {
    const left = budget - item.bytes;
    if (left < 0) {
      throw new LoadBudgetError(
        `[y-solid] log ${this.container} exceeds the ${this.maxLoadBytes}-byte load budget`,
      );
    }
    return left;
  }

  /**
   * Apply log members appended since the last load or sync; coalesces concurrent calls.
   * Resolves with the number of updates applied.
   */
  sync(): Promise<number> {
    if (this.destroyed || !this.loaded) return Promise.resolve(0);
    if (this.syncRun) {
      this.syncAgain = true;
      return this.syncRun;
    }
    const run = async (): Promise<number> => {
      let total = 0;
      do {
        this.syncAgain = false;
        total += await this.ingest();
      } while (this.syncAgain && !this.destroyed);
      this.maybeCompact();
      return total;
    };
    this.syncRun = run().finally(() => {
      this.syncRun = undefined;
    });
    return this.syncRun;
  }

  private scheduleSync(): void {
    if (this.destroyed || this.syncTimer !== undefined) return;
    this.syncTimer = this.timers.setTimeout(() => {
      this.syncTimer = undefined;
      this.sync().catch((error: unknown) => this.report(error));
    }, 50);
  }

  private scheduleFlush(ms: number): void {
    if (this.destroyed || this.flushTimer !== undefined) return;
    this.flushTimer = this.timers.setTimeout(() => {
      this.flushTimer = undefined;
      this.flush().catch(() => {
        // Reported through `error`; the batch stays queued for retry.
      });
    }, ms);
  }

  /**
   * Append queued local edits to the log as one merged update. On failure the batch stays
   * queued (and a retry is scheduled) and the error is rethrown.
   */
  flush(): Promise<void> {
    this.timers.clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    const run = this.writeTail.then(async () => {
      // Live: edits sent to the relay are not durable until it confirms them (its next sync
      // step 1), so an explicit flush also appends everything beyond the confirmed state.
      this.queueUnconfirmedLive();
      if (this.pending.length === 0) return;
      const batch = this.pending;
      this.pending = [];
      const merged = batch.length === 1 ? (batch[0] as Uint8Array) : mergeUpdates(batch);
      try {
        const url = await this.store.append(merged, this.ioAbort.signal);
        this.known.add(url);
        this.logMembers.add(url);
        this.writeFailures = 0;
        if (this.readOnly) {
          this.readOnly = false;
          this.setStatus(this.baseStatus, "write accepted");
        }
      } catch (cause) {
        this.pending = [merged, ...this.pending];
        this.writeFailures++;
        this.report(cause);
        const code = (cause as { code?: unknown } | null)?.code;
        if (code === "forbidden" || code === "unauthenticated") {
          // Retrying cannot help; keep the edits local and say so. `flush()` tries again.
          this.readOnly = true;
          this.setStatus(this.baseStatus, toError(cause).message);
          throw cause;
        }
        const base = Math.max(this.debounceMs, 250);
        this.scheduleFlush(Math.min(30_000, base * 2 ** Math.min(this.writeFailures - 1, 8)));
        throw cause;
      }
      this.maybeCompact();
    });
    this.writeTail = run.catch(() => {});
    return run;
  }

  private maybeCompact(): void {
    if (this.destroyed || !this.compaction || this.compactRun) return;
    if (this.mode === "live") return; // the relay owns persistence (and compaction)
    if (this.compactionOverBudget) return; // needs a larger maxLoadBytes (or an explicit compact)
    if (this.logMembers.size < this.compaction.afterUpdates) return;
    if (this.clock() - this.lastCompaction < this.compaction.minIntervalMs) return;
    this.compact().catch((error: unknown) => this.report(error));
  }

  /**
   * Fold the log into one `JYS1` snapshot, then delete exactly the members that were folded,
   * each with `If-Match` the ETag it was read with, and only after the snapshot is confirmed.
   * Members appended meanwhile, malformed members and members without an ETag are kept.
   * Resolves with the snapshot URL, or `undefined` when there was nothing to fold.
   */
  compact(): Promise<string | undefined> {
    if (this.destroyed) return Promise.resolve(undefined);
    this.compactRun ??= this.runCompaction()
      .then(
        (snapshot) => {
          this.compactionOverBudget = false;
          return snapshot;
        },
        (cause: unknown) => {
          if (cause instanceof LoadBudgetError) this.compactionOverBudget = true;
          throw cause;
        },
      )
      .finally(() => {
        this.compactRun = undefined;
      });
    return this.compactRun;
  }

  private async runCompaction(): Promise<string | undefined> {
    this.lastCompaction = this.clock();
    await this.flush().catch(() => {});
    const urls = await this.store.list();
    const items: LogItem[] = [];
    let budget = this.maxLoadBytes;
    for (const url of urls) {
      const outcome = await this.store.read(url);
      if (outcome.status !== "ok") continue;
      budget = this.spend(budget, outcome.item);
      items.push(outcome.item);
    }
    // Only recognised log members are deleted, so folding needs at least two of them.
    if (items.filter((item) => item.recognised).length <= 1 || this.destroyed) return undefined;
    const ordered = sortForApply(items);
    const scratch = new Doc();
    let state: Uint8Array;
    try {
      const folded = applyUntrusted(
        scratch,
        ordered.map((item) => item.update),
        this,
      );
      if (!folded.complete || folded.applied !== ordered.length) {
        throw new Error("[y-solid] compaction could not fold every member; nothing deleted");
      }
      state = encodeStateAsUpdate(scratch);
    } finally {
      scratch.destroy();
    }
    // Members a notification has not delivered yet still reach the live document.
    const fresh = ordered.filter((item) => !this.known.has(item.url));
    const live = applyUntrusted(
      this.doc,
      fresh.map((item) => item.update),
      this,
    );
    if (live.complete) for (const item of fresh) this.known.add(item.url);
    const snapshot = await this.store.writeSnapshot(state, this.ioAbort.signal);
    this.known.add(snapshot);
    this.logMembers.add(snapshot);
    const failures: Error[] = [];
    for (const item of ordered) {
      // Never delete what is not recognisably ours: a stray file that merely decodes as an
      // (empty) Yjs update, or a member without an ETag to condition the delete on.
      if (item.url === snapshot || item.etag === null || !item.recognised) continue;
      try {
        const outcome = await this.store.remove(item.url, item.etag, this.ioAbort.signal);
        if (outcome !== "changed") {
          this.known.delete(item.url);
          this.logMembers.delete(item.url);
        }
      } catch (cause) {
        failures.push(toError(cause));
      }
    }
    for (const failure of failures) this.report(failure);
    return snapshot;
  }

  private async subscribe(): Promise<void> {
    if (!this.notificationsClient || this.subscription || this.subscribing || this.destroyed) {
      return;
    }
    this.subscribing = true;
    try {
      const subscription = await this.notificationsClient.subscribe([this.container], {
        depth: "members",
      });
      if (this.destroyed) {
        await subscription.close();
        return;
      }
      this.subscription = subscription;
      this.unsubscribers = [
        subscription.on("change", () => this.scheduleSync()),
        subscription.on("resync", () => this.scheduleSync()),
      ];
    } catch (error) {
      this.report(error);
    } finally {
      this.subscribing = false;
    }
  }

  private async closeSubscription(): Promise<void> {
    const subscription = this.subscription;
    this.subscription = undefined;
    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];
    if (subscription) await subscription.close().catch((error: unknown) => this.report(error));
  }

  // ---------------------------------------------------------------- live mode

  private socketOpen(): boolean {
    return this.socket !== undefined && this.socket.readyState === SOCKET_OPEN;
  }

  private send(type: number, write: (encoder: encoding.Encoder) => void): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== SOCKET_OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, type);
    write(encoder);
    try {
      socket.send(encoding.toUint8Array(encoder));
    } catch (error) {
      this.report(error);
    }
  }

  private openLive(): void {
    if (this.destroyed || !this.wantLive || !this.liveService || this.socket || this.liveAbort) {
      return;
    }
    this.timers.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.setStatus("connecting");
    const abort = new AbortController();
    this.liveAbort = abort;
    requestTicket({
      fetch: this.liveFetch as typeof globalThis.fetch,
      service: this.liveService,
      container: this.container,
      now: this.clock,
      signal: abort.signal,
    })
      .then((url) => {
        if (abort.signal.aborted) return;
        this.liveAbort = undefined;
        this.attachSocket(url);
      })
      .catch((cause: unknown) => {
        if (abort.signal.aborted) return;
        this.liveAbort = undefined;
        this.liveFailed(cause);
      });
  }

  private liveFailed(cause: unknown): void {
    const error =
      cause instanceof LiveError
        ? cause
        : new LiveError(toError(cause).message, { retry: true, cause });
    this.report(error);
    if (error.denied) {
      this.goLogOnly("denied", error.message);
      return;
    }
    void this.subscribe();
    if (!error.retry) {
      this.goLogOnly("log", error.message);
      return;
    }
    this.setStatus("disconnected", error.message);
    this.scheduleReconnect();
  }

  /** Stop using the relay for good (until `connect()`), keep working in log mode. */
  private goLogOnly(status: "denied" | "log", reason: string): void {
    this.wantLive = false;
    this.mode = "log";
    this.setStatus(status, reason);
    void this.subscribe();
    if (this.pending.length > 0) this.scheduleFlush(this.debounceMs);
  }

  private scheduleReconnect(): void {
    if (this.destroyed || !this.wantLive || this.reconnectTimer !== undefined) return;
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectInitialMs * 2 ** Math.min(this.reconnectAttempts, 20),
    );
    this.reconnectAttempts++;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = undefined;
      this.openLive();
    }, delay);
  }

  private attachSocket(url: string): void {
    let socket: YWebSocket;
    try {
      socket = new (this.socketCtor as YWebSocketConstructor)(url);
      socket.binaryType = "arraybuffer";
    } catch (cause) {
      this.liveFailed(cause);
      return;
    }
    this.socket = socket;
    const listen = (
      type: "open" | "message" | "close" | "error",
      handler: (event: never) => void,
    ) => {
      socket.addEventListener(type, handler);
      this.socketListeners.push([type, handler]);
    };
    listen("open", () => this.onSocketOpen());
    listen("message", (event: { data: unknown }) => this.onSocketMessage(event.data));
    listen("close", (event: { code?: number; reason?: string }) =>
      this.onSocketClose(socket, event.code ?? 1006, event.reason ?? ""),
    );
    listen("error", () => {
      // A close event always follows.
    });
  }

  private detachSocket(): YWebSocket | undefined {
    const socket = this.socket;
    if (!socket) return undefined;
    for (const [type, handler] of this.socketListeners) {
      socket.removeEventListener(type as "open", handler);
    }
    this.socketListeners = [];
    this.socket = undefined;
    this.timers.clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
    return socket;
  }

  /** Send what the log added since `before` to a connected relay (it may have synced already). */
  private forwardToRelay(before: Uint8Array): void {
    if (!this.socketOpen() || sameVector(before, encodeStateVector(this.doc))) return;
    const diff = encodeStateAsUpdate(this.doc, before);
    this.send(MESSAGE_SYNC, (encoder) => {
      encoding.writeVarUint(encoder, 2);
      encoding.writeVarUint8Array(encoder, diff);
    });
  }

  /**
   * Heartbeat: half-way through a silence, ask the relay for awareness states (any answer proves
   * the socket alive, so a solo client with no presence traffic is not reconnected); after a
   * full `timeoutMs` of silence, treat the socket as dead.
   */
  private scheduleHeartbeat(ms: number): void {
    if (this.heartbeatMs === 0) return;
    this.timers.clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = this.timers.setTimeout(() => {
      this.heartbeatTimer = undefined;
      if (!this.socketOpen()) return;
      const idle = this.clock() - this.lastMessageAt;
      if (idle >= this.heartbeatMs) {
        this.protocolError(`no message for ${idle} ms`);
        return;
      }
      const half = this.heartbeatMs / 2;
      if (idle >= half && !this.pinged) {
        this.pinged = true;
        this.send(MESSAGE_QUERY_AWARENESS, () => {});
      }
      this.scheduleHeartbeat(
        Math.max(1, Math.ceil((idle >= half ? this.heartbeatMs : half) - idle)),
      );
    }, ms);
  }

  private onSocketOpen(): void {
    if (this.destroyed) return;
    this.lastMessageAt = this.clock();
    this.pinged = false;
    this.scheduleHeartbeat(Math.max(1, Math.ceil(this.heartbeatMs / 2)));
    this.liveBaseline = encodeStateVector(this.doc);
    this.setStatus("connected");
    this.send(MESSAGE_SYNC, (encoder) => writeSyncStep1(encoder, this.doc));
    if (this.awareness.getLocalState() !== null) {
      this.send(MESSAGE_AWARENESS, (encoder) => {
        encoding.writeVarUint8Array(
          encoder,
          encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
        );
      });
    }
    // Pick up edits other log-mode clients wrote while this client was away; the relay then
    // receives them through sync step 2.
    if (this.loaded) this.sync().catch((error: unknown) => this.report(error));
  }

  private protocolError(message: string): void {
    this.report(new Error(`[y-solid] relay protocol error: ${message}`));
    const socket = this.socket;
    if (!socket) return;
    this.onSocketClose(socket, CLOSE_PROTOCOL_ERROR, message);
    try {
      socket.close(CLOSE_PROTOCOL_ERROR, "protocol error");
    } catch {
      // Already closing.
    }
  }

  private onSocketMessage(data: unknown): void {
    if (this.destroyed || !this.socket) return;
    this.lastMessageAt = this.clock();
    this.pinged = false;
    let bytes: Uint8Array;
    if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
    else if (data instanceof Uint8Array) bytes = data;
    else {
      this.protocolError("non-binary message");
      return;
    }
    if (bytes.byteLength > this.maxMessageBytes) {
      this.protocolError(`message exceeds ${this.maxMessageBytes} bytes`);
      return;
    }
    try {
      const decoder = decoding.createDecoder(bytes);
      const type = decoding.readVarUint(decoder);
      if (type === MESSAGE_SYNC) this.onSyncMessage(decoder);
      else if (type === MESSAGE_AWARENESS) {
        applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
      } else if (type === MESSAGE_AUTH) {
        readAuthMessage(decoder, this.doc, (_doc, reason) => this.onDenied(reason));
      } else if (type === MESSAGE_QUERY_AWARENESS) {
        this.send(MESSAGE_AWARENESS, (encoder) => {
          encoding.writeVarUint8Array(
            encoder,
            encodeAwarenessUpdate(this.awareness, [...this.awareness.getStates().keys()]),
          );
        });
      }
      // Unknown message types are ignored for forward compatibility.
    } catch (cause) {
      this.protocolError(toError(cause).message);
    }
  }

  private onSyncMessage(decoder: decoding.Decoder): void {
    const step = decoding.readVarUint(decoder);
    if (step === 0) {
      const vector = decoding.readVarUint8Array(decoder);
      decodeStateVector(vector); // throws on a malformed vector
      // The relay holds exactly this: everything beyond it is unconfirmed until a later step 1.
      this.liveBaseline = vector;
      this.send(MESSAGE_SYNC, (encoder) => writeSyncStep2(encoder, this.doc, vector));
      return;
    }
    if (step !== 1 && step !== 2) throw new Error(`unknown sync step ${step}`);
    const update = decoding.readVarUint8Array(decoder);
    if (step === 1) {
      // Sync step 2 (once per connection, possibly large): the scratch-document path, so the
      // live document only ever receives a Yjs-generated diff.
      const result = applyUntrusted(this.doc, [update], this);
      if (result.errors.length > 0) throw result.errors[0];
    } else {
      // Incremental updates (one per remote keystroke): the scratch path costs O(document), so
      // these are decoded on an empty throwaway document (O(update)) and applied directly.
      if (!isDecodableUpdate(update)) throw new Error("undecodable update");
      applyUpdate(this.doc, update, this);
    }
    if (step === 1) {
      // Back off is reset only by a completed sync, so a relay that accepts and then drops
      // every connection is not retried in a tight loop.
      this.reconnectAttempts = 0;
      this.synced = true;
      // The log subscription stays open: log-mode writers still append, and their edits are
      // forwarded to the relay as they are ingested.
      this.emit("synced", [true]);
    }
  }

  private onDenied(reason: string): void {
    this.report(new Error(`[y-solid] relay denied access: ${reason}`));
    const socket = this.socket;
    if (socket) this.onSocketClose(socket, CLOSE_FORBIDDEN, reason);
    try {
      socket?.close(1000, "denied");
    } catch {
      // Already closing.
    }
  }

  private onSocketClose(socket: YWebSocket, code: number, reason: string): void {
    if (this.socket !== socket) return;
    this.detachSocket();
    // Remote presence is no longer known.
    const others = [...this.awareness.getStates().keys()].filter(
      (client) => client !== this.doc.clientID,
    );
    if (others.length > 0) removeAwarenessStates(this.awareness, others, this);
    if (this.destroyed) return;
    this.persistUnconfirmed();
    if (code === CLOSE_FORBIDDEN) {
      this.goLogOnly("denied", reason || "relay closed with 4403");
      return;
    }
    if (!this.wantLive) return;
    this.setStatus("disconnected", reason || `socket closed (${code})`);
    void this.subscribe();
    this.scheduleReconnect();
  }

  /**
   * The relay acknowledges nothing, so edits made since the last state it is known to hold
   * (the state vector at open or at the last sync step 2) go to the log. Duplicates are harmless.
   */
  private persistUnconfirmed(): void {
    this.queueUnconfirmedLive();
    this.liveBaseline = undefined;
    if (this.pending.length > 0) this.scheduleFlush(0);
  }

  /**
   * Queue (in `pending`, which survives failed writes) the local state beyond what the relay is
   * known to hold and what this session already queued for the log. Insertions are measured by
   * state vector; deletions are not visible in a state vector, so any local deletion sent since
   * the last queueing forces a write (the full delete set travels with every diff).
   */
  private queueUnconfirmedLive(): void {
    const baseline = this.liveBaseline;
    if (!baseline) return;
    const durable = maxVector(baseline, this.logVector);
    const vector = encodeStateVector(this.doc);
    const newStructs = !sameVector(durable, maxVector(durable, vector));
    if (!this.liveDeletes && !newStructs) return;
    // Only deletions this session has not written yet travel with the diff (P2): the full
    // delete set would otherwise be rewritten by every flush that removed anything.
    const diff = diffSince(this.doc, durable, this.writtenDeletions, newStructs);
    this.liveDeletes = false;
    if (!diff) return;
    this.pending.push(diff.update);
    this.logVector = vector;
    this.writtenDeletions = diff.deletions;
  }

  private stopLive(reason: string): void {
    this.timers.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.liveAbort?.abort();
    this.liveAbort = undefined;
    const socket = this.socket;
    if (!socket) return;
    // Tell peers this client left before the socket goes.
    if (this.awareness.getLocalState() !== null) {
      this.send(MESSAGE_AWARENESS, (encoder) => {
        // Omitting our state encodes it as null at the current clock, which peers apply.
        const states = new Map(this.awareness.getStates());
        states.delete(this.doc.clientID);
        encoding.writeVarUint8Array(
          encoder,
          encodeAwarenessUpdate(this.awareness, [this.doc.clientID], states),
        );
      });
    }
    this.onSocketClose(socket, 1000, reason);
    try {
      socket.close(1000, reason);
    } catch {
      // Already closing.
    }
  }
}
