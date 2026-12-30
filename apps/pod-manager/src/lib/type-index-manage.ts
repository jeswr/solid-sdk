// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * Type-Index management — the read+write model behind the management UI.
 *
 * `type-index.ts` reads registrations and `type-index-write.ts` bootstraps
 * container registrations for the first-party apps. This module is the
 * **user-facing manager**: enumerate every registration across the public and
 * private indexes (tagged with which index + which registration subject it came
 * from, so the UI can target a removal), add an arbitrary registration, and
 * remove one — a SolidOS capability (view/register/repair the type index).
 *
 * All RDF goes through the typed wrappers in `type-index.ts`; writes are
 * read-modify-write with conditional `If-Match` (preserve the rest of the index,
 * fail-closed on a concurrent edit).
 */
import { canonicalJeswrIri } from "@jeswr/pod-connectors/core/canonical-vocab";
import { isStrongEtag } from "@jeswr/pod-connectors/core/pod-writer-policy";
import { isAuxiliaryResource } from "@jeswr/storage-client";
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { freshRdf } from "./rdf-read.js";
import { writeResource } from "./pod-data.js";
import {
  TypeIndexDataset,
  TypeRegistration,
  discoverIndexDocuments,
  readTypeIndex,
  TypeIndexDocument,
  type RegisteredLocation,
} from "./type-index.js";

const SOLID = "http://www.w3.org/ns/solid/terms#";
const PREFIXES = { solid: SOLID } as const;

/** Which of the two indexes a registration lives in. */
export type IndexKind = "public" | "private";

/**
 * A managed registration: a {@link RegisteredLocation} plus the bookkeeping the
 * UI needs to act on it — which index document it lives in and the subject IRI
 * of its `solid:TypeRegistration` (so a removal targets exactly that entry).
 */
export interface ManagedRegistration extends RegisteredLocation {
  indexKind: IndexKind;
  indexUrl: string;
  /** The subject IRI or a temporary blank node label. */
  subject: string;
}

/** The full management view: per-index URL + the flattened registration list. */
export interface ManagedTypeIndex {
  publicIndex?: string;
  privateIndex?: string;
  registrations: ManagedRegistration[];
}

/**
 * Enumerate every registration across the user's public + private indexes.
 *
 * The profile dataset must already be fetched (it carries the index links).
 * A missing/unreadable index contributes nothing (it is not an error — CSS
 * seeds none).
 *
 * @param fetchImpl - test-only override; **omit in production** so the
 *   auth-patched global fetch runs.
 */
export async function listAllRegistrations(
  webId: string,
  profile: import("@rdfjs/types").DatasetCore,
  fetchImpl?: typeof fetch,
): Promise<ManagedTypeIndex> {
  const { links, documents } = await discoverIndexDocuments(webId, profile, fetchImpl);
  const registrations: ManagedRegistration[] = [];
  for (const { kind, url } of documents) {
    const index = await readTypeIndex(url, fetchImpl);
    if (!index) continue;
    for (const { reg, location } of index.entries()) {
      registrations.push({ ...location, indexKind: kind, indexUrl: url, subject: registrationId(reg) });
    }
  }
  return { ...links, registrations };
}

function registrationId(reg: TypeRegistration) {
  return reg.termType === "BlankNode" ? `_:${reg.value}` : reg.value;
}

function sameLocation(row: RegisteredLocation, selection: NewRegistration) {
  return row.forClass === canonicalJeswrIri(selection.forClass) &&
    row.instance === selection.instance && row.container === selection.container;
}

async function editIndex(indexUrl: string, transport: typeof fetch = globalThis.fetch) {
  if (isAuxiliaryResource(indexUrl)) throw new Error("Expected a type index.");
  const fetchImpl: typeof fetch = (input, init) => transport(input, { ...init, redirect: "error" });
  const { dataset, etag, headers } = await freshRdf(indexUrl, fetchImpl);
  const index = new TypeIndexDataset(dataset, DataFactory);
  const save = () => {
    if (!isStrongEtag(etag)) throw new Error("The index has no strong ETag.");
    for (const quad of dataset) {
      if (quad.graph.termType !== "DefaultGraph") throw new Error("Turtle cannot store named graphs.");
    }
    return writeResource(indexUrl, dataset, { etag, fetchImpl, prefixes: PREFIXES });
  };
  return { dataset, index, headers, save };
}

/** A registration the user is adding through the manager. */
export interface NewRegistration {
  forClass: string;
  /** `solid:instanceContainer` target (a container URL, ends in `/`). */
  container?: string;
  /** `solid:instance` target (a single resource URL). */
  instance?: string;
}

/**
 * Add a registration to an existing index document (read-modify-write).
 *
 * Idempotent: an identical `(forClass, instance|container)` entry already
 * present is a no-op (returns `added: false`). Exactly one of
 * `container`/`instance` must be supplied.
 *
 * @param fetchImpl - test-only override; omit in production.
 */
export async function addRegistration(opts: {
  indexUrl: string;
  registration: NewRegistration;
  indexKind?: IndexKind;
  fetchImpl?: typeof fetch;
}): Promise<{ added: boolean; subject: string }> {
  const { indexUrl, registration, fetchImpl } = opts;
  const { instance, forClass } = registration;
  if (Boolean(registration.container) === Boolean(instance)) {
    throw new TypeError("Provide exactly one of container or instance.");
  }
  // `solid:instanceContainer` targets MUST be container URLs (trailing slash).
  // Normalise here so a missing slash never mints a broken registration.
  const container = registration.container
    ? registration.container.endsWith("/")
      ? registration.container
      : `${registration.container}/`
    : undefined;

  const { dataset, index, headers, save } = await editIndex(indexUrl, fetchImpl);
  if (
    opts.indexKind === "private" &&
    (new TypeIndexDocument(indexUrl, dataset, DataFactory).types.has(`${SOLID}ListedDocument`) ||
      /\bpublic\s*=\s*"[^"]*\bread\b/i.test(headers.get("wac-allow") ?? ""))
  ) throw new Error("The private index is public.");

  for (const { reg, location } of index.entries()) {
    if (sameLocation(location, { forClass, instance, container }))
      return { added: false, subject: registrationId(reg) };
  }
  const base = `${indexUrl}#reg-${fragmentFor(forClass, container ?? instance ?? "")}`;
  let subject = base;
  for (let n = 1; dataset.match(DataFactory.namedNode(subject)).size; n++) subject = `${base}-${n}`;

  const reg = new TypeRegistration(subject, dataset, DataFactory);
  reg.markRegistration();
  reg.forClass = forClass;
  if (container) reg.instanceContainer = container;
  if (instance) reg.instance = instance;

  await save();
  return { added: true, subject };
}

/**
 * Remove just the chosen registration. Keep unrelated types, annotations and
 * other locations. Never guess what to remove on a shared subject.
 *
 * @param fetchImpl - test-only override; omit in production.
 */
export async function removeRegistration(opts: {
  indexUrl: string;
  subject: string;
  registration?: NewRegistration;
  fetchImpl?: typeof fetch;
}): Promise<{ removed: boolean }> {
  const { indexUrl, subject, fetchImpl } = opts;
  const { dataset, index, save } = await editIndex(indexUrl, fetchImpl);
  const selected = opts.registration;
  // Blank node identifiers are local to one read. Only a unique match is safe.
  const candidates = subject.startsWith("_:")
    ? [...index.entries()].filter(({ reg, location }) =>
        reg.termType === "BlankNode" && selected && sameLocation(location, selected)
      ).map(({ reg }) => reg)
    : [new TypeRegistration(subject, dataset, DataFactory)];
  if (candidates.length !== 1) throw new Error("Check this registration again.");
  const reg = candidates[0];
  const rows = [...reg.locations()];
  if (!rows.length) return { removed: false };
  const row = selected
    ? rows.find((entry) => sameLocation(entry, selected))
    : rows.length === 1 ? rows[0] : undefined;
  if (!row) throw new Error("Check this registration again.");

  const values = (name: string) =>
    SetFrom.subjectPredicate(reg, SOLID + name, TermAs.term, TermFrom.itself);
  const classes = values("forClass");
  const targets = values("instance").size + values("instanceContainer").size;
  // Several classes and several targets describe every combination. Deleting
  // either end of one pair would also remove a different registration.
  if (classes.size > 1 && targets > 1) throw new Error("This registration has several links.");
  if (targets === 1) {
    const original = [...classes].find((term) =>
      term.termType === "NamedNode" && canonicalJeswrIri(term.value) === row.forClass
    );
    if (!original) throw new Error("Check this registration again.");
    classes.delete(original);
  }
  if (classes.size === 0 || targets > 1) {
    if ("instance" in row) values("instance").delete(DataFactory.namedNode(row.instance));
    else values("instanceContainer").delete(DataFactory.namedNode(row.container));
  }
  if (!classes.size) reg.types.delete(`${SOLID}TypeRegistration`);
  await save();
  return { removed: true };
}

/** Deterministic fragment for a registration (FNV-1a over class|target). */
function fragmentFor(forClass: string, target: string): string {
  const input = `${forClass}|${target}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
