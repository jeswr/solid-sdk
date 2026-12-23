// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import type { AccessJob, JobContext, JobResult, Sealed } from "../lib/data/access-jobs";
import type { PhotoStorage } from "../lib/model";

export type NewJob = AccessJob extends infer Job
  ? Job extends AccessJob
    ? Omit<Job, "id">
    : never
  : never;
export interface AccessProgress {
  readonly done: number;
  readonly total: number;
}
interface Saved {
  jobs: AccessJob[];
  sealed: Record<string, Sealed>;
}
interface Opened {
  readonly session: PodSession;
  readonly io: PhotoStorage;
}
const PREFIX = "suite.photos.access.v1:";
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
  private readonly queued = new Map<string, Promise<JobResult | undefined>>();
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
    for (const job of this.read().jobs) if (!this.queued.has(job.id)) void this.start(job, true);
    return () => {
      this.open -= 1;
    };
  }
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
   * reads what applies then. Nothing happened after all: `cancel`. `offered`: the write is only
   * offered to the person so far, so leaving needs no warning yet.
   */
  prepare(change: NewJob, offered = false) {
    const job = { ...change, id: crypto.randomUUID() } as AccessJob;
    this.save((saved) => {
      saved.jobs.push(job);
    });
    const settle = offered ? () => {} : this.hold();
    let used = false;
    return {
      run: (): Promise<JobResult | undefined> => {
        if (used) return this.queued.get(job.id) ?? Promise.resolve(undefined);
        used = true;
        const done = this.start(job);
        settle();
        this.repeat(job);
        return done;
      },
      cancel: () => {
        if (used) return;
        used = true;
        this.forget(job);
        settle();
      },
    };
  }
  add(change: NewJob): Promise<JobResult | undefined> {
    return this.prepare(change).run();
  }
  /** Settles once the changes waiting now have been tried. */
  async idle(): Promise<void> {
    await Promise.all(this.queued.values());
  }
  /** Photos that are gone for good need no record of who could open them. */
  dropSealed(refs?: readonly string[]) {
    this.save((saved) => {
      for (const ref of refs ?? Object.keys(saved.sealed)) delete saved.sealed[ref];
    });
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
    const waiting = this.queued.get(job.id);
    if (waiting) return waiting;
    if (this.notices.delete(job.id)) toast.dismiss(noticeId(job));
    const settle = this.hold();
    const done = this.queue
      .then(() => this.locked(() => this.run(job, kept)))
      .finally(() => {
        this.queued.delete(job.id);
        this.show(undefined);
        settle();
      });
    this.queued.set(job.id, done);
    this.queue = done.catch(() => {});
    return done;
  }
  private async run(job: AccessJob, kept: boolean): Promise<JobResult | undefined> {
    for (;;) {
      const opened = this.opened;
      // Another tab may have finished a change that this one found kept.
      if (!opened || (kept && !this.read().jobs.some(({ id }) => id === job.id)))
        return { failed: 0, kept: { photos: 0, albums: [] } };
      let result: JobResult | undefined;
      try {
        const { runJob } = await import("../lib/data/access-jobs");
        result = await runJob(job, this.context(opened));
      } catch {
        // Something needed for the decision couldn't be read, so nothing was decided.
      }
      if (result && !result.failed) {
        this.forget(job);
        this.explain(job, result);
        return result;
      }
      // Photos was opened again meanwhile: its new session can finish what the old one couldn't.
      if (this.opened !== opened) continue;
      this.report(job);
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
  private report(job: AccessJob) {
    this.notices.set(job.id, job);
    toast.error(`${FAILED[job.op]}${this.open ? "" : " Open Photos to finish."}`, {
      id: noticeId(job),
      duration: Number.POSITIVE_INFINITY,
      ...(this.open ? { action: { label: "Try again", onClick: () => void this.start(job) } } : {}),
    });
  }
  private explain(job: AccessJob, { kept, private: closed = 0 }: JobResult) {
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
  }
  /** Leaving asks first while a change is unfinished. Returns the release. */
  private hold(): () => void {
    this.busy += 1;
    this.release ??= warnBeforeLeaving();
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
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    return locks ? (locks.request(this.key, work) as Promise<T>) : work();
  }
  private forget({ id }: AccessJob) {
    this.save((saved) => {
      saved.jobs = saved.jobs.filter((job) => job.id !== id);
    });
  }
  private read(): Saved {
    try {
      const text = localStorage.getItem(this.key);
      const saved = text ? (JSON.parse(text) as Partial<Saved>) : {};
      // What storage could not take is still in memory.
      const known = new Set(saved.jobs?.map(({ id }) => id));
      return {
        jobs: [...(saved.jobs ?? []), ...this.memory.jobs.filter(({ id }) => !known.has(id))],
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
const noticeId = ({ id }: AccessJob) => `photos-access:${id}`;

const keyFor = (mode: string, webId: string, storageUrl: string) =>
  `${PREFIX}${JSON.stringify([mode, webId, storageUrl])}`;
const runners = new Map<string, AccessRunner>();
/** Signing out keeps only unfinished changes, which would otherwise leave photos open. */
let cleaning = false;
function cleanAtSignOut() {
  if (cleaning) return;
  cleaning = true;
  onBeforeSignOut(async ({ kind, webId, storageUrl }) =>
    runners.get(keyFor(kind, webId, storageUrl))?.dropSealed(),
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
