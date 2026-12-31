// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { type EntryData, type JournalEntry, MOODS } from "@jeswr/solid-journal";
import { z } from "zod";

/**
 * Unsaved entries, kept in this browser only. Each draft belongs to one account and one pod,
 * is removed once the pod has the entry, and never outlives the account's session: signing out
 * removes it, as does opening Journal after signing out elsewhere. We keep links to verified
 * uploads, never the photo bytes.
 *
 * An account can move to another storage and stay signed in. Its drafts for the old storage then
 * stay too: they are never saved anywhere unasked, and go when the person says so or signs out.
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
/** A draft written for a storage that the account no longer uses. */
export interface StrandedDraft {
  key: string;
  storageUrl: string;
  draft: JournalDraft;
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
/** Remove the drafts of every person that `keep` does not list, such as one who signed out. */
export function purgeDrafts(storage: () => DraftStorage, keep: (webId: unknown) => boolean): void {
  try {
    const store = storage();
    for (const key of draftKeys(store, (webId) => !keep(webId))) store.removeItem(key);
  } catch {
    // Blocked storage holds no drafts.
  }
}

const parsedJson = (text: string | null): unknown => {
  try {
    return JSON.parse(text as string);
  } catch {
    return undefined;
  }
};
const words = (value: string | undefined) => (value ?? "").trim();
const sameTags = (a: readonly string[] = [], b: readonly string[] = []) =>
  JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort());
/** Whether the pod has this draft: saved just before the page closed, or after leaving Journal. */
export function draftSavedAs(draft: JournalDraft, entry: JournalEntry): boolean {
  if (!entry.etag) return false;
  if (draft.entry && (draft.entry.url !== entry.url || draft.entry.etag === entry.etag))
    return false;
  return draftHasWords(draft, entry);
}

/** Having an earlier paragraph in storage does not mean the last edit is safe. */
export function draftHasWords(draft: JournalDraft | undefined, entry: EntryData): boolean {
  return (
    !!draft &&
    words(entry.text) === words(draft.text) &&
    words(entry.title) === words(draft.title) &&
    words(entry.location) === words(draft.location) &&
    words(entry.weather) === words(draft.weather) &&
    entry.mood === draft.mood &&
    entry.created.getTime() === Date.parse(draft.created) &&
    sameTags(entry.tags, draft.tags) &&
    // Photos added in the editor are in the entry only.
    draft.images.every((image) => entry.images?.includes(image))
  );
}

/** The words may have been stored before the last photo was uploaded. */
export function draftHasPhotos(draft: JournalDraft | undefined, entry: Pick<EntryData, "images">) {
  return (entry.images ?? []).every((image) => draft?.images.includes(image));
}

/** Timestamps alone cannot distinguish two writes in the same clock tick. */
export function sameDraft(a: JournalDraft, b: JournalDraft | undefined): boolean {
  return !!b && JSON.stringify(schema.parse(a)) === JSON.stringify(schema.parse(b));
}

type Expected = JournalDraft | number | null | undefined;
function matches(text: string | null, expected: Expected): boolean {
  if (expected === undefined) return true;
  if (text === null || expected === null) return text === expected;
  const current = schema.parse(JSON.parse(text));
  return typeof expected === "number" ? current.updated === expected : sameDraft(current, expected);
}

export function createJournalDrafts(
  storage: () => DraftStorage,
  account: DraftAccount,
  /** False once the account was switched away or signed out: nothing may be written then. */
  active: () => boolean = () => true,
  /** False once this browser no longer lists the person, as after signing out in another tab. */
  signedIn: () => boolean = () => true,
  /** Whether this person is signed in to that storage here too, so its drafts are not stranded. */
  inUse: (storageUrl: string) => boolean = () => false,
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
  const readStranded = (): StrandedDraft[] => {
    try {
      const store = storage();
      return draftKeys(
        store,
        (webId, root) =>
          webId === account.webId &&
          typeof root === "string" &&
          root !== account.storageUrl &&
          !inUse(root),
      ).flatMap((key) => {
        const parsed = schema.safeParse(parsedJson(store.getItem(key)));
        const [, storageUrl] = ownerOf(key) as [string, string];
        return parsed.success ? [{ key, storageUrl, draft: parsed.data }] : [];
      });
    } catch {
      return [];
    }
  };
  let snapshot = read();
  let stranded = readStranded();
  const changed = () => {
    snapshot = read();
    stranded = readStranded();
    for (const listener of listeners) listener();
  };
  function drop(key: string, expected: Expected, reveal = false): boolean {
    try {
      const store = storage();
      const current = store.getItem(key);
      if (current !== null && !matches(current, expected)) {
        changed();
        return false;
      }
      if (current !== null) store.removeItem(key);
      if (store.getItem(key) === null) {
        changed();
        return true;
      }
    } catch {
      // A failed read must not authorize deletion.
    }
    // The page checks stored drafts against completed saves on every change.
    // Keep an unchanged snapshot stable when the device refuses cleanup.
    if (reveal) changed();
    return false;
  }
  return {
    getSnapshot: () => snapshot,
    /** Drafts of this person for a storage the account no longer uses. */
    getStranded: () => stranded,
    dropStranded(key: string, expected?: JournalDraft) {
      return drop(key, expected);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Another tab may have written or finished a draft. */
    refresh() {
      if (!signedIn()) purgeDrafts(storage, (webId) => webId !== account.webId);
      changed();
    },
    /** What storage has now, which another tab may have written. */
    stored(id: string): JournalDraft | undefined {
      try {
        return schema.parse(JSON.parse(storage().getItem(keyFor(account, id)) as string));
      } catch {
        return undefined;
      }
    },
    /** Synchronous, so the words are kept however the page goes away. False when they are not. */
    put(draft: JournalDraft, expected?: JournalDraft | null): boolean {
      if (!active() || !signedIn()) return false;
      try {
        const store = storage();
        const key = keyFor(account, draft.id);
        if (!matches(store.getItem(key), expected)) return false;
        const text = JSON.stringify(draft);
        store.setItem(key, text);
        if (store.getItem(key) !== text) return false;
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
    /** The pod did not take the entry and it is being written again. */
    recall(id: string) {
      sending.delete(id);
      changed();
    },
    /** A save may finish after another tab has carried on writing. */
    remove(id: string, expected?: Expected) {
      return drop(keyFor(account, id), expected, sending.delete(id));
    },
  };
}
export type JournalDrafts = ReturnType<typeof createJournalDrafts>;
