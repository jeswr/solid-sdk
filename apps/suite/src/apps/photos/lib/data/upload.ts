// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6

import { buildPhoto } from "@jeswr/solid-photos";
import { isomorphic } from "rdf-isomorphic";
import {
  type CaptureMetadata,
  type ConfirmPrivateWrite,
  type ImageEncoder,
  type PreparedPhoto,
  PrivateDestinationError,
  PrivateWriteUnconfirmedError,
  preparePhoto,
  type VerifyDestination,
} from "../model";
import { statusOf } from "./shared";
import type { PhotoDataStorage } from "./storage";

export interface UploadFile {
  name: string;
  original: Blob;
  /** Outside details (e.g. a Takeout sidecar) that fill gaps in the file's EXIF. */
  metadata?: CaptureMetadata | undefined;
}
export interface UploadOptions {
  encoder: ImageEncoder;
  stripLocation: boolean;
  now: string;
  id: () => string;
  /** Owner-only check for each destination container; required by every production caller. */
  verifyDestination: VerifyDestination;
  /** After-write owner-only confirmation of each stored resource; required as well. */
  confirmWrite: ConfirmPrivateWrite;
  onProgress?: (index: number, progress: number) => void;
}
export type UploadResult =
  | { ok: true; url: string; id: string }
  | { ok: false; error: unknown; id: string };
/** Each file is a separate model batch. Clean up unpublished partial writes before retry. */
export async function uploadFiles(
  io: PhotoDataStorage,
  files: readonly UploadFile[],
  options: UploadOptions,
): Promise<UploadResult[]> {
  // Fail closed: a caller that omits an owner-only check must not write unchecked.
  if (typeof options.verifyDestination !== "function" || typeof options.confirmWrite !== "function")
    throw new TypeError("Owner-only destination checks are required");
  const results: UploadResult[] = [];
  for (const [index, file] of files.entries()) {
    const id = options.id();
    let prepared: PreparedPhoto | undefined;
    try {
      options.onProgress?.(index, 0);
      const input = { ...file, id, stripLocation: options.stripLocation };
      const retry = io.uploads.get(id);
      if (
        retry &&
        (retry.input.original !== file.original ||
          retry.input.name !== file.name ||
          retry.input.metadata !== file.metadata ||
          retry.input.stripLocation !== options.stripLocation)
      )
        throw new TypeError("Retry must use the same upload input");
      prepared =
        retry?.prepared ??
        (await preparePhoto(new URL("../", io.root).href, input, options.encoder, options.now));
      const now = retry?.now ?? options.now;
      io.uploads.set(id, { input, prepared, now });
      options.onProgress?.(index, 30);
      // Preparation is cached; the model writes the prepared bytes without reading the file
      // again. Every file re-checks its destinations (the caller may cache briefly) and
      // confirms what it wrote.
      await io.uploadPrepared([prepared], options.verifyDestination, options.confirmWrite);
      options.onProgress?.(index, 100);
      io.forgetBinary(prepared.photo.contentUrl);
      io.forgetBinary(prepared.photo.thumbnailUrl as string);
      io.uploads.delete(id);
      results.push({ ok: true, url: prepared.itemUrl, id });
    } catch (error) {
      // Never delete a create-only collision. Metadata may have reached the pod even
      // when its response was lost; in that case keep both binaries for reconciliation.
      // An owner-only refusal is never reconciled into a success: the model has already
      // removed what it wrote where it could.
      let failure = error;
      if (prepared && !(error instanceof PrivateDestinationError)) {
        try {
          const existing = await io.read(prepared.itemUrl).catch((failure: unknown) => {
            if (statusOf(failure) === 404) return null;
            throw failure;
          });
          if (
            existing &&
            (await io.ownsBinary(prepared.photo.contentUrl)) &&
            (await io.ownsBinary(prepared.photo.thumbnailUrl as string)) &&
            isomorphic([...existing.dataset], [...buildPhoto(prepared.itemUrl, prepared.photo)])
          ) {
            // A reconciled upload (a lost response, or a retry after an earlier refusal whose
            // cleanup failed) is confirmed owner-only like a fresh one before it counts.
            try {
              await io.confirmUploaded(options.confirmWrite, [
                [prepared.itemUrl, existing.etag],
                [
                  prepared.photo.contentUrl,
                  io.createdBinaries.get(prepared.photo.contentUrl) ?? null,
                ],
                [
                  prepared.photo.thumbnailUrl as string,
                  io.createdBinaries.get(prepared.photo.thumbnailUrl as string) ?? null,
                ],
              ]);
            } catch (refusal) {
              if (!(refusal instanceof PrivateWriteUnconfirmedError)) throw refusal;
              if (refusal.removed) {
                io.forgetBinary(prepared.photo.contentUrl);
                io.forgetBinary(prepared.photo.thumbnailUrl as string);
                io.uploads.delete(id);
              }
              failure = refusal;
              throw refusal;
            }
            io.forgetBinary(prepared.photo.contentUrl);
            io.forgetBinary(prepared.photo.thumbnailUrl as string);
            io.uploads.delete(id);
            options.onProgress?.(index, 100);
            results.push({ ok: true, url: prepared.itemUrl, id });
            continue;
          }
          if (!existing && statusOf(error) !== 412) {
            for (const url of [prepared.photo.contentUrl, prepared.photo.thumbnailUrl as string]) {
              const etag = io.createdBinaries.get(url);
              if (etag) {
                await io.remove(url, etag);
                io.forgetBinary(url);
              }
            }
          }
        } catch {
          /* Preserve recoverable binaries when storage is unavailable. */
        }
      }
      results.push({ ok: false, error: failure, id });
    }
  }
  return results;
}
