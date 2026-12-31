// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  CorruptUpdateError,
  SolidPersistence,
  SolidStoreError,
  SolidUpdateStore,
} from "@jeswr/y-solid";
import {
  clearLocalMirrors,
  hasUnconfirmedLocalState,
  type IndexeddbPersistence,
  LocalMirrorError,
  openLocalMirror,
  openLocalMirrorWithState,
  prepareLocalMirror,
  retireLocalMirror,
} from "@jeswr/y-solid/local";
import type { IWorkbookData } from "@univerjs/core";
import * as Y from "yjs";
import { registerOpenCopy } from "@/lib/session/open-copies";
import { THERE_FOR_MS, watchAttention } from "../attention";
import { permanentWriteRefusal, type Snapshot } from "../contract";
import { SheetStorageError } from "../model/storage";
import { holdCopy, whenCopyClosed } from "./copy-guard";
import { CELL_COPY, cellCopies, earlierCopy, showUnsentEdits } from "./device-copies";
import { decodeCell } from "./formulas";
import { type MergedSnapshot, mergeSnapshots } from "./merge";
import { workbookInstances, workbookMirrorName } from "./mirror-name";
import {
  type Axes,
  axes,
  axisIndex,
  cells,
  checkpoint,
  SEED_ORIGIN,
  sameCell,
  seedSheets,
  sheetStates,
  snapshotAxes,
} from "./model";
import { differingRows, localCells, recoverySheet } from "./recovery";

export { workbookMirrorName };

export async function clearWorkbookMirrors(webId: string, workbook: string) {
  try {
    if (typeof indexedDB === "undefined") return;
    const name = workbookMirrorName(webId, workbook);
    await whenCopyClosed(name, async () => {
      await clearLocalMirrors(name, workbookInstances(webId, workbook));
      return true;
    });
  } catch (error) {
    // Storage denial must not turn a successful pod deletion into a failure.
    if (!(error instanceof LocalMirrorError)) throw error;
  }
}

/**
 * Only refusals that will never succeed on retry: the size cap and 403. 404/410 never reach
 * here (y-solid returns null for them). 401, 408, 425, 429, other statuses, 5xx, redirects
 * and network errors are transient (or not ours to skip) and must fail the open. Classified
 * on y-solid's typed {@link SolidStoreError}; anything else fails closed.
 */
function permanentReadFailure(error: unknown) {
  if (!(error instanceof SolidStoreError) || error.operation !== "readUpdate") return false;
  return error.reason === "too-large" || (error.reason === "status" && error.status === 403);
}

/** A log listing refused with 401 or 403; any other failure is never treated as a refusal. */
function listingRefused(error: unknown): error is SolidStoreError {
  return (
    error instanceof SolidStoreError &&
    error.operation === "list" &&
    error.reason === "status" &&
    (error.status === 401 || error.status === 403)
  );
}

/** The log state a snapshot says it was saved from; a snapshot without one saw none of it. */
function savedVector(snapshot: Snapshot): Map<number, number> {
  const saved = snapshot.collaboration as { stateVector?: unknown } | undefined;
  try {
    const bytes = atob(String(saved?.stateVector ?? "AA=="));
    return Y.decodeStateVector(Uint8Array.from(bytes, (character) => character.charCodeAt(0)));
  } catch {
    return new Map();
  }
}
/** Whether `state` holds everything `wanted` counts. */
function covers(state: Map<number, number>, wanted: Map<number, number>) {
  return [...wanted].every(([client, clock]) => (state.get(client) ?? 0) >= clock);
}

/** How often an open workbook reads the whole log again, whatever a glance found. */
const POLL_MS = 30_000;
/**
 * How often it glances at the log's listing for others' edits: while someone else is editing,
 * and otherwise. With nobody at the screen, it waits for the next poll.
 */
const TOGETHER_GLANCE_MS = 1_500;
const GLANCE_MS = 4_000;
/** After downloading a listing, it waits at least a second for each hundred files in it. */
const GLANCE_MS_PER_FILE = 10;

/** How long a positive currency check lets later appends skip re-reading workbook.json. */
const CURRENCY_TTL_MS = 2000;

/**
 * The largest compacted member this client writes: well under y-solid's 64 MiB read cap, so
 * every reader can still read the one member that replaces the folded ones.
 */
const COMPACT_MAX_BYTES = 16 * 1024 * 1024;
/** Concurrent DELETEs while compaction removes the members it folded. */
const COMPACT_DELETES_AT_ONCE = 4;

/** Whether workbook.json still names this log's instance, names another, or is gone. */
export type WorkbookCurrency = "current" | "replaced" | "missing";

/** One append-only update log, with an atomic, create-only initial seed. */
export class WorkbookCollaboration {
  readonly doc = new Y.Doc();
  readonly provider: SolidPersistence;
  private stopped = false;
  private opening: Promise<void> | undefined;
  private closing: Promise<void> | undefined;
  private failure: Error | undefined;
  // A fresh open can recheck access. Polls, focus changes and teardown cannot grant it.
  private writeRefusal: Error | undefined;
  /** Not even reading is allowed any more, so there is nothing left to look for. */
  private readRefusal: Error | undefined;
  private readonly refusedListeners = new Set<() => void>();
  private readonly readListeners = new Set<(current: boolean) => void>();
  // A successful file check says nothing about missing log members and vice versa.
  private readonly interrupted = new Set<string>();
  private listRefusal: SolidStoreError | undefined;
  private failureVersion = 0;
  private syncing: Promise<unknown> = Promise.resolve();
  private unwatch: (() => void) | undefined;
  private rewatch: (() => void) | undefined;
  private mirror: IndexeddbPersistence | undefined;
  // A remote assignment can permanently replace an unconfirmed value in
  // Y.Map. Settle shared edits before integrating a competing log member.
  private localChanges = false;
  private instanceId: string | undefined;
  private openedSheets = new Set<string>();
  private recordedSheets = new Set<string>();
  private recoveredTabs: Set<string> | undefined;
  private readonly addedHere = new Set<string>();

  /** Older checkpoints used the axes as their only record of removed tabs. */
  savedLayout(snapshot: Snapshot) {
    if (snapshot.id !== this.instanceId) return;
    this.layout = snapshot;
    this.openedSheets = new Set((snapshot as unknown as IWorkbookData).sheetOrder);
    const saved = snapshot.collaboration as { layoutSheets?: unknown; sheets?: object } | undefined;
    const tabs = saved?.layoutSheets;
    this.recordedSheets = new Set([
      ...this.openedSheets,
      ...(Array.isArray(tabs) ? tabs : []),
      ...(tabs === undefined ? Object.keys(saved?.sheets ?? {}) : []),
    ]);
  }

  private missingTabs(doc: Y.Doc) {
    return new Set([...sheetStates(doc).keys()].filter((id) => !this.recordedSheets.has(id)));
  }
  /** A view-only layout for sheets found only on this device. Never published to the owner. */
  recoveredSnapshot?: Snapshot;
  earlierCopy?: Awaited<ReturnType<typeof earlierCopy>>;
  private device: { id: string; state: Uint8Array; layout: Snapshot } | undefined;
  private refused: Awaited<ReturnType<typeof cellCopies>> | undefined;
  private layout!: Snapshot;

  // Unlike a saved checkpoint this also counts individual log members that arrived
  // between flushes. Never count an update replayed from this device during open.
  private received = new Map<number, number>();

  private countReceived(update: Uint8Array) {
    for (const [client, end] of Y.parseUpdateMeta(update).to)
      this.received.set(client, Math.max(end, this.received.get(client) ?? 0));
  }

  private differences() {
    return (
      this.device &&
      differingRows(
        this.device.state,
        this.doc,
        this.device.layout,
        this.received,
        this.refused?.cells,
      )
    );
  }

  snapshotForCopy(snapshot: Snapshot) {
    const rows = this.differences();
    return this.device && rows?.length ? recoverySheet(this.device.id, rows, snapshot) : snapshot;
  }

  /** The part of this instance that a copy can acknowledge, before its upload starts. */
  copiedEdits() {
    const changes = this.changes;
    const layout = this.layout;
    const rowsOnDevice = this.differences();
    const recoveryId = this.device?.id;
    const displayed = Y.encodeStateAsUpdate(this.doc);
    const positions = new Map([...sheetStates(this.doc)].map(([id, state]) => [id, axes(state)]));
    return {
      id: this.instanceId,
      holdsMirror: !!this.mirror,
      records: this.refused?.records,
      // The database may also contain updates another tab published since
      // this reader opened. Only the cleanup check sees this union. The two
      // sheets in the copy are still built and verified independently.
      state: this.device ? Y.mergeUpdates([this.device.state, displayed]) : displayed,
      included: (snapshot?: Snapshot) => {
        if (
          this.changes !== changes ||
          this.layout !== layout ||
          this.doc.store.pendingStructs ||
          this.doc.store.pendingDs ||
          this.skippedUpdates
        )
          return false;
        const copy = snapshot as unknown as IWorkbookData | undefined;
        if (recoveryId && rowsOnDevice?.length) {
          if (!copy?.sheetOrder.includes(recoveryId)) return false;
          const saved = copy.sheets[recoveryId]?.cellData;
          if (
            !rowsOnDevice.every((row, i) =>
              row.every((v, j) => sameCell(saved?.[i + 1]?.[j], { v, t: 1 })),
            )
          )
            return false;
        }
        for (const [id, state] of sheetStates(this.doc)) {
          // A sheet's cells stay in the log for undo, even after a saved
          // deletion. Unplaced imports have never had a saved tab.
          if (this.recordedSheets.has(id) && !this.openedSheets.has(id)) continue;
          // A direct acknowledgement without a separate workbook can only
          // refer to the layout that was actually opened.
          if (!copy) {
            if (!this.openedSheets.has(id)) return false;
            continue;
          }
          if (!copy.sheetOrder.includes(id) || !Object.hasOwn(copy.sheets, id)) return false;
          const { rowIds, colIds } = positions.get(id) as Axes;
          const rows = axisIndex(rowIds);
          const cols = axisIndex(colIds);
          for (const [key, stored] of cells(state)) {
            const [r, c] = key.split("|");
            const row = rows.get(r as string);
            const col = cols.get(c as string);
            if (
              row === undefined ||
              col === undefined ||
              !sameCell(
                copy.sheets[id]?.cellData?.[row]?.[col],
                decodeCell(stored, copy, positions),
              )
            )
              return false;
          }
        }
        return true;
      },
    };
  }
  private confirmedVector = "AA==";
  /** Counts what the document takes in, so a flush with nothing new does not write it out again. */
  private changes = 0;
  private mirrored = -1;
  private retired: Error | undefined;
  private currentUntil = 0;
  /**
   * Updates appended since the last currency check that started after them. A deletion
   * elsewhere can land between a check (or its cached answer) and the PUT, and the server
   * then recreates the deleted workbook's containers around the update (sst-47g8).
   */
  private readonly unverified = new Set<string>();
  private readonly appending = new Set<Promise<unknown>>();
  private verifyTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Members this client has APPLIED to its doc, by URL: the only ones it may fold. Its own
   * appends came from the doc, so they count as soon as they are stored. y-solid reads every
   * new member of a sync before it applies any of them, so a member read but not yet applied
   * waits in {@link readPending} until its load or sync has integrated it.
   */
  private readonly readMembers = new Set<string>();
  private readonly readPending = new Set<string>();
  /** Set when a listed member was gone by the time it was read (compacted elsewhere). */
  private vanished = false;
  private compaction: Promise<void> | undefined;
  /**
   * Members (besides the seed) in the document at open that start a compaction (sst-kenb).
   * While the workbook is open it takes twice as many new ones, because everyone else with it
   * open then downloads the merged member.
   */
  static compactAfter = 100;
  /** How many members there were after the last compaction, or the last attempt at one. */
  private compactedAt = 0;
  private readonly retireListeners = new Set<() => void>();
  private readonly skipListeners = new Set<(skipped: number) => void>();
  private readonly storedListeners = new Set<(revision: string) => void>();
  /** Members this client has written, read or given up on: a glance looks for any other. */
  private readonly met = new Set<string>();
  private glancing = false;
  private listing: string[] | undefined;
  private listingWait = 0;
  private busyUntil = 0;
  localMirrorUnavailable = false;
  /** A view-only workbook shows edits made here earlier that never reached its owner's pod. */
  unsent = false;
  /** The grant covers new work, once this device's earlier edits are safe. */
  canEditAfterCopy = false;
  /** Log members that could not be read or decoded and were skipped. Non-blocking. */
  skippedUpdates = 0;
  private skipCause: Error | undefined;
  private readonly presence = new AbortController();

  /** Only a readable cell log identifies a room. Never join for a snapshot alone.
   * A fresh grid must establish access again after a refusal or replacement. */
  get presenceLog() {
    const { signal } = this.presence;
    if (signal.aborted || !sheetStates(this.doc).size) return undefined;
    return { container: this.container, signal };
  }

  readOnly: boolean;

  constructor(
    readonly container: string,
    private readonly fetch: typeof globalThis.fetch,
    readOnly: boolean,
    store = new SolidUpdateStore({ container, fetch }),
    private readonly webId?: string,
    private readonly instance?: {
      workbook: string;
      currency(): Promise<WorkbookCurrency>;
      /** The workbook belongs to someone else: its own folder is never this client's to remove. */
      foreign?: boolean;
      separate?: boolean;
    },
  ) {
    this.container = store.container;
    this.readOnly = readOnly;
    // Defence in depth: even a stray local transaction cannot write as a viewer.
    const append = store.appendUpdate.bind(store);
    store.appendUpdate = async (update) => {
      if (this.retired) throw this.retired;
      if (this.writeRefusal) throw this.writeRefusal;
      if (this.readOnly) throw new Error("This spreadsheet is view only");
      // A restore elsewhere replaces the instance id and retires this log: never
      // keep appending to it. The result is cached briefly to bound the extra reads.
      if (Date.now() >= this.currentUntil) await this.checkCurrent();
      if (this.retired) throw this.retired;
      if (this.writeRefusal) throw this.writeRefusal;
      if (this.readOnly) throw new Error("This spreadsheet is view only");
      const appended = append(update);
      this.appending.add(appended);
      try {
        const result = await appended;
        this.countReceived(update);
        this.met.add(result.url);
        this.readMembers.add(result.url);
        if (this.instance) {
          this.unverified.add(result.url);
          this.verifyLater();
        }
        return result;
      } catch (error) {
        if (
          error instanceof SolidStoreError &&
          error.operation === "appendUpdate" &&
          error.reason === "status" &&
          permanentWriteRefusal(error.status)
        )
          this.refuse(error);
        throw error;
      } finally {
        this.appending.delete(appended);
      }
    };
    // One oversized, forbidden or otherwise permanently unreadable member must not make
    // the whole workbook unopenable. Skip it (the store keeps its size caps) and open
    // from the snapshot plus the readable updates. Transient failures still propagate.
    const read = store.readUpdate.bind(store);
    // The initial list omits null results, so the next sync can ask for the
    // same blocked file again. Reopening checks its permissions afresh.
    const unreadable = new Set<string>();
    store.readUpdate = async (url) => {
      if (unreadable.has(url)) return null;
      try {
        const update = await read(url);
        if (update && this.localChanges && !this.writeRefusal) {
          // A cell may have changed while this member was downloading.
          // Wait for the appends already in flight. A transient failure
          // leaves the member available for the next pull.
          await this.provider.flush();
          if (this.failure && !this.writeRefusal) throw this.failure;
        }
        // y-solid answers null for 404/410: a member listed and then deleted. Compaction
        // writes its merged member before deleting, so another listing will find it.
        if (update === null) this.vanished = true;
        else this.readPending.add(url);
        this.met.add(url);
        return update;
      } catch (error) {
        if (!permanentReadFailure(error)) throw error;
        unreadable.add(url);
        this.met.add(url);
        this.skipped(error as Error);
        return null;
      }
    };
    // A viewer may be able to read workbook.json but not the log (per-resource sharing
    // where collab/ does not inherit the read grant). Show that viewer the snapshot alone,
    // exactly like a workbook with no log yet, instead of failing the open.
    const listUpdates = store.listUpdateUrls.bind(store);
    store.listUpdateUrls = async (options) => {
      try {
        if (this.listRefusal) throw this.listRefusal;
        const result = await listUpdates(options);
        this.readStatus("listing", true);
        return result;
      } catch (error) {
        this.readStatus("listing", false);
        if (listingRefused(error)) {
          this.presence.abort();
          if (error.status === 403) {
            this.listRefusal = error;
            if (!this.readOnly) this.refuse(error, true);
          }
          if (this.readOnly) return [];
        }
        throw error;
      }
    };
    this.provider = new SolidPersistence({ doc: this.doc, store });
    // A tab can be added and removed here before its first save. Receiving
    // another editor's cells, from the log or a mirror, says nothing about tabs.
    sheetStates(this.doc).observe(({ keysChanged }, transaction) => {
      if (transaction.local) for (const id of keysChanged) this.addedHere.add(id);
    });
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      this.changes++;
      if (!this.opening && origin === this.provider) this.countReceived(update);
      if (origin !== this.provider && this.instance?.foreign && this.instance.separate)
        this.localChanges = true;
      // Shared editors write to their mirror in one direction only. A fold
      // of its IndexedDB rows may read another tab's still-private changes.
      if (this.mirror && this.mirror.doc !== this.doc && !this.writeRefusal)
        this.mirror._storeUpdate(update, origin);
      // A half-typed value is put in the grid just after the refusal.
      if (this.writeRefusal && this.device && origin !== this.provider) {
        this.device.state = Y.mergeUpdates([this.device.state, update]);
        this.mirror?._storeUpdate(update, origin);
        this.keepUntidied();
      }
      // A cell can still be in the editor when the file first reports
      // read-only access. Its final local transaction also needs protection.
      if (this.readOnly && origin !== this.provider) this.keepCells();
      if (this.unwatch && origin === this.provider) this.busyUntil = Date.now() + THERE_FOR_MS;
    });
    this.provider.on("error", (error) => {
      // A corrupt member is skipped by y-solid; it is a warning, not an append failure.
      if (error instanceof CorruptUpdateError) {
        this.skipped(error);
        return;
      }
      this.failure = error;
      ++this.failureVersion;
    });
  }

  private readStatus(part: "file" | "listing" | "cells" | "skipped", current: boolean) {
    const wasCurrent = this.interrupted.size === 0;
    if (current) this.interrupted.delete(part);
    else this.interrupted.add(part);
    const nowCurrent = this.interrupted.size === 0;
    if (wasCurrent !== nowCurrent) for (const listener of this.readListeners) listener(nowCurrent);
  }

  /** Whether this reader is still receiving all parts of the workbook. */
  onReadStatus(listener: (current: boolean) => void) {
    this.readListeners.add(listener);
    listener(!this.interrupted.size);
    return () => void this.readListeners.delete(listener);
  }

  private skipped(cause: Error) {
    this.readStatus("skipped", false);
    this.presence.abort();
    ++this.skippedUpdates;
    this.skipCause ??= cause;
    for (const listener of this.skipListeners) listener(this.skippedUpdates);
  }

  /** Somebody who may still read goes on seeing what others write. */
  private refuse(error: Error, reading = false) {
    if (reading) {
      this.readRefusal = error;
      this.unwatch?.();
      this.unwatch = undefined;
    }
    if (this.writeRefusal) return;
    this.writeRefusal = error;
    this.presence.abort();
    this.keepOwn();
    for (const listener of this.refusedListeners) listener();
    this.keepCells();
  }

  private cellKey: string | undefined;

  /** A later write to the same cell in another tab can replace its value
   * in the shared device mirror. These rows never enter a live document. */
  private keepCells() {
    if (!this.localChanges || !this.mirror) return;
    const entries = localCells(this.doc, this.layout, this.received);
    if (!entries.length) return;
    this.cellKey ??= CELL_COPY + crypto.randomUUID();
    void this.mirror.set(this.cellKey, JSON.stringify(entries)).catch(() => {
      // The held workbook still contains the cells if the device is full.
      this.localMirrorUnavailable = true;
    });
  }

  /**
   * What others write from now on can replace, in the grid, a word that was never sent. Keep this
   * person's own state apart from it, here for a copy and on the device for the next opening.
   */
  private keepOwn() {
    // Losing the right to read as well must not replace what was kept before others wrote.
    if (this.device) return;
    this.device = {
      id: crypto.randomUUID(),
      state: Y.encodeStateAsUpdate(this.doc),
      layout: this.layout,
    };
    if (this.mirror) this.doc.off("update", this.mirror._storeUpdate);
    this.keepUntidied();
  }

  /** Tidying the device's copy would write the whole document to it, others' values included. */
  private keepUntidied() {
    clearTimeout(this.mirror?._storeTimeoutId);
  }

  /** Only called after an explicit transition back to Write. Keep any failed
   * append pending so the next flush repairs the log with the entire state. */
  resumeWriting() {
    if (this.stopped || (!this.writeRefusal && !this.listRefusal)) return;
    this.readOnly = false;
    this.writeRefusal = undefined;
    this.readRefusal = undefined;
    this.listRefusal = undefined;
    this.currentUntil = 0;
    if (this.device && this.mirror) {
      this.mirror._storeUpdate(Y.encodeStateAsUpdate(this.doc), this.provider);
      this.doc.on("update", this.mirror._storeUpdate);
    }
    this.device = undefined;
    this.rewatch?.();
  }

  /** Access was refused while the spreadsheet was open. Keep the document for a copy. */
  onRefused(listener: () => void) {
    this.refusedListeners.add(listener);
    return () => void this.refusedListeners.delete(listener);
  }

  /** Called when members are skipped after open, with the running total. */
  onSkipped(listener: (skipped: number) => void) {
    this.skipListeners.add(listener);
    return () => void this.skipListeners.delete(listener);
  }

  /** Called once when the workbook was deleted or restored under another instance id. */
  onRetired(listener: () => void) {
    this.retireListeners.add(listener);
    return () => void this.retireListeners.delete(listener);
  }

  /** Called with its validator when workbook.json was saved again, here or elsewhere. */
  onStored(listener: (revision: string) => void) {
    this.storedListeners.add(listener);
    return () => void this.storedListeners.delete(listener);
  }

  /** The currency check read a workbook.json it had not seen. */
  stored(revision: string) {
    for (const listener of this.storedListeners) listener(revision);
  }

  /**
   * Merge another save of this workbook into this screen's snapshot (see `mergeSnapshots`).
   * Undefined when it can't be done without losing something, so the person has to choose.
   */
  merge(base: Snapshot, mine: Snapshot, theirs: Snapshot): MergedSnapshot | undefined {
    if (this.retired) return undefined;
    const live = !this.stopped;
    const saved = savedVector(theirs);
    // Their cells must already be here, or saving this screen would take them out again.
    if (live && !covers(Y.decodeStateVector(Y.encodeStateVector(this.doc)), saved))
      return undefined;
    const before = savedVector(base);
    return mergeSnapshots(
      { base, mine, theirs, live, axesOf: (snapshot, id) => this.axesOf(snapshot, id) },
      covers(before, saved),
    );
  }

  private axesOf(snapshot: Snapshot, id: string): Axes | undefined {
    const state = sheetStates(this.doc).get(id);
    return state && snapshotAxes(snapshot, id, state);
  }

  get isRetired() {
    return this.retired !== undefined;
  }

  /**
   * Re-check currency once the cached answer expires, so an append that raced a deletion
   * elsewhere is noticed (and cleaned up) within about one cache period, not at the next
   * edit or poll. One timer covers a burst of appends.
   */
  private verifyLater() {
    if (this.verifyTimer !== undefined || this.stopped) return;
    this.verifyTimer = setTimeout(
      () => void this.verifyAppends(),
      Math.max(0, this.currentUntil - Date.now()),
    );
  }

  private async verifyAppends() {
    this.verifyTimer = undefined;
    if (this.stopped || !this.unverified.size) return;
    this.currentUntil = 0;
    await this.checkCurrent();
  }

  /**
   * The workbook was deleted (or restored under another instance) while this client
   * appended: remove what it wrote since its last confirmed check, then the log, collab/
   * and workbook containers the server may have recreated around those writes (for a
   * replaced workbook, the log folder alone). A container DELETE fails while anything else is in it,
   * so a workbook that still holds other resources is never touched. Best effort.
   */
  private async removeOrphans(containers: boolean) {
    await Promise.allSettled([...this.appending]);
    const written = [...this.unverified];
    this.unverified.clear();
    if (!written.length || !this.instance) return;
    const remove = async (url: string) => {
      const response = await this.fetch(url, { method: "DELETE", redirect: "manual" });
      return response.ok || response.status === 404 || response.status === 410;
    };
    for (const url of written) await remove(url);
    // A replaced workbook still exists: only the superseded log folder goes, and only
    // when empty (a peer's append may have recreated it after the discard).
    if (!containers) {
      await remove(this.container);
      return;
    }
    const workbook = new URL(this.instance.workbook).href;
    const chain: string[] = [];
    for (let url = this.container; url.startsWith(workbook); url = new URL("../", url).href) {
      if (url === workbook && this.instance.foreign) break;
      chain.push(url);
      if (url === workbook) break;
    }
    for (const url of chain) if (!(await remove(url))) return;
  }

  /** Currency check for live traffic. Transient read failures never retire the log. */
  private async checkCurrent() {
    try {
      await this.assertCurrent();
      this.readStatus("file", true);
    } catch (error) {
      this.readStatus("file", false);
      if (this.retired && error === this.retired) return;
      // isCurrent could not be answered: keep working, a later check will decide.
    }
  }

  /**
   * Record the members read since the last pull as applied, unless an integration (or any
   * other) failure was reported meanwhile: y-solid then keeps them for a retry, and a
   * member that may not be in the doc must never be folded.
   */
  private promoteReads(failureVersion: number) {
    if (this.failureVersion === failureVersion)
      for (const url of this.readPending) this.readMembers.add(url);
    this.readPending.clear();
  }

  /**
   * One y-solid sync. Only load() (before compaction can start) and the serial `syncing`
   * chain call it, so two pulls never overlap and the pending reads are this pull's own.
   */
  private async pull() {
    const failureVersion = this.failureVersion;
    this.readPending.clear();
    try {
      await this.provider.sync();
      this.readStatus("cells", failureVersion === this.failureVersion);
    } catch (error) {
      this.readStatus("cells", false);
      throw error;
    }
    this.promoteReads(failureVersion);
  }

  /** Read the log again when a listed member vanished during the last read (once). */
  private async rereadIfVanished() {
    if (!this.vanished) return;
    this.vanished = false;
    await this.pull();
  }

  private requireOpen() {
    if (this.stopped) throw new Error("Spreadsheet closed");
  }

  async open(snapshot: Snapshot) {
    this.requireOpen();
    if (typeof snapshot.id === "string") this.instanceId = snapshot.id;
    this.savedLayout(snapshot);
    // Sign-out can happen before the initial read or Web Lock resolves. Register
    // now so it can stop the open and wait for any local transactions to settle.
    if (this.webId) this.closed = registerOpenCopy(this.webId, () => this.destroy());
    this.opening = this.load(snapshot).then(async () => {
      if (this.webId && this.instance && this.instanceId)
        this.earlierCopy = await earlierCopy(
          this.webId,
          this.instance.workbook,
          this.instanceId,
        ).catch(() => undefined);
    });
    try {
      await this.opening;
      this.requireOpen();
      this.opening = undefined;
    } catch (error) {
      await this.destroy();
      throw error;
    }
    if (this.compactable(WorkbookCollaboration.compactAfter)) {
      // Compaction heads the sync chain (nothing has queued on it before open), so no sync
      // can read a member that compaction then counts as merged before it is applied. The
      // chain waits only for the merged member: the deletes run beside later syncs.
      const merged = this.syncing.then(() => this.compact());
      this.syncing = merged;
      this.compaction = merged.then((result) => result?.deletes).catch(() => {});
    }
  }

  private foldable() {
    return [...this.readMembers].filter((url) => url !== this.seedUrl);
  }

  private compactable(after: number) {
    // Compaction deletes log members: in someone else's workbook that is left to its owner.
    if (this.readOnly || this.instance?.foreign) return false;
    return this.foldable().length - this.compactedAt >= after;
  }

  /**
   * Compact again while the workbook is open, or a log grows for as long as the owner stays.
   * This is part of a sync, so it is in the `syncing` chain like the compaction at open, and
   * other screens are as safe: one that listed the members before they were deleted finds them
   * gone, and lists again for the merged one, which was written first.
   */
  private async compactOpen() {
    if (!this.compactable(2 * WorkbookCollaboration.compactAfter)) return;
    const earlier = this.compaction;
    const result = await this.compact().catch(() => undefined);
    const deletes = result?.deletes.catch(() => {});
    this.compaction = Promise.all([earlier, deletes]).then(() => {});
  }

  private async load(snapshot: Snapshot) {
    await this.provider.whenSynced;
    this.requireOpen();
    this.promoteReads(0);
    if (this.failure) throw this.failure;
    // A compaction elsewhere deleted members between this client's listing and its
    // reads: without the merged member the doc may lack cells, or even every sheet.
    await this.rereadIfVanished();
    if (this.failure) throw this.failure;
    if (sheetStates(this.doc).size) {
      await this.openMirror(snapshot);
      return;
    }
    // Nothing readable survived: fail closed rather than seed beside a damaged log.
    if (this.skipCause) throw this.skipCause;
    if (this.readOnly) {
      // Legacy view-only workbooks render their snapshot without creating a log.
      await this.showUnsent(snapshot);
      return;
    }
    const seed = new Y.Doc();
    try {
      seed.transact(() => seedSheets(seed, snapshot), SEED_ORIGIN);
      // All empty-log openers race on one immutable resource. Losing seeds
      // never enter their live docs, so random row IDs cannot duplicate rows.
      const seedUrl = new URL("seed", this.container).href;
      const seedStore = new SolidUpdateStore({
        container: this.container,
        fetch: (_input, init) => this.fetch(seedUrl, init),
      });
      await this.assertCurrent();
      this.requireOpen();
      try {
        await seedStore.appendUpdate(Y.encodeStateAsUpdate(seed));
      } catch (error) {
        // Only an existing canonical seed resolves a create race. Other
        // failures (including rejected redirects) remain visible to the caller.
        const winner = await this.provider.store.readUpdate(seedUrl);
        if (!winner) throw error;
      }
      await this.pull();
      if (this.failure) throw this.failure;
      if (!sheetStates(this.doc).size)
        throw this.skipCause ?? new Error("Couldn't load spreadsheet collaboration");
    } finally {
      seed.destroy();
    }
    await this.openMirror(snapshot);
  }

  private get seedUrl() {
    return new URL("seed", this.container).href;
  }

  /**
   * Fold every member this client has applied into one merged member, written before the
   * folded ones are deleted, so a long-lived workbook opens with a handful of GETs rather
   * than one per edit (sst-kenb). The canonical seed stays: it arbitrates empty-log opens,
   * and an opener that lists before and reads after the deletes still finds a sheet state
   * (and re-reads the log for the merged member). It runs in the `syncing` chain and folds
   * only {@link readMembers}, which holds a member once its load or sync has applied it:
   * a member that was only read, or could not be read or integrated, is never deleted.
   *
   * It resolves once the merged member is written, with the deletes still running: a long
   * log would otherwise hold the first live sync behind one DELETE per folded member. The
   * folded set is fixed before the merged write and holds only applied members, which the
   * provider already knows, so a sync beside the deletes never reads one of them again.
   */
  private async compact(): Promise<{ deletes: Promise<void> } | undefined> {
    // Refused or too large, it is not tried again until as many more have come.
    this.compactedAt = this.foldable().length;
    await this.provider.flush();
    const { pendingStructs, pendingDs } = this.doc.store;
    // A close right after open still compacts (destroy awaits this before it tears the
    // provider down); a retired log or an unrepaired failure never does (sst-797f).
    if (this.retired || this.failure || this.skippedUpdates) return;
    if (pendingStructs || pendingDs) return;
    const folded = this.foldable();
    if (Y.encodeStateAsUpdate(this.doc).byteLength > COMPACT_MAX_BYTES) return;
    // Write the merged member through the provider so it joins the provider's known
    // members and the next sync does not download it again (sst-797f). Every folded member
    // is already in the doc, so the full state is a superset of each one deleted after it.
    const { url } = await this.provider.persistFullState();
    for (const member of folded) this.readMembers.delete(member);
    this.readMembers.add(url);
    this.compactedAt = 1;
    // Wrapped: an async function returning the promise itself would wait for it.
    return { deletes: this.deleteFolded(folded) };
  }

  /**
   * Delete folded members a few at a time. The first failure stops further deletes (a
   * refused DELETE would refuse every one): what is left stays in the log, still covered by
   * the merged member, for the next compaction.
   */
  private async deleteFolded(folded: string[]) {
    const queue = [...folded];
    let failed: unknown;
    const worker = async () => {
      for (let member = queue.shift(); member !== undefined && failed === undefined; ) {
        try {
          await this.provider.store.deleteUpdate(member);
        } catch (error) {
          failed ??= error;
        }
        member = queue.shift();
      }
    };
    await Promise.all(Array.from({ length: COMPACT_DELETES_AT_ONCE }, worker));
    if (failed !== undefined) throw failed;
  }

  /** Someone who could edit this workbook before may have edits here that it now refuses. */
  private async showUnsent(snapshot: Snapshot, confirmed?: Uint8Array) {
    if (!this.webId || !this.instance || typeof snapshot.id !== "string") return;
    const local = await showUnsentEdits(
      this.webId,
      this.instance.workbook,
      snapshot.id,
      // An owner's view-only read must show the pod log. Keep their pending
      // cells separate for the explicit copy, even when access has changed.
      this.instance.foreign && !this.instance.separate ? this.doc : undefined,
      // As if read from the log, so nothing tries to send them.
      this.provider,
      this.skippedUpdates ? undefined : confirmed,
      (copy) => this.missingTabs(copy),
    );
    if (local) {
      if (Object.prototype.toString.call(local.previous) === "[object ArrayBuffer]") {
        try {
          this.countReceived(new Uint8Array(local.previous as ArrayBuffer));
        } catch {
          // A damaged acknowledgement must not hide a recoverable import.
        }
      }
      this.recover(snapshot, local);
    }
  }

  private recover(
    snapshot: Snapshot,
    local: {
      state: Uint8Array;
      missing?: Set<string> | undefined;
      refused: Awaited<ReturnType<typeof cellCopies>>;
    },
  ) {
    this.unsent = true;
    this.refused = local.refused;
    this.device = { id: crypto.randomUUID(), state: local.state, layout: snapshot };
    if (!local.missing?.size) return;
    // A sheet with no place in the file still needs its own cells for recovery.
    if (this.instance?.foreign && (this.instance.separate || local.refused.cells.length)) {
      const localDoc = new Y.Doc();
      Y.applyUpdate(localDoc, local.state);
      for (const id of local.missing) {
        const state = sheetStates(localDoc).get(id);
        if (state && !sheetStates(this.doc).has(id))
          this.doc.transact(() => sheetStates(this.doc).set(id, state.clone()), this.provider);
      }
      localDoc.destroy();
    }
    this.recoveredTabs = local.missing;
    const displayed = this.viewLayout(snapshot);
    if (displayed !== snapshot) this.recoveredSnapshot = displayed;
  }

  /** Keep unplaced imports on screen as new layouts arrive. Never add them to the file. */
  viewLayout(snapshot: Snapshot): Snapshot {
    this.savedLayout(snapshot);
    if (!this.recoveredTabs) return snapshot;
    const book = snapshot as unknown as IWorkbookData;
    const sheets = { ...book.sheets };
    const sheetOrder = [...book.sheetOrder];
    const names = new Set(Object.values(sheets).map((sheet) => sheet.name?.toLowerCase()));
    let number = 1;
    for (const [id, state] of sheetStates(this.doc)) {
      if (!this.recoveredTabs.has(id) || this.recordedSheets.has(id) || id in sheets) continue;
      const { rowIds, colIds } = axes(state);
      let name = `Recovered sheet ${number++}`;
      while (names.has(name.toLowerCase())) name = `Recovered sheet ${number++}`;
      sheetOrder.push(id);
      sheets[id] = { id, name, rowCount: rowIds.length, columnCount: colIds.length, cellData: {} };
    }
    return sheetOrder.length > book.sheetOrder.length
      ? ({ ...snapshot, sheets, sheetOrder } as unknown as Snapshot)
      : snapshot;
  }

  private async openMirror(snapshot: Snapshot) {
    this.requireOpen();
    let changes = this.changes;
    this.confirmedVector = checkpoint(this.doc).stateVector;
    this.received = Y.decodeStateVector(Y.encodeStateVector(this.doc));
    // A viewer can only see this account's local edits.
    if (this.readOnly) return this.showUnsent(snapshot, Y.encodeStateAsUpdate(this.doc));
    if (!this.webId) return;
    if (typeof indexedDB === "undefined") {
      this.localMirrorUnavailable = true;
      return;
    }
    const workbook = this.instance?.workbook ?? new URL("../", this.container).href;
    const instanceId = snapshot.id;
    if (typeof instanceId !== "string" || !instanceId)
      throw new Error("Missing workbook instance identity");
    const name = workbookMirrorName(this.webId, workbook, instanceId);
    // Signing out closes this workbook before it looks at the copies on the device.
    const namespace = workbookMirrorName(this.webId, workbook);
    let confirmed: Uint8Array;
    try {
      const release = await holdCopy(namespace, () => {
        if (!this.mirror || this.mirrored !== this.changes || this.stopped) return false;
        this.detachMirror(this.mirror);
        return true;
      }).catch((error: unknown) => {
        throw new LocalMirrorError(name, error);
      });
      const unregister = this.closed;
      this.closed = () => {
        unregister();
        release();
      };
      this.requireOpen();
      await prepareLocalMirror(namespace, name, workbookInstances(this.webId, workbook));
      this.requireOpen();
      if (this.instance?.foreign && this.instance.separate) {
        // Inspect the local rows *before* writing anything from the log to
        // them. Never attach this database to the document that can publish.
        // Even a later compaction in another tab cannot replay an edit here.
        const mirror = await openLocalMirror(name, new Y.Doc());
        this.mirror = mirror;
        this.followRemoval(mirror, await mirror._db);
        this.requireOpen();
        const state = Y.encodeStateAsUpdate(this.doc);
        const missing = this.missingTabs(mirror.doc);
        const refused = await cellCopies(mirror);
        if (
          missing.size ||
          refused.cells.length ||
          (await hasUnconfirmedLocalState(mirror, async () => state, state))
        ) {
          this.readOnly = true;
          this.canEditAfterCopy = true;
          this.recover(snapshot, { state: Y.encodeStateAsUpdate(mirror.doc), missing, refused });
          this.mirror = undefined;
          await mirror.destroy();
          release();
          return;
        }
        // Store the common base. The update listener records later deltas.
        Y.applyUpdate(mirror.doc, state, this.provider);
        await this.mark(mirror, state, changes);
        return;
      }
      // A shared pod may only reveal the loss of Write on the first append.
      // Attaching the owner's log would already write its winning cells into
      // the local mirror. Keep that mirror separate until the retry succeeds.
      if (this.instance?.foreign) {
        const pending = await showUnsentEdits(
          this.webId,
          workbook,
          instanceId,
          this.doc,
          this.provider,
        );
        if (pending !== false && pending.refused.cells.length) {
          this.readOnly = true;
          this.canEditAfterCopy = true;
          this.recover(snapshot, pending);
          release();
          return;
        }
        if (pending && this.changes !== changes) {
          changes = this.changes;
          await this.persistFullState();
          await this.assertCurrent();
        }
        this.requireOpen();
      }
      const opened = await openLocalMirrorWithState(name, this.doc);
      confirmed = opened.state;
      this.mirror = opened.mirror;
      this.followRemoval(this.mirror, await this.mirror._db);
      this.requireOpen();
    } catch (error) {
      if (!(error instanceof LocalMirrorError)) throw error;
      this.mirror = undefined;
      this.localMirrorUnavailable = true;
      return;
    }
    // An edit made while preparing the mirror is part of its opening state,
    // but not necessarily part of the log we read.
    const pending =
      this.changes !== changes ||
      (!this.missingTabs(this.doc).size &&
        (await hasUnconfirmedLocalState(this.mirror, async () => confirmed, confirmed)));
    this.requireOpen();
    if (pending) {
      // The mirror may include edits whose earlier append failed before teardown.
      await this.persistFullState();
    } else if (this.changes === changes) await this.mark(this.mirror, confirmed, changes);
    await this.flush();
  }

  /** Note on this device what the pod is known to have. */
  private async mark(mirror: IndexeddbPersistence, state: Uint8Array, changes: number) {
    // Sign-out must retain the cells until the layout has a place for them.
    if (this.missingTabs(this.doc).size) return;
    await mirror.set("confirmed", Uint8Array.from(state).buffer);
    this.mirrored = changes;
  }

  /**
   * Another tab may delete the copy (Clear saved copies, a sign-out), which closes it here.
   * Writing to it would then throw inside the edit, before the edit reaches the pod.
   */
  private followRemoval(mirror: IndexeddbPersistence, database: IDBDatabase) {
    database.addEventListener("versionchange", () => this.detachMirror(mirror));
  }

  private detachMirror(mirror: IndexeddbPersistence) {
    if (this.mirror !== mirror) return;
    this.mirror = undefined;
    this.localMirrorUnavailable = true;
    void mirror.destroy().catch(() => {});
  }

  checkpoint() {
    const { sheets } = checkpoint(this.doc);
    const layoutSheets = Object.keys(sheets).filter(
      (id) => this.recordedSheets.has(id) || this.addedHere.has(id),
    );
    return { sheets, layoutSheets, stateVector: this.confirmedVector };
  }

  /** What a snapshot says of the log, brought up to what has been sent since it was taken. */
  stamp(snapshot: Snapshot): Snapshot {
    // A final save can be waiting on a log the editor has already closed.
    if (this.writeRefusal) throw this.writeRefusal;
    const { collaboration } = snapshot;
    if (!collaboration) return snapshot;
    const sent = { ...(collaboration as object), stateVector: this.confirmedVector };
    const next = { ...snapshot, collaboration: sent };
    return covers(savedVector(next), savedVector(snapshot)) ? next : snapshot;
  }

  private async checkUploads() {
    if (this.retired) throw this.retired;
    if (this.readRefusal) throw this.readRefusal;
    // Checks can overlap. Each successful answer covers exactly the appends
    // that finished before its request, even if another check finished first.
    const uploaded = [...this.unverified];
    const currency = await this.instance?.currency().catch((error: unknown) => {
      if (error instanceof SheetStorageError && error.status === 403) this.refuse(error, true);
      throw error;
    });
    // Another check (an append beside a sync) may have retired the log meanwhile: retire
    // once, so listeners fire once (sst-yb8x D5).
    if (this.retired) throw this.retired;
    if (currency === "current") {
      for (const url of uploaded) this.unverified.delete(url);
      this.currentUntil = Date.now() + CURRENCY_TTL_MS;
    }
    return currency;
  }

  private async assertCurrent() {
    const currency = await this.checkUploads();
    if (currency !== "current" && this.instance) {
      if (this.retired) throw this.retired;
      this.retired = new Error("This spreadsheet was deleted or replaced");
      this.presence.abort();
      this.stopped = true;
      this.unwatch?.();
      clearTimeout(this.verifyTimer);
      this.verifyTimer = undefined;
      this.provider.destroy();
      const mirror = this.mirror;
      this.mirror = undefined;
      try {
        // Deleted or replaced, appends made inside the currency cache period are orphans:
        // a replaced log is discarded, so they must not outlive (or recreate) it (M5).
        await this.removeOrphans(currency === "missing").catch(() => {});
        if (mirror && this.webId) {
          await mirror.destroy();
          await retireLocalMirror(
            workbookMirrorName(this.webId, this.instance.workbook),
            mirror.name,
            workbookInstances(this.webId, this.instance.workbook),
          );
        }
      } finally {
        this.doc.destroy();
        this.closed();
        for (const listener of this.retireListeners) listener();
      }
      throw this.retired;
    }
  }

  private async persistFullState() {
    await this.assertCurrent();
    return this.provider.persistFullState();
  }

  /** A file read can reveal the change in access before any log request does.
   * Lock first. Even an interrupted pull must let the file reach the reader. */
  async followReadOnly() {
    this.readOnly = true;
    if (this.localChanges) this.refuse(new Error("This spreadsheet is view only"));
    try {
      await this.sync(true);
    } catch {
      this.readStatus("cells", false);
    }
  }

  /** A refresh of the view needs only the read half of sync, even after an append failed. */
  sync(viewing = false) {
    this.syncing = this.syncing
      .catch(() => {})
      .then(async () => {
        if (this.stopped) return;
        // Focus, reconnect, push and the 30-second poll all land here: notice a restore
        // elsewhere before reading from, or flushing into, the retired log.
        await this.checkCurrent();
        if (this.stopped) return;
        if (this.readRefusal) throw this.readRefusal;
        // A failed offline append is repaired, or its words kept on refusal,
        // before another writer can replace the same cell in the local mirror.
        if (this.localChanges && this.failure && !viewing && !this.readOnly && !this.writeRefusal)
          await this.flush();
        await this.pull();
        await this.rereadIfVanished();
        // A prior native replay may have failed after Yjs accepted its update.
        // Reconcile that live state again even when the log has no new members.
        this.doc.transact(() => {}, this.provider);
        if (viewing) return;
        if (this.writeRefusal) throw this.writeRefusal;
        if (this.readOnly) return;
        await this.flush();
        await this.compactOpen();
      });
    return this.syncing;
  }

  /**
   * Ask whether anyone else has saved anything, and read it if so. A sync goes through every
   * cell, where this is two requests: one has no body, and the other has none while the listing
   * is as it was, if the server can say so. A long listing that did change is asked for less often.
   */
  private async glance() {
    if (this.glancing) return;
    this.glancing = true;
    try {
      // Charts, widths and new sheets are in workbook.json, which this looks at.
      await this.checkCurrent();
      if (this.stopped || this.readRefusal) return;
      const listed = await this.provider.store.listUpdateUrls({ revalidate: true });
      this.listingWait = listed === this.listing ? 0 : listed.length * GLANCE_MS_PER_FILE;
      this.listing = listed;
      if (listed.some((url) => !this.met.has(url))) await this.sync();
    } catch {
      // The next glance asks again.
    } finally {
      this.glancing = false;
    }
  }

  async flush() {
    if (this.retired) throw this.retired;
    const mirror = this.mirror;
    const changes = this.changes;
    const confirmed =
      mirror && this.mirrored !== changes ? Y.encodeStateAsUpdate(this.doc) : undefined;
    const vector = checkpoint(this.doc).stateVector;
    await this.provider.flush();
    // A background append can retire this log (restored elsewhere) while it drains.
    if (this.retired) throw this.retired;
    // A listener may have locked the grid while the append was running.
    // It still failed, so a save cannot proceed to the workbook file.
    if (this.writeRefusal) throw this.writeRefusal;
    if (this.readOnly) return;
    if (this.failure) {
      // y-solid reports background append errors through events. Retain all
      // edits in the live doc and repair the log before acknowledging a save.
      const version = this.failureVersion;
      await this.persistFullState();
      // A later append can fail while this full-state write is in flight. Its
      // edits may postdate the encoded repair, so retain that failure for retry.
      if (this.failureVersion === version) this.failure = undefined;
    }
    // The old log can accept an upload after a restore elsewhere. Check the
    // workbook after the upload before allowing sign-out to discard its only copy.
    // Flush drains the upload. Its scheduled check (or close) retires a
    // replaced log, without tearing the grid down inside a save.
    if (confirmed && this.unverified.size && (await this.checkUploads()) !== "current") return;
    this.confirmedVector = vector;
    if (this.changes === changes) this.localChanges = false;
    if (confirmed && mirror && this.mirror === mirror) await this.mark(mirror, confirmed, changes);
  }

  watch(subscribe: (listener: (url: string) => void) => () => void) {
    this.rewatch = () => this.watch(subscribe);
    this.unwatch?.();
    const sync = () => void this.sync().catch(() => {});
    const change = (url: string) => {
      if (url === this.container || url.startsWith(this.container)) sync();
    };
    const unsubscribe = subscribe(change);
    const focus = () => sync();
    const visible = () => {
      if (document.visibilityState === "visible") sync();
      else void this.flush().catch(() => {});
    };
    const flush = () => void this.flush().catch(() => {});
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", visible);
    const attention = watchAttention();
    const poll = setInterval(visible, POLL_MS);
    let glanced = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      if (!attention.present()) return;
      if (now - glanced < Math.max(now < this.busyUntil ? 0 : GLANCE_MS, this.listingWait)) return;
      glanced = now;
      void this.glance();
    }, TOGETHER_GLANCE_MS);
    this.unwatch = () => {
      unsubscribe();
      clearInterval(timer);
      clearInterval(poll);
      attention.stop();
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", focus);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", visible);
    };
    // Cover notification setup gaps, including a first push connection.
    sync();
  }

  /** Called once the copy on this device is closed for good. */
  private closed = () => {};

  /** Every caller waits for the same teardown. */
  destroy(): Promise<void> {
    if (!this.closing) {
      if (this.stopped) return Promise.resolve();
      this.closing = this.close().finally(() => this.closed());
    }
    return this.closing;
  }

  private async close() {
    this.presence.abort();
    this.stopped = true;
    this.unwatch?.();
    clearTimeout(this.verifyTimer);
    this.verifyTimer = undefined;
    try {
      await this.opening?.catch(() => {});
      await this.syncing.catch(() => {});
      await this.compaction;
      // An incomplete open may have replayed an edit whose upload failed. Drain
      // writes already in flight without confirming the recovered state.
      if (this.opening || this.readOnly) await this.provider.flush();
      else await this.flush();
      // Appends from the last cache period are unconfirmed: one fresh check cleans up
      // after a deletion elsewhere before this client goes away.
      if (this.unverified.size) {
        this.currentUntil = 0;
        await this.checkCurrent();
      }
    } finally {
      this.provider.destroy();
      try {
        if (this.mirror) {
          try {
            // Reading the updates store waits for outstanding delta transactions.
            await hasUnconfirmedLocalState(this.mirror);
          } finally {
            await this.mirror.destroy();
          }
        }
      } finally {
        this.doc.destroy();
      }
    }
  }
}
