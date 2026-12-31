// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Type-Index write path — make sure a set of `(forClass, container)` pairs is
 * registered, bootstrapping a private index when the profile has none (CSS
 * seeds none; DESIGN.md §9). Idempotent: existing registrations are left
 * untouched, so re-running an import never duplicates index entries.
 *
 * All RDF goes through the typed wrappers in `type-index.ts` — never inline
 * quads (house rule).
 */
import {
  assertWithinPodScope,
  isWithinPodScope,
  PodScopeError,
  refuseRedirects,
  snapshotFetchInput,
} from "@jeswr/guarded-fetch";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import { Agent } from "@solid/object";
import { DataFactory, Store } from "n3";
import { canonicalJeswrIri } from "../core/canonical-vocab.js";
import { requirePrivateDestination } from "../core/pod-writer-policy.js";
import type { MutationGuard, PodWriter } from "../core/types.js";
import { freshRdf } from "./rdf-read.js";
import { ResourceWriteError, writeResource } from "./resource.js";
import { writeStorageRdf } from "./storage-resource.js";
import {
  ADDRESS_BOOK,
  ProfileTypeIndexAnchor,
  TypeIndexDataset,
  TypeIndexDocument,
  TypeRegistration,
  typeIndexLinks,
} from "./type-index.js";

/** A registration the caller wants present: class → container. */
export interface DesiredRegistration {
  forClass: string;
  /** Container URL (must end in `/`). */
  container: string;
}

export interface EnsureRegistrationsResult {
  /** The index document the registrations live in. */
  indexUrl: string;
  /** How many registrations were newly added (0 = all already present). */
  added: number;
  /** True when a fresh private index was created and linked. */
  bootstrapped: boolean;
}

interface EnsureRegistrationsOptions {
  webId: string;
  /** Host-resolved document URL; legacy direct callers default to the WebID document. */
  profileDocumentUrl?: string;
  podRoot: string;
  registrations: DesiredRegistration[];
  fetchImpl?: typeof fetch;
  verifyPrivateDestination?: PodWriter["verifyPrivateDestination"];
  /** Storage-backed registration reuses the same document selection and validation. */
  storageFor?: (url: string) => StorageClient;
  signal?: AbortSignal;
  finishMutations?: boolean;
  guard?: MutationGuard;
}

/** How often registration starts again after somebody else changed the profile or the index. */
const ATTEMPTS = 5;
/** A conditional write refused because the document is no longer the one that was read. */
const isStale = (error: unknown) =>
  (error instanceof ResourceWriteError || error instanceof StorageError) && error.status === 412;

const PREFIXES = { solid: "http://www.w3.org/ns/solid/terms#" };

/**
 * Select exactly one profile-linked index (or bootstrap target) inside a storage that the profile
 * advertises, or inside `podRoot` when the profile advertises none.
 */
export function validatedTypeIndexTarget(webId: string, profile: DatasetCore, podRoot: string) {
  const links = typeIndexLinks(webId, profile);
  return scopedIndex(webId, profile, podRoot, links.privateIndex ?? links.publicIndex);
}

function scopedIndex(webId: string, profile: DatasetCore, podRoot: string, linked?: string) {
  const target = linked ?? new URL("settings/privateTypeIndex.ttl", podRoot).href;
  const named = [...new Agent(webId, profile, DataFactory).storageUrls];
  // Community Solid Server 8 makes profiles that name no storage. The host has opened this pod.
  const storageRoot = (named.length ? named : [podRoot]).find((root) =>
    isWithinPodScope(root, target, { allowRoot: false }),
  );
  if (!storageRoot) throw new PodScopeError("Type Index is outside every advertised storage root.");
  return {
    indexUrl: documentUrl(assertWithinPodScope(storageRoot, target, { allowRoot: false })),
    storageRoot,
  };
}

/**
 * Ensure every desired registration exists in the user's type index.
 *
 * Prefers the private index (imported account data is private by default);
 * falls back to the public one; bootstraps `settings/privateTypeIndex.ttl`
 * under the pod root — and links it from the profile — when neither exists.
 * Address books use only the private index, including the one linked from SolidOS preferences.
 *
 * Connector hosts supply the Pod transport explicitly. Only the profile document and
 * its selected index within an advertised storage (or `podRoot`, when the profile advertises
 * none) are accessible; redirects are refused.
 *
 * A profile or index that changes meanwhile (412) is read again, up to five times.
 */
export async function ensureTypeRegistrations(
  opts: EnsureRegistrationsOptions,
): Promise<EnsureRegistrationsResult> {
  for (let attempt = 1; ; attempt++)
    try {
      return await registerOnce(opts);
    } catch (error) {
      // The app that shows the import sets up the same profile and index, often in the same
      // second. Start again from what is stored now; nothing is ever written over it.
      if (!isStale(error) || attempt === ATTEMPTS) throw error;
    }
}

async function registerOnce(opts: EnsureRegistrationsOptions): Promise<EnsureRegistrationsResult> {
  const { webId, podRoot, registrations } = opts;
  const profileDocument = documentUrl(opts.profileDocumentUrl ?? webId);
  const profileUrl = new URL(profileDocument);
  if (
    !["http:", "https:"].includes(profileUrl.protocol) ||
    profileUrl.username ||
    profileUrl.password
  ) {
    throw new PodScopeError("Profile document must be an HTTP(S) URL without credentials.");
  }
  const readRdf = async (url: string, fetchImpl: typeof fetch) => {
    opts.signal?.throwIfAborted();
    return opts.storageFor
      ? opts.storageFor(url).readRdf(url, { signal: opts.signal })
      : freshRdf(url, fetchImpl);
  };
  const writeRdf = async (
    url: string,
    dataset: DatasetCore,
    options: Parameters<typeof writeResource>[2],
  ) => {
    opts.signal?.throwIfAborted();
    if (opts.storageFor) {
      await writeStorageRdf(
        opts.storageFor(url),
        url,
        dataset,
        options?.createOnly ? { ifNoneMatch: "*" } : { ifMatch: options?.etag ?? undefined },
        opts.signal,
        options?.prefixes ?? {},
        opts.finishMutations,
        opts.guard,
      );
    } else await writeResource(url, dataset, { ...options, guard: opts.guard });
  };
  const authenticatedFetch = refuseRedirects(opts.fetchImpl);
  const profileFetch = documentFetch(profileDocument, authenticatedFetch);

  // Read-modify-write: both reads MUST revalidate — a heuristically cached
  // copy would carry a stale ETag into If-Match (spurious 412 on the write).
  const profile = await readRdf(profileDocument, profileFetch);
  const privateOnly = registrations.some((r) => r.forClass === ADDRESS_BOOK);
  const profileAnchor = new ProfileTypeIndexAnchor(webId, profile.dataset, DataFactory);
  const prefs = privateOnly && profileAnchor.preferencesFile;
  let anchorDocument = profileDocument;
  let anchorFetch = profileFetch;
  let source = profile;
  if (prefs && !profileAnchor.privateIndex) {
    anchorDocument = documentUrl(assertWithinPodScope(podRoot, prefs, { allowRoot: false }));
    anchorFetch = documentFetch(anchorDocument, authenticatedFetch);
    source = await readRdf(anchorDocument, anchorFetch);
  }
  const anchor = new ProfileTypeIndexAnchor(webId, source.dataset, DataFactory);
  const linked = privateOnly ? anchor.privateIndex : (anchor.privateIndex ?? anchor.publicIndex);
  // The profile's trusted storage roots are independent of the import destination.
  const { indexUrl, storageRoot: indexStorage } = scopedIndex(
    webId,
    profile.dataset,
    podRoot,
    linked,
  );
  if (privateOnly) {
    const publicLinks = [...profileAnchor.publicIndexes, ...anchor.publicIndexes];
    if (
      indexUrl === profileDocument ||
      (prefs && indexUrl === documentUrl(prefs)) ||
      publicLinks.some((url) => documentUrl(url) === indexUrl)
    )
      throw new PodScopeError("Choose a private type index for contacts.");
    if (opts.verifyPrivateDestination)
      await requirePrivateDestination("contacts", opts, indexUrl, opts.guard);
  }
  // Bind index access to the one profile-linked document (or bootstrap target).
  // A valid Pod URL alone does not grant access to unrelated Pod documents.
  const indexFetch = documentFetch(indexUrl, authenticatedFetch);
  const fetchImpl: typeof fetch = (input, init) => {
    const snapshot = snapshotFetchInput(input, init, { forward: true, initSemantics: "direct" });
    assertWithinPodScope(indexStorage, snapshot.url, { allowRoot: false });
    return indexFetch(snapshot.input, snapshot.init);
  };

  if (!linked) await createIndexDocument(indexUrl, fetchImpl, writeRdf);
  const { dataset: indexDs, etag: indexEtag } = await readRdf(indexUrl, fetchImpl);
  if (
    privateOnly &&
    new TypeIndexDocument(indexUrl, indexDs, DataFactory).types.has(
      `${PREFIXES.solid}ListedDocument`,
    )
  )
    throw new PodScopeError("Choose a private type index for contacts.");
  if (!linked) {
    anchor.privateIndex = indexUrl;
    await writeRdf(anchorDocument, source.dataset, {
      etag: source.etag,
      fetchImpl: anchorFetch,
    });
  }

  const index = new TypeIndexDataset(indexDs, DataFactory);

  let added = 0;
  for (const registration of registrations) {
    const desired = { ...registration, forClass: canonicalJeswrIri(registration.forClass) };
    const locations = index.locate(desired.forClass);
    const add = (suffix: string) => {
      const base = `${indexUrl}#reg-${fragmentFor(desired)}${suffix}`;
      let id = base;
      let n = 0;
      while (indexDs.match(DataFactory.namedNode(id)).size) id = `${base}-${++n}`;
      const reg = new TypeRegistration(id, indexDs, DataFactory);
      reg.markRegistration();
      reg.forClass = desired.forClass;
      added++;
      return reg;
    };
    if (!locations.some((l) => l.container === desired.container))
      add("").instanceContainer = desired.container;
    if (desired.forClass === ADDRESS_BOOK) {
      // SolidOS returns the container itself. Its contact directory opens the book subject.
      const book = new URL("index.ttl#this", desired.container).href;
      if (!locations.some((l) => l.instance === book)) add("-book").instance = book;
    }
  }

  if (added > 0) {
    await writeRdf(indexUrl, indexDs, {
      etag: indexEtag,
      fetchImpl,
      prefixes: PREFIXES,
    });
  }
  return { indexUrl, added, bootstrapped: !linked };
}

/** Pin authenticated access to exactly one document, independently of its RDF subjects. */
function documentFetch(document: string, fetchImpl: typeof fetch): typeof fetch {
  return (input, init) => {
    const snapshot = snapshotFetchInput(input, init, { forward: true, initSemantics: "direct" });
    if (documentUrl(snapshot.url) !== document) {
      throw new PodScopeError("Type Index request is outside the selected document.");
    }
    return fetchImpl(snapshot.input, snapshot.init);
  };
}

/** Mint a fresh, empty private type index. Tolerates "already exists" (412). */
async function createIndexDocument(
  indexUrl: string,
  fetchImpl?: typeof fetch,
  write: (
    url: string,
    dataset: DatasetCore,
    options: Parameters<typeof writeResource>[2],
  ) => Promise<unknown> = writeResource,
): Promise<void> {
  const store = new Store();
  new TypeIndexDocument(indexUrl, store, DataFactory).markUnlistedIndex();
  try {
    await write(indexUrl, store, {
      createOnly: true,
      fetchImpl,
      prefixes: PREFIXES,
    });
  } catch (e) {
    // 412 under If-None-Match:* = the document already exists (e.g. created
    // out-of-band but never linked) — that is fine, we link and reuse it.
    if (isStale(e)) return;
    throw e;
  }
}

/** The profile *document* URL a WebID lives in (fragment stripped). */
function documentUrl(webId: string): string {
  const u = new URL(webId);
  u.hash = "";
  return u.toString();
}

/** Deterministic fragment for a registration (FNV-1a over class|container). */
function fragmentFor(reg: DesiredRegistration): string {
  const input = `${reg.forClass}|${reg.container}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
