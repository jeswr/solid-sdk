// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { parseContainerMembers } from "@jeswr/ldp-container";
import {
  checkAudienceWithin,
  checkOwnerOnlyAuto,
  createOwnerOnlyDestinationChecks,
  createOwnerOnlyDestinationVerifier,
} from "@jeswr/pod-access";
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
import { DEFAULT_NAME, isRecording } from "./recordings";

export type NoteDocsMode = "copy" | "move";
/** Raised before anything is written when the Docs destination could expose private text. */
export class CopyToDocsPrivacyError extends Error {
  /** `left`: a copy written before the check failed that could not be removed again. */
  constructor(readonly left?: string) {
    super(
      left
        ? "The copy in Docs couldn't be confirmed as private and couldn't be removed. Open it in Docs and check who can see it."
        : "Docs can't be confirmed as private, or as shared with nobody this note isn't shared with, so this note wasn't copied. Make your Docs folder private (only you) and try again.",
    );
    this.name = "CopyToDocsPrivacyError";
  }
}

/**
 * The privacy dependencies, built on the shared owner-only verifier and checker and the
 * audience comparison. Every check detects the access model and ACP dialect per document
 * (`acpDialect: "detect"`): anything undecided refuses. Before a missing document is written,
 * an access document already set up for it must be owner-only too (`checkPresetAccess`).
 */
export function createNoteDocsPrivacy(options: {
  podRoot: string;
  webId: string;
  openStorage: () => StorageClient | Promise<StorageClient>;
}): Pick<
  Dependencies,
  "destinationIsOwnerOnly" | "noteTreatedAsPrivate" | "confirmPrivateWrite" | "audienceWithin"
> {
  const { podRoot, webId, openStorage } = options;
  const destination = {
    podRoot,
    ownerWebId: webId,
    openStorage,
    acpDialect: "detect",
    checkPresetAccess: true,
  } as const;
  const checks = createOwnerOnlyDestinationChecks(destination);
  return {
    confirmPrivateWrite: (url, etag) =>
      checks.confirmPrivateWrite(url, etag === undefined ? {} : { etag }),
    destinationIsOwnerOnly: createOwnerOnlyDestinationVerifier(destination),
    // A note proven public-readable (every reason a non-owner grant, one a public read) may go
    // to any Docs destination that is not owner-only; one shared with specific people only to a
    // destination whose audience is within its own (`audienceWithin`).
    noteTreatedAsPrivate: async (url) => {
      const result = await checkOwnerOnlyAuto({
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
    audienceWithin: async (source, target) =>
      (
        await checkAudienceWithin({
          storage: await openStorage(),
          source,
          destination: target,
          ownerWebId: webId,
          acpDialect: "detect",
        })
      ).within,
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
   * After the write: true only when the stored version (this ETag, when given) and its folder are
   * still proven owner-only.
   */
  confirmPrivateWrite: (url: string, etag?: string) => Promise<boolean>;
  /**
   * False only when the shared verifier proves the note is public-readable; unverifiable, owner-only
   * and shared-with-specific-people all mean true.
   */
  noteTreatedAsPrivate: (url: string) => Promise<boolean>;
  /**
   * True only when everyone `destination`'s access lets in (other than the owner) is proven to
   * hold at least the same modes on `source` (pod-access `checkAudienceWithin`); unverifiable,
   * wider and undecided all mean false.
   */
  audienceWithin: (source: string, destination: string) => Promise<boolean>;
}
interface Upload {
  id: string;
  file?: Blob;
  src?: string;
  /** ETag of the file when this converter created it; unset for a file it only adopted. */
  created?: string | null;
}
interface Conversion {
  /** This copy's entry in the durable reservation record. */
  id: string;
  /** The account and pod the copy writes to, for its durable record. */
  owner: { webId: string; podRoot: string };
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
  /**
   * The complete reservation (its document URL) this copy last prepared images for. When the
   * Docs store gives it up after a 412 on the document and moves to another address, its
   * folders and images belong to nothing: `releaseReplaced` removes them.
   */
  reserved?: string | undefined;
  running?: boolean;
  abandoned?: boolean;
  /**
   * Remove what the unfinished copy left in Docs, with the last run's fetch. Resolves true when
   * the pod could not be reached or refused for now (401, 403, 5xx), so the durable record is
   * kept for a later session.
   */
  cleanup?: () => Promise<boolean>;
}

/** The status the server answered with, or undefined for a lost or offline request. */
const statusOf = (error: unknown) => {
  const status = (error as { status?: unknown })?.status;
  return typeof status === "number" ? status : undefined;
};
/**
 * True when a clean-up answer settles nothing and should be tried again later: no answer, or one
 * that says only that this session may not (401, 403) or that the server failed (5xx).
 */
const retryable = (status: number | undefined) =>
  status === undefined || status === 401 || status === 403 || status >= 500;

/**
 * Best-effort removal of the images this converter created at another document's address, each
 * only while unchanged (If-Match). An image that changed or went (412, 404) is skipped. Resolves
 * true when a delete could not reach the server, or it answered 401, 403 or 5xx.
 */
async function removeOwnImages(
  images: Iterable<readonly [string, string]>,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  let unsettled = false;
  for (const [src, etag] of images) {
    try {
      await deleteRdf(src, fetchImpl, etag);
    } catch (error) {
      if (retryable(statusOf(error))) unsettled = true;
    }
  }
  return unsettled;
}

/**
 * Best-effort removal of what an unfinished copy reserved in Docs (pr539 D2): the images this
 * converter created, each only while unchanged, then each reserved folder only while it is
 * empty and unchanged. Anything else stops the clean-up and is left in place. Resolves true
 * when the clean-up could not reach the server, or it answered 401, 403 or 5xx, so a later run
 * should try again. `replaced`: the Docs store gave the address up after a 412, so a document
 * there is another one (its own lost-acknowledgement publication would have been adopted): the
 * copy's images there are still removed, and that document's folders are left alone.
 */
async function removeLeftovers(
  reservation: string,
  images: Iterable<readonly [string, string]>,
  fetchImpl: typeof fetch,
  podRoot: string,
  replaced = false,
): Promise<boolean> {
  try {
    // A publication whose acknowledgement was lost is a real document: leave its folders alone.
    const published = await fetchImpl(reservation, { method: "HEAD" });
    // Published (2xx): nothing to remove, the record goes; for a replaced reservation only this
    // copy's images go. An expired session or a server error (401, 403, 5xx) proves nothing
    // either way, so the record is kept for a later run.
    if (published.ok) return replaced && (await removeOwnImages(images, fetchImpl));
    if (published.status !== 404 && published.status !== 410) return retryable(published.status);
    const layout = docContainerUrls(reservation);
    for (const [src, etag] of images) await deleteRdf(src, fetchImpl, etag);
    for (const container of [layout.comments, layout.updateLog, layout.assets, layout.container]) {
      const { dataset, etag } = await readRdf(container, fetchImpl);
      if (parseContainerMembers(dataset, container, { scope: podRoot }).length) return false;
      await deleteRdf(container, fetchImpl, etag);
    }
    return false;
  } catch (error) {
    // The leftovers are private and unlisted; a failed clean-up never fails the copy's error.
    // A refusal that may pass later (401, 403, 5xx) keeps the record, like an unreachable pod.
    return retryable(statusOf(error));
  }
}

/** The images this converter created for the copy's current reservation. */
const createdImages = (conversion: Conversion) =>
  [...conversion.uploads.values()].flatMap((upload) =>
    upload.src && upload.created ? [[upload.src, upload.created] as const] : [],
  );

/**
 * The fetch the Docs store creates with: it notes each folder a create-only PUT may make under
 * Docs, before the request, so a reservation that fails part-way (or loses the response, or
 * whose tab closes) can remove exactly the folders it made (pr539 D2). A folder the server
 * did not create is forgotten again.
 */
function notingFolders(
  fetchImpl: typeof fetch,
  docs: string,
  conversion: Conversion,
): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    if (
      init?.method !== "PUT" ||
      !url.startsWith(docs) ||
      url === docs ||
      !url.endsWith("/") ||
      new Headers(init.headers).get("if-none-match") !== "*"
    )
      return fetchImpl(input, init);
    conversion.partial.add(url);
    record(conversion);
    const response = await fetchImpl(input, init);
    if (!response.ok) {
      conversion.partial.delete(url);
      record(conversion);
    }
    return response;
  };
}

/**
 * Best-effort removal of the folders of a reservation that never completed, deepest first,
 * each only while no document owns its address and it is empty and unchanged. The address
 * stays free for the retry. Resolves the folders that could not be checked (the server was not
 * reached, or answered 401, 403 or 5xx), for a later run.
 */
async function removePartialFolders(
  folders: Iterable<string>,
  fetchImpl: typeof fetch,
  podRoot: string,
): Promise<string[]> {
  const docs = new URL(DOCS_SLUG, podRoot).href;
  const unsettled: string[] = [];
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
    try {
      // A folder noted from a lost response may be another document's: never touch that one.
      const name = folder.slice(docs.length).split("/")[0] as string;
      const owner = await fetchImpl(`${docs}${name}.ttl`, { method: "HEAD" });
      if (owner.status !== 404) {
        // Owned by a document: leave it. A refusal for now proves nothing: check it later.
        if (!owner.ok && retryable(owner.status)) unsettled.push(folder);
        continue;
      }
      const { dataset, etag } = await readRdf(folder, fetchImpl);
      if (parseContainerMembers(dataset, folder, { scope: podRoot }).length) continue;
      await deleteRdf(folder, fetchImpl, etag);
    } catch (error) {
      // Private, empty and unlisted: a folder that cannot be removed is left in place.
      if (retryable(statusOf(error))) unsettled.push(folder);
    }
  }
  return unsettled;
}

/**
 * The durable record of what unfinished copies reserved in Docs (pr539 D2), per account and pod
 * in this browser, so a reload, a closed tab or a crash cannot orphan it for good: a later
 * Notes session removes it with `sweepAbandonedCopies`. Nothing in it is note content.
 */
interface ReservationRecord {
  /** When the copy last ran. */
  at: number;
  reservation?: string;
  /** The Docs store gave `reservation` up after a 412: another document may hold it. */
  replaced?: true;
  images: [string, string][];
  folders: string[];
}
const LEDGER_PREFIX = "suite.notes.docs-reservations.";
/** A record this old belongs to no copy still in progress: a later session may clean it up. */
export const RESERVATION_GRACE_MS = 24 * 60 * 60 * 1000;
/** The copies of this tab that may still run or be retried: never swept. */
const live = new Set<string>();
const ledgerKey = (webId: string, podRoot: string) =>
  `${LEDGER_PREFIX}${JSON.stringify([webId, podRoot])}`;

/** Only well-formed records, every address canonical and inside this pod's Docs. */
function readLedger(webId: string, podRoot: string): Record<string, ReservationRecord> {
  const docs = new URL(DOCS_SLUG, podRoot).href;
  const inDocs = (url: unknown): url is string =>
    typeof url === "string" && url.startsWith(docs) && new URL(url).href === url;
  const valid = (value: unknown): value is ReservationRecord => {
    const entry = value as Partial<ReservationRecord> | null;
    if (
      typeof entry?.at !== "number" ||
      !Array.isArray(entry.folders) ||
      !entry.folders.every(inDocs) ||
      !Array.isArray(entry.images) ||
      !entry.images.every(
        (image) => Array.isArray(image) && inDocs(image[0]) && typeof image[1] === "string",
      ) ||
      (entry.replaced !== undefined && entry.replaced !== true)
    )
      return false;
    if (entry.reservation === undefined) return true;
    try {
      return inDocs(entry.reservation) && !!docContainerUrls(entry.reservation);
    } catch {
      return false;
    }
  };
  const ledger: Record<string, ReservationRecord> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(ledgerKey(webId, podRoot)) ?? "{}");
    for (const [id, entry] of Object.entries(parsed as object))
      if (valid(entry)) ledger[id] = entry;
  } catch {
    // No storage, or a record that is not ours: nothing to sweep.
  }
  return ledger;
}
function writeLedger(
  webId: string,
  podRoot: string,
  change: (ledger: Record<string, ReservationRecord>) => void,
) {
  const ledger = readLedger(webId, podRoot);
  change(ledger);
  try {
    const key = ledgerKey(webId, podRoot);
    if (Object.keys(ledger).length) localStorage.setItem(key, JSON.stringify(ledger));
    else localStorage.removeItem(key);
  } catch {
    // Storage is unavailable or full: the in-tab clean-up still runs.
  }
}

/**
 * Remove the folders and images of a complete reservation the Docs store gave up (a 412 on the
 * document made it move to another address), once the copy holds another reservation or none.
 * Its images are forgotten by the copy, and a separate durable record keeps the clean-up for a
 * later session while the pod cannot be reached. Another document at that address (a real 412)
 * keeps its folders, but the images this copy created there are still removed, and the record
 * is kept until they are (`removeLeftovers`).
 */
async function releaseReplaced(conversion: Conversion, fetchImpl: typeof fetch, podRoot: string) {
  const replaced = conversion.reserved;
  const current = conversion.document?.url ?? conversion.preparation?.reservation?.url;
  if (!replaced || replaced === current) return;
  delete conversion.reserved;
  const { assets } = docContainerUrls(replaced);
  const images = createdImages(conversion)
    .filter(([src]) => src.startsWith(assets))
    .map(([src, etag]): [string, string] => [src, etag]);
  for (const [key] of [...conversion.uploads].filter(([, upload]) =>
    String(upload.src).startsWith(assets),
  ))
    conversion.uploads.delete(key);
  const { webId } = conversion.owner;
  const id = crypto.randomUUID();
  writeLedger(webId, podRoot, (ledger) => {
    ledger[id] = { at: Date.now(), reservation: replaced, replaced: true, images, folders: [] };
  });
  record(conversion);
  if (!(await removeLeftovers(replaced, images, fetchImpl, podRoot, true)))
    writeLedger(webId, podRoot, (ledger) => {
      delete ledger[id];
    });
}

/** Write (or drop) this copy's durable record from what it currently holds in Docs. */
function record(conversion: Conversion) {
  const reservation = conversion.document ? undefined : conversion.preparation?.reservation?.url;
  const images = reservation ? createdImages(conversion).map(([src, etag]) => [src, etag]) : [];
  const folders = [...conversion.partial];
  writeLedger(conversion.owner.webId, conversion.owner.podRoot, (ledger) => {
    if (reservation || folders.length)
      ledger[conversion.id] = {
        at: Date.now(),
        ...(reservation && { reservation }),
        images: images as [string, string][],
        folders,
      };
    else delete ledger[conversion.id];
  });
}

/**
 * Remove what copies abandoned by an earlier session (a reload, a closed tab, a crash) left in
 * Docs, once their record is past the grace period and no copy of this tab owns it. Each step
 * is the same conditional, best-effort clean-up a failed copy runs; a record is kept only while
 * the pod could not be reached.
 */
export async function sweepAbandonedCopies(options: {
  fetchImpl: typeof fetch;
  podRoot: string;
  webId: string;
  now?: number;
}): Promise<void> {
  const { podRoot, webId, now = Date.now() } = options;
  const fetchImpl = refuseRedirects(options.fetchImpl);
  for (const [id, entry] of Object.entries(readLedger(webId, podRoot))) {
    if (live.has(id) || now - entry.at < RESERVATION_GRACE_MS) continue;
    const folders = await removePartialFolders(entry.folders, fetchImpl, podRoot);
    const unsettled =
      entry.reservation !== undefined &&
      (await removeLeftovers(
        entry.reservation,
        entry.images,
        fetchImpl,
        podRoot,
        entry.replaced === true,
      ));
    writeLedger(webId, podRoot, (ledger) => {
      if (folders.length || unsettled) ledger[id] = { ...entry, folders };
      else delete ledger[id];
    });
  }
}

/** The distinct images of this pod's Notes media that a note body embeds (the ones copied). */
export function noteMediaImages(body: string, podRoot: string): string[] {
  const parsed = new window.DOMParser().parseFromString(body, "text/html");
  const sources = new Set<string>();
  for (const image of parsed.querySelectorAll("img")) {
    const src = noteImageSource(image.getAttribute("src") ?? "", podRoot);
    if (src && !isRecording(src) && isDirectChild(src, notesMediaContainer(podRoot)))
      sources.add(src);
  }
  return [...sources];
}

/**
 * Inert HTML traversal preserves foreign images and all non-src image attributes. Docs can't play
 * a recording: its name and length take its place, and the file stays with the note.
 */
export async function copyNoteImages(
  body: string,
  podRoot: string,
  copy: (src: string) => Promise<string>,
): Promise<string> {
  const parsed = new window.DOMParser().parseFromString(body, "text/html");
  const replacements = new Map<string, string>();
  let recordings = false;
  for (const image of parsed.querySelectorAll("img")) {
    const src = noteImageSource(image.getAttribute("src") ?? "", podRoot);
    if (!src || !isDirectChild(src, notesMediaContainer(podRoot))) continue;
    if (isRecording(src)) {
      const words = parsed.createElement("p");
      words.textContent = `${image.getAttribute("alt") || DEFAULT_NAME}, a recording kept in Notes`;
      image.replaceWith(words);
      recordings = true;
      continue;
    }
    let target = replacements.get(src);
    if (!target) {
      target = await copy(src);
      replacements.set(src, target);
    }
    image.setAttribute("src", target);
  }
  return replacements.size || recordings ? parsed.body.innerHTML : body;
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
    const {
      podRoot,
      webId,
      trash,
      destinationIsOwnerOnly,
      noteTreatedAsPrivate,
      confirmPrivateWrite,
    } = dependencies;
    // A private note's text and images may only go to a verified owner-only destination. Never
    // loosen an ACL to pass this: refuse. An unverifiable note or destination counts as exposed;
    // only a note that is verifiably public-readable may go to a Docs that is not owner-only.
    // The note's own images travel with it, and each has its own policy: a public note may
    // still embed an owner-only image. All of them must be public before a copy may go to a
    // Docs destination that is not owner-only (E2).
    const sources = [note.url, ...noteMediaImages(note.body, podRoot)];
    const contentIsPublic = async () => {
      for (const url of sources)
        if (await noteTreatedAsPrivate(url).catch(() => true)) return false;
      return true;
    };
    let isPublic: boolean | undefined;
    /**
     * A note shared with specific people may go where nobody new can read it (sst-37f3): every
     * `targets` audience is proven within the note's and within each embedded image's. Anything
     * unverifiable is a refusal.
     */
    const withinAudience = async (targets: string[]) => {
      for (const target of targets)
        for (const source of sources)
          if (!(await dependencies.audienceWithin(source, target).catch(() => false))) return false;
      return true;
    };
    /**
     * `url`: the document to write. `targets`: what decides who could read it there (the
     * document itself once it exists, else its folder), for the audience comparison.
     */
    const requireOwnerOnly = async (url: string, targets: string[]) => {
      let destination = false;
      try {
        destination = await destinationIsOwnerOnly(url);
      } catch {
        // An unverifiable destination is a refusal.
      }
      if (destination) return;
      isPublic ??= await contentIsPublic();
      if (isPublic || (await withinAudience(targets))) return;
      throw new CopyToDocsPrivacyError();
    };
    const { uploads } = conversion;
    /**
     * Confirm after the write (N2): the document and each image it embeds from its own assets are
     * still owner-only at the version written. Otherwise remove the document and refuse; the
     * failed copy's clean-up then removes its images and folders. Public content needs no proof.
     */
    /**
     * Delete the unconfirmed document, only at the version this copy wrote: without the write's
     * own strong ETag the copy is reported `left`. A fresh HEAD's validator could name someone
     * else's later write, and the folder has just failed its owner-only confirmation.
     */
    const removeUnconfirmed = async (document: StoredDocument) => {
      const version = document.etag;
      if (typeof version !== "string" || !version.startsWith('"'))
        throw new Error("The copy's own version is unknown");
      await deleteRdf(document.url, fetchImpl, version);
    };
    const confirmWritten = async (document: StoredDocument) => {
      const { assets } = docContainerUrls(document.url);
      const written = [
        [document.url, document.etag ?? undefined] as const,
        ...[...uploads.values()]
          .filter((upload) => String(upload.src).startsWith(assets))
          .map((upload) => [upload.src as string, upload.created ?? undefined] as const),
      ];
      // Decided afresh after the write, not reused from the pre-write checks: a note made
      // private while the copy was in flight must not be confirmed as public (security L8).
      let publicNow: boolean | undefined;
      for (const [url, etag] of written)
        if (!(await confirmPrivateWrite(url, etag).catch(() => false))) {
          publicNow ??= await contentIsPublic();
          if (publicNow) return;
          // Not owner-only at this version: still fine when this file and its folder let in
          // nobody the note and its images do not (a read-time comparison, sst-yavk).
          if (await withinAudience([url, new URL(".", url).href])) continue;
          delete conversion.document;
          try {
            await removeUnconfirmed(document);
          } catch {
            throw new CopyToDocsPrivacyError(document.url);
          }
          throw new CopyToDocsPrivacyError();
        }
    };
    let preparedBody = note.body;
    const prepare = async (assets: string) => {
      // The store prepares only once all four folders exist: this reservation is complete, and
      // from here `removeLeftovers` owns its folders.
      const reserved = new URL("..", assets).href;
      for (const folder of conversion.partial)
        if (folder.startsWith(reserved)) conversion.partial.delete(folder);
      if (!conversion.document) {
        // A reservation given up after a 412 is released before this one fills.
        await releaseReplaced(conversion, fetchImpl, podRoot);
        conversion.reserved = conversion.preparation?.reservation?.url;
      }
      record(conversion);
      // The verifier takes a prospective document URL, not a container: probe a child.
      await requireOwnerOnly(`${assets}${crypto.randomUUID()}`, [assets]);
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
          record(conversion);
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
      await requireOwnerOnly(document.url, [document.url, new URL(".", document.url).href]);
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
        record(conversion);
      }
    }
    if (!conversion.document) {
      // Check the Docs folder itself before reserving anything under it.
      const docsFolder = new URL(DOCS_SLUG, podRoot).href;
      await requireOwnerOnly(`${docsFolder}${crypto.randomUUID()}.ttl`, [docsFolder]);
      const resumed = conversion.preparation?.reservation;
      // A reservation removed meanwhile (swept by another session) is not resumed: start afresh.
      if (
        resumed &&
        (await fetchImpl(docContainerUrls(resumed.url).container, { method: "HEAD" })).status ===
          404
      ) {
        delete conversion.preparation;
        delete conversion.reserved;
        uploads.clear();
        record(conversion);
      }
      if (!conversion.preparation) conversion.preparation = { prepare };
      conversion.preparation.prepare = prepare;
      const docs = new URL(DOCS_SLUG, podRoot).href;
      conversion.document = await createDocsStore({
        fetchImpl: notingFolders(fetchImpl, docs, conversion),
        podRoot,
        webId,
      }).create(input, undefined, conversion.preparation);
      // Published: its folders and images belong to the document now.
      delete conversion.reserved;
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
    await confirmWritten(conversion.document);
    conversion.title = note.title;
    conversion.body = note.body;
    if (mode === "move") await trash(note);
    const document = conversion.document;
    conversions.delete(key);
    live.delete(conversion.id);
    return document;
  }
  /** Forget an unpublished copy that will not be retried, and remove what it reserved. */
  const discard = async (key: string, conversion: Conversion) => {
    // A published document is kept for the retry that updates it.
    if (conversion.document) return;
    conversions.delete(key);
    live.delete(conversion.id);
    // Removed, or left deliberately (no longer ours): the record goes. Kept only if unreachable.
    if (!(await conversion.cleanup?.())) {
      delete conversion.preparation;
      delete conversion.reserved;
      conversion.uploads.clear();
    }
    record(conversion);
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
      conversion = {
        id: crypto.randomUUID(),
        owner: { webId, podRoot },
        uploads: new Map(),
        partial: new Set(),
      };
      conversions.set(key, conversion);
      live.add(conversion.id);
    }
    const current = conversion;
    current.cleanup = async () => {
      const reservation = current.preparation?.reservation;
      return (
        !!reservation &&
        removeLeftovers(reservation.url, createdImages(current), fetchImpl, podRoot)
      );
    };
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
      // A reservation given up after a 412, with no later one prepared (the next address
      // failed before its images), is released here.
      await releaseReplaced(current, fetchImpl, podRoot);
      const folders = [...current.partial];
      current.partial.clear();
      for (const folder of await removePartialFolders(folders, fetchImpl, podRoot))
        current.partial.add(folder);
      record(current);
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
