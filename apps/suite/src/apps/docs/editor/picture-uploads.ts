// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { registerOpenCopy } from "@/lib/session/open-copies";
import { isRefusal } from "../lib/model/errors";
import { forgetPicture, keepPicture, type PictureOwner, pictureKey } from "./picture-queue";

/** A picture that is in a document while its bytes are still on their way to the pod. */
export interface PictureUpload {
  readonly file: Blob;
  readonly failed: boolean;
  readonly refused: boolean;
  readonly kept: boolean;
  /** Send it again. Does nothing while it is being sent. */
  send(): void;
}
interface Task extends PictureUpload {
  readonly src: string;
  readonly removed: boolean;
  present(there: boolean): void;
  finish(): Promise<void>;
}
const uploads = new Map<string, Task>();
const watchers = new Map<string, Set<() => void>>();
const SEND_AGAIN = [5_000, 30_000, 120_000, 300_000];

export const pictureUpload = (src: string, owner?: PictureOwner): PictureUpload | undefined =>
  uploads.get(pictureKey(src, owner));

/** An undone picture may come back with Redo. Closing an editor is not a removal. */
export function pictureInDocument(src: string, there: boolean, owner?: PictureOwner): void {
  uploads.get(pictureKey(src, owner))?.present(there);
}

/** A recovery copy owns the pictures that went into it. */
export async function letGoOfPictures(addresses: Iterable<string>, owner?: PictureOwner) {
  for (const src of addresses) {
    const task = uploads.get(pictureKey(src, owner));
    if (task) await task.finish();
    else if (owner) await forgetPicture(owner, src);
  }
}

/** Calls `changed` when the picture is saved, or couldn't be. */
export function watchPictureUpload(
  src: string,
  changed: () => void,
  owner?: PictureOwner,
): () => void {
  const key = pictureKey(src, owner);
  const watching = watchers.get(key) ?? new Set();
  watchers.set(key, watching.add(changed));
  return () => {
    watching.delete(changed);
    if (!watching.size && watchers.get(key) === watching) watchers.delete(key);
  };
}
const sendAgain = () => {
  for (const upload of [...uploads.values()]) if (!upload.refused) upload.send();
};
const askBeforeLeaving = (event: BeforeUnloadEvent) => {
  if ([...uploads.values()].some((task) => !task.kept && !task.removed)) event.preventDefault();
};

export function savePicture(
  src: string,
  file: Blob,
  save: (signal: AbortSignal) => Promise<unknown>,
  owner?: PictureOwner,
  kept = false,
): void {
  const key = pictureKey(src, owner);
  if (uploads.has(key)) return;
  if (!uploads.size) {
    window.addEventListener("online", sendAgain);
    window.addEventListener("beforeunload", askBeforeLeaving);
  }
  const changed = () => {
    for (const listener of [...(watchers.get(key) ?? [])]) listener();
  };
  let again: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let requested = false;
  let failed = false;
  let refused = false;
  let removed = false;
  let sending: AbortController | undefined;
  let writing = Promise.resolve();
  const stop = () => {
    clearTimeout(again);
    requested = false;
    sending?.abort();
    sending = undefined;
  };
  const close = async () => {
    stop();
    unregister?.();
    uploads.delete(key);
    if (!uploads.size) {
      window.removeEventListener("online", sendAgain);
      window.removeEventListener("beforeunload", askBeforeLeaving);
    }
    changed();
    await writing;
  };
  const unregister = owner && registerOpenCopy(owner.webId, close);
  const finish = async () => {
    await close();
    if (owner) await forgetPicture(owner, src);
  };
  const send = (quiet = false) => {
    if (removed || uploads.get(key) !== task) return;
    // A connection can return while the interrupted request is still settling.
    if (sending) {
      requested = true;
      return;
    }
    clearTimeout(again);
    sending = new AbortController();
    const { signal } = sending;
    refused = false;
    if (failed !== quiet) {
      failed = quiet;
      changed();
    }
    // The preview can appear immediately. The network request must wait
    // for the durable copy, including on Redo. If storage is full, keep
    // the close warning and try the upload with the original file.
    const upload = owner
      ? writing.then(() => {
          signal.throwIfAborted();
          requested = false;
          return save(signal);
        })
      : save(signal);
    void upload.then(
      async () => {
        if (!signal.aborted) await finish();
      },
      (error) => {
        if (signal.aborted) return;
        sending = undefined;
        // Reconnecting cannot change access. Keep the bytes until a person
        // tries again or reopens the document with permission.
        if (isRefusal(error)) {
          requested = false;
          failed = true;
          refused = true;
          changed();
          return;
        }
        if (requested) {
          requested = false;
          send(quiet);
          return;
        }
        if (!failed) {
          failed = true;
          changed();
        }
        again = setTimeout(() => send(true), SEND_AGAIN[failures++] ?? SEND_AGAIN.at(-1));
      },
    );
  };
  const task: Task = {
    file,
    src,
    get failed() {
      return failed;
    },
    get refused() {
      return refused;
    },
    get kept() {
      return kept;
    },
    get removed() {
      return removed;
    },
    send: () => send(),
    finish,
    present(there) {
      if (there === !removed) return;
      removed = !there;
      stop();
      if (owner) {
        kept = false;
        // Keep Undo and Redo in order, including when the previous write is still committing.
        writing = writing.then(async () => {
          if (!there) return forgetPicture(owner, src);
          kept = await keepPicture(owner, src, file);
          changed();
        });
      }
      if (there) send();
    },
  };
  uploads.set(key, task);
  if (owner && !kept) {
    // Make the picture visible straight away. Until the bytes really are safe the
    // beforeunload handler stays in place, even when the browser refuses storage.
    writing = keepPicture(owner, src, file).then((saved) => {
      if (!removed && uploads.get(key) === task) {
        kept = saved;
        changed();
      }
    });
  }
  send();
}
