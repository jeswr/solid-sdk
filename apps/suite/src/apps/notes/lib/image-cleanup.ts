// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { normalizePodBase, refuseRedirects } from "@jeswr/guarded-fetch";
import { parseContainerMembers } from "@jeswr/ldp-container";
import { Container, ContainerDataset, Resource } from "@solid/object";
import { DataFactory } from "n3";
import { isStrongEtag } from "../../../lib/strong-etag";
import { parseDocument } from "../../docs/lib/model/document";
import { ResourceDeleteError } from "../../docs/lib/model/errors";
import { DOCS_SLUG, isDirectChild, LEGACY_DOCS_SLUG } from "../../docs/lib/model/layout";
import { deleteRdf, readRdf } from "../../docs/lib/model/rdf-io";
import { NS } from "../../docs/lib/model/vocab";
import { ByteLimitError, noteImageSource, notesMediaContainer, readCappedBlob } from "./images";
import { accessDenied } from "./model/errors";
import type { Note } from "./model/note";
import { CAPTURE_QUEUE_PREFIX } from "./offline/capture-queue";
import { originalUploadVersion, type unfinishedUploads, uploadId } from "./offline/uploads";
import { isRecording } from "./recordings";

export interface UnusedNoteImage {
  readonly url: string;
  readonly bytes: number;
  readonly etag: string | null;
}
export interface NoteImageCleanupPlan {
  readonly images: readonly UnusedNoteImage[];
  readonly totalBytes: number;
  /** Some files kept out of the deletion list may be recordings. */
  readonly hasRecordings?: true;
  /** Unreferenced images kept only because they are too new (or their age is unknown). */
  readonly recent?: number;
  /** Unreferenced images kept because the storage gives them no strong ETag to delete against. */
  readonly unversioned?: number;
}

/**
 * Images changed within this window are never candidates. An image is stored when it is added, and
 * the note it was added to may still be unsaved on another device, whose drafts can't be read from
 * here: a month is what Trash allows too.
 */
export const IMAGE_GRACE_DAYS = 30;
const IMAGE_GRACE_MS = IMAGE_GRACE_DAYS * 24 * 60 * 60 * 1000;
const FILE_BYTES = 8 * 1024 * 1024;
const TOTAL_BYTES = 256 * 1024 * 1024;
const MAX_FILES = 20_000;
/** Files that can't name an image are skipped without counting toward the caps above. */
const MAX_SKIPPED = 100_000;
/** Requests at a time while the pod is read. */
const READS = 6;
/** Neither a note nor a document: pictures (an SVG can name another), media, PDFs, archives. */
const MEDIA_TYPE =
  /^(?:image\/(?!svg\+xml)|video\/|audio\/|font\/|application\/(?:pdf|zip|gzip|vnd\.(?:openxmlformats|ms-)))/i;
/** How a listing gives a file's media type, as Community Solid Server does. */
const LISTED_TYPE = /^http:\/\/www\.w3\.org\/ns\/iana\/media-types\/([^#]+)#Resource$/;

/** A safe stop with a cause the user can act on. Messages never carry content or credentials. */
export class ImageCleanupBlockedError extends Error {
  constructor(message: string, cause?: unknown) {
    super(
      (cause as { status?: number } | undefined)?.status === 403
        ? `You don't have access. ${message}`
        : message,
    );
    this.name = "ImageCleanupBlockedError";
  }
}

/** Raw text of every durable unsaved draft (all tabs) and capture draft; fails closed. */
export function storedDraftTexts(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const texts: string[] = [];
    for (const key of Object.keys(localStorage)) {
      if (
        !key.startsWith("suite.notes.pending-drafts.") &&
        !key.startsWith("notes-capture-draft") &&
        // Notes kept on this device until the pod can be reached (a queued copy may hold images).
        !key.startsWith(CAPTURE_QUEUE_PREFIX)
      )
        continue;
      const value = localStorage.getItem(key);
      if (value === null) continue;
      texts.push(value);
    }
    return texts;
  } catch {
    throw new ImageCleanupBlockedError(
      "Unsaved drafts couldn't be checked, so no images were offered for deletion.",
    );
  }
}

/** The image's file name, in raw and decoded spelling, for conservative text matching. */
function imageNames(url: string): string[] {
  const raw = new URL(url).pathname.split("/").pop() as string;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Keep the raw spelling only.
  }
  return [...new Set([raw, decoded, uploadId(decoded) ?? ""])].filter(Boolean);
}
const mentioned = (texts: readonly string[], url: string) => {
  const names = imageNames(url);
  return texts.some((text) => names.some((name) => text.includes(name)));
};
export interface NoteImageCleanupResult {
  /** Counts cover processed images; a stopped batch leaves the rest untouched. */
  readonly deleted: number;
  readonly kept: number;
  readonly failed: number;
  readonly stopped?: "offline" | "failed";
  /** Checking or removing at least one of the files was refused. */
  readonly denied?: true;
}

// Only formats the Notes uploaders write. A media folder can also contain unrelated
// files, and a server may describe a WebM video with the same ending as a voice note.
const UPLOAD_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["svg", "image/svg+xml"],
  ["webm", "audio/webm"],
  ["m4a", "audio/mp4"],
  ["ogg", "audio/ogg"],
]);
const uploadType = (url: string) =>
  UPLOAD_TYPES.get(url.slice(url.lastIndexOf(".") + 1).toLowerCase());
const matchesUpload = (url: string, head: Response) =>
  head.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === uploadType(url);

function mediaFile(url: string, podRoot: string): boolean {
  return (
    noteImageSource(url, podRoot) === url &&
    isDirectChild(url, notesMediaContainer(podRoot)) &&
    uploadType(url) !== undefined
  );
}

/** Any document whose current or restorable HTML may reference Notes media. */
export interface ImageReferencingDocument {
  readonly url: string;
  readonly title?: string | undefined;
  readonly body: string;
  readonly revisions: readonly { readonly title?: string | undefined; readonly body: string }[];
}

/**
 * Deterministic planning over complete Notes and Docs documents, including restorable
 * revisions. Docs are scanned because older conversions may still reference notes/media.
 * `texts` is raw text (unsaved drafts, Docs history, trash) that protects any image whose
 * file name it mentions, and an unparseable img src protects by name rather than blocking.
 */
export function planUnusedNoteImages(
  podRoot: string,
  files: readonly string[],
  notes: readonly (ImageReferencingDocument | undefined)[],
  texts: readonly string[] = [],
): string[] {
  // noteImages() returns [] without a DOM. That fallback is unsafe for deletion.
  if (typeof window === "undefined") throw new Error("Image cleanup needs a browser");
  const referenced = new Set<string>();
  const loose: string[] = [...texts];
  for (const note of notes) {
    if (!note) throw new Error("A note could not be read. Image cleanup stopped.");
    for (const { title, body } of [note, ...note.revisions]) {
      const html = new window.DOMParser().parseFromString(body, "text/html");
      // Plain text, pasted links and smart chips can all be the last reference.
      loose.push(body, html.body.textContent, title ?? "");
      for (const attr of ["src", "href"]) {
        for (const element of html.querySelectorAll(`[${attr}]`)) {
          const src = element.getAttribute(attr) as string;
          try {
            // Protect relative, entity-escaped and percent-encoded references too,
            // even when the current editor would refuse to render that spelling.
            const url = new URL(src, note.url);
            url.search = "";
            url.hash = "";
            referenced.add(decodeURIComponent(url.href));
          } catch {
            // A malformed src cannot name a resource, but it may still spell a file name.
            loose.push(src);
          }
        }
      }
    }
  }
  return [...new Set(files)].filter(
    (url) =>
      mediaFile(url, podRoot) && !referenced.has(decodeURIComponent(url)) && !mentioned(loose, url),
  );
}

/** A change the shell outbox keeps on this device until the pod can be reached. */
export interface WaitingWrite {
  readonly op: string;
  readonly url: string;
  readonly contentType?: string | undefined;
}
/** Waiting changes are never readable here, so any that may hold text blocks clean-up. */
const OUTBOX_WAITING =
  "Changes made offline are still waiting to be sent, so no images were offered for deletion. Try again once they are sent.";
/** The list of waiting changes could not be read, so it cannot be shown to be empty. */
export const OUTBOX_UNKNOWN =
  "Changes saved on this device couldn't be checked, so no images were offered for deletion. Try again in a moment.";

/** The waiting changes, as returned synchronously or once the outbox has loaded. */
export type WaitingWrites = () => readonly WaitingWrite[] | Promise<readonly WaitingWrite[]>;

/**
 * The shell outbox's waiting changes, read only after the outbox has loaded them from device
 * storage (`pending()` is empty until then). Fails closed: a load that failed, or a signed-in
 * account with no outbox session yet, throws {@link ImageCleanupBlockedError}. Only the demo
 * account, which never queues changes, has nothing waiting without an outbox.
 */
export function outboxWaiting(
  source: () =>
    | { outbox: { ready: Promise<unknown>; pending(): readonly WaitingWrite[] } }
    | null
    | undefined,
  demo: boolean,
): () => Promise<readonly WaitingWrite[]> {
  return async () => {
    const current = source();
    if (!current) {
      if (demo) return [];
      throw new ImageCleanupBlockedError(OUTBOX_UNKNOWN);
    }
    try {
      await current.outbox.ready;
    } catch {
      throw new ImageCleanupBlockedError(OUTBOX_UNKNOWN);
    }
    return current.outbox.pending();
  };
}

// Listings are scoped to the normalized pod root, as are the history folders derived from them.
const relative = (url: string, podRoot: string) => url.slice(podRoot.length);

/** Notes-specific collection policy; transport and listing safety stay in the SDK. */
export class NoteImageCleanup {
  private readonly podRoot: string;
  private readonly http: typeof fetch;
  private readonly draftTexts: () => readonly string[];
  private readonly now: () => number;

  constructor(
    private readonly options: {
      podRoot: string;
      fetch: typeof fetch;
      readNote: (url: string) => Promise<Note | undefined>;
      /** Raw text of durable unsaved drafts. Defaults to every tab's localStorage drafts. */
      draftTexts?: () => readonly string[];
      now?: () => number;
    },
  ) {
    this.podRoot = normalizePodBase(options.podRoot);
    const fetchImpl = refuseRedirects(options.fetch);
    this.http = (input, init) => fetchImpl(input, { ...init, cache: "no-store" });
    this.draftTexts = options.draftTexts ?? storedDraftTexts;
    this.now = options.now ?? (() => Date.now());
  }

  private async list(container: string, missing?: string) {
    try {
      const { dataset } = await readRdf(container, this.http);
      // An invalid or different container is not evidence that no notes exist.
      const listing = new ContainerDataset(dataset, DataFactory).container;
      if (listing && listing.id !== container)
        throw new Error("The Notes folder could not be checked");
      // ContainerDataset selects ldp:contains subjects, so empty containers need
      // their explicit type checked through the same typed accessor package.
      const types = new Container(container, dataset, DataFactory).type;
      if (!listing && !types.has(`${NS.LDP}Container`) && !types.has(`${NS.LDP}BasicContainer`))
        throw new Error("The Notes folder could not be checked");
      return parseContainerMembers(dataset, container, { scope: this.podRoot })
        .filter((member) =>
          isDirectChild(member.container ? member.url.replace(/\/$/, "") : member.url, container),
        )
        .filter((member) => !/\.(acl|acr)$/i.test(decodeURIComponent(member.url)))
        .map((member) => ({
          ...member,
          media:
            !member.container &&
            [...new Resource(member.url, dataset, DataFactory).type].some((type) =>
              MEDIA_TYPE.test(LISTED_TYPE.exec(type)?.[1] ?? ""),
            ),
        }));
    } catch (error) {
      if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410)) {
        if (missing) throw new ImageCleanupBlockedError(missing);
        return [];
      }
      throw error;
    }
  }

  private async files(container: string, missing?: string): Promise<string[]> {
    return (await this.list(container, missing)).filter((m) => !m.container).map((m) => m.url);
  }

  private async notes(
    mediaCount: number,
    isOnline: () => boolean = () => true,
  ): Promise<{ docs: ImageReferencingDocument[]; read: Set<string> }> {
    const notes: ImageReferencingDocument[] = [];
    const read = new Set<string>();
    // Older Docs converted from notes may still point at notes/media, so they are read too.
    const folders = [
      ...["notes/", "notes/archive/", "notes/.trash/"].map((path) => ({ path, doc: false })),
      ...[DOCS_SLUG, LEGACY_DOCS_SLUG].map((path) => ({ path, doc: true })),
    ];
    for (const { path, doc } of folders) {
      if (!isOnline()) throw new Error("You're offline. Image cleanup stopped.");
      const container = new URL(path, this.podRoot).href;
      // A missing notes/ folder next to existing media is a fault, not "no notes".
      const missing =
        path === "notes/" && mediaCount > 0
          ? "The Notes folder couldn't be found even though images exist, so nothing was checked."
          : undefined;
      for (const url of await this.files(container, missing)) {
        if (!isOnline()) throw new Error("You're offline. Image cleanup stopped.");
        // Unlike the normal UI lists, never swallow a failed/malformed read.
        if (doc) {
          const document = parseDocument(url, (await readRdf(url, this.http)).dataset);
          // RDF that is not a document has no HTML body to reference an image from.
          if (document) {
            notes.push({
              url,
              title: document.title,
              body: document.body,
              revisions: document.revisions,
            });
            read.add(url);
          }
          continue;
        }
        const note = await this.options.readNote(url);
        // Something else kept in a notes folder is searched like any other file.
        if (!note) continue;
        notes.push(note);
        read.add(url);
      }
    }
    return { docs: notes, read };
  }

  /**
   * The images of `candidates` that nothing else in the pod names. Drive can move a note or a
   * document to any folder, so every folder is walked and every file that could be one is
   * searched for the images' names: moved notes, Docs version snapshots and update logs, and
   * Drive's trash alike. Anything unlisted, unreadable or too large stops the scan, since it could
   * be the one that shows an image.
   */
  private async unnamed(
    candidates: readonly string[],
    read: ReadonlySet<string>,
    isOnline: () => boolean,
    onProgress: (files: number) => void = () => {},
  ): Promise<string[]> {
    if (!candidates.length) return [];
    const own = new Set(candidates);
    const left = new Set(candidates);
    const media = notesMediaContainer(this.podRoot);
    let total = 0;
    let count = 0;
    let skipped = 0;
    const tooMuch = () =>
      new ImageCleanupBlockedError(
        "There is too much in your pod to check safely, so no images were offered for deletion.",
      );
    const skip = () => {
      if (++skipped > MAX_SKIPPED) throw tooMuch();
    };
    const search = async (url: string) => {
      try {
        const response = await this.http(url);
        // Deleted since its folder was listed: it shows nothing any more.
        if (response.status === 404 || response.status === 410) return;
        if (!response.ok) throw Object.assign(new Error("unreadable"), { status: response.status });
        const type = (response.headers.get("content-type") ?? "").trim();
        if (MEDIA_TYPE.test(type)) {
          void response.body?.cancel().catch(() => {});
          return skip();
        }
        if (++count > MAX_FILES) throw tooMuch();
        const blob = await readCappedBlob(response, FILE_BYTES);
        // Where a note should be, an empty file may be one that was cut short.
        if (!blob.size && url.startsWith(`${this.podRoot}notes/`))
          throw new ImageCleanupBlockedError(
            `A note could not be read. Image cleanup stopped. Check or remove ${relative(url, this.podRoot)}, then scan again.`,
          );
        total += blob.size;
        if (total > TOTAL_BYTES) throw tooMuch();
        const text = [await blob.text()];
        for (const image of left) if (mentioned(text, image)) left.delete(image);
        onProgress(count);
      } catch (error) {
        if (error instanceof ImageCleanupBlockedError) throw error;
        throw new ImageCleanupBlockedError(
          error instanceof ByteLimitError
            ? `${relative(url, this.podRoot)} is too large to check for images, so no images were offered for deletion.`
            : `${relative(url, this.podRoot)} couldn't be read, so no images were offered for deletion.`,
          error,
        );
      }
    };
    const files: string[] = [];
    // Drive's trash is named outright, as a server may leave a hidden folder out of its listings.
    const folders = [`${this.podRoot}.trash/`, this.podRoot];
    const known = new Set(folders);
    const walk = async (container: string) => {
      let members: Awaited<ReturnType<NoteImageCleanup["list"]>>;
      try {
        members = await this.list(
          container,
          container === this.podRoot
            ? "Your pod's folders couldn't be listed, so no images were offered for deletion."
            : undefined,
        );
      } catch (error) {
        if (error instanceof ImageCleanupBlockedError) throw error;
        throw new ImageCleanupBlockedError(
          `${relative(container, this.podRoot) || "Your pod"} couldn't be checked for images, so no images were offered for deletion.`,
          error,
        );
      }
      for (const member of members) {
        if (member.container) {
          if (!known.has(member.url)) folders.push(member.url);
          known.add(member.url);
        } else if (member.media) skip();
        // The images themselves, which Notes put here.
        else if (!read.has(member.url) && !own.has(member.url)) files.push(member.url);
      }
    };
    // What is known to hold images is looked at last, as nothing else there is likely to name one.
    const next = () => {
      const file = files.pop();
      if (file) return search(file);
      const at = folders.findIndex((url) => url !== media);
      const [folder] = folders.splice(Math.max(0, at), 1);
      return folder && walk(folder);
    };
    let failed = false;
    let running = 0;
    await new Promise<void>((resolve, reject) => {
      const fail = (error: unknown) => {
        failed = true;
        reject(error);
      };
      const more = () => {
        // Nothing is left to offer once every image was found somewhere.
        while (!failed && left.size && running < READS) {
          if (!isOnline()) return fail(new Error("You're offline. Image cleanup stopped."));
          const work = next();
          if (!work) break;
          running++;
          work.then(() => {
            running--;
            more();
          }, fail);
        }
        if (!running) resolve();
      };
      more();
    });
    return candidates.filter((url) => left.has(url));
  }

  /** The images no note, document or draft shows, and the files read to learn that. */
  private async candidates(
    files: readonly string[],
    inUse: () => readonly string[],
    isOnline?: () => boolean,
  ): Promise<{ unused: string[]; read: Set<string> }> {
    const { docs, read } = await this.notes(files.length, isOnline);
    const drafts = [...this.draftTexts(), ...inUse()];
    return { unused: planUnusedNoteImages(this.podRoot, files, docs, drafts), read };
  }

  /**
   * True when the shell outbox holds a write or create in this pod whose body may name an image
   * (sst-3nlb): its bytes cannot be read from here, so it protects every image. A waiting
   * delete, and a picture, video or sound file, names none.
   */
  private async waiting(writes: WaitingWrites): Promise<boolean> {
    return (await writes()).some(
      (item) =>
        item.op !== "delete" &&
        item.url.startsWith(this.podRoot) &&
        !MEDIA_TYPE.test((item.contentType ?? "").trim()),
    );
  }

  /** Age in ms from Last-Modified; undefined when absent or unusable (treated as too young). */
  private age(head: Response): number | undefined {
    const modified = Date.parse(head.headers.get("last-modified") ?? "");
    return Number.isFinite(modified) ? this.now() - modified : undefined;
  }

  async scan(
    inUse: () => readonly string[] = () => [],
    waiting: WaitingWrites = () => [],
    /** How many files elsewhere in the pod have been searched so far. */
    onProgress: (files: number) => void = () => {},
  ): Promise<NoteImageCleanupPlan> {
    if (await this.waiting(waiting)) throw new ImageCleanupBlockedError(OUTBOX_WAITING);
    const files = await this.files(notesMediaContainer(this.podRoot));
    const { unused, read } = await this.candidates(files, inUse);
    const old: UnusedNoteImage[] = [];
    let recent = 0;
    for (const url of unused) {
      const head = await this.http(url, { method: "HEAD" });
      if (!head.ok)
        throw new ImageCleanupBlockedError(
          isRecording(url)
            ? "A recording could not be checked. Try scanning again."
            : "An image could not be checked. Try scanning again.",
          head,
        );
      const etag = head.headers.get("etag");
      // Ignore unrelated files before checking their size. A file lacking
      // both a type and a strong version is counted but never offered.
      if ((head.headers.has("content-type") || isStrongEtag(etag)) && !matchesUpload(url, head))
        continue;
      const age = this.age(head);
      // Fail closed: just-uploaded images may belong to a note that is not saved yet.
      if (age === undefined || age < IMAGE_GRACE_MS) {
        recent++;
        continue;
      }
      const length = head.headers.get("content-length");
      const bytes = Number(length);
      if (length === null || !/^\d+$/.test(length) || !Number.isSafeInteger(bytes))
        throw new Error("An image's size could not be checked");
      old.push({ url, bytes, etag });
    }
    // Reading the whole pod takes a while, so only for images that could be offered.
    const free = new Set(
      await this.unnamed(
        old.map(({ url }) => url),
        read,
        () => true,
        onProgress,
      ),
    );
    const found = old.filter(({ url }) => free.has(url));
    // Delete is conditional on a strong validator. Without one that image's delete would
    // fail after the user confirmed, so it is kept and reported; the others are still offered.
    const images = found.filter(({ etag }) => isStrongEtag(etag));
    const unversioned = found.length - images.length;
    return {
      images,
      totalBytes: images.reduce((total, image) => total + image.bytes, 0),
      ...(files.some(isRecording) && { hasRecordings: true }),
      recent,
      ...(unversioned && { unversioned }),
    };
  }

  /**
   * A discarded upload has no note to remove it with. Only revisit this device's
   * unclaimed creates, after the same grace period as a manual scan. A draft may
   * still be waiting to send, so leave its receipt for a later visit.
   */
  async tidyUploads(
    uploads: ReturnType<typeof unfinishedUploads>,
    isOnline: () => boolean,
    inUse: () => readonly string[],
    waiting: WaitingWrites,
  ) {
    const due = uploads.due(this.now() - IMAGE_GRACE_MS);
    if (!due.length || !isOnline()) return;
    const drafts = [...this.draftTexts(), ...inUse()];
    const images = due.filter(({ url }) => mediaFile(url, this.podRoot) && !mentioned(drafts, url));
    const result = await this.remove(images, isOnline, inUse, waiting, {
      version: (image, head) => originalUploadVersion(image, head, this.http),
      current: (image) => image.current(),
    });
    // An upload found in use, changed or no longer verifiable stays for manual review.
    if (!result.stopped && !result.denied)
      for (const image of images) if (image.current()) image.forget();
    return result;
  }

  async delete(
    plan: NoteImageCleanupPlan,
    isOnline: () => boolean = () => navigator.onLine,
    inUse: () => readonly string[] = () => [],
    waiting: WaitingWrites = () => [],
  ): Promise<NoteImageCleanupResult> {
    return this.remove(plan.images, isOnline, inUse, waiting);
  }

  private async remove<T extends UnusedNoteImage>(
    images: readonly T[],
    isOnline: () => boolean,
    inUse: () => readonly string[],
    waiting: WaitingWrites,
    original?: {
      version: (image: T, head: Response) => Promise<string | undefined>;
      current: (image: T) => boolean;
    },
  ): Promise<NoteImageCleanupResult> {
    // Check the whole supplied plan before any I/O, including forged/stale UI state.
    if (images.some((image) => !mediaFile(image.url, this.podRoot)))
      throw new Error("Image cleanup can only delete files inside Notes media");
    const result: { deleted: number; kept: number; failed: number; denied?: true } = {
      deleted: 0,
      kept: 0,
      failed: 0,
    };
    if (!images.length) return result;
    if (!isOnline()) return { ...result, stopped: "offline" };
    if (await this.waiting(waiting)) throw new ImageCleanupBlockedError(OUTBOX_WAITING);
    let unused: Set<string>;
    try {
      // One complete, fail-closed rescan immediately before the deletion batch.
      const again = await this.candidates(
        images.map((image) => image.url),
        inUse,
        isOnline,
      );
      unused = new Set(await this.unnamed(again.unused, again.read, isOnline));
    } catch (error) {
      if (!isOnline()) return { ...result, stopped: "offline" };
      throw error; // No delete has started, so a failed rescan cannot lose partial counts.
    }
    for (const image of images) {
      if (!isOnline()) return { ...result, stopped: "offline" };
      if (!unused.has(image.url)) {
        result.kept++;
        continue;
      }
      try {
        const head = await this.http(image.url, { method: "HEAD" });
        if (head.status === 403) result.denied = true;
        // A temporary refusal is not a verdict on the file. Keep the receipt
        // so a later visit can retry the whole check when the pod answers.
        if (original && !head.ok && head.status !== 404 && head.status !== 410) {
          result.failed++;
          return { ...result, stopped: "failed" };
        }
        const age = head.ok ? this.age(head) : undefined;
        if (age === undefined || age < IMAGE_GRACE_MS || !matchesUpload(image.url, head)) {
          result.kept++;
          continue;
        }
        if (!isOnline()) return { ...result, stopped: "offline" };
        const etag = original ? await original.version(image, head) : (image.etag ?? null);
        if (etag === undefined) {
          result.kept++;
          continue;
        }
        // The walk through the pod, or a previous deletion, may have taken long
        // enough for another device to create a note or edit an existing one.
        // Re-list as well as re-read so that new notes and moves are covered.
        const { docs } = await this.notes(1, isOnline);
        const queued = await this.waiting(waiting);
        if (!isOnline()) return { ...result, stopped: "offline" };
        const drafts = [...this.draftTexts(), ...inUse()];
        if (
          queued ||
          !planUnusedNoteImages(this.podRoot, [image.url], docs, drafts).length ||
          (original && !original.current(image))
        ) {
          result.kept++;
          continue;
        }
        // If-Match protects the file itself. A link written between the last
        // read of its note and this DELETE cannot be tested atomically by Solid.
        await deleteRdf(image.url, this.http, etag);
        result.deleted++;
      } catch (error) {
        if (error instanceof ResourceDeleteError && error.status === 412) {
          result.kept++;
          continue;
        }
        if (accessDenied(error)) result.denied = true;
        result.failed++;
        return { ...result, stopped: isOnline() ? "failed" : "offline" };
      }
    }
    return result;
  }
}
