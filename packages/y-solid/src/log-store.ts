// AUTHORED-BY Claude Opus 5.5
/**
 * `SolidLogStore`: the ADR-006 D1 log-mode update log on `@jeswr/storage-client`, so one store
 * serves Solid and LWS storages (and the memory backend in tests).
 *
 * - Every update and snapshot is a fresh, never-modified `application/octet-stream` resource
 *   created with a globally unique name hint (`create(container, body, { name })`: Solid PUTs the
 *   exact name with `If-None-Match: *`; LWS treats it as a `Slug` and chooses the identifier).
 * - Each body starts with a 16-byte `JYU1`/`JYS1` header that carries the ordering key; the
 *   name is only a hint. Headerless v1 updates still load (as `legacy`).
 * - A resource is deleted only with `If-Match` the ETag it was read with, so a delayed compactor
 *   never removes a different resource that later took the same URL.
 * - Containment: every URL read, written or deleted must be a member of the log container
 *   (Solid: a canonical direct child; LWS: a listed member on the container's origin, inside
 *   the storage). Anything else is skipped and never dereferenced.
 */

import type { Entry, StorageClient } from "@jeswr/storage-client";
import { isDecodableUpdate, toError } from "./apply.js";
import {
  type DecodedLogBody,
  decodeLogBody,
  encodeLogBody,
  freshRandom,
  type LogKind,
  type LogOrder,
  logName,
} from "./header.js";

/** The media type of every log resource. */
export const LOG_CONTENT_TYPE = "application/octet-stream";
/** Default cap on one log resource body (64 MiB). */
export const DEFAULT_MAX_LOG_BYTES = 64 * 1024 * 1024;
/** Default cap on one listing page (16 MiB). */
export const DEFAULT_MAX_LOG_LISTING_BYTES = 16 * 1024 * 1024;
/** v1 `SolidUpdateStore` resource names: 15-digit zero-padded ms, a dash and a UUID. */
export const V1_NAME = /^\d{15}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Default cap on the number of members one listing may yield. */
export const DEFAULT_MAX_LOG_MEMBERS = 100_000;

/** A decoded, decodable log resource. */
export interface LogItem {
  readonly url: string;
  /** The ETag the resource was read with (null when the server sent none). */
  readonly etag: string | null;
  readonly kind: LogKind;
  readonly order: LogOrder;
  /** Yjs update bytes, header stripped. */
  readonly update: Uint8Array;
  /**
   * True when the resource is recognisably part of the log: a `JYU1`/`JYS1` header, or a v1
   * name (`<15-digit ms>-<uuid>`). Only recognised members are ever deleted by compaction or
   * counted towards its threshold; any binary that merely decodes as an (often empty) Yjs update
   * is applied but left alone.
   */
  readonly recognised: boolean;
  /** Body size in bytes (for per-pass memory budgets). */
  readonly bytes: number;
}

/** Outcome of reading one member. */
export type LogReadOutcome =
  | { readonly status: "ok"; readonly item: LogItem }
  /** Listed but gone when read (404/410): a compactor folded it. */
  | { readonly status: "gone" }
  /** Malformed, oversized or not a Yjs update: skipped, never applied or deleted. */
  | { readonly status: "invalid"; readonly error: Error };

/** Outcome of a conditional delete. */
export type LogRemoveOutcome = "deleted" | "changed" | "gone";

/** Options for {@link SolidLogStore}. */
export interface SolidLogStoreOptions {
  storage: StorageClient;
  /** The update-log container URL. */
  container: string;
  /** Cap on one resource body. Default {@link DEFAULT_MAX_LOG_BYTES}. */
  maxUpdateBytes?: number;
  /** Cap on each listing page. Default {@link DEFAULT_MAX_LOG_LISTING_BYTES}. */
  maxListingBytes?: number;
  /** Cap on listed members. Default {@link DEFAULT_MAX_LOG_MEMBERS}. */
  maxMembers?: number;
  /** Millisecond clock for headers and name hints. Default `Date.now`. */
  clock?: () => number;
  /** Source of five random bytes per resource. Default Web Crypto. */
  random?: () => Uint8Array;
}

function errorCode(cause: unknown): string | undefined {
  if (typeof cause !== "object" || cause === null) return undefined;
  const code = (cause as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function positive(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function lastSegment(url: string): string {
  const path = new URL(url).pathname;
  const segment = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The storage-client-backed v2 update log of one Yjs document. */
export class SolidLogStore {
  readonly storage: StorageClient;
  readonly container: string;
  private readonly origin: string;
  private readonly maxUpdateBytes: number;
  private readonly maxListingBytes: number;
  private readonly maxMembers: number;
  private readonly clock: () => number;
  private readonly random: () => Uint8Array;
  /** LWS members whose parent the server confirmed to be this container (they never move). */
  private readonly confirmed = new Set<string>();

  constructor(options: SolidLogStoreOptions) {
    const { storage, container } = options;
    let parsed: URL;
    try {
      parsed = new URL(container);
    } catch {
      throw new TypeError(`[y-solid] container is not an absolute URL: ${container}`);
    }
    if (parsed.href !== container || parsed.search !== "" || parsed.hash !== "") {
      throw new TypeError(`[y-solid] container must be a canonical URL: ${container}`);
    }
    if (storage.protocol === "solid" && !container.endsWith("/")) {
      throw new TypeError(`[y-solid] a Solid container URL must end with '/': ${container}`);
    }
    if (!storage.isWithinStorage(container)) {
      throw new TypeError(`[y-solid] container is outside the storage: ${container}`);
    }
    this.storage = storage;
    this.container = container;
    this.origin = parsed.origin;
    this.maxUpdateBytes = positive(options.maxUpdateBytes, DEFAULT_MAX_LOG_BYTES);
    this.maxListingBytes = positive(options.maxListingBytes, DEFAULT_MAX_LOG_LISTING_BYTES);
    this.maxMembers = positive(options.maxMembers, DEFAULT_MAX_LOG_MEMBERS);
    this.clock = options.clock ?? Date.now;
    this.random = options.random ?? freshRandom;
  }

  /**
   * Syntactic check: true when `url` may be a member of this log. On LWS a member must also be
   * confirmed by the server's `up` link before it is read, applied or deleted.
   */
  isMember(url: string): boolean {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.href !== url || parsed.search !== "" || parsed.hash !== "") return false;
    if (parsed.origin !== this.origin || url === this.container || url.endsWith("/")) return false;
    if (!this.storage.isWithinStorage(url)) return false;
    if (this.storage.protocol === "lws") return true;
    if (!url.startsWith(this.container)) return false;
    return !url.slice(this.container.length).includes("/");
  }

  /** List the log's member resources (sub-containers and non-members skipped), URL-sorted. */
  async list(signal?: AbortSignal): Promise<string[]> {
    const urls: string[] = [];
    try {
      const entries: AsyncIterable<Entry> = this.storage.listAll(this.container, {
        maxBytes: this.maxListingBytes,
        revalidate: true,
        ...(signal ? { signal } : {}),
      });
      for await (const entry of entries) {
        if (entry.kind !== "resource" || !this.isMember(entry.url)) continue;
        urls.push(entry.url);
        if (urls.length > this.maxMembers) {
          throw new Error(
            `[y-solid] log ${this.container} lists more than ${this.maxMembers} members`,
          );
        }
      }
    } catch (cause) {
      if (errorCode(cause) === "not-found") return [];
      throw cause;
    }
    return [...new Set(urls)].sort();
  }

  /**
   * LWS identifiers carry no path containment, so a listed member is confirmed through the
   * server's `up` link (`storage.parentOf`) before it is read, applied or deleted. Solid
   * containment is the path check in {@link isMember}.
   */
  private async contained(
    url: string,
    signal?: AbortSignal,
  ): Promise<"member" | "foreign" | "gone"> {
    if (!this.isMember(url)) return "foreign";
    if (this.storage.protocol !== "lws" || this.confirmed.has(url)) return "member";
    let parent: string | null;
    try {
      parent = await this.storage.parentOf(url, signal ? { signal } : undefined);
    } catch (cause) {
      // Listed but gone: a compactor removed it, so the loader must re-list.
      if (errorCode(cause) === "not-found") return "gone";
      throw cause;
    }
    if (parent !== this.container) return "foreign";
    this.confirmed.add(url);
    return "member";
  }

  /** Read and decode one member. Network and permission failures throw. */
  async read(url: string, signal?: AbortSignal): Promise<LogReadOutcome> {
    const containment = await this.contained(url, signal);
    if (containment === "gone") return { status: "gone" };
    if (containment === "foreign") {
      return { status: "invalid", error: new Error(`[y-solid] ${url} is not a member of the log`) };
    }
    let bytes: Uint8Array;
    let etag: string | null;
    try {
      const result = await this.storage.read(url, {
        accept: LOG_CONTENT_TYPE,
        maxBytes: this.maxUpdateBytes,
        ...(signal ? { signal } : {}),
      });
      etag = result.etag;
      bytes = await result.bytes();
    } catch (cause) {
      const code = errorCode(cause);
      if (code === "not-found") return { status: "gone" };
      if (code === "payload-too-large") {
        return {
          status: "invalid",
          error: new Error(
            `[y-solid] skipped oversized log member ${url}: ${toError(cause).message}`,
          ),
        };
      }
      throw cause;
    }
    const name = lastSegment(url);
    const decoded = decodeLogBody(bytes, name).find((candidate: DecodedLogBody) =>
      isDecodableUpdate(candidate.update),
    );
    if (!decoded) {
      return {
        status: "invalid",
        error: new Error(`[y-solid] skipped log member ${url}: not a Yjs update`),
      };
    }
    const recognised =
      decoded.kind !== "legacy" || (this.storage.protocol === "solid" && V1_NAME.test(name));
    return {
      status: "ok",
      item: { url, etag, ...decoded, recognised, bytes: bytes.byteLength },
    };
  }

  /** Append an update (`JYU1`). Returns the created URL. */
  append(update: Uint8Array, signal?: AbortSignal): Promise<string> {
    return this.create("update", update, signal);
  }

  /** Write a compaction snapshot (`JYS1`). Resolves only once the server confirms a new resource. */
  writeSnapshot(state: Uint8Array, signal?: AbortSignal): Promise<string> {
    return this.create("snapshot", state, signal);
  }

  private async create(
    kind: "update" | "snapshot",
    update: Uint8Array,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    // A taken name is astronomically unlikely (40 random bits per millisecond); retry once.
    for (let attempt = 0; ; attempt++) {
      const ms = this.clock();
      const random = this.random();
      try {
        const result = await this.storage.create(
          this.container,
          encodeLogBody(kind, update, ms, random),
          {
            contentType: LOG_CONTENT_TYPE,
            name: logName(kind, ms, random),
            ...(signal ? { signal } : {}),
          },
        );
        if (!result.created) {
          throw new Error(`[y-solid] ${kind} ${result.url} was not confirmed as a new resource`);
        }
        if ((await this.contained(result.url, signal)) !== "member") {
          throw new Error(`[y-solid] server placed a ${kind} outside the log: ${result.url}`);
        }
        return result.url;
      } catch (cause) {
        const code = errorCode(cause);
        if (attempt === 0 && (code === "conflict" || code === "precondition-failed")) continue;
        throw cause;
      }
    }
  }

  /** Delete a member only if it still has the ETag it was read with. */
  async remove(url: string, etag: string, signal?: AbortSignal): Promise<LogRemoveOutcome> {
    const containment = await this.contained(url, signal);
    if (containment === "gone") return "gone";
    if (containment === "foreign") {
      throw new Error(`[y-solid] refusing to delete non-member ${url}`);
    }
    try {
      await this.storage.delete(url, { ifMatch: etag, ...(signal ? { signal } : {}) });
      return "deleted";
    } catch (cause) {
      const code = errorCode(cause);
      if (code === "precondition-failed") return "changed";
      if (code === "not-found") return "gone";
      throw cause;
    }
  }
}
