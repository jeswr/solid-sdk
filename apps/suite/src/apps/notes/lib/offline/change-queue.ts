// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { DEFAULT_FORMAT } from "@jeswr/solid-docs/vocab";
import { z } from "zod";
import { isStrongEtag } from "@/lib/strong-etag";
import { accessDenied, NO_ACCESS, NoteConflictError, NoteMoveBlockedError } from "../model/errors";
import { NOTE_REVISION_BYTES, NOTE_REVISION_LIMIT, type Note } from "../model/note";
import { digest, noteDigest } from "../model/note-digest";
import type { NoteMoveProgress, StoredNote } from "../model/store";
import { type NoteAction, type NoteState, reduceNoteState } from "../state";
import { CHANGE_QUEUE_PREFIX } from "./keys";

export { CHANGE_QUEUE_PREFIX };

type QueueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const moveSchema = z.object({ type: z.enum(["archive", "unarchive", "trash", "restore"]) });
const labelSchema = z.object({
  type: z.enum(["addLabel", "removeLabel"]),
  label: z.string().trim().min(1),
});
const changeSchema = z.discriminatedUnion("type", [moveSchema, labelSchema]);
/** A change Notes can keep on this device and make later: a move or a label. */
export type NoteChange = z.infer<typeof changeSchema>;
export type NoteChangeType = NoteChange["type"];
export const QUEUEABLE_CHANGES: readonly NoteChangeType[] = [
  "archive",
  "unarchive",
  "trash",
  "restore",
  "addLabel",
  "removeLabel",
];

/** The most changes one note keeps waiting on this device, after coalescing. */
export const MAX_QUEUED_CHANGES = 50;

/** A note already has as many changes waiting as this device keeps for one note. */
export class TooManyQueuedChangesError extends Error {
  constructor() {
    super(
      `This note already has ${MAX_QUEUED_CHANGES} changes waiting on this device. Go online to save them, then try again.`,
    );
    this.name = "TooManyQueuedChangesError";
  }
}

/** The message to show when keeping a change failed: the cap's own, else `fallback`. */
export const queueErrorMessage = (error: unknown, fallback: string) =>
  error instanceof TooManyQueuedChangesError ? error.message : fallback;

const INVERSE: Partial<Record<NoteChangeType, NoteChangeType>> = {
  archive: "unarchive",
  unarchive: "archive",
  trash: "restore",
  restore: "trash",
};

/**
 * The fewest changes with the same effect, in the same order: a label change replaces an earlier
 * change to the same label, and a move followed by its inverse (archive then unarchive, trash
 * then restore, either way round, with only label changes between) is dropped, since the note
 * ends where it started. Label changes never depend on where the note is, so neither changes the
 * outcome of the rest.
 */
export function coalesceNoteChanges(changes: readonly NoteChange[]): NoteChange[] {
  const kept: NoteChange[] = [];
  for (const change of changes) {
    if (change.type === "addLabel" || change.type === "removeLabel") {
      const earlier = kept.findIndex((item) => "label" in item && item.label === change.label);
      if (earlier >= 0) kept.splice(earlier, 1);
      kept.push(change);
      continue;
    }
    const lastMove = kept.findLastIndex((item) => !("label" in item));
    if (lastMove >= 0 && INVERSE[kept[lastMove]?.type as NoteChangeType] === change.type)
      kept.splice(lastMove, 1);
    else kept.push(change);
  }
  return kept;
}

/** One note's waiting changes, made on the version of the note the person saw. */
const entrySchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  webId: z.string(),
  url: z.url(),
  /** The version the changes were made on; a note changed since is never touched. */
  etag: z.string(),
  title: z.string(),
  changes: z.array(changeSchema).min(1).max(MAX_QUEUED_CHANGES),
  queuedAt: z.string(),
  error: z.string().optional(),
  /**
   * The first change was sent to the pod on version `etag` and no answer has been recorded yet.
   * `expected` is the note as it reads once that label change is made (`labelFingerprint`).
   */
  sent: z
    .object({
      etag: z.string(),
      expected: z.string().optional(),
      identity: z.string().optional(),
      destination: z.object({ url: z.url(), digest: z.string() }).optional(),
    })
    .optional(),
  /**
   * The note as the person saw it before a drain made some of these changes (`url`, `etag`): a
   * change made on a card that still shows it joins this entry instead of starting one that
   * would read as changed elsewhere.
   */
  base: z.object({ url: z.url(), etag: z.string() }).optional(),
});
export type QueuedNoteChange = z.infer<typeof entrySchema>;

/** True when `entry` holds the changes waiting on this version of `note`. */
const waitsOn = (entry: QueuedNoteChange, note: Pick<StoredNote, "url" | "etag">) =>
  entry.error === undefined &&
  ((entry.url === note.url && entry.etag === note.etag) ||
    (entry.base?.url === note.url && entry.base.etag === note.etag));

const keyOf = (webId: string, id: string) => `${CHANGE_QUEUE_PREFIX}${webId}\u0000${id}`;

function write(storage: QueueStorage, entry: QueuedNoteChange, makeRoom?: () => void): void {
  const text = JSON.stringify(entrySchema.parse(entry));
  try {
    storage.setItem(keyOf(entry.webId, entry.id), text);
  } catch (error) {
    if (!makeRoom) throw error;
    makeRoom();
    storage.setItem(keyOf(entry.webId, entry.id), text);
  }
}

/** The account's waiting changes, oldest first. Unreadable entries are never sent. */
export function listNoteChanges(storage: QueueStorage, webId: string): QueuedNoteChange[] {
  const prefix = `${CHANGE_QUEUE_PREFIX}${webId}\u0000`;
  const found: QueuedNoteChange[] = [];
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      try {
        const entry = entrySchema.parse(JSON.parse(storage.getItem(key) as string));
        if (entry.webId === webId && keyOf(webId, entry.id) === key) found.push(entry);
      } catch {
        /* Kept for inspection, never sent. */
      }
    }
  } catch {
    return [];
  }
  return found.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt) || a.id.localeCompare(b.id));
}

/**
 * Keep a change to a note on this device. A note that already has waiting changes made on the
 * same version gets this one added after them, so the changes are made in the order the person
 * made them, coalesced (`coalesceNoteChanges`); changes that cancel out leave nothing waiting
 * (undefined). Throws `TooManyQueuedChangesError` past `MAX_QUEUED_CHANGES`, keeping what was
 * already waiting, and throws when storage refuses it, even after `makeRoom`.
 */
export function queueNoteChange(
  storage: QueueStorage,
  options: {
    webId: string;
    note: Pick<StoredNote, "url" | "etag" | "title">;
    /** Several changes are kept together, in one write: all of them or none. */
    change: NoteChange | readonly NoteChange[];
    now: Date;
    id: string;
    makeRoom?: () => void;
  },
): QueuedNoteChange | undefined {
  const { webId, note } = options;
  if (note.etag === null) throw new Error("This note can't be changed until it is in your pod");
  const existing = listNoteChanges(storage, webId).find((entry) => waitsOn(entry, note));
  const added = [options.change].flat();
  // A change already sent to the pod stays first, as sent, whatever follows it.
  const changes = existing?.sent
    ? [
        existing.changes[0] as NoteChange,
        ...coalesceNoteChanges([...existing.changes.slice(1), ...added]),
      ]
    : coalesceNoteChanges([...(existing?.changes ?? []), ...added]);
  if (changes.length > MAX_QUEUED_CHANGES) throw new TooManyQueuedChangesError();
  if (!changes.length) {
    if (existing && !removeNoteChange(storage, existing))
      throw new Error("Couldn't cancel the earlier change.");
    return undefined;
  }
  const entry: QueuedNoteChange = existing
    ? { ...existing, changes }
    : {
        version: 1,
        id: options.id,
        webId,
        url: note.url,
        etag: note.etag,
        title: note.title,
        changes,
        queuedAt: options.now.toISOString(),
      };
  write(storage, entry, options.makeRoom);
  return entry;
}

/**
 * Move waiting changes onto a note's new version when this device itself made that version
 * (an edit saved from here), so the person's own edit never counts as a change made elsewhere.
 */
export function rebaseNoteChanges(
  storage: QueueStorage,
  webId: string,
  url: string,
  from: string,
  to: string,
): void {
  for (const entry of listNoteChanges(storage, webId))
    if (entry.url === url && entry.etag === from) rewrite(storage, { ...entry, etag: to });
}

/** Put back an entry the person discarded (Undo). */
export function restoreNoteChange(storage: QueueStorage, entry: QueuedNoteChange): void {
  write(storage, entry);
}

export function removeNoteChange(storage: QueueStorage, entry: QueuedNoteChange): boolean {
  try {
    storage.removeItem(keyOf(entry.webId, entry.id));
    return true;
  } catch {
    /* The version check skips it on the next try. */
    return false;
  }
}

/** The entry as it is stored now; undefined once discarded, or when it can't be read. */
function readEntry(storage: QueueStorage, entry: QueuedNoteChange): QueuedNoteChange | undefined {
  try {
    const text = storage.getItem(keyOf(entry.webId, entry.id));
    return text === null ? undefined : entrySchema.parse(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function isQueued(storage: QueueStorage, entry: QueuedNoteChange): boolean {
  try {
    return storage.getItem(keyOf(entry.webId, entry.id)) !== null;
  } catch {
    return false;
  }
}

/**
 * Rewrite an entry just read from storage, so one discarded meanwhile stays discarded. True
 * when it was written.
 */
function rewrite(storage: QueueStorage, entry: QueuedNoteChange): boolean {
  try {
    write(storage, entry);
    return true;
  } catch {
    // The entry keeps its earlier state.
    return false;
  }
}

/** Apply waiting changes to a note's location and labels, as it will be once they are made. */
function applyChange(note: StoredNote, change: NoteChange): StoredNote {
  if (change.type === "addLabel")
    return { ...note, labels: [...new Set([...note.labels, change.label])] };
  if (change.type === "removeLabel")
    return { ...note, labels: note.labels.filter((label) => label !== change.label) };
  const from: NoteState =
    note.location === "trashed"
      ? { status: "trashed", previous: note.previous ?? "active" }
      : { status: note.location };
  try {
    const next = reduceNoteState(from, change as NoteAction);
    return next.status === "trashed"
      ? { ...note, location: "trashed", previous: next.previous }
      : { ...note, location: next.status, previous: undefined };
  } catch {
    // A change that no longer fits (the store refuses it too) shows nothing.
    return note;
  }
}

const utf8 = new TextEncoder();
const identity = (note: Note) => JSON.stringify([note.instanceId, note.created, note.creator]);

/** What a history entry counts against the revision budget: its title and body, in UTF-8 bytes. */
const revisionBytes = (item: StoredNote["revisions"][number], note: StoredNote) =>
  utf8.encode(item.body).length + utf8.encode(item.title ?? note.title).length;

/** A part of a fingerprint that a label change's own save sets, so any value matches it. */
const ANY = "\u0000any";

/**
 * What a label change leaves of a note that only it changed: everything a save from elsewhere
 * could touch (title, body, format, labels, location, trash date, reminder, history), but not
 * its new version or date. Pass `saving` for the note as this device's label save writes it: a
 * save always writes the default format, may give a reminder its first id, and may add a
 * snapshot of the current content to the history, so those are left open or out.
 */
function labelFingerprint(note: StoredNote, saving = false): unknown[] {
  return [
    note.title,
    note.body,
    saving ? DEFAULT_FORMAT : note.format,
    [...note.labels].sort(),
    note.location,
    note.previous ?? null,
    note.trashedAt ?? null,
    note.reminder ?? null,
    // Absent when it doesn't repeat, so changes that waited before reminders repeated still match.
    ...(note.repeat ? [note.repeat] : []),
    saving && note.reminder !== undefined && note.reminderId === undefined
      ? ANY
      : (note.reminderId ?? null),
    // A snapshot of the current content is what a save may add; any other history change is not.
    note.revisions
      .filter((item) => item.body !== note.body || (item.title ?? note.title) !== note.title)
      .map((item) => [
        item.id,
        item.generatedAt,
        item.label ?? null,
        revisionBytes(item, note),
        digest(JSON.stringify([item.title, item.body, item.format])),
      ]),
  ];
}

function parseFingerprint(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/**
 * The parts a fingerprint stored before format, trash date, reminder id and history were added
 * held (title, body, labels, location, previous place, reminder), by their place now.
 */
const LEGACY = [0, 1, 3, 4, 5, 7];

/** A history entry of `note` that is the sent one (its size is left out of older fingerprints). */
const sameRevision = (kept: unknown[], sent: unknown) =>
  Array.isArray(sent) && same(kept.slice(0, sent.length), sent);

/**
 * True when the save that wrote `note` had to drop the sent history's entry `dropped` (and the
 * older ones after it): `note`'s history, as that save kept it, is full, or `dropped` would take
 * it past the byte budget. Older fingerprints don't record sizes, so only a full one counts.
 */
function droppedBySave(note: StoredNote, dropped: unknown): boolean {
  const size = Array.isArray(dropped) && typeof dropped[3] === "number" ? dropped[3] : 0;
  const bytes = note.revisions.reduce((sum, item) => sum + revisionBytes(item, note), 0);
  return note.revisions.length >= NOTE_REVISION_LIMIT || bytes + size > NOTE_REVISION_BYTES;
}

/**
 * True when `note` reads exactly as the sent label change left it (`expected`). Its history may
 * have lost its oldest entries, but only those a save of a note at the revision budget drops.
 */
function readsAsSent(expected: string, note: StoredNote): boolean {
  const parts = parseFingerprint(expected);
  const actual = labelFingerprint(note);
  if (!Array.isArray(parts)) return false;
  if (parts.length === LEGACY.length)
    return LEGACY.every((at, index) => same(parts[index], actual[at]));
  if (parts.length !== actual.length) return false;
  return actual.every((part, index) => {
    // A repeating reminder adds one part before the reminder id and history.
    if (index === actual.length - 2 && parts[index] === ANY) return true;
    if (index !== actual.length - 1) return same(parts[index], part);
    const sent = parts[index];
    const kept = part as unknown[][];
    return (
      Array.isArray(sent) &&
      kept.length <= sent.length &&
      kept.every((item, at) => sameRevision(item, sent[at])) &&
      (kept.length === sent.length || droppedBySave(note, sent[kept.length]))
    );
  });
}

/** Notes with waiting changes, marked, shown as they will be once the changes are made. */
export function projectNoteChanges(
  notes: readonly StoredNote[],
  entries: readonly QueuedNoteChange[],
): StoredNote[] {
  if (!entries.length) return [...notes];
  return notes.map((note) => {
    const entry = entries.find((item) => waitsOn(item, note));
    if (!entry) return note;
    return { ...entry.changes.reduce(applyChange, note), queuedChange: true } as StoredNote;
  });
}

/** True for a note shown with changes that wait on this device. */
export const hasQueuedChange = (note: StoredNote) =>
  (note as StoredNote & { queuedChange?: boolean }).queuedChange === true;

export type SkipReason = "changed" | "gone" | "shared" | "unconfirmed";
export interface ChangeDrainResult {
  applied: number;
  failed: number;
  skipped: { title: string; reason: SkipReason }[];
  /** True when the pod could not be reached; the rest wait for the next try. */
  stopped: boolean;
}

const FAILED = "This change couldn't be made in your pod.";

/**
 * Make waiting changes in order. Each note is read first: when it was changed, moved or
 * deleted since the person changed it here, its changes are dropped and reported, never
 * forced. An unreachable pod stops the drain; progress within a note is kept, so a later try
 * picks up after the last change that was made.
 *
 * A change whose answer was lost (the pod made it, then could not be reached) would otherwise
 * look like a change made elsewhere. Each change is marked as sent before it is made. On the
 * next try, a note on another version that reads exactly as the sent label change leaves it
 * (`labelFingerprint`) counts that change as made and goes on with the rest. A move keeps
 * the destination it tried. Only an exact copy lets it resume or continue at the new address.
 * Older entries without that record can only report a missing source as "unconfirmed".
 */
export async function drainNoteChanges(options: {
  storage: QueueStorage;
  webId: string;
  /** Whether a note is in the storage being written to. Changes to any other wait untouched. */
  here: (url: string) => boolean;
  read: (url: string) => Promise<StoredNote | undefined>;
  apply: (note: StoredNote, change: NoteChange) => Promise<StoredNote>;
  move?: (note: StoredNote, change: NoteAction, progress: NoteMoveProgress) => Promise<StoredNote>;
  unreachable: (error: unknown) => boolean;
  /** Also retry changes that failed before; otherwise they wait for the person to ask. */
  retryFailed?: boolean;
}): Promise<ChangeDrainResult> {
  const { storage } = options;
  const result: ChangeDrainResult = { applied: 0, failed: 0, skipped: [], stopped: false };
  const skip = (entry: QueuedNoteChange, reason: SkipReason) => {
    removeNoteChange(storage, entry);
    result.skipped.push({ title: entry.title, reason });
  };
  const stored = (id: string) =>
    listNoteChanges(storage, options.webId).find((item) => item.id === id);
  /**
   * The entry with its changes as stored now, so changes queued meanwhile (in this tab or
   * another) are kept and changes they cancelled are not made; undefined once discarded.
   * `made` are the first stored changes, already made, whose progress is not recorded yet.
   * When a change queued meanwhile replaced or cancelled one of them, what is left can't be
   * worked out: that throws `TangledChangesError` (`strict`), or gives every stored change.
   */
  const latest = (current: Progress, strict = true): QueuedNoteChange | undefined => {
    const saved = readEntry(storage, current.entry);
    if (!saved) return undefined;
    const intact = current.made.every((change, at) => same(change, saved.changes[at]));
    if (!intact && strict) throw new TangledChangesError();
    return {
      ...current.entry,
      changes: intact ? saved.changes.slice(current.made.length) : saved.changes,
    };
  };
  /** The entry, moved onto the version a drain made; it remembers the version first seen. */
  const onVersion = (entry: QueuedNoteChange, url: string, etag: string): QueuedNoteChange => ({
    ...entry,
    base: entry.base ?? { url: entry.url, etag: entry.etag },
    url,
    etag,
    sent: undefined,
  });
  /** Every change made: removed at once, so nothing queued meanwhile is lost with it. */
  const done = (current: Progress) => {
    removeNoteChange(storage, current.entry);
    return "applied" as const;
  };
  const read = (url: string) =>
    options.read(url).catch((error: unknown) => {
      if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
        return undefined;
      throw error;
    });
  const readCopy = async (destination: { url: string; digest: string }) => {
    if (!options.here(destination.url)) throw new Error("The destination is unavailable");
    const copy = await read(destination.url);
    if (copy && (!isStrongEtag(copy.etag) || noteDigest(copy) !== destination.digest))
      throw new Error("The copy changed. Check both notes before continuing.");
    return copy;
  };
  /** Make one entry's changes; `current` follows its progress. */
  const makeChanges = async (current: Progress) => {
    let note = await read(current.entry.url);
    const sent = current.entry.sent?.etag === current.entry.etag ? current.entry.sent : undefined;
    let copy = sent?.destination ? await readCopy(sent.destination) : undefined;
    if (!note && !copy)
      return sent && !("label" in (current.entry.changes[0] as NoteChange))
        ? ("unconfirmed" as const)
        : ("gone" as const);
    if (note?.etag !== current.entry.etag) {
      // An edit saved from this device meanwhile may have moved the entry onto this version.
      const rebased = stored(current.entry.id);
      if (note && rebased?.etag === note.etag) {
        current.entry = { ...rebased, error: undefined };
        // A draft saved during read() rebased the queue, but the older
        // destination still lacks those words. It can't replace this source.
        if (copy) throw new Error("The source changed after the copy was made.");
      } else {
        if (note) {
          if (
            sent?.expected === undefined ||
            (sent.identity !== undefined && sent.identity !== identity(note)) ||
            !readsAsSent(sent.expected, note) ||
            note.etag === null
          )
            return "changed" as const;
        } else {
          // The source disappeared but the recorded copy is intact. The delete landed.
          note = copy as StoredNote;
          copy = undefined;
        }
        const now = latest(current);
        if (!now) return "discarded" as const;
        const rest = now.changes.slice(1);
        current.entry = { ...onVersion(now, note.url, note.etag as string), changes: rest };
        if (!rest.length) return done(current);
        if (!rewrite(storage, current.entry)) current.made.push(now.changes[0] as NoteChange);
      }
    }
    for (;;) {
      // Discarded (here or in another tab) part-way: make no more of its changes.
      const now = latest(current);
      if (!now) return "discarded" as const;
      if (!now.changes.length) break;
      current.entry = now;
      const change = now.changes[0] as NoteChange;
      if (note.etag !== null) {
        // Marked as sent, a change stays first whatever is queued behind it while it is made.
        const expected =
          "label" in change
            ? JSON.stringify(labelFingerprint(applyChange(note, change), true))
            : undefined;
        current.entry = {
          ...current.entry,
          sent: {
            etag: note.etag,
            expected,
            identity: expected ? identity(note) : undefined,
            destination: copy ? sent?.destination : undefined,
          },
        };
        // Written on the note's current version, it records any progress made before it too.
        if (rewrite(storage, current.entry)) current.made = [];
      }
      if (options.move && !("label" in change)) {
        note = await options.move(note, change, {
          copy,
          prepare: (target) => {
            // Re-read in case a second change was queued while checking access.
            const waiting = latest(current);
            if (!waiting) throw new Error("Move discarded");
            const destination = { url: target.url, digest: noteDigest(target) };
            current.entry = { ...waiting, sent: { etag: waiting.etag, destination } };
            write(storage, current.entry);
            current.made = [];
          },
          verify: async () => {
            const target = current.entry.sent?.destination;
            const verified = target && (await readCopy(target));
            if (!verified) throw new Error("Could not confirm the copy");
            // A second tab can discard or rebase the change during that read.
            const waiting = readEntry(storage, current.entry);
            if (waiting?.etag !== current.entry.etag || !same(waiting.sent?.destination, target))
              throw new Error("The move is no longer waiting on this version.");
            return verified;
          },
        });
        copy = undefined;
      } else note = await options.apply(note, change);
      current.made.push(change);
      const after = latest(current);
      if (!after) return "discarded" as const;
      // Without a new version from the pod, what is left stays on the last one recorded, so the
      // change just made never waits again (a later try reads the note as changed elsewhere).
      current.entry =
        note.etag === null ? { ...after, sent: undefined } : onVersion(after, note.url, note.etag);
      if (!current.entry.changes.length) break;
      if (rewrite(storage, current.entry)) current.made = [];
    }
    return done(current);
  };
  for (const listed of listNoteChanges(storage, options.webId)) {
    if (!options.here(listed.url)) continue;
    if (listed.error !== undefined && !options.retryFailed) continue;
    const current: Progress = {
      entry: { ...listed, error: undefined } as QueuedNoteChange,
      made: [],
    };
    if (!isQueued(storage, current.entry)) continue;
    try {
      let outcome: Awaited<ReturnType<typeof makeChanges>>;
      try {
        outcome = await makeChanges(current);
      } catch (error) {
        // This device's own save of the note can land between the read and the write; the
        // entry then follows it (rebaseNoteChanges). Try once more on that version.
        const rebased = error instanceof NoteConflictError ? stored(current.entry.id) : undefined;
        if (!rebased || rebased.etag === current.entry.etag) throw error;
        current.entry = { ...rebased, error: undefined };
        outcome = await makeChanges(current);
      }
      if (outcome === "discarded") continue;
      if (outcome === "applied") result.applied++;
      else skip(current.entry, outcome);
    } catch (error) {
      if (options.unreachable(error)) {
        result.stopped = true;
        break;
      }
      if (error instanceof NoteConflictError) skip(current.entry, "changed");
      else if (error instanceof NoteMoveBlockedError) skip(current.entry, "shared");
      else {
        // Changes queued while it failed stay with it; one discarded meanwhile stays discarded.
        const now = latest(current, false);
        if (!now) continue;
        // A move that was undone gave the note a new version, and the entry followed it.
        const kept = stored(now.id);
        const followed = kept?.sent?.etag === now.etag ? { etag: kept.etag } : {};
        rewrite(storage, {
          ...now,
          ...followed,
          error: accessDenied(error) ? NO_ACCESS : FAILED,
        });
        result.failed++;
      }
    }
  }
  return result;
}

/** A drain's progress through one entry. */
interface Progress {
  entry: QueuedNoteChange;
  made: NoteChange[];
}

/**
 * A change queued while a drain made this entry's changes replaced or cancelled one already
 * made, before that progress could be recorded; the entry is kept, marked failed, to review.
 */
class TangledChangesError extends Error {
  constructor() {
    super("Changes queued meanwhile replaced one already made");
    this.name = "TangledChangesError";
  }
}

const REASONS: Record<SkipReason, string> = {
  changed: "changed in your pod since",
  gone: "moved or deleted in your pod since",
  shared: "shared, and shared notes can't be moved",
  unconfirmed: "already moved or deleted, perhaps by this change (your pod's answer was lost)",
};

/** What to tell the person about changes made offline that were not made. */
export function skippedChangesMessage(skipped: ChangeDrainResult["skipped"]): string {
  const reasons = [...new Set(skipped.map((item) => item.reason))];
  const titles = skipped.map((item) => item.title || "Untitled note");
  const listed =
    titles.length > 3 ? `${titles.slice(0, 3).join(", ")} and others` : titles.join(", ");
  const why =
    reasons.length === 1 ? REASONS[reasons[0] as SkipReason] : "changed in your pod since";
  return `${skipped.length === 1 ? "A change you made offline wasn't" : `${skipped.length} changes you made offline weren't`} made because the ${skipped.length === 1 ? "note was" : "notes were"} ${why}: ${listed}. Review and try again.`;
}
