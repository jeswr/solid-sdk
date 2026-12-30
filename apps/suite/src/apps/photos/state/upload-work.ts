// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import type { PodSession } from "@/lib/session/pod-session";
import { browserEncoder, LocationStripError } from "../lib/browser/encoder";
import { alreadyUploaded } from "../lib/data/duplicates";
import type { LibraryPhoto } from "../lib/data/library";
import { VERIFIED_DESTINATION_TTL_MS } from "../lib/data/private-destination";
import { children, requireEtag, statusOf } from "../lib/data/shared";
import { photoDataStorage } from "../lib/data/storage";
import { takeoutFailure } from "../lib/data/takeout-import";
import { limitedFetch } from "../lib/data/time-limit";
import { uploadFiles } from "../lib/data/upload";
import { createBinarySizer } from "../lib/data/usage";
import {
  type ConfirmPrivateWrite,
  type PhotoStorageOptions,
  PrivateDestinationError,
  PrivateWriteUnconfirmedError,
  type VerifyDestination,
} from "../lib/model";
import { VideoLocationError } from "../lib/model/mp4";
import { abandonUpload } from "./abandon-upload";
import { isTransient, type UploadWork } from "./upload-queue";

/** A request that isn't answered can't hold up the queue, and a large file gets its time. */
const REQUEST_MS = 60_000;
/** Slower than this, a phone's connection is as good as gone. */
const BYTES_PER_MS = 16;

/**
 * The transport for uploads: every request ends, and folders that were just found to exist are not
 * asked for again with each file.
 */
export function uploadFetch(fetch: typeof globalThis.fetch, root: string): typeof fetch {
  const folders = new Map<string, number>();
  return async (input, init) => {
    const url = String(input);
    const folder = init?.method === "PUT" && url.startsWith(root) && url.endsWith("/");
    if (folder && Date.now() - (folders.get(url) ?? 0) < VERIFIED_DESTINATION_TTL_MS)
      return new Response(null, { status: 412 });
    const bytes = init?.body instanceof Blob ? init.body.size : 0;
    const response = await limitedFetch(fetch, REQUEST_MS + Math.ceil(bytes / BYTES_PER_MS))(
      input,
      init,
    );
    // 409: some servers answer that for a folder that exists, and the caller has looked then.
    if (folder && (response.ok || response.status === 409 || response.status === 412))
      folders.set(url, Date.now());
    // A folder that was removed has to be made again.
    else if (response.status === 404) folders.clear();
    return response;
  };
}

/** Why a file couldn't be uploaded, for the person who chose it. */
export function explainUpload(error: unknown, type: string, stripLocation: boolean): string {
  const status = statusOf(error);
  if (
    error instanceof LocationStripError ||
    error instanceof VideoLocationError ||
    error instanceof PrivateDestinationError
  )
    return error.message;
  if (status === 507) return "Your pod is full.";
  if (status === 413) return "This file is larger than your pod accepts.";
  if (status === 401 || status === 403) return "Your pod didn't allow it. Try signing in again.";
  if (status === 412) return "It may have been uploaded already. Look in Photos before you retry.";
  if (isTransient(error)) return "Your pod couldn't be reached.";
  if (!/^(?:image|video)\//.test(type)) return "This isn't a photo or a video.";
  if (stripLocation && /^image\/(?:heic|heif|tiff|avif|gif)$/.test(type))
    return "Location can't be removed from this format here. Turn off “Remove location from uploads”, then try again.";
  const { reason = "" } = takeoutFailure(error, type, stripLocation) as { reason?: string };
  return reason || "This file couldn't be uploaded.";
}

export function uploadWork({
  session,
  options,
  verifyDestination,
  confirmWrite,
  photos,
}: {
  session: PodSession;
  options: PhotoStorageOptions;
  verifyDestination: VerifyDestination;
  confirmWrite: ConfirmPrivateWrite;
  photos: () => Promise<readonly LibraryPhoto[]>;
}): Pick<UploadWork, "upload" | "duplicate" | "recover" | "explain" | "abandon"> {
  const { fetch, storageUrl } = session;
  const root = new URL("photos/", storageUrl).href;
  const io = photoDataStorage(uploadFetch(fetch, root), storageUrl, options);
  const sizer = createBinarySizer(limitedFetch(fetch), root);
  return {
    upload: async ({ id, name, original, stripLocation, added }, progress) => {
      const [result] = await uploadFiles(io, [{ name, original }], {
        encoder: browserEncoder,
        stripLocation,
        verifyDestination,
        confirmWrite,
        now: added.toISOString(),
        id: () => id,
        onProgress: (_, percent) => progress(percent),
      });
      if (!result) throw new Error("Nothing was uploaded");
      return result;
    },
    duplicate: async (file) =>
      alreadyUploaded(file, await photos(), sizer.measure, async () => {
        try {
          if (file.type === "video/mp4" || file.type === "video/quicktime")
            return (await browserEncoder.readMovie?.(file, true))?.stripped?.size;
          return (await browserEncoder.stripLocation(file)).size;
        } catch {
          return undefined;
        }
      }),
    recover: async (id, renew) => {
      const item = `${io.root}items/${id}.ttl`;
      const found = await io.loadPhoto(item).catch((error: unknown) => {
        if (statusOf(error) !== 404 && statusOf(error) !== 410) throw error;
        return undefined;
      });
      if (found && !renew) {
        // The visit that sent it may have closed before it could look, or was refused.
        const { contentUrl, thumbnailUrl } = found.photo ?? {};
        for (const url of [item, contentUrl, ...(thumbnailUrl ? [thumbnailUrl] : [])])
          if (!url || !(await confirmWrite(url, {}))) throw new PrivateWriteUnconfirmedError(false);
        return true;
      }
      if (found) await io.remove(item, requireEtag(found.etag));
      // Files whose photo was never finished: this id was made here, and nothing else uses it.
      for (const folder of ["originals/", "thumbs/"])
        for (const url of await children(io, folder))
          if (url.startsWith(`${io.root}${folder}${id}.`)) {
            await io.removeBinary(url);
            io.forgetBinary(url);
          }
      io.uploads.delete(id);
      return false;
    },
    abandon: (id, name) => abandonUpload(session, io, id, name),
    explain: explainUpload,
  };
}
