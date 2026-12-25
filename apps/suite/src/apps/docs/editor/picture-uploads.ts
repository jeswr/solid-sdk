// AUTHORED-BY Claude Opus 5.6

/** A picture that is in a document while its bytes are still on their way to the pod. */
export interface PictureUpload {
  readonly file: Blob;
  readonly failed: boolean;
  /** Send it again. Does nothing while it is being sent. */
  send(): void;
}
const uploads = new Map<string, PictureUpload>();
/** Pictures that were taken out of their document again. Undo and redo can bring them back. */
const removed = new Set<string>();
/** The pictures on the page, by address. */
const watchers = new Map<string, Set<() => void>>();

/** When a picture that couldn't be saved is sent again without being asked to. */
const SEND_AGAIN = [5_000, 30_000, 120_000, 300_000];

export const pictureUpload = (src: string) => uploads.get(src);

/** Says whether the picture is still in its document. One that isn't may be lost. */
export function pictureInDocument(src: string, there: boolean): void {
  if (there) removed.delete(src);
  else if (uploads.has(src)) removed.add(src);
}
/** What is in `folder` has been saved somewhere else. */
export function letGoOfPictures(folder: string): void {
  for (const src of uploads.keys()) if (src.startsWith(folder)) removed.add(src);
}

/** Calls `changed` when the picture is saved, or couldn't be. */
export function watchPictureUpload(src: string, changed: () => void): () => void {
  const watching = watchers.get(src) ?? new Set();
  watchers.set(src, watching.add(changed));
  return () => {
    watching.delete(changed);
    if (!watching.size && watchers.get(src) === watching) watchers.delete(src);
  };
}

const sendAgain = () => {
  for (const upload of [...uploads.values()]) upload.send();
};
/** The browser asks before closing a page that holds the only copy of a picture. */
const askBeforeLeaving = (event: BeforeUnloadEvent) => {
  if ([...uploads].some(([src, { failed }]) => !failed || !removed.has(src)))
    event.preventDefault();
};

/**
 * Keep the picture at `src` on this device until `save` has stored it. It is sent again when the
 * connection returns, now and then, and when the person asks for that.
 */
export function savePicture(src: string, file: Blob, save: () => Promise<unknown>): void {
  if (!uploads.size) {
    window.addEventListener("online", sendAgain);
    window.addEventListener("beforeunload", askBeforeLeaving);
  }
  const report = (upload?: PictureUpload) => {
    if (upload) uploads.set(src, upload);
    else {
      uploads.delete(src);
      removed.delete(src);
    }
    if (!uploads.size) {
      window.removeEventListener("online", sendAgain);
      window.removeEventListener("beforeunload", askBeforeLeaving);
    }
    for (const changed of [...(watchers.get(src) ?? [])]) changed();
  };
  let failures = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  const send = (quietly: boolean) => {
    clearTimeout(again);
    // What is tried without being asked for isn't announced a second time when it fails.
    report({ file, failed: quietly, send: () => {} });
    save().then(
      () => report(),
      () => {
        report({ file, failed: true, send: () => send(false) });
        again = setTimeout(() => {
          if (!removed.has(src)) send(true);
        }, SEND_AGAIN[failures++] ?? SEND_AGAIN.at(-1));
      },
    );
  };
  send(false);
}
