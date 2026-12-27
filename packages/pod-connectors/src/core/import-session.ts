// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { serialize } from "@jeswr/rdf-serialize";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";
import { createTurns } from "../side-by-side.js";
import { canonicalizeJeswrDataset } from "./canonical-vocab.js";
import {
  IntegrationSyncError,
  PreconditionUnsupportedError,
  PrivateDestinationError,
  SampleRefusedError,
} from "./errors.js";
import { copyDataset, mergeItems } from "./incremental.js";
import type { PageSession } from "./paged.js";
import { registrationsFor } from "./pod-writer.js";
import {
  isStrongEtag,
  requirePrivateDestination,
  requirePrivateWriteConfirmation,
  requiresPrivateDestination,
} from "./pod-writer-policy.js";
import { PROV, Provenance } from "./provenance.js";
import {
  keepStored,
  type ReplacementChoice,
  type ReplacementLoss,
  replacementLoss,
  sampleQuestion,
  solelySample,
  splitSample,
  storedDetails,
} from "./stored-records.js";
import type {
  BinaryDoc,
  ConnectorRunCounts,
  ConnectorState,
  ConnectorStateOptions,
  ImportOutcome,
  MutationGuard,
  NormalisedDoc,
  PodWriter,
  TypeRegistrationRequest,
  VocabMap,
  WriteConditions,
  WrittenBinary,
  WrittenDoc,
} from "./types.js";
import { safeIri, VOCAB_PREFIXES } from "./vocab.js";

const RUNS = "_provenance.ttl";
/** Connector containers with a run in progress in this process. */
const active = new Set<string>();
/** Run provenance is a bounded summary; documents retain every item origin. */
export const MAX_RUN_SOURCES = 1_000;

/** A short stand-in for a long text, to tell whether it has changed. */
function fingerprint(text: string): number {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (b & 0x1fffff) + (a >>> 0);
}

/** What an import did with the records a person would count: films, trips, messages. */
export interface RecordCounts {
  readonly added: number;
  readonly updated: number;
  /** Already stored, with nothing new about them. */
  readonly unchanged: number;
}
/** A document of one of these holds others together; nobody counts it as something they added. */
export const COLLECTION_CLASSES: ReadonlySet<string> = new Set([
  "http://www.w3.org/2006/vcard/ns#AddressBook",
]);
const { namedNode, quad } = DataFactory;
const RDF_TYPE = namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
/**
 * What each of these subjects says, without where it came from. Read in one pass: asking a large
 * store about one subject takes time in proportion to the whole store.
 */
function statements(dataset: DatasetCore, subjects: ReadonlySet<string>): Map<string, string> {
  const said = new Map<string, string[]>();
  for (const { subject, predicate, object } of dataset) {
    if (subject.termType !== "NamedNode" || !subjects.has(subject.value)) continue;
    const known = said.get(subject.value) ?? [];
    said.set(subject.value, known);
    if (!predicate.value.startsWith(PROV))
      known.push(
        JSON.stringify([
          predicate.value,
          object.termType,
          // Blank nodes are renamed by every read.
          object.termType === "BlankNode" ? "" : object.value,
          ...(object.termType === "Literal" ? [object.datatype.value, object.language] : []),
        ]),
      );
  }
  return new Map([...said].map(([subject, lines]) => [subject, lines.sort().join()]));
}

/** How a host protects records that earlier runs or a person stored. */
export interface StoredRecordOptions {
  /**
   * Asked before a document is written without some of the records it holds. `"keep"` writes the
   * new copy beside them and settles the rest of the run; `"replace"` drops them from this
   * document only; a rejection stops the run before the write. With this set the run also never
   * deletes a document that holds records, and keeps details no new record supplies.
   *
   * Also asked, with `loss.sample` set, before a real run reads a document that holds only sample
   * data which `isUntouchedSample` does not know: once for the whole run. Sample items never
   * count as records that would go.
   */
  readonly onReplace?: (loss: ReplacementLoss) => Promise<ReplacementChoice>;
  /**
   * Whether the host knows this exact version as one its own demo run wrote. A real import then
   * starts from an empty document, so sample items never mix with real ones.
   */
  readonly isUntouchedSample?: (url: string, etag: string | null) => boolean;
  /**
   * Demo runs only: throw `SampleRefusedError` before the first write when a document the run
   * would write or delete holds anything but sample data. Every host that offers sample data to
   * people must set it; without it a demo run overwrites real records like any other run.
   */
  readonly refuseRealData?: boolean;
}

export interface ImportSessionOptions extends ConnectorStateOptions, StoredRecordOptions {
  readonly signal?: AbortSignal;
  /** Lower the run provenance source ceiling; includes the connector source, minimum 1. */
  readonly maxRunSources?: number;
  /** Retain only this many run activities; polling adapters opt in. */
  readonly maxRunActivities?: number;
}

/** Shared write pipeline for API and file runners; host owns state persistence. */
export function createImportSession(
  writer: PodWriter,
  id: string,
  source: string,
  options: ImportSessionOptions,
  vocabMap?: VocabMap,
  attribution?: { readonly iri: string; readonly label: string },
) {
  if (
    options.maxRunActivities !== undefined &&
    (!Number.isSafeInteger(options.maxRunActivities) ||
      options.maxRunActivities < 1 ||
      options.maxRunActivities > 1000)
  )
    throw new RangeError("Run history limit must be between 1 and 1000.");
  if (attribution) {
    attribution = { iri: attribution.iri, label: attribution.label };
    const iri = safeIri(attribution.iri);
    // An IRI the pattern admits may still not be a WHATWG URL (for example `https://[x`);
    // that must be the same typed refusal. Not URL.parse: older WebViews lack it.
    let url: URL | undefined;
    if (iri && /^https:\/\/[^/?#]/i.test(iri))
      try {
        url = new URL(iri);
      } catch {
        url = undefined;
      }
    if (!url) throw new IntegrationSyncError(id, "Demo agent must use an absolute HTTPS IRI.");
    if (url.username || url.password)
      throw new IntegrationSyncError(id, "Demo agent IRI must not contain credentials.");
    if (typeof attribution.label !== "string" || !attribution.label.trim())
      throw new IntegrationSyncError(id, "Demo agent must have a nonblank label.");
  }
  const requestedSources = options.maxRunSources ?? MAX_RUN_SOURCES;
  if (!Number.isSafeInteger(requestedSources) || requestedSources < 1)
    throw new RangeError("Run provenance source limit must be a positive safe integer.");
  const maxRunSources = Math.min(requestedSources, MAX_RUN_SOURCES);
  // One run per connector container at a time: imports reconcile against their own reads
  // (source inventories, collection documents), which an overlapping run would invalidate.
  const claim = writer.resolve(RUNS);
  if (active.has(claim))
    throw new IntegrationSyncError(id, "An import for this connector is already running.");
  active.add(claim);
  const started = new Date();
  const activityUrl = `${writer.resolve(RUNS)}#run-${crypto.randomUUID()}`;
  const connectorRoot = new URL(".", writer.resolve(RUNS)).href;
  const connector = `urn:solid:connector:${encodeURIComponent(id)}`;
  const reads = new Map<string, Awaited<ReturnType<PodWriter["read"]>>>();
  const used = new Set<string>([source]);
  const written: WrittenDoc[] = [];
  const registrations = new Map<string, TypeRegistrationRequest>();
  // Retain one counter per document, never identifiers for every imported subject.
  const itemCounts = new Map<string, number>();
  /** By document, the records it is for: what each said before this run, and says now. */
  const recordCounts = new Map<string, Map<string, { readonly before?: number; now: number }>>();
  /** An import can write one record several times, so only its first and last state count. */
  function tally(
    url: string,
    classes: readonly string[],
    records: Iterable<string>,
    before: DatasetCore | undefined,
    after: DatasetCore,
  ) {
    const known = recordCounts.get(url) ?? new Map();
    recordCounts.set(url, known);
    const main = classes
      .filter((name) => !COLLECTION_CLASSES.has(name))
      .map((name) => namedNode(name));
    const counted = new Set<string>();
    for (const subject of records)
      if (main.some((type) => after.has(quad(namedNode(subject), RDF_TYPE, type))))
        counted.add(subject);
    const first = new Set([...counted].filter((subject) => !known.has(subject)));
    const stored = before && first.size ? statements(before, first) : undefined;
    for (const [subject, now] of statements(after, counted)) {
      const record = known.get(subject);
      if (record) record.now = fingerprint(now);
      else {
        const was = stored?.get(subject);
        known.set(subject, {
          ...(was !== undefined && { before: fingerprint(was) }),
          now: fingerprint(now),
        });
      }
    }
  }
  const privateImport = requiresPrivateDestination(id);
  let privacyRefused: Promise<PrivateDestinationError> | undefined;
  let afterWriteRefused: Promise<PrivateDestinationError> | undefined;
  const guardMutation: MutationGuard = () =>
    privacyRefused?.then((error) => {
      throw error;
    });
  const guards: [] | [MutationGuard] = privateImport ? [guardMutation] : [];
  const pendingWrites = new Set<Promise<unknown>>();
  function trackPrivateWrite<Args extends unknown[], Result>(
    operation: (...args: Args) => Promise<Result>,
  ) {
    if (!privateImport) return operation;
    return (...args: Args) => {
      const pending = operation(...args).catch((error) => {
        // A transport can also refuse during a retry, or while checking a lost PUT reply.
        // Keep that refusal even if an adapter handles the failed item and moves on.
        if (error instanceof PrivateDestinationError) {
          privacyRefused ??= Promise.resolve(error);
          if (error.phase === "after-write") afterWriteRefused ??= Promise.resolve(error);
        }
        throw error;
      });
      pendingWrites.add(pending);
      const settled = () => pendingWrites.delete(pending);
      void pending.then(settled, settled);
      return pending;
    };
  }
  async function waitForPrivateWrites() {
    while (pendingWrites.size) await Promise.allSettled(pendingWrites);
    if (afterWriteRefused) throw await afterWriteRefused;
  }
  async function verifyDestination(url: string): Promise<void> {
    if (!privateImport) return;
    if (privacyRefused) throw await privacyRefused;
    try {
      await requirePrivateDestination(id, writer, url, guardMutation);
    } catch (error) {
      privacyRefused ??= Promise.resolve(error as PrivateDestinationError);
      throw await privacyRefused;
    }
  }
  async function confirmWrittenDestination(
    slug: string,
    url: string,
    created: boolean,
    etag?: string,
  ): Promise<void> {
    await requirePrivateWriteConfirmation(id, writer, slug, url, created, etag, (refusal) => {
      privacyRefused ??= refusal;
      afterWriteRefused ??= refusal;
    });
    options.signal?.throwIfAborted();
  }
  /** One answer about examples that somebody may have edited, for the whole run. */
  let sampleChoice: Promise<ReplacementChoice> | undefined;
  /** What a real run starts from: never sample data that nobody was asked about. */
  async function withoutSample(
    url: string,
    dataset: DatasetCore,
    etag: string | null,
  ): Promise<DatasetCore> {
    if (attribution || !solelySample(url, connectorRoot, dataset)) return dataset;
    const { items } = splitSample(url, connectorRoot, dataset);
    if (!items.size) return dataset;
    if (options.isUntouchedSample?.(url, etag)) return copyDataset();
    if (!options.onReplace) return dataset;
    sampleChoice ??= options.onReplace(sampleQuestion(url, dataset, items));
    const choice = await sampleChoice;
    options.signal?.throwIfAborted();
    return choice === "replace" ? copyDataset() : dataset;
  }
  const changes = new Map<string, "created" | "updated" | "unchanged">();
  const changesCount = { created: 0, updated: 0, unchanged: 0 };
  const tracking = options.trackChanges === true || options.onRunCounts !== undefined;
  function counts(skipped = 0): ConnectorRunCounts {
    return { ...changesCount, skipped };
  }
  const contentOnly = (dataset: DatasetCore) => {
    const result = copyDataset();
    for (const quad of dataset) {
      if (
        quad.predicate.value !== `${PROV}wasGeneratedBy` &&
        quad.predicate.value !== `${PROV}wasDerivedFrom`
      )
        result.add(quad);
    }
    return result;
  };
  const conditionFor = (
    existing: Awaited<ReturnType<PodWriter["read"]>>,
  ): WriteConditions | undefined =>
    !existing ? { ifNoneMatch: "*" } : existing.etag ? { ifMatch: existing.etag } : undefined;
  /** Metadata-preserving canonical read; sync supplies explicit preconditions and need not cache. */
  async function readResource(
    slug: string,
    retainPrecondition = true,
    inspect?: (dataset: DatasetCore) => void,
  ) {
    let stored = await writer.read(slug);
    const url = writer.resolve(slug);
    if (stored)
      stored = { ...stored, dataset: await withoutSample(url, stored.dataset, stored.etag) };
    if (stored) inspect?.(stored.dataset);
    const existing = stored
      ? { ...stored, dataset: canonicalizeJeswrDataset(stored.dataset) }
      : undefined;
    if (retainPrecondition) reads.set(url, existing);
    return existing ? { ...existing, dataset: copyDataset(existing.dataset) } : undefined;
  }
  async function read(
    slug: string,
    inspect?: (dataset: DatasetCore) => void,
  ): Promise<DatasetCore | undefined> {
    return (await readResource(slug, true, inspect))?.dataset;
  }
  const refusesRealData = attribution !== undefined && options.refuseRealData === true;
  function refuseRealData(url: string, stored: DatasetCore | undefined): void {
    if (refusesRealData && stored && !solelySample(url, connectorRoot, stored))
      throw new SampleRefusedError(id);
  }
  /** Whether deleting a resource would lose anything. A stored file is not RDF: reading fails. */
  async function holdsData(slug: string, known: { dataset: DatasetCore } | undefined) {
    try {
      const stored = known ?? (await writer.read(slug));
      return !!stored?.dataset.size;
    } catch {
      return true;
    }
  }
  let keepAll = false;
  /** Documents can be written side by side, but a person is asked one thing at a time. */
  const asking = createTurns();
  /** Documents whose losses were agreed to as part of a longer list, until they are written. */
  const settled = new Set<string>();
  /** For lists in several documents (see `paged.ts`). */
  const pages: PageSession = {
    async settle(input, stored, slugs) {
      if (!options.onReplace || attribution || keepAll || input.recomputed) return;
      const url = writer.resolve(input.slug);
      const doc = vocabMap
        ? vocabMap({ ...input, dataset: copyDataset(input.dataset) }, { webId: writer.webId })
        : input;
      const { rest } = splitSample(url, connectorRoot, stored);
      const loss = replacementLoss(doc, url, connectorRoot, rest, doc.dataset);
      if (!loss || loss === "parts") return;
      keepAll = (await options.onReplace(loss)) !== "replace";
      options.signal?.throwIfAborted();
      if (!keepAll) for (const slug of slugs) settled.add(writer.resolve(slug));
    },
  };
  /** Settle what happens to stored records the new copy lacks. */
  async function protect(
    doc: NormalisedDoc,
    url: string,
    previous: DatasetCore,
    dataset: Store,
    agreed: boolean,
  ): Promise<Store> {
    const details = storedDetails(previous, dataset, url, connectorRoot);
    const loss = replacementLoss(doc, url, connectorRoot, previous, dataset);
    if (!agreed && loss && loss !== "parts")
      await asking(async () => {
        options.signal?.throwIfAborted();
        // The answer to the question before this one may have settled it.
        if (!keepAll) keepAll = (await options.onReplace?.(loss)) !== "replace";
      });
    options.signal?.throwIfAborted();
    const keep = loss === "parts" || (loss !== undefined && keepAll);
    const result = keep ? keepStored(previous, dataset, doc.superseded) : dataset;
    for (const quad of details) result.add(quad);
    return result;
  }
  function releaseRead(slug: string): void {
    reads.delete(writer.resolve(slug));
  }
  /** Whether this run stored exactly this already, its own provenance included. */
  function alreadyWritten(url: string, stored: DatasetCore, dataset: DatasetCore): boolean {
    return (
      stored.size === dataset.size &&
      new Provenance(url, stored, DataFactory).generatedBy.has(activityUrl) &&
      [...dataset].every((quad) => stored.has(quad))
    );
  }
  async function write(input: NormalisedDoc, conditions?: WriteConditions): Promise<WrittenDoc> {
    const url = writer.resolve(input.slug);
    if (url.split(/[?#]/, 1)[0] === writer.resolve(RUNS))
      throw new Error("Reserved connector provenance slug.");
    if (!reads.has(url)) await read(input.slug);
    const previous = reads.get(url);
    if (input.requirePrecondition && previous && !isStrongEtag(previous.etag))
      throw new PreconditionUnsupportedError(id, "Conditional write requires a strong ETag.");
    const sourceSubjects = new Set(
      [...input.dataset]
        .filter((q) => q.subject.termType === "NamedNode")
        .map((q) => q.subject.value),
    );
    const doc = vocabMap
      ? vocabMap({ ...input, dataset: copyDataset(input.dataset) }, { webId: writer.webId })
      : input;
    const incoming = copyDataset(doc.dataset);
    const subjects = new Set(
      [...incoming].filter((q) => q.subject.termType === "NamedNode").map((q) => q.subject.value),
    );
    let itemCount = doc.writeMode === "merge" ? (itemCounts.get(url) ?? 0) : 0;
    const carried = new Set(input.carriedForward);
    const records: string[] = [];
    for (const subject of subjects) {
      // Counts describe adapter-supplied local source items; mapped resources and subjects
      // kept from the stored document stay uncounted.
      if (
        subject === url ||
        !subject.startsWith(connectorRoot) ||
        !sourceSubjects.has(subject) ||
        carried.has(subject)
      )
        continue;
      records.push(subject);
      // The stored dataset already records which subjects this run wrote. Inspect it
      // before incoming descriptions/provenance replace those subjects on a merge.
      if (
        doc.writeMode !== "merge" ||
        !previous ||
        !new Provenance(subject, previous.dataset, DataFactory).generatedBy.has(activityUrl)
      )
        itemCount++;
    }
    // Only adapter-supplied subjects replace existing descriptions; provenance adds the URL.
    let dataset =
      doc.writeMode !== "merge"
        ? incoming
        : doc.superseded?.length && previous
          ? keepStored(previous.dataset, incoming, doc.superseded)
          : mergeItems(previous?.dataset, incoming);
    refuseRealData(url, previous?.dataset);
    const agreed = settled.delete(url);
    if (options.onReplace && previous && !attribution) {
      const { rest, sample } = splitSample(url, connectorRoot, previous.dataset);
      if (!doc.recomputed) dataset = await protect(doc, url, rest, dataset, agreed);
      // Examples that are still here were kept on purpose, or were mixed in before; they are the
      // person's to remove, and no reason to ask whether real records may go.
      if (sample.size) dataset = keepStored(sample, dataset, doc.superseded);
    }
    tally(
      url,
      [doc.forClass, ...(doc.additionalClasses ?? [])],
      records,
      previous?.dataset,
      dataset,
    );
    const fallback = safeIri(input.sourceUrl) ?? source;
    const document = new Provenance(url, dataset, DataFactory);
    document.derivedFrom.add(fallback);
    document.generatedBy.clear();
    document.generatedBy.add(activityUrl);
    let marked = false;
    for (const subject of subjects) {
      // Linked identities keep their typing, but were not created by this import.
      if (!subject.startsWith(connectorRoot)) continue;
      const item = new Provenance(subject, dataset, DataFactory);
      const origin = item.sourceUrl ?? fallback;
      item.derivedFrom.add(origin);
      document.derivedFrom.add(origin);
      item.generatedBy.clear();
      item.generatedBy.add(activityUrl);
      // Only a declared carriedForward subject escapes the mark: an unattributed stored
      // subject re-emitted unchanged may itself be demo data written before the marker
      // existed, and the pod records no evidence that it is live.
      if (attribution && subject !== url && !carried.has(subject)) {
        item.attributedTo.add(attribution.iri);
        marked = true;
      }
      if (used.size < maxRunSources) used.add(origin);
    }
    if (attribution && marked)
      new Provenance(attribution.iri, dataset, DataFactory).name = attribution.label;
    if (
      input.maxSerializedBytes !== undefined &&
      new TextEncoder().encode(await serialize([...dataset], { prefixes: { ...VOCAB_PREFIXES } }))
        .length > input.maxSerializedBytes
    ) {
      const error = new Error("Document exceeds its serialized byte cap.");
      error.name = "DocumentTooLargeError";
      throw error;
    }
    const before = tracking && previous ? contentOnly(previous.dataset) : undefined;
    const after = tracking ? contentOnly(dataset) : undefined;
    const unchanged =
      before && after && before.size === after.size && [...after].every((q) => before.has(q));
    const slug = doc.slug;
    const destination = privateImport ? writer.resolve(slug) : url;
    const output = { ...doc, slug, dataset };
    let writeEtag: string | undefined;
    let result: WrittenDoc;
    if (privacyRefused) throw await privacyRefused;
    if (!conditions && previous && alreadyWritten(url, previous.dataset, dataset)) {
      // A second pass over what this run has just stored and confirmed has nothing to send.
      const { category, forClass, skipRegistration } = output;
      result = { url, etag: previous.etag, category, forClass, skipRegistration };
    } else {
      await verifyDestination(destination);
      const writeConditions = conditions ?? conditionFor(previous);
      if (privacyRefused) throw await privacyRefused;
      const sent = await writer.write(output, writeConditions, ...guards);
      const { writeEtag: etag, writeCreated, ...rest } = sent;
      if (privateImport)
        await confirmWrittenDestination(slug, destination, writeCreated === true, etag);
      writeEtag = etag;
      result = rest;
    }
    if (tracking) {
      const priorChange = changes.get(url);
      const change =
        priorChange === "created" || !previous
          ? "created"
          : unchanged && priorChange !== "updated"
            ? "unchanged"
            : "updated";
      if (priorChange) changesCount[priorChange]--;
      changes.set(url, change);
      changesCount[change]++;
      options.onRunCounts?.(counts());
    }
    // Take extra classes from the document, not the host writer's result: custom PodWriter
    // ports need not echo them.
    let registered: WrittenDoc = doc.additionalClasses?.length
      ? { ...result, additionalClasses: [...doc.additionalClasses] }
      : result;
    if (doc.registrationContainer !== undefined) {
      const container = writer.resolve(doc.registrationContainer);
      if (!container.endsWith("/") || !result.url.startsWith(container))
        throw new IntegrationSyncError(id, "Registration container must contain the document.");
      registered = { ...registered, registrationContainer: container };
    }
    for (const request of registrationsFor([registered])) {
      registrations.set(JSON.stringify([request.forClass, request.container]), request);
    }
    itemCounts.set(url, itemCount);
    reads.delete(url);
    const index = written.findIndex((w) => w.url === result.url);
    // Write validators are for the immediate caller. Reports remain stable across re-imports.
    const { etag: _writeEtag, ...reported } = registered;
    if (index === -1) written.push(reported);
    else written[index] = reported;
    writer.onWriteAccepted?.(result.url, output, writeEtag ?? result.etag);
    return result;
  }
  /** Binary resources carry no RDF; their metadata documents link to them. */
  async function writeBinary(doc: BinaryDoc): Promise<WrittenBinary> {
    if (!writer.writeBinary)
      throw new IntegrationSyncError(id, "This host cannot store binary resources.");
    const slug = doc.slug;
    const url = writer.resolve(slug);
    if (url.split(/[?#]/, 1)[0] === writer.resolve(RUNS))
      throw new Error("Reserved connector provenance slug.");
    await verifyDestination(url);
    if (privacyRefused) throw await privacyRefused;
    const { writeEtag, writeCreated, ...result } = await writer.writeBinary(
      { ...doc, slug },
      ...guards,
    );
    if (privateImport && result.created)
      await confirmWrittenDestination(slug, url, writeCreated === true, writeEtag);
    return result;
  }
  async function remove(
    slug: string,
    { superseded = false }: { readonly superseded?: boolean } = {},
  ): Promise<void> {
    if (!writer.remove) throw new IntegrationSyncError(id, "This host cannot delete resources.");
    const url = writer.resolve(slug);
    if (url.split(/[?#]/, 1)[0] === writer.resolve(RUNS))
      throw new Error("Reserved connector provenance slug.");
    if (refusesRealData && !reads.has(url)) await read(slug);
    const previous = reads.get(url);
    refuseRealData(url, previous?.dataset);
    if (options.onReplace && !superseded && (await holdsData(slug, previous))) {
      reads.delete(url);
      return;
    }
    reads.delete(url);
    if (privacyRefused) throw await privacyRefused;
    await writer.remove(slug, previous?.etag ? { ifMatch: previous.etag } : undefined, ...guards);
    if (privateImport) options.signal?.throwIfAborted();
    itemCounts.delete(url);
    recordCounts.delete(url);
    const priorChange = changes.get(url);
    if (priorChange) changesCount[priorChange]--;
    changes.delete(url);
    options.onRunCounts?.(counts());
    const index = written.findIndex((w) => w.url === url);
    if (index !== -1) written.splice(index, 1);
  }
  /**
   * Guarded raw ports for framework-owned documents that must not be remapped or stamped with
   * import provenance (two-way sync's mapped items, link shards and manifest, snapshots). They
   * apply exactly the private-destination contract of `write`/`remove`: verification before
   * the mutation (with the session's mutation guard), confirmation and clean-up after it, the
   * shared sticky refusal and pending-write tracking. They skip vocabulary mapping, provenance,
   * Type Index registration and written-document accounting. Non-private imports pass through.
   */
  const raw = {
    write: trackPrivateWrite(
      async (doc: NormalisedDoc, conditions?: WriteConditions): Promise<WrittenDoc> => {
        const url = writer.resolve(doc.slug);
        if (url.split(/[?#]/, 1)[0] === writer.resolve(RUNS))
          throw new Error("Reserved connector provenance slug.");
        reads.delete(url);
        await verifyDestination(url);
        if (privacyRefused) throw await privacyRefused;
        const { writeEtag, writeCreated, ...result } = await writer.write(
          doc,
          conditions,
          ...guards,
        );
        if (privateImport)
          await confirmWrittenDestination(doc.slug, url, writeCreated === true, writeEtag);
        return result;
      },
    ),
    remove: trackPrivateWrite(
      async (slug: string, conditions?: { readonly ifMatch?: string }): Promise<void> => {
        if (!writer.remove)
          throw new IntegrationSyncError(id, "This host cannot delete resources.");
        const url = writer.resolve(slug);
        if (url.split(/[?#]/, 1)[0] === writer.resolve(RUNS))
          throw new Error("Reserved connector provenance slug.");
        reads.delete(url);
        // As `remove`: a delete exposes nothing, so it needs no destination check, but it is a
        // mutation and never runs after a refusal.
        if (privacyRefused) throw await privacyRefused;
        await writer.remove(slug, conditions, ...guards);
        if (privateImport) options.signal?.throwIfAborted();
      },
    ),
    /**
     * Gate a host mutation the session cannot confirm itself (an owner-only ACL install for the
     * resource at `url`): verify the destination first and never run after a refusal.
     */
    async beforeMutation(url: string): Promise<void> {
      await verifyDestination(url);
      if (privacyRefused) throw await privacyRefused;
    },
  };
  let finalized = false;
  /** Records the run, then runs `committed` while this run still holds the connector. */
  async function finish(committed?: () => Promise<void>) {
    if (finalized) return;
    finalized = true;
    try {
      if (privacyRefused) throw await privacyRefused;
      await recordRun();
      await committed?.();
      await waitForPrivateWrites();
    } finally {
      active.delete(claim);
    }
  }
  /** End a cancelled run without further Pod I/O, freeing the connector for the next run. */
  function release() {
    if (finalized) return;
    finalized = true;
    active.delete(claim);
  }
  async function recordRun() {
    const previous = await writer.read(RUNS);
    if (options.maxRunActivities !== undefined && previous && !isStrongEtag(previous.etag))
      throw new PreconditionUnsupportedError(id, "Conditional run history requires a strong ETag.");
    const dataset = canonicalizeJeswrDataset(previous?.dataset);
    const activity = new Provenance(activityUrl, dataset, DataFactory);
    activity.types.add(`${PROV}Activity`);
    activity.associatedWith = connector;
    activity.startedAt = started;
    activity.endedAt = new Date();
    for (const url of used) activity.used.add(url);
    if (options.maxRunActivities !== undefined) {
      const previousActivities = dataset
        .getSubjects(`${PROV}wasAssociatedWith`, connector, null)
        .filter((subject) => {
          const prefix = `${writer.resolve(RUNS)}#run-`;
          if (
            subject.termType !== "NamedNode" ||
            subject.value === activityUrl ||
            !subject.value.startsWith(prefix)
          )
            return false;
          if (
            !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
              subject.value.slice(prefix.length),
            )
          )
            return false;
          try {
            return new Provenance(subject, dataset, DataFactory).types.has(`${PROV}Activity`);
          } catch {
            return false;
          }
        })
        .map((subject) => {
          let time = 0;
          try {
            const ended = new Provenance(subject, dataset, DataFactory).endedAt?.getTime();
            if (ended !== undefined && Number.isFinite(ended)) time = ended;
          } catch {
            /* A malformed old timestamp sorts before complete summaries. */
          }
          return { subject, time };
        })
        .sort((a, b) => b.time - a.time);
      for (const { subject } of previousActivities.slice(options.maxRunActivities - 1))
        dataset.removeQuads(dataset.getQuads(subject, null, null, null));
    }
    const url = writer.resolve(RUNS);
    await verifyDestination(url);
    if (privacyRefused) throw await privacyRefused;
    const result = await writer.write(
      {
        slug: RUNS,
        category: "provenance",
        forClass: `${PROV}Activity`,
        dataset,
        skipRegistration: true,
      },
      conditionFor(previous),
      ...guards,
    );
    if (privateImport)
      await confirmWrittenDestination(RUNS, url, result.writeCreated === true, result.writeEtag);
  }
  function state(outcome?: ImportOutcome): ConnectorState {
    const success = outcome !== undefined;
    return {
      ...options.state,
      connectedAt: options.state?.connectedAt ?? started.toISOString(),
      lastSync: success ? new Date().toISOString() : options.state?.lastSync,
      cursor: success ? (outcome.cursor ?? options.state?.cursor) : options.state?.cursor,
      lastOutcome: success ? "success" : "error",
      counts: success
        ? {
            documents: written.length,
            items: [...itemCounts.values()].reduce((total, count) => total + count, 0),
            skipped: outcome.skipped ?? 0,
          }
        : (options.state?.counts ?? { documents: 0, items: 0, skipped: 0 }),
    };
  }
  return {
    read,
    readResource,
    releaseRead,
    pages,
    write: trackPrivateWrite(write),
    writeBinary: trackPrivateWrite(writeBinary),
    remove,
    written,
    counts,
    tracking,
    /** Document-level accounting, exposed read-only for diagnostics. */
    itemCounts: itemCounts as ReadonlyMap<string, number>,
    /** What the run did with the records a person would count. */
    records(): RecordCounts {
      const total = { added: 0, updated: 0, unchanged: 0 };
      for (const records of recordCounts.values())
        for (const { before, now } of records.values())
          total[before === undefined ? "added" : before === now ? "unchanged" : "updated"]++;
      return total;
    },
    /** Bounded run provenance summary, exposed read-only for diagnostics. */
    used: used as ReadonlySet<string>,
    async registerTypes() {
      if (privacyRefused) throw await privacyRefused;
      return writer.registerType([...registrations.values()], ...guards);
    },
    raw,
    waitForPrivateWrites,
    finish,
    release,
    state,
  };
}
