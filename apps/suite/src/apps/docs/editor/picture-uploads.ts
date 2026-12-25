// AUTHORED-BY Claude Opus 5.6

/** A picture that is in a document while its bytes are still on their way to the pod. */
export interface PictureUpload {
  readonly file: Blob;
  readonly failed: boolean;
  /** Send it again. Does nothing while it is being sent. */
  send(): void;
}
const uploads = new Map<string, PictureUpload>();
/** The pictures on the page, by address. */
const watchers = new Map<string, Set<() => void>>();

export const pictureUpload = (src: string) => uploads.get(src);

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
  if ([...uploads].some(([src, { failed }]) => !failed || watchers.has(src)))
    event.preventDefault();
};

/**
 * Keep the picture at `src` on this device until `save` has stored it. Without a connection it is
 * sent again when the connection returns; otherwise the person can ask for that.
 */
export function savePicture(src: string, file: Blob, save: () => Promise<unknown>): void {
  if (!uploads.size) {
    window.addEventListener("online", sendAgain);
    window.addEventListener("beforeunload", askBeforeLeaving);
  }
  const report = (upload?: PictureUpload) => {
    if (upload) uploads.set(src, upload);
    else uploads.delete(src);
    if (!uploads.size) {
      window.removeEventListener("online", sendAgain);
      window.removeEventListener("beforeunload", askBeforeLeaving);
    }
    for (const changed of [...(watchers.get(src) ?? [])]) changed();
  };
  const send = () => {
    report({ file, failed: false, send: () => {} });
    save().then(
      () => report(),
      () => report({ file, failed: true, send }),
    );
  };
  send();
}
