// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * What the person asked for and this device has not finished, kept for the next time Music opens:
 * the sharing that has to end, and the files of deleted songs. It belongs to one account.
 */
import { withBrowserLock } from "@/lib/browser-lock";
import { isStrongEtag } from "@/lib/strong-etag";

type Account = { readonly webId: string; readonly storageUrl: string };
const keyOf = (prefix: string, { webId, storageUrl }: Account) =>
  `${prefix}${JSON.stringify([webId, storageUrl])}`;

/** The entries of one kind. Where a browser keeps nothing, they last as long as the page. */
export function kept<T>(
  prefix: string,
  account: Account,
  valid: (value: unknown) => value is T,
  id: (entry: T) => string = (entry) => JSON.stringify(entry),
) {
  const key = keyOf(prefix, account);
  let here: readonly T[] = [];
  let seen: readonly T[] = [];
  let readable = false;
  let refused = false;
  const load = (): readonly T[] => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      const latest = Array.isArray(stored) ? stored.filter(valid) : [];
      readable = true;
      if (refused) {
        // A tab that ran out of space still has its own Undo. Preserve
        // additions, changes and removals another tab made in the meantime.
        const before = new Map(seen.map((entry) => [id(entry), JSON.stringify(entry)]));
        const current = new Set(latest.map(id));
        const changed = latest.filter((entry) => before.get(id(entry)) !== JSON.stringify(entry));
        const changedIds = new Set(changed.map(id));
        here = [
          ...here.filter((entry) => {
            const key = id(entry);
            return !changedIds.has(key) && (!before.has(key) || current.has(key));
          }),
          ...changed,
        ];
      } else here = latest;
      seen = latest;
    } catch {
      readable = false;
    }
    return here;
  };
  return {
    load,
    change(next: (now: readonly T[]) => readonly T[]): void {
      here = next(load());
      if (!readable) {
        refused = true;
        return;
      }
      try {
        if (here.length) localStorage.setItem(key, JSON.stringify(here));
        else localStorage.removeItem(key);
        seen = here;
        refused = false;
      } catch {
        refused = true;
        // Private browsing, or a full disk.
      }
    },
  };
}

export const ENDINGS_PREFIX = "music:endings:1:";
/** Shared folders that are to be closed and deleted, by name. */
export function unfinishedEndings(account: Account) {
  const store = kept(
    ENDINGS_PREFIX,
    account,
    (value): value is string => typeof value === "string",
  );
  return {
    folders: (): ReadonlySet<string> => new Set(store.load()),
    add: (folder: string) => store.change((now) => [...new Set([...now, folder])]),
    remove: (folder: string) => store.change((now) => now.filter((name) => name !== folder)),
  };
}

export const FILES_PREFIX = "music:deleted-files:1:";
/** Another tab leaves the files of a deletion alone for this long: Undo may still be offered. */
const OFFERED_MS = 60_000;
export interface DeletedFiles {
  readonly id: string;
  /** When they were deleted, or 0 once that can't be undone any more. */
  readonly at: number;
  readonly files: readonly string[];
  /** Without a matching copy of this version in Trash, leave the original alone. */
  readonly versions?: Readonly<Record<string, string>>;
}
const isDeletedFiles = (value: unknown): value is DeletedFiles => {
  const { id, at, files, versions } = (value ?? {}) as Partial<DeletedFiles>;
  return (
    typeof id === "string" &&
    typeof at === "number" &&
    Array.isArray(files) &&
    files.every((file) => typeof file === "string") &&
    (versions === undefined ||
      (versions !== null &&
        typeof versions === "object" &&
        Object.values(versions).every(isStrongEtag)))
  );
};
/**
 * The files of deleted songs, which stay in the pod for as long as Undo is offered. `remove`
 * answers with the files that it could not delete yet; they are tried again the next time.
 */
export function deletedFiles(
  account: Account,
  remove:
    | ((
        files: readonly string[],
        versions?: Readonly<Record<string, string>>,
      ) => Promise<readonly string[]>)
    | {
        finishBatch: (entries: readonly DeletedFiles[]) => Promise<readonly string[]>;
      },
) {
  const store = kept(FILES_PREFIX, account, isDeletedFiles, (entry) => entry.id);
  const find = (id: string) => store.load().find((entry) => entry.id === id && entry.at > 0);
  const others = (id: string) => (entry: DeletedFiles) => entry.id !== id;
  /** One at a time in all tabs, so that Undo never meets a deletion half way. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> =>
    withBrowserLock(`music-deleted-files:${account.storageUrl}`, work);
  const finish = (due: (entry: DeletedFiles) => boolean) =>
    inTurn(async () => {
      // End only offers that are still due when the lock becomes available.
      // Deduplicate the work in one scan and merge the result into the latest
      // stored queue, including offers made while the network was busy.
      const finishing = new Set<string>();
      store.change((now) => now.map((entry) => {
        if (!due(entry)) return entry;
        finishing.add(entry.id);
        return { ...entry, at: 0 };
      }));
      const current = store.load();
      const offered = new Set(current.flatMap(({ at, files }) => at > 0 ? files : []));
      const entries = current
        .filter(({ id, at }) => finishing.has(id) && at === 0)
        .map((entry) => ({ ...entry, files: entry.files.filter((url) => !offered.has(url)) }));
      if (!entries.length) return;
      const remaining = new Set<string>();
      if (typeof remove === "function") {
        for (const { id, files, versions } of entries) {
          if (!store.load().some((entry) => entry.id === id && entry.at === 0)) continue;
          const left = await (versions ? remove(files, versions) : remove(files)).catch(() => files);
          for (const file of left) remaining.add(file);
        }
      } else {
        const left = await remove.finishBatch(entries).catch(() => entries.flatMap(({ files }) => files));
        for (const file of left) remaining.add(file);
      }
      store.change((now) =>
        now.flatMap((entry) => {
          if (!finishing.has(entry.id) || entry.at !== 0) return [entry];
          const files = entry.files.filter((file) => remaining.has(file));
          return files.length ? [{ ...entry, files }] : [];
        }),
      );
    });
  return {
    /** A replaced picture can also belong to a deleted song whose Undo is still open. */
    async discard(
      files: readonly string[],
      versions?: Readonly<Record<string, string>>,
    ): Promise<void> {
      if (!files.length) return;
      const id = crypto.randomUUID();
      store.change((now) => [...now, { id, at: 0, files, ...(versions && { versions }) }]);
      await finish((entry) => entry.id === id);
    },
    /** Remembers them; without `whileOffered` they are deleted when Music next looks. */
    keep(
      files: readonly string[],
      id: string = crypto.randomUUID(),
      versions?: Readonly<Record<string, string>>,
    ): string {
      if (files.length)
        store.change((now) => [
          ...now,
          { id, at: Date.now(), files, ...(versions && { versions }) },
        ]);
      return id;
    },
    /** Deletes them once Undo has been offered for `ms` and is not `held` open; `ended` is told. */
    whileOffered(id: string, ms: number, held: () => boolean, ended: () => void): void {
      const look = () => {
        if (!find(id)) return;
        if (held()) {
          store.change((now) =>
            now.map((one) => (one.id === id ? { ...one, at: Date.now() } : one)),
          );
          setTimeout(look, 1_500);
          return;
        }
        ended();
        void finish((entry) => entry.id === id);
      };
      setTimeout(look, ms);
    },
    /** For Undo: they are needed after all. Undefined when it is too late. */
    take: (id: string): Promise<readonly string[] | undefined> =>
      inTurn(async () => {
        const entry = find(id);
        if (entry) store.change((now) => now.filter(others(id)));
        return entry?.files;
      }),
    /** These are about to be used again, so no deletion that is still to come takes them. */
    needed: (urls: readonly string[]): Promise<void> =>
      inTurn(async () => {
        const again = new Set(urls);
        if (!store.load().some(({ files }) => files.some((file) => again.has(file)))) return;
        store.change((now) =>
          now
            .map((one) => ({ ...one, files: one.files.filter((file) => !again.has(file)) }))
            // Undo asks for its entry, also when that has no file left to delete.
            .filter(({ at, files }) => at > 0 || files.length > 0),
        );
      }),
    /** Finishes what a page that closed has left. */
    async takeUp(): Promise<void> {
      const due = ({ at }: DeletedFiles) => Math.abs(Date.now() - at) > OFFERED_MS;
      if (store.load().some(due)) await finish(due);
    },
  };
}
