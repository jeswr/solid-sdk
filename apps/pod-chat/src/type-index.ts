// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
/**
 * Solid Type Index — read + bootstrap-write, via typed `@rdfjs/wrapper`
 * subclasses (never inline quads). The Type Index is how a pod owner advertises
 * *where* a given RDF class is stored, so independent apps discover each other's
 * data; Pod Chat registers its `pc:ChatRoom` container so the chat rooms also
 * surface in a Pod Manager's "My data".
 *
 * CSS does not seed these files, so reads tolerate their absence and the app
 * bootstraps a private index when missing.
 */

import { RdfFetchError } from "@jeswr/fetch-rdf";
import { canonicalize, termsEqual } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import {
  DatasetWrapper,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { PodChatError, ResourceWriteError, TypeIndexNotPrivateError } from "./errors.js";
import { readRdf, writeRdf } from "./rdf-io.js";
import { NS, RDF_TYPE } from "./vocab.js";

const SOLID = NS.SOLID;

/** One `solid:TypeRegistration` entry in a type-index document. */
export class TypeRegistration extends TermWrapper {
  get forClass(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}forClass`, NamedNodeAs.string);
  }
  set forClass(v: string | undefined) {
    OptionalAs.object(
      this,
      `${SOLID}forClass`,
      v === undefined ? undefined : canonicalize(v),
      NamedNodeFrom.string,
    );
  }
  get instance(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}instance`, NamedNodeAs.string);
  }
  set instance(v: string | undefined) {
    OptionalAs.object(this, `${SOLID}instance`, v, NamedNodeFrom.string);
  }
  get instanceContainer(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}instanceContainer`, NamedNodeAs.string);
  }
  set instanceContainer(v: string | undefined) {
    OptionalAs.object(this, `${SOLID}instanceContainer`, v, NamedNodeFrom.string);
  }
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  markRegistration(): void {
    this.types.add(`${SOLID}TypeRegistration`);
  }
}

/** A located registration: where data for a class lives. */
export interface RegisteredLocation {
  forClass: string;
  instance?: string;
  container?: string;
}

/** A type-index document, wrapped whole. */
export class TypeIndexDataset extends DatasetWrapper {
  get registrations(): Iterable<TypeRegistration> {
    return this.instancesOf(`${SOLID}TypeRegistration`, TypeRegistration);
  }
  all(): RegisteredLocation[] {
    const out: RegisteredLocation[] = [];
    for (const reg of this.registrations) {
      const forClass = reg.forClass;
      if (!forClass) continue;
      out.push({ forClass, instance: reg.instance, container: reg.instanceContainer });
    }
    return out;
  }
  locate(classIri: string): RegisteredLocation[] {
    return this.all().filter((l) => termsEqual(l.forClass, classIri));
  }
}

/** The two type-index links advertised on a WebID profile (either may be absent). */
export interface TypeIndexLinks {
  publicIndex?: string;
  privateIndex?: string;
}

/** The WebID subject's type-index links, readable AND (privateIndex) writable. */
export class ProfileTypeIndexAnchor extends TermWrapper {
  get publicIndex(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}publicTypeIndex`, NamedNodeAs.string);
  }
  get privateIndex(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}privateTypeIndex`, NamedNodeAs.string);
  }
  set privateIndex(v: string | undefined) {
    OptionalAs.object(this, `${SOLID}privateTypeIndex`, v, NamedNodeFrom.string);
  }
}

/** The type-index document's own subject — used when minting a fresh index. */
export class TypeIndexDocument extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  markUnlistedIndex(): void {
    this.types.add(`${SOLID}TypeIndex`);
    this.types.add(`${SOLID}UnlistedDocument`);
  }
}

/** Read both `solid:*TypeIndex` links off the WebID subject of a profile dataset. */
export function typeIndexLinks(webId: string, profile: DatasetCore): TypeIndexLinks {
  const subject = new ProfileTypeIndexAnchor(webId, profile, DataFactory);
  return { publicIndex: subject.publicIndex, privateIndex: subject.privateIndex };
}

/** A registration the caller wants present: class → container. */
export interface DesiredRegistration {
  forClass: string;
  /** Container URL (must end in `/`). */
  container: string;
}

/** Result of {@link ensureTypeRegistrations}. */
export interface EnsureRegistrationsResult {
  /** The index document the registrations live in. */
  indexUrl: string;
  /** How many registrations were newly added (0 = all already present). */
  added: number;
  /** True when a fresh private index was created and linked. */
  bootstrapped: boolean;
}

const INDEX_PREFIXES = { solid: SOLID };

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

/** Mint a fresh, empty private type index. Tolerates "already exists" (412). */
async function createIndexDocument(indexUrl: string, fetchImpl?: typeof fetch): Promise<void> {
  const store = new Store();
  new TypeIndexDocument(indexUrl, store, DataFactory).markUnlistedIndex();
  try {
    await writeRdf(indexUrl, store, {
      createOnly: true,
      fetchImpl,
      prefixes: INDEX_PREFIXES,
    });
  } catch (e) {
    // 412 under If-None-Match:* = the document already exists — fine, link + reuse.
    if (e instanceof ResourceWriteError && e.status === 412) return;
    throw e;
  }
}

/**
 * Ensure every desired registration exists in the user's type index.
 *
 * Uses the PRIVATE index only: chat rooms are private data, and registering
 * their container in a public index would publish where they are. When the
 * profile links no private index it bootstraps
 * `settings/privateTypeIndex.ttl` under the pod root and links it from the
 * profile. That link is a write to the profile document, which is only
 * possible when the WebID lives inside the pod: for a WebID hosted elsewhere
 * the call rejects with a {@link PodChatError} BEFORE creating anything, so no
 * unlinked index document is left behind. Idempotent: existing registrations
 * are left untouched.
 *
 * An "unlisted" index is not access-controlled by being unlisted. So before it is linked from the
 * profile or given registrations, `verifyOwnerOnly` must show it to be the owner's alone; a
 * refusal or a failure to tell rejects with {@link TypeIndexNotPrivateError} and records nothing.
 *
 * @param fetchImpl - pod-auth's `auth.fetch` for authenticated pod access; defaults to public global fetch.
 */
export async function ensureTypeRegistrations(opts: {
  webId: string;
  podRoot: string;
  registrations: DesiredRegistration[];
  /** Resolves true only when the URL's effective access is shown to be the owner's alone. */
  verifyOwnerOnly: (url: string) => Promise<boolean>;
  fetchImpl?: typeof fetch;
}): Promise<EnsureRegistrationsResult> {
  const { webId, podRoot, registrations, fetchImpl, verifyOwnerOnly } = opts;
  const assertPrivate = async (url: string) => {
    let cause: unknown;
    const shown = await verifyOwnerOnly(url).catch((error: unknown) => {
      cause = error;
      return false;
    });
    if (shown !== true) throw new TypeIndexNotPrivateError(url, { cause });
  };

  const { dataset: profileDs, etag: profileEtag } = await readRdf(webId, fetchImpl);
  const links = typeIndexLinks(webId, profileDs);
  // Never `?? links.publicIndex`: that would advertise a private container publicly.
  let indexUrl = links.privateIndex;
  let bootstrapped = false;

  // Read the advertised index. An advertised-but-missing index (404/410 — a
  // stale or half-created profile) is recoverable: fall through to bootstrapping
  // a fresh private index rather than propagating the 404 and breaking setup.
  let indexDs: DatasetCore | undefined;
  let indexEtag: string | null = null;
  if (indexUrl) {
    try {
      ({ dataset: indexDs, etag: indexEtag } = await readRdf(indexUrl, fetchImpl));
    } catch (e) {
      if (e instanceof RdfFetchError && (e.status === 404 || e.status === 410)) {
        indexUrl = undefined; // advertised link dangles → bootstrap below
      } else {
        throw e;
      }
    }
  }

  if (!indexUrl) {
    // Linking the new index means writing the profile document. The session's credentials
    // reach only the pod, so check first instead of creating an index nothing will link.
    const root = podRoot.endsWith("/") ? podRoot : `${podRoot}/`;
    if (!documentUrl(webId).startsWith(root)) {
      throw new PodChatError(
        "Your WebID profile is outside this pod, so Chat cannot link a private Type Index from it. Add a solid:privateTypeIndex link to your profile, then try again.",
      );
    }
    indexUrl = new URL("settings/privateTypeIndex.ttl", podRoot).toString();
    await createIndexDocument(indexUrl, fetchImpl);
    await assertPrivate(indexUrl);
    const anchor = new ProfileTypeIndexAnchor(webId, profileDs, DataFactory);
    anchor.privateIndex = indexUrl;
    await writeRdf(documentUrl(webId), profileDs, { etag: profileEtag, fetchImpl });
    bootstrapped = true;
    ({ dataset: indexDs, etag: indexEtag } = await readRdf(indexUrl, fetchImpl));
  }

  // After the read-or-bootstrap above, the index dataset is always present.
  const dataset = indexDs as DatasetCore;
  const index = new TypeIndexDataset(dataset, DataFactory);

  let added = 0;
  for (const desired of registrations) {
    const exists = index.locate(desired.forClass).some((l) => l.container === desired.container);
    if (exists) continue;
    const reg = new TypeRegistration(
      `${indexUrl}#reg-${fragmentFor(desired)}`,
      dataset,
      DataFactory,
    );
    reg.markRegistration();
    reg.forClass = desired.forClass;
    reg.instanceContainer = desired.container;
    added += 1;
  }

  if (added > 0) {
    if (!bootstrapped) await assertPrivate(indexUrl);
    await writeRdf(indexUrl, dataset, { etag: indexEtag, fetchImpl, prefixes: INDEX_PREFIXES });
  }
  return { indexUrl, added, bootstrapped };
}

/**
 * Read a WebID profile's type indexes and return every registered location.
 * The profile dataset must already be fetched (it carries the index links).
 * A missing/unreadable index (404/403) contributes nothing rather than failing.
 */
export async function discoverRegistrations(
  webId: string,
  profile: DatasetCore,
  fetchImpl?: typeof fetch,
): Promise<RegisteredLocation[]> {
  const links = typeIndexLinks(webId, profile);
  const urls = [links.publicIndex, links.privateIndex].filter((u): u is string => Boolean(u));
  const out: RegisteredLocation[] = [];
  for (const url of urls) {
    try {
      const { dataset } = await readRdf(url, fetchImpl);
      out.push(...new TypeIndexDataset(dataset, DataFactory).all());
    } catch (e) {
      if (e instanceof RdfFetchError && (e.status === 404 || e.status === 403)) continue;
      throw e;
    }
  }
  return out;
}
