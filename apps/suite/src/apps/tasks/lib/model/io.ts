// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { isomorphic } from "rdf-isomorphic";
import { mapConcurrent } from "@/lib/parallel";
import { isStrongEtag } from "@/lib/strong-etag";
import { ModelError } from "./errors";
import { aliases, NS, node, requireHttp, Store, serialize } from "./rdf";

const owner = `${NS.SCHEDULING}initializationOwner`;
const cssSlug = "urn:npm:solid:community-server:http:slug";
/** Browsers refuse more than 64 KiB of requests that may outlive their page, all together. */
const KEEPALIVE_BYTES = 60 * 1024;
let keptAlive = 0;

export interface Resource {
  url: string;
  dataset: Store;
  etag: string | null;
}
/** A pending edit has a local identifier, never a server validator. */
export const OFFLINE_ETAG = '"tasks-offline-';
export const accessRefused = (error: unknown) =>
  error instanceof ModelError && (error.status === 401 || error.status === 403);
/** Read many resources a few at a time, keeping each result or failure in the order given. */
export function readEach<T, U>(
  items: Iterable<T>,
  read: (item: T) => Promise<U>,
): Promise<PromiseSettledResult<U>[]> {
  return mapConcurrent([...items], async (item) => (await Promise.allSettled([read(item)]))[0], 12);
}
/** List each distinct registered container once, keyed by its location. */
export async function listContainers(
  registrations: readonly { kind: string; location: string }[],
  list: (url: string) => Promise<string[]>,
): Promise<Map<string, PromiseSettledResult<string[]>>> {
  const urls = new Set(
    registrations.filter((reg) => reg.kind === "instanceContainer").map((reg) => reg.location),
  );
  const listings = await readEach(urls, list);
  return new Map([...urls].map((url, index) => [url, listings[index] as (typeof listings)[0]]));
}
/** The caller injects a scope-guarded authenticated fetch, including redirect policy. */
export class RdfIO {
  constructor(private readonly fetch: typeof globalThis.fetch) {}
  async read(url: string, previous?: Resource): Promise<Resource> {
    requireHttp(url);
    const headers = {
      Accept: "text/turtle, application/ld+json;q=0.9",
      "Cache-Control": "no-cache",
    };
    const etag = previous?.etag;
    const conditional =
      previous?.url === url && isStrongEtag(etag) && !etag.startsWith(OFFLINE_ETAG);
    const response = conditional
      ? await this.request(url, { headers: { ...headers, "If-None-Match": etag } }, true).catch(
          (error: unknown) => {
            // A server or its cross-origin policy may reject this header.
            // Try the ordinary GET in this same poll, never after a denial.
            if (error instanceof ModelError && [0, 400, 412, 501].includes(error.status))
              return this.request(url, { headers });
            throw error;
          },
        )
      : await this.request(url, { headers });
    // A validator belongs to the requested resource, never to a redirect target.
    if (response.url && response.url !== url)
      throw new TypeError("The RDF response URL must match the requested resource.");
    if (response.status === 304 && previous) {
      const confirmed = response.headers.get("etag");
      return confirmed === null || confirmed === etag ? previous : this.read(url);
    }
    let body: ReadableStream<Uint8Array> | undefined;
    let transportFailed = false;
    let transportError: unknown;
    try {
      const reader = response.body?.getReader();
      if (reader)
        body = new ReadableStream<Uint8Array>({
          async pull(stream) {
            try {
              const chunk = await reader.read();
              if (chunk.done) stream.close();
              else stream.enqueue(chunk.value);
            } catch (error) {
              transportFailed = true;
              transportError = error;
              stream.error(error);
            }
          },
          cancel: (reason) => reader.cancel(reason),
        });
    } catch (error) {
      throw new ModelError(0, url, null, { cause: error });
    }
    // Keep the parser's streaming limits, but distinguish source failures from malformed RDF.
    const contentType = response.headers.get("content-type");
    let dataset: Store;
    try {
      dataset = await parseRdf(body ?? "", contentType, { baseIRI: url });
    } catch (error) {
      if (transportFailed) throw new ModelError(0, url, null, { cause: transportError });
      throw new TypeError("Invalid RDF document.", { cause: error });
    }
    return { url, dataset: new Store([...dataset]), etag: response.headers.get("etag") };
  }
  async optional(url: string): Promise<Resource | undefined> {
    try {
      return await this.read(url);
    } catch (error) {
      if (error instanceof ModelError && error.status === 404) return undefined;
      throw error;
    }
  }
  async write(
    url: string,
    dataset: DatasetCore,
    precondition: { create: true } | { etag: string | null },
    /** Set once the PUT itself succeeded, so callers can tell read-back failures apart. */
    phase?: { committed: boolean },
  ): Promise<Resource> {
    const headers: Record<string, string> = { "Content-Type": "text/turtle" };
    if ("create" in precondition) headers["If-None-Match"] = "*";
    else headers["If-Match"] = requireEtag(precondition.etag);
    const requested = node(url, dataset);
    const isContainer = requested.types.has(`${NS.LDP}BasicContainer`);
    // CSS 7 discards container PUT bodies but stores the Slug header as metadata.
    // Send the same fresh generation token by both paths on conditional creation.
    const generation = isContainer && "create" in precondition ? requested.text(owner) : undefined;
    if (generation) headers.Slug = generation;
    const body = await serialize(dataset);
    // A save still being sent when the page or the app closes must reach the pod.
    const size = new TextEncoder().encode(body).byteLength;
    const keepalive = keptAlive + size <= KEEPALIVE_BYTES;
    if (keepalive) keptAlive += size;
    const response = await this.request(url, {
      method: "PUT",
      headers,
      body,
      ...(keepalive ? { keepalive } : {}),
    }).finally(() => {
      if (keepalive) keptAlive -= size;
    });
    if (phase) phase.committed = true;
    const resource = { url, dataset: new Store([...dataset]), etag: response.headers.get("ETag") };
    if (isStrongEtag(resource.etag)) return resource;
    // A transformed PUT may omit validators. Never attach a read validator to
    // different data: that could authorize overwriting or deleting another writer.
    const current = await this.read(url);
    if (isContainer) {
      const stored = node(url, current.dataset);
      const owners = aliases(owner).flatMap((name) => [...stored.nodes(name)]);
      const slugs = stored.nodes(cssSlug);
      if (
        !generation ||
        !isStrongEtag(current.etag) ||
        stored.nodes(`${NS.LDP}contains`).size > 0 ||
        owners.length > 1 ||
        slugs.size > 1 ||
        (slugs.size === 1 && stored.text(cssSlug) !== generation)
      )
        throw new ModelError(412, url, current.etag);
      // Only an exact Slug echo can stand in for a missing owner. Require all
      // other submitted statements, including the type, on the same resource.
      if (slugs.size === 1 && owners.length === 0) node(url, resource.dataset).clear(owner);
      if (!current.dataset.contains(resource.dataset)) throw new ModelError(412, url, current.etag);
    } else if (!isomorphic([...current.dataset], [...resource.dataset]))
      throw new ModelError(412, url, current.etag);
    return current;
  }
  async remove(url: string, etag: string | null): Promise<void> {
    await this.request(url, {
      method: "DELETE",
      headers: { "If-Match": requireEtag(etag) },
      keepalive: true,
    });
  }
  private async request(url: string, init: RequestInit, conditional = false): Promise<Response> {
    requireHttp(url);
    let response: Response;
    try {
      response = await this.fetch(url, init);
    } catch (error) {
      throw new ModelError(0, url, null, { cause: error });
    }
    if (!response.ok && !(conditional && response.status === 304))
      throw new ModelError(response.status, url, response.headers.get("ETag"));
    return response;
  }
  async container(url: string, dataset = new Store()): Promise<Resource | undefined> {
    // CSS can reject PUT to an existing container before checking If-None-Match.
    const existing = await this.optional(url);
    if (existing) {
      this.requireContainer(existing);
      return;
    }
    node(url, dataset).types.add(`${NS.LDP}BasicContainer`);
    try {
      return await this.write(url, dataset, { create: true });
    } catch (error) {
      if (!(error instanceof ModelError && [409, 412].includes(error.status))) throw error;
      const raced = await this.optional(url);
      if (!raced) throw error;
      this.requireContainer(raced);
    }
  }
  /**
   * Make sure a folder is there; true when this call made it, so it holds nothing yet. For a
   * folder nobody claims by its validator: `container()` reads back what it made to learn one.
   */
  async folder(url: string): Promise<boolean> {
    // CSS can reject PUT to an existing container before checking If-None-Match.
    const existing = await this.optional(url);
    if (existing) {
      this.requireContainer(existing);
      return false;
    }
    const dataset = new Store();
    node(url, dataset).types.add(`${NS.LDP}BasicContainer`);
    try {
      await this.request(url, {
        method: "PUT",
        headers: { "Content-Type": "text/turtle", "If-None-Match": "*" },
        body: await serialize(dataset),
      });
      return true;
    } catch (error) {
      if (!(error instanceof ModelError && [409, 412].includes(error.status))) throw error;
      const raced = await this.optional(url);
      if (!raced) throw error;
      this.requireContainer(raced);
      return false;
    }
  }
  private requireContainer(resource: Resource): void {
    const types = node(resource.url, resource.dataset).types;
    if (!types.has(`${NS.LDP}BasicContainer`) && !types.has(`${NS.LDP}Container`))
      throw new TypeError("Expected an LDP container.");
  }
  async list(url: string, { strict = false } = {}): Promise<string[]> {
    const resource = strict ? await this.read(url) : await this.optional(url);
    if (!resource) return [];
    if (strict) this.requireContainer(resource);
    return [...node(resource.url, resource.dataset).iris(`${NS.LDP}contains`)];
  }
  /**
   * The container's members with the modification time its listing reports, when it reports
   * one (`dcterms:modified`, or POSIX `stat:mtime` in seconds), in milliseconds.
   */
  async members(url: string): Promise<{ url: string; modified: number | undefined }[]> {
    const resource = await this.optional(url);
    if (!resource) return [];
    return [...node(resource.url, resource.dataset).iris(`${NS.LDP}contains`)].map((member) => {
      const entry = node(member, resource.dataset);
      const modified = entry.date(`${NS.DCT}modified`)?.getTime();
      const mtime = entry.number(`${NS.POSIX}mtime`);
      return {
        url: member,
        modified: Number.isFinite(modified)
          ? modified
          : mtime !== undefined && Number.isFinite(mtime)
            ? mtime * 1000
            : undefined,
      };
    });
  }
}
export function requireEtag(value: string | null): string {
  if (!isStrongEtag(value)) throw new TypeError("A strong ETag from the last read is required.");
  return value;
}
