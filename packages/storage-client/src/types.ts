// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// ADR-003 §1, verbatim except where marked "Extension".

import type { DatasetCore, Quad } from "@jeswr/fetch-rdf";
import type { DescriptionCache, Features, StorageDescription } from "@jeswr/storage-capabilities";

/** Injected authenticated fetch; pod-auth provides it. */
export type AuthFetch = typeof fetch;

export interface PodClientOptions {
  fetch: AuthFetch;
  /** Any URL inside the storage (WebID storage root, or a resource). */
  storage: string;
  capabilities?: DescriptionCache;
  /** Force a backend; default: chosen from the resolved description's `protocol`. */
  backend?: "solid" | "lws";
  clock?: () => number;
  signal?: AbortSignal;
}
export interface PodClient {
  storage: StorageClient;
  description: StorageDescription;
  features: Features;
}

export type ResourceKind = "container" | "resource";
export interface Entry {
  url: string;
  kind: ResourceKind;
  /**
   * Advisory listing title (LWS target title / Solid dct:title), otherwise null. The backends
   * always set it; it is optional so existing Entry fakes stay valid. Use displayNameOf().
   */
  displayName?: string | null;
  /** LWS `format`; Solid: from listing when present, else null. */
  contentType: string | null;
  size: number | null;
  modified: Date | null;
  /** Extra rdf:type IRIs (LWS `type` beyond Container/DataResource; Solid rdf:type of the member). */
  types: readonly string[];
}
export interface Page<T> {
  items: readonly T[];
  next: PageCursor | null;
  total: number | null;
  etag: string | null;
}
/** Opaque: the LWS `rel=next` URL. */
export type PageCursor = { readonly url: string };

export interface LinkTarget {
  target: string;
  params: Record<string, string>;
}
export interface ReadResult {
  /** After redirects (none are followed; equals the request url). */
  url: string;
  status: 200 | 206 | 304;
  etag: string | null;
  contentType: string | null;
  lastModified: Date | null;
  /**
   * The response's declared `Content-Length` (a non-negative safe integer), or null when it is
   * absent or malformed. Advisory only: the stream may deliver more or fewer bytes (compression,
   * a lying server), so never use it as a bound. Optional so existing ReadResult fakes stay valid.
   */
  contentLength?: number | null;
  /** Memento-Datetime on an immutable version, when supplied by the server. */
  mementoDatetime?: Date | null;
  /** Null on 304 or HEAD. Consume the body fully or cancel it to release the source and abort listener. */
  body: ReadableStream<Uint8Array> | null;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
  blob(): Promise<Blob>;
  /** rel → targets. */
  links: ReadonlyMap<string, readonly LinkTarget[]>;
  /** LWS `up`; Solid: path parent. */
  parent: string | null;
  /** LWS linkset; Solid describedby. */
  metadataUrl: string | null;
  kind: ResourceKind;
  /**
   * WAC-Allow / linkset-derived permissions of the caller, when the server tells us. Solid: null
   * when WAC-Allow `user` grants nothing beyond `public` (and not every mode), because reactive
   * authentication answers public resources anonymously and that view is not the signed-in
   * agent's. A `false` mode is a denial for the identified requester; null means unknown.
   * Null withholds granted modes too: `user="read write",public="read write"` is null, not
   * `write: true`, and an ACP `user` narrower than `public` (an actual denial) is also null. Treat
   * null as "ask the server": attempt the request and let it authorize.
   */
  allow: { read: boolean; write: boolean; append: boolean; control: boolean } | null;
}
export interface RdfReadResult {
  url: string;
  etag: string | null;
  contentType: string;
  dataset: DatasetCore;
  /**
   * Extension: true when `ifNoneMatch` matched (HTTP 304). `dataset` is then empty and the
   * caller keeps its copy; `etag` is the current one.
   */
  notModified?: boolean;
}

export type Body = string | Uint8Array | Blob | ReadableStream<Uint8Array>;
export interface WriteOptions {
  contentType: string;
  ifMatch: string | "*";
  /** Keep the request alive on page teardown; bodies must have a known size <= 64 KiB. */
  keepalive?: boolean;
  signal?: AbortSignal;
}
export interface CreateOptions {
  /** Solid only: exact direct child URL, preserving path spelling. Mutually exclusive with name. */
  exactUrl?: string;
  /** Required for kind 'resource'. */
  contentType?: string;
  /** Default 'resource'. */
  kind?: ResourceKind;
  /** Decoded name hint. Honoured on Solid (encoded PUT child, If-None-Match:*). Percent-encoded as Slug on LWS; server decides. */
  name?: string;
  /** Initial user metadata (LWS: Link headers on POST; Solid: ignored unless describedby is writable). */
  links?: readonly { rel: string; target: string }[];
  /** Keep the request alive on page teardown; bodies must have a known size <= 64 KiB. */
  keepalive?: boolean;
  signal?: AbortSignal;
}
export interface WriteResult {
  url: string;
  etag: string | null;
  created: boolean;
  /**
   * Where `etag` came from. `"response"`: the mutation response's own ETag, so it names the
   * version this call wrote. `"follow-up"`: a later HEAD observed it, so it may already be a
   * concurrent writer's version. Absent: the backend does not say. Only a `"response"` ETag is
   * safe as `ifMatch` for a follow-up write or delete that must not clobber someone else.
   */
  etagSource?: "response" | "follow-up";
}

export type JsonPatchOp = {
  op: "add" | "remove" | "replace" | "move" | "copy" | "test";
  path: string;
  from?: string;
  value?: unknown;
};
export type Patch =
  /** Quads may contain Variables in `where`. */
  | { kind: "rdf"; inserts: readonly Quad[]; deletes: readonly Quad[]; where?: readonly Quad[] }
  /** RFC 6902. */
  | { kind: "json"; ops: readonly JsonPatchOp[] }
  /** Escape hatch. */
  | { kind: "raw"; mediaType: string; body: string };

export interface MetadataLink {
  href: string;
  params: Record<string, string>;
}
export interface Metadata {
  /** The metadata document (linkset / describedby). */
  url: string;
  etag: string | null;
  /** RFC 9264 link set normalised: anchor → rel → targets. */
  links: ReadonlyMap<string, ReadonlyMap<string, readonly MetadataLink[]>>;
  /** LWS linkset JSON; Solid: the RDF dataset. */
  raw: unknown;
}
export interface MetadataOp {
  op: "add" | "remove";
  anchor?: string;
  rel: string;
  href: string;
  /** LWS target title; Solid dct:title on the anchor. */
  title?: string;
}

/** Options for fresh HEAD and listing observations. */
export interface ObservationOptions {
  signal?: AbortSignal;
  /** Additional HTTP headers; Accept, Range and If-None-Match remain operation-controlled. */
  headers?: RequestInit["headers"];
  /** Revalidate HTTP cache entries before use (`cache: 'no-cache'`), on every listing page. */
  revalidate?: boolean;
}

/** Options shared by single-page and paginated listings. */
export interface ListingOptions extends ObservationOptions {
  /**
   * Maximum response bytes per page, enforced while streaming before parsing. A non-negative
   * safe integer; exact limits are accepted. Overflow throws StorageError('payload-too-large')
   * without returning entries from that page. Existing backend hard limits still apply.
   */
  maxBytes?: number;
}

export interface StorageClient {
  readonly protocol: "solid" | "lws";
  readonly root: string;
  readonly features: Features;

  list(container: string, opts?: ListingOptions & { cursor?: PageCursor }): Promise<Page<Entry>>;
  listAll(container: string, opts?: ListingOptions): AsyncIterable<Entry>;
  head(url: string, opts?: ObservationOptions): Promise<ReadResult>;
  read(
    url: string,
    opts?: {
      accept?: string;
      ifNoneMatch?: string;
      range?: { start: number; end?: number };
      /** Maximum bytes consumed from the body or buffered accessors. Unbounded when omitted. */
      maxBytes?: number;
      signal?: AbortSignal;
      /** Additional HTTP headers; Accept, Range and If-None-Match remain option-controlled. */
      headers?: RequestInit["headers"];
      /** Revalidate HTTP cache entries before use (`cache: 'no-cache'`). */
      revalidate?: boolean;
    },
  ): Promise<ReadResult>;
  /** Read and parse RDF with a 16 MiB default body cap. Throws 'not-rdf' for non-RDF. */
  readRdf(
    url: string,
    opts?: {
      ifNoneMatch?: string;
      signal?: AbortSignal;
      maxBytes?: number;
      /** Revalidate HTTP cache entries before use (`cache: 'no-cache'`). */
      revalidate?: boolean;
    },
  ): Promise<RdfReadResult>;
  write(url: string, body: Body, opts: WriteOptions): Promise<WriteResult>;
  /** Write Turtle (default) or expanded, context-free JSON-LD with rdf-serialize. `ifMatch` mandatory. */
  writeRdf(
    url: string,
    dataset: DatasetCore | Iterable<Quad>,
    opts: Omit<WriteOptions, "contentType"> & {
      contentType?: "text/turtle" | "application/ld+json";
      prefixes?: Record<string, string>;
    },
  ): Promise<WriteResult>;
  create(container: string, body: Body | null, opts?: CreateOptions): Promise<WriteResult>;
  patch(
    url: string,
    patch: Patch,
    opts: { ifMatch: string; signal?: AbortSignal },
  ): Promise<WriteResult>;
  move(
    url: string,
    destinationContainer: string,
    opts?: { name?: string; ifMatch?: string; signal?: AbortSignal },
  ): Promise<WriteResult>;
  delete(
    url: string,
    opts?: { ifMatch?: string; recursive?: boolean; signal?: AbortSignal },
  ): Promise<void>;
  /** Abort rejects with a non-retryable `network` StorageError whose `cause` is the abort reason. */
  metadata(url: string, opts?: { signal?: AbortSignal }): Promise<Metadata>;
  /**
   * Read-modify-write of the metadata document. The signal is checked before, and passed to,
   * every request of the flow. An abort before the PATCH is sent rejects without writing. An
   * abort while the PATCH is in flight rejects, and the write may or may not have been applied.
   * Once the PATCH response has arrived the call resolves; if the response carried no ETag and
   * the signal has fired, the follow-up HEAD is skipped and `etag` is `null`.
   */
  setMetadata(
    url: string,
    ops: readonly MetadataOp[],
    opts: { ifMatch: string; signal?: AbortSignal },
  ): Promise<{ etag: string | null }>;

  /** Path helpers that respect the backend's containment model. LWS: `up` link (HEAD if unknown); Solid: path arithmetic. */
  parentOf(url: string, opts?: { signal?: AbortSignal }): Promise<string | null>;
  isWithinStorage(url: string): boolean;
}
