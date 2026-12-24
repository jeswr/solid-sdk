// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { Features } from "@jeswr/storage-capabilities";
import type { CreateOptions, StorageClient } from "@jeswr/storage-client";

/** Exactly one location is required for registration and unregistration. */
export interface TypeLocation {
  container?: string;
  instance?: string;
}

/** Solid defaults to the private index. */
export interface RegistrationOptions {
  index?: "private" | "public";
  /** Cancels the registration (including its conflict retries); never extends the 30 s limit. */
  signal?: AbortSignal;
}

/** Options shared by the read-only Type Index methods. */
export interface TypeIndexReadOptions {
  /** Cancels the request chain; rejects with a non-retryable `network` StorageError. */
  signal?: AbortSignal;
}

/** Spread into storage.create options to declare an LWS resource's class. */
export interface TypeHint {
  links: NonNullable<CreateOptions["links"]>;
}

/** Inputs belong to one selected storage/account. */
export interface TypeIndexOptions {
  storage: StorageClient;
  features: Features;
  profile: string;
  /**
   * The same guarded authenticated transport used by storage. Required for LWS QUERY, which
   * StorageClient does not expose. On Solid, a new private document's `WAC-Allow` header is read
   * through it: one that lets everyone read is taken away again. There is no global-fetch fallback.
   */
  fetch?: typeof fetch;
  /**
   * A transport that never signs in. Solid only: a new private document is asked for through it
   * while it holds nothing yet, which settles on every server whether everyone can read it. A list
   * and preferences that are there already are asked for before anything private is added. Nothing
   * is added when one of them is open to everyone, or when the answer does not settle it.
   */
  publicFetch?: typeof fetch;
  /**
   * Whether something newly created in `container` could be reached by the signed-in person alone,
   * who also controls the container. Solid only, and asked only where neither the root nor its
   * access document came with a report of the session's own access, as on Community Solid Server
   * with ACP: without it, a pod there that has no index yet cannot be given one. `document` is the
   * private document about to be created: access rules may already wait for it under its name.
   *
   * Answer from the access documents with `@jeswr/pod-access`: `true` only when
   * `checkOwnerOnlyAuto({ …, url: container, forNewMember: true })` finds the container private
   * and, given a `document`, `checkPresetAccess({ …, url: document, acpDialect: "detect" })`
   * passes. Anything else creates nothing; what it throws, `register` rejects with. The answer is
   * as good as those checks: rules the server's operator set above the pod can escape them.
   */
  ownerOnlyInside?: (container: string, signal: AbortSignal, document?: string) => Promise<boolean>;
}

/**
 * Which document or service asserted a registration. This is provenance only, never authorization.
 * - `"private"`: a Solid index linked by `solid:privateTypeIndex` (from the preferences document, or
 *   directly from the profile by older clients). Unlisted, NOT access-controlled by this package.
 * - `"public"`: a Solid index linked by `solid:publicTypeIndex` from the profile.
 * - `"lws-search"`: the LWS TypeSearchService. The server asserts the resource's types; it makes no
 *   private/public distinction, so this value says nothing about visibility.
 */
export type TypeSource = "private" | "public" | "lws-search";

/** Restrict discovery. Excluded documents and services are never requested. */
export interface FindOptions extends TypeIndexReadOptions {
  /**
   * Default: every source. `[]` returns nothing without any request. Unknown values, sparse
   * arrays, non-plain options and unknown option keys throw `TypeError` before any I/O. `signal`
   * (from {@link TypeIndexReadOptions}) is an accepted key.
   */
  sources?: readonly TypeSource[];
}

/** One registration location and the source that asserted it. */
export interface FoundRegistration {
  /** Instance or instance-container URL, validated to lie inside the selected storage. */
  location: string;
  source: TypeSource;
}

/** Discovery hints do not grant access to the returned resources. */
export interface TypeIndex {
  /**
   * Both instances and instance containers, de-duplicated by location across sources (use
   * {@link TypeIndex.findRegistrations} when the source matters). Order: private documents (legacy
   * direct profile pointers, then preferences pointers), then public; within a document the order is
   * unspecified but stable. LWS results keep server order.
   */
  find(classIri: string, options?: FindOptions): Promise<string[]>;
  /** One read of each Solid document, or one batched LWS query plus its pages. */
  findAll(classes: string[], options?: FindOptions): Promise<Map<string, string[]>>;
  /**
   * Like `find`, but one entry per (source, location): the same location asserted by both indexes
   * is returned twice, never merged. Ordering is as for `find`.
   */
  findRegistrations(classIri: string, options?: FindOptions): Promise<FoundRegistration[]>;
  /** Like `findAll`, with sources; one entry per (source, location) for each class. */
  findAllRegistrations(
    classes: string[],
    options?: FindOptions,
  ): Promise<Map<string, FoundRegistration[]>>;
  /** Idempotent Solid registration; LWS returns a creation hint without I/O. */
  register(
    classIri: string,
    location: TypeLocation,
    options?: RegistrationOptions,
  ): Promise<TypeHint | undefined>;
  /** Remove this exact registration on Solid; no-op on server-managed LWS. */
  unregister(
    classIri: string,
    location: TypeLocation,
    options?: RegistrationOptions,
  ): Promise<void>;
  /** Enumerate server-advertised types through LWS TypeIndexService. */
  listClasses(options?: TypeIndexReadOptions): Promise<string[]>;
}
