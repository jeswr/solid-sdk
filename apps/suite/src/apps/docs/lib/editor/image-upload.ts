// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2

import { displayImageBlob } from "../../editor/image-blob";
import { ResourceWriteError } from "../model/errors";
import { ByteLimitError, readCappedBlob } from "./capped-read";
import { validateImage } from "./logic";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};
/** Where `uploadPodImage` keeps the picture with this id. */
export const podImageAddress = (file: Blob, container: string, id: string) =>
  `${container}${encodeURIComponent(id)}.${EXTENSIONS[file.type]}`;

/** Shared Docs/Notes upload: never trust the original file name or follow redirects. */
export async function uploadPodImage(
  file: Blob,
  container: string,
  fetchImpl: typeof fetch,
  uploadId?: string,
  /** Told the new file's ETag when this call created it, never when it adopted an earlier one. */
  onCreated?: (etag: string | null) => void,
) {
  const error = validateImage(file);
  if (error) throw new Error(error);
  const src = podImageAddress(file, container, uploadId ?? crypto.randomUUID());
  const response = await fetchImpl(src, {
    method: "PUT",
    redirect: "error",
    headers: { "content-type": file.type, "if-none-match": "*" },
    body: file,
  });
  if (!response.ok) {
    if (!uploadId || response.status !== 412)
      throw new Error("Upload failed", { cause: new ResourceWriteError(src, response.status) });
    // An interrupted conversion may have written these bytes before losing its acknowledgement.
    const existing = await fetchImpl(src, { redirect: "error" });
    if (!existing.ok) throw new Error("Upload failed");
    // Anything longer than our own bytes is not our upload: stop reading at that size.
    let prior: Uint8Array;
    try {
      prior = new Uint8Array(await (await readCappedBlob(existing, file.size)).arrayBuffer());
    } catch (error) {
      if (error instanceof ByteLimitError) throw new Error("Upload failed");
      throw error;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (prior.length !== bytes.length || prior.some((byte, index) => byte !== bytes[index]))
      throw new Error("Upload failed");
  } else onCreated?.(response.headers.get("etag"));
  return src;
}

/** Active formats are decoded to PNG before any navigable blob URL is published. */
export async function readPodImage(
  src: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal | null = null,
) {
  const response = await fetchImpl(src, { signal, redirect: "error" });
  if (!response.ok) throw new Error("Image unavailable");
  return displayImageBlob(await response.blob());
}
