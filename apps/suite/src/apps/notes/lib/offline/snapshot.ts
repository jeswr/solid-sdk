// AUTHORED-BY Claude Opus 5.5
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { z } from "zod";
import type { StoredNote } from "../model/store";
import { NOTES_SNAPSHOT_PREFIX } from "./keys";
import { storedNoteSchema } from "./stored-note";

export { NOTES_SNAPSHOT_PREFIX };

/** The spec's bound: the most recent notes kept for reading without a connection. */
export const NOTES_SNAPSHOT_LIMIT = 500;
/** Device storage is shared with every app, so the copy is also bounded in size. */
export const NOTES_SNAPSHOT_BYTES = 2_000_000;

type SnapshotStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export interface NotesSnapshot {
  savedAt: string;
  notes: StoredNote[];
  /** How many notes there were; more than `notes` holds once they no longer fit. */
  total: number;
}

/** Namespaced by the full WebID and pod, so accounts never read each other's copy. */
export const notesSnapshotKey = (webId: string, podRoot: string) =>
  `${NOTES_SNAPSHOT_PREFIX}${webId}\u0000${podRoot}`;

const envelope = z.object({
  version: z.literal(1),
  webId: z.string(),
  podRoot: z.string(),
  savedAt: z.string(),
  notes: z.array(storedNoteSchema),
  // Absent from copies written before Notes said how much of the list it shows.
  total: z.number().int().nonnegative().optional(),
});

const recency = (note: StoredNote) => Date.parse(note.modified ?? note.created ?? "") || 0;

/**
 * The most recent notes first, at most {@link NOTES_SNAPSHOT_LIMIT}, without their revision
 * history (version history needs a connection). Older notes are dropped until the copy fits
 * {@link NOTES_SNAPSHOT_BYTES}.
 */
export function selectSnapshotNotes(
  notes: readonly StoredNote[],
  bytes = NOTES_SNAPSHOT_BYTES,
): StoredNote[] {
  const kept: StoredNote[] = [];
  let used = 0;
  for (const note of [...notes].sort((a, b) => recency(b) - recency(a))) {
    if (kept.length === NOTES_SNAPSHOT_LIMIT) break;
    const { localGeneration: _generation, ...rest } = note;
    const copy: StoredNote = { ...rest, revisions: [] };
    const size = JSON.stringify(copy).length;
    if (used + size > bytes) break;
    used += size;
    kept.push(copy);
  }
  return kept;
}

/** Replace the device copy; a full or unavailable storage removes the stale copy instead. */
export function writeNotesSnapshot(
  storage: SnapshotStorage | undefined,
  account: { webId: string; podRoot: string },
  notes: readonly StoredNote[],
  now: Date,
): boolean {
  if (!storage) return false;
  const key = notesSnapshotKey(account.webId, account.podRoot);
  try {
    storage.setItem(
      key,
      JSON.stringify({
        version: 1,
        webId: account.webId,
        podRoot: account.podRoot,
        savedAt: now.toISOString(),
        notes: selectSnapshotNotes(notes),
        total: notes.length,
      }),
    );
    return true;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      /* Unavailable storage holds no copy to go stale. */
    }
    return false;
  }
}

/** The account's device copy, or undefined when absent, unreadable or not this account's. */
export function readNotesSnapshot(
  storage: Pick<Storage, "getItem"> | undefined,
  account: { webId: string; podRoot: string },
): NotesSnapshot | undefined {
  try {
    const text = storage?.getItem(notesSnapshotKey(account.webId, account.podRoot));
    if (!text) return undefined;
    const parsed = envelope.safeParse(JSON.parse(text));
    if (
      !parsed.success ||
      parsed.data.webId !== account.webId ||
      parsed.data.podRoot !== account.podRoot
    )
      return undefined;
    // Only notes inside this pod; anything else in device storage is ignored.
    const notes = parsed.data.notes.filter((note) => note.url.startsWith(account.podRoot));
    return {
      savedAt: parsed.data.savedAt,
      notes,
      total: Math.max(notes.length, parsed.data.total ?? 0),
    };
  } catch {
    return undefined;
  }
}

/**
 * The notes to show without the pod: the recent ones, then the older ones that the database of
 * notes read before (`copies.ts`) still has. `missing` are those this device doesn't hold.
 */
export function notesOnDevice(
  snapshot: NotesSnapshot,
  copies: readonly { readonly note: StoredNote }[],
): { notes: StoredNote[]; missing: number } {
  const recent = new Set(snapshot.notes.map((note) => note.url));
  const older = copies.map(({ note }) => note).filter((note) => !recent.has(note.url));
  const notes = [...snapshot.notes, ...older];
  return { notes, missing: Math.max(0, snapshot.total - notes.length) };
}

/** Remove the device copies of every account that is no longer signed in. */
export function purgeStaleNotesSnapshots(
  storage: Pick<Storage, "key" | "length" | "removeItem"> | undefined,
  knownWebIds: Iterable<string>,
): void {
  if (!storage) return;
  const known = new Set(knownWebIds);
  try {
    const stale: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(NOTES_SNAPSHOT_PREFIX)) continue;
      const webId = key.slice(NOTES_SNAPSHOT_PREFIX.length).split("\u0000")[0] as string;
      if (!known.has(webId)) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    /* Unavailable storage. */
  }
}

/**
 * The pod gave no answer: `fetch` rejected with a TypeError. Marked where Notes calls fetch, so a
 * TypeError from anything else (a bug, an invalid argument) is never mistaken for a lost answer.
 */
export class PodUnreachableError extends TypeError {
  constructor(cause: unknown) {
    super("The pod could not be reached", { cause });
    this.name = "PodUnreachableError";
  }
}

/** Wrap a fetch so the TypeErrors it rejects with become {@link PodUnreachableError}s. */
export function markUnreachable(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    try {
      return await fetchImpl(input, init);
    } catch (error) {
      if (error instanceof TypeError && !(error instanceof PodUnreachableError))
        throw new PodUnreachableError(error);
      throw error;
    }
  };
}

/**
 * Only an unreachable pod may fall back to the device copy or queue a capture: the request got
 * no answer. HTTP, permission, session and parse failures never do, whatever the connection
 * state says, and neither does a TypeError fetch did not raise.
 */
export function isNetworkFailure(error: unknown): boolean {
  // Reads wrap the fetch rejection in an RdfFetchError with no status or code.
  if (error instanceof RdfFetchError)
    return (
      error.status === undefined &&
      error.code === undefined &&
      error.cause instanceof PodUnreachableError
    );
  return error instanceof PodUnreachableError;
}
