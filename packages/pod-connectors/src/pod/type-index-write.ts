// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * Type-Index write path — make sure a set of `(forClass, container)` pairs is
 * registered, bootstrapping a private index when the profile has none (CSS
 * seeds none; DESIGN.md §9). Idempotent: existing registrations are left
 * untouched, so re-running an import never duplicates index entries.
 *
 * All RDF goes through the typed wrappers in `type-index.ts` — never inline
 * quads (house rule).
 */
import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  isWithinPodScope,
  PodScopeError,
  refuseRedirects,
  snapshotFetchInput,
} from "@jeswr/guarded-fetch";
import { isAuxiliaryResource, type StorageClient, StorageError } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import { Agent } from "@solid/object";
import { DataFactory, Store } from "n3";
import { canonicalJeswrIri } from "../core/canonical-vocab.js";
import { requirePrivateDestination, strongEtag } from "../core/pod-writer-policy.js";
import type { MutationGuard, PodWriter } from "../core/types.js";
import { freshRdf } from "./rdf-read.js";
import { ResourceWriteError, writeResource } from "./resource.js";
import { writeStorageRdf } from "./storage-resource.js";
import {
  ProfileTypeIndexAnchor,
  TypeIndexDataset,
  TypeIndexDocument,
  TypeRegistration,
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
  /** Storage-backed registration reuses the same document selection and validation. */
  storageFor?: (url: string) => StorageClient;
  signal?: AbortSignal;
  finishMutations?: boolean;
  verifyPrivateDestination?: PodWriter["verifyPrivateDestination"];
  guard?: MutationGuard;
}

/** How often registration starts again after somebody else changed the profile or the index. */
const ATTEMPTS = 5;
/** A conditional write refused because the document is no longer the one that was read. */
const isStale = (error: unknown) =>
  (error instanceof ResourceWriteError || error instanceof StorageError) && error.status === 412;

const PUBLIC_READ = /\bpublic\s*=\s*"[^"]*\bread\b/i;
const PREFIXES = { solid: "http://www.w3.org/ns/solid/terms#" };

function singleDocument(links: Iterable<string>) {
  const urls = new Set([...links].map(documentUrl));
  if (urls.size > 1) throw new PodScopeError("The profile names more than one document.");
  return [...urls][0];
}

/** The CLI may grant access to exactly this document outside the import storage. */
export function validatedTypeIndexTarget(webId: string, profile: DatasetCore, podRoot: string) {
  const owner = new ProfileTypeIndexAnchor(webId, profile, DataFactory);
  const target =
    singleDocument(owner.privateIndexes) ?? new URL("settings/privateTypeIndex.ttl", podRoot).href;
  return privateDocument(webId, profile, podRoot, target);
}

function privateDocument(webId: string, profile: DatasetCore, podRoot: string, target: string) {
  if (isAuxiliaryResource(target) || target.endsWith("/") || target.includes("?"))
    throw new PodScopeError("Expected a private document.");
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
 * Use the private link in preferences or a legacy profile link. Never register
 * imported records in a public index, even if it is the only one on the card.
 *
 * Connector hosts supply the Pod transport explicitly. Preferences and the index
 * must lie in an advertised storage (or `podRoot` when none is advertised).
 * Redirects are refused.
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
    for (const quad of dataset) {
      if (quad.graph.termType !== "DefaultGraph")
        throw new TypeError("Turtle cannot carry named graphs.");
    }
    if (url !== profileDocument && opts.verifyPrivateDestination) {
      await requirePrivateDestination("type-index", opts, url, opts.guard);
      opts.signal?.throwIfAborted();
    }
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
    } else {
      if (!options?.createOnly) strongEtag(options?.etag, "profile", url);
      await writeResource(url, dataset, { ...options, guard: opts.guard });
    }
  };
  const authenticatedFetch = refuseRedirects(opts.fetchImpl);
  const profileFetch = documentFetch(profileDocument, authenticatedFetch);

  // Read-modify-write: both reads MUST revalidate — a heuristically cached
  // copy would carry a stale ETag into If-Match (spurious 412 on the write).
  const { dataset: profileDs, etag: profileEtag } = await readRdf(profileDocument, profileFetch);
  const owner = new ProfileTypeIndexAnchor(webId, profileDs, DataFactory);
  const legacy = singleDocument(owner.privateIndexes);
  const preferencesUrl = singleDocument(owner.preferencesFiles);
  const listed = new Set([...owner.publicIndexes].map(documentUrl));
  listed.add(profileDocument);
  const readIfPresent = async (url: string, transport: typeof fetch) => {
    try {
      return await readRdf(url, transport);
    } catch (error) {
      if ((error instanceof RdfFetchError || error instanceof StorageError) && error.status === 404)
        return undefined;
      throw error;
    }
  };

  // SolidOS puts the public link on the card and both links in the preferences file.
  // Never use that file to establish a new storage root.
  let host = {
    url: profileDocument,
    dataset: profileDs,
    etag: profileEtag,
    fetch: profileFetch,
    missing: false,
  };
  if (preferencesUrl) {
    privateDocument(webId, profileDs, podRoot, preferencesUrl);
    if (listed.has(preferencesUrl)) throw new PodScopeError("Preferences must be private.");
    const fetch = documentFetch(preferencesUrl, authenticatedFetch);
    const prefs = await readIfPresent(preferencesUrl, fetch);
    if (prefs && "headers" in prefs && PUBLIC_READ.test(prefs.headers.get("wac-allow") ?? ""))
      throw new PodScopeError("Preferences must be private.");
    host = {
      url: preferencesUrl,
      dataset: prefs?.dataset ?? new Store(),
      etag: prefs?.etag ?? null,
      fetch,
      missing: !prefs,
    };
    listed.add(preferencesUrl);
  }
  const anchor = new ProfileTypeIndexAnchor(webId, host.dataset, DataFactory);
  for (const url of anchor.publicIndexes) listed.add(documentUrl(url));
  const linked = singleDocument(anchor.privateIndexes);
  if (legacy && linked && legacy !== linked)
    throw new PodScopeError("The profile and preferences name different private indexes.");
  const { indexUrl, storageRoot: indexStorage } = linked
    ? privateDocument(webId, profileDs, podRoot, linked)
    : validatedTypeIndexTarget(webId, profileDs, podRoot);
  if (listed.has(indexUrl))
    throw new PodScopeError("The private index must be a separate document.");
  // Bind index access to the one profile-linked document (or bootstrap target).
  // A valid Pod URL alone does not grant access to unrelated Pod documents.
  const indexFetch = documentFetch(indexUrl, authenticatedFetch);
  const fetchImpl: typeof fetch = (input, init) => {
    const snapshot = snapshotFetchInput(input, init, { forward: true, initSemantics: "direct" });
    assertWithinPodScope(indexStorage, snapshot.url, { allowRoot: false });
    return indexFetch(snapshot.input, snapshot.init);
  };

  let existing = linked || legacy ? await readIfPresent(indexUrl, fetchImpl) : undefined;
  const bootstrapped = !existing;
  if (!existing) {
    await createIndexDocument(indexUrl, fetchImpl, writeRdf);
    existing = await readRdf(indexUrl, fetchImpl);
  }
  const { dataset: indexDs, etag: indexEtag } = existing;
  if (
    ("headers" in existing && PUBLIC_READ.test(existing.headers.get("wac-allow") ?? "")) ||
    new TypeIndexDocument(indexUrl, indexDs, DataFactory).types.has(
      `${PREFIXES.solid}ListedDocument`,
    )
  )
    throw new PodScopeError("The private index is listed publicly.");
  if (!linked) {
    anchor.privateIndex = indexUrl;
    await writeRdf(host.url, host.dataset, {
      etag: host.etag,
      createOnly: host.missing,
      fetchImpl: host.fetch,
    });
  }
  const index = new TypeIndexDataset(indexDs, DataFactory);

  let added = 0;
  for (const registration of registrations) {
    const desired = { ...registration, forClass: canonicalJeswrIri(registration.forClass) };
    const exists = index.locate(desired.forClass).some((l) => l.container === desired.container);
    if (exists) continue;
    const base = `${indexUrl}#reg-${fragmentFor(desired)}`;
    let subject = base;
    for (let n = 1; indexDs.match(DataFactory.namedNode(subject)).size; n++)
      subject = `${base}-${n}`;
    const reg = new TypeRegistration(subject, indexDs, DataFactory);
    reg.markRegistration();
    reg.forClass = desired.forClass;
    reg.instanceContainer = desired.container;
    added += 1;
  }

  if (added > 0) {
    await writeRdf(indexUrl, indexDs, {
      etag: indexEtag,
      fetchImpl,
      prefixes: PREFIXES,
    });
  }
  return { indexUrl, added, bootstrapped };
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
