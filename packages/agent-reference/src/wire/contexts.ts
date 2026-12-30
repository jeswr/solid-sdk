// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
import type { DocumentLoader } from "@jeswr/fetch-rdf";
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import { createHash, packageFile } from "../platform/index.js";

export const ANSWERABLE_CONTEXT = "https://w3id.org/jeswr/awp/context/v1";
export const ANSWERABLE_REFUSAL_CONTEXT = "https://w3id.org/jeswr/awp/context/v1.1";
export const ANSWERABLE_CHANGE_CONTEXT = "https://w3id.org/jeswr/awp/context/v1.2";
export const VC_CONTEXT = "https://www.w3.org/ns/credentials/v2";
export const DI_CONTEXT = "https://w3id.org/security/data-integrity/v2";
/** The SDK's supported ODRL context, versioned here; not a copy of the full W3C context. */
export const ODRL_CONTEXT = "https://w3id.org/jeswr/awp/context/odrl/v1";

const pins = new Map<string, readonly [read: () => ReturnType<typeof packageFile>, hash: string]>([
  [
    ANSWERABLE_CONTEXT,
    [
      () => packageFile("vocab/context/v1.jsonld"),
      "bc4bb3c6de47fca53d11eee1d4a718edff26be2524b5e48284ac6d5ef6cc4596",
    ],
  ],
  [
    ANSWERABLE_CHANGE_CONTEXT,
    [
      () => packageFile("vocab/context/v1.2.jsonld"),
      "1e24010f818faecc7f1e6940f75d6204ccca833e197e859356fcdb483656d541",
    ],
  ],
  [
    ANSWERABLE_REFUSAL_CONTEXT,
    [
      () => packageFile("vocab/context/v1.1.jsonld"),
      "ebc9eafb44719c92e522f3a73e6362759b300040018b0440c51bb86e687973cb",
    ],
  ],
  [
    VC_CONTEXT,
    [
      () => packageFile("vocab/context/credentials-v2.json"),
      "8a9f494a89ecc51db093e90e84713e07e84d6d9204364a9b3c7868b21751236f",
    ],
  ],
  [
    DI_CONTEXT,
    [
      () => packageFile("vocab/context/data-integrity-v2.json"),
      "0f77743daf5b4e8fc067fc5ba5b21044283053aa717fc6b0219843bed3b00363",
    ],
  ],
  [
    ODRL_CONTEXT,
    [
      () => packageFile("vocab/context/odrl-v1.jsonld"),
      "1703a1b7f43667646b31e8eb9382e5eb17e08cecda8425727dd46e76202fb2c9",
    ],
  ],
]);

export class DocumentError extends Error {
  constructor(
    readonly detail: string,
    readonly reason: "malformed" | "bounds-exceeded" | "evidence-invalid" = "malformed",
  ) {
    super(detail);
  }
}

/** Hash-check each bundled context once, then serve fresh copies of that pinned snapshot. No transport exists here. */
const bundled = new Map<string, Record<string, unknown>>();
export function bundledContext(iri: string): Record<string, unknown> {
  const cached = bundled.get(iri);
  if (cached) return structuredClone(cached);
  const pin = pins.get(iri);
  if (!pin) throw new DocumentError("context-not-accepted");
  const [read, expected] = pin;
  const context = readPinnedContext(read().toString("utf8"), expected);
  bundled.set(iri, structuredClone(context));
  return context;
}

/** Validate immutable context bytes before interpreting them. Used by the fixed loader only. */
export function readPinnedContext(bytes: string, expected: string): Record<string, unknown> {
  if (createHash("sha256").update(bytes, "utf8").digest("hex") !== expected)
    throw new DocumentError("context-not-accepted");
  return JSON.parse(bytes) as Record<string, unknown>;
}

export const documentLoader: DocumentLoader = {
  async load(iri) {
    return bundledContext(iri);
  },
};

/** The same pinned source for JSON-LD compaction; this adapter also never fetches. */
export async function jsonLdLoader(iri: string) {
  return { documentUrl: iri, document: bundledContext(iri) as import("jsonld").NodeObject };
}

type Definition = string | Record<string, unknown>;
type Context = Map<string, Definition>;
type ContextResolver = (iri: string) => Record<string, unknown>;
interface FixtureTermOptions {
  readonly allowJson: true;
  readonly resolveContext: ContextResolver;
}
const keywords = new Set([
  "@context",
  "@id",
  "@type",
  "@value",
  "@language",
  "@direction",
  "@index",
  "@list",
  "@set",
  "@reverse",
  "@graph",
  "@included",
  "@nest",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function applyContext(
  active: Context,
  value: unknown,
  resolve: ContextResolver = (iri) => bundled.get(iri) ?? bundledContext(iri),
): Context {
  let next = new Map(active);
  if (Array.isArray(value)) {
    for (const entry of value) next = applyContext(next, entry, resolve);
    return next;
  }
  if (typeof value === "string") return applyContext(next, resolve(value)["@context"], resolve);
  if (!isObject(value)) throw new DocumentError("context-not-accepted");
  for (const [term, definition] of Object.entries(value)) {
    if (term.startsWith("@")) continue;
    if (typeof definition === "string" || isObject(definition)) next.set(term, definition);
    else next.delete(term);
  }
  return next;
}

/** Reject every context object in the document, even at a node the processor might drop. */
function checkContexts(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) checkContexts(item);
    return;
  }
  if (!isObject(value)) return;
  if ("@context" in value) {
    const contexts = Array.isArray(value["@context"]) ? value["@context"] : [value["@context"]];
    if (contexts.length === 0) throw new DocumentError("context-not-accepted");
    for (const context of contexts) {
      if (typeof context !== "string") throw new DocumentError("context-not-accepted");
      if (!bundled.has(context)) bundledContext(context);
    }
  }
  for (const [key, item] of Object.entries(value)) if (key !== "@context") checkContexts(item);
}

function checkKeys(value: unknown, inherited: Context, fixture?: FixtureTermOptions): void {
  if (Array.isArray(value)) {
    for (const item of value) checkKeys(item, inherited, fixture);
    return;
  }
  if (!isObject(value)) return;
  const context = value["@context"];
  if (fixture && "@context" in value) {
    const contexts = Array.isArray(context) ? context : [context];
    if (!contexts.length || contexts.some((entry) => typeof entry !== "string"))
      throw new DocumentError("context-not-accepted");
  }
  let active =
    "@context" in value ? applyContext(inherited, context, fixture?.resolveContext) : inherited;
  // JSON-LD applies type-scoped contexts before processing properties, independently of key order.
  const types = Object.entries(value)
    .filter(([key]) => key === "@type" || active.get(key) === "@type")
    .flatMap(([, item]) => (Array.isArray(item) ? item : [item]));
  for (const type of types.filter((item): item is string => typeof item === "string").sort()) {
    if (!active.has(type) && !isSafeAbsoluteIri(type))
      throw new DocumentError(fixture ? `undefined-term: ${type}` : "undefined-term");
    const definition = active.get(type);
    if (isObject(definition) && definition["@context"] !== undefined)
      active = applyContext(active, definition["@context"], fixture?.resolveContext);
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === "@context") continue;
    if (key === "@direction") throw new DocumentError("unsupported-direction");
    if (!keywords.has(key) && !active.has(key))
      throw new DocumentError(fixture ? `undefined-term: ${key}` : "undefined-term");
    const definition = active.get(key);
    const field = isObject(definition) ? definition : undefined;
    // Only pinned fixture terms can treat a value as opaque JSON.
    if (fixture?.allowJson && field?.["@type"] === "@json") continue;
    if (item === null) throw new DocumentError("unrepresentable-null");
    const values = Array.isArray(item) ? item : [item];
    const iriField =
      key === "@id" ||
      definition === "@id" ||
      (isObject(definition) && definition["@type"] === "@id");
    if (iriField)
      for (const token of values) {
        if (typeof token === "string" && !token.startsWith("_:") && !isSafeAbsoluteIri(token))
          throw new DocumentError(fixture ? `invalid-iri: ${key}=${token}` : "invalid-iri");
      }
    if (isObject(definition) && definition["@type"] === "http://www.w3.org/2001/XMLSchema#decimal")
      for (const token of values) {
        if (typeof token !== "string" && !(isObject(token) && typeof token["@value"] === "string"))
          throw new DocumentError("decimal-must-be-string");
      }
    const scope = field?.["@context"];
    const child =
      scope === undefined ? active : applyContext(active, scope, fixture?.resolveContext);
    // Unmapped enumeration values can also disappear during expansion.
    if (isObject(definition) && definition["@type"] === "@vocab") {
      for (const token of Array.isArray(item) ? item : [item]) {
        if (
          typeof token === "string" &&
          !child.has(token) &&
          !(fixture && isSafeAbsoluteIri(token))
        )
          throw new DocumentError("undefined-term");
      }
    }
    if (key === "@type" && item === "@json") throw new DocumentError("undefined-term");
    const container = field?.["@container"];
    if (fixture && isObject(item) && (container === "@id" || container === "@index")) {
      for (const [mapKey, mapValue] of Object.entries(item)) {
        if (container === "@id" && !isSafeAbsoluteIri(mapKey))
          throw new DocumentError("invalid-iri");
        checkKeys(mapValue, child, fixture);
      }
    } else checkKeys(item, child, fixture);
  }
}

/** Context and key admission always runs before signature verification or RDF conversion. */
export function checkDocumentTerms(
  document: unknown,
  fixture?: FixtureTermOptions,
): asserts document is Record<string, unknown> {
  if (!isObject(document)) throw new DocumentError("document-must-be-an-object");
  if (!fixture) checkContexts(document);
  if (!("@context" in document)) throw new DocumentError("context-not-accepted");
  checkKeys(document, new Map(), fixture);
}
