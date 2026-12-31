// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { objectTerms } from "@jeswr/rdf-serialize/wrapper";
import {
  type Album,
  buildAlbum,
  buildPhoto,
  documentUrl,
  httpIri,
  type Photo,
  PROV,
  parsePhotos,
  parseStoredAlbum,
  parseStoredPhoto,
  RestoreReceipt,
  serializePhotos,
} from "@jeswr/solid-photos";
import type { DatasetCore } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { completeRepresentation, mediaIndex } from "@/lib/media-references";
import { isStrongEtag } from "@/lib/strong-etag";
import { photoReferences } from "./references.js";
import {
  type ImageEncoder,
  isThumbnailType,
  type PreparedPhoto,
  preparePhoto,
  type UploadInput,
} from "./upload.js";

export class PhotoIoError extends Error {
  constructor(
    public readonly url: string,
    public readonly status: number,
  ) {
    super(`Photo storage request failed (${status})`);
    this.name = "PhotoIoError";
  }
}
/** The destination could not be shown to be readable by its owner alone; nothing was written. */
export class PrivateDestinationError extends Error {
  constructor() {
    super(
      "Photos couldn't confirm that your photo folders are private to you, so nothing was uploaded.",
    );
    this.name = "PrivateDestinationError";
  }
}
/**
 * A written upload could not be confirmed owner-only afterwards. `removed` is true only when
 * every resource this upload created was deleted against its own strong ETag. The message
 * names no file, URL or policy.
 */
export class PrivateWriteUnconfirmedError extends PrivateDestinationError {
  constructor(readonly removed: boolean) {
    super();
    this.message = removed
      ? "Photos couldn't confirm that your upload is private to you, so it was removed."
      : "Photos couldn't confirm that your upload is private to you. Check who can access your Photos folder.";
    this.name = "PrivateWriteUnconfirmedError";
  }
}
/**
 * Owner-only check for a destination container. `created` is true only when this client has
 * just created the container and written nothing into it, so owner-only access may be set up.
 * Resolves true only when the container is verifiably owner-only; false or a throw refuses.
 */
export type VerifyDestination = (
  container: string,
  options?: { created?: boolean },
) => Promise<boolean>;
/** After-write check: the stored version (bound to `etag` when given) and its container are owner-only. */
export type ConfirmPrivateWrite = (url: string, version: { etag?: string }) => Promise<boolean>;
type WrittenResource = readonly [string, string | null];
type WrittenPhoto = readonly [WrittenResource, WrittenResource, WrittenResource];
/**
 * Before-write check of a document that does not exist yet: any access document already set up
 * for it is absent or owner-only. Resolves true only when it is; false or a throw refuses.
 */
export type VerifyNewDocument = (url: string) => Promise<boolean>;
export interface PhotoStorageOptions {
  /** Shared only with the upload queue of this open library. */
  references?: ReturnType<typeof mediaIndex>;
  /**
   * Checked on the containing container before every RDF document write (albums, trash,
   * edits). Required: a caller that cannot check must not get a writer.
   */
  verifyDestination: VerifyDestination;
  /**
   * When given, checked on every document this client creates (create-only writes and each
   * upload's original, thumbnail and item) before it is written (sst-88cf).
   */
  verifyNewDocument?: VerifyNewDocument;
}
function strongEtag(etag: string | null): string | undefined {
  return isStrongEtag(etag) ? etag : undefined;
}
export type Precondition = { create: true } | { etag: string };
function condition(value: Precondition): Record<string, string> {
  if ("create" in value) return { "if-none-match": "*" };
  if (!value.etag.trim()) throw new TypeError("An ETag is required");
  return { "if-match": value.etag };
}

/** Fetch is mandatory, scoped to the app container including redirect hops. */
export function photoStorage(
  fetch: typeof globalThis.fetch,
  storage: string,
  options: PhotoStorageOptions,
  /** A retry adapter can reuse existing files. Those are never eligible for rollback. */
  created?: (url: string, etag: string | null) => boolean,
) {
  // Fail closed: a caller that bypasses types and omits the check gets no writer.
  if (typeof options?.verifyDestination !== "function")
    throw new TypeError("Owner-only destination checks are required");
  const base = httpIri(storage);
  if (!base.endsWith("/") || new URL(base).hash || new URL(base).search)
    throw new TypeError("Expected a storage container URL");
  const root = new URL("photos/", base).href;
  const scoped = createPodScopedFetch(root, { fetch });
  const index = options.references ?? mediaIndex(root);
  const references = (urls: readonly string[], except?: string | ReadonlyMap<string, string>) =>
    photoReferences(fetch, storage, index, urls, except);
  /** Containers this client created and has not yet verified (owner-only access may be set up). */
  const fresh = new Set<string>();
  async function verified(check: VerifyDestination, container: string) {
    const created = fresh.delete(container);
    let ok = false;
    try {
      ok = await check(container, { created });
    } catch {
      /* An unreadable policy is a refusal. */
    }
    if (!ok) {
      // Nothing is written after a refusal, so a container this client created stays
      // eligible for owner-only setup on the next attempt instead of refusing for good.
      if (created) fresh.add(container);
      throw new PrivateDestinationError();
    }
  }
  /** Refuse before creating any of `urls` when an access document already set up for it is not owner-only. */
  async function presetVerified(urls: readonly string[]) {
    const check = options.verifyNewDocument;
    if (!check) return;
    for (const url of urls) {
      let ok = false;
      try {
        ok = await check(documentUrl(url));
      } catch {
        /* An unreadable policy is a refusal. */
      }
      if (!ok) throw new PrivateDestinationError();
    }
  }
  async function read(url: string) {
    const result = await fetchRdf(documentUrl(url), {
      fetch: (input, init) => scoped(input, { ...init, cache: "no-store" }),
      headers: { "cache-control": "no-cache" },
    });
    if (!completeRepresentation(result.response)) throw new PhotoIoError(url, 206);
    return result;
  }
  async function put(url: string, body: BodyInit, contentType: string, precondition: Precondition) {
    const response = await scoped(documentUrl(url), {
      method: "PUT",
      redirect: "error",
      headers: { "content-type": contentType, ...condition(precondition) },
      body,
    });
    if (![200, 201, 204, 205].includes(response.status))
      throw new PhotoIoError(url, response.status);
    return { etag: response.headers.get("etag") };
  }
  async function write(url: string, dataset: DatasetCore, precondition: Precondition) {
    await verified(options.verifyDestination, new URL(".", documentUrl(url)).href);
    if ("create" in precondition) await presetVerified([url]);
    return put(url, await serializePhotos(dataset), "text/turtle", precondition);
  }
  async function remove(url: string, etag: string) {
    const response = await scoped(documentUrl(url), {
      method: "DELETE",
      redirect: "error",
      headers: condition({ etag }),
    });
    if (![200, 204, 205, 404, 410].includes(response.status))
      throw new PhotoIoError(url, response.status);
    const after = await scoped(documentUrl(url), { method: "HEAD", cache: "no-store" });
    if (after.status !== 404 && after.status !== 410)
      throw new PhotoIoError(url, after.ok ? 409 : after.status);
  }
  async function currentVersion(url: string) {
    const response = await scoped(documentUrl(url), { method: "HEAD", cache: "no-store" });
    if (response.status === 404 || response.status === 410) return;
    if (response.status !== 200) throw new PhotoIoError(url, response.status);
    const etag = response.headers.get("etag");
    if (!isStrongEtag(etag)) throw new TypeError("Deletion requires a strong ETag");
    return etag;
  }
  async function ensureContainers(paths: readonly string[]) {
    for (const path of paths) {
      const url = new URL(path, root).href;
      const response = await scoped(url, {
        method: "PUT",
        redirect: "error",
        headers: {
          "content-type": "text/turtle",
          "if-none-match": "*",
          link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
        body: "",
      });
      // CSS can reject an existing container before checking If-None-Match.
      // A conflict is safe to ignore only if this URL actually holds a container.
      if (response.status === 409) {
        try {
          const { dataset } = await fetchRdf(url, {
            fetch: scoped,
            headers: { "cache-control": "no-cache" },
          });
          const types = new Container(url, dataset, DataFactory).type;
          if (
            types.has("http://www.w3.org/ns/ldp#BasicContainer") ||
            types.has("http://www.w3.org/ns/ldp#Container")
          )
            continue;
        } catch (error) {
          if (!(error instanceof RdfFetchError) || (error.status !== 404 && error.status !== 410))
            throw error;
        }
      }
      if (!response.ok && response.status !== 412) throw new PhotoIoError(url, response.status);
      // A successful create-only PUT made this container: it may be set up as owner-only.
      if (response.ok) fresh.add(url);
    }
  }
  return {
    root,
    referenceIndex: index,
    references,
    read,
    write,
    remove,
    currentVersion,
    ensureContainers,
    async loadPhoto(url: string) {
      const { dataset, etag } = await read(url);
      return { photo: parseStoredPhoto(url, dataset), dataset, etag };
    },
    async loadPhotos(url: string, stamp?: string) {
      const { dataset, etag } = await read(url);
      if (stamp) index.record(url, stamp, dataset);
      return { photos: parsePhotos(url, dataset, { tolerant: true }), etag };
    },
    async savePhoto(url: string, photo: Photo, precondition: Precondition) {
      const dataset = buildPhoto(url, photo);
      if ("etag" in precondition) {
        condition(precondition);
        const existing = await read(url);
        if (existing.etag !== precondition.etag) throw new PhotoIoError(url, 412);
        // Supported photo fields are replaceable; completion evidence is durable. A receipt
        // the reader cannot recognise (ambiguous or not an IRI) refuses the save rather than
        // being dropped, as `parseTrash` does, so a paused restore can still find its own.
        const receipt = new RestoreReceipt(`${documentUrl(url)}#it`, existing.dataset, DataFactory);
        const activity = receipt.restoreActivity;
        if (activity === undefined && objectTerms(receipt, `${PROV}wasGeneratedBy`).size)
          throw new TypeError("This photo has a restore record Photos can't read");
        new RestoreReceipt(`${documentUrl(url)}#it`, dataset, DataFactory).restoreActivity =
          activity;
      }
      return write(url, dataset, precondition);
    },
    async loadAlbum(url: string) {
      const { dataset, etag } = await read(url);
      return { album: parseStoredAlbum(url, dataset), etag };
    },
    async saveAlbum(url: string, album: Album, precondition: Precondition) {
      return write(url, buildAlbum(url, album), precondition);
    },
    /**
     * Replace a photo's thumbnail, e.g. after turning the photo. The original is never written
     * again: there is no method for it.
     */
    async replaceThumbnail(url: string, thumbnail: Blob) {
      const folder = new URL("thumbs/", root).href;
      if (!url.startsWith(folder) || !isThumbnailType(thumbnail.type))
        throw new TypeError("Expected a thumbnail");
      await verified(options.verifyDestination, folder);
      const current = await scoped(url, {
        method: "HEAD",
        headers: { "cache-control": "no-cache" },
      });
      if (!current.ok) throw new PhotoIoError(url, current.status);
      const etag = strongEtag(current.headers.get("etag"));
      if (!etag) throw new TypeError("Replacing a thumbnail requires a strong ETag");
      await put(url, thumbnail, thumbnail.type, { etag });
    },
    async list(containerUrl: string): Promise<string[]> {
      return (await entries(containerUrl)).map(({ url }) => url);
    },
    entries,
    async uploadPhotos(
      inputs: readonly UploadInput[],
      encoder: ImageEncoder,
      now: string,
      verifyDestination: VerifyDestination,
      confirmWrite: ConfirmPrivateWrite,
    ) {
      requireChecks(verifyDestination, confirmWrite);
      // Prepare before creating/writing resources, so invalid inputs do not publish metadata.
      const uploaded = [];
      for (const input of inputs)
        uploaded.push(
          ...(await uploadPrepared(
            [await preparePhoto(storage, input, encoder, now)],
            verifyDestination,
            confirmWrite,
          )),
        );
      return uploaded;
    },
    /** Write photos already prepared by `preparePhoto`, without reading or stripping them again. */
    uploadPrepared,
    confirmUploaded,
  };
  /** What a folder holds, in order, with what it says about when and how each was last changed. */
  async function entries(containerUrl: string): Promise<ListedResource[]> {
    const { dataset } = await fetchRdf(containerUrl, {
      fetch: scoped,
      headers: { "cache-control": "no-cache" },
    });
    const container = new Container(containerUrl, dataset, DataFactory);
    return [...container.contains]
      .map((resource) => {
        const optional = <T>(read: () => T | undefined) => {
          try {
            return read();
          } catch {
            return undefined; // A value of another kind says nothing.
          }
        };
        return {
          url: resource.id,
          modified: optional(() => resource.modified),
          size: optional(() => resource.size),
        };
      })
      .sort((a, b) => (a.url < b.url ? -1 : 1));
  }
  async function uploadPrepared<T extends PreparedPhoto>(
    items: readonly T[],
    verifyDestination: VerifyDestination,
    confirmWrite: ConfirmPrivateWrite,
  ) {
    requireChecks(verifyDestination, confirmWrite);
    const uploaded = [];
    for (const prepared of items) {
      await ensureContainers(["", "originals/", "thumbs/", "items/"]);
      // Containers exist now, so their effective policy can be read; nothing private is written
      // until every destination has been shown to be owner-only. Each file re-checks, so a
      // policy change during a long batch is seen before the next file. The Photos folder
      // itself is checked too (favourites are written there), so it is set up owner-only
      // when this upload created it.
      for (const path of ["", "originals/", "thumbs/", "items/"])
        await verified(verifyDestination, new URL(path, root).href);
      const create = { create: true } as const;
      const { contentUrl, thumbnailUrl } = prepared.photo;
      await presetVerified([contentUrl, thumbnailUrl as string, prepared.itemUrl]);
      const original = await put(contentUrl, prepared.original, prepared.original.type, create);
      const thumbnail = await put(
        thumbnailUrl as string,
        prepared.thumbnail,
        prepared.thumbnail.type,
        create,
      );
      const result = await put(
        prepared.itemUrl,
        await serializePhotos(buildPhoto(prepared.itemUrl, prepared.photo)),
        "text/turtle",
        create,
      );
      // After-write confirmation: each stored version and its container are still owner-only.
      await confirmUploaded(
        confirmWrite,
        [
          [prepared.itemUrl, result.etag],
          [contentUrl, original.etag],
          [thumbnailUrl as string, thumbnail.etag],
        ],
        prepared,
      );
      uploaded.push({ ...prepared, ...result });
    }
    return uploaded;
  }
  /**
   * On any refusal, delete what this upload created (item first) and refuse. Also used to
   * confirm a reconciled retry before it is reported as uploaded.
   */
  async function confirmUploaded(
    confirmWrite: ConfirmPrivateWrite,
    written: WrittenPhoto,
    prepared?: PreparedPhoto,
  ) {
    for (const [url, etag] of written) {
      const bound = strongEtag(etag);
      let ok = false;
      try {
        ok = await confirmWrite(url, bound === undefined ? {} : { etag: bound });
      } catch {
        /* An unreadable policy is a refusal. */
      }
      if (ok) continue;
      throw new PrivateWriteUnconfirmedError(await rollback(written, prepared).catch(() => false));
    }
  }
  async function rollback(written: WrittenPhoto, prepared?: PreparedPhoto) {
    const [[item, version], ...files] = written;
    if (created && !created(item, version)) return false;
    if ((await references([item], item)).has(item)) return false;
    let removed = isStrongEtag(version);
    if (isStrongEtag(version)) await remove(item, version);
    else {
      // If the item's PUT lacked a validator, keep it. Only take back private
      // bytes when the description is still exactly the one we just wrote.
      if (
        !prepared ||
        !isomorphic([...(await read(item)).dataset], [...buildPhoto(item, prepared.photo)])
      )
        return false;
    }
    for (const [target, match] of files) {
      if (!isStrongEtag(match) || (created && !created(target, match))) {
        removed = false;
        continue;
      }
      try {
        const used = await references([item, target], isStrongEtag(version) ? undefined : item);
        if (used.has(item) || used.has(target)) {
          removed = false;
          continue;
        }
        await remove(target, match);
      } catch {
        removed = false;
      }
    }
    return removed;
  }
}
function requireChecks(verify: unknown, confirm: unknown) {
  // Fail closed: a caller that omits an owner-only check must not write unchecked.
  if (typeof verify !== "function" || typeof confirm !== "function")
    throw new TypeError("Owner-only destination checks are required");
}
export interface ListedResource {
  readonly url: string;
  readonly modified: Date | undefined;
  readonly size: number | undefined;
}
export type PhotoStorage = ReturnType<typeof photoStorage>;
