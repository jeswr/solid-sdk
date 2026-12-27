// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * An in-browser demo pod: a `fetch` implementation that behaves like a small
 * Solid (LDP) server over an in-memory resource map, so the suite's real data
 * layers (which all take an injected `fetch`) run unchanged before sign-in
 * exists. It is a fixture, not a server: there is no access control (every
 * request acts as the owner), but the HTTP surface the data layers rely on is
 * faithful to the Community Solid Server:
 *
 * - containers are paths ending in `/`; PUT creates missing parent containers;
 * - GET on a container returns Turtle with `ldp:contains` plus per-member
 *   `rdf:type`, `posix:size`, `posix:mtime` and `dct:modified`;
 * - strong ETags, `If-Match` / `If-None-Match` preconditions (412);
 * - POST with `Slug` (and a BasicContainer `Link` type) mints a child;
 * - DELETE of a non-empty container is 409; the root cannot be deleted;
 * - the `.acl` document of an existing resource is auxiliary: like CSS, it is
 *   not listed in `ldp:contains` and is deleted together with its subject;
 * - `Link` headers carry `rel="type"`, `rel="acl"`, the storage root type and
 *   `solid:storageDescription` to a read-only resource under `/.well-known/`;
 * - `X-Solid-Demo-Access-Control: none` explicitly reports the lack of enforcement.
 *
 * Listings are serialised with `n3.Writer` the way a server would emit them.
 */

import {
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  RequiredAs,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Parser, Store, Writer } from "n3";
import { assetOf, assetStream, storedBody, storedSize } from "./assets";

const LDP = "http://www.w3.org/ns/ldp#";
const POSIX = "http://www.w3.org/ns/posix/stat#";
const DCT = "http://purl.org/dc/terms/";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const IANA = "http://www.w3.org/ns/iana/media-types/";
const PIM_STORAGE = "http://www.w3.org/ns/pim/space#Storage";
const STORAGE_DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription";

/** Find the envelope boundary without interpreting Turtle inside it. N3 validates the body. */
function insertDataBody(source: string): string | null {
  const header = /^\s*INSERT\s+DATA\s*\{/i.exec(source);
  if (!header) return null;
  const start = header[0].length;
  let index = start;
  while (index < source.length) {
    const char = source[index];
    if (char === "#") {
      while (index < source.length && source[index] !== "\n" && source[index] !== "\r") index++;
    } else if (char === "<" || char === '"' || char === "'") {
      const delimiter =
        char === "<" ? ">" : source.startsWith(char.repeat(3), index) ? char.repeat(3) : char;
      index += char === "<" ? 1 : delimiter.length;
      let closed = false;
      while (index < source.length) {
        if (source[index] === "\\") index += 2;
        else if (source.startsWith(delimiter, index)) {
          index += delimiter.length;
          closed = true;
          break;
        } else index++;
      }
      if (!closed) return null;
    } else if (char === "}") {
      return source.slice(index + 1).trim() === "" ? source.slice(start, index) : null;
    } else if (char === "{") return null;
    else index++;
  }
  return null;
}

class ListedResource extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  get members(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${LDP}contains`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  set size(value: number) {
    RequiredAs.object(this, `${POSIX}size`, value, LiteralFrom.integer);
  }
  set mtime(value: number) {
    RequiredAs.object(this, `${POSIX}mtime`, value, LiteralFrom.integer);
  }
  set modified(value: Date) {
    RequiredAs.object(this, `${DCT}modified`, value, LiteralFrom.dateTime);
  }
}

/** No service or capability entries are required for a storage that advertises none. */
function storageDescription(root: string): Promise<string> {
  const dataset = new Store();
  new ListedResource(root, dataset, DataFactory).types.add(PIM_STORAGE);
  const writer = new Writer({ format: "text/turtle" });
  writer.addQuads([...dataset]);
  return new Promise((resolve, reject) => {
    writer.end((error, result) => (error ? reject(error) : resolve(result)));
  });
}

/** One stored resource (containers carry no body; their listing is generated). */
export interface DemoResource {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly etag: string;
  readonly modified: number;
  readonly created: number;
}

/** A serialisable copy of the pod state (for IndexedDB persistence). */
export interface DemoPodSnapshot {
  readonly version: 1;
  readonly etagSeq: number;
  readonly resources: ReadonlyArray<readonly [string, DemoResource]>;
  readonly containers: ReadonlyArray<
    readonly [string, { modified: number; created: number; etag?: string }]
  >;
}

/** A resource to place in a fresh pod. Paths are relative to the pod root. */
export interface DemoSeedFile {
  /** Display metadata for the demo account's existing cross-app search source. */
  readonly search?: import("@jeswr/suite-sdk/chips").ChipRef;
  readonly path: string;
  readonly body: Uint8Array | string;
  readonly contentType: string;
  /** Milliseconds since the epoch; defaults to the pod's clock. */
  readonly modified?: number;
}

export interface DemoPodOptions {
  /** Pod root, e.g. `https://alice.demo.pod/` (must end with `/`). */
  readonly root: string;
  readonly seed?: readonly DemoSeedFile[];
  readonly snapshot?: DemoPodSnapshot;
  /** Injectable clock for tests. */
  readonly now?: () => number;
  /** Simulated latency in milliseconds (0 in tests). */
  readonly latency?: number;
}

export type DemoPodListener = (url: string) => void;

export interface DemoPod {
  readonly root: string;
  readonly fetch: typeof globalThis.fetch;
  /** Current state for persistence. */
  snapshot(): DemoPodSnapshot;
  /** Called with the changed URL after every successful write or delete. */
  subscribe(listener: DemoPodListener): () => void;
  /** Whether a path (absolute URL) exists. */
  has(url: string): boolean;
}

const encoder = new TextEncoder();

async function bodyBytes(body: RequestInit["body"] | null | undefined): Promise<Uint8Array> {
  if (body === undefined || body === null) return new Uint8Array();
  if (typeof body === "string") return encoder.encode(body);
  if (body instanceof Uint8Array) return new Uint8Array(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body.slice(0));
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
  }
  return new Uint8Array(await new Response(body as BodyInit).arrayBuffer());
}

/** The containing container of a normalised URL, by string: this runs for every stored URL. */
function parentOf(url: string): string | undefined {
  const slash = url.lastIndexOf("/", url.length - 2);
  // The slash found is the authority's own ("https://host/"): the origin has no parent.
  return url[slash - 1] === "/" ? undefined : url.slice(0, slash + 1);
}

function isContainerUrl(url: string): boolean {
  return url.endsWith("/");
}

/** Strip query and fragment; requests address resources, not fragments. */
function resourceUrl(input: RequestInfo | URL): string {
  const raw =
    typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
  const url = new URL(raw);
  url.hash = "";
  url.search = "";
  return url.href;
}

function quoteEtag(seq: number): string {
  return `"demo-${seq.toString(36)}"`;
}

/** Parse `If-Match` / `If-None-Match` lists; `*` is returned as-is. */
function etagList(value: string | null): string[] | undefined {
  if (value === null) return undefined;
  return value
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .filter((tag) => tag.length > 0);
}

export function createDemoPod(options: DemoPodOptions): DemoPod {
  const root = new URL(options.root).href;
  if (!root.endsWith("/")) throw new Error("Demo pod root must end with '/'");
  const now = options.now ?? (() => Date.now());
  const latency = options.latency ?? 0;
  const resources = new Map<string, DemoResource>();
  const containers = new Map<string, { modified: number; created: number; etag?: string }>();
  const listeners = new Set<DemoPodListener>();
  let etagSeq = 0;
  // Child URLs by container, built on the first listing and then maintained, so a listing
  // costs its own members rather than a scan of the whole pod.
  let members: Map<string, Set<string>> | undefined;
  const link = (index: Map<string, Set<string>>, url: string) => {
    const parent = parentOf(url);
    if (parent === undefined) return;
    const siblings = index.get(parent);
    if (siblings) siblings.add(url);
    else index.set(parent, new Set([url]));
  };
  const unlink = (url: string) => members?.get(parentOf(url) as string)?.delete(url);
  const setResource = (url: string, resource: DemoResource) => {
    resources.set(url, resource);
    if (members) link(members, url);
  };
  const deleteResource = (url: string): boolean => {
    if (!resources.delete(url)) return false;
    unlink(url);
    return true;
  };

  const touch = (container: string, at: number) => {
    const meta = containers.get(container);
    if (meta) {
      etagSeq += 1;
      containers.set(container, {
        ...meta,
        modified: at,
        etag: `"demo-c-${etagSeq.toString(36)}"`,
      });
    }
  };

  const ensureContainer = (url: string, at: number) => {
    let current: string | undefined = url;
    const missing: string[] = [];
    while (current !== undefined && !containers.has(current)) {
      missing.push(current);
      current = parentOf(current);
    }
    for (const container of missing.reverse()) {
      etagSeq += 1;
      containers.set(container, {
        modified: at,
        created: at,
        etag: `"demo-c-${etagSeq.toString(36)}"`,
      });
      if (members) link(members, container);
      const parent = parentOf(container);
      if (parent) touch(parent, at);
    }
  };

  const putResource = (url: string, body: Uint8Array, contentType: string, at: number) => {
    const parent = parentOf(url) as string;
    ensureContainer(parent, at);
    const existing = resources.get(url);
    etagSeq += 1;
    setResource(url, {
      body,
      contentType,
      etag: quoteEtag(etagSeq),
      modified: at,
      created: existing?.created ?? at,
    });
    touch(parent, at);
  };

  if (options.snapshot) {
    // Entries are replaced, never mutated, so pods and snapshots share them. Persistence
    // relies on that identity to find what a batch changed.
    for (const [url, meta] of options.snapshot.containers) containers.set(url, meta);
    for (const [url, resource] of options.snapshot.resources) resources.set(url, resource);
    etagSeq = options.snapshot.etagSeq;
  }
  ensureContainer(root, now());
  if (!options.snapshot) {
    for (const file of options.seed ?? []) {
      const url = new URL(file.path, root).href;
      const at = file.modified ?? now();
      if (isContainerUrl(url)) ensureContainer(url, at);
      else {
        const body = typeof file.body === "string" ? encoder.encode(file.body) : file.body;
        putResource(url, body, file.contentType, at);
      }
    }
  }

  // Older snapshots could use the discovery path for ordinary files or containers.
  const descriptionBase = new URL("/.well-known/solid", root).href;
  let descriptionUrl = descriptionBase;
  for (
    let suffix = 1;
    resources.has(descriptionUrl) || containers.has(`${descriptionUrl}/`);
    suffix += 1
  ) {
    descriptionUrl = `${descriptionBase}-${suffix}`;
  }
  const reservedDescriptionPath = (url: string) =>
    url === descriptionUrl || url.startsWith(`${descriptionUrl}/`);

  // An ACL document of an existing subject is auxiliary: addressable, but not a
  // container member. An orphan "x.acl" stays listed so clients' guards against
  // ACL-named files remain testable against this fixture.
  const isAuxiliary = (url: string): boolean => {
    if (!url.endsWith(".acl")) return false;
    const subject = url.slice(0, -4);
    return isContainerUrl(subject) ? containers.has(subject) : resources.has(subject);
  };

  const children = (container: string): string[] => {
    if (!members) {
      members = new Map();
      for (const url of containers.keys()) link(members, url);
      for (const url of resources.keys()) link(members, url);
    }
    return [...(members.get(container) ?? [])].filter((url) => !isAuxiliary(url)).sort();
  };

  const containerEtag = (container: string): string => {
    const meta = containers.get(container) as { modified: number; etag?: string };
    return meta.etag ?? `"demo-c-${meta.modified.toString(36)}-${children(container).length}"`;
  };

  const listing = (container: string): Promise<string> => {
    const dataset = new Store();
    const writer = new Writer({
      format: "text/turtle",
      prefixes: { ldp: LDP, posix: POSIX, dct: DCT, xsd: XSD },
    });
    const self = new ListedResource(container, dataset, DataFactory);
    const describe = (url: string, modified: number, resource: DemoResource | undefined) => {
      const subject = new ListedResource(url, dataset, DataFactory);
      const size = resource && storedSize(resource.body);
      if (resource === undefined) {
        subject.types.add(`${LDP}Container`);
        subject.types.add(`${LDP}BasicContainer`);
      } else {
        // CSS advertises the stored media type as an IANA media-type class.
        // Splitting a string always yields at least one segment, including for "".
        const essence = (resource.contentType.split(";")[0] as string).trim().toLowerCase();
        if (/^[\w.+-]+\/[\w.+-]+$/.test(essence)) {
          subject.types.add(`${IANA}${essence}#Resource`);
        }
      }
      subject.types.add(`${LDP}Resource`);
      if (size !== undefined) subject.size = size;
      subject.mtime = Math.floor(modified / 1000);
      subject.modified = new Date(modified);
    };
    const meta = containers.get(container) as { modified: number };
    describe(container, meta.modified, undefined);
    if (container === root) self.types.add(PIM_STORAGE);
    for (const child of children(container)) {
      self.members.add(child);
      const resource = resources.get(child);
      const childMeta = resource ?? (containers.get(child) as { modified: number });
      describe(child, childMeta.modified, resource);
    }
    writer.addQuads([...dataset]);
    return new Promise((resolve, reject) => {
      writer.end((error, result) => (error ? reject(error) : resolve(result)));
    });
  };

  const linkHeader = (url: string): string => {
    const links = [
      `<${LDP}Resource>; rel="type"`,
      `<${descriptionUrl}>; rel="${STORAGE_DESCRIPTION}"`,
    ];
    if (isContainerUrl(url)) {
      links.push(`<${LDP}Container>; rel="type"`, `<${LDP}BasicContainer>; rel="type"`);
    }
    if (url === root) links.push(`<${PIM_STORAGE}>; rel="type"`);
    if (url !== descriptionUrl && !url.endsWith(".acl")) links.push(`<${url}.acl>; rel="acl"`);
    return links.join(", ");
  };

  const notify = (url: string) => {
    for (const listener of listeners) listener(url);
  };

  const respond = (status: number, headers: Record<string, string> = {}, body?: BodyInit) =>
    new Response(status === 204 || status === 205 || status === 304 ? null : (body ?? null), {
      status,
      headers: {
        "x-solid-demo-access-control": "none",
        date: new Date(now()).toUTCString(),
        ...headers,
      },
    });

  const currentEtag = (url: string): string | undefined =>
    resources.get(url)?.etag ?? (containers.has(url) ? containerEtag(url) : undefined);

  const preconditionFails = (url: string, headers: Headers): boolean => {
    const current = currentEtag(url);
    const ifMatch = etagList(headers.get("if-match"));
    if (ifMatch && (current === undefined || !(ifMatch.includes("*") || ifMatch.includes(current))))
      return true;
    const ifNoneMatch = etagList(headers.get("if-none-match"));
    if (ifNoneMatch && current !== undefined) {
      if (ifNoneMatch.includes("*") || ifNoneMatch.includes(current)) return true;
    }
    return false;
  };

  const read = async (url: string, head: boolean, given: Headers): Promise<Response> => {
    const known = etagList(given.get("if-none-match"));
    const resource = resources.get(url);
    if (resource) {
      const headers = {
        "content-type": resource.contentType,
        etag: resource.etag,
        "last-modified": new Date(resource.modified).toUTCString(),
        "content-length": String(storedSize(resource.body)),
        link: linkHeader(url),
        "wac-allow": 'user="read write append control",public=""',
      };
      if (known?.includes("*") || known?.includes(resource.etag)) return respond(304, headers);
      const asset = assetOf(resource.body);
      // Music moves the stored recipe to Trash and back. Rendering every song in an
      // album just to turn each WAV back into the same recipe can take minutes.
      if (asset && "song" in asset && !head && given.get("x-solid-demo-copy") === "stored") {
        return respond(
          200,
          { ...headers, "content-length": String(resource.body.byteLength) },
          new Uint8Array(resource.body),
        );
      }
      if (asset) return respond(200, headers, head ? undefined : assetStream(asset));
      const body = new Uint8Array(resource.body);
      const part = head ? null : /^bytes=(\d+)-(\d*)$/.exec(given.get("range") ?? "");
      if (part) {
        const start = Number(part[1]);
        const end = part[2] ? Number(part[2]) : body.length - 1;
        // As strict as Community Solid Server, so that what works here works there.
        if (start >= body.length || end >= body.length || (part[2] && end <= start))
          return respond(416, { "content-range": `bytes */${body.length}` });
        const some = body.slice(start, end + 1);
        const range = `bytes ${start}-${start + some.length - 1}/${body.length}`;
        return respond(
          206,
          { ...headers, "content-length": String(some.length), "content-range": range },
          some,
        );
      }
      return respond(200, headers, head ? undefined : body);
    }
    if (containers.has(url)) {
      const meta = containers.get(url) as { modified: number };
      const headers = {
        "content-type": "text/turtle",
        etag: containerEtag(url),
        "last-modified": new Date(meta.modified).toUTCString(),
        link: linkHeader(url),
        "wac-allow": 'user="read write append control",public=""',
      };
      return respond(200, headers, head ? undefined : await listing(url));
    }
    // Clients need the authoritative ACL location even before a resource exists,
    // so they can check its own policy before following private inheritance.
    return respond(404, { link: linkHeader(url) });
  };

  // The demo server can expose an atomic receipt that standard LDP lacks.
  // Capture before notifications or response hooks can mutate another resource.
  const parentValidators = (url: string): Record<string, string> => {
    const parents: Record<string, string> = {};
    for (let parent = parentOf(url); parent; parent = parentOf(parent))
      if (containers.has(parent)) parents[parent] = containerEtag(parent);
    return { "x-solid-drive-parent-validators": JSON.stringify(parents) };
  };

  const write = async (url: string, init: RequestInit, headers: Headers): Promise<Response> => {
    if (reservedDescriptionPath(url)) return respond(409);
    // All asynchronous body work precedes the precondition and mutation. No
    // await is allowed in the critical section below (including notifications).
    const body = await storedBody(await bodyBytes(init.body));
    if (preconditionFails(url, headers)) return respond(412);
    // A path through an existing file cannot become a container.
    for (let parent = parentOf(url); parent; parent = parentOf(parent)) {
      if (resources.has(parent.slice(0, -1))) return respond(409);
    }
    const at = now();
    if (isContainerUrl(url)) {
      if (containers.has(url))
        return respond(205, { link: linkHeader(url), ...parentValidators(url) });
      if (resources.has(url.slice(0, -1))) return respond(409);
      ensureContainer(url, at);
      const receipt = parentValidators(url);
      notify(url);
      return respond(201, {
        location: url,
        etag: containerEtag(url),
        "last-modified": new Date(at).toUTCString(),
        link: linkHeader(url),
        ...receipt,
      });
    }
    if (containers.has(`${url}/`)) return respond(409);
    const existed = resources.has(url);
    const contentType = headers.get("content-type") ?? "application/octet-stream";
    putResource(url, body, contentType, at);
    const receipt = parentValidators(url);
    notify(url);
    const etag = (resources.get(url) as DemoResource).etag;
    return respond(existed ? 205 : 201, {
      location: url,
      etag,
      "last-modified": new Date(at).toUTCString(),
      ...receipt,
    });
  };

  const post = async (url: string, init: RequestInit, headers: Headers): Promise<Response> => {
    const body = await bodyBytes(init.body);
    if (!containers.has(url)) return respond(404);
    const asContainer = /BasicContainer|ldp#Container/.test(headers.get("link") ?? "");
    const slug = (headers.get("slug") ?? "").replace(/[/\\]/g, "-").trim();
    const base = encodeURIComponent(slug || crypto.randomUUID());
    let candidate = `${url}${base}${asContainer ? "/" : ""}`;
    for (
      let n = 1;
      reservedDescriptionPath(candidate) || resources.has(candidate) || containers.has(candidate);
      n += 1
    ) {
      candidate = `${url}${base}-${n}${asContainer ? "/" : ""}`;
    }
    const childHeaders = new Headers();
    childHeaders.set("if-none-match", "*");
    const contentType = headers.get("content-type");
    if (contentType) childHeaders.set("content-type", contentType);
    const response = await write(candidate, { ...init, body: new Uint8Array(body) }, childHeaders);
    // A concurrent POST can claim the same slug while write materialises its body.
    return response.status === 412
      ? post(url, { ...init, body: new Uint8Array(body) }, headers)
      : response;
  };

  // Deliberately small SPARQL-Update subset. Only the envelope is recognised
  // here: RDF syntax, including strings containing braces, belongs to N3.
  const patch = async (url: string, init: RequestInit, headers: Headers): Promise<Response> => {
    if (
      headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/sparql-update"
    )
      return respond(415);
    const conditions = new Headers(headers);
    const ifMatch = headers.get("if-match");
    // If-Match uses strong comparison. Weak cache validators remain valid for
    // If-None-Match, but cannot authorize an append to a particular version.
    if (ifMatch !== null)
      conditions.set(
        "if-match",
        ifMatch
          .split(",")
          .filter((tag) => !tag.trim().startsWith("W/"))
          .join(","),
      );
    const source = new TextDecoder().decode(await bodyBytes(init.body));
    const insert = insertDataBody(source);
    if (insert === null) return respond(422);
    if (preconditionFails(url, conditions)) return respond(412);
    const existing = resources.get(url);
    if (!existing && conditions.get("if-none-match") !== "*") return respond(404);
    if (isContainerUrl(url)) return respond(422);
    if (
      existing &&
      !["text/turtle", "application/n-triples"].includes(
        existing.contentType.split(";")[0]?.trim().toLowerCase() as string,
      )
    )
      return respond(415);
    let dataset: Store;
    try {
      const parser = () => new Parser({ baseIRI: url, format: "text/turtle" });
      dataset = new Store(existing ? parser().parse(new TextDecoder().decode(existing.body)) : []);
      dataset.addQuads(parser().parse(insert));
    } catch {
      return respond(422);
    }
    const writer = new Writer({ format: "text/turtle" });
    writer.addQuads([...dataset]);
    const body = await new Promise<string>((resolve, reject) =>
      writer.end((error, result) => (error ? reject(error) : resolve(result))),
    );
    // Recheck caller conditions after serialization and fence our read as well.
    // write() does the final atomic check after materialising the body.
    if (preconditionFails(url, conditions)) return respond(412);
    const guarded = new Headers(conditions);
    if (existing) guarded.set("if-match", existing.etag);
    else guarded.set("if-none-match", "*");
    guarded.set("content-type", "text/turtle");
    return write(url, { body }, guarded);
  };

  const remove = (url: string): Response => {
    if (url === root) return respond(405);
    const auxiliary = isAuxiliary(url);
    if (deleteResource(url)) {
      if (!auxiliary) deleteResource(`${url}.acl`);
      touch(parentOf(url) as string, now());
      const receipt = parentValidators(url);
      notify(url);
      return respond(205, receipt);
    }
    if (containers.has(url)) {
      if (children(url).length > 0) return respond(409);
      containers.delete(url);
      unlink(url);
      deleteResource(`${url}.acl`);
      touch(parentOf(url) as string, now());
      const receipt = parentValidators(url);
      notify(url);
      return respond(205, receipt);
    }
    return respond(404);
  };

  const podFetch: typeof globalThis.fetch = async (input, init = {}) => {
    const url = resourceUrl(input);
    const request = input instanceof Request ? input : undefined;
    const method = (init.method ?? request?.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers ?? request?.headers);
    if (latency > 0) await new Promise((resolve) => setTimeout(resolve, latency));
    // Server metadata is virtual, survives old snapshots and is never a container member.
    // Like CSS, it lives at the origin even when the storage root has a path prefix.
    if (url === descriptionUrl) {
      if (method === "GET" || method === "HEAD") {
        return respond(
          200,
          { "content-type": "text/turtle", link: linkHeader(url) },
          method === "HEAD" ? undefined : await storageDescription(root),
        );
      }
      return respond(method === "OPTIONS" ? 204 : 405, { allow: "GET, HEAD, OPTIONS" });
    }
    if (!url.startsWith(root)) return respond(404);
    const effectiveInit: RequestInit =
      init.body === undefined && request && method !== "GET" && method !== "HEAD"
        ? { ...init, body: await request.arrayBuffer() }
        : init;
    switch (method) {
      case "GET":
        return read(url, false, headers);
      case "HEAD":
        return read(url, true, headers);
      case "PUT":
        return write(url, effectiveInit, headers);
      case "POST":
        return post(url, effectiveInit, headers);
      case "PATCH":
        return patch(url, effectiveInit, headers);
      case "DELETE":
        if (preconditionFails(url, headers)) return respond(412);
        return remove(url);
      case "OPTIONS":
        return respond(204, {
          allow: "GET, HEAD, PUT, POST, PATCH, DELETE, OPTIONS",
          link: linkHeader(url),
        });
      default:
        return respond(405, { allow: "GET, HEAD, PUT, POST, PATCH, DELETE, OPTIONS" });
    }
  };

  return {
    root,
    fetch: podFetch,
    snapshot: () => ({
      version: 1,
      etagSeq,
      resources: [...resources],
      containers: [...containers],
    }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    has: (url) => url === descriptionUrl || resources.has(url) || containers.has(url),
  };
}
