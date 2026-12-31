// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { withBrowserLock } from "@/lib/browser-lock";
import { matchesBinary } from "@/lib/matches-binary";
import { completeRepresentation } from "@/lib/media-references";
import type { PodSession } from "@/lib/session/pod-session";
import { isStrongEtag } from "@/lib/strong-etag";
import { browserEncoder, LocationStripError } from "../lib/browser/encoder";
import { alreadyUploaded } from "../lib/data/duplicates";
import type { LibraryPhoto } from "../lib/data/library";
import { VERIFIED_DESTINATION_TTL_MS } from "../lib/data/private-destination";
import { statusOf } from "../lib/data/shared";
import { photoDataStorage } from "../lib/data/storage";
import { takeoutFailure } from "../lib/data/takeout-import";
import { limitedFetch } from "../lib/data/time-limit";
import { uploadFiles, uploadLock } from "../lib/data/upload";
import { createBinarySizer } from "../lib/data/usage";
import {
  type ConfirmPrivateWrite,
  isOriginalExtension,
  PhotoIoError,
  type PhotoStorageOptions,
  PrivateDestinationError,
  PrivateWriteUnconfirmedError,
  thumbnailUrls,
  type VerifyDestination,
} from "../lib/model";
import { readMovie, VideoLocationError } from "../lib/model/mp4";
import { abandonUpload } from "./abandon-upload";
import { isTransient, type UploadWork } from "./upload-queue";

/** A request that isn't answered can't hold up the queue, and a large file gets its time. */
const REQUEST_MS = 60_000;
/** Slower than this, a phone's connection is as good as gone. */
const BYTES_PER_MS = 16;

/** Reproduce the original that preparePhoto sent, including MP4 and MOV metadata removal. */
async function stripped(original: Blob) {
  if (original.type !== "video/mp4" && original.type !== "video/quicktime")
    return browserEncoder.stripLocation(original);
  const movie = await (browserEncoder.readMovie ?? readMovie)(original, true);
  if (!movie.stripped) throw new TypeError("Encoder returned no stripped video");
  return movie.stripped;
}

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
}): Pick<UploadWork, "upload" | "duplicate" | "recover" | "explain" | "abandon" | "completed"> {
  const { fetch, storageUrl } = session;
  const root = new URL("photos/", storageUrl).href;
  const io = photoDataStorage(uploadFetch(fetch, root), storageUrl, options);
  const scoped = createPodScopedFetch(root, { fetch: limitedFetch(fetch), maxRedirects: 0 });
  const versions = new Map<string, ReadonlyMap<string, string>>();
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
        onCreated: (created) => versions.set(id, created),
      });
      if (!result) throw new Error("Nothing was uploaded");
      return result;
    },
    completed: (id) => versions.delete(id),
    duplicate: async (file) =>
      alreadyUploaded(file, await photos(), sizer.measure, async () => {
        try {
          return (await stripped(file)).size;
        } catch {
          return undefined;
        }
      }),
    recover: (id, renew, queued) =>
      withBrowserLock(uploadLock(root, id), async () => {
        const item = `${io.root}items/${id}.ttl`;
        const requireActive = () => {
          if (session.active?.() === false) throw new PhotoIoError(item, 401);
        };
        requireActive();
        const found = await io.loadPhoto(item).catch((error: unknown) => {
          if (statusOf(error) !== 404 && statusOf(error) !== 410) throw error;
          return undefined;
        });
        if (found && !renew) {
          // Another visit may have sent it. A private description alone doesn't
          // establish that the files are there, or that they match the queued copy.
          const { contentUrl, thumbnailUrl } = found.photo ?? {};
          const prefix = `${root}originals/${id}.`;
          if (
            !contentUrl?.startsWith(prefix) ||
            !isOriginalExtension(contentUrl.slice(prefix.length)) ||
            !thumbnailUrl ||
            !thumbnailUrls(root, id).includes(thumbnailUrl)
          )
            throw new PhotoIoError(item, 412);
          const checked = new Map<string, string>();
          for (const url of [item, contentUrl, thumbnailUrl]) {
            const compare = url === contentUrl && queued;
            const expected =
              compare &&
              (compare.stripLocation ? await stripped(compare.original) : compare.original);
            const request = expected
              ? createPodScopedFetch(root, {
                  fetch: limitedFetch(fetch, REQUEST_MS + Math.ceil(expected.size / BYTES_PER_MS)),
                  maxRedirects: 0,
                })
              : scoped;
            const current = await request(url, {
              method: compare ? "GET" : "HEAD",
              cache: "no-store",
            });
            const etag = current.headers.get("etag");
            if (!completeRepresentation(current) || (url === item && etag !== found.etag)) {
              void current.body?.cancel();
              throw new PhotoIoError(
                url,
                current.ok || [404, 410].includes(current.status) ? 412 : current.status,
              );
            }
            if (expected && !(await matchesBinary(current.body, expected)))
              throw new PhotoIoError(url, 412);
            requireActive();
            if (queued) {
              if (!isStrongEtag(etag)) throw new PhotoIoError(url, 412);
              checked.set(url, etag);
            }
            if (!(await confirmWrite(url, isStrongEtag(etag) ? { etag } : {})))
              throw new PrivateWriteUnconfirmedError(false);
          }
          // The last policy check may have outlived the first file. A success
          // here discards the queued original on this device.
          requireActive();
          await Promise.all(
            [...checked].map(async ([url, version]) => {
              const current = await scoped(url, {
                method: "HEAD",
                cache: "no-store",
                headers: { "If-Match": version },
              });
              if (!completeRepresentation(current) || current.headers.get("etag") !== version)
                throw new PhotoIoError(
                  url,
                  current.ok || [404, 410].includes(current.status) ? 412 : current.status,
                );
            }),
          );
          requireActive();
          return true;
        }
        if (!renew) return false;
        // Never infer ownership from the name. Check all versions before removing
        // anything, including the description. A new visit has no such proof.
        const pending = io.uploads.get(id)?.prepared;
        const proof = pending ? io.versions(pending) : versions.get(id);
        if (found && (!found.etag || proof?.get(item) !== found.etag || proof.size !== 3))
          throw new PhotoIoError(item, 412);
        const files = pending
          ? [pending.photo.contentUrl, pending.photo.thumbnailUrl as string]
          : [...(proof?.keys() ?? [])].filter((url) => url !== item);
        const remove = new Map<string, string>();
        for (const url of files) {
          const current = await scoped(url, { method: "HEAD", cache: "no-store" });
          if ([404, 410].includes(current.status)) continue;
          if (current.status !== 200) throw new PhotoIoError(url, current.status);
          const tag = proof?.get(url);
          if (!tag || current.headers.get("etag") !== tag) throw new PhotoIoError(url, 412);
          remove.set(url, tag);
        }
        if (found || remove.size) {
          const targets = [item, ...files];
          const used = await io.references(targets, item);
          if (targets.some(used.has)) throw new PhotoIoError(item, 412);
          requireActive();
          if (found?.etag) await io.remove(item, found.etag);
          for (const [url, tag] of remove) {
            const now = await io.references([item, url]);
            if (now.has(item) || now.has(url)) throw new PhotoIoError(item, 412);
            requireActive();
            await io.remove(url, tag);
          }
        }
        for (const url of files) io.forgetBinary(url);
        versions.delete(id);
        io.uploads.delete(id);
        return false;
      }),
    abandon: (id, name) => abandonUpload(session, io, id, name),
    explain: explainUpload,
  };
}
