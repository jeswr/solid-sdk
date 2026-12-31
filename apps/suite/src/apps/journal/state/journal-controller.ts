// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import {
  type EntryData,
  entryEntity,
  type JournalEntry,
  JournalPhotoLeftError,
  JournalPrivacyError,
  type JournalStore,
} from "@jeswr/solid-journal";
import { createUndoWindow } from "@/apps/bookmarks/state/undo-window";
import { isomorphicGraph } from "@/apps/drive/lib/client/rdf";
import { accessDenied, type Bin, BinUnavailableError, NO_ACCESS } from "@/lib/bin";
import { strongVersion } from "@/lib/session/edit-scope";
import { isWaitingEntry } from "../offline/entry";
import type { EditableJournal } from "../offline/session";

type Edit = {
  id: number;
  key: string;
  data: EntryData | null;
  photos?: Blob[];
  existing?: JournalEntry;
  overwrite?: { reviewed: JournalEntry | undefined };
  /** Start from exactly the version in `existing`, even if this page has saved a newer one. */
  exact?: boolean;
  /** The draft kept in this browser for this edit. */
  draft?: string;
  /** The version of that draft which was sent; undefined when it could not be stored. */
  version?: number | undefined;
  /** Once an upload is private, keep its link with the words, even between uploads. */
  keepPhotos?: (images: string[]) => { draft: string; version: number | undefined };
  /** Called once the pod has this edit or the person discards it: its draft can go. */
  settled?: (() => void) | undefined;
};
export type FailedEdit = Omit<Edit, "overwrite"> & { conflict: boolean; privacyMessage?: string };
export interface JournalSnapshot {
  entries: JournalEntry[];
  loading: boolean;
  error: boolean;
  saving: number;
  /** Deletions still inside their undo window. */
  removing: number;
  failed: FailedEdit[];
  skipped: number;
  needsPrivacy: boolean;
  privacyMessage: string | null;
  /** A retry can succeed at a different address. Keep every earlier warning until dismissed. */
  unverifiedPhotos: string[];
  /** An import under way, or one that ended with entries left out, until it is dismissed. */
  importing: {
    done: number;
    failed: number;
    total: number;
    running: boolean;
    /** Why it stopped, when that is about who can see the journal. */
    privacyMessage?: string;
  } | null;
}

/** An entry from another app's file. Its photos are only taken out of the file when it is saved. */
export interface ImportedEntry {
  data: EntryData;
  photos: () => Blob[];
}
/** Requests go out for this many imported entries at once. */
const IMPORT_AT_ONCE = 5;
/** While much is arriving, show it this often: enough to see progress, and little to render. */
const SHOW_EVERY_MS = 500;
/** A screenful: what a journal opens on is shown as soon as this many entries are here. */
const FIRST_SCREEN = 20;
const sameEntry = (seen: JournalEntry, fresh: JournalEntry) =>
  seen.url === fresh.url &&
  isomorphicGraph(entryEntity.build(seen.url, seen), entryEntity.build(fresh.url, fresh));
const stopsImport = (error: unknown) =>
  error instanceof JournalPrivacyError ||
  accessDenied(error) ||
  (typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ["forbidden", "unauthenticated", "rate-limited", "network"].includes(String(error.code)));

/** Keep observed validators; resolve missing ones only after this tab's pending write. */
export class JournalController {
  private baseline = new Map<string, JournalEntry>();
  private confirmed = new Map<string, Map<string, JournalEntry>>();
  private edits: Edit[] = [];
  private listeners = new Set<() => void>();
  private undoWindow = createUndoWindow();
  private hidden = new Set<string>();
  private queue = Promise.resolve();
  private generation = 0;
  private readGeneration = 0;
  private arrived = 0;
  private disposed = false;
  private snapshot: JournalSnapshot = {
    entries: [],
    loading: true,
    error: false,
    saving: 0,
    removing: 0,
    failed: [],
    skipped: 0,
    needsPrivacy: false,
    privacyMessage: null,
    unverifiedPhotos: [],
    importing: null,
  };
  constructor(
    private store: JournalStore & Partial<Pick<EditableJournal, "stage" | "moveAway">>,
    private onFailure: (error: unknown) => void,
    /** Where deleted entries go. Without one they are deleted for good. */
    private bin?: Pick<Bin<JournalEntry>, "put">,
    /** An entry was deleted for good because this pod can't keep it in the bin. */
    private onUnbinned: () => void = () => {},
  ) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<JournalSnapshot> = {}) {
    const visible = new Map(this.baseline);
    for (const edit of this.edits) {
      if (edit.data) visible.set(edit.key, { ...edit.data, url: edit.key, etag: null });
      else visible.delete(edit.key);
    }
    for (const url of this.hidden) visible.delete(url);
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      entries: [...visible.values()].sort((a, b) => b.created.getTime() - a.created.getTime()),
      saving: this.edits.length,
      removing: this.hidden.size,
    };
    for (const listener of this.listeners) listener();
  }
  async load(list: JournalStore["list"] = (options) => this.store.list(options)) {
    const generation = ++this.readGeneration;
    const writes = this.generation;
    const overtaken = () =>
      generation !== this.readGeneration || writes !== this.generation || this.edits.length > 0;
    let shown = 0;
    let wait = SHOW_EVERY_MS;
    try {
      let skipped = 0;
      const entries = await list({
        onPrivacySkip: () => skipped++,
        onProgress: (soFar) => {
          // Only while opening: later on, everything is already on screen.
          if (!this.snapshot.loading || overtaken()) return;
          if (shown ? Date.now() - shown < wait : ++this.arrived < FIRST_SCREEN) return;
          // Less and less often: what is still to come is older, and lower down.
          if (shown) wait *= 1.5;
          shown = Date.now();
          this.baseline = new Map(soFar().map((entry) => [entry.url, entry]));
          this.publish();
        },
      });
      if (overtaken()) return;
      this.baseline = new Map(entries.map((entry) => [entry.url, entry]));
      this.publish({
        loading: false,
        error: false,
        skipped,
        needsPrivacy: false,
        privacyMessage: null,
      });
    } catch (error) {
      if (generation !== this.readGeneration) return;
      if (
        error instanceof JournalPrivacyError ||
        accessDenied(error) ||
        (typeof error === "object" &&
          error !== null &&
          "code" in error &&
          ["unauthenticated", "unsupported"].includes(String(error.code)))
      )
        this.baseline.clear();
      this.publish({
        loading: false,
        error: true,
        needsPrivacy: error instanceof JournalPrivacyError && error.canMakePrivate,
        privacyMessage: accessDenied(error)
          ? NO_ACCESS
          : error instanceof JournalPrivacyError
            ? error.message
            : null,
      });
    }
  }
  /** Catch up with the pod without reading every entry again. */
  reload(): Promise<void> {
    return this.load((options) => this.store.list({ ...options, onlyChanged: true }));
  }
  private privacyFailure(error: unknown) {
    if (error instanceof JournalPhotoLeftError) {
      this.publish({
        unverifiedPhotos: [...new Set([...this.snapshot.unverifiedPhotos, error.url])],
      });
      return accessDenied(error) ? NO_ACCESS : undefined;
    }
    if (accessDenied(error)) return NO_ACCESS;
    if (error instanceof JournalPrivacyError) return error.message;
  }
  dismissPhotoWarnings(reviewed: string[]) {
    this.publish({
      unverifiedPhotos: this.snapshot.unverifiedPhotos.filter((url) => !reviewed.includes(url)),
    });
  }
  /** Adds entries from another app's file, a few at a time. Leaving Journal stops it. */
  async importEntries(items: readonly ImportedEntry[]): Promise<void> {
    if (this.snapshot.importing?.running) return;
    const total = items.length;
    let done = 0;
    let failed = 0;
    let stopped = false;
    let shown = Date.now();
    const warnings = new Set<string>();
    const show = (running: boolean) => {
      shown = Date.now();
      const privacy = warnings.size ? { privacyMessage: [...warnings].join(" ") } : {};
      this.publish({ importing: { done, failed, total, running, ...privacy } });
    };
    show(true);
    const queue = items.values();
    const work = async () => {
      for (const { data, photos } of queue) {
        if (stopped || this.disposed) return;
        try {
          const images = [];
          for (const photo of photos()) images.push(await this.store.attach(photo));
          const result = await this.store.save({ ...data, images });
          this.generation++;
          this.baseline.set(result.url, result);
          done++;
        } catch (error) {
          failed++;
          stopped ||= stopsImport(error);
          const message = this.privacyFailure(error);
          if (message) warnings.add(message);
        }
        if (Date.now() - shown >= SHOW_EVERY_MS) show(true);
      }
    };
    await Promise.all(Array.from({ length: IMPORT_AT_ONCE }, work));
    failed = total - done;
    show(false);
    if (!failed) this.publish({ importing: null });
    if (!this.edits.length) await this.reload();
  }
  dismissImport(): void {
    this.publish({ importing: null });
  }
  save(
    data: EntryData,
    existing?: JournalEntry,
    photos: Blob[] = [],
    settled?: () => void,
    options: Pick<Edit, "exact" | "draft" | "version" | "keepPhotos"> = {},
  ): void {
    this.enqueue({
      id: ++this.generation,
      key: existing?.url ?? `draft:${crypto.randomUUID()}`,
      data,
      photos,
      settled,
      ...options,
      ...(existing ? { existing } : {}),
    });
  }
  remove(existing: JournalEntry): void {
    this.enqueue({ id: ++this.generation, key: existing.url, data: null, existing });
  }
  /** Hides the entry at once and deletes it after the undo window. Returns the undo. */
  removeWithUndo(existing: JournalEntry, onCommit: () => void, held: () => boolean): () => void {
    this.hidden.add(existing.url);
    this.publish();
    return this.undoWindow.open(
      () => {
        this.hidden.delete(existing.url);
        this.remove(existing);
        onCommit();
      },
      () => {
        this.hidden.delete(existing.url);
        this.publish();
      },
      held,
    );
  }
  /** Leaving Journal carries out the deletions whose undo window is still open. */
  dispose(): void {
    this.disposed = true;
    this.undoWindow.flush();
  }
  private async discardEntry(entry: JournalEntry): Promise<void> {
    if (!this.bin) return this.store.remove(entry);
    const { bin } = this;
    const { url, etag } = entry;
    if (!etag) throw new Error("Reload this entry before deleting it.");
    const move = () => bin.put({ url, etag });
    try {
      await (this.store.moveAway ? this.store.moveAway(entry, move) : move());
    } catch (error) {
      if (!(error instanceof BinUnavailableError)) throw error;
      await this.store.remove(entry);
      this.onUnbinned();
    }
  }
  private enqueue(edit: Edit) {
    this.edits.push(edit);
    ++this.readGeneration;
    this.publish();
    this.queue = this.queue.then(async () => {
      let current = edit.existing;
      try {
        if (edit.overwrite) {
          if (edit.key.startsWith("draft:")) current = undefined;
          else {
            // A second device can edit again while the person is comparing versions.
            // Accept a refreshed validator only for the entry they actually reviewed.
            const { reviewed } = edit.overwrite;
            const fresh = await this.store.read(edit.key);
            if (!reviewed || !sameEntry(reviewed, fresh))
              throw new Error("This entry changed again. Review the latest version.");
            current = fresh;
          }
        } else {
          if (current?.url.startsWith("draft:")) current = undefined;
          const seen = new Set<string>();
          while (!edit.exact && current?.etag && !seen.has(current.etag)) {
            seen.add(current.etag);
            const next = this.confirmed.get(edit.key)?.get(current.etag);
            if (!next) break;
            current = next;
          }
          if (this.snapshot.failed.some((failed) => failed.key === edit.key && failed.conflict))
            throw Object.assign(new Error("Resolve the conflicting entry before saving."), {
              code: "precondition-failed",
            });
          if (current && !isWaitingEntry(current) && !strongVersion(current.etag)) {
            // A server can omit the version of a write. A later read may already be
            // somebody else's edit, even while our next save is queued. Don't take it as
            // permission to overwrite or delete it.
            const fresh = await this.store.read(current.url);
            if (!sameEntry(current, fresh))
              throw Object.assign(new Error("This entry changed after it was saved."), {
                code: "precondition-failed",
              });
            current = fresh;
          }
        }
        if (current?.etag && !isWaitingEntry(current) && !strongVersion(current.etag))
          throw new Error("Your pod didn't give a version for this entry. Try again later.");
        if (edit.data) {
          const uploaded: string[] = [];
          edit.photos ??= [];
          // The words and all photos must reach durable storage in one change.
          const waiting = await this.store.stage?.(edit.data, current, edit.photos);
          // A second edit can start before the first one has allocated its photo names.
          if (waiting?.images && edit.photos.length)
            uploaded.push(...waiting.images.slice(-edit.photos.length));
          while (!waiting && edit.photos.length) {
            const photo = edit.photos[0] as Blob;
            const image = await this.store.attach(photo);
            uploaded.push(image);
            const images: string[] = [...(edit.data.images ?? []), image];
            edit.data = { ...edit.data, images };
            edit.photos = edit.photos.slice(1);
            if (edit.keepPhotos) Object.assign(edit, edit.keepPhotos(images));
          }
          const result = waiting ?? (await this.store.save(edit.data, current));
          if (current?.etag) {
            const chain = this.confirmed.get(edit.key) ?? new Map<string, JournalEntry>();
            chain.set(current.etag, result);
            this.confirmed.set(edit.key, chain);
          }
          this.baseline.delete(edit.key);
          this.baseline.set(result.url, result);
          edit.settled?.();
          const currentUrl = current?.url;
          if (currentUrl) {
            // Words that failed earlier were not in this save: they wait for the person's choice.
            this.snapshot = {
              ...this.snapshot,
              failed: this.snapshot.failed.flatMap((failed) =>
                failed.existing?.url !== currentUrl
                  ? [failed]
                  : failed.data || failed.conflict
                    ? [{ ...failed, conflict: true }]
                    : [],
              ),
            };
          }
          // Optimistic entries have no validator (and new ones have a draft URL).
          // They follow our completed write, including its server-assigned URL.
          for (const later of this.edits)
            if (later.id > edit.id && later.key === edit.key) {
              later.key = result.url;
              if (!later.existing?.etag || later.existing.url.startsWith("draft:"))
                later.existing = result;
              if (later.data && uploaded.length)
                later.data = {
                  ...later.data,
                  images: [...new Set([...(later.data.images ?? []), ...uploaded])],
                };
            }
        } else if (current) {
          await this.discardEntry(current);
          this.baseline.delete(edit.key);
          this.confirmed.delete(edit.key);
        }
      } catch (error) {
        const privacyMessage = this.privacyFailure(error);
        this.snapshot = {
          ...this.snapshot,
          failed: [
            ...this.snapshot.failed,
            {
              id: edit.id,
              key: edit.key,
              data: edit.data,
              photos: edit.photos ?? [],
              settled: edit.settled,
              ...(edit.exact ? { exact: true } : {}),
              ...(edit.draft ? { draft: edit.draft, version: edit.version } : {}),
              ...(edit.keepPhotos && { keepPhotos: edit.keepPhotos }),
              ...(current ? { existing: current } : {}),
              ...(privacyMessage && { privacyMessage }),
              conflict:
                !!edit.overwrite ||
                (typeof error === "object" &&
                  error !== null &&
                  "code" in error &&
                  error.code === "precondition-failed"),
            },
          ],
        };
        this.onFailure(error);
      } finally {
        this.edits = this.edits.filter((item) => item.id !== edit.id);
        this.publish();
        if (!this.edits.length) await this.reload();
      }
    });
  }
  retryFailed(): void {
    const failed = this.snapshot.failed.filter((edit) => !edit.conflict);
    this.publish({ failed: this.snapshot.failed.filter((edit) => edit.conflict) });
    for (const edit of failed) {
      this.enqueue({ ...edit, id: ++this.generation });
    }
  }
  overwriteFailed(id: number, reviewed?: JournalEntry): void {
    const edit = this.snapshot.failed.find((edit) => edit.id === id && edit.conflict);
    if (!edit) return;
    const overwrite = { reviewed: reviewed ?? this.baseline.get(edit.key) };
    this.drop(id);
    // A conflicted create has no observed resource to overwrite. A new input identity
    // explicitly starts a fresh create instead of resuming its interrupted URL.
    const data = edit.key.startsWith("draft:") && edit.data ? { ...edit.data } : edit.data;
    this.enqueue({ ...edit, data, id: ++this.generation, overwrite });
  }
  /** Keep this version without replacing or recreating the entry at its original address. */
  saveFailedAsNew(id: number): void {
    const edit = this.snapshot.failed.find((edit) => edit.id === id);
    if (!edit?.data) return;
    this.drop(id);
    const { existing: _gone, conflict: _conflict, ...rest } = edit;
    this.enqueue({
      ...rest,
      key: `draft:${crypto.randomUUID()}`,
      data: { ...edit.data },
      id: ++this.generation,
    });
  }
  /** Hands a failed edit back for more writing. Its draft is not settled: it is in use again. */
  takeBack(id: number): void {
    this.drop(id);
  }
  discardFailed(id: number): void {
    this.snapshot.failed.find((edit) => edit.id === id)?.settled?.();
    this.drop(id);
  }
  private drop(id: number): void {
    this.publish({ failed: this.snapshot.failed.filter((edit) => edit.id !== id) });
  }
  async makePrivate(): Promise<void> {
    try {
      await this.store.makePrivate();
      await this.load();
    } catch (error) {
      if (error instanceof JournalPrivacyError) this.publish({ privacyMessage: error.message });
      this.onFailure(error);
    }
  }
  settled(): Promise<void> {
    return this.queue;
  }
}
