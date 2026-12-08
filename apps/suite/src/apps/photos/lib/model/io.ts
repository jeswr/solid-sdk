// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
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
import { type ImageEncoder, preparePhoto, type UploadInput } from "./upload.js";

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
export type Precondition = { create: true } | { etag: string };
function condition(value: Precondition): Record<string, string> {
  if ("create" in value) return { "if-none-match": "*" };
  if (!value.etag.trim()) throw new TypeError("An ETag is required");
  return { "if-match": value.etag };
}

/** Fetch is mandatory, scoped to the app container including redirect hops. */
export function photoStorage(fetch: typeof globalThis.fetch, storage: string) {
  const base = httpIri(storage);
  if (!base.endsWith("/") || new URL(base).hash || new URL(base).search)
    throw new TypeError("Expected a storage container URL");
  const root = new URL("photos/", base).href;
  const scoped = createPodScopedFetch(root, { fetch });
  async function read(url: string) {
    return fetchRdf(documentUrl(url), { fetch: scoped, headers: { "cache-control": "no-cache" } });
  }
  async function put(url: string, body: BodyInit, contentType: string, precondition: Precondition) {
    const response = await scoped(documentUrl(url), {
      method: "PUT",
      redirect: "error",
      headers: { "content-type": contentType, ...condition(precondition) },
      body,
    });
    if (!response.ok) throw new PhotoIoError(url, response.status);
    return { etag: response.headers.get("etag") };
  }
  async function write(url: string, dataset: DatasetCore, precondition: Precondition) {
    return put(url, await serializePhotos(dataset), "text/turtle", precondition);
  }
  async function remove(url: string, etag: string) {
    const response = await scoped(documentUrl(url), {
      method: "DELETE",
      redirect: "error",
      headers: condition({ etag }),
    });
    if (!response.ok && response.status !== 404 && response.status !== 410)
      throw new PhotoIoError(url, response.status);
  }
  async function removeBinary(url: string) {
    const response = await scoped(documentUrl(url), { method: "HEAD" });
    if (response.status === 404 || response.status === 410) return;
    if (!response.ok) throw new PhotoIoError(url, response.status);
    const etag = response.headers.get("etag");
    if (!etag) throw new TypeError("Binary deletion requires an ETag");
    await remove(url, etag);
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
    }
  }
  return {
    root,
    read,
    write,
    remove,
    removeBinary,
    ensureContainers,
    async loadPhoto(url: string) {
      const { dataset, etag } = await read(url);
      return { photo: parseStoredPhoto(url, dataset), dataset, etag };
    },
    async loadPhotos(url: string) {
      const { dataset, etag } = await read(url);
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
    async list(containerUrl: string): Promise<string[]> {
      const { dataset } = await fetchRdf(containerUrl, {
        fetch: scoped,
        headers: { "cache-control": "no-cache" },
      });
      const container = new Container(containerUrl, dataset, DataFactory);
      return [...container.contains].map((resource) => resource.id).sort();
    },
    async uploadPhotos(
      inputs: readonly UploadInput[],
      encoder: ImageEncoder,
      now: string,
      /** Resolves true only when a container is verifiably owner-only; false or a throw refuses. */
      verifyDestination: (container: string) => Promise<boolean>,
    ) {
      // Fail closed: a caller that omits the owner-only check must not write unchecked.
      if (typeof verifyDestination !== "function")
        throw new TypeError("An owner-only destination check is required");
      const uploaded = [];
      // Prepare before creating/writing resources, so invalid inputs do not publish metadata.
      for (const input of inputs) {
        const prepared = await preparePhoto(storage, input, encoder, now);
        await ensureContainers(["", "originals/", "thumbs/", "items/"]);
        // Containers exist now, so their effective policy can be read; nothing private is written
        // until every destination has been shown to be owner-only.
        for (const path of ["originals/", "thumbs/", "items/"]) {
          let verified = false;
          try {
            verified = await verifyDestination(new URL(path, root).href);
          } catch {
            /* An unreadable policy is a refusal. */
          }
          if (!verified) throw new PrivateDestinationError();
        }
        await put(prepared.photo.contentUrl, prepared.original, prepared.original.type, {
          create: true,
        });
        await put(prepared.photo.thumbnailUrl as string, prepared.thumbnail, "image/webp", {
          create: true,
        });
        const result = await write(prepared.itemUrl, buildPhoto(prepared.itemUrl, prepared.photo), {
          create: true,
        });
        uploaded.push({ ...prepared, ...result });
      }
      return uploaded;
    },
  };
}
export type PhotoStorage = ReturnType<typeof photoStorage>;
