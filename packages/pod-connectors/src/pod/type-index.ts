/**
 * Solid Type Index — read + (bootstrap) write, via typed `@rdfjs/wrapper`
 * subclasses (never inline quads). Closes the AGENTS.md §Writing-data
 * type-index deferral; the wrapper classes are the compile-verified ones from
 * the `solid-type-index` skill.
 *
 * The Type Index is the convention by which a pod owner advertises *where* a
 * given RDF class is stored, so independent apps discover each other's data.
 * CSS does not seed these files — so reads must tolerate their absence and the
 * app bootstraps them when missing (DESIGN.md §9).
 */

// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { isWithinPodRoot, refuseRedirects } from "@jeswr/guarded-fetch";
import { isAuxiliaryResource } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import {
  DatasetWrapper,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { Agent, WebIdDataset } from "@solid/object";
import { DataFactory } from "n3";
import { canonicalJeswrIri } from "../core/canonical-vocab.js";
import { freshRdf } from "./rdf-read.js";

const SOLID = "http://www.w3.org/ns/solid/terms#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

/** One `solid:TypeRegistration` entry in a type-index document. */
export class TypeRegistration extends TermWrapper {
  /** The RDF class this entry indexes (an IRI). */
  get forClass(): string | undefined {
    const iri = OptionalFrom.subjectPredicate(this, `${SOLID}forClass`, NamedNodeAs.string);
    return iri === undefined ? undefined : canonicalJeswrIri(iri);
  }
  set forClass(v: string | undefined) {
    OptionalAs.object(
      this,
      `${SOLID}forClass`,
      v === undefined ? undefined : canonicalJeswrIri(v),
      NamedNodeFrom.string,
    );
  }

  /** A single resource holding instances of `forClass`. */
  get instance(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}instance`, NamedNodeAs.string);
  }
  set instance(v: string | undefined) {
    OptionalAs.object(this, `${SOLID}instance`, v, NamedNodeFrom.string);
  }

  /** A container listing instances of `forClass`. */
  get instanceContainer(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}instanceContainer`, NamedNodeAs.string);
  }
  set instanceContainer(v: string | undefined) {
    OptionalAs.object(this, `${SOLID}instanceContainer`, v, NamedNodeFrom.string);
  }

  /** Read each valid address without throwing away siblings of malformed values. */
  private iris(predicate: string) {
    return [...SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself)]
      .filter((term) => term.termType === "NamedNode")
      .map((term) => term.value);
  }

  *locations(): Iterable<
    { forClass: string; instance: string } | { forClass: string; container: string }
  > {
    const types = this.iris(`${RDF}type`);
    const typed = types.includes(`${SOLID}TypeRegistration`);
    // SolidOS's Sharing checkbox writes just forClass + instance, without a type.
    if (!typed && types.length) return;
    const instances = this.iris(`${SOLID}instance`);
    const containers = typed ? this.iris(`${SOLID}instanceContainer`) : [];
    for (const iri of this.iris(`${SOLID}forClass`)) {
      const forClass = canonicalJeswrIri(iri);
      for (const instance of instances) yield { forClass, instance };
      for (const container of containers) yield { forClass, container };
    }
  }

  /** Stamp the entry as a TypeRegistration (call once when minting). */
  markRegistration(): void {
    this.types.add(`${SOLID}TypeRegistration`);
  }

  /** Live set of `rdf:type` IRIs. */
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, `${RDF}type`, NamedNodeAs.string, NamedNodeFrom.string);
  }
}

/** A located registration: where data for a class lives. */
export interface RegisteredLocation {
  forClass: string;
  /** A single resource (`solid:instance`), if that form was used. */
  instance?: string;
  /** A container to list (`solid:instanceContainer`), if that form was used. */
  container?: string;
}

/** A type-index document, wrapped whole. */
export class TypeIndexDataset extends DatasetWrapper {
  /** Every `solid:TypeRegistration` subject in the document. */
  get registrations(): Iterable<TypeRegistration> {
    return this.instancesOf(`${SOLID}TypeRegistration`, TypeRegistration);
  }

  /** Keep the original subject so a manager can distinguish duplicates. */
  *entries() {
    const seen = new Set<string>();
    for (const reg of this.subjectsOf(`${SOLID}forClass`, TypeRegistration)) {
      const key = `${reg.termType}:${reg.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const location of reg.locations()) yield { reg, location };
    }
  }

  /** All registered locations across every class. */
  all(): RegisteredLocation[] {
    return [...this.entries()].map(({ location }) => location);
  }

  /** Find the location(s) registered for a class IRI. */
  locate(classIri: string): RegisteredLocation[] {
    return this.all().filter((l) => l.forClass === canonicalJeswrIri(classIri));
  }
}

/**
 * The two type indexes advertised on a WebID profile. Either may be absent
 * (CSS does not seed them).
 */
export interface TypeIndexLinks {
  publicIndex?: string;
  privateIndex?: string;
}

/** Read both `solid:*TypeIndex` links off the WebID subject of a profile dataset. */
export function typeIndexLinks(
  webId: string,
  profile: import("@rdfjs/types").DatasetCore,
): TypeIndexLinks {
  const subject = new ProfileTypeIndexAnchor(webId, profile, DataFactory);
  return { publicIndex: subject.publicIndex, privateIndex: subject.privateIndex };
}

/**
 * The WebID subject's type-index links, readable AND writable — the write side
 * exists solely so the app can bootstrap a missing index (DESIGN.md §9). This
 * is the narrowest possible profile mutation: one `solid:privateTypeIndex`
 * link; the app never takes blanket write access to profile documents.
 */
export class ProfileTypeIndexAnchor extends TermWrapper {
  get seeAlso(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      "http://www.w3.org/2000/01/rdf-schema#seeAlso",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get preferencesFiles(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      "http://www.w3.org/ns/pim/space#preferencesFile",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get publicIndexes(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${SOLID}publicTypeIndex`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get privateIndexes(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${SOLID}privateTypeIndex`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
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
  /** Live set of `rdf:type` IRIs on the document subject. */
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, `${RDF}type`, NamedNodeAs.string, NamedNodeFrom.string);
  }
  /** Stamp the document as a private (unlisted) type index. */
  markUnlistedIndex(): void {
    this.types.add(`${SOLID}TypeIndex`);
    this.types.add(`${SOLID}UnlistedDocument`);
  }
}

/**
 * Fetch and parse a type-index document into a {@link TypeIndexDataset}.
 *
 * @param indexUrl - the index document URL.
 * @param fetchImpl - test-only fetch override. **Omit in production paths** so
 *   the auth-patched global runs (AGENTS.md §Reading data). A `404`/missing
 *   index resolves to `undefined` (convention, not enforcement); other errors
 *   propagate as `RdfFetchError`.
 */
export async function readTypeIndex(
  indexUrl: string,
  fetchImpl?: typeof fetch,
): Promise<TypeIndexDataset | undefined> {
  const dataset = await readDocument(indexUrl, fetchImpl);
  return dataset && new TypeIndexDataset(dataset, DataFactory);
}

async function readDocument(url: string, fetchImpl?: typeof fetch) {
  try {
    return (await freshRdf(url, refuseRedirects(fetchImpl))).dataset;
  } catch (e) {
    if (e instanceof RdfFetchError && [401, 403, 404].includes(Number(e.status))) {
      // Absent or unreadable index — treat as "no registrations here", never
      // as "definitely empty" for write paths (TBL's caveat in the skill).
      return undefined;
    }
    throw e;
  }
}

/**
 * Read links from the card, linked profile documents and preferences. Only the
 * original WebID document may establish storage roots. On a bare CSS card we
 * limit reads to its own path prefix. This does not identify a writable storage.
 */
export async function discoverIndexDocuments(
  webId: string,
  profile: DatasetCore,
  fetchImpl?: typeof fetch,
) {
  const roots = [...new Agent(webId, profile, DataFactory).storageUrls];
  if (!roots.length)
    roots.push(
      new URL(new URL(webId).pathname.endsWith("/profile/card") ? "../" : ".", webId).href,
    );
  const visited = new Set([webId.replace(/#.*/, "")]);
  const listed = new Set<string>();
  const privateLinks = new Set<string>();
  const checked = (iri: string) => {
    const url = iri.replace(/#.*/, "");
    if (url.endsWith("/") || url.includes("?") || isAuxiliaryResource(url)) return;
    return roots.some((root) => isWithinPodRoot(root, url, { allowRoot: false })) ? url : undefined;
  };
  const collect = (links: Iterable<string>, target: Set<string>) => {
    for (const link of links) {
      const url = checked(link);
      if (url) target.add(url);
    }
  };
  // Bound the walk and keep documents separate. A linked file never changes the card.
  const pending = [{ dataset: profile, depth: 0, preferences: false }];
  for (const { dataset, depth, preferences } of pending) {
    const anchor = new ProfileTypeIndexAnchor(webId, dataset, DataFactory);
    collect(anchor.publicIndexes, listed);
    collect(anchor.privateIndexes, privateLinks);
    if (preferences) continue;
    for (const [links, prefs] of [
      [anchor.preferencesFiles, true],
      [anchor.seeAlso, false],
    ] as const) {
      for (const link of links) {
        const url = checked(link);
        if (!url || visited.has(url) || visited.size >= 16 || (!prefs && depth >= 2)) continue;
        visited.add(url);
        const next = await readDocument(url, fetchImpl);
        if (next) pending.push({ dataset: next, depth: depth + 1, preferences: prefs });
      }
    }
  }
  const publicIndexes = [...listed].filter((url) => !visited.has(url));
  const privateIndexes = [...privateLinks].filter((url) => !visited.has(url) && !listed.has(url));
  const documents = [
    ...publicIndexes.map((url) => ({ url, kind: "public" as const })),
    ...privateIndexes.map((url) => ({ url, kind: "private" as const })),
  ];
  return {
    links: { publicIndex: publicIndexes[0], privateIndex: privateIndexes[0] },
    documents,
    inScope: (iri: string) =>
      roots.some((root) => isWithinPodRoot(root, iri)) && !isAuxiliaryResource(iri),
  };
}

/**
 * The full discovery result: every registered location found across the public
 * and (when readable) private type indexes.
 */
export interface DiscoveredRegistrations {
  links: TypeIndexLinks;
  /** Whether at least one index document existed and was read. */
  hadIndex: boolean;
  locations: RegisteredLocation[];
}

/**
 * Read a WebID profile's type indexes and return every registered location.
 *
 * The profile dataset must already be fetched (it carries the index links).
 * Reads the public index unauthenticated-friendly and the private index too
 * (it is auth-gated; the patched global handles the 401→login upgrade).
 *
 * @param fetchImpl - test-only override; omit in production.
 */
export async function discoverRegistrations(
  webId: string,
  profile: import("@rdfjs/types").DatasetCore,
  fetchImpl?: typeof fetch,
): Promise<DiscoveredRegistrations> {
  const { links, documents, inScope } = await discoverIndexDocuments(webId, profile, fetchImpl);
  const locations = new Map<string, RegisteredLocation>();
  let hadIndex = false;
  for (const { url } of documents) {
    const index = await readTypeIndex(url, fetchImpl);
    if (!index) continue;
    hadIndex = true;
    for (const { location } of index.entries()) {
      if (inScope("instance" in location ? location.instance : location.container))
        locations.set(JSON.stringify(location), location);
    }
  }
  return { links, hadIndex, locations: [...locations.values()] };
}

/** Re-export so callers can fetch a profile without importing fetch-rdf directly. */
export { WebIdDataset };
