// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * `SolidPersistence` — a Yjs persistence provider that binds a `Y.Doc` to a Solid
 * pod via the append-only binary update-log {@link ./store.js | SolidUpdateStore}.
 *
 * Lifecycle (mirrors the y-* provider convention — `y-indexeddb`, `y-leveldb`):
 *   1. **Construct** — bind a `Y.Doc` to a pod container (via an injectable authed
 *      `fetch`). The constructor kicks off the initial load.
 *   2. **Load** — list the container's update resources, read each binary update,
 *      and `Y.applyUpdate` them into the doc with THIS provider as the update
 *      ORIGIN, so the merge does not re-trigger persistence (no echo). On
 *      completion {@link whenSynced} resolves, {@link synced} flips to `true`, and
 *      a `"synced"` event fires.
 *   3. **Persist** — after the load, every LOCAL `doc.on("update")` (origin !==
 *      this provider) is appended to the log as a fresh `application/octet-stream`
 *      resource. Writes are serialised through a tail queue so updates land in
 *      order and an error surfaces on a `"error"` event without unbinding.
 *   4. **{@link destroy}** — unsubscribe from the doc and stop persisting.
 *
 * **Auth seam.** The provider imports NO concrete auth library; the consumer
 * injects an already-authenticated `fetch`. **Yjs is a peerDependency** — this
 * module imports it (the provider genuinely needs `applyUpdate`/`mergeUpdates`/
 * `encodeStateAsUpdate`), but it is NOT bundled.
 *
 * **Live cross-client sync is a DOCUMENTED SEAM, not built here (P1).** This
 * provider persists + loads; it does not push remote updates to other connected
 * clients in real time. To add live sync, wire a notifications channel
 * (Solid `WebSocketChannel2023` — see `@jeswr` `solid-notifications`) or a poll
 * loop that calls {@link sync} on a container-change notification: `sync()` reads
 * any update resources appended since the last load and applies the new ones.
 * See the README "Live sync" section. (Tracked as a follow-up.)
 *
 * **v2 (a store built on a StorageClient).** Given `storage` instead of `fetch`, the provider
 * runs ADR-006 D1 log mode: local updates are batched for `debounceMs` (300 ms) and written
 * as one headered resource; a failed batch is kept and retried; a `notifications` client
 * drives ingestion of remote updates; and {@link compact} writes a snapshot of the document
 * and then deletes, with `If-Match`, exactly the resources that were applied to it. With the
 * v1 `fetch` form every behaviour above is as it was.
 */

import type { ChangeEvent, NotificationsClient, Subscription } from "@jeswr/pod-notifications";
import type { StorageClient } from "@jeswr/storage-client";
import { type Doc, encodeStateAsUpdate, mergeUpdates } from "yjs";
import { applyUntrusted, toError } from "./apply.js";
import { type LogRecord, SolidUpdateStore, type SolidUpdateStoreOptions } from "./store.js";

/** Events emitted by {@link SolidPersistence}. */
export interface SolidPersistenceEvents {
  /** Fires once when the initial load completes (the doc is hydrated). */
  synced: () => void;
  /** Fires when a background persist (or a `sync()` read) fails. */
  error: (error: Error) => void;
  /**
   * v2 only: a compaction delete was refused because the resource no longer matches the
   * ETag that was read (HTTP 412). The resource is left in place.
   */
  conflict: (conflict: { url: string }) => void;
}

type Listener = (...args: never[]) => void;

/** When a v2 provider compacts on its own. */
export interface CompactionOptions {
  /** Compact once this many log resources are applied. Default 200. */
  afterUpdates?: number;
  /** Minimum time between two compactions, and from start to the first. Default 60 000. */
  minIntervalMs?: number;
}

/** One-shot scheduler; injectable for tests. */
export interface ProviderTimers {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultTimers: ProviderTimers = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Options for {@link SolidPersistence}. */
export interface SolidPersistenceOptions {
  /** The Yjs document to bind. */
  doc: Doc;
  /**
   * Either a ready {@link SolidUpdateStore}, OR the `{ container, fetch }` to
   * construct one. Supplying a store lets advanced callers share / pre-configure
   * it; the convenience form covers the common case.
   */
  store?: SolidUpdateStore;
  /** Container URL (when not supplying a `store`). */
  container?: string;
  /** Authenticated fetch (when not supplying a `store`): the v1 LDP transport. */
  fetch?: typeof globalThis.fetch;
  /** StorageClient (when not supplying a `store`): the v2 log on Solid or LWS. */
  storage?: StorageClient;
  /** v2: subscribe to the container and ingest updates other clients append. */
  notifications?: NotificationsClient;
  /** v2: automatic compaction thresholds, or `false` to compact only on request. */
  compaction?: CompactionOptions | false;
  /** v2: how long local updates are batched before one write. Default 300; 0 writes at once. */
  debounceMs?: number;
  /**
   * v2: persist local document updates automatically (default). With `false` the owner
   * decides per update and calls {@link SolidPersistence.persistUpdate}.
   */
  autoPersist?: boolean;
  /** v2: clock for compaction pacing. Default `Date.now`. */
  now?: () => number;
  /** v2: scheduler for the write batch. Default the global timers. */
  timers?: ProviderTimers;
}

/**
 * A Yjs persistence provider backed by a Solid pod update-log.
 *
 * @example
 * ```ts
 * import * as Y from "yjs";
 * import { SolidPersistence } from "@jeswr/y-solid";
 *
 * const doc = new Y.Doc();
 * const provider = new SolidPersistence({
 *   doc,
 *   container: "https://alice.pod/notes/my-doc/",
 *   fetch: session.fetch, // an authenticated fetch
 * });
 * await provider.whenSynced; // doc is now hydrated from the pod
 * doc.getText("body").insert(0, "hello"); // persisted automatically
 * ```
 */
export class SolidPersistence {
  /** The bound document. */
  readonly doc: Doc;
  /** The backing pod update-log store. */
  readonly store: SolidUpdateStore;
  /** `true` once the initial load has completed. */
  synced = false;
  /** Resolves once the initial load has completed (rejects if it fails). */
  readonly whenSynced: Promise<void>;
  /** `true` after {@link destroy} — the provider stops persisting. */
  destroyed = false;
  /** v2: whether the provider may compact on its own (see `compaction`). */
  autoCompact: boolean;

  private readonly listeners = new Map<keyof SolidPersistenceEvents, Set<Listener>>();
  private readonly updateHandler: (update: Uint8Array, origin: unknown) => void;
  /** Serialises background persists so updates land in order. */
  private writeTail: Promise<void> = Promise.resolve();
  /** URLs of update resources already known locally (loaded or written by us). */
  private readonly knownUrls = new Set<string>();

  // ── v2 state ──
  /** Whether the store runs on a StorageClient. */
  private readonly v2: boolean;
  /** Resources whose content is in the live document, with the ETag observed for each. */
  private readonly applied = new Map<string, string | null>();
  /** Local updates waiting for the next batched write. */
  private pending: Uint8Array[] = [];
  private writeTimer: unknown;
  private readonly debounceMs: number;
  private readonly timers: ProviderTimers;
  private readonly now: () => number;
  private readonly afterUpdates: number;
  private readonly minIntervalMs: number;
  private lastCompactionAt: number;
  private compacting: Promise<{ url: string } | undefined> | undefined;
  private readonly notifications: NotificationsClient | undefined;
  private subscription: Subscription | undefined;
  private readonly unsubscribe: (() => void)[] = [];
  private readonly abort = new AbortController();
  private syncDirty = false;
  private syncRunning = false;

  constructor(options: SolidPersistenceOptions) {
    this.doc = options.doc;
    this.store = options.store ?? this.makeStore(options);
    this.v2 = this.store.storage !== undefined;
    this.notifications = this.v2 ? options.notifications : undefined;
    this.debounceMs = Math.max(0, options.debounceMs ?? 300);
    this.timers = options.timers ?? defaultTimers;
    this.now = options.now ?? Date.now;
    const compaction = options.compaction === false ? undefined : (options.compaction ?? {});
    this.autoCompact = this.v2 && compaction !== undefined;
    this.afterUpdates = Math.max(2, compaction?.afterUpdates ?? 200);
    this.minIntervalMs = Math.max(0, compaction?.minIntervalMs ?? 60_000);
    this.lastCompactionAt = this.now();

    // Persist every LOCAL update. Updates whose origin IS this provider are our
    // own loads/syncs being applied — skip them so we never re-persist (no echo).
    this.updateHandler = (update: Uint8Array, origin: unknown): void => {
      if (this.destroyed) return;
      if (origin === this) return;
      if (this.v2) this.persistUpdate(update);
      else this.enqueuePersist(update);
    };
    if (!this.v2 || options.autoPersist !== false) this.doc.on("update", this.updateHandler);

    this.whenSynced = this.load();
  }

  private makeStore(options: SolidPersistenceOptions): SolidUpdateStore {
    if (options.container && options.storage) {
      return new SolidUpdateStore({ container: options.container, storage: options.storage });
    }
    if (!options.container || !options.fetch) {
      throw new Error(
        "[y-solid] SolidPersistence requires either `store`, or both `container` and `fetch`.",
      );
    }
    const storeOptions: SolidUpdateStoreOptions = {
      container: options.container,
      fetch: options.fetch,
    };
    return new SolidUpdateStore(storeOptions);
  }

  /**
   * Read the pod's update log and apply every update to the doc as ONE
   * transaction with this provider as the origin (so the merge does not
   * re-persist). Marks {@link synced} and fires `"synced"`.
   */
  private async load(): Promise<void> {
    if (this.v2) {
      // Snapshots first, then updates in header order; a member that vanishes mid-load
      // makes the store list again, and an unstable log rejects instead of syncing.
      this.ingest(await this.store.loadLog());
      this.synced = true;
      this.emit("synced");
      if (this.destroyed) return;
      void this.subscribe();
      this.maybeCompact();
      return;
    }
    const stored = await this.store.loadUpdates();
    // Apply each update RESILIENTLY: the bytes come from a pod that may be
    // hostile or buggy, so one corrupt/forged update must be skipped + reported,
    // never abort the whole load.
    const result = this.applyStored(stored.map((s) => s.update));
    if (result.complete) for (const { url } of stored) this.knownUrls.add(url);
    this.synced = true;
    this.emit("synced");
  }

  /**
   * Apply a batch of (untrusted) binary updates to the live doc, echo-free: each is
   * decode-validated on a throwaway document, then the batch reaches the live document as
   * one Yjs-generated diff (see {@link applyUntrusted}). Corrupt updates are consumed and
   * reported on `"error"`; a failed integration leaves the batch retryable.
   */
  private applyStored(updates: readonly Uint8Array[]): { applied: number; complete: boolean } {
    if (updates.length === 0) return { applied: 0, complete: true };
    const result = applyUntrusted(
      this.doc,
      updates.map((update) => [update]),
      this,
    );
    // Emit AFTER the transaction commits so an error listener cannot reentrantly
    // mutate the doc mid-transaction.
    for (const error of result.errors) this.emit("error", error);
    return { applied: result.applied, complete: result.complete };
  }

  /** v2: apply log records and remember which resources are now part of the document. */
  private ingest(records: readonly LogRecord[]): number {
    if (records.length === 0 || this.destroyed) return 0;
    const result = applyUntrusted(
      this.doc,
      records.map((record) => (record.raw ? [record.update, record.raw] : [record.update])),
      this,
    );
    if (result.complete) {
      records.forEach((record, index) => {
        // A corrupt member is consumed (never fetched again) but never deleted by us.
        this.knownUrls.add(record.url);
        if (result.valid[index]) this.applied.set(record.url, record.etag);
      });
    }
    for (const error of result.errors) this.emit("error", error);
    return result.applied;
  }

  /**
   * Pull updates appended to the pod SINCE the last load/sync and apply the new
   * ones — the manual hook a notifications channel or a poll loop calls to get
   * remote changes (the live-sync seam). Returns the number of new updates
   * applied. A no-op (returns 0) before the initial load completes or after
   * {@link destroy}.
   */
  async sync(): Promise<number> {
    if (this.destroyed || !this.synced) return 0;
    if (this.v2) {
      const applied = this.ingest(await this.store.loadLog({ skip: this.knownUrls }));
      this.maybeCompact();
      return applied;
    }
    const urls = await this.store.listUpdateUrls();
    const fresh: Uint8Array[] = [];
    const fetched: string[] = [];
    for (const url of urls) {
      if (this.knownUrls.has(url)) continue;
      const update = await this.store.readUpdate(url);
      fetched.push(url);
      if (update) fresh.push(update);
    }
    // Resilient per-update application (a hostile pod could serve a corrupt
    // update between loads). Returns the count actually applied (skipped-corrupt
    // updates are consumed but not counted). A failed read or integration leaves
    // the entire batch available for retry, including earlier successful reads.
    const result = this.applyStored(fresh);
    if (result.complete) for (const url of fetched) this.knownUrls.add(url);
    return result.applied;
  }

  /** Enqueue a persist of `update`, serialised behind any in-flight write. */
  private enqueuePersist(update: Uint8Array): void {
    this.writeTail = this.writeTail
      .then(async () => {
        if (this.destroyed) return;
        const { url } = await this.store.appendUpdate(update);
        this.knownUrls.add(url);
      })
      .catch((cause: unknown) => {
        const error = cause instanceof Error ? cause : new Error(String(cause));
        this.emit("error", error);
      });
  }

  /**
   * v2: queue one update for the log. Updates queued within `debounceMs` are merged and
   * written as a single resource. Called for every local document update unless
   * `autoPersist` is `false`. On the v1 fetch transport the update is written at once.
   */
  persistUpdate(update: Uint8Array): void {
    if (!this.v2) {
      this.enqueuePersist(update);
      return;
    }
    this.pending.push(update);
    if (this.debounceMs === 0) this.writePending();
    else this.writeTimer ??= this.timers.setTimeout(() => this.writePending(), this.debounceMs);
  }

  /**
   * v2: remove and return the updates that are queued but not written. After {@link flush}
   * these are the batches whose write failed; an owner that tears the provider down keeps
   * them for a later attempt.
   */
  takePending(): Uint8Array[] {
    if (this.writeTimer !== undefined) {
      this.timers.clearTimeout(this.writeTimer);
      this.writeTimer = undefined;
    }
    return this.pending.splice(0);
  }

  /** v2: `true` while local updates are queued, in flight, or kept after a failed write. */
  get hasPendingWrites(): boolean {
    return this.pending.length > 0 || this.writing > 0;
  }

  private writing = 0;

  /** v2: hand the queued batch to the serial writer. */
  private writePending(): void {
    if (this.writeTimer !== undefined) {
      this.timers.clearTimeout(this.writeTimer);
      this.writeTimer = undefined;
    }
    if (this.pending.length === 0) return;
    const batch = this.pending;
    this.pending = [];
    this.writing++;
    this.writeTail = this.writeTail.then(async () => {
      let merged: Uint8Array | undefined;
      try {
        merged = batch.length === 1 ? (batch[0] as Uint8Array) : mergeUpdates(batch);
        const { url, etag } = await this.store.appendUpdate(merged);
        this.knownUrls.add(url);
        this.applied.set(url, etag ?? null);
      } catch (cause) {
        // Keep the batch: the next write, flush() or sync retries it. Nothing is dropped.
        this.pending.unshift(...(merged ? [merged] : batch));
        this.emit("error", toError(cause));
      } finally {
        this.writing--;
      }
      this.maybeCompact();
    });
  }

  /** v2: compact in the background once the thresholds are met. */
  private maybeCompact(): void {
    if (!this.autoCompact || this.destroyed || !this.synced || this.compacting) return;
    if (this.applied.size < this.afterUpdates) return;
    if (this.now() - this.lastCompactionAt < this.minIntervalMs) return;
    void this.compact().catch((cause: unknown) => this.emit("error", toError(cause)));
  }

  /**
   * **Compact** the pod log: fold the entire current log into one merged update,
   * write it as a single fresh resource, then delete the folded resources
   * (write-before-delete — see {@link SolidUpdateStore.compact}). Bounds the log
   * size. Awaits any pending persists first so nothing in flight is dropped.
   *
   * Returns the merged resource's URL. A no-op (returns `undefined`) if the log
   * is empty or has a single member. Safe to call periodically.
   *
   * v2: the snapshot is `Y.encodeStateAsUpdate(doc)`; only the resources applied to that
   * state are deleted, only after the snapshot is confirmed, and each with `If-Match` the
   * ETag that was read. A refused delete fires `"conflict"` (412) or `"error"` and the
   * resource stays for the next compaction.
   */
  async compact(): Promise<{ url: string } | undefined> {
    if (this.destroyed) return undefined;
    if (this.v2) {
      this.compacting ??= this.compactLog().finally(() => {
        this.compacting = undefined;
      });
      return this.compacting;
    }
    // Drain pending persists so the snapshot we read includes everything queued.
    await this.flush();
    const stored = await this.store.loadUpdates();
    if (stored.length <= 1) {
      // Nothing to compact (0 or 1 resource). Refresh knownUrls and return.
      for (const { url } of stored) this.knownUrls.add(url);
      return undefined;
    }
    const merged = mergeUpdates(stored.map((s) => s.update));
    const obsolete = stored.map((s) => s.url);
    const created = await this.store.compact(merged, obsolete);
    // The folded URLs are gone; only the merged one remains known.
    for (const url of obsolete) this.knownUrls.delete(url);
    this.knownUrls.add(created.url);
    return created;
  }

  private async compactLog(): Promise<{ url: string } | undefined> {
    await this.whenSynced;
    await this.flush();
    // Fold in what other clients appended, so one snapshot replaces as much as possible.
    await this.sync();
    this.lastCompactionAt = this.now();
    if (this.destroyed || this.applied.size < 2) return undefined;
    // The targets and the state are taken in the same tick: the snapshot contains every
    // resource it is about to replace, and nothing appended later is ever a target.
    const targets = [...this.applied];
    const state = encodeStateAsUpdate(this.doc);
    const created = await this.store.writeSnapshot(state);
    for (const [url, etag] of targets) {
      try {
        await this.store.deleteUpdate(url, { ifMatch: etag });
        this.applied.delete(url);
      } catch (cause) {
        if ((cause as { code?: unknown }).code === "precondition-failed") {
          // Not the bytes we folded: leave it, and stop treating it as replaceable.
          this.applied.delete(url);
          this.knownUrls.delete(url);
          this.emit("conflict", { url });
        } else {
          this.emit("error", toError(cause));
        }
      }
    }
    this.knownUrls.add(created.url);
    this.applied.set(created.url, created.etag ?? null);
    return { url: created.url };
  }

  /** v2: follow the container through the notifications client. */
  private async subscribe(): Promise<void> {
    if (!this.notifications) return;
    try {
      const subscription = await this.notifications.subscribe([this.store.container], {
        signal: this.abort.signal,
      });
      if (this.destroyed) {
        await subscription.close();
        return;
      }
      this.subscription = subscription;
      this.unsubscribe.push(
        subscription.on("change", (event) => this.onChange(event)),
        // A reconnect may have missed frames; the listing is the source of truth.
        subscription.on("resync", () => this.syncSoon()),
        subscription.on("state", (state) => {
          if (state === "live") this.syncSoon();
        }),
      );
      // Cover what was appended between the initial load and the subscription.
      this.syncSoon();
    } catch (cause) {
      if (!this.destroyed) this.emit("error", toError(cause));
    }
  }

  private onChange(event: ChangeEvent): void {
    if (this.destroyed || event.type === "Delete" || event.type === "Remove") return;
    // Our own appends and anything already applied need no request.
    if (this.knownUrls.has(event.object)) return;
    if (
      event.type !== "Create" ||
      event.objectKind === "container" ||
      event.object === this.store.container
    ) {
      this.syncSoon();
      return;
    }
    // A new member: read just that resource. Anything unexpected falls back to a listing.
    void this.store.readRecord(event.object).then(
      (record) => {
        if (this.destroyed) return;
        if (record) {
          this.ingest([record]);
          this.maybeCompact();
        } else this.syncSoon();
      },
      () => this.syncSoon(),
    );
  }

  /** v2: run {@link sync} soon, coalescing bursts of events into one pass at a time. */
  private syncSoon(): void {
    if (this.destroyed) return;
    this.syncDirty = true;
    if (this.syncRunning) return;
    this.syncRunning = true;
    void (async () => {
      while (this.syncDirty && !this.destroyed) {
        this.syncDirty = false;
        try {
          // Retry a batch kept after a failed write, then read what is new.
          this.writePending();
          await this.sync();
        } catch (cause) {
          this.emit("error", toError(cause));
        }
      }
      this.syncRunning = false;
    })();
  }

  /**
   * Encode the doc's CURRENT full state and persist it as one update resource
   * (does NOT delete the existing log). Useful to snapshot a doc that was built
   * outside this provider before any incremental updates fired.
   */
  async persistFullState(): Promise<{ url: string }> {
    const full = encodeStateAsUpdate(this.doc);
    const result = await this.store.appendUpdate(full);
    this.knownUrls.add(result.url);
    if (this.v2) this.applied.set(result.url, result.etag ?? null);
    return result;
  }

  /** Await all currently-queued background persists (v2: writes the open batch first). */
  async flush(): Promise<void> {
    if (this.v2) this.writePending();
    await this.writeTail;
  }

  /**
   * Stop persisting: unsubscribe from the doc and mark destroyed. Pending writes
   * already enqueued still drain (await {@link flush} first if you need them
   * persisted before tearing down). Does NOT destroy the `Y.Doc` itself — the
   * caller owns the doc's lifecycle.
   *
   * v2: the open batch is handed to the writer before teardown, and the notification
   * subscription is closed.
   */
  destroy(): void {
    if (this.destroyed) return;
    if (this.v2) this.writePending();
    this.destroyed = true;
    this.doc.off("update", this.updateHandler);
    this.abort.abort();
    for (const off of this.unsubscribe.splice(0)) off();
    void this.subscription?.close().catch(() => {});
    this.subscription = undefined;
    this.listeners.clear();
  }

  /** Subscribe to a provider event. Returns an unsubscribe function. */
  on<K extends keyof SolidPersistenceEvents>(
    event: K,
    listener: SolidPersistenceEvents[K],
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener);
    return () => {
      this.listeners.get(event)?.delete(listener as Listener);
    };
  }

  /** Unsubscribe a previously-registered listener. */
  off<K extends keyof SolidPersistenceEvents>(event: K, listener: SolidPersistenceEvents[K]): void {
    this.listeners.get(event)?.delete(listener as Listener);
  }

  private emit<K extends keyof SolidPersistenceEvents>(
    event: K,
    ...args: Parameters<SolidPersistenceEvents[K]>
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    // Copy so a listener unsubscribing during dispatch does not skip a sibling.
    for (const listener of [...set]) {
      (listener as (...a: Parameters<SolidPersistenceEvents[K]>) => void)(...args);
    }
  }
}
