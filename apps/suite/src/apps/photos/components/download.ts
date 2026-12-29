// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import type { LibraryPhoto } from "../lib/data/library";
import { photoArchive, TooLargeError } from "../lib/library/archive";

type Source = { fetch: typeof fetch; storageUrl: string };
const reader = (source: Source) => {
  const read = createPodScopedFetch(source.storageUrl, { fetch: source.fetch });
  return async (photo: LibraryPhoto, signal?: AbortSignal) => {
    const response = await read(photo.contentUrl, signal ? { signal } : undefined);
    if (!response.ok) throw new Error("Download failed");
    return response.blob();
  };
};
function save(blob: Blob, name: string) {
  const url = downloadBlobUrl(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Save a photo's original file, under its own name. */
export async function downloadPhoto(source: Source, photo: LibraryPhoto) {
  try {
    save(await reader(source)(photo), fileName(photo));
    toast("Download started");
  } catch {
    toast.error("Couldn't download this. Please try again.");
  }
}
/** A photo's name with the extension of its file, which a renamed or sample photo may lack. */
export function fileName({ name, contentUrl }: Pick<LibraryPhoto, "name" | "contentUrl">) {
  const extension = /\.[a-z0-9]{2,5}$/i.exec(new URL(contentUrl).pathname)?.[0] ?? "";
  return /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}${extension}`;
}
/** Save the original files of several photos as one ZIP file, with a way to stop. */
export async function downloadPhotos(source: Source, photos: readonly LibraryPhoto[]) {
  const [only] = photos;
  if (photos.length === 1 && only) return downloadPhoto(source, only);
  const id = `photos-download:${crypto.randomUUID()}`;
  const stopping = new AbortController();
  const progress = (done: number) =>
    toast.loading(
      `Downloading ${(done + 1).toLocaleString()} of ${photos.length.toLocaleString()}…`,
      {
        id,
        action: { label: "Stop", onClick: () => stopping.abort() },
      },
    );
  progress(0);
  const read = reader(source);
  try {
    const { archive, missing } = await photoArchive(
      photos.map((photo) => ({ photo, name: fileName(photo) })),
      (photo) => read(photo, stopping.signal),
      (done) => {
        stopping.signal.throwIfAborted();
        if (done < photos.length) progress(done);
      },
    );
    if (missing === photos.length) throw new Error("Nothing could be read");
    save(archive, "photos.zip");
    if (missing)
      toast.warning(
        `Download started, without ${missing === 1 ? "1 photo that" : `${missing} photos that`} couldn't be read.`,
        { id, action: undefined, duration: 10_000 },
      );
    else toast.success("Download started", { id, action: undefined, duration: 4000 });
  } catch (error) {
    if (stopping.signal.aborted)
      toast("Download stopped", { id, action: undefined, duration: 4000 });
    else
      toast.error(
        error instanceof TooLargeError
          ? "These are more than 2 GB together. Choose fewer photos."
          : "Couldn't download these. Please try again.",
        { id, action: undefined, duration: 10_000 },
      );
  }
}
