// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { extractMediaType, fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
import { containedResources } from "@jeswr/ldp-container";
import { currentFolderIri, currentFolderNames } from "@jeswr/pod-connectors/mail";
import { parseMailbox } from "@jeswr/solid-mail";
import type { DatasetCore, Quad } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { listedSize } from "@/lib/listed-size";
import { mapConcurrent } from "@/lib/parallel";
import { type KeptDocument, KeptDocuments, type Listed } from "./kept.js";
import { MailboxDataset } from "./mailbox.js";
import { serialiseToTurtle } from "./serialise.js";
import { TypeIndexDataset } from "./typeIndex.js";

export { failure as mailHttpError, parseMailbox };

/**
 * Message documents carry whole decoded bodies as literals, which can exceed fetch-rdf's default
 * 1 MiB term budget. Allow terms up to the default 16 MiB document budget so an accepted
 * message never becomes unreadable; the document byte budget still bounds the parse.
 */
export const MAIL_MAX_TERM_LENGTH = 16 * 1024 * 1024;
export class MailError extends Error {
  constructor(
    public readonly code: "not-found" | "forbidden" | "conflict" | "no-validator" | "http",
    public readonly status: number,
  ) {
    super(`Mail operation failed: ${code} (${status})`);
    this.name = "MailError";
  }
}
export interface LoadedMail {
  mailbox: MailboxDataset;
  url: string;
  etag: string | null;
  exists: boolean;
  /** The same folder under its older name, whose mail `mailbox` already includes. */
  older?: { url: string; etag: string };
}
/** Mail kept on this device, for while the pod can't be reached. */
export interface SpareMail {
  /** Whether the device is known to be offline. */
  offline(): boolean;
  /** A document as Turtle, or undefined when it isn't here or the device is online. */
  document(url: string): string | undefined;
  /** What is in a container, on the same terms. */
  children(url: string): string[] | undefined;
}
/** Whether a request got no answer at all. */
const unanswered = (error: unknown) =>
  !(error instanceof RdfFetchError) || error.status === undefined;
function failure(status: number): MailError {
  return new MailError(
    status === 404
      ? "not-found"
      : status === 401 || status === 403
        ? "forbidden"
        : status === 412
          ? "conflict"
          : "http",
    status,
  );
}
/** Whether two versions of a message say the same. Its triples have no blank nodes to match up. */
export function sameTriples(one: DatasetCore, other: DatasetCore): boolean {
  return one.size === other.size && [...one].every((triple) => other.has(triple));
}
export function strongVersion(etag: string | null): etag is string {
  return !!etag && !etag.startsWith("W/") && etag !== "*";
}
/** Says that the storage can't be reached, instead of the browser's own "Failed to fetch". */
export function reportingLostConnection(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return (input, init) =>
    fetch(input, init).catch((error: unknown) => {
      throw error instanceof TypeError ? new MailError("http", 0) : error;
    });
}
/** fetch-rdf cannot inject its transport into JSON-LD's context loader. */
function assertLocalContexts(value: unknown, context = false): void {
  if (context && typeof value === "string")
    throw new TypeError("Remote JSON-LD contexts are not allowed");
  if (Array.isArray(value)) {
    for (const item of value) assertLocalContexts(item, context);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value))
      assertLocalContexts(item, key === "@context" || key === "@import");
  }
}
/** Every credentialed request, including redirects and RDF-derived URLs, stays in the selected pod. */
export class MailStore {
  readonly fetch: typeof globalThis.fetch;
  private readonly writeFetch: typeof globalThis.fetch;
  /** System folders stored under the older spelling, alone or beside the current one. */
  private readonly olderFolders = new Map<string, Map<string, { url: string; both: boolean }>>();
  /** What was last written to a document whose new version could not be learnt. */
  private readonly unconfirmed = new Map<string, DatasetCore>();
  private kept: KeptDocuments | undefined;
  private spare: SpareMail | undefined;
  constructor(
    fetch: typeof globalThis.fetch,
    private readonly storage: string,
  ) {
    const scopedFetch = createPodScopedFetch(storage, { fetch });
    this.fetch = async (input, init) => {
      const response = await scopedFetch(input, init);
      if (
        response.ok &&
        extractMediaType(response.headers.get("content-type")) === "application/ld+json"
      ) {
        const value: unknown = JSON.parse(await response.text());
        assertLocalContexts(value);
        // The streaming parser must see the same duplicate-key semantics as the guard.
        const canonical = new Response(JSON.stringify(value), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
        canonical.headers.delete("content-length");
        Object.defineProperty(canonical, "url", { value: response.url });
        return canonical;
      }
      return response;
    };
    this.writeFetch = reportingLostConnection(
      createPodScopedFetch(storage, { fetch, maxRedirects: 0 }),
    );
  }
  /**
   * From now on `recall` answers from the documents already read. For a reader that passes on
   * every change it hears of (`changed`) and says when it may have missed some (`doubt`).
   */
  keep(): void {
    this.kept ??= new KeptDocuments((container) => this.describe(container));
  }
  /** What to show while the pod can't be reached. Nothing can be saved from it. */
  standIn(spare: SpareMail): void {
    this.spare = spare;
  }
  /** This document was changed, by this tab or by another one. */
  changed(url: string): void {
    this.kept?.drop(url);
  }
  /** Documents may have changed without word of it, such as while the window was in the background. */
  doubt(): void {
    // Nothing newer can be read now, and what this tab has read is more than the spare copy has.
    if (this.spare?.offline()) return;
    this.kept?.doubt();
  }
  /**
   * `load` for showing a document, or for starting a conditional save: it may be a kept copy, in
   * which case the pod refuses the save when that copy is outdated.
   */
  async recall(url: string, create = false): Promise<LoadedMail> {
    if (!this.kept) return this.load(url, create);
    const found = await this.recalled(url, create);
    if (!Array.isArray(found)) return found;
    const [document] = found;
    const mailbox = new MailboxDataset(new Store([...document.quads]), DataFactory);
    return { mailbox, url, etag: document.etag, exists: true };
  }
  /** The triples of a document, for joining many of them into one dataset. */
  async quads(url: string, versions?: Map<string, string | null>): Promise<Iterable<Quad>> {
    const found = this.kept ? await this.recalled(url, false) : await this.load(url);
    const document = Array.isArray(found) ? found[0] : found;
    versions?.set(url, document.etag);
    return "quads" in document ? document.quads : document.mailbox;
  }
  /** The kept document, or a fresh one that can't be kept: absent, or stored under another name. */
  private async recalled(url: string, create: boolean): Promise<LoadedMail | [KeptDocument]> {
    let loaded: LoadedMail | undefined;
    const kept = await (this.kept as KeptDocuments).get(url, async () => {
      loaded = await this.load(url, create);
      if (!loaded.exists || loaded.older || loaded.url !== url) return undefined;
      return { etag: loaded.etag, quads: [...loaded.mailbox] };
    });
    // Another caller's read of the same document has nothing to share when it can't be kept.
    return kept ? [kept] : (loaded ?? this.load(url, create));
  }
  /** What a container's listing says about its documents. */
  private async describe(url: string): Promise<Listed[]> {
    const { dataset } = await fetchRdf(url, { fetch: this.fetch });
    return containedResources(dataset, url).map((child) => ({
      url: child.value,
      modified: child.modified,
      size: listedSize(child),
    }));
  }
  async load(url: string, create = false): Promise<LoadedMail> {
    const container = new URL(".", url).href;
    const folder = /\/folders\/system%3A[^/]*$/.test(url);
    // The current address first, unless the last listing showed only the older one.
    const known = this.olderFolders.get(container)?.get(url);
    if (!known || known.both) {
      const loaded = await this.present(url);
      if (loaded) return known ? await this.withOlder(loaded, known.url) : loaded;
    } else {
      const loaded = await this.present(known.url);
      if (loaded) return loaded;
    }
    // Ask the listing, not the older address: Community Solid Server answers 401 to a literal
    // colon, which would look like a lost sign-in. A map that has just proved wrong is read again.
    if (folder && (known || !this.olderFolders.has(container))) {
      try {
        await this.list(container);
      } catch (error) {
        // Only a missing container means there is no folder. Taking any other failure for that
        // would start a second, empty folder beside the one that holds the mail.
        if (!(error instanceof RdfFetchError) || error.status === undefined) throw error;
        if (error.status !== 404) throw failure(error.status);
        this.olderFolders.delete(container);
      }
      const older = this.olderFolders.get(container)?.get(url);
      const loaded = await this.present(older && !older.both ? older.url : url);
      if (loaded) return loaded;
    }
    if (!create) throw failure(404);
    return {
      mailbox: new MailboxDataset(new Store(), DataFactory),
      url,
      etag: null,
      exists: false,
    };
  }
  private async present(url: string): Promise<LoadedMail | undefined> {
    try {
      return await this.read(url);
    } catch (error) {
      if (error instanceof MailError && error.code === "not-found") return undefined;
      throw error;
    }
  }
  /** One folder kept under both names: its mail is the two together, joined up at the next save. */
  private async withOlder(loaded: LoadedMail, url: string): Promise<LoadedMail> {
    const older = await this.present(url);
    if (!older) return loaded;
    for (const folder of older.mailbox.folders) {
      // The next save deletes the older document, so nothing in it may be left out here.
      let current = loaded.mailbox.findFolder(folder.value);
      if (!current) {
        current = loaded.mailbox.createFolder(folder.value);
        current.title = folder.title;
      }
      for (const message of folder.messageIris) current.addMessage(message);
    }
    if (older.etag) loaded.older = { url: older.url, etag: older.etag };
    return loaded;
  }
  private async read(url: string): Promise<LoadedMail> {
    try {
      const result = await fetchRdf(url, {
        // A load may be checking the version after a file read or a lost write response.
        // Leave reuse to recall(), which explicitly chooses when a kept document is safe.
        fetch: (input, init) => this.fetch(input, { ...init, cache: "no-store" }),
        maxTermLength: MAIL_MAX_TERM_LENGTH,
      });
      return {
        mailbox: new MailboxDataset(currentFolderNames(result.dataset), DataFactory),
        url: result.url,
        etag: result.etag,
        exists: true,
      };
    } catch (e) {
      if (!unanswered(e)) throw failure((e as RdfFetchError).status as number);
      const spare = this.spare?.document(url);
      if (spare === undefined) throw e;
      return { mailbox: await parseMailbox(spare, url), url, etag: null, exists: true };
    }
  }
  /** A file's own validator before removal. Undefined means gone, null means unversioned. */
  async fileVersion(url: string): Promise<string | null | undefined> {
    const response = await this.writeFetch(url, { method: "HEAD", cache: "no-store" });
    if (response.status === 404) return undefined;
    if (!response.ok) throw failure(response.status);
    return response.headers.get("etag");
  }
  async write(
    url: string,
    body: BodyInit,
    contentType: string,
    etag: string | null,
    exists: boolean,
  ): Promise<string | null> {
    if (exists && !strongVersion(etag))
      throw new MailError(this.spare?.offline() ? "http" : "no-validator", 0);
    const headers = new Headers({ "content-type": contentType });
    headers.set(exists ? "if-match" : "if-none-match", exists ? String(etag) : "*");
    const response = await this.writeFetch(url, { method: "PUT", headers, body });
    if (!response.ok) throw failure(response.status);
    return response.headers.get("etag");
  }
  async save(loaded: LoadedMail, dataset: DatasetCore = loaded.mailbox): Promise<void> {
    try {
      loaded.etag = await this.write(
        loaded.url,
        serialiseToTurtle(dataset),
        "text/turtle",
        loaded.etag,
        loaded.exists,
      );
    } catch (error) {
      // It is outdated, or the answer was lost and it may have been saved all the same.
      this.kept?.drop(loaded.url);
      throw error;
    }
    loaded.exists = true;
    this.kept?.saved(loaded.url, { etag: loaded.etag, quads: [...dataset] });
    if (loaded.older) {
      // Its mail is now saved under the current name; left behind, it would undo later removals.
      const { url, etag } = loaded.older;
      const response = await this.writeFetch(url, {
        method: "DELETE",
        headers: { "if-match": etag },
      });
      // 412: another client changed it, so the next load joins what it added.
      if (!response.ok && ![404, 410, 412].includes(response.status))
        throw failure(response.status);
      delete loaded.older;
    }
  }
  /**
   * Saves a document whose version is needed for a later save. Community Solid Server answers a
   * PUT without an ETag, so the document is read back, and its ETag taken only while it still
   * holds what was written: another client's version must stay a conflict.
   */
  async saveVersion(loaded: LoadedMail): Promise<void> {
    await this.save(loaded);
    this.unconfirmed.delete(loaded.url);
    for (let attempt = 1; loaded.etag === null && attempt <= 2; attempt++) {
      const stored = await this.read(loaded.url).catch(() => undefined);
      if (!stored) continue;
      if (sameTriples(stored.mailbox, loaded.mailbox)) loaded.etag = stored.etag;
      return;
    }
    if (loaded.etag === null) this.unconfirmed.set(loaded.url, loaded.mailbox);
  }
  /** Whether a document still holds what `saveVersion` wrote but could not read back. */
  isLastWritten({ url, mailbox }: LoadedMail): boolean {
    const written = this.unconfirmed.get(url);
    return written !== undefined && sameTriples(mailbox, written);
  }
  async list(url: string): Promise<string[]> {
    let dataset: DatasetCore;
    try {
      ({ dataset } = await fetchRdf(url, { fetch: this.fetch }));
    } catch (error) {
      const spare = unanswered(error) ? this.spare?.children(url) : undefined;
      if (!spare) throw error;
      return spare;
    }
    const children = containedResources(dataset, url).map((resource) => resource.value);
    if (!url.endsWith("/folders/")) return children;
    const listed = new Set(children);
    const older = new Map<string, { url: string; both: boolean }>();
    for (const child of children) {
      const current = currentFolderIri(child);
      if (current !== child) older.set(current, { url: child, both: listed.has(current) });
    }
    this.olderFolders.set(url, older);
    return [...new Set(children.map(currentFolderIri))];
  }
  /** Load explicit document URLs into one read snapshot. Writes retain each document's validator. */
  async snapshot(urls: string[]): Promise<MailboxDataset> {
    const dataset = new Store();
    for (const quads of await mapConcurrent([...new Set(urls)], (url) => this.quads(url), 12))
      dataset.addQuads([...quads]);
    return new MailboxDataset(dataset, DataFactory);
  }
  async mutate(url: string, change: (mailbox: MailboxDataset) => void): Promise<void> {
    const loaded = await this.load(url);
    change(loaded.mailbox);
    await this.save(loaded);
  }
  /** Caller supplies an existing private index; SDK-APP-10 owns discovery/bootstrap. */
  async register(indexUrl: string, container: string): Promise<void> {
    // Validate even when registration itself does not fetch the target.
    assertWithinPodScope(this.storage, container);
    const loaded = await this.load(indexUrl);
    const index = new TypeIndexDataset(loaded.mailbox, DataFactory);
    index.registerMail(loaded.url, container);
    await this.save(loaded, index);
  }
}
