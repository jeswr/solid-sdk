// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * `SolidUpdateStore` — the persistence layer for {@link ../provider.js | SolidPersistence}.
 *
 * It implements the **append-only binary update-LOG** model: each Yjs binary
 * update (`Uint8Array` from `Y.encodeStateAsUpdate` or a `doc.on("update")`
 * event) is written to its OWN `application/octet-stream` LDP resource under one
 * configured container; loading the doc lists the container and reads every
 * member back, so the caller can apply/merge them into a `Y.Doc`.
 *
 * **Why an append-only log, not a single snapshot resource** (the documented
 * design decision):
 *   - **No read-modify-write race.** A single snapshot resource needs
 *     read→merge→write, which races between clients/tabs and risks last-write-
 *     wins data loss. Appending a fresh resource is a pure create — concurrent
 *     writers never clobber each other.
 *   - **Offline-friendly + crash-safe.** A queued update is one independent PUT;
 *     a partial flush leaves a valid (smaller) log, never a corrupt snapshot.
 *   - **Yjs CRDT semantics make merge order-independent + idempotent.** Applying
 *     updates in any order, or twice, converges to the same state — so the log
 *     is robust to out-of-order / duplicate delivery. We still mint
 *     lexicographically-sortable IDs (timestamp prefix + random suffix) so the
 *     load order is DETERMINISTIC (easier to reason about + test) and so
 *     {@link compact} can fold deterministically; correctness does not depend on
 *     it.
 *   - **Compaction is the GC for the log.** {@link compact} merges the whole log
 *     into one update (`Y.mergeUpdates`, supplied by the provider) written as a
 *     single fresh resource, then deletes the folded members — bounding the log
 *     size without ever leaving the doc unrepresented.
 *
 * **Injectable authenticated fetch.** The store does NO crypto / DPoP itself —
 * the caller injects an already-authenticated `fetch` (e.g. from
 * `@solid/reactive-authentication` or a client-credentials DPoP fetch). This
 * keeps it a pure LDP client, like `@jeswr/solid-memory`.
 *
 * **Scope guard on every op.** Every target URL is asserted to lie under
 * `container` (via `@jeswr/guarded-fetch`'s `assertWithinPodScope`, the suite's
 * consolidated pod-scope guard) before any request — defence in depth, so a
 * caller-supplied or server-listed URL can never make the store touch a
 * foreign origin or escape the container sub-tree. Write-target ops pass
 * `{ allowRoot: false }`; the listing op passes `{ allowRoot: true }`.
 *
 * **RDF discipline (house rule).** The ONLY RDF the store touches is the
 * container LISTING, parsed (read-only) via `@jeswr/fetch-rdf` `parseRdf` +
 * `@jeswr/ldp-container` membership filtering. The CRDT payload itself is BINARY and is
 * stored as `application/octet-stream` — we do NOT invent an RDF encoding for it.
 * No triples are ever hand-built.
 *
 * **Two transports (v2).** Constructed with `{ container, fetch }` the store is the v1 LDP
 * client described above, unchanged. Constructed with `{ container, storage }` it runs the
 * ADR-006 D1 log on a `@jeswr/storage-client` `StorageClient` and issues no request of its
 * own: every resource carries a 16-byte `JYU1`/`JYS1` header holding its ordering key, is
 * created with a name hint (an LWS server chooses the name), is read back in header order
 * with snapshots first, and is deleted only with `If-Match`. Both transports read both
 * layouts, so a container may hold v1 and v2 resources at once.
 */

import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, normalizePodBase, PodScopeError } from "@jeswr/guarded-fetch";
import { parseContainerMembers } from "@jeswr/ldp-container";
import type { StorageClient, WriteResult } from "@jeswr/storage-client";
import { readBodyCapped } from "./body.js";
import { frame, type LogHeader, mintResource, nameTimestamp, parseFramed } from "./header.js";

/** The media type every update resource is stored with. */
export const UPDATE_CONTENT_TYPE = "application/octet-stream";

/**
 * Default fail-closed cap on the bytes read for a SINGLE update resource. A
 * hostile or buggy server could serve an unbounded (or chunked, content-length-
 * less) body on a member URL; reading it into memory unbounded is a DoS. 64 MiB
 * comfortably exceeds any realistic single Yjs update while bounding the read.
 * Override per store via `maxUpdateBytes`.
 */
export const DEFAULT_MAX_UPDATE_BYTES = 64 * 1024 * 1024;

/**
 * Default fail-closed cap on the bytes read for the container LISTING. A hostile
 * server could return an enormous Turtle/JSON-LD listing (millions of
 * `ldp:contains` triples) to exhaust memory before we even iterate members;
 * capping the read bounds both the parse cost and the member count. 16 MiB.
 * Override per store via `maxListingBytes`.
 */
export const DEFAULT_MAX_LISTING_BYTES = 16 * 1024 * 1024;

/** A single binary update read from (or to be written to) the log. */
export interface StoredUpdate {
  /** Absolute URL of the update resource. */
  readonly url: string;
  /** The raw binary Yjs update bytes. */
  readonly update: Uint8Array;
}

/** Options shared by both transports. */
interface StoreLimits {
  /** Absolute container URL the store owns (normalised to one trailing slash). */
  container: string;
  /**
   * Fail-closed cap (bytes) on a single update resource read. Defaults to
   * {@link DEFAULT_MAX_UPDATE_BYTES}. A resource whose body exceeds this is
   * refused rather than buffered unbounded.
   */
  maxUpdateBytes?: number;
  /**
   * Fail-closed cap (bytes) on the container listing read (per page on a StorageClient).
   * Defaults to {@link DEFAULT_MAX_LISTING_BYTES}.
   */
  maxListingBytes?: number;
}

/** v1 transport: the store issues LDP requests with an injected authenticated fetch. */
export interface FetchStoreOptions extends StoreLimits {
  /** The (authenticated) fetch the store issues every request with. */
  fetch: typeof globalThis.fetch;
  storage?: undefined;
}

/** v2 transport: every operation goes through a StorageClient (Solid or LWS). */
export interface StorageStoreOptions extends StoreLimits {
  /** The protocol-neutral client; the store never fetches on its own in this form. */
  storage: StorageClient;
  fetch?: undefined;
  /** Clock for the header timestamp. Default `Date.now`. */
  now?: () => number;
  /** Source of the five random bytes of a resource name. Default Web Crypto. */
  randomBytes?: () => Uint8Array;
}

/** Options for {@link SolidUpdateStore} construction. */
export type SolidUpdateStoreOptions = FetchStoreOptions | StorageStoreOptions;

/** One resource of the log, as read back. */
export interface LogRecord {
  /** Absolute URL of the resource. */
  readonly url: string;
  /** The validator observed with these bytes (`null` when the server sent none). */
  readonly etag: string | null;
  readonly kind: "update" | "snapshot";
  /** The v2 header, or `null` for a headerless v1 resource. */
  readonly header: LogHeader | null;
  /** The Yjs update: the payload after the header, or the whole body of a v1 resource. */
  readonly update: Uint8Array;
  /**
   * The whole body when a header was recognised. A v1 update could in theory start with the
   * magic bytes, so a consumer whose payload fails to decode should try this instead.
   */
  readonly raw?: Uint8Array;
}

/** A listed member kept vanishing while the log was being read. */
export class IncompleteLogError extends Error {
  constructor(container: string, rounds: number) {
    super(
      `[y-solid] the update log at ${container} kept changing: no complete read in ${rounds} rounds`,
    );
    this.name = "IncompleteLogError";
  }
}

/** How often a load re-lists after a listed member turned out to be gone. */
const MAX_LOAD_ROUNDS = 5;
/** Parallel resource reads during a v2 load. */
const READ_CONCURRENCY = 6;

function hasCode(cause: unknown, code: string): boolean {
  return (cause as { code?: unknown } | null)?.code === code;
}

/** A conditional create that lost the race for its name (never a real 409). */
function nameTaken(cause: unknown): boolean {
  return (
    hasCode(cause, "precondition-failed") ||
    (hasCode(cause, "conflict") && (cause as { status?: unknown }).status === 412)
  );
}

function defaultRandomBytes(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(5));
}

/** Snapshots first, then by header key; headerless resources by the timestamp in their name. */
function compareRecords(left: LogRecord, right: LogRecord): number {
  if (left.kind !== right.kind) return left.kind === "snapshot" ? -1 : 1;
  const leftMs = left.header?.ms ?? nameTimestamp(left.url) ?? Number.POSITIVE_INFINITY;
  const rightMs = right.header?.ms ?? nameTimestamp(right.url) ?? Number.POSITIVE_INFINITY;
  if (leftMs !== rightMs) return leftMs < rightMs ? -1 : 1;
  const leftRandom = left.header?.random ?? 0;
  const rightRandom = right.header?.random ?? 0;
  if (leftRandom !== rightRandom) return leftRandom - rightRandom;
  return left.url < right.url ? -1 : left.url > right.url ? 1 : 0;
}

function toRecord(url: string, bytes: Uint8Array, etag: string | null): LogRecord {
  const framed = parseFramed(bytes);
  return framed
    ? {
        url,
        etag,
        kind: framed.header.kind,
        header: framed.header,
        update: framed.payload,
        raw: bytes,
      }
    : { url, etag, kind: "update", header: null, update: bytes };
}

/**
 * Fail-closed refusal to FOLLOW a redirect on a credentialed request. The store
 * issues every request with the caller's AUTHENTICATED fetch, so a 3xx to a
 * foreign origin would replay the caller's credentials (bearer / DPoP-bound
 * token) off-container. We set `redirect: "manual"` on every request and treat
 * ANY redirect as a hard error:
 *   - browsers surface a filtered `opaqueredirect` response (`type` set,
 *     `status === 0`);
 *   - Node/undici surfaces the raw 3xx response (unfollowed).
 * Either way we refuse. (Suite recurring finding class: redirect-refusal SSRF.)
 */
function assertNotRedirected(res: Response, url: string): void {
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    throw new Error(
      `[y-solid] request to ${url} was redirected (status ${res.status}); refused for credential safety`,
    );
  }
}

/**
 * Mint a lexicographically-sortable update resource name: a zero-padded
 * millisecond timestamp (sorts chronologically as a string) + a random suffix
 * (so two updates minted in the same millisecond never collide). The suffix uses
 * the WHATWG Web Crypto global `crypto.randomUUID()` (Node >=20 + every browser),
 * keeping the store browser-usable.
 *
 * 15 digits zero-pads a millisecond timestamp out to year ~33658, so string sort
 * stays chronological for any realistic time.
 */
function mintUpdateName(now: number = Date.now()): string {
  const ts = String(now).padStart(15, "0");
  return `${ts}-${crypto.randomUUID()}`;
}

/**
 * The persistence store for a single Yjs doc's update log under one container.
 *
 * Construct with an absolute container URL + an authenticated fetch. The
 * constructor rejects a non-http(s) container and normalises it to a single
 * trailing slash.
 */
export class SolidUpdateStore {
  /** The normalised container URL (one trailing slash). */
  readonly container: string;
  /** The StorageClient of a v2 store; `undefined` for the v1 fetch transport. */
  readonly storage: StorageClient | undefined;
  private readonly fetch: typeof globalThis.fetch;
  private readonly maxUpdateBytes: number;
  private readonly maxListingBytes: number;
  private readonly now: () => number;
  private readonly randomBytes: () => Uint8Array;
  /** URLs known to be members of the container (listed, or created by this store). */
  private readonly members = new Set<string>();

  constructor(options: SolidUpdateStoreOptions) {
    // normalizePodBase throws on a non-http(s) / non-absolute container.
    this.container = normalizePodBase(options.container);
    this.storage = options.storage;
    if (!options.storage && typeof options.fetch !== "function") {
      throw new Error("[y-solid] SolidUpdateStore requires either `storage` or `fetch`.");
    }
    if (options.storage && !options.storage.isWithinStorage(this.container)) {
      throw new PodScopeError(`[y-solid] container ${this.container} is outside the storage`);
    }
    // Never reached in the storage form: every v2 operation branches on `storage` first.
    this.fetch = options.fetch as typeof globalThis.fetch;
    this.now = (options.storage && options.now) || Date.now;
    this.randomBytes = (options.storage && options.randomBytes) || defaultRandomBytes;
    this.maxUpdateBytes = clampPositive(options.maxUpdateBytes, DEFAULT_MAX_UPDATE_BYTES);
    this.maxListingBytes = clampPositive(options.maxListingBytes, DEFAULT_MAX_LISTING_BYTES);
  }

  /**
   * Append a binary update to the log: PUT it to a freshly-minted
   * `application/octet-stream` resource under the container with
   * `If-None-Match: *` (a CONDITIONAL create — a minted-name collision fails
   * fast rather than overwriting). Returns the minted URL.
   *
   * @throws if the write is rejected (incl. a 412 collision).
   */
  async appendUpdate(update: Uint8Array): Promise<{ url: string; etag?: string | null }> {
    if (this.storage) {
      const { url, etag } = await this.createFramed("update", update);
      return { url, etag };
    }
    const minted = `${this.container}${mintUpdateName()}`;
    // Defence in depth: a minted URL is always under the container, but assert
    // it. Write-target semantics: the container root is never a managed
    // resource (allowRoot: false). Use the CANONICAL URL the guard returns
    // (check-then-use-the-checked-value) so the URL written + returned is the
    // URL that was validated.
    const url = assertWithinPodScope(this.container, minted, { allowRoot: false });
    const res = await this.fetch(url, {
      method: "PUT",
      redirect: "manual",
      headers: {
        "content-type": UPDATE_CONTENT_TYPE,
        "if-none-match": "*",
      },
      // Copy into a fresh ArrayBuffer-backed view so the body is a standalone
      // BodyInit (never a SharedArrayBuffer-backed view), independent of any
      // buffer Yjs may reuse for the next event.
      body: toBody(update),
    });
    assertNotRedirected(res, url);
    if (!res.ok) {
      throw new Error(`[y-solid] appendUpdate ${url} failed: ${res.status} ${res.statusText}`);
    }
    return { url };
  }

  /**
   * List the direct `ldp:contains` members of the container that are update
   * resources. Returns an empty array for a missing container (404/410). Each
   * member is scope-guarded against the container — a foreign-origin / escaping
   * member listed by a hostile or buggy server is skipped, never surfaced. Sub-
   * containers (trailing slash) are skipped (an update resource is never a
   * container). The result is sorted by URL (lexicographic) — deterministic load
   * order (see the class doc on why correctness does not depend on it).
   *
   * @throws on any non-ok, non-404/410 response.
   */
  async listUpdateUrls(): Promise<string[]> {
    if (this.storage) return this.listMembers(this.storage);
    const res = await this.fetch(this.container, {
      method: "GET",
      redirect: "manual",
      headers: { accept: "text/turtle, application/ld+json;q=0.9" },
    });
    assertNotRedirected(res, this.container);
    if (res.status === 404 || res.status === 410) {
      return [];
    }
    if (!res.ok) {
      throw new Error(`[y-solid] list ${this.container} failed: ${res.status} ${res.statusText}`);
    }
    // Size-cap the listing read: a hostile server could return an unbounded
    // listing to exhaust memory before we iterate members.
    const bytes = await readBodyCapped(res, this.maxListingBytes, this.container);
    const body = new TextDecoder().decode(bytes);
    // parseRdf resolves relative IRIs against the container URL (baseIRI), so
    // ldp:contains object IRIs come back absolute.
    const dataset = await parseRdf(body, res.headers.get("content-type"), {
      baseIRI: this.container,
    });
    return parseContainerMembers(dataset, this.container, { scope: this.container })
      .filter((member) => !member.container)
      .map((member) => member.url)
      .sort();
  }

  /**
   * Read a single binary update resource. Returns `null` for a missing resource
   * (404/410).
   *
   * @throws if the target is outside the container, or on any non-ok,
   *   non-404/410 response.
   */
  async readUpdate(url: string): Promise<Uint8Array | null> {
    const raw = await this.readRaw(url);
    // A v2 resource is returned without its header, so both layouts read alike.
    return raw && (parseFramed(raw.bytes)?.payload ?? raw.bytes);
  }

  /**
   * Read one resource with its header, kind and validator. Returns `null` for a missing
   * resource and, on LWS, for a URL that is not a member of the container.
   *
   * @throws if the target is outside the container or the read fails.
   */
  async readRecord(url: string): Promise<LogRecord | null> {
    const raw = await this.readRaw(url);
    return raw && toRecord(raw.url, raw.bytes, raw.etag);
  }

  private async readRaw(
    url: string,
  ): Promise<{ url: string; bytes: Uint8Array; etag: string | null } | null> {
    if (this.storage) {
      const member = await this.guardMember(this.storage, url);
      return member === null ? null : this.readMember(this.storage, member);
    }
    // Check-then-USE-the-checked-value: assertWithinPodScope returns the
    // CANONICAL (WHATWG-normalised) in-scope URL; fetch THAT, never the raw
    // input, so the URL that was validated is the URL that is dereferenced.
    const scoped = assertWithinPodScope(this.container, url, { allowRoot: false });
    const res = await this.fetch(scoped, {
      method: "GET",
      redirect: "manual",
      headers: { accept: UPDATE_CONTENT_TYPE },
    });
    assertNotRedirected(res, scoped);
    if (res.status === 404 || res.status === 410) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`[y-solid] readUpdate ${scoped} failed: ${res.status} ${res.statusText}`);
    }
    // Size-cap the read: never buffer an unbounded body from a hostile/buggy
    // server into memory.
    const bytes = await readBodyCapped(res, this.maxUpdateBytes, scoped);
    return { url: scoped, bytes, etag: res.headers.get("etag") };
  }

  /**
   * Load the whole update log: list the container, read every member, and return
   * them in deterministic (URL-sorted) order. Members that 404/410 between the
   * listing and the read (e.g. a concurrent {@link compact}) are skipped, not
   * fatal.
   *
   * On a StorageClient this is {@link loadLog} reduced to `{ url, update }`: header order,
   * snapshots first, and a vanished member triggers a re-list instead of being skipped.
   */
  async loadUpdates(): Promise<StoredUpdate[]> {
    if (this.storage) return (await this.loadLog()).map(({ url, update }) => ({ url, update }));
    const urls = await this.listUpdateUrls();
    const out: StoredUpdate[] = [];
    for (const url of urls) {
      const update = await this.readUpdate(url);
      if (update) out.push({ url, update });
    }
    return out;
  }

  /**
   * Delete a single update resource (used by {@link compact}). A missing
   * resource (404/410) is treated as already-deleted (no throw).
   *
   * @throws if the target is outside the container, or on any other non-ok
   *   response.
   */
  async deleteUpdate(url: string, options: { ifMatch?: string | null } = {}): Promise<void> {
    if (this.storage) return this.deleteMember(this.storage, url, options.ifMatch ?? null);
    // Check-then-USE-the-checked-value: DELETE the CANONICAL in-scope URL the
    // guard returned, never the raw input.
    const scoped = assertWithinPodScope(this.container, url, { allowRoot: false });
    const res = await this.fetch(scoped, { method: "DELETE", redirect: "manual" });
    assertNotRedirected(res, scoped);
    if (res.status === 404 || res.status === 410) {
      return;
    }
    if (!res.ok) {
      throw new Error(`[y-solid] deleteUpdate ${scoped} failed: ${res.status} ${res.statusText}`);
    }
  }

  /**
   * **Compact** the log: write `merged` (the caller folds the current log via
   * `Y.mergeUpdates` — the store stays Yjs-free) as a single fresh update
   * resource, THEN delete the members named in `obsoleteUrls`.
   *
   * **Write-before-delete ordering is load-bearing for safety:** the merged
   * snapshot is created FIRST, so even if the process dies mid-compaction the
   * doc is never unrepresented — at worst the log temporarily holds both the
   * merged update and the (still-valid, idempotent) originals. We only delete
   * the originals AFTER the merged write has succeeded.
   *
   * `obsoleteUrls` is each scope-guarded; the new merged resource's URL is
   * returned. Pass exactly the URLs you merged (typically every URL from the
   * {@link loadUpdates} that produced `merged`); any URL appended AFTER that
   * snapshot must NOT be in `obsoleteUrls` or its update would be lost.
   *
   * @throws if the merged write fails (before any delete) or a delete fails.
   */
  async compact(
    merged: Uint8Array,
    obsoleteUrls: readonly (string | { url: string; etag?: string | null })[],
  ): Promise<{ url: string; etag?: string | null }> {
    const targets = obsoleteUrls.map((entry) =>
      typeof entry === "string" ? { url: entry } : entry,
    );
    if (this.storage) {
      // Refuse an out-of-scope target before anything is written.
      const scoped: { url: string; etag?: string | null }[] = [];
      for (const target of targets) {
        const url = await this.guardMember(this.storage, target.url);
        if (url !== null) scoped.push({ url, etag: target.etag });
      }
      const created = await this.writeSnapshot(merged);
      for (const target of scoped) {
        if (target.url === created.url) continue;
        await this.deleteMember(this.storage, target.url, target.etag ?? null);
      }
      return created;
    }
    // Guard the to-be-deleted URLs up front (fail before writing anything if any
    // is out of scope), capturing the CANONICAL in-scope form the guard returns
    // so the subsequent DELETE + self-write comparison operate on the checked
    // value, not the raw input (check-then-use-the-checked-value).
    const scopedObsolete = targets.map(({ url }) =>
      assertWithinPodScope(this.container, url, { allowRoot: false }),
    );
    const created = await this.appendUpdate(merged);
    for (const scoped of scopedObsolete) {
      // Never delete the resource we just wrote (a minted name cannot collide
      // with an existing one, but guard against a caller passing it back). Both
      // sides are canonical here, so the comparison is exact.
      if (scoped === created.url) continue;
      await this.deleteUpdate(scoped);
    }
    return created;
  }

  /**
   * Write a full document state as a snapshot resource (`JYS1` header, name hint
   * `snapshot-<ms>-<random>.ysnap`). The write is a conditional create and must be confirmed
   * (`created: true`) before the caller deletes anything the snapshot replaces. On the v1
   * fetch transport the state is appended as an ordinary headerless update, which v1 readers
   * understand.
   */
  async writeSnapshot(state: Uint8Array): Promise<{ url: string; etag?: string | null }> {
    if (!this.storage) return this.appendUpdate(state);
    const result = await this.createFramed("snapshot", state);
    if (result.created !== true) {
      throw new Error(`[y-solid] snapshot ${result.url} was not confirmed as created`);
    }
    return { url: result.url, etag: result.etag };
  }

  /**
   * Read the whole log as {@link LogRecord}s: snapshots first, then updates, each group in
   * header order (headerless v1 resources by the timestamp in their name).
   *
   * A member that is listed but gone when read was removed by a compactor after its content
   * was folded into a snapshot. The loader then lists again and reads every member it has not
   * read yet, until one pass sees no vanished member.
   *
   * @param options.skip URLs the caller already holds; they are not read again.
   * @throws IncompleteLogError after {@link MAX_LOAD_ROUNDS} passes without a clean one.
   */
  async loadLog(options: { skip?: ReadonlySet<string> } = {}): Promise<LogRecord[]> {
    const read = new Map<string, LogRecord>();
    for (let round = 0; round < MAX_LOAD_ROUNDS; round++) {
      const wanted = (await this.listUpdateUrls()).filter(
        (url) => !read.has(url) && !options.skip?.has(url),
      );
      let vanished = false;
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < wanted.length) {
          const url = wanted[next++] as string;
          const record = await this.readListed(url);
          if (record) read.set(url, record);
          else vanished = true;
        }
      };
      const workers = this.storage ? Math.min(READ_CONCURRENCY, wanted.length) : 1;
      await Promise.all(Array.from({ length: workers }, worker));
      if (!vanished) return [...read.values()].sort(compareRecords);
    }
    throw new IncompleteLogError(this.container, MAX_LOAD_ROUNDS);
  }

  private async readListed(url: string): Promise<LogRecord | null> {
    if (!this.storage) return this.readRecord(url);
    const raw = await this.readMember(this.storage, url);
    return raw && toRecord(raw.url, raw.bytes, raw.etag);
  }

  // ── StorageClient transport ───────────────────────────────────────────────

  /** Whether a URL the server named may be treated as a member of this container. */
  private inScope(storage: StorageClient, url: string): boolean {
    if (!storage.isWithinStorage(url)) return false;
    // LWS containment is logical: a member need not live under the container's path.
    if (storage.protocol === "lws") return true;
    try {
      assertWithinPodScope(this.container, url, { allowRoot: false });
      return true;
    } catch {
      return false;
    }
  }

  private async listMembers(storage: StorageClient): Promise<string[]> {
    const urls: string[] = [];
    try {
      for await (const entry of storage.listAll(this.container, {
        maxBytes: this.maxListingBytes,
      })) {
        if (entry.kind !== "resource" || !this.inScope(storage, entry.url)) continue;
        urls.push(entry.url);
        this.members.add(entry.url);
      }
    } catch (cause) {
      if (hasCode(cause, "not-found")) return [];
      throw cause;
    }
    return urls.sort();
  }

  /**
   * Scope guard for a caller-supplied URL. On Solid the URL must lie under the container
   * path. On LWS it must be a known member of the container (listed, or created here); an
   * unknown URL triggers one fresh listing and is otherwise never dereferenced (`null`).
   */
  private async guardMember(storage: StorageClient, url: string): Promise<string | null> {
    if (storage.protocol !== "lws") {
      const scoped = assertWithinPodScope(this.container, url, { allowRoot: false });
      if (!storage.isWithinStorage(scoped)) {
        throw new PodScopeError(`[y-solid] ${scoped} is outside the storage`);
      }
      return scoped;
    }
    let canonical: string;
    try {
      canonical = new URL(url).href;
    } catch (cause) {
      throw new PodScopeError("[y-solid] target is not an absolute URL", { cause });
    }
    if (!storage.isWithinStorage(canonical)) {
      throw new PodScopeError("[y-solid] target is outside the storage");
    }
    if (!this.members.has(canonical)) await this.listMembers(storage);
    return this.members.has(canonical) ? canonical : null;
  }

  private async readMember(
    storage: StorageClient,
    url: string,
  ): Promise<{ url: string; bytes: Uint8Array; etag: string | null } | null> {
    try {
      const result = await storage.read(url, {
        accept: UPDATE_CONTENT_TYPE,
        maxBytes: this.maxUpdateBytes,
      });
      return { url, bytes: await result.bytes(), etag: result.etag };
    } catch (cause) {
      if (hasCode(cause, "not-found")) return null;
      throw cause;
    }
  }

  private async createFramed(kind: LogHeader["kind"], payload: Uint8Array): Promise<WriteResult> {
    const storage = this.storage as StorageClient;
    let ensured = false;
    for (let attempt = 0; ; attempt++) {
      // A globally unique name and a conditional create: nothing is ever overwritten.
      const { header, name } = mintResource(kind, this.now(), this.randomBytes());
      try {
        const result = await storage.create(this.container, frame(header, payload), {
          contentType: UPDATE_CONTENT_TYPE,
          name,
        });
        // The server names the resource (always on LWS); only the returned URL is used.
        if (!this.inScope(storage, result.url)) {
          throw new PodScopeError("[y-solid] the server created a resource outside the container");
        }
        this.members.add(result.url);
        return result;
      } catch (cause) {
        if (attempt < 3 && nameTaken(cause)) continue;
        if (!ensured && storage.protocol === "solid" && hasCode(cause, "not-found")) {
          ensured = true;
          await this.ensureContainer(storage, this.container);
          continue;
        }
        throw cause;
      }
    }
  }

  /** Create a missing Solid container (and its missing ancestors) before the first append. */
  private async ensureContainer(storage: StorageClient, container: string): Promise<void> {
    const parent = await storage.parentOf(container);
    if (parent === null) throw new Error(`[y-solid] storage root ${container} does not exist`);
    const name = decodeURIComponent(container.slice(parent.length, -1));
    for (let attempt = 0; ; attempt++) {
      try {
        await storage.create(parent, null, { kind: "container", name });
        return;
      } catch (cause) {
        // Another writer created it first.
        if (nameTaken(cause)) return;
        if (attempt > 0 || !hasCode(cause, "not-found")) throw cause;
        await this.ensureContainer(storage, parent);
      }
    }
  }

  private async deleteMember(
    storage: StorageClient,
    url: string,
    ifMatch: string | null,
  ): Promise<void> {
    const member = await this.guardMember(storage, url);
    if (member === null) return;
    try {
      // Deletes are always conditional, so a resource that changed since it was read (or a
      // different one that took its URL) is never removed.
      const etag = ifMatch ?? (await storage.head(member)).etag;
      if (!etag) throw new Error(`[y-solid] cannot delete ${member}: the server sent no ETag`);
      await storage.delete(member, { ifMatch: etag });
    } catch (cause) {
      if (hasCode(cause, "not-found")) return;
      throw cause;
    }
  }
}

/**
 * Copy `update` into a standalone `Uint8Array` over a fresh `ArrayBuffer`, so the
 * request body never aliases a buffer Yjs may mutate/reuse, and is never backed
 * by a `SharedArrayBuffer` (not a valid `BodyInit`). Returns a `BodyInit`.
 */
function toBody(update: Uint8Array) {
  const copy = new Uint8Array(update.byteLength);
  copy.set(update);
  return copy;
}

/**
 * Resolve a caller-supplied byte cap: a finite positive number, else the
 * default. Guards against `0`/negative/`NaN`/`Infinity` silently disabling the
 * fail-closed cap.
 */
function clampPositive(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
