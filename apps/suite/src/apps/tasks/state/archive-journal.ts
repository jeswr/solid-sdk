// AUTHORED-BY Claude Opus 5.5
/**
 * Archives and restores that were started but not confirmed. The sidebar hides an archived
 * project at once, before its tracker write lands; a reload or navigation in that window would
 * otherwise drop the archive silently (sst-9w43). The next Tasks start resumes each entry still
 * recorded here. Entries live under the read cache's prefix, so sign-out and stale-account purges
 * remove them.
 *
 * The journal is shared by every tab of one account, so each entry names the tab that owns it,
 * when it was recorded, and is guarded by a Web Lock named for its project while it runs. A tab
 * resumes only entries whose lock is free (the owner left), removes only entries it owns, and
 * drops a left entry older than `JOURNAL_MAX_AGE`, which a later visit must not replay over
 * changes made since on another device. An entry whose owner still runs it never expires.
 * Without Web Locks a tab cannot tell a live owner from one that left, so nothing is recorded
 * or resumed.
 */
import { z } from "zod";
import { cacheKey } from "./offline-cache-key";

/** An archive (with its children choice and confirmed scope) or a restore of a project. */
export type ArchiveIntent =
  | { url: string; kind: "archive"; children: "cascade" | "promote"; scope?: string[] | undefined }
  | { url: string; kind: "unarchive" };
export type PendingArchive = ArchiveIntent & { owner: string; at: number };

export interface ArchiveJournal {
  /** Every recorded entry, whichever tab owns it. */
  entries(): PendingArchive[];
  /** Record the intent while `run` is in flight; the entry is removed when it settles. */
  track<T>(intent: ArchiveIntent, run: () => Promise<T>): Promise<T>;
  /**
   * Hand each entry whose owner has left to `run`, holding its lock meanwhile. The entry is
   * re-owned by this tab and removed when `run` settles; `run` returns undefined when there is
   * nothing left to do. A left entry older than `JOURNAL_MAX_AGE` is removed instead.
   */
  resume(run: (entry: PendingArchive) => Promise<unknown> | undefined): void;
}

/** An unconfirmed archive whose owner left, older than this, is dropped instead of replayed. */
export const JOURNAL_MAX_AGE = 60 * 60 * 1000;

const schema = z.array(
  z.union([
    z.object({
      url: z.string(),
      kind: z.literal("archive"),
      children: z.enum(["cascade", "promote"]),
      scope: z.array(z.string()).optional(),
      owner: z.string(),
      at: z.number(),
    }),
    z.object({
      url: z.string(),
      kind: z.literal("unarchive"),
      owner: z.string(),
      at: z.number(),
    }),
  ]),
);
export const archiveJournalKey = (webId: string, storageUrl: string) =>
  `${cacheKey(webId, storageUrl)}\u0000archives`;

type Locks = Pick<LockManager, "request">;
export interface ArchiveJournalOptions {
  /** This tab's identity; entries it records carry it. */
  owner?: string;
  /** Web Locks; without them the journal records and resumes nothing. */
  locks?: Locks | undefined;
  now?: () => number;
}

const ignore = () => {};

export function archiveJournal(
  key: string,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined,
  options: ArchiveJournalOptions = {},
): ArchiveJournal {
  const { owner = crypto.randomUUID(), now = Date.now } = options;
  const locks = "locks" in options ? options.locks : browserLocks();
  const lockName = (url: string) => `${key}\u0000${url}`;
  const read = (): PendingArchive[] => {
    try {
      return schema.parse(JSON.parse(storage?.getItem(key) ?? "[]"));
    } catch {
      return [];
    }
  };
  const save = (next: PendingArchive[]) => {
    try {
      if (next.length) storage?.setItem(key, JSON.stringify(next));
      else storage?.removeItem(key);
    } catch {
      /* Unavailable storage: the archive still runs, only without the reload guard. */
    }
  };
  const entries = read;
  const put = (entry: PendingArchive) =>
    save([...read().filter((item) => item.url !== entry.url), entry]);
  const remove = (url: string, by: string) => {
    const all = read();
    const next = all.filter((item) => item.url !== url || item.owner !== by);
    if (next.length !== all.length) save(next);
  };
  const removeOwn = (url: string) => remove(url, owner);
  return {
    entries,
    track(intent, run) {
      let done = false;
      const settled = run().finally(() => {
        done = true;
        removeOwn(intent.url);
      });
      // Recorded only once the lock is held, so another tab never sees an unguarded entry.
      const hold = () => {
        if (!done) put({ ...intent, owner, at: now() });
        return settled.then(ignore, ignore);
      };
      if (locks)
        void locks.request(lockName(intent.url), { mode: "exclusive" }, hold).catch(ignore);
      return settled;
    },
    resume(run) {
      // Without Web Locks a live owner's entry looks left: resuming it could run it twice.
      if (!locks) return;
      for (const entry of read()) {
        const take = async () => {
          // The owner may have finished between the listing and the lock.
          const current = read().find(
            (item) => item.url === entry.url && item.owner === entry.owner,
          );
          if (!current) return;
          // Expired only here, with its lock free: a live owner's entry is never dropped.
          if (now() - current.at >= JOURNAL_MAX_AGE) return remove(current.url, current.owner);
          put({ ...current, owner });
          try {
            await run(current);
          } finally {
            removeOwn(current.url);
          }
        };
        void locks
          .request(lockName(entry.url), { ifAvailable: true }, (lock) =>
            lock ? take() : undefined,
          )
          .catch(ignore);
      }
    },
  };
}

function browserLocks(): Locks | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.locks;
}

export function localStorageOrUndefined(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
