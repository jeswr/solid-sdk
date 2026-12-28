// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import type { NotesStore, StoredNote } from "../lib/model/store";
import { isRecording } from "../lib/recordings";
import {
  closeDroppedPicture,
  droppedPictures,
  type PicturedNote,
  shareAddedPictures,
} from "../lib/sharing";
import { getPendingDrafts } from "./draft-registry";

/**
 * What is still to be done about who sees a picture of a note. It is kept on this device until it
 * is done, so that a page that closes, a lost connection or a refusal in between forgets nothing.
 */
interface PictureTask {
  note: string;
  picture: string;
  /**
   * "share": the owner added it here, and the note's people are to see it once it is saved.
   * "close": it was taken out of the note, and they are not to see it any more.
   * "closed": that was done. Should the owner put it back, it is shared again.
   */
  want: "share" | "close" | "closed";
  /** Closing took it from somebody, or was about to. */
  taken?: boolean;
  at: number;
}
/** What the work needs of the open Notes. */
export interface PictureWork {
  session: PodSession;
  read: NotesStore["read"];
  /** Every note of this storage; undefined while they are not all known. */
  notes: () => readonly PicturedNote[] | undefined;
}

/** How long a picture that may still be saved, or put back, is remembered. */
const REMEMBERED = 30 * 24 * 60 * 60 * 1000;
const place = (webId: string) => `suite.notes.picture-access.v1:${webId}`;
/** Where the browser blocks its storage, they last as long as the page. */
const unstored = new Map<string, PictureTask[]>();

function tasks(webId: string): PictureTask[] {
  let kept = unstored.get(webId);
  try {
    kept ??= JSON.parse(localStorage.getItem(place(webId)) ?? "[]");
  } catch {
    // Blocked or damaged device storage.
  }
  return (Array.isArray(kept) ? kept : []).filter(
    (task) =>
      typeof task?.note === "string" &&
      typeof task.picture === "string" &&
      (task.want === "close" || Date.now() - task.at < REMEMBERED),
  );
}
const same = (a: Pick<PictureTask, "note" | "picture">, b: typeof a) =>
  a.note === b.note && a.picture === b.picture;
const taskOf = (webId: string, at: Pick<PictureTask, "note" | "picture">) =>
  tasks(webId).find((task) => same(task, at));
/** Replaces what is wanted for one picture of a note; undefined when nothing is left to do. */
function put(
  webId: string,
  at: Pick<PictureTask, "note" | "picture">,
  task?: Pick<PictureTask, "want" | "taken">,
) {
  const { note, picture } = at;
  const next = [
    ...tasks(webId).filter((other) => !same(other, at)),
    ...(task ? [{ note, picture, ...task, at: Date.now() }] : []),
  ];
  try {
    if (next.length) localStorage.setItem(place(webId), JSON.stringify(next));
    else localStorage.removeItem(place(webId));
    unstored.delete(webId);
  } catch {
    unstored.set(webId, next);
  }
}

/** Access changes under way, by note: those of one note follow each other. */
const running = new Map<string, Promise<void>>();
/** Resolves once what is under way for the pictures of this note is done. */
export const picturesShared = (url: string) => running.get(url) ?? Promise.resolve();

/** The pictures that left this note, while people who had it may still see them. */
export const picturesToClose = (webId: string, url: string): string[] =>
  tasks(webId)
    .filter((task) => task.note === url && task.want === "close")
    .map((task) => task.picture);

const failure = (want: "share" | "close", file: string) => {
  const noun = isRecording(file) ? "recording" : "picture";
  return want === "share"
    ? `The people who have this note can't ${noun === "picture" ? "see" : "play"} the new ${noun} yet.`
    : `People who have the note can still open a ${noun} you took out of it.`;
};

/** How long a picture waits for the other notes to be read before its owner is told. */
export const TELL_AFTER = 30_000;
const waiting = new Set<string>();
/** Says that a picture is still open because some note, which may show it too, can't be read. */
function tellIfStillOpen(work: PictureWork, at: Pick<PictureTask, "note" | "picture">) {
  const { session, notes } = work;
  const key = JSON.stringify([session.webId, at.note, at.picture]);
  if (waiting.has(key)) return;
  waiting.add(key);
  setTimeout(() => {
    waiting.delete(key);
    if (session.active?.() === false || notes()) return;
    if (taskOf(session.webId, at)?.want !== "close") return;
    toast.error(failure("close", at.picture), {
      action: { label: "Try again", onClick: () => start(work, at) },
    });
  }, TELL_AFTER);
}

/** Does what is wanted for one picture, unless something else is wanted when its turn comes. */
function start(work: PictureWork, at: Pick<PictureTask, "note" | "picture">, saved?: StoredNote) {
  const { session, read, notes } = work;
  if (session.active?.() === false) return;
  const { webId } = session;
  const want = taskOf(webId, at)?.want;
  if (want !== "share" && want !== "close") return;
  const wanted = () => {
    const task = taskOf(webId, at);
    return task?.want === want ? task : undefined;
  };
  const share = async () => {
    const note = saved ?? (await read(at.note));
    if (!note?.body.includes(at.picture)) return;
    await shareAddedPictures(note, [at.picture], session);
    if (wanted()) put(webId, at);
  };
  const close = async () => {
    const all = notes();
    // Another note may show it to the same people. This is started again when all are known.
    if (!all) return tellIfStillOpen(work, at);
    await closeDroppedPicture(
      at.picture,
      at.note,
      async () => {
        try {
          return await read(at.note);
        } catch (error) {
          // Deleted or moved away since: nobody has the picture from it.
          if ([404, 410].includes((error as { status?: number }).status ?? 0)) return undefined;
          throw error;
        }
      },
      all,
      session,
      () => {
        if (!wanted()) return false;
        put(webId, at, { want: "close", taken: true });
        return true;
      },
    );
    const task = wanted();
    if (task) put(webId, at, task.taken ? { want: "closed" } : undefined);
  };
  const turn = picturesShared(at.note).then(async () => {
    if (!wanted()) return;
    try {
      await (want === "share" ? share() : close());
    } catch {
      if (session.active?.() === false) return;
      // Reading the note can start the same work again: its message takes the place of this one.
      toast.error(failure(want, at.picture), {
        id: `notes-picture-${want}-${at.picture}`,
        action: { label: "Try again", onClick: () => start(work, at, saved) },
      });
    }
  });
  running.set(at.note, turn);
  void turn.then(() => {
    if (running.get(at.note) === turn) running.delete(at.note);
  });
}

/**
 * A picture the owner just added to a note: once the note is saved with it, the people who have
 * the note can see it too. It must be one uploaded here. An address that only stands in the
 * text could have been written by anyone who may edit the note, to be shown the owner's files.
 */
export function sharePictureOnceSaved(url: string, image: string, { webId }: PodSession) {
  put(webId, { note: url, picture: image }, { want: "share" });
}

/**
 * The pod has `after` where this device knew `before`. `sent` is the text its owner saved from
 * here, if it was them. Pictures that left the note are closed to the people who have it, as a
 * note keeps no version for each change and nothing else would remember them; one that the owner
 * puts back is shared again.
 */
export function notePicturesChanged(
  work: PictureWork,
  before: PicturedNote,
  after: StoredNote,
  sent?: string,
) {
  const { webId, storageUrl } = work.session;
  for (const picture of droppedPictures(before, after, storageUrl)) {
    const at = { note: after.url, picture };
    const known = taskOf(webId, at);
    // Seen again, by a list that still had the older text: what was taken stays on record.
    const taken = known?.want === "closed" || (known?.want === "close" && known.taken);
    put(webId, at, { want: "close", ...(taken ? { taken } : {}) });
    start(work, at);
  }
  for (const task of tasks(webId)) {
    if (task.note !== after.url || !after.body.includes(task.picture)) continue;
    if (task.want === "share") start(work, task, after);
    // A picture somebody else put back waits for Share pictures, as any other address does.
    else if (sent?.includes(task.picture) && !before.body.includes(task.picture)) {
      // One that nobody could see yet stays unseen.
      put(webId, task, task.taken || task.want === "closed" ? { want: "share" } : undefined);
      start(work, task, after);
    }
  }
}

/** Takes up what an earlier page, or one without a connection, left undone in this storage. */
export function resumePictures(work: PictureWork, here: (url: string) => boolean) {
  const { webId } = work.session;
  const pending = getPendingDrafts(webId);
  // The words that show an added picture may not be saved yet. Saving them shares it.
  for (const task of tasks(webId))
    if (here(task.note) && !(task.want === "share" && pending.get(task.note))) start(work, task);
}
