// AUTHORED-BY Claude Opus 5.6
import { MOODS } from "@jeswr/solid-journal";
import { z } from "zod";

/**
 * Unsaved entries, kept in this browser only. Each draft belongs to one account and one pod,
 * is removed once the pod has the entry, and never outlives the account's session: signing out
 * removes it, as does opening Journal after signing out elsewhere. Photos are not kept.
 */
const schema = z.object({
  id: z.string().min(1),
  /** The saved entry being edited, with the version the edit started from. */
  entry: z.object({ url: z.string(), etag: z.string() }).optional(),
  created: z.iso.datetime(),
  title: z.string(),
  text: z.string(),
  mood: z.enum(MOODS).optional(),
  tags: z.array(z.string()),
  location: z.string(),
  weather: z.string(),
  images: z.array(z.string()),
  updated: z.number(),
});
export type JournalDraft = z.infer<typeof schema>;
export interface DraftAccount {
  webId: string;
  storageUrl: string;
}
type DraftStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

const PREFIX = "journal:draft:1:";
const keyFor = (account: DraftAccount, id: string) =>
  `${PREFIX}${JSON.stringify([account.webId, account.storageUrl, id])}`;
function ownerOf(key: string): [webId: unknown, storageUrl: unknown] | undefined {
  if (!key.startsWith(PREFIX)) return undefined;
  try {
    const [webId, storageUrl] = JSON.parse(key.slice(PREFIX.length));
    return [webId, storageUrl];
  } catch {
    return [undefined, undefined];
  }
}
function draftKeys(storage: DraftStorage, wanted: (webId: unknown, root: unknown) => boolean) {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    const owner = key === null ? undefined : ownerOf(key);
    if (owner && wanted(...owner)) keys.push(key as string);
  }
  return keys;
}
/** Remove the drafts of every account that `keep` does not list, such as one that signed out. */
export function purgeDrafts(
  storage: () => DraftStorage,
  keep: (account: { webId: unknown; storageUrl: unknown }) => boolean,
): void {
  try {
    const store = storage();
    for (const key of draftKeys(store, (webId, storageUrl) => !keep({ webId, storageUrl })))
      store.removeItem(key);
  } catch {
    // Blocked storage holds no drafts.
  }
}

export function createJournalDrafts(
  storage: () => DraftStorage,
  account: DraftAccount,
  /** False once the account was switched away or signed out: nothing may be written then. */
  active: () => boolean = () => true,
) {
  const listeners = new Set<() => void>();
  /** Drafts handed to the pod: their entry shows in the timeline, so they are not offered. */
  const sending = new Set<string>();
  const read = (): JournalDraft[] => {
    try {
      const store = storage();
      return draftKeys(
        store,
        (webId, root) => webId === account.webId && root === account.storageUrl,
      )
        .flatMap((key) => {
          try {
            const draft = schema.parse(JSON.parse(store.getItem(key) as string));
            return sending.has(draft.id) ? [] : [draft];
          } catch {
            // One damaged draft does not hide the others.
            return [];
          }
        })
        .sort((a, b) => b.updated - a.updated);
    } catch {
      return [];
    }
  };
  let snapshot = read();
  const changed = () => {
    snapshot = read();
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Another tab may have written or finished a draft. */
    refresh: changed,
    /** Synchronous, so the words are kept however the page goes away. False when they are not. */
    put(draft: JournalDraft): boolean {
      if (!active()) return false;
      try {
        storage().setItem(keyFor(account, draft.id), JSON.stringify(draft));
      } catch {
        return false;
      }
      changed();
      return true;
    },
    /** The entry is on its way to the pod. The draft stays stored until `remove`. */
    send(id: string) {
      sending.add(id);
      changed();
    },
    remove(id: string) {
      sending.delete(id);
      try {
        storage().removeItem(keyFor(account, id));
      } catch {
        // Nothing was stored.
      }
      changed();
    },
  };
}
export type JournalDrafts = ReturnType<typeof createJournalDrafts>;
