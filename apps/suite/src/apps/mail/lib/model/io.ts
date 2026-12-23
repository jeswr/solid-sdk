// AUTHORED-BY Codex GPT-6.1-Sol
import { extractMediaType, fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
import { currentFolderIri } from "@jeswr/pod-connectors/mail";
import type { DatasetCore, Term } from "@rdfjs/types";
import { ContainerDataset } from "@solid/object";
import { DataFactory, Store } from "n3";
import { MailboxDataset } from "./mailbox.js";
import { serialiseToTurtle } from "./serialise.js";
import { TypeIndexDataset } from "./typeIndex.js";

export { parseMailbox } from "@jeswr/solid-mail";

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
}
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
/**
 * Mail written before the colon was encoded names its system folders with a literal one. Read every
 * name in the current spelling, so one folder never looks like two.
 */
function currentNames(dataset: DatasetCore): DatasetCore {
  const current = <T extends Term>(term: T): T | ReturnType<typeof DataFactory.namedNode> => {
    if (term.termType !== "NamedNode") return term;
    const iri = currentFolderIri(term.value);
    return iri === term.value ? term : DataFactory.namedNode(iri);
  };
  const renamed = new Store();
  for (const quad of dataset)
    renamed.addQuad(
      DataFactory.quad(
        current(quad.subject) as never,
        quad.predicate as never,
        current(quad.object) as never,
        quad.graph as never,
      ),
    );
  return renamed;
}
/** Every credentialed request, including redirects and RDF-derived URLs, stays in the selected pod. */
export class MailStore {
  readonly fetch: typeof globalThis.fetch;
  private readonly writeFetch: typeof globalThis.fetch;
  /** Folder documents still stored under the older spelling, by folders container. */
  private readonly olderFolders = new Map<string, Map<string, string>>();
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
    this.writeFetch = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  }
  async load(url: string, create = false): Promise<LoadedMail> {
    const container = new URL(".", url).href;
    let stored = this.olderFolders.get(container)?.get(url);
    if (stored === undefined) {
      try {
        return await this.read(url);
      } catch (error) {
        if (!(error instanceof MailError && error.code === "not-found")) throw error;
        // Ask the listing, not the old address: Community Solid Server answers 401 to a literal
        // colon, which would look like a lost sign-in.
        if (/\/folders\/system%3A[^/]*$/.test(url) && !this.olderFolders.has(container)) {
          await this.list(container).catch((failed: unknown) => {
            if (!(failed instanceof RdfFetchError)) throw failed;
          });
          stored = this.olderFolders.get(container)?.get(url);
        }
        if (stored === undefined) {
          if (!create) throw error;
          return {
            mailbox: new MailboxDataset(new Store(), DataFactory),
            url,
            etag: null,
            exists: false,
          };
        }
      }
    }
    return this.read(stored);
  }
  private async read(url: string): Promise<LoadedMail> {
    try {
      const result = await fetchRdf(url, {
        fetch: this.fetch,
        maxTermLength: MAIL_MAX_TERM_LENGTH,
      });
      return {
        mailbox: new MailboxDataset(currentNames(result.dataset), DataFactory),
        url: result.url,
        etag: result.etag,
        exists: true,
      };
    } catch (e) {
      if (!(e instanceof RdfFetchError) || e.status === undefined) throw e;
      throw failure(e.status);
    }
  }
  async write(
    url: string,
    body: BodyInit,
    contentType: string,
    etag: string | null,
    exists: boolean,
  ): Promise<string | null> {
    if (exists && (!etag || etag.startsWith("W/") || etag === "*"))
      throw new MailError("no-validator", 0);
    const headers = new Headers({ "content-type": contentType });
    headers.set(exists ? "if-match" : "if-none-match", exists ? String(etag) : "*");
    const response = await this.writeFetch(url, { method: "PUT", headers, body });
    if (!response.ok) throw failure(response.status);
    return response.headers.get("etag");
  }
  async save(loaded: LoadedMail, dataset: DatasetCore = loaded.mailbox): Promise<void> {
    loaded.etag = await this.write(
      loaded.url,
      serialiseToTurtle(dataset),
      "text/turtle",
      loaded.etag,
      loaded.exists,
    );
    loaded.exists = true;
  }
  async list(url: string): Promise<string[]> {
    const { dataset } = await fetchRdf(url, { fetch: this.fetch });
    const container = new ContainerDataset(dataset, DataFactory).container;
    const children = [...(container?.contains ?? [])].map((resource) => resource.value);
    if (!url.endsWith("/folders/")) return children;
    const listed = new Set(children);
    const older = new Map<string, string>();
    for (const child of children) {
      const current = currentFolderIri(child);
      if (current !== child && !listed.has(current)) older.set(current, child);
    }
    this.olderFolders.set(url, older);
    return [...new Set(children.map(currentFolderIri))];
  }
  /** Load explicit document URLs into one read snapshot. Writes retain each document's validator. */
  async snapshot(urls: string[]): Promise<MailboxDataset> {
    const dataset = new Store();
    for (const url of new Set(urls)) dataset.addQuads([...(await this.load(url)).mailbox]);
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
