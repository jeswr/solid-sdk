// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { parseContainerMembers } from "@jeswr/ldp-container";
import { checkOwnerOnly, createOwnerOnlyDestinationVerifier } from "@jeswr/pod-access";
import type { StorageClient } from "@jeswr/storage-client";
import { uploadPodImage } from "../../docs/lib/editor/image-upload";
import { buildDocument, parseDocument } from "../../docs/lib/model/document";
import { ResourceWriteError } from "../../docs/lib/model/errors";
import { DOCS_SLUG, docContainerUrls, isDirectChild } from "../../docs/lib/model/layout";
import { deleteRdf, readRdf, writeRdf } from "../../docs/lib/model/rdf-io";
import {
  type CreatePreparation,
  createDocsStore,
  type StoredDocument,
} from "../../docs/lib/model/store";
import { PREFIXES } from "../../docs/lib/model/vocab";
import { ByteLimitError, noteImageSource, notesMediaContainer, readCappedBlob } from "./images";
import type { StoredNote } from "./model/store";

export type NoteDocsMode = "copy" | "move";
/** Raised before anything is written when the Docs destination could expose private text. */
export class CopyToDocsPrivacyError extends Error {
  constructor() {
    super(
      "Docs can't be confirmed as private, so this note wasn't copied. Make your Docs folder private (only you) and try again.",
    );
    this.name = "CopyToDocsPrivacyError";
  }
}

/** The two privacy dependencies, built on the shared owner-only verifier and checker. */
export function createNoteDocsPrivacy(options: {
  podRoot: string;
  webId: string;
  openStorage: () => StorageClient | Promise<StorageClient>;
}): Pick<Dependencies, "destinationIsOwnerOnly" | "noteTreatedAsPrivate"> {
  const { podRoot, webId, openStorage } = options;
  return {
    destinationIsOwnerOnly: createOwnerOnlyDestinationVerifier({
      podRoot,
      ownerWebId: webId,
      openStorage,
    }),
    // Only a note proven public-readable (every reason a non-owner grant, one a public read)
    // may go to a Docs destination that is not owner-only. pod-access cannot compare two
    // audiences, so a note shared with specific people still needs an owner-only destination.
    noteTreatedAsPrivate: async (url) => {
      const result = await checkOwnerOnly({
        storage: await openStorage(),
        url,
        ownerWebId: webId,
      });
      return (
        result.private ||
        result.reasons.some((reason) => reason.reason !== "non-owner") ||
        !result.reasons.some(
          (reason) => reason.subject === "public" && reason.modes.includes("read"),
        )
      );
    },
  };
}

/** Matches validateImage's limit; enforced while reading, before the bytes are buffered. */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Read an image body through the 20 MB byte cap. */
export async function readCappedImage(response: Response, max = MAX_IMAGE_BYTES): Promise<Blob> {
  try {
    return await readCappedBlob(response, max);
  } catch (error) {
    if (error instanceof ByteLimitError) throw new Error("Images must be under 20 MB");
    throw error;
  }
}

interface Dependencies {
  fetchImpl: typeof fetch;
  podRoot: string;
  webId: string;
  assertMovable: (note: StoredNote) => Promise<void>;
  trash: (note: StoredNote) => Promise<unknown>;
  /** True only when the shared owner-only verifier proves the destination owner-only. */
  destinationIsOwnerOnly: (url: string) => Promise<boolean>;
  /**
   * False only when the shared verifier proves the note is public-readable; unverifiable, owner-only
   * and shared-with-specific-people all mean true (audiences cannot be compared).
   */
  noteTreatedAsPrivate: (url: string) => Promise<boolean>;
}
interface Upload {
  id: string;
  file?: Blob;
  src?: string;
  /** ETag of the file when this converter created it; unset for a file it only adopted. */
  created?: string | null;
}
interface Conversion {
  document?: StoredDocument;
  title?: string;
  body?: string;
  preparation?: CreatePreparation;
  uploads: Map<string, Upload>;
  /**
   * Docs folders this converter created for a reservation that never completed (a create
   * failed part-way). They belong to no reservation, so each run removes them at its end.
   */
  partial: Set<string>;
  running?: boolean;
  abandoned?: boolean;
  /** Remove what the unfinished copy left in Docs, with the last run's fetch. */
  cleanup?: () => Promise<void>;
}

/**
 * Best-effort removal of what an unfinished copy reserved in Docs (pr539 D2): the images this
 * converter created, each only while unchanged, then each reserved folder only while it is
 * empty and unchanged. Anything else stops the clean-up and is left in place.
 */
async function removeLeftovers(conversion: Conversion, fetchImpl: typeof fetch, podRoot: string) {
  const reservation = conversion.preparation?.reservation;
  if (!reservation) return;
  try {
    // A publication whose acknowledgement was lost is a real document: leave its folders alone.
    const published = await fetchImpl(reservation.url, { method: "HEAD" });
    if (published.status !== 404) return;
    const layout = docContainerUrls(reservation.url);
    for (const upload of conversion.uploads.values())
      if (upload.src && upload.created) await deleteRdf(upload.src, fetchImpl, upload.created);
    for (const container of [layout.comments, layout.updateLog, layout.assets, layout.container]) {
      const { dataset, etag } = await readRdf(container, fetchImpl);
      if (parseContainerMembers(dataset, container, { scope: podRoot }).length) return;
      await deleteRdf(container, fetchImpl, etag);
    }
  } catch {
    // The leftovers are private and unlisted; a failed clean-up never fails the copy's error.
  }
}

/**
 * The fetch the Docs store creates with: it notes each folder a create-only PUT made under
 * Docs, so a reservation that fails part-way can remove exactly the folders it made (pr539 D2).
 */
function notingFolders(fetchImpl: typeof fetch, docs: string, made: Set<string>): typeof fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    const url = String(input);
    if (
      response.ok &&
      init?.method === "PUT" &&
      url.startsWith(docs) &&
      url.endsWith("/") &&
      new Headers(init.headers).get("if-none-match") === "*"
    )
      made.add(url);
    return response;
  };
}

/**
 * Best-effort removal of the folders of a reservation that never completed, deepest first,
 * each only while it is empty and unchanged. The address stays free for the retry.
 */
async function removePartialFolders(
  conversion: Conversion,
  fetchImpl: typeof fetch,
  podRoot: string,
) {
  const folders = [...conversion.partial].sort((a, b) => b.length - a.length);
  conversion.partial.clear();
  for (const folder of folders) {
    try {
      const { dataset, etag } = await readRdf(folder, fetchImpl);
      if (parseContainerMembers(dataset, folder, { scope: podRoot }).length) continue;
      await deleteRdf(folder, fetchImpl, etag);
    } catch {
      // Private, empty and unlisted: a folder that cannot be removed is left in place.
    }
  }
}

/** The distinct images of this pod's Notes media that a note body embeds (the ones copied). */
export function noteMediaImages(body: string, podRoot: string): string[] {
  const parsed = new window.DOMParser().parseFromString(body, "text/html");
  const sources = new Set<string>();
  for (const image of parsed.querySelectorAll("img")) {
    const src = noteImageSource(image.getAttribute("src") ?? "", podRoot);
    if (src && isDirectChild(src, notesMediaContainer(podRoot))) sources.add(src);
  }
  return [...sources];
}

/** Inert HTML traversal preserves foreign images and all non-src image attributes. */
export async function copyNoteImages(
  body: string,
  podRoot: string,
  copy: (src: string) => Promise<string>,
): Promise<string> {
  const parsed = new window.DOMParser().parseFromString(body, "text/html");
  const replacements = new Map<string, string>();
  for (const image of parsed.querySelectorAll("img")) {
    const src = noteImageSource(image.getAttribute("src") ?? "", podRoot);
    if (!src || !isDirectChild(src, notesMediaContainer(podRoot))) continue;
    let target = replacements.get(src);
    if (!target) {
      target = await copy(src);
      replacements.set(src, target);
    }
    image.setAttribute("src", target);
  }
  return replacements.size ? parsed.body.innerHTML : body;
}

/** One editor/card owns this retry cache. Successful actions start a fresh copy next time. */
export function createNoteDocsConverter() {
  const conversions = new Map<string, Conversion>();
  async function attempt(
    note: StoredNote,
    mode: NoteDocsMode,
    dependencies: Dependencies,
    key: string,
    conversion: Conversion,
    fetchImpl: typeof fetch,
  ): Promise<StoredDocument> {
    const { podRoot, webId, trash, destinationIsOwnerOnly, noteTreatedAsPrivate } = dependencies;
    // A private note's text and images may only go to a verified owner-only destination. Never
    // loosen an ACL to pass this: refuse. An unverifiable note or destination counts as exposed;
    // only a note that is verifiably public-readable may go to a Docs that is not owner-only.
    // The note's own images travel with it, and each has its own policy: a public note may
    // still embed an owner-only image. All of them must be public before a copy may go to a
    // Docs destination that is not owner-only (E2).
    const contentIsPublic = async () => {
      for (const url of [note.url, ...noteMediaImages(note.body, podRoot)])
        if (await noteTreatedAsPrivate(url).catch(() => true)) return false;
      return true;
    };
    let isPublic: boolean | undefined;
    const requireOwnerOnly = async (url: string) => {
      let destination = false;
      try {
        destination = await destinationIsOwnerOnly(url);
      } catch {
        // An unverifiable destination is a refusal.
      }
      if (destination) return;
      isPublic ??= await contentIsPublic();
      if (!isPublic) throw new CopyToDocsPrivacyError();
    };
    const { uploads } = conversion;
    let preparedBody = note.body;
    const prepare = async (assets: string) => {
      // The store prepares only once all four folders exist: this reservation is complete, and
      // from here `removeLeftovers` owns its folders.
      const reserved = new URL("..", assets).href;
      for (const folder of conversion.partial)
        if (folder.startsWith(reserved)) conversion.partial.delete(folder);
      // The verifier takes a prospective document URL, not a container: probe a child.
      await requireOwnerOnly(`${assets}${crypto.randomUUID()}`);
      const body = await copyNoteImages(note.body, podRoot, async (source) => {
        const uploadKey = JSON.stringify([assets, source]);
        let upload = uploads.get(uploadKey);
        if (!upload) {
          upload = { id: crypto.randomUUID() };
          uploads.set(uploadKey, upload);
        }
        if (!upload.src) {
          if (!upload.file) {
            const response = await fetchImpl(source);
            if (!response.ok) throw new Error("Image unavailable");
            upload.file = await readCappedImage(response);
          }
          const pending = upload;
          upload.src = await uploadPodImage(upload.file, assets, fetchImpl, upload.id, (etag) => {
            pending.created = etag;
          });
        }
        return upload.src;
      });
      preparedBody = body;
      return { body, format: "text/html" };
    };
    const input = {
      title: note.title || "Untitled document",
      body: note.body,
      format: "text/html",
    };
    if (conversion.document && (conversion.title !== note.title || conversion.body !== note.body)) {
      const document = conversion.document;
      // The stored document may have its own policy: verify it before any content write.
      await requireOwnerOnly(document.url);
      const dataset = buildDocument(document.url, {
        ...document.data,
        ...input,
        ...(await prepare(docContainerUrls(document.url).assets)),
        priorRevisions: document.data.revisions,
        editor: webId,
      });
      try {
        const { etag } = await writeRdf(document.url, dataset, {
          etag: document.etag,
          fetchImpl,
          prefixes: PREFIXES,
        });
        conversion.document = {
          url: document.url,
          etag,
          data: parseDocument(document.url, dataset) as StoredDocument["data"],
        };
      } catch (error) {
        if (!(error instanceof ResourceWriteError && error.status === 412)) throw error;
        // Preserve someone else's edit and give the current note a fresh destination. The
        // images already copied stay with that document: forget them, so a later clean-up of
        // the fresh destination can never remove a file the stored document may reference.
        delete conversion.document;
        delete conversion.preparation;
        uploads.clear();
      }
    }
    if (!conversion.document) {
      // Check the Docs folder itself before reserving anything under it.
      await requireOwnerOnly(`${new URL(DOCS_SLUG, podRoot).href}${crypto.randomUUID()}.ttl`);
      if (!conversion.preparation) conversion.preparation = { prepare };
      conversion.preparation.prepare = prepare;
      const docs = new URL(DOCS_SLUG, podRoot).href;
      conversion.document = await createDocsStore({
        fetchImpl: notingFolders(fetchImpl, docs, conversion.partial),
        podRoot,
        webId,
      }).create(input, undefined, conversion.preparation);
      // A lost publication response may recover an older snapshot after the note was edited.
      if (
        conversion.document.data.body !== preparedBody ||
        conversion.document.data.title !== input.title
      ) {
        conversion.title = conversion.document.data.title;
        conversion.body = conversion.document.data.body;
        return attempt(note, mode, dependencies, key, conversion, fetchImpl);
      }
    }
    conversion.title = note.title;
    conversion.body = note.body;
    if (mode === "move") await trash(note);
    const document = conversion.document;
    conversions.delete(key);
    return document;
  }
  /** Forget an unpublished copy that will not be retried, and remove what it reserved. */
  const discard = async (key: string, conversion: Conversion) => {
    // A published document is kept for the retry that updates it.
    if (conversion.document) return;
    conversions.delete(key);
    await conversion.cleanup?.();
  };
  async function convert(
    note: StoredNote,
    mode: NoteDocsMode,
    dependencies: Dependencies,
  ): Promise<StoredDocument> {
    const { podRoot, webId } = dependencies;
    const fetchImpl = refuseRedirects(dependencies.fetchImpl);
    if (mode === "move") await dependencies.assertMovable(note);
    const key = JSON.stringify([webId, podRoot, note.url]);
    let conversion = conversions.get(key);
    if (!conversion) {
      conversion = { uploads: new Map(), partial: new Set() };
      conversions.set(key, conversion);
    }
    const current = conversion;
    current.cleanup = () => removeLeftovers(current, fetchImpl, podRoot);
    current.running = true;
    try {
      return await attempt(note, mode, dependencies, key, current, fetchImpl);
    } catch (error) {
      // A privacy refusal cannot succeed on retry as things stand, and an abandoned copy has no
      // one left to retry it: neither may leave its reserved folders and images behind.
      if (error instanceof CopyToDocsPrivacyError || current.abandoned) await discard(key, current);
      throw error;
    } finally {
      current.running = false;
      await removePartialFolders(current, fetchImpl, podRoot);
    }
  }
  /**
   * The owner is going away (its card or dialog closed): clean up every copy that failed and was
   * never finished. A copy still running is cleaned up only if it then fails.
   */
  convert.abandon = async () => {
    for (const [key, conversion] of [...conversions]) {
      if (conversion.running) conversion.abandoned = true;
      else await discard(key, conversion);
    }
  };
  return convert;
}
