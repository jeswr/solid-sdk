// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { pathToFileURL } from "node:url";
import { safeHttpIri, serialize } from "@jeswr/rdf-serialize";
import type { DatasetCore, Quad, Term } from "@rdfjs/types";
import { NamedGraphDataset } from "@rdfjs/wrapper";
import { DataFactory as df } from "n3";
import { correspondenceBatches } from "./correspondence.js";
import { TooManyNanopublicationsError } from "./errors.js";
import { canonicalizeAssertion, messageId, pkgId } from "./ids.js";
import { MAX_CLASSIFIED_NANOPUBLICATIONS, MAX_SKIPPED_TARGETS } from "./limits.js";
import {
  compactStore,
  dateTime,
  expand,
  iri,
  LEGACY_CORE_NS,
  LEGACY_HEALTH_NS,
  NS,
  normalizeLiteral,
  parseReferenceRdf,
  putGraph,
  RdfNode,
  ReferenceStore as Store,
  validateLiterals,
  validateTermSafety,
} from "./rdf.js";
import { readNamedGraph as graph } from "./read-graph.js";

/** How a claim entered the graph, orthogonal to validity. */
export const EPISTEMIC_STATUSES = [
  "Documented",
  "DocumentedViaSummary",
  "SelfReportedExplicit",
  "SelfReportedHedged",
  "ThirdPartyReported",
  "Inferred",
  "Mentioned",
] as const;
/** Current standing of a claim. */
export const VALIDITY_STATUSES = [
  "Current",
  "Superseded",
  "Contradicted",
  "Retracted",
  "Historical",
] as const;
/** PKG epistemic token. */
export type EpistemicStatus = (typeof EPISTEMIC_STATUSES)[number];
/** PKG validity token. */
export type ValidityStatus = (typeof VALIDITY_STATUSES)[number];
/** Exact clinical classes requiring MedicalHealth, including historical namespaces. */
export const CLINICAL_TYPES: readonly string[] = Object.freeze([
  ...[NS.health, LEGACY_HEALTH_NS].flatMap((namespace) =>
    [
      "Condition",
      "MedicationStatement",
      "MedicinalProduct",
      "Observation",
      "Immunization",
      "Encounter",
    ].map((name) => namespace + name),
  ),
  `${NS.fhir}AllergyIntolerance`,
  `${NS.fhir}Observation`,
  `${NS.schema}MedicalCondition`,
  `${NS.schema}Drug`,
  `${NS.schema}Observation`,
]);
/** Evidence item in the Python batch contract. */
export interface Evidence {
  source: string;
  message_id?: string;
  timestamp?: string;
  speaker?: string;
  locator?: string;
  quote?: string;
}
/** One claim; Turtle assertions are trusted RDF syntax, never interpolated tool input. */
export interface Claim {
  id: string;
  assertion: string | DatasetCore;
  epistemic: EpistemicStatus;
  validity?: ValidityStatus;
  hedge?: string;
  categories?: string[];
  note?: string;
  attributed_to?: string;
  evidence?: Evidence[];
  supersedes?: string[];
  contradicts?: string[];
  inference?: { rule: string; inputs?: string[] };
}
/** Source metadata; local file hashes must be supplied explicitly. */
export interface Source {
  id: string;
  kind: "codex-thread" | "claude-session" | "document" | "email";
  thread_id?: string;
  title?: string;
  cwd?: string;
  model?: string;
  originator?: string;
  rollout_path?: string;
  created?: string;
  url?: string;
  path?: string;
  sha256?: string;
  author?: string;
  date?: string;
  derived_from?: string[];
}
/** A reusable entity registry record. */
export interface Entity {
  id: string;
  label: string;
  types?: string[];
  aliases?: string[];
  same_as?: string[];
  url?: string;
  note?: string;
}
/** Batch contract of np_builder.py, with owner identity passed separately. */
export interface Batch {
  batch_id: string;
  worker: { agent_id: string; agent_label: string; started?: string; finished?: string };
  sources?: Source[];
  entities?: Entity[];
  claims: Claim[];
  skipped_sensitive?: { category: string; source?: string; note?: string }[];
}
/** Build identity and clock seam. */
export interface BuildOptions {
  owner: string;
  generatedAt?: string;
}
/** Graph-scoped parsed annotation. */
export interface NanopubEvidence {
  id: string;
  source: string;
  quote?: string;
  locator?: string;
}
/** Nanopublication metadata; assertion data remains available in the dataset. */
export interface Nanopublication {
  id: string;
  assertionId: string;
  provenanceId: string;
  pubinfoId: string;
  epistemic: EpistemicStatus;
  validity: ValidityStatus;
  categories: string[];
  attributedTo: string[];
  hedge?: string;
  evidence: NanopubEvidence[];
  supersedes: string[];
  contradicts: string[];
  batch: string;
  identifier: string;
  generatedAt: string;
  agent: string;
}
/** Complete dataset and per-nanopub views, including shared assertion graphs. */
export interface Nanopublications {
  dataset: Store;
  nanopubs: Nanopublication[];
  /** Retained nanopub IDs targeted by updates that tolerant parsing could not read. */
  affected?: string[];
  /**
   * Safe IRIs that updates tolerant parsing could not read pointed at, whether or
   * not they matched a retained nanopub. Lets a merge mark targets held by the
   * other input. IRIs only: no literal, label or backend diagnostic.
   */
  skippedTargets?: string[];
  /**
   * Set when `skippedTargets` hit MAX_SKIPPED_TARGETS and was truncated. Every nanopub
   * then counts as affected, here and in any merge, rather than dropping marks.
   */
  skippedTargetsOverflow?: true;
}

function known<T extends string>(value: string, values: readonly T[]): T {
  if (!values.includes(value as T)) throw new Error("Unknown status");
  return value as T;
}
function localFile(value: string): string {
  if (!value.startsWith("/")) throw new Error("Expected absolute source path");
  return pathToFileURL(value).href;
}
/** Parse a prefixed assertion body with the reference builder's namespace bindings. */
export async function parseAssertion(body: string, owner: string): Promise<DatasetCore> {
  const webId = safeHttpIri(owner);
  if (webId === undefined) throw new Error("Expected owner WebID");
  // Prefix declarations are generated by the sanctioned Writer; input is RDF syntax.
  const preamble = await serialize([], {
    prefixes: { ...NS, health: LEGACY_HEALTH_NS, core: LEGACY_CORE_NS, me: webId },
    emptyAsEmptyString: false,
  });
  const dataset = await parseReferenceRdf(preamble + body, "text/turtle");
  validateLiterals(dataset);
  return dataset;
}
/** Port of the reference builder; atomic on invalid claims or references. */
export async function buildNanopublications(
  batch: Batch,
  options: BuildOptions,
): Promise<Nanopublications> {
  const owner = safeHttpIri(options.owner);
  if (owner === undefined) throw new Error("Expected owner WebID");
  const now = dateTime(options.generatedAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"));
  // The compact store keeps per-graph indexes sparse (memory only; terms, order and
  // hashes are unchanged), so large batches do not exhaust the heap.
  const dataset = compactStore([]) as Store;
  const sources = new Store();
  const entities = new Store();
  const activity = pkgId("batch", batch.batch_id, "activity");
  const sourcesId = pkgId("batch", batch.batch_id, "sources");
  const agent = expand(batch.worker.agent_id, owner);
  const node = (g: DatasetCore, s: string | Term): RdfNode => new RdfNode(s, g);
  const type = `${NS.rdf}type`;
  node(sources, agent)
    .link(type, `${NS.prov}SoftwareAgent`)
    .text(`${NS.rdfs}label`, batch.worker.agent_label);
  const act = node(sources, activity)
    .link(type, `${NS.prov}Activity`)
    .text(`${NS.rdfs}label`, `PKG extraction batch ${batch.batch_id}`)
    .link(`${NS.prov}wasAssociatedWith`, agent);
  if (batch.worker.started)
    act.text(`${NS.prov}startedAtTime`, dateTime(batch.worker.started), `${NS.xsd}dateTime`);
  if (batch.worker.finished)
    act.text(`${NS.prov}endedAtTime`, dateTime(batch.worker.finished), `${NS.xsd}dateTime`);
  const sourceIds = new Map<string, string>();
  for (const s of batch.sources ?? []) {
    if (sourceIds.has(s.id)) throw new Error("Duplicate source id");
    let source: string;
    if (s.kind === "codex-thread" || s.kind === "claude-session") {
      if (
        !s.thread_id ||
        !/^(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.test(s.thread_id)
      )
        throw new Error("Invalid thread UUID");
      source = messageId(s.thread_id);
      const thread = node(sources, source)
        .link(type, `${NS.schema}Conversation`)
        .text(`${NS.dcterms}identifier`, s.thread_id)
        .text(`${NS.schema}provider`, s.kind === "codex-thread" ? "OpenAI Codex" : "Claude Code");
      for (const [key, prop] of [
        ["title", "name"],
        ["cwd", "workLocation"],
        ["model", "instrument"],
        ["originator", "applicationCategory"],
      ] as const)
        if (s[key]) thread.text(NS.schema + prop, s[key]);
      if (s.rollout_path) thread.link(`${NS.prov}atLocation`, localFile(s.rollout_path));
      if (s.created)
        thread.text(`${NS.schema}dateCreated`, dateTime(s.created), `${NS.xsd}dateTime`);
    } else if (s.kind === "document" || s.kind === "email") {
      if (!s.url && !s.path) throw new Error("Source needs url or path");
      source = s.url ? iri(s.url) : localFile(s.path as string);
      const document = node(sources, source).link(
        type,
        NS.schema + (s.kind === "document" ? "DigitalDocument" : "EmailMessage"),
      );
      if (s.title) document.text(`${NS.schema}name`, s.title);
      if (s.sha256) document.text(`${NS.schema}sha256`, s.sha256);
      if (s.author) document.link(`${NS.schema}author`, expand(s.author, owner));
      if (s.date)
        document.add(
          `${NS.schema}dateCreated`,
          normalizeLiteral(df.literal(s.date, df.namedNode(`${NS.xsd}date`))),
        );
      for (const parent of s.derived_from ?? []) document.link(`${NS.prov}wasDerivedFrom`, parent);
    } else throw new Error("Unknown source kind");
    sourceIds.set(s.id, source);
    act.link(`${NS.prov}used`, source);
  }
  for (const e of batch.entities ?? []) {
    const entity = node(entities, expand(e.id, owner))
      .text(`${NS.rdfs}label`, e.label)
      .link(`${NS.prov}wasGeneratedBy`, activity);
    for (const t of e.types ?? []) entity.link(type, expand(t, owner));
    for (const alias of e.aliases ?? []) entity.text(`${NS.skos}altLabel`, alias);
    for (const same of e.same_as ?? []) entity.link(`${NS.schema}sameAs`, same);
    if (e.url) entity.link(`${NS.schema}url`, e.url);
    if (e.note) entity.text(`${NS.rdfs}comment`, e.note);
  }
  // Per-claim state stays small: assertion quads, not a store, and provenance
  // written straight into its named graph (an N3 store per claim costs ~20 KB).
  const claims = new Map<
    string,
    { id: string; assertion: { id: string; quads: Quad[] }; prov: DatasetCore }
  >();
  for (const c of batch.claims) {
    if (claims.has(c.id)) throw new Error("Duplicate claim id");
    known(c.epistemic, EPISTEMIC_STATUSES);
    known(c.validity ?? "Current", VALIDITY_STATUSES);
    const canonical = canonicalizeAssertion(
      typeof c.assertion === "string" ? await parseAssertion(c.assertion, owner) : c.assertion,
    );
    const id = pkgId("np", batch.batch_id, c.id);
    claims.set(c.id, {
      id,
      assertion: { id: canonical.id, quads: [...canonical.dataset] },
      prov: new NamedGraphDataset(df.namedNode(`${id}#provenance`), dataset, df),
    });
  }
  const ref = (id: string) => {
    const c = claims.get(id);
    if (!c) throw new Error("Unknown claim reference");
    return c;
  };
  for (const c of batch.claims) {
    const { id, assertion, prov } = ref(c.id);
    const head = new Store();
    const info = new Store();
    node(head, id)
      .link(type, `${NS.np}Nanopublication`)
      .link(`${NS.np}hasAssertion`, assertion.id)
      .link(`${NS.np}hasProvenance`, `${id}#provenance`)
      .link(`${NS.np}hasPublicationInfo`, `${id}#pubinfo`);
    putGraph(dataset, id, head);
    putGraph(dataset, assertion.id, assertion.quads);
    const a = node(prov, assertion.id)
      .link(`${NS.pkg}epistemicStatus`, NS.pkg + c.epistemic)
      .link(`${NS.pkg}validityStatus`, NS.pkg + (c.validity ?? "Current"))
      .link(`${NS.prov}wasGeneratedBy`, activity);
    if (c.hedge) a.text(`${NS.pkg}hedgeMarker`, c.hedge);
    if (c.note) a.text(`${NS.rdfs}comment`, c.note);
    for (const cat of c.categories ?? []) a.link(`${NS.dpv}hasPersonalData`, expand(cat, owner));
    // These clinical classes always require explicit special-category authorization,
    // even when the caller omits categories or supplies a less sensitive category.
    if (
      assertion.quads.some(
        (q) =>
          q.predicate.value === type &&
          q.object.termType === "NamedNode" &&
          CLINICAL_TYPES.includes(q.object.value),
      )
    )
      a.link(`${NS.dpv}hasPersonalData`, `${NS.pd}MedicalHealth`);
    if (c.attributed_to) a.link(`${NS.prov}wasAttributedTo`, expand(c.attributed_to, owner));
    else if (["SelfReportedExplicit", "SelfReportedHedged", "Mentioned"].includes(c.epistemic))
      a.link(`${NS.prov}wasAttributedTo`, owner);
    const times: string[] = [];
    for (const [i, ev] of (c.evidence ?? []).entries()) {
      const src = sourceIds.get(ev.source);
      if (!src) throw new Error("Unknown evidence source");
      const ann = pkgId("np", batch.batch_id, c.id, "ann", String(i));
      const target = df.blankNode();
      a.link(`${NS.prov}wasDerivedFrom`, ann);
      node(prov, ann)
        .link(type, `${NS.oa}Annotation`)
        .link(`${NS.oa}motivatedBy`, `${NS.oa}linking`)
        .link(`${NS.oa}hasBody`, assertion.id)
        .add(`${NS.oa}hasTarget`, target);
      const resource = node(prov, target).link(type, `${NS.oa}SpecificResource`);
      if (ev.message_id) {
        const m = messageId(ev.message_id);
        resource.link(`${NS.oa}hasSource`, m);
        const message = node(sources, m)
          .link(type, `${NS.schema}Message`)
          .text(`${NS.dcterms}identifier`, ev.message_id)
          .link(`${NS.schema}isPartOf`, src);
        if (ev.timestamp)
          message.text(`${NS.schema}dateSent`, dateTime(ev.timestamp), `${NS.xsd}dateTime`);
        const speaker = ev.speaker ?? "me";
        if (speaker === "me") message.link(`${NS.schema}sender`, owner);
        else if (speaker.includes(":")) message.link(`${NS.schema}sender`, expand(speaker, owner));
        else message.text(`${NS.schema}sender`, speaker);
      } else {
        resource.link(`${NS.oa}hasSource`, src);
        if (ev.locator) {
          const selector = df.blankNode();
          resource.add(`${NS.oa}hasSelector`, selector);
          node(prov, selector)
            .link(type, `${NS.oa}FragmentSelector`)
            .text(`${NS.rdf}value`, ev.locator);
        }
      }
      if (ev.quote) {
        if ([...ev.quote].length > 300) throw new Error("Quote longer than 300 characters");
        const quote = df.blankNode();
        resource.add(`${NS.oa}hasSelector`, quote);
        node(prov, quote).link(type, `${NS.oa}TextQuoteSelector`).text(`${NS.oa}exact`, ev.quote);
      }
      if (ev.timestamp) {
        times.push(dateTime(ev.timestamp));
      }
    }
    const earliest = times.sort(
      (a, b) =>
        Date.parse(a) - Date.parse(b) ||
        // Date.parse compares milliseconds; normalized fractions retain the
        // reference's six-digit precision for instants within one millisecond.
        (a.match(/\.\d{6}/)?.[0] ?? "").localeCompare(b.match(/\.\d{6}/)?.[0] ?? ""),
    )[0];
    if (earliest) a.text(`${NS.prov}generatedAtTime`, dateTime(earliest), `${NS.xsd}dateTime`);
    for (const old of c.supersedes ?? []) {
      const previous = ref(old);
      a.link(`${NS.prov}wasRevisionOf`, previous.assertion.id);
      if (earliest)
        node(previous.prov, previous.assertion.id).text(
          `${NS.prov}invalidatedAtTime`,
          dateTime(earliest),
          `${NS.xsd}dateTime`,
        );
    }
    for (const other of c.contradicts ?? [])
      a.link(`${NS.pkg}contradicts`, ref(other).assertion.id);
    if (c.inference) {
      if (c.epistemic !== "Inferred")
        throw new Error("Inference requires Inferred epistemic status");
      const inference = pkgId("np", batch.batch_id, c.id, "inference");
      a.link(`${NS.prov}wasGeneratedBy`, inference);
      const association = df.blankNode();
      const inf = node(prov, inference)
        .link(type, `${NS.prov}Activity`)
        .add(`${NS.prov}qualifiedAssociation`, association);
      node(prov, association)
        .link(type, `${NS.prov}Association`)
        .link(`${NS.prov}agent`, agent)
        .link(`${NS.prov}hadPlan`, expand(c.inference.rule, owner));
      for (const input of c.inference.inputs ?? [])
        inf.link(`${NS.prov}used`, ref(input).assertion.id);
    }
    node(info, id)
      .text(`${NS.prov}generatedAtTime`, now, `${NS.xsd}dateTime`)
      .link(`${NS.prov}wasAttributedTo`, agent)
      .link(`${NS.prov}wasGeneratedBy`, activity)
      .text(`${NS.pkg}batch`, batch.batch_id)
      .text(`${NS.dcterms}identifier`, `${batch.batch_id}/${c.id}`);
    putGraph(dataset, `${id}#pubinfo`, info);
  }
  for (const [i, s] of (batch.skipped_sensitive ?? []).entries()) {
    const skipped = node(sources, pkgId("batch", batch.batch_id, "skipped", String(i)))
      .link(type, `${NS.prov}Entity`)
      .text(`${NS.rdfs}label`, "intentionally unrecorded sensitive value")
      .link(`${NS.dpv}hasPersonalData`, expand(s.category, owner))
      .link(`${NS.prov}wasGeneratedBy`, activity);
    if (s.note) skipped.text(`${NS.rdfs}comment`, s.note);
    const source = s.source === undefined ? undefined : sourceIds.get(s.source);
    if (source) skipped.link(`${NS.prov}wasDerivedFrom`, source);
  }
  putGraph(dataset, sourcesId, sources);
  putGraph(dataset, pkgId("batch", batch.batch_id, "entities"), entities);
  if (batch.claims.length === 0) return { dataset, nanopubs: [] };
  return readNanopublications(dataset);
}

function iriValues(node: RdfNode, predicate: string): string[] {
  return [...node.terms(predicate)]
    .map((term) => {
      if (term.termType !== "NamedNode") throw new Error("Expected IRI");
      return iri(term.value);
    })
    .sort();
}
function optionalText(node: RdfNode, predicate: string): string | undefined {
  return node.terms(predicate).size === 0 ? undefined : node.oneText(predicate);
}
function nanopubIds(dataset: Store): string[] {
  const ids = new Set<string>();
  // A head links its component graphs from the nanopub's own named graph.
  // Type statements elsewhere (including assertion/entity graphs) are data.
  for (const predicate of ["hasAssertion", "hasProvenance", "hasPublicationInfo"]) {
    for (const q of dataset.match(null, df.namedNode(NS.np + predicate))) {
      if (q.subject.termType === "NamedNode" && q.subject.equals(q.graph)) ids.add(q.subject.value);
    }
  }
  if (!ids.size) throw new Error("No nanopublications");
  // Refuse before any graph is read: every later step is per head.
  if (ids.size > MAX_CLASSIFIED_NANOPUBLICATIONS) throw new TooManyNanopublicationsError();
  return [...ids].sort();
}
/** Each nanopub gets its own arrays, so editing one never changes another (sst-b0ch M3). */
function ownFields(fields: AssertionFields): AssertionFields {
  return {
    ...fields,
    categories: [...fields.categories],
    attributedTo: [...fields.attributedTo],
    evidence: fields.evidence.map((item) => ({ ...item })),
    supersedes: [...fields.supersedes],
    contradicts: [...fields.contradicts],
  };
}
interface AssertionFields {
  epistemic: EpistemicStatus;
  validity: ValidityStatus;
  categories: string[];
  attributedTo: string[];
  hedge: string | undefined;
  evidence: NanopubEvidence[];
  supersedes: string[];
  contradicts: string[];
}
/**
 * Per-call read state: each graph is snapshotted once, and assertion-level fields are
 * read once per (provenance graph, assertion), so many heads sharing them cost one
 * read. Created inside each call, never kept across reads.
 */
interface Reader {
  graph: (name: string) => DatasetCore;
  assertions: Map<string, AssertionFields>;
}
function createReader(dataset: Store): Reader {
  const graphs = new Map<string, DatasetCore>();
  return {
    graph(name) {
      let contents = graphs.get(name);
      if (!contents) {
        contents = graph(dataset, name);
        graphs.set(name, contents);
      }
      return contents;
    },
    assertions: new Map(),
  };
}
const isEmpty = (contents: DatasetCore): boolean =>
  contents[Symbol.iterator]().next().done === true;
function readAssertion(reader: Reader, assertionId: string, provenanceId: string): AssertionFields {
  const key = `${provenanceId}\n${assertionId}`;
  const cached = reader.assertions.get(key);
  if (cached) return cached;
  const p = reader.graph(provenanceId);
  const a = new RdfNode(assertionId, p);
  const evidence = iriValues(a, `${NS.prov}wasDerivedFrom`).map((annotationId) => {
    const annotation = new RdfNode(annotationId, p);
    if (
      !iriValues(annotation, `${NS.rdf}type`).includes(`${NS.oa}Annotation`) ||
      annotation.oneIri(`${NS.oa}hasBody`) !== assertionId
    )
      throw new Error("Invalid evidence annotation");
    const target = new RdfNode(annotation.one(`${NS.oa}hasTarget`), p);
    const result: NanopubEvidence = {
      id: annotationId,
      source: target.oneIri(`${NS.oa}hasSource`),
    };
    for (const selector of target.terms(`${NS.oa}hasSelector`)) {
      const selection = new RdfNode(selector, p);
      const types = iriValues(selection, `${NS.rdf}type`);
      if (types.includes(`${NS.oa}TextQuoteSelector`)) {
        if (result.quote !== undefined) throw new Error("Multiple evidence quote selectors");
        result.quote = selection.oneText(`${NS.oa}exact`);
      }
      if (types.includes(`${NS.oa}FragmentSelector`)) {
        if (result.locator !== undefined) throw new Error("Multiple evidence locator selectors");
        result.locator = selection.oneText(`${NS.rdf}value`);
      }
    }
    return result;
  });
  const fields: AssertionFields = {
    epistemic: known(a.oneIri(`${NS.pkg}epistemicStatus`).replace(NS.pkg, ""), EPISTEMIC_STATUSES),
    validity: known(a.oneIri(`${NS.pkg}validityStatus`).replace(NS.pkg, ""), VALIDITY_STATUSES),
    categories: iriValues(a, `${NS.dpv}hasPersonalData`),
    attributedTo: iriValues(a, `${NS.prov}wasAttributedTo`),
    hedge: optionalText(a, `${NS.pkg}hedgeMarker`),
    evidence,
    supersedes: iriValues(a, `${NS.prov}wasRevisionOf`),
    contradicts: iriValues(a, `${NS.pkg}contradicts`),
  };
  reader.assertions.set(key, fields);
  return fields;
}
function readNanopublication(
  id: string,
  parsedHead:
    | {
        head: RdfNode;
        assertionId: string;
        provenanceId: string;
        pubinfoId: string;
      }
    | undefined,
  reader: Reader,
): Nanopublication {
  const head = parsedHead?.head ?? new RdfNode(id, reader.graph(id));
  if (!iriValues(head, `${NS.rdf}type`).includes(`${NS.np}Nanopublication`))
    throw new Error("Invalid nanopub head type");
  const assertionId = parsedHead?.assertionId ?? head.oneIri(`${NS.np}hasAssertion`);
  const provenanceId = parsedHead?.provenanceId ?? head.oneIri(`${NS.np}hasProvenance`);
  const pubinfoId = parsedHead?.pubinfoId ?? head.oneIri(`${NS.np}hasPublicationInfo`);
  if (new Set([id, assertionId, provenanceId, pubinfoId]).size !== 4)
    throw new Error("Nanopub graphs must be distinct");
  // Emptiness is tested on the cached snapshot, never by walking a shared graph.
  for (const name of [assertionId, provenanceId, pubinfoId])
    if (isEmpty(reader.graph(name))) throw new Error("Missing nanopub graph");
  const info = new RdfNode(id, reader.graph(pubinfoId));
  return {
    id,
    assertionId,
    provenanceId,
    pubinfoId,
    ...ownFields(readAssertion(reader, assertionId, provenanceId)),
    batch: info.oneText(`${NS.pkg}batch`),
    identifier: info.oneText(`${NS.dcterms}identifier`),
    generatedAt: info.oneDateTime(`${NS.prov}generatedAtTime`),
    agent: info.oneIri(`${NS.prov}wasAttributedTo`),
  };
}
function readNanopublications(dataset: Store): Nanopublications {
  validateLiterals(dataset);
  const reader = createReader(dataset);
  return {
    dataset,
    nanopubs: nanopubIds(dataset).map((id) => readNanopublication(id, undefined, reader)),
  };
}
/** Serialize all named graphs as TriG through the suite Writer. */
export async function serializeNanopublications(value: Nanopublications): Promise<string> {
  for (const q of value.dataset)
    for (const term of [q.subject, q.predicate, q.object, q.graph]) validateTermSafety(term);
  validateLiterals(value.dataset);
  return serialize([...value.dataset], { format: "application/trig", prefixes: { ...NS } });
}
/** Skip class for a nanopub whose head, provenance or publication metadata is malformed. */
export const MALFORMED_METADATA = "MalformedMetadata";
const HEAD_LINKS = [
  `${NS.np}hasAssertion`,
  `${NS.np}hasProvenance`,
  `${NS.np}hasPublicationInfo`,
] as const;
/**
 * Opt-in tolerance skips nanopubs with unsafe terms, unsupported literals or malformed
 * metadata. Malformed TriG, an empty file and the head cap still refuse the whole input.
 */
export interface ParseNanopublicationsOptions {
  invalid: "skip";
  baseIRI?: string;
}
export interface SkippedNanopublication {
  id: string;
  errorClass: string;
}
export interface TolerantNanopublications extends Nanopublications {
  skipped: SkippedNanopublication[];
  affected: string[];
  skippedTargets: string[];
  skippedTargetsOverflow?: true;
}

/** Explicit tolerant entry point, including an unambiguous return type for callers. */
export function parseNanopublicationsTolerant(
  trig: string,
  options?: Omit<ParseNanopublicationsOptions, "invalid">,
): Promise<TolerantNanopublications> {
  return parseNanopublications(trig, { ...options, invalid: "skip" });
}

/** Parse TriG and read metadata only from each nanopub's linked graphs. */
export function parseNanopublications(trig: string, baseIRI?: string): Promise<Nanopublications>;
export function parseNanopublications(
  trig: string,
  options: ParseNanopublicationsOptions,
): Promise<TolerantNanopublications>;
export async function parseNanopublications(
  trig: string,
  options?: string | ParseNanopublicationsOptions,
): Promise<Nanopublications | TolerantNanopublications> {
  // The suite parser's supplied store factory returns our editable N3 Store.
  const dataset = (await parseReferenceRdf(
    trig,
    "application/trig",
    typeof options === "string" ? options : options?.baseIRI,
  )) as Store;
  if (typeof options !== "object") return readNanopublications(dataset);

  // Cache graph validation, including shared assertion and batch graphs. No term,
  // datatype, literal value or backend diagnostic escapes in the skip report.
  const errors = new Map<string, string | undefined>();
  const reader = createReader(dataset);
  const readGraph = reader.graph;
  const safeIris = new Set<string>();
  const validate = (name: string): string | undefined => {
    if (!errors.has(name)) {
      let errorClass: string | undefined;
      try {
        const contents = readGraph(name);
        for (const q of contents) {
          for (const term of [q.subject, q.predicate, q.object, q.graph]) {
            if (term.termType === "NamedNode") {
              if (safeIris.has(term.value)) continue;
              validateTermSafety(term);
              safeIris.add(term.value);
            } else validateTermSafety(term);
          }
        }
        // Preserve the original error precedence: all term guards run before
        // literal parity validation, even when a graph violates both policies.
        validateLiterals(contents);
      } catch (error) {
        errorClass = error instanceof Error && error.name ? error.name : "Error";
      }
      errors.set(name, errorClass);
    }
    return errors.get(name);
  };
  const nanopubs: Nanopublication[] = [];
  const skipped: SkippedNanopublication[] = [];
  const envelopes = new Map<string, string[]>();
  const batches = new Map<string, string[]>();
  const batchGraphNames = (batch: string): string[] => {
    let names = batches.get(batch);
    if (!names) {
      names = ["sources", "entities"].map((kind) => pkgId("batch", batch, kind));
      batches.set(batch, names);
    }
    return names;
  };
  const ids = nanopubIds(dataset);
  for (const id of ids) {
    const headError = validate(id);
    if (headError) {
      skipped.push({ id, errorClass: headError });
      continue;
    }
    // Malformed metadata (a duplicated or missing head link, an unknown status, a
    // malformed evidence annotation or correspondence batch) skips this nanopub with
    // a fixed class; its update links are still scanned below.
    const head = new RdfNode(id, readGraph(id));
    let names: string[];
    try {
      names = [id, ...HEAD_LINKS.map((link) => head.oneIri(link))];
    } catch {
      skipped.push({ id, errorClass: MALFORMED_METADATA });
      continue;
    }
    let errorClass = names.map(validate).find((name) => name !== undefined);
    if (errorClass) {
      skipped.push({ id, errorClass });
      continue;
    }
    let np: Nanopublication;
    let batchGraphs: string[];
    try {
      const [, assertionId, provenanceId, pubinfoId] = names as [string, string, string, string];
      np = readNanopublication(id, { head, assertionId, provenanceId, pubinfoId }, reader);
      batchGraphs = [...correspondenceBatches(np, dataset)].flatMap(batchGraphNames);
    } catch {
      skipped.push({ id, errorClass: MALFORMED_METADATA });
      continue;
    }
    errorClass = batchGraphs.map(validate).find((name) => name !== undefined);
    if (errorClass) {
      skipped.push({ id, errorClass });
      continue;
    }
    nanopubs.push(np);
    envelopes.set(id, [...names, ...batchGraphs]);
  }
  // A kept graph must never resurrect a skipped head, including through a chain
  // of shared graphs. Index users once so the closure remains linear.
  const kept = new Map(nanopubs.map((np) => [np.id, np]));
  const users = new Map<string, string[]>();
  for (const [id, names] of envelopes)
    for (const name of names) {
      const ids = users.get(name) ?? [];
      ids.push(id);
      users.set(name, ids);
    }
  for (const { id } of skipped)
    for (const user of users.get(id) ?? [])
      if (kept.delete(user)) skipped.push({ id: user, errorClass: "SharedGraphWithSkipped" });

  // Read only IRI update targets from skipped metadata, without decoding any
  // rejected literals. Resolve both envelope and assertion targets to kept IDs.
  const targets = new Set<string>();
  const unresolved = new Set<string>();
  // Many skipped heads may share one metadata graph, so each graph's update links
  // are read and applied once (per mode), keeping the scan linear in graph size.
  interface UpdateLinks {
    keptRevisions: string[];
    revisions: string[];
    appliedKept: boolean;
    appliedAll: boolean;
  }
  const updateLinks = new Map<string, UpdateLinks>();
  const linksOf = (name: string): UpdateLinks => {
    let links = updateLinks.get(name);
    if (!links) {
      const revisions = new Set<string>();
      for (const q of readGraph(name)) {
        if (q.object.termType !== "NamedNode") continue;
        const target = q.object.value;
        // Contradictions always apply, as in classifyNanopublications.
        if (q.predicate.value === `${NS.pkg}contradicts`) {
          targets.add(target);
          unresolved.add(target);
        } else if (q.predicate.value === `${NS.prov}wasRevisionOf`) {
          revisions.add(target);
          unresolved.add(target);
        }
      }
      links = {
        keptRevisions: [...revisions].filter((target) => kept.has(target)),
        revisions: [...revisions],
        appliedKept: false,
        appliedAll: false,
      };
      updateLinks.set(name, links);
    }
    return links;
  };
  for (const { id } of skipped) {
    const head = new RdfNode(df.namedNode(id), readGraph(id));
    const metadata = new Set([
      id,
      ...["hasProvenance", "hasPublicationInfo"].flatMap((predicate) =>
        [...head.terms(NS.np + predicate)]
          .filter((term) => term.termType === "NamedNode")
          .map((term) => term.value),
      ),
    ]);
    const all = [...metadata].map(linksOf);
    // Like classifyNanopublications, an envelope-scoped revision affects only the
    // envelopes it names, not other envelopes sharing the assertion.
    const scoped = all.some((links) => links.keptRevisions.length > 0);
    for (const links of all) {
      if (scoped ? links.appliedKept : links.appliedAll) continue;
      for (const target of scoped ? links.keptRevisions : links.revisions) targets.add(target);
      if (scoped) links.appliedKept = true;
      else links.appliedAll = true;
    }
  }
  // Keep the parsed store when every graph is retained. Otherwise rebuild a compact
  // store from the retained graphs only: N3 keeps removed terms in its entity index,
  // and skipped values must not remain reachable from the result.
  const retained = new Set([...kept.keys()].flatMap((id) => envelopes.get(id) as string[]));
  const dropped = dataset
    .getGraphs(null, null, null)
    .some((name) => name.termType !== "NamedNode" || !retained.has(name.value));
  const result = dropped
    ? compactStore(
        [...retained].flatMap((name) => dataset.getQuads(null, null, null, df.namedNode(name))),
      )
    : dataset;
  // An unsafe head IRI is never echoed: it gets the next free `urn:pkg:skipped:<n>`
  // that no head in the file already uses, so reported IDs stay unique.
  const taken = new Set(ids);
  let next = 0;
  const reported = skipped.map((entry) => {
    if (isSafeIri(entry.id)) return entry;
    while (taken.has(`urn:pkg:skipped:${next}`)) next++;
    const id = `urn:pkg:skipped:${next}`;
    taken.add(id);
    return { ...entry, id };
  });
  const safeTargets = [...unresolved].filter(isSafeIri).sort();
  const overflow = safeTargets.length > MAX_SKIPPED_TARGETS;
  return {
    dataset: result,
    nanopubs: [...kept.values()],
    skipped: reported,
    affected: [...kept.values()]
      .filter((np) => overflow || targets.has(np.id) || targets.has(np.assertionId))
      .map((np) => np.id),
    skippedTargets: safeTargets.slice(0, MAX_SKIPPED_TARGETS),
    ...(overflow ? { skippedTargetsOverflow: true as const } : {}),
  };
}

/** An IRI the validators accept; others cannot name a retained nanopub, so are not reported. */
function isSafeIri(value: string): boolean {
  try {
    validateTermSafety(df.namedNode(value));
    return true;
  } catch {
    return false;
  }
}
