// AUTHORED-BY Codex GPT-6

import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { matchesBinary } from "@/lib/matches-binary";
import { completeRepresentation } from "@/lib/media-references";
import { isStrongEtag } from "@/lib/strong-etag";
import {
  PhotoIoError,
  type PhotoStorageOptions,
  type PreparedPhoto,
  photoStorage,
  type UploadInput,
} from "../model";
import { googlePhotosStorage } from "./google-photos";

type Pending = {
  input: UploadInput;
  prepared: PreparedPhoto;
  now: string;
  itemVersion?: string | null;
};
/** Strong validators prove which partial writes this adapter may clean up.
 * Successful creates without validators and every unsuccessful create retain
 * their prepared bytes for the same byte-verified resume path. An HTTP failure
 * (including a gateway error) cannot prove that the PUT did not commit. */
export function photoDataStorage(
  fetch: typeof globalThis.fetch,
  storage: string,
  options: PhotoStorageOptions,
) {
  const root = new URL("photos/", storage).href;
  const createdBinaries = new Map<string, string>();
  // Only a confirmed create can authorize removal when a retry is abandoned.
  // A lost reply or a collision may allow a resume, never a deletion.
  const confirmedCreates = new Set<string>();
  const ambiguousBinaries = new Map<string, Blob>();
  const uploads = new Map<string, Pending>();
  const items = `${root}items/`;
  const pending = (url: string) => uploads.get(url.slice(items.length, -4));
  const created = (url: string, etag: string | null) =>
    url.startsWith(items)
      ? pending(url)?.itemVersion === etag
      : confirmedCreates.has(url) && createdBinaries.get(url) === etag;
  const scoped = createPodScopedFetch(root, { fetch, maxRedirects: 0 });
  const observed: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const create =
      init?.method === "PUT" &&
      new Headers(init.headers).get("if-none-match") === "*" &&
      !url.endsWith("/");
    const binaryCreate =
      create && (url.startsWith(`${root}originals/`) || url.startsWith(`${root}thumbs/`));
    const owned = createdBinaries.get(url);
    const expected = ambiguousBinaries.get(url);
    if (binaryCreate && expected) {
      // A PUT may have committed without returning a usable validator. Compare
      // exact prepared bytes and use that same fresh GET's strong ETag to resume.
      const current = await scoped(url, {
        cache: "no-store",
        headers: { "cache-control": "no-cache" },
      });
      if (current.status !== 404) {
        const etag = current.headers.get("etag");
        if (!completeRepresentation(current) || !isStrongEtag(etag)) {
          void current.body?.cancel();
          throw new PhotoIoError(url, current.ok ? 412 : current.status);
        }
        if (!(await matchesBinary(current.body, expected))) throw new PhotoIoError(url, 412);
        createdBinaries.set(url, etag);
        ambiguousBinaries.delete(url);
        return new Response(null, { status: 201, headers: { etag } });
      }
      ambiguousBinaries.delete(url);
    }
    if (binaryCreate && owned) {
      const current = await scoped(url, {
        method: "HEAD",
        cache: "no-store",
        headers: { "if-match": owned, "cache-control": "no-cache" },
      });
      if (current.status === 404) createdBinaries.delete(url);
      else {
        if (current.status !== 200) throw new PhotoIoError(url, current.status);
        if (current.headers.get("etag") !== owned) throw new PhotoIoError(url, 412);
        return new Response(null, { status: 201, headers: { etag: owned } });
      }
    }
    if (binaryCreate) confirmedCreates.delete(url);
    let response: Response;
    try {
      response = await fetch(input, init);
    } catch (error) {
      // The model supplies Blob bodies for both binary stages. Retain the same
      // prepared bytes; a fresh ID/input must never adopt this ambiguous write.
      if (binaryCreate) ambiguousBinaries.set(url, init?.body as Blob);
      throw error;
    }
    const etag = response.headers.get("etag");
    const committed = [200, 201, 204, 205].includes(response.status);
    if (create && url.startsWith(items) && committed) {
      const entry = pending(url);
      if (entry) entry.itemVersion = etag;
    }
    if (binaryCreate && committed) confirmedCreates.add(url);
    if (binaryCreate && committed && isStrongEtag(etag)) createdBinaries.set(url, etag);
    else if (binaryCreate) ambiguousBinaries.set(url, init?.body as Blob);
    return response;
  };
  const photos = photoStorage(observed, storage, options, created);
  function forgetBinary(url: string) {
    confirmedCreates.delete(url);
    createdBinaries.delete(url);
    ambiguousBinaries.delete(url);
  }
  return {
    ...photos,
    googlePhotos: googlePhotosStorage(fetch, storage),
    createdBinaries,
    confirmedCreates,
    uploads,
    /** Only versions returned by successful create-only writes of this upload. */
    versions(prepared: PreparedPhoto) {
      const versions = new Map<string, string>();
      const { itemUrl, photo } = prepared;
      const version = pending(itemUrl)?.itemVersion;
      if (isStrongEtag(version)) versions.set(itemUrl, version);
      for (const url of [photo.contentUrl, photo.thumbnailUrl as string]) {
        const tag = createdBinaries.get(url);
        if (tag && confirmedCreates.has(url)) versions.set(url, tag);
      }
      return versions;
    },
    forgetBinary,
    /** Check after the bytes have been verified. An item may have landed meanwhile. */
    async removeUnused(
      item: string,
      versions: ReadonlyMap<string, string>,
      active?: () => boolean,
    ) {
      const removed: string[] = [];
      for (const [url, tag] of versions) {
        try {
          // The last deletion may have taken long enough for another item
          // to be published. Verify each file immediately before removing it.
          const used = await photos.references([item, url]);
          if (used.has(item)) return removed;
          if (used.has(url)) continue;
          const head = await scoped(item, { method: "HEAD", cache: "no-store" });
          if (![404, 410].includes(head.status) || active?.() === false) continue;
          await photos.remove(url, tag);
          forgetBinary(url);
          removed.push(url);
        } catch {
          // Another file may still be removable.
        }
      }
      return removed;
    },
    /** The ETag of a binary this client created, while the pod still holds that version; else null. */
    async ownedBinary(url: string): Promise<string | null> {
      const owned = createdBinaries.get(url);
      if (!owned) return null;
      const current = await scoped(url, {
        method: "HEAD",
        cache: "no-store",
        headers: { "if-match": owned, "cache-control": "no-cache" },
      });
      return current.status === 200 && current.headers.get("etag") === owned ? owned : null;
    },
  };
}
export type PhotoDataStorage = ReturnType<typeof photoDataStorage>;
