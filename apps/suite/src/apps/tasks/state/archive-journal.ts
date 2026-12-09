// AUTHORED-BY Claude Opus 5.5
/**
 * Archives that were started but not confirmed. The sidebar hides an archived project at once,
 * before its tracker write lands; a reload or navigation in that window would otherwise drop the
 * archive silently (sst-9w43). The next Tasks start resumes each entry still recorded here.
 * Entries live under the read cache's prefix, so sign-out and stale-account purges remove them.
 */
import { z } from "zod";
import { cacheKey } from "./offline-cache-key";

export interface PendingArchive {
  url: string;
  children: "cascade" | "promote";
  scope?: string[] | undefined;
}
export interface ArchiveJournal {
  entries(): PendingArchive[];
  add(entry: PendingArchive): void;
  remove(url: string): void;
}
const schema = z.array(
  z.object({
    url: z.string(),
    children: z.enum(["cascade", "promote"]),
    scope: z.array(z.string()).optional(),
  }),
);
export const archiveJournalKey = (webId: string, storageUrl: string) =>
  `${cacheKey(webId, storageUrl)}\u0000archives`;

export function archiveJournal(
  key: string,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined,
): ArchiveJournal {
  const entries = (): PendingArchive[] => {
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
  return {
    entries,
    add: (entry) => save([...entries().filter((item) => item.url !== entry.url), entry]),
    remove: (url) => save(entries().filter((item) => item.url !== url)),
  };
}

export function localStorageOrUndefined(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
