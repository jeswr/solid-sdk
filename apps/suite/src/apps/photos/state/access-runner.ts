// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import type {
  AccessJob,
  JobContext,
  JobResult,
  UnreadableAlbumError,
} from "../lib/data/access-jobs";
import type { PhotoStorage } from "../lib/model";
import { PHOTO_ACCESS_PREFIX, type Saved, type SavedJob, withoutPeople } from "./access-saved";

export type NewJob = AccessJob extends infer Job
  ? Job extends AccessJob
    ? Omit<Job, "id">
    : never
  : never;
export interface AccessProgress {
  readonly done: number;
  readonly total: number;
}
interface Opened {
  readonly session: PodSession;
  readonly io: PhotoStorage;
}
/** Without tab locks nobody can tell that a tab is gone. No write is under way for this long. */
const ABANDONED_MS = 24 * 60 * 60 * 1000;
/** Longer than the server can take to finish a request whose tab has closed. */
const LANDING_MS = 60_000;
const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

const FAILED: Record<AccessJob["op"], string> = {
  open: "Some photos couldn't be shared. People with access may not see all of them yet.",
  close: "Some photos may still be open to people you removed.",
  seal: "Some photos that you deleted may still be open to people they were shared with.",
  unseal: "Some restored photos couldn't be shared again.",
};

/**
 * Carries out changes to who can open photos, one at a time, for one account. It belongs to the
 * browser tab, not to a page: a change goes on when the person moves to another app, for as long
 * as the account can still be used, and what is left is kept on this device and taken up again
 * the next time Photos opens. A change stays kept until every file of it has been confirmed.
 */
export class AccessRunner {
  private memory: Saved = { jobs: [], sealed: {} };
  private opened: Opened | undefined;
  private open = 0;
  private readonly queued = new Map<
    string,
    { readonly refs: readonly string[]; readonly done: Promise<JobResult | undefined> }
  >();
  /** Prepared changes that wait for a write here, or for the tab that makes it to be done. */
  private readonly awaited = new Set<string>();
  /** Changes of a tab that is gone, once a write that it had sent must have reached the server. */
  private readonly landed = new Set<string>();
  private readonly notices = new Map<string, AccessJob>();
  private queue: Promise<unknown> = Promise.resolve();
  private busy = 0;
  private release: (() => void) | undefined;
  private current: AccessProgress | undefined;
  private readonly listeners = new Set<() => void>();
  constructor(private readonly key: string) {}

  /** Photos opened for this account: take up what an earlier visit left. Returns the closing. */
  attach(opened: Opened): () => void {
    this.opened = opened;
    this.open += 1;
    const takeUp = () => {
      if (!this.open) return;
      for (const job of this.read().jobs) {
        if (this.queued.has(job.id) || this.awaited.has(job.id)) continue;
        if (job.prepared === undefined) void this.start(job, true);
        else void this.inherit(job);
      }
    };
    takeUp();
    // What is running may have stalled while there was no connection, so it gets another try too.
    const online = () => {
      const running = this.idle();
      takeUp();
      void running.then(takeUp, takeUp);
    };
    window.addEventListener("online", online);
    return () => {
      this.open -= 1;
      window.removeEventListener("online", online);
    };
  }
  /**
   * Takes up a change that another tab prepared, once that tab is done with it or gone. A tab that
   * closed may have sent its write just before, so the change runs once more when that has landed.
   */
  private async inherit(job: SavedJob) {
    this.awaited.add(job.id);
    // Lasts until the owner lets go; without locks, a run before the write keeps the change.
    await locks()
      ?.request(this.ownerLock(job), () => {})
      .catch(() => {});
    await this.start(job, true);
    if (this.read().jobs.some(({ id, prepared }) => id === job.id && prepared !== undefined)) {
      await new Promise((resolve) => setTimeout(resolve, LANDING_MS));
      this.landed.add(job.id);
      void this.start(job, true);
    }
    this.awaited.delete(job.id);
  }
  /**
   * Runs a change once more when a write that was given up on must have reached the server. It
   * stays kept as prepared until then, so another visit takes it up if this tab closes.
   */
  private async lookAgain(job: AccessJob, first: Promise<unknown>) {
    await first.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, LANDING_MS));
    this.keep(job);
    await this.start(job).catch(() => {});
  }
  private ownerLock = ({ id }: AccessJob) => `${this.key}:${id}`;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  progress = () => this.current;

  /**
   * Keeps a change before the write that it follows, so that closing the tab between the two
   * loses nothing. `run` it once that write has settled, whether or not it went through: the job
   * reads what applies then. Nothing happened after all: `cancel`.
   */
  prepare(change: NewJob) {
    const job = { ...change, id: crypto.randomUUID() } as AccessJob;
    const release = this.hold();
    let used = false;
    let letGo = () => {};
    // The browser ends this lock with the tab, however it closes, and asks for it before the
    // change can be seen by another tab.
    void locks()
      ?.request(
        this.ownerLock(job),
        () =>
          new Promise<void>((resolve) => {
            if (used) resolve();
            letGo = resolve;
          }),
      )
      .catch(() => {});
    this.awaited.add(job.id);
    this.keep({ ...job, prepared: Date.now() });
    const settle = () => {
      this.awaited.delete(job.id);
      letGo();
      release();
    };
    return {
      /** `late`: the write was given up on, so it may still reach the server after this run. */
      run: ({ late = false } = {}): Promise<JobResult | undefined> => {
        if (used) return this.queued.get(job.id)?.done ?? Promise.resolve(undefined);
        used = true;
        if (late) {
          const done = this.enqueue(job, false);
          release();
          this.repeat(job);
          void this.lookAgain(job, done).finally(settle);
          return done;
        }
        // Whatever ran before the write settled saw the old access, and settles nothing.
        this.keep(job);
        const done = this.enqueue(job, false);
        settle();
        this.repeat(job);
        return done;
      },
      cancel: () => {
        if (used) return;
        used = true;
        this.save((saved) => {
          saved.jobs = saved.jobs.filter(({ id }) => id !== job.id);
        });
        settle();
      },
    };
  }
  add(change: NewJob): Promise<JobResult | undefined> {
    return this.prepare(change).run();
  }
  /** Settles once the changes waiting now have been tried. */
  async idle(): Promise<void> {
    await Promise.all([...this.queued.values()].map(({ done }) => done));
  }
  /** Settles once the changes of these photos waiting now have been tried, or after `ms`. */
  async settled(refs: ReadonlySet<string>, ms: number): Promise<void> {
    const waiting = [...this.queued.values()].filter((job) =>
      job.refs.some((ref) => refs.has(ref)),
    );
    if (!waiting.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(waiting.map(({ done }) => done)),
      new Promise((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
    clearTimeout(timer);
  }
  /** Photos that are gone for good need no record of who could open them. */
  dropSealed(refs: readonly string[]) {
    this.save((saved) => {
      for (const ref of refs) delete saved.sealed[ref];
    });
  }
  /** Signing out: see `withoutPeople`. */
  forgetPeople() {
    this.save(withoutPeople);
  }

  /** A newer change of the same photos settles an older failure: its notice goes, it runs again. */
  private repeat(newer: AccessJob) {
    const target = "target" in newer ? newer.target : undefined;
    const refs = new Set(newer.refs);
    for (const job of [...this.notices.values()])
      if (
        ("target" in job && job.target === target) ||
        (target === undefined && job.refs.some((ref) => refs.has(ref)))
      )
        void this.start(job);
  }
  private start(job: AccessJob, kept = false): Promise<JobResult | undefined> {
    return this.queued.get(job.id)?.done ?? this.enqueue(job, kept);
  }
  private enqueue(job: AccessJob, kept: boolean): Promise<JobResult | undefined> {
    if (this.notices.delete(job.id)) toast.dismiss(noticeId(job));
    const settle = this.hold();
    const done: Promise<JobResult | undefined> = this.queue
      .then(() => this.locked(() => this.run(job, kept)))
      .finally(() => {
        if (this.queued.get(job.id)?.done === done) this.queued.delete(job.id);
        this.show(undefined);
        settle();
      });
    this.queued.set(job.id, { refs: job.refs, done });
    this.queue = done.catch(() => {});
    return done;
  }
  private async run(job: AccessJob, kept: boolean): Promise<JobResult | undefined> {
    for (;;) {
      const opened = this.opened;
      const stored = this.read().jobs.find(({ id }) => id === job.id);
      // Another tab may have finished a change that this one found kept.
      if (!opened || (kept && !stored)) return { failed: 0, kept: { photos: 0, albums: [] } };
      let result: JobResult | undefined;
      let reason: unknown;
      try {
        const { runJob } = await import("../lib/data/access-jobs");
        result = await runJob(job, this.context(opened));
      } catch (error) {
        // Something needed for the decision couldn't be read, so nothing was decided.
        reason = error;
      }
      if (result && !result.failed) {
        if (this.forget(job, stored?.prepared)) this.explain(job, result);
        return result;
      }
      // Photos was opened again meanwhile: its new session can finish what the old one couldn't.
      if (this.opened !== opened) continue;
      this.report(job, reason, result?.full);
      return result;
    }
  }
  private context({ session, io }: Opened): JobContext {
    return {
      session,
      io,
      sealed: {
        get: (ref) => this.read().sealed[ref],
        set: (ref, value) =>
          this.save((saved) => {
            if (value?.length) saved.sealed[ref] = value;
            else delete saved.sealed[ref];
          }),
      },
      progress: (done, total) => this.show({ done, total }),
    };
  }
  private report(job: AccessJob, reason: unknown, full = false) {
    this.notices.set(job.id, job);
    // Duck-typed: the class arrives with the work itself, which may be what failed to load.
    const album = (reason as Partial<UnreadableAlbumError> | undefined)?.album;
    const why = album
      ? ` This has to wait, because the album “${album}” couldn't be read.`
      : full
        ? " Photos can't keep track of more photos that groups can open. Stop sharing an album that you no longer need with a group first."
        : "";
    toast.error(`${FAILED[job.op]}${why}${this.open ? "" : " Open Photos to finish."}`, {
      id: noticeId(job),
      duration: Number.POSITIVE_INFINITY,
      ...(this.open ? { action: { label: "Try again", onClick: () => void this.start(job) } } : {}),
    });
  }
  private explain(
    job: AccessJob,
    { kept, private: closed = 0, forgotten = 0, partly = 0, open = 0 }: JobResult,
  ) {
    const names = kept.albums.map((name) => `“${name}”`);
    if (names.length)
      toast(
        `${plural(kept.photos, "photo stays", "photos stay")} open to the same people, because ${
          kept.photos === 1 ? "it is" : "they are"
        } also in ${new Intl.ListFormat(undefined).format(names)}.`,
        { duration: 15_000 },
      );
    if (job.op === "unseal" && closed)
      toast(
        `${plural(closed, "restored photo is", "restored photos are")} private to you now. To share ${
          closed === 1 ? "it" : "them"
        } with an album again, take ${closed === 1 ? "it" : "them"} out of the album and add ${
          closed === 1 ? "it" : "them"
        } back.`,
        { duration: 15_000 },
      );
    if (open)
      toast(
        `${plural(open, "restored photo is", "restored photos are")} still shared. The people who could open ${
          open === 1 ? "it" : "them"
        } before can open ${open === 1 ? "it" : "them"} again.`,
        { duration: 15_000 },
      );
    if (partly)
      toast(
        `${plural(partly, "restored photo is", "restored photos are")} still open to some of the people ${
          partly === 1 ? "it was" : "they were"
        } shared with. To close ${partly === 1 ? "it" : "them"}, stop sharing ${
          partly === 1 ? "it" : "them"
        } or take ${partly === 1 ? "it" : "them"} out of the shared album.`,
        { duration: 15_000 },
      );
    if (forgotten)
      toast(
        `${plural(forgotten, "restored photo", "restored photos")} that you had shared directly ${
          forgotten === 1 ? "is" : "are"
        } private to you now, because signing out cleared who could open ${
          forgotten === 1 ? "it" : "them"
        }. Share ${forgotten === 1 ? "it" : "them"} again if you want to.`,
        { duration: 15_000 },
      );
  }
  /** Leaving asks first while a change is unfinished. Returns the release. */
  private hold(): () => void {
    this.busy += 1;
    this.release ??= warnBeforeLeaving(undefined, { within: "/photos" });
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.busy -= 1;
      if (this.busy) return;
      this.release?.();
      this.release = undefined;
    };
  }
  private show(progress: AccessProgress | undefined) {
    if (this.current === progress) return;
    this.current = progress;
    for (const listener of this.listeners) listener();
  }
  /** Two tabs never work on the same account's photos at once. */
  private locked<T>(work: () => Promise<T>): Promise<T> {
    return (locks()?.request(this.key, work) as Promise<T> | undefined) ?? work();
  }
  private keep(job: SavedJob) {
    this.save((saved) => {
      saved.jobs = [...saved.jobs.filter(({ id }) => id !== job.id), job];
    });
  }
  /**
   * A change is done. One that was only prepared when the run began (`prepared`) stays kept if its
   * write settled meanwhile, or if the write may still be made or land. Returns whether the run
   * could settle it.
   */
  private forget({ id }: AccessJob, prepared: number | undefined): boolean {
    if (
      prepared !== undefined &&
      !(locks() ? this.landed.has(id) : Date.now() - prepared >= ABANDONED_MS)
    )
      return false;
    this.save((saved) => {
      saved.jobs = saved.jobs.filter((job) => job.id !== id || job.prepared !== prepared);
    });
    return true;
  }
  private read(): Saved {
    try {
      const text = localStorage.getItem(this.key);
      const saved = text ? (JSON.parse(text) as Partial<Saved>) : {};
      // What storage could not take is still in memory.
      const newer = new Set(this.memory.jobs.map(({ id }) => id));
      return {
        jobs: [...(saved.jobs ?? []).filter(({ id }) => !newer.has(id)), ...this.memory.jobs],
        sealed: { ...saved.sealed, ...this.memory.sealed },
      };
    } catch {
      return structuredClone(this.memory);
    }
  }
  private save(change: (saved: Saved) => void) {
    const saved = this.read();
    change(saved);
    try {
      if (saved.jobs.length || Object.keys(saved.sealed).length)
        localStorage.setItem(this.key, JSON.stringify(saved));
      else localStorage.removeItem(this.key);
      this.memory = { jobs: [], sealed: {} };
    } catch {
      // Storage is full or blocked: the change still runs, but only in this visit.
      this.memory = saved;
    }
  }
}
const locks = () => (typeof navigator === "undefined" ? undefined : navigator.locks);
const noticeId = ({ id }: AccessJob) => `photos-access:${id}`;

const keyFor = (mode: string, webId: string, storageUrl: string) =>
  `${PHOTO_ACCESS_PREFIX}${JSON.stringify([mode, webId, storageUrl])}`;
const runners = new Map<string, AccessRunner>();
/** Signing out keeps only unfinished changes, which would otherwise leave photos open. */
let cleaning = false;
function cleanAtSignOut() {
  if (cleaning) return;
  cleaning = true;
  onBeforeSignOut(async ({ kind, webId, storageUrl }) =>
    runners.get(keyFor(kind, webId, storageUrl))?.forgetPeople(),
  );
}
export function accessRunner(
  session: Pick<PodSession, "mode" | "webId" | "storageUrl">,
): AccessRunner {
  cleanAtSignOut();
  const key = keyFor(session.mode, session.webId, session.storageUrl);
  let runner = runners.get(key);
  if (!runner) {
    runner = new AccessRunner(key);
    runners.set(key, runner);
  }
  return runner;
}
