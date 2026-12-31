// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { z } from "zod";
import { accessDenied, NO_ACCESS, NoteCaptureUncertainError } from "../model/errors";
import { NoteColour } from "../model/prefs";
import type { StoredNote } from "../model/store";
import { escapeHtml } from "../ui/capture";
import { CAPTURE_QUEUE_PREFIX } from "./keys";
import { noteDraftSchema } from "./stored-note";

export { CAPTURE_QUEUE_PREFIX };

/** Pending cards of queued captures use this prefix; they cannot be opened or changed. */
export const QUEUED_NOTE_PREFIX = "pending-offline-";

type QueueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const entrySchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  webId: z.string(),
  /**
   * The storage the note was written for: it is never sent to another one. Absent from notes that
   * wait since before Notes kept it, which are sent nowhere until the person says so.
   */
  podRoot: z.string().optional(),
  input: noteDraftSchema.pick({ title: true, body: true, labels: true }),
  pinned: z.boolean(),
  colour: NoteColour,
  queuedAt: z.string(),
  error: z.string().optional(),
  /**
   * Pictures and recordings (`voice`) this device keeps for the note (`pictures.ts`); `src` once
   * the pod has one.
   */
  pictures: z
    .array(
      z.object({
        id: z.string(),
        alt: z.string(),
        src: z.string().optional(),
        voice: z.literal(true).optional(),
      }),
    )
    .optional(),
  /** How often its pictures got no answer although the pod gave one to something else. */
  tries: z.number().optional(),
});
export type QueuedCapture = z.infer<typeof entrySchema>;
export type CaptureInput = QueuedCapture["input"];
export type QueuedPicture = NonNullable<QueuedCapture["pictures"]>[number];

/** One key per capture, so tabs adding captures at once never overwrite each other. */
const entryKey = (webId: string, id: string) => `${CAPTURE_QUEUE_PREFIX}${webId}\u0000${id}`;

/**
 * Keep a capture on this device until it can be created in the pod. When storage refuses it
 * (usually full), `makeRoom` may drop something expendable before one more try. Throws if
 * storage still fails.
 */
export function enqueueCapture(
  storage: QueueStorage,
  capture: Omit<QueuedCapture, "version" | "error">,
  makeRoom?: () => void,
): QueuedCapture {
  const entry = entrySchema.parse({ ...capture, version: 1 });
  const key = entryKey(entry.webId, entry.id);
  const text = JSON.stringify(entry);
  try {
    storage.setItem(key, text);
  } catch (error) {
    if (!makeRoom) throw error;
    makeRoom();
    storage.setItem(key, text);
  }
  return entry;
}

/** The account's queued captures, oldest first; unreadable entries are left untouched. */
export function listQueuedCaptures(storage: QueueStorage, webId: string): QueuedCapture[] {
  const prefix = `${CAPTURE_QUEUE_PREFIX}${webId}\u0000`;
  const entries: QueuedCapture[] = [];
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      try {
        const parsed = entrySchema.safeParse(JSON.parse(storage.getItem(key) as string));
        if (
          parsed.success &&
          key === entryKey(webId, parsed.data.id) &&
          parsed.data.webId === webId
        )
          entries.push(parsed.data);
      } catch {
        /* A corrupt entry is kept for inspection and never sent. */
      }
    }
  } catch {
    return [];
  }
  return entries.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt) || a.id.localeCompare(b.id));
}

export function removeQueuedCapture(storage: QueueStorage, entry: QueuedCapture): boolean {
  try {
    if (!stillQueued(storage, entry)) return false;
    const key = entryKey(entry.webId, entry.id);
    storage.removeItem(key);
    return storage.getItem(key) === null;
  } catch {
    // After a successful send, the idempotent create adopts it on the next drain.
    return false;
  }
}

/** A later choice of storage or a discard in another tab wins over stale progress. */
export function updateQueuedCapture(
  storage: QueueStorage,
  entry: QueuedCapture,
  changes: Partial<Pick<QueuedCapture, "pictures" | "tries" | "error" | "podRoot">>,
): boolean {
  try {
    if (!stillQueued(storage, entry)) return false;
    const key = entryKey(entry.webId, entry.id);
    const text = JSON.stringify({ ...entry, ...changes });
    storage.setItem(key, text);
    return storage.getItem(key) === text;
  } catch {
    return false;
  }
}

export function restoreQueuedCapture(storage: QueueStorage, entry: QueuedCapture): void {
  if (storage.getItem(entryKey(entry.webId, entry.id)) !== null)
    throw new Error("A capture is already waiting here");
  const { version: _version, error: _error, ...rest } = entry;
  enqueueCapture(storage, rest);
}

function stillQueued(storage: QueueStorage, entry: QueuedCapture): boolean {
  try {
    const text = storage.getItem(entryKey(entry.webId, entry.id));
    return (
      text !== null && JSON.stringify(entrySchema.parse(JSON.parse(text))) === JSON.stringify(entry)
    );
  } catch {
    return false;
  }
}

/** After this many, a note whose pictures get no answer waits for the person. */
export const PICTURE_TRIES = 5;
const FAILED = "This note couldn't be added to your pod.";

export interface DrainResult {
  created: number;
  failed: number;
  /** True when something got no answer; what still waits is sent at the next try. */
  stopped: boolean;
}

/**
 * Create queued captures in order. `create` must be idempotent for a capture id. An unreachable
 * pod stops the drain and leaves every capture waiting, however long the outage lasts: it is not
 * the capture's fault, and `unreachable` must match only the fetch's own rejection, so one capture
 * cannot hold the others back. Any other failure marks that capture and continues with the next.
 *
 * A server that cuts off a picture it finds too large gives no answer either. When that happens to
 * a capture with pictures to send and the pod does answer (`answers`), the next captures are sent
 * all the same, and the capture is marked after {@link PICTURE_TRIES} such tries.
 */
export async function drainCaptureQueue(options: {
  storage: QueueStorage;
  webId: string;
  /** The storage `create` writes to. Only notes written for it are sent. */
  podRoot: string;
  create: (entry: QueuedCapture) => Promise<unknown>;
  unreachable: (error: unknown) => boolean;
  /** Asks the pod for something small. */
  answers?: () => Promise<boolean>;
  /** Also retry captures that failed before; otherwise they wait for the person to ask. */
  retryFailed?: boolean;
}): Promise<DrainResult> {
  const result: DrainResult = { created: 0, failed: 0, stopped: false };
  for (const entry of listQueuedCaptures(options.storage, options.webId)) {
    if (entry.podRoot !== options.podRoot) continue;
    if (entry.error !== undefined && !options.retryFailed) continue;
    // Discarded (here or in another tab) after the list was read: never create it.
    if (!stillQueued(options.storage, entry)) continue;
    try {
      await options.create(entry);
      removeQueuedCapture(options.storage, entry);
      result.created++;
    } catch (error) {
      let attempts = entry.tries;
      if (options.unreachable(error)) {
        const picture = entry.pictures?.some(({ src }) => src === undefined);
        const blamed = !!picture && !!(await options.answers?.());
        const tries = (entry.tries ?? 0) + (blamed ? 1 : 0);
        if (!blamed || tries < PICTURE_TRIES) {
          // A retry the person asked for goes back to waiting.
          if (blamed || entry.error !== undefined)
            updateQueuedCapture(options.storage, entry, { tries, error: undefined });
          result.stopped = true;
          if (blamed) continue;
          break;
        }
        attempts = tries;
      }
      updateQueuedCapture(options.storage, entry, {
        tries: attempts,
        error:
          error instanceof NoteCaptureUncertainError
            ? error.message
            : accessDenied(error)
              ? NO_ACCESS
              : FAILED,
      });
      result.failed++;
    }
  }
  return result;
}

/** A disabled card for the grid while the capture waits on this device. */
export function queuedCaptureNote(entry: QueuedCapture, activeContainer: string): StoredNote {
  const files = entry.pictures ?? [];
  const pictures = files.filter(({ voice }) => !voice).length;
  return {
    url: `${activeContainer}${QUEUED_NOTE_PREFIX}${entry.id}.ttl`,
    title: entry.input.title,
    body:
      entry.input.body +
      (pictures ? `<p>${pictures === 1 ? "1 picture" : `${pictures} pictures`}</p>` : "") +
      files.map(({ voice, alt }) => (voice ? `<p>${escapeHtml(alt)}</p>` : "")).join(""),
    labels: [...entry.input.labels],
    created: entry.queuedAt,
    modified: entry.queuedAt,
    format: "text/html",
    location: "active",
    revisions: [],
    etag: null,
  };
}

export const isQueuedNote = (note: Pick<StoredNote, "url" | "etag">) =>
  note.etag === null && note.url.includes(`/${QUEUED_NOTE_PREFIX}`);
