// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  type MediaEntry,
  type MediaListFile,
  MediaPrivacyError,
  type MediaRecord,
  type MediaRepository,
  type MediaSkip,
  mediaImportIndex,
  missingDetails,
  validateEntry,
} from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";
import { listFrom, newLists, worksForLists } from "../lib/list-files";
import { entryPatch } from "../lib/view";
import type { ListStore } from "./list-store";

interface PendingEdit {
  generation: number;
  id: string;
  patch: Partial<MediaEntry>;
  initial?: MediaEntry | undefined;
  removed?: boolean;
}
interface ListImportProgress {
  total: number;
  added: number;
  skipped: number;
  failed: string[];
}
export interface MediaImportJob {
  running: boolean;
  checking: boolean;
  total: number;
  processed: number;
  imported: number;
  skipped: number;
  failed: number;
  cancelled: boolean;
  lists?: ListImportProgress;
  error?: "incomplete-library" | "owner-only";
}
export interface MediaSnapshot {
  records: MediaRecord[];
  loading: boolean;
  error: boolean;
  incomplete: boolean;
  connectorDiscoveryUnavailable: boolean;
  saving: number;
  skipped: MediaSkip[];
  importJob: MediaImportJob | null;
}
/** Covers of items deleted since the page loaded: undo may still bring those items back. */
const deletedCovers = new Set<string>();
/**
 * An entry from before `added` was kept has only its last change to go by, which a save is about
 * to replace. So the save keeps it, and the entry stays where it was among the others.
 */
const keepAdded = (entry: MediaEntry, before: MediaRecord | undefined): MediaEntry =>
  entry.added || !before?.modified ? entry : { ...entry, added: before.modified };
/** Something new on the shelf says when it was put there, unless an import knows better. */
const dated = (entry: MediaEntry): MediaEntry => ({
  ...entry,
  added: entry.added ?? new Date().toISOString(),
});
/** Media intent queue: writes run in order against the last confirmed version. */
export class MediaStore {
  private baseline = new Map<string, MediaRecord>();
  private pending: PendingEdit[] = [];
  private listeners = new Set<() => void>();
  private snapshot: MediaSnapshot = {
    records: [],
    loading: true,
    error: false,
    incomplete: false,
    connectorDiscoveryUnavailable: false,
    saving: 0,
    skipped: [],
    importJob: null,
  };
  private generation = 0;
  private readGeneration = 0;
  private queue = Promise.resolve();
  private active = true;
  private importController: AbortController | undefined;
  private opening: Promise<MediaRepository> | undefined;
  /** Nothing is opened until the first load or save, so making a store asks the pod nothing. */
  constructor(
    private readonly open: () => Promise<MediaRepository>,
    /** The lists are read with the shelf, and kept by a store of their own. */
    private readonly lists?: Pick<ListStore, "reading">,
  ) {}
  private get repository(): Promise<MediaRepository> {
    this.opening ??= this.open();
    return this.opening;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  private publish(changes: Partial<MediaSnapshot> = {}) {
    if (!this.active) return;
    const records = new Map(this.baseline);
    for (const edit of this.pending) {
      const record = records.get(edit.id);
      if (edit.removed) records.delete(edit.id);
      else if (record) records.set(edit.id, { ...record, data: { ...record.data, ...edit.patch } });
      else if (edit.initial)
        records.set(edit.id, { id: edit.id, url: null, etag: null, data: edit.initial });
    }
    this.snapshot = {
      ...this.snapshot,
      ...changes,
      records: [...records.values()],
      saving: this.pending.length,
    };
    for (const listener of this.listeners) listener();
  }
  async load() {
    const generation = ++this.readGeneration;
    if (this.pending.length || this.importController) return;
    const listsRead = this.lists?.reading();
    try {
      const result = await (await this.repository).load();
      if (this.active) listsRead?.(result);
      if (
        !this.active ||
        generation !== this.readGeneration ||
        this.pending.length ||
        this.importController
      )
        return;
      const previousIds = new Map(
        Array.from(this.baseline.values(), (record) => [record.url ?? record.id, record.id]),
      );
      const records = new Map(
        result.records.map((record) => {
          const id = previousIds.get(record.url ?? record.id) ?? record.id;
          return [id, { ...record, id }];
        }),
      );
      const confirmedUrls = new Set(result.records.map((record) => record.url));
      const skippedUrls = new Set(result.skipped?.map((item) => item.url));
      if (result.incomplete || skippedUrls.size) {
        for (const record of this.baseline.values())
          if (
            record.unconfirmed &&
            !confirmedUrls.has(record.url) &&
            (result.incomplete || (record.url && skippedUrls.has(record.url)))
          )
            records.set(record.id, record);
      }
      this.baseline = records;
      this.publish({
        loading: false,
        error: false,
        incomplete: result.incomplete,
        connectorDiscoveryUnavailable: result.connectorDiscoveryUnavailable ?? false,
        skipped: result.skipped ?? [],
      });
    } catch (error) {
      if (generation === this.readGeneration) {
        if (
          error instanceof StorageError &&
          (error.code === "forbidden" || error.code === "unauthenticated")
        )
          this.baseline.clear();
        this.publish({ loading: false, error: true });
      }
    }
  }
  save(input: MediaEntry, existing?: MediaRecord, attempt?: object): Promise<MediaRecord> {
    // Only what is being changed here has to follow the model's advice.
    const checked = validateEntry(input, existing?.data ?? {});
    const data = existing ? checked : dated(checked);
    const patch = existing ? entryPatch(existing.data, data) : data;
    if (existing && !Object.keys(patch).length) return Promise.resolve(existing);
    const id = existing?.id ?? `new:${crypto.randomUUID()}`;
    const edit: PendingEdit = {
      id,
      generation: ++this.generation,
      patch,
      initial: existing ? undefined : data,
    };
    return this.enqueue(edit, async () => {
      const current = this.baseline.get(id);
      if (!current && !edit.initial) throw new Error("The original item could not be saved");
      const next = validateEntry(
        keepAdded({ ...current?.data, ...edit.initial, ...edit.patch } as MediaEntry, current),
      );
      const repository = await this.repository;
      const saved = attempt
        ? await repository.save(next, current, { attempt })
        : await repository.save(next, current);
      const record = { ...saved, id };
      if (!this.active) return record;
      this.baseline.set(id, record);
      return record;
    });
  }
  /**
   * Save changed fields of one item. When another device saved it first, the latest version is
   * read and the change applied to that, unless both changed the same field: then the error is
   * passed on and the latest version is shown. Other saves, or an import, may be going on.
   */
  async change(id: string, patch: Partial<MediaEntry>): Promise<void> {
    const before = this.snapshot.records.find((record) => record.id === id);
    if (!before) throw new Error("This item is no longer in the library");
    try {
      await this.save({ ...before.data, ...patch }, before);
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "precondition-failed") throw error;
      await this.readAgain(id);
      const latest = this.snapshot.records.find((record) => record.id === id);
      const fields = Object.keys(patch) as (keyof MediaEntry)[];
      if (!latest || fields.some((field) => latest.data[field] !== before.data[field])) throw error;
      await this.save({ ...latest.data, ...patch }, latest);
    }
  }
  /** Read one item's latest version in turn with the writes, leaving the others as they are. */
  private readAgain(id: string): Promise<void> {
    const reading = this.queue.then(async () => {
      const known = this.baseline.get(id);
      if (!known) return;
      const listing = await (await this.repository).load();
      if (!this.active) return;
      const address = known.url ?? known.id;
      const latest = listing.records.find((record) => (record.url ?? record.id) === address);
      if (latest) this.baseline.set(id, { ...latest, id });
      else if (listing.incomplete || listing.skipped?.some(({ url }) => url === address))
        throw new Error("The latest version of this item could not be read");
      else this.baseline.delete(id);
      this.publish();
    });
    this.queue = reading.catch(() => {});
    return reading;
  }
  /**
   * Whether an item may still need this cover. Where that can't be known, because some items
   * could not be read or a deleted one can be put back, the answer is yes.
   */
  coverNeeded(cover: string, exceptId: string): boolean {
    const { records, error, incomplete, skipped } = this.snapshot;
    return (
      error ||
      incomplete ||
      skipped.length > 0 ||
      deletedCovers.has(cover) ||
      records.some(({ id, data }) => id !== exceptId && data.cover === cover)
    );
  }
  /** Delete an item from the media folder. Resolves to what undo needs to put it back. */
  async remove(record: MediaRecord): Promise<MediaRecord> {
    let deleted = record;
    if (record.data.cover) deletedCovers.add(record.data.cover);
    await this.enqueue(
      { id: record.id, generation: ++this.generation, patch: {}, removed: true },
      async () => {
        // Changes queued before the deletion have given the item a newer version.
        deleted = this.baseline.get(record.id) ?? record;
        if (deleted.data.cover) deletedCovers.add(deleted.data.cover);
        await (await this.repository).remove(deleted);
        this.baseline.delete(record.id);
      },
    );
    return deleted;
  }
  /** Undo a deletion: the same content, at the same address where the pod allows it. */
  restore(record: MediaRecord): Promise<void> {
    const { id, url } = record;
    const data = keepAdded(record.data, record);
    return this.enqueue(
      { id, generation: ++this.generation, patch: {}, initial: data },
      async () => {
        const saved = await (await this.repository).save(
          data,
          undefined,
          url ? { restoreUrl: url } : {},
        );
        this.baseline.set(id, { ...saved, id });
      },
    );
  }
  private enqueue<T>(edit: PendingEdit, write: () => Promise<T>): Promise<T> {
    this.pending.push(edit);
    ++this.readGeneration;
    this.publish();
    const settled = this.queue.then(write).finally(() => {
      this.pending = this.pending.filter((item) => item.generation !== edit.generation);
      this.publish();
    });
    this.queue = settled.then(
      () => {},
      () => {},
    );
    return settled;
  }
  /**
   * One session-scoped job; scans all existing records before optimistic batch insertion.
   * Entries in `own` come from Media's own export: each is added unless the same one is there.
   */
  async importEntries(
    entries: readonly MediaEntry[],
    skipped = 0,
    own: ReadonlySet<MediaEntry> = new Set(),
    importing?: { files: readonly MediaListFile[]; store: ListStore },
  ): Promise<MediaImportJob> {
    if (this.importController) throw new Error("An import is already running");
    const controller = new AbortController();
    this.importController = controller;
    ++this.readGeneration;
    const job: MediaImportJob = {
      running: true,
      checking: true,
      total: entries.length,
      processed: 0,
      imported: 0,
      skipped,
      failed: 0,
      cancelled: false,
    };
    let scan: Partial<MediaSnapshot> = {};
    const publish = () => this.publish({ ...scan, importJob: { ...job } });
    publish();
    const edits: PendingEdit[] = [];
    const targets = new Map<string, MediaRecord>();
    const ownEdits = new Set<PendingEdit>();
    try {
      await this.queue;
      const repository = await this.repository;
      const readLists = importing?.store.reading();
      const listing = await repository.load({ complete: true, signal: controller.signal });
      if (controller.signal.aborted || !this.active) return job;
      scan = {
        incomplete: listing.incomplete,
        connectorDiscoveryUnavailable: listing.connectorDiscoveryUnavailable ?? false,
        skipped: listing.skipped ?? [],
      };
      if (
        listing.incomplete ||
        (importing && (!listing.lists || listing.listsIncomplete || listing.listsUnsupported))
      ) {
        throw new Error("Could not check the complete library for duplicates");
      }
      readLists?.(listing);
      const pendingLists = importing && {
        ...importing,
        fresh: newLists(importing.files, importing.store.getSnapshot().lists),
      };
      // Prefer freshly observed ETags while retaining optimistic records' stable local IDs.
      const records = new Map(
        this.snapshot.records.map((record) => [record.url ?? record.id, record]),
      );
      for (const record of listing.records) {
        const key = record.url ?? record.id;
        records.set(key, { ...record, id: records.get(key)?.id ?? record.id });
      }
      const byData = new Map([...records.values()].map((record) => [record.data, record]));
      const known = mediaImportIndex(byData.keys());
      for (const input of entries) {
        try {
          const data = validateEntry(input);
          const isOwn = own.has(input);
          if (known.has(data, isOwn)) {
            job.skipped++;
            job.processed++;
            continue;
          }
          const targetData = known.completionTarget(data, isOwn);
          const target = targetData ? byData.get(targetData) : undefined;
          const next = target
            ? validateEntry({
                ...target.data,
                status: data.status,
                finished: data.finished,
                rating: data.rating ?? target.data.rating,
                review: data.review ?? target.data.review,
                ...missingDetails(target.data, data),
              })
            : dated(data);
          known.add(data, isOwn);
          if (target) {
            targets.set(target.id, target);
            this.baseline.set(target.id, target);
          }
          const edit: PendingEdit = {
            id: target?.id ?? `new:${crypto.randomUUID()}`,
            generation: ++this.generation,
            patch: target ? entryPatch(target.data, next) : next,
            initial: target ? undefined : next,
          };
          edits.push(edit);
          if (isOwn) ownEdits.add(edit);
        } catch {
          job.failed++;
          job.processed++;
        }
      }
      job.checking = false;
      this.pending.push(...edits);
      publish();
      for (
        let offset = 0;
        offset < edits.length && !controller.signal.aborted && this.active;
        offset += 6
      ) {
        const batch = edits.slice(offset, offset + 6);
        await Promise.all(
          batch.map(async (edit) => {
            try {
              const target = targets.get(edit.id);
              const saved = await repository.save(
                validateEntry(keepAdded({ ...target?.data, ...edit.patch } as MediaEntry, target)),
                target,
                // A claim allows one log of a work and date; Media's own file may hold several.
                edit.initial && !ownEdits.has(edit) ? { importEntry: edit.initial } : undefined,
              );
              if (saved.alreadyImported) {
                job.skipped++;
                if (this.active) this.baseline.set(saved.id, saved);
              } else {
                if (this.active) this.baseline.set(edit.id, { ...saved, id: edit.id });
                job.imported++;
              }
            } catch (error) {
              if (error instanceof MediaPrivacyError) job.error = "owner-only";
              job.failed++;
            }
            job.processed++;
          }),
        );
        const settled = new Set(batch.map((edit) => edit.generation));
        this.pending = this.pending.filter((edit) => !settled.has(edit.generation));
        publish();
      }
      // Lists must refer to the newly saved works. On a partial failure, keep them for the
      // retry instead of creating a permanent list of placeholders under the same name.
      if (pendingLists && !job.failed && !controller.signal.aborted) {
        const { files, store, fresh } = pendingLists;
        job.lists = {
          total: files.length,
          added: 0,
          skipped: files.length - fresh.length,
          failed: [],
        };
        const shelf = worksForLists([...this.snapshot.records, ...listing.records]);
        publish();
        for (const file of fresh) {
          if (controller.signal.aborted) break;
          const progress: ListImportProgress = job.lists;
          try {
            await store.create(listFrom(file, shelf), file);
            job.lists = { ...progress, added: progress.added + 1 };
          } catch {
            job.lists = { ...progress, failed: [...progress.failed, file.title] };
          }
          publish();
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        // Individual writes report their own failures. A failed duplicate check stops the job.
        job.error = "incomplete-library";
        job.failed += job.total - job.processed;
      }
    } finally {
      job.cancelled = controller.signal.aborted;
      job.running = false;
      job.checking = false;
      const remaining = new Set(edits.map((edit) => edit.generation));
      this.pending = this.pending.filter((edit) => !remaining.has(edit.generation));
      this.importController = undefined;
      publish();
    }
    return { ...job };
  }
  cancelImport() {
    this.importController?.abort();
  }
  dispose() {
    this.active = false;
    this.cancelImport();
    ++this.readGeneration;
    this.listeners.clear();
  }
}
