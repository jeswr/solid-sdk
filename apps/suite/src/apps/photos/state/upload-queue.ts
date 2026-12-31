// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { statusOf } from "../lib/data/shared";
import type { UploadResult } from "../lib/data/upload";
import { leftOutText } from "../lib/model/location-copy";
import type { KeptUpload, UploadStore } from "./upload-store";

export type UploadStatus =
  | "queued"
  | "uploading"
  | "done"
  /** Already in the library, so it was left out. */
  | "duplicate"
  | "failed"
  /** The page closed before it was uploaded, and this device kept no copy. */
  | "missing";
export interface QueuedUpload {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly status: UploadStatus;
  /** Bytes, roughly: a file counts in steps. */
  readonly sent: number;
  /** Why it wasn't uploaded, or what is missing from it now that it is. */
  readonly reason?: string;
}
export interface UploadState {
  readonly items: readonly QueuedUpload[];
  readonly paused: boolean;
  /** No connection, or the pod doesn't answer: it goes on by itself. */
  readonly waiting: boolean;
  /** Closing the page loses nothing: what is left is on this device. */
  readonly kept: boolean;
  /** How long the rest takes at the pace so far; undefined while that isn't known. */
  readonly msLeft: number | undefined;
}
export interface UploadWork {
  upload(
    file: { id: string; name: string; original: Blob; stripLocation: boolean; added: Date },
    progress: (percent: number) => void,
  ): Promise<UploadResult>;
  /** Whether the library already has this file. */
  duplicate(file: File): Promise<boolean>;
  /**
   * Whether an upload that was begun did get through and is private to the person.
   * `renew`: the location choice changed. Only this upload's own versions can be replaced.
   */
  recover(
    id: string,
    renew: boolean,
    queued?: { original: Blob; stripLocation: boolean },
  ): Promise<boolean>;
  completed?(id: string): void;
  abandon?(id: string, name: string): Promise<void>;
  forgetFailed?(): void;
  /** A photo is in the pod: show it. */
  uploaded(url: string): Promise<void>;
  /** Nothing is left to do for now. */
  idle(): void;
  /** Why a file can't be uploaded, for the person. */
  explain(error: unknown, type: string, stripLocation: boolean): string;
  store?: UploadStore | undefined;
  /** How many files at once. */
  parallel: number;
}

interface Entry extends QueuedUpload {
  file?: File;
  /** When it was chosen, in microseconds; files chosen together follow each other by 1 ms. */
  at: number;
  stripLocation: boolean;
  /** Upload it although the library has it. */
  anyway?: true;
  /** An earlier visit may have sent part of it. */
  begun?: true;
  /** This visit may have sent part of it. */
  attempted?: true;
  /** A file already on its way may finish after Stop, but may not restart. */
  stopped?: true;
  /** It was begun with the other choice about its location, so what is there is replaced. */
  renew?: true;
  /** A copy is on this device. */
  kept?: true;
  tries: number;
}
const RETRY_MS = 5_000;
const TRIES = 4;
const SHOW_MS = 200;
const pausedKey = (batch: string) => `paused:${batch}`;
const EMPTY: UploadState = {
  items: [],
  paused: false,
  waiting: false,
  kept: true,
  msLeft: undefined,
};

/** The pod wasn't reached or was busy; the file itself is fine. */
export function isTransient(error: unknown): boolean {
  const status = statusOf(error);
  if (status !== undefined && !Number.isNaN(status) && status !== 0)
    return (status >= 500 && status !== 507) || status === 408 || status === 429;
  return (
    (error instanceof TypeError &&
      /fetch|network|load failed|offline|connection/iu.test(error.message)) ||
    (error as { name?: unknown } | null)?.name === "TimeoutError"
  );
}
/** The next files would fail for the same reason, so the person is asked first. */
const stopsAll = (error: unknown) => [401, 403, 507].includes(statusOf(error) ?? 0);

/**
 * Uploads files a few at a time, beside everything else that Photos saves. Files stay on this
 * device until they are in the pod, so that a closed page loses nothing.
 */
export class UploadQueue {
  private entries: Entry[] = [];
  private paused = false;
  /** Whether the pause is the person's own, which lasts until they go on. */
  private lasting = false;
  private waiting = false;
  private started = false;
  private closed = false;
  /** Closed, with nothing left to write. */
  private over = false;
  private active = 0;
  /** The first upload may have to create the private folders, which must not happen twice. */
  private proven = false;
  private shown = EMPTY;
  private readonly listeners = new Set<() => void>();
  private readonly batch = crypto.randomUUID();
  /** This page's own files, and those of closed pages that it has taken up. */
  private readonly batches = new Set<string>([this.batch]);
  private readonly releases: (() => void)[] = [];
  private retry: ReturnType<typeof setTimeout> | undefined;
  private showing: ReturnType<typeof setTimeout> | undefined;
  private keeping: Promise<unknown> = Promise.resolve();
  private cleaning: Promise<unknown> = Promise.resolve();
  private pace = { bytes: 0, ms: 0, since: 0 };
  private screen: WakeLockSentinel | undefined;
  private leave: (() => void) | undefined;
  private finished = () => {};
  /** After `close`: once nothing is on its way, and what is left is on this device. */
  readonly settled = new Promise<void>((resolve) => {
    this.finished = resolve;
  });
  constructor(
    private readonly work: UploadWork,
    private readonly lock: string,
  ) {
    this.hold(this.batch);
    window.addEventListener("online", this.online);
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.shown;
  /** Whether files are on their way, so that the library is not read again for each one. */
  get busy() {
    return this.active > 0 || (!this.paused && !this.waiting && this.left().length > 0);
  }
  private left = () => this.entries.filter(({ status }) => status === "queued");

  /** The library was read: what is already there is known, so uploads may begin. */
  start() {
    if (this.started || this.closed) return;
    this.started = true;
    this.pump();
    void this.takeUp().catch(() => {});
  }
  add(files: readonly File[], stripLocation: boolean) {
    const key = (file: Pick<Entry, "name" | "size">) => `${file.size} ${file.name}`;
    const missing = new Map(
      this.entries.filter(({ status }) => status === "missing").map((entry) => [key(entry), entry]),
    );
    const here = new Set(
      this.entries
        .filter(({ status }) => status === "queued" || status === "uploading")
        .map((entry) => key(entry)),
    );
    const added: Entry[] = [];
    for (const file of files) {
      const found = missing.get(key(file));
      if (found) {
        missing.delete(key(file));
        found.file = file;
        this.choose(found, stripLocation);
        this.set(found, "queued");
        added.push(found);
        continue;
      }
      const again = here.has(key(file));
      here.add(key(file));
      const entry: Entry = {
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        status: again ? "duplicate" : "queued",
        sent: 0,
        file,
        at: (Date.now() + this.entries.length) * 1000,
        stripLocation,
        tries: 0,
      };
      this.entries.push(entry);
      if (!again) added.push(entry);
    }
    this.keep(added);
    this.show(true);
    this.pump();
  }
  pause() {
    this.paused = true;
    this.lasting = true;
    this.keepPause();
    this.show(true);
  }
  /** A pause lasts, e.g. until the person is back on Wi-Fi, also when the page is closed. */
  private keepPause() {
    for (const batch of this.batches) this.mark(pausedKey(batch));
  }
  private mark(id: string) {
    const { store } = this.work;
    if (store) this.keeping = this.keeping.then(() => store.start(id)).catch(() => {});
  }
  resume() {
    this.unpause();
    this.go();
  }
  private unpause() {
    this.paused = false;
    this.lasting = false;
    this.forget([...this.batches].map((batch) => ({ id: pausedKey(batch) })));
  }
  /** Stops what has not begun; a file that is being saved is finished. */
  stop() {
    // Keep failed files available for an explicit retry on this page, but
    // don't let this page or a later visit send them again automatically.
    const finishing = this.entries.filter(
      ({ status }) => status === "uploading" || status === "failed",
    );
    for (const entry of finishing) {
      entry.stopped = true;
      delete entry.kept;
    }
    this.forget(finishing, this.work.forgetFailed);
    this.drop(["queued", "missing"]);
    this.unpause();
    this.waiting = false;
    clearTimeout(this.retry);
    if (!this.active) this.settle();
  }
  /** Takes over the choice about the location; true when it is another one than before. */
  private choose(entry: Entry, stripLocation: boolean): boolean {
    if (entry.stripLocation === stripLocation) return false;
    entry.stripLocation = stripLocation;
    if (entry.begun || entry.attempted) Object.assign(entry, { begun: true, renew: true });
    return true;
  }
  tryAgain(stripLocation: boolean) {
    const changed: Entry[] = [];
    for (const entry of this.entries)
      if (entry.status === "failed") {
        if (this.choose(entry, stripLocation) || entry.stopped) changed.push(entry);
        delete entry.stopped;
        entry.tries = 0;
        this.set(entry, "queued");
      }
    // The next visit has to follow the new choice too.
    this.keep(changed);
    this.unpause();
    this.go();
  }
  uploadDuplicates() {
    const again: Entry[] = [];
    for (const entry of this.entries)
      if (entry.status === "duplicate") {
        entry.anyway = true;
        this.set(entry, "queued");
        again.push(entry);
      }
    this.keep(again);
    this.go();
  }
  /** Forgets what is settled; files that are still to go stay. */
  dismiss() {
    this.drop(["done", "duplicate", "failed", "missing"]);
  }
  /**
   * Photos closes. A file on its way may still arrive; the others go on at the next visit.
   * Returns how many are left.
   */
  close(): number {
    this.closed = true;
    window.removeEventListener("online", this.online);
    clearTimeout(this.retry);
    clearTimeout(this.showing);
    this.leave?.();
    this.sleep();
    if (!this.active) this.finish();
    return this.left().length + this.active;
  }
  private finish() {
    // The next page reads what is left once: it waits until everything has been written.
    void this.keeping.finally(() => {
      this.work.store?.close();
      this.over = true;
      for (const release of this.releases) release();
      this.finished();
    });
  }
  private online = () => {
    this.waiting = false;
    this.go();
  };
  private go() {
    this.waiting = false;
    clearTimeout(this.retry);
    this.show(true);
    this.pump();
  }
  private set(entry: Entry, status: UploadStatus, reason?: string) {
    const index = this.entries.indexOf(entry);
    if (index < 0) return;
    Object.assign(entry, { status, reason });
    if (status === "queued") Object.assign(entry, { sent: 0 });
  }
  private drop(statuses: readonly UploadStatus[]) {
    const gone = this.entries.filter(({ status }) => statuses.includes(status));
    this.entries = this.entries.filter(({ status }) => !statuses.includes(status));
    // Closing the page must not leave a stopped file queued for the next visit while
    // we wait for the pod. Only the device transaction holds up the next page.
    this.forget(gone, this.work.forgetFailed);
    const abandon = this.work.abandon;
    if (abandon) {
      for (const { attempted, begun, status, id, name } of gone) {
        if ((attempted || begun) && status !== "done")
          this.cleaning = this.cleaning.then(() => abandon(id, name)).catch(() => {});
      }
    }
    this.show(true);
  }
  private forget(entries: readonly Pick<Entry, "id">[], failed?: () => void) {
    const { store } = this.work;
    if (!store || !entries.length) return;
    const ids = entries.map(({ id }) => id);
    this.keeping = this.keeping.then(() => store.forget(ids)).catch(() => failed?.());
  }
  private keep(entries: readonly Entry[]) {
    const { store } = this.work;
    if (!store || !entries.length) return;
    this.keeping = this.keeping.then(async () => {
      let room = true;
      for (const entry of entries) {
        if (!this.entries.includes(entry) || entry.status === "done" || !entry.file) continue;
        const kept: KeptUpload = {
          id: entry.id,
          batch: this.batch,
          at: entry.at,
          name: entry.name,
          size: entry.size,
          type: entry.file.type,
          stripLocation: entry.stripLocation,
          ...(entry.anyway ? { anyway: true } : {}),
          ...(entry.renew ? { renew: true } : {}),
        };
        // One that is here already only changes.
        room &&= entry.kept || (await hasRoom(entry.size));
        const saved =
          room &&
          (await store.keep({ ...kept, file: entry.file }).then(
            () => true,
            () => false,
          ));
        if (saved) entry.kept = true;
        else {
          // Its name is kept at least, so that it can be asked for.
          room = false;
          delete entry.kept;
          await store.keep(kept).catch(() => {});
        }
      }
      this.show();
    });
  }
  /** What a closed page left. A page that is still open holds a lock on its own files. */
  private async takeUp() {
    const { store } = this.work;
    if (!store) return;
    // First the pages that are open or still writing what they have: that may not be here yet.
    const locks = (await navigator.locks?.query?.())?.held ?? [];
    const writing = locks.flatMap(({ name }) =>
      name?.startsWith(`${this.lock}:`) ? [name.slice(this.lock.length + 1)] : [],
    );
    const { kept } = await store.all();
    for (const batch of new Set([...writing, ...kept.map((upload) => upload.batch)]))
      if (batch !== this.batch) void this.inherit(batch, store).catch(() => {});
  }
  private async inherit(batch: string, store: UploadStore) {
    await this.hold(batch);
    if (this.closed) return;
    // Read again: the page that had them may have finished some.
    const { kept, started } = await store.all();
    if (!kept.some((upload) => upload.batch === batch)) return;
    this.batches.add(batch);
    if (started.has(pausedKey(batch))) this.paused = this.lasting = true;
    if (this.lasting) this.keepPause();
    for (const { file, ...upload } of kept) {
      if (upload.batch !== batch || this.entries.some(({ id }) => id === upload.id)) continue;
      this.entries.push({
        ...upload,
        status: file ? "queued" : "missing",
        sent: 0,
        tries: 0,
        ...(file ? { kept: true, file: new File([file], upload.name, { type: upload.type }) } : {}),
        ...(started.has(upload.id) ? { begun: true } : {}),
      });
    }
    this.show(true);
    this.pump();
  }
  /** Marks a batch as this page's for as long as the page lives, however it closes. */
  private hold(batch: string): Promise<void> {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks) return Promise.resolve();
    return new Promise((held) => {
      void locks
        .request(
          `${this.lock}:${batch}`,
          () =>
            new Promise<void>((release) => {
              if (this.over) release();
              else this.releases.push(release);
              held();
            }),
        )
        .catch(() => {});
    });
  }
  private pump() {
    if (!this.started || this.closed || this.paused || this.waiting) return;
    const limit = this.proven ? this.work.parallel : 1;
    for (const entry of this.left()) {
      if (this.active >= limit) return;
      this.active += 1;
      if (this.active === 1) this.pace.since = Date.now();
      void this.awake();
      this.set(entry, "uploading");
      void this.send(entry).finally(() => {
        this.active -= 1;
        if (!this.active) this.pace.ms += Date.now() - this.pace.since;
        if (this.closed) {
          if (!this.active) this.finish();
          return;
        }
        this.show();
        this.pump();
        if (!this.active) this.settle();
      });
    }
    this.show();
  }
  private settle() {
    this.sleep();
    this.show(true);
    if (!this.left().length) {
      this.pace = { bytes: 0, ms: 0, since: 0 };
      this.work.idle();
    }
  }
  private async send(entry: Entry) {
    const file = entry.file as File;
    try {
      if (
        entry.begun &&
        (await (entry.renew
          ? this.work.recover(entry.id, true)
          : this.work.recover(entry.id, false, {
              original: file,
              stripLocation: entry.stripLocation,
            })))
      ) {
        this.done(entry);
        return;
      }
      delete entry.begun;
      delete entry.renew;
      // What an earlier try left in the library is this very file, which the upload settles.
      if (!entry.anyway && !entry.attempted && (await this.work.duplicate(file))) {
        this.forget([entry]);
        this.set(entry, "duplicate");
        return;
      }
      this.mark(entry.id);
      entry.attempted = true;
      const { id, name, stripLocation } = entry;
      const result = await this.work.upload(
        // Files sent side by side still get the order in which they were chosen.
        { id, name, original: file, stripLocation, added: new Date(entry.at / 1000) },
        (percent) => {
          Object.assign(entry, { sent: (entry.size * percent) / 100 });
          this.show();
        },
      );
      if (!result.ok) throw result.error;
      this.proven = true;
      this.pace.bytes += entry.size;
      this.done(entry, result.leftOut && leftOutText(result.leftOut));
      await this.work.uploaded(result.url).catch(() => {});
    } catch (error) {
      this.failed(entry, error);
    }
  }
  private done(entry: Entry, reason?: string) {
    // The file is no longer needed: a few hundred would fill a phone's memory.
    delete entry.file;
    this.work.completed?.(entry.id);
    this.forget([entry]);
    this.set(entry, "done", reason);
  }
  private failed(entry: Entry, error: unknown) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (!entry.stopped && (offline || (isTransient(error) && entry.tries < TRIES))) {
      if (!offline) entry.tries += 1;
      this.set(entry, "queued");
      this.waiting = true;
      clearTimeout(this.retry);
      // Offline, the browser says when the connection is back.
      if (!offline && !this.closed)
        this.retry = setTimeout(() => this.online(), RETRY_MS * 2 ** (entry.tries - 1));
      return;
    }
    if (!entry.stopped && stopsAll(error)) this.paused = true;
    this.set(
      entry,
      "failed",
      this.work.explain(error, entry.file?.type ?? "", entry.stripLocation),
    );
  }
  private show(now = false) {
    if (this.closed) return;
    const update = () => {
      clearTimeout(this.showing);
      this.showing = undefined;
      this.shown = {
        items: this.entries.map(({ id, name, size, status, sent, reason }) => ({
          id,
          name,
          size,
          status,
          sent,
          ...(reason ? { reason } : {}),
        })),
        paused: this.paused,
        waiting: this.waiting,
        kept: !this.lost(),
        msLeft: this.msLeft(),
      };
      this.warn();
      for (const listener of this.listeners) listener();
    };
    if (now) update();
    else this.showing ??= setTimeout(update, SHOW_MS);
  }
  private msLeft(): number | undefined {
    const ms = this.pace.ms + (this.active ? Date.now() - this.pace.since : 0);
    if (!this.pace.bytes || ms < 5_000) return undefined;
    const bytes = this.entries.reduce(
      (sum, { status, size, sent }) =>
        status === "queued" || status === "uploading" ? sum + size - sent : sum,
      0,
    );
    return (bytes * ms) / this.pace.bytes;
  }
  private lost() {
    return this.entries.some(
      ({ status, kept }) => (status === "queued" || status === "uploading") && !kept,
    );
  }
  /** Closing the page asks first only while a file would be lost by it. */
  private warn() {
    if (!this.closed && this.lost())
      this.leave ??= warnBeforeLeaving(() => this.lost(), { within: "/photos" });
    else {
      this.leave?.();
      this.leave = undefined;
    }
  }
  /** A phone that locks its screen stops the upload. */
  private async awake() {
    if (this.screen || !("wakeLock" in navigator) || document.hidden) return;
    try {
      const screen = await navigator.wakeLock.request("screen");
      if (!this.active || this.closed || this.screen) {
        void screen.release();
        return;
      }
      this.screen = screen;
      // The browser takes it back when the page is hidden; the next file asks again.
      screen.addEventListener("release", () => {
        if (this.screen === screen) this.screen = undefined;
      });
    } catch {
      /* Refused, for example to save the battery. */
    }
  }
  private sleep() {
    void this.screen?.release().catch(() => {});
    this.screen = undefined;
  }
}
/** Leaves as much again for the pod's own work and other apps. */
async function hasRoom(size: number): Promise<boolean> {
  try {
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    return quota - usage > size * 2 + 100 * 2 ** 20;
  } catch {
    // Older browsers don't say; a refused write is noticed.
    return true;
  }
}
