// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Claude Opus 5.5
import { type DatasetCore, parseRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { digestQuads } from "@jeswr/solid-vc";
import jsonld from "jsonld";
import { DataFactory, type Store } from "n3";
import SHACLValidator from "rdf-validate-shacl";
import { digestBytes } from "../core/canonical.js";
import { BoundsError, DEFAULT_LIMITS, type PilotLimits, parseBoundedJson } from "../core/limits.js";
import { MESSAGE_KINDS } from "../core/types.js";
import { IndexedStore } from "../model/indexed-store.js";
import { Buffer, packageText } from "../platform/index.js";
import { AWP } from "../profile/vocabulary.js";
import {
  ANSWERABLE_CHANGE_CONTEXT,
  ANSWERABLE_CONTEXT,
  ANSWERABLE_REFUSAL_CONTEXT,
  checkDocumentTerms,
  DocumentError,
  documentLoader,
  jsonLdLoader,
} from "./contexts.js";

export interface DocumentNode {
  readonly dataset: DatasetCore;
  readonly id?: string;
  readonly value?: string;
}
export type Refusal = {
  readonly ok: false;
  readonly reason:
    | "malformed"
    | "bounds-exceeded"
    | "bad-signature"
    | "unknown-key"
    | "evidence-invalid"
    | "configuration-mismatch";
  readonly detail: string;
};
export type ReadResult =
  | { readonly ok: true; readonly dataset: Store; readonly root: string }
  | Refusal;
export type JsonLdDocument = Record<string, unknown>;
const { namedNode } = DataFactory;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const messageTypes = MESSAGE_KINDS.map((kind) => AWP + kind[0]?.toUpperCase() + kind.slice(1));
let shapesPromise: Promise<Store> | undefined;
// Shapes and compiled constraints are immutable. Data, reports and node-check
// counters belong to one admission; never share those between concurrent calls.
const validators: SHACLValidator[] = [];
function shapes(): Promise<Store> {
  shapesPromise ??= parseRdf(packageText("vocab/answerable.shacl.ttl"), "text/turtle");
  return shapesPromise;
}

export function refusal(error: unknown): Refusal {
  if (error instanceof DocumentError)
    return { ok: false, reason: error.reason, detail: error.detail };
  if (error instanceof BoundsError)
    return {
      ok: false,
      reason: ["not-json", "duplicate-key"].includes(error.code) ? "malformed" : "bounds-exceeded",
      detail: error.code,
    };
  // The graph parser stopped at a limit, such as the number of statements.
  if (error instanceof RdfFetchError && error.code === "PARSE_LIMIT")
    return { ok: false, reason: "bounds-exceeded", detail: "parse-limit" };
  return { ok: false, reason: "malformed", detail: "invalid-rdf-document" };
}

export function readJson(
  bytes: string | Uint8Array,
  limits: PilotLimits = DEFAULT_LIMITS,
): JsonLdDocument {
  const text =
    typeof bytes === "string" ? bytes : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const document = parseBoundedJson(text, limits);
  checkDocumentTerms(document);
  return document;
}

/** RFC 8785/I-JSON forbids duplicate member names, including differently escaped spellings. */
export function assertUniqueKeys(text: string): void {
  const stack: Array<{ object: boolean; key: boolean; names: Set<string> }> = [];
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
        i++;
      }
      const frame = stack.at(-1);
      if (frame?.object && frame.key) {
        const key = JSON.parse(text.slice(start, i + 1)) as string;
        if (frame.names.has(key)) throw new DocumentError("duplicate-key");
        frame.names.add(key);
        frame.key = false;
      }
    } else if (char === "{" || char === "[")
      stack.push({ object: char === "{", key: char === "{", names: new Set() });
    else if (char === "}" || char === "]") stack.pop();
    else if (char === "," && stack.at(-1)?.object) {
      const frame = stack.at(-1);
      if (frame) frame.key = true;
    }
  }
}

/** Hard cap before any RDFC operation, counting distinct blank nodes in every position. */
export function assertBlankNodeLimit(dataset: Store): void {
  const nodes = new Set<string>();
  for (const quad of dataset)
    for (const term of [quad.subject, quad.predicate, quad.object, quad.graph]) {
      if (term.termType === "BlankNode") nodes.add(term.value);
      if (nodes.size > 64) throw new DocumentError("too-many-blank-nodes");
    }
}

// Pure conversion only: never cache signature/key attribution or a mutable graph.
// The exact JSON bytes and all expansion/parser limits form the cache key.
const convertedDocuments = new Map<string, Store>();
function usesChangeContext(dataset: Store): boolean {
  return (
    ["replaces", "nothingFurtherDue"].some((name) =>
      dataset.countQuads(
        null,
        namedNode("https://schema.org/propertyID"),
        namedNode(AWP + name),
        null,
      ),
    ) ||
    dataset
      .getSubjects(namedNode(RDF_TYPE), namedNode(AWP + "EvidenceItem"), null)
      .some((item) => dataset.countQuads(item, namedNode(AWP + "terms"), null, null))
  );
}

export async function documentDataset(
  document: JsonLdDocument,
  limits: PilotLimits = DEFAULT_LIMITS,
): Promise<Store> {
  const bytes = JSON.stringify(document);
  return datasetOfDocument(readJson(bytes, limits), bytes, limits);
}

async function datasetOfDocument(document: JsonLdDocument, bytes: string, limits: PilotLimits) {
  const key = digestBytes(bytes) + JSON.stringify(limits);
  const cached = convertedDocuments.get(key);
  if (cached) return new IndexedStore([...cached]);
  // The workspace streaming parser incorrectly treats repeated protected type-scoped
  // contexts as redefinitions when inherited at nested nodes. Expand with the standard
  // JSON-LD processor. The streaming JSON-LD reader also splits a nested ODRL
  // constraint's named subject, so feed the SDK context-free N-Quads instead.
  // Original byte/depth/node limits have already run; expansion has separate finite caps.
  const expanded = await jsonld.expand(document as import("jsonld").NodeObject, {
    documentLoader: jsonLdLoader,
  });
  const quads = await jsonld.toRDF(expanded, {
    format: "application/n-quads",
    documentLoader: jsonLdLoader,
  });
  const parsed = await parseRdf(quads as unknown as string, "application/n-quads", {
    documentLoader,
    maxBytes: limits.maxEnvelopeBytes * 16,
    maxJsonDepth: limits.maxJsonDepth * 2 + 4,
    maxQuads: limits.maxJsonNodes * 4,
  });
  // Parser-local blank labels must not leak process-global counters into traces.
  // Relabelling preserves blank-node identity within this exact dataset.
  const labels = new Map<string, ReturnType<typeof DataFactory.blankNode>>();
  const term = <T extends import("@jeswr/fetch-rdf").Term>(value: T): T => {
    if (value.termType !== "BlankNode") return value;
    let replacement = labels.get(value.value);
    if (!replacement) {
      replacement = DataFactory.blankNode("awp" + labels.size);
      labels.set(value.value, replacement);
    }
    return replacement as unknown as T;
  };
  const dataset = new IndexedStore(
    [...parsed].map((q) =>
      DataFactory.quad(term(q.subject), q.predicate, term(q.object), term(q.graph)),
    ),
  );
  if (usesChangeContext(dataset) && document["@context"] !== ANSWERABLE_CHANGE_CONTEXT)
    throw new DocumentError("context-not-accepted");
  if (convertedDocuments.size >= 16)
    convertedDocuments.delete(convertedDocuments.keys().next().value!);
  convertedDocuments.set(key, new IndexedStore([...dataset]));
  return dataset;
}

export async function validateRoot(dataset: Store, root: string): Promise<void> {
  const types = dataset
    .getObjects(namedNode(root), namedNode(RDF_TYPE), null)
    .map((node) => node.value);
  const kinds = types.filter((type) => messageTypes.includes(type));
  if (kinds.length > 1) throw new DocumentError(`shape=${AWP}MessageShape;path=${RDF_TYPE}`);
  if (types.includes(AWP + "Message") && kinds.length === 0)
    throw new DocumentError(`shape=${AWP}MessageShape;path=${RDF_TYPE}`);
  const shapeGraph = await shapes();
  const modeledTypes = new Set(
    shapeGraph
      .getObjects(null, namedNode("http://www.w3.org/ns/shacl#targetClass"), null)
      .map((node) => node.value),
  );
  const required =
    kinds.length === 1
      ? [AWP + "Message", ...kinds]
      : types.filter((type) => modeledTypes.has(type) && type !== AWP + "Message");
  if (required.length === 0) throw new DocumentError(`shape=${AWP}MessageShape;path=${RDF_TYPE}`);
  const validator = validators.pop() ?? new SHACLValidator(shapeGraph, { maxErrors: 8 });
  try {
    // Only change offers need the extra checks on their ordered terms. Applying the
    // nested shape to unrelated domain values would consume their SHACL work budget.
    if (kinds.includes(AWP + "Propose")) {
      const body = dataset.getObjects(namedNode(root), namedNode(AWP + "body"), null)[0];
      const terms = body && dataset.getObjects(body, namedNode(AWP + "terms"), null)[0];
      if (
        terms &&
        dataset
          .getObjects(terms, namedNode("https://schema.org/itemListElement"), null)
          .some((item) =>
            ["replaces", "nothingFurtherDue"].some((name) =>
              dataset.countQuads(
                item,
                namedNode("https://schema.org/propertyID"),
                namedNode(AWP + name),
                null,
              ),
            ),
          )
      ) {
        const shape = namedNode(AWP + "ChangeTermsShape");
        const report = await validator.validateNode(dataset, terms, shape);
        if (!report.conforms) throw new DocumentError(`shape=${shape.value};path=${AWP}terms`);
      }
    }
    for (const type of required) {
      const targets = shapeGraph.getSubjects(
        namedNode("http://www.w3.org/ns/shacl#targetClass"),
        namedNode(type),
        null,
      );
      for (const shape of targets) {
        const report = await validator.validateNode(dataset, namedNode(root), shape);
        if (!report.conforms) {
          const result = report.results[0];
          throw new DocumentError(`shape=${shape.value};path=${result?.path?.value ?? RDF_TYPE}`);
        }
      }
    }
  } finally {
    // validateNode does not reset its engine. clone resets all report, error,
    // recursion and maxNodeChecks state while retaining the same limits.
    validator.validationEngine = validator.validationEngine.clone();
    validator.$data = validator.factory.clownface();
    if (validators.length < 2) validators.push(validator);
  }
}

const admittedDocuments = new Map<string, { dataset: Store; root: string }>();

/**
 * Empties the conversion caches, so the next run starts cold. A cache hit can iterate quads
 * in a different order from a fresh parse (bead sst-ans.74); scenario runs compared for
 * byte identity start from this state. AUTHORED-BY Claude Opus 5.5
 */
export function clearDocumentCaches(): void {
  convertedDocuments.clear();
  admittedDocuments.clear();
}
/** The sole public bytes-to-dataset boundary. No remote I/O and no object leaves it. */
export async function readDocument(
  bytes: string | Uint8Array,
  mediaType: string,
  options: {
    limits?: PilotLimits;
    suite?: "jws" | "data-integrity";
    receivedBounds?: boolean;
  } = {},
): Promise<ReadResult> {
  try {
    const limits = options.limits ?? DEFAULT_LIMITS;
    if (Buffer.byteLength(bytes) > limits.maxEnvelopeBytes)
      throw new DocumentError("too-large", "bounds-exceeded");
    const format = mediaType.split(";")[0]?.trim().toLowerCase();
    if (format !== "application/ld+json") throw new DocumentError("unsupported-media-type");
    const key =
      digestBytes(bytes) +
      JSON.stringify(limits) +
      (options.suite ?? "jws") +
      (options.receivedBounds ?? false);
    const cached = admittedDocuments.get(key);
    if (cached)
      return { ok: true, root: cached.root, dataset: new IndexedStore([...cached.dataset]) };
    const document = readJson(bytes, limits);
    const id = document.id ?? document["@id"];
    if (
      typeof id !== "string" ||
      !/^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^`]+$/i.test(id) ||
      id.startsWith("_:") ||
      id.length > 512
    )
      throw new DocumentError(`shape=${AWP}MessageShape;path=@id`);
    const dataset = await (options.receivedBounds
      ? datasetOfDocument(document, JSON.stringify(document), limits)
      : documentDataset(document, limits));
    if (options.suite === "data-integrity") assertBlankNodeLimit(dataset);
    await validateRoot(dataset, id);
    if (admittedDocuments.size >= 32)
      admittedDocuments.delete(admittedDocuments.keys().next().value!);
    admittedDocuments.set(key, { dataset: new IndexedStore([...dataset]), root: id });
    return { ok: true, dataset, root: id };
  } catch (error) {
    return refusal(error);
  }
}

const order = [
  "@context",
  "id",
  "type",
  "profile",
  "configuration",
  "kind",
  "conversation",
  "from",
  "to",
  "createdAt",
  "expiresAt",
  "inReplyTo",
  "body",
  "evidence",
  "content",
  "proof",
];
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => {
        const ai = order.indexOf(a),
          bi = order.indexOf(b);
        return (
          (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi) || a.localeCompare(b, "en")
        );
      })
      .map(([key, item]) => [key, stable(item)]),
  );
}

/** Compact the exact graph, retaining all nodes. Refuse a projection that loses triples. */
export async function writeDocument(
  node: DocumentNode,
  options: { limits?: PilotLimits } = {},
): Promise<JsonLdDocument> {
  const id = node.id ?? node.value;
  if (
    typeof id !== "string" ||
    !/^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^`]+$/i.test(id) ||
    id.startsWith("_:")
  )
    throw new DocumentError("invalid-root-iri");
  const dataset = new IndexedStore([...node.dataset]);
  const expanded = JSON.parse(await serialize([...dataset], { format: "application/ld+json" }));
  const context = usesChangeContext(dataset)
    ? ANSWERABLE_CHANGE_CONTEXT
    : dataset.countQuads(null, namedNode(AWP + "acceptedConfigurations"), null, null)
      ? ANSWERABLE_REFUSAL_CONTEXT
      : ANSWERABLE_CONTEXT;
  const compacted = await jsonld.compact(
    expanded,
    context as unknown as NonNullable<Parameters<typeof jsonld.compact>[1]>,
    { documentLoader: jsonLdLoader, compactArrays: true },
  );
  // Framing reconnects the root to embedded nodes while retaining named proof graphs.
  const frameOptions = { documentLoader: jsonLdLoader, omitGraph: true };
  const hasProof =
    dataset.countQuads(namedNode(id), namedNode("https://w3id.org/security#proof"), null, null) > 0;
  const frame = {
    "@context": context,
    "@id": id,
    "@embed": "@always",
    ...(hasProof ? { proof: { "@graph": {} } } : {}),
  };
  // Complete domain values and embedded proof graphs may exceed the nesting bound
  // when recursively framed. Keep their named nodes flat in one JSON-LD document.
  // @included retains every node and named graph without inventing a second graph.
  const flatModel =
    ["NamedValueCollection", "EvidenceItem"].some(
      (type) => dataset.countQuads(null, namedNode(RDF_TYPE), namedNode(AWP + type), null) > 0,
    ) ||
    dataset.countQuads(null, namedNode(RDF_TYPE), namedNode("https://schema.org/ItemList"), null) >
      0;
  let framed: unknown;
  if (flatModel) {
    const nodes = (compacted["@graph"] ?? [compacted]) as JsonLdDocument[];
    const root = nodes.find((entry) => (entry.id ?? entry["@id"]) === id);
    if (!root) throw new DocumentError("missing-root-on-write");
    framed = {
      "@context": context,
      ...root,
      "@included": nodes
        .filter((entry) => entry !== root)
        .sort(
          (a, b) =>
            Number(String(a.id ?? a["@id"]).startsWith("_:")) -
            Number(String(b.id ?? b["@id"]).startsWith("_:")),
        ),
    };
  } else framed = await jsonld.frame(compacted, frame, frameOptions);
  const document = stable(framed) as JsonLdDocument;
  checkDocumentTerms(document);
  const roundTrip = await documentDataset(document, options.limits);
  assertBlankNodeLimit(dataset);
  assertBlankNodeLimit(roundTrip);
  const hasBlanks = [...dataset, ...roundTrip].some((q) =>
    [q.subject, q.object, q.graph].some((t) => t.termType === "BlankNode"),
  );
  const equal = hasBlanks
    ? (await digestQuads([...dataset])) === (await digestQuads([...roundTrip]))
    : dataset.size === roundTrip.size && [...dataset].every((q) => roundTrip.has(q));
  if (!equal) throw new DocumentError("graph-loss-on-write");
  return document;
}

export async function toTurtle(dataset: Store): Promise<string> {
  if (dataset.getGraphs(null, null, null).some((graph) => graph.termType !== "DefaultGraph"))
    throw new DocumentError("named-graphs-require-trig");
  return serialize([...dataset], {
    format: "text/turtle",
    prefixes: {
      awp: AWP,
      vc: "https://www.w3.org/2018/credentials#",
      prov: "http://www.w3.org/ns/prov#",
      odrl: "http://www.w3.org/ns/odrl/2/",
      xsd: "http://www.w3.org/2001/XMLSchema#",
    },
  });
}

export async function toTrig(dataset: Store): Promise<string> {
  return serialize([...dataset], {
    format: "application/trig",
    prefixes: {
      awp: AWP,
      vc: "https://www.w3.org/2018/credentials#",
      sec: "https://w3id.org/security#",
    },
  });
}
