// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/**
 * The interpreter — `defineModel(manifest)` turns a validated shape-manifest into
 * a typed model over `@rdfjs/wrapper`: a `Wrapper` class with per-field accessors,
 * plus `build` / `parse` / `serialize` / `parseDocument`. This is the ONLY code
 * path; a generated `model.js` is a fixed-template shim that inlines a manifest
 * and calls this. Every guard (design §7.3) is applied here, once, so no generated
 * artifact carries any of it.
 *
 * Guard ordering is load-bearing: IRI scheme-filtering + control-char sanitization
 * + fail-closed datatype coercion run at the string→term and term→value
 * boundaries regardless of a value's provenance, so untrusted pod data can never
 * surface an unfiltered term to a caller.
 */

import type { DataFactory, DatasetCore, Term } from "@rdfjs/types";
import {
  type ITermAsValueMapping,
  type ITermFromValueMapping,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory as N3DataFactory, Store } from "n3";
import { compareOrderedValues, orderedValue, wellFormedLiteral } from "./compare.js";
import {
  compareExactDecimals,
  type DatatypeMapper,
  exactDecimalWithinBounds,
  fieldLiteralMapper,
  iriMapper,
  readLiteral,
  XSD,
} from "./datatypes.js";
import {
  httpIriOrUndefined,
  isSafeAbsoluteIri,
  matchesStringPattern,
  sanitizeText,
  subjectIri,
  tryRead,
} from "./guards.js";
import {
  constraintTerm,
  type EntityInvariant,
  type InvariantExpression,
  invariantOwners,
  MAX_INVARIANT_ATOMS,
  MAX_INVARIANT_DEPTH,
  type ValueTest,
} from "./invariants.js";
import {
  type CompositeManifestEntity,
  isCompositeEntity,
  MAX_ORDERED_ITEMS,
  type ManifestEntity,
  type ManifestField,
  type ManifestNode,
  type ModelManifest,
  validateManifest,
} from "./manifest.js";
import {
  checkParseScope,
  hasScopedDatasetClass,
  type ParseOptions,
  type ParseScope,
} from "./parse-scope.js";
import { serializeTurtle } from "./rdf.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const RDFS_SUBCLASS = "http://www.w3.org/2000/01/rdf-schema#subClassOf";

/** Defense in depth for public type mutations and structural NamedNode writes. */
const safeNamedNodeFrom: ITermFromValueMapping<string> = (value, factory) => {
  if (!isSafeAbsoluteIri(value)) throw new TypeError("NamedNode must be a safe absolute IRI");
  return NamedNodeFrom.string(value, factory);
};

/** A plain, serialisable projection of an entity instance (field name → value). */
export type EntityData = Record<string, unknown>;

/** A wrapper instance exposes per-field accessors plus these structural members. */
export interface EntityWrapper extends TermWrapper {
  /** This subject's IRI. */
  readonly id: string;
  /** The `rdf:type` set, as a live set of IRI strings. */
  readonly types: Set<string>;
  /** Whether a data-graph type reaches any canonical/alias class via subClassOf*. */
  readonly isInstance: boolean;
  /** Stamp this subject with the entity's type IRI(s); returns `this`. */
  mark(): this;
}

export type EntityWrapperConstructor = new (
  term: string | Term,
  dataset: DatasetCore,
  factory: DataFactory,
) => EntityWrapper;

/** The generated operations for a single entity. */
export interface ModelEntity {
  /** The entity name (matches the manifest / generated type). */
  readonly name: string;
  /** The primary `rdf:type` IRI. */
  readonly typeIri: string;
  /** The Wrapper class for direct typed access. */
  readonly Wrapper: EntityWrapperConstructor;
  /** The conventional subject IRI for a document at `resourceUrl`. */
  subject(resourceUrl: string): string;
  /** Build an n3 `Store` from a plain data object (writes through the guards). */
  build(resourceUrl: string, data: EntityData): Store;
  /** Read data fail-closed; an optional scope shares class work over an unchanged dataset. */
  parse(resourceUrl: string, dataset: DatasetCore, options?: ParseOptions): EntityData | undefined;
  /** Serialise built RDF to Turtle with the manifest prefixes. */
  serialize(resourceUrl: string, data: EntityData): Promise<string>;
  /** Serialise an existing store to Turtle with the manifest prefixes. */
  storeToTurtle(store: Store): Promise<string>;
  /** Parse a fetched RDF document (any `@jeswr/fetch-rdf` format) into a data object. */
  parseDocument(
    resourceUrl: string,
    body: string,
    contentType?: string | null,
  ): Promise<EntityData | undefined>;
}

/** The interpreted model: one {@link ModelEntity} per manifest entity, by name. */
export interface Model {
  readonly manifest: ModelManifest;
  readonly prefixes: Record<string, string>;
  readonly entities: Record<string, ModelEntity>;
}

export interface DefineModelOptions {
  /** The RDF/JS DataFactory (defaults to n3's). */
  factory?: DataFactory;
  /**
   * Full owning model for generated per-node lenses, validated independently. It adds
   * owning-model context to write-time migration; the primary manifest's preservation
   * checks still run, so it can never weaken a write.
   */
  migrationManifest?: unknown;
}

/** The resolved per-field runtime plan (mapper + subject convention, computed once). */
interface FieldPlan {
  readonly field: ManifestField;
  readonly mapper: DatatypeMapper;
  /** A link-or-text field: how each of its two kinds of value is read and written. */
  readonly either?: { readonly iri: FieldPlan; readonly text: FieldPlan };
}

/** The value of a link-or-text field: an object with exactly one of the two keys. */
export type LinkOrText = { iri: string } | { text: string };

function linkOrText(value: unknown): LinkOrText | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { iri, text, ...others } = value as Record<string, unknown>;
  if (Object.keys(others).length) return undefined;
  if (typeof iri === "string" && text === undefined) return { iri };
  if (typeof text === "string" && iri === undefined) return { text };
  return undefined;
}

/**
 * A link-or-text field is an IRI field and an xsd:string field that share a predicate. Each value
 * goes through the plan of its own kind, so both keep every guard an ordinary field has.
 */
function planEither(field: ManifestField): FieldPlan {
  const { iriScheme, iriPattern, minLength, nonBlank, sanitizeText: sanitize } = field.guards ?? {};
  const { name, predicate } = field;
  const iri = planField({
    name,
    predicate,
    kind: "iri",
    guards: { ...(iriScheme && { iriScheme }), ...(iriPattern && { iriPattern }) },
  });
  const text = planField({
    name,
    predicate,
    kind: "literal",
    datatype: `${XSD}string`,
    guards: {
      ...(minLength !== undefined && { minLength }),
      ...(nonBlank !== undefined && { nonBlank }),
      ...(sanitize !== undefined && { sanitizeText: sanitize }),
    },
  });
  return {
    field,
    either: { iri, text },
    mapper: {
      as: (term) =>
        (term as unknown as Term).termType === "NamedNode"
          ? { iri: iri.mapper.as(term) }
          : { text: text.mapper.as(term) },
      from: ((value: LinkOrText, factory: DataFactory) =>
        "iri" in value
          ? safeNamedNodeFrom(value.iri, factory)
          : text.mapper.from(value.text as never, factory)) as unknown as DatatypeMapper["from"],
      jsType: "link-or-text",
    },
  };
}

/** Send a link-or-text value through the plan of its kind; undefined if either refuses it. */
function throughEither(
  plan: FieldPlan,
  value: unknown,
  step: (plan: FieldPlan, value: string) => unknown,
): LinkOrText | undefined {
  const given = plan.either && linkOrText(value);
  if (!given || !plan.either) return undefined;
  if ("iri" in given) {
    const iri = step(plan.either.iri, given.iri);
    return typeof iri === "string" ? { iri } : undefined;
  }
  const text = step(plan.either.text, given.text);
  return typeof text === "string" ? { text } : undefined;
}

function planField(field: ManifestField): FieldPlan {
  if (field.kind === "either") return planEither(field);
  const mapper =
    field.kind === "iri"
      ? iriMapper()
      : fieldLiteralMapper(field.datatype as string, field.decimal);
  return { field, mapper };
}

/** Concept identities cannot be repaired by normalization or silently discarded on writes. */
function assertIriEnumValue(field: ManifestField, value: unknown, allowAbsent = true): void {
  if (
    field.guards?.iriEnum &&
    !(allowAbsent && value === undefined) &&
    (typeof value !== "string" || !field.in?.includes(value))
  )
    throw new TypeError(`field ${field.name} requires a member of its closed IRI enumeration`);
}

/**
 * An exact decimal is supplied as its lexical string. A number (or any other non-string)
 * already lost the scale the mapping exists to keep, so the write throws instead of
 * silently clearing the stored value. A malformed STRING keeps the drop policy.
 */
function assertExactDecimalInput(field: ManifestField, value: unknown): void {
  if (field.decimal !== undefined && value != null && typeof value !== "string")
    throw new TypeError(
      `field ${field.name} is an exact decimal: supply its lexical string, not a ${typeof value}`,
    );
}

/** Enum reads compare RDF identity BEFORE conversion can erase lexical spelling. */
function enumTermMatches(doc: TermWrapper, plan: FieldPlan, term: Term): boolean {
  const { field, mapper } = plan;
  if (field.in === undefined) return true;
  return field.in.some(
    (member) =>
      tryRead(() => {
        const canonical = mapper.from(member as never, doc.factory);
        return term.termType === "Literal" && canonical.termType === "Literal"
          ? term.value === canonical.value &&
              term.datatype.value === canonical.datatype.value &&
              term.language === canonical.language
          : term.termType === "NamedNode" &&
              canonical.termType === "NamedNode" &&
              term.value === canonical.value;
      }) === true,
  );
}

function sanitizeLiteral(plan: FieldPlan, value: unknown): unknown {
  if (plan.either) return throughEither(plan, value, sanitizeLiteral);
  return plan.field.kind === "literal" &&
    plan.mapper.jsType === "string" &&
    typeof value === "string" &&
    plan.mapper.lexicalValid === undefined &&
    plan.field.guards?.stringPattern === undefined &&
    plan.field.guards?.sanitizeText !== false
    ? sanitizeText(value)
    : value;
}

/** Whether a field is an IRI field carrying the http(s)-only scheme guard. */
function hasIriSchemeGuard(field: ManifestField): boolean {
  return field.kind === "iri" && field.guards?.iriScheme !== undefined;
}

function fieldIri(field: ManifestField, value: unknown): string | undefined {
  const iri = httpIriOrUndefined(value);
  if (iri === undefined || (field.guards?.iriScheme === "https" && !iri.startsWith("https:")))
    return undefined;
  // sh:in names RDF identities. Scheme policy may filter a member, never rewrite
  // it or admit a normalized lookalike that is absent from the enumeration.
  if (field.in !== undefined)
    return typeof value === "string" && field.in.includes(value) ? value : undefined;
  return iri;
}

/** JS projection policy, applied only after the raw RDF term passed its constraints. */
function projectValue(plan: FieldPlan, value: unknown): unknown {
  if (plan.either) return throughEither(plan, value, projectValue);
  return hasIriSchemeGuard(plan.field)
    ? fieldIri(plan.field, value)
    : applyDatatypeValidity(plan.mapper, value);
}

/** All term/lexical constraints precede scheme-policy normalization on reads. */
function readTerm(doc: TermWrapper, plan: FieldPlan, term: Term): unknown {
  if (plan.either) {
    const key = term.termType === "NamedNode" ? "iri" : "text";
    const value = readTerm(doc, plan.either[key], term);
    return value === undefined ? undefined : { [key]: value };
  }
  const { field, mapper } = plan;
  if (!enumTermMatches(doc, plan, term)) return undefined;
  const raw = tryRead(() => mapper.as(new TermWrapper(term, doc.dataset, doc.factory)));
  // IRI lexical safety is projection policy: the bookmark contract permits the
  // scheme filter to remove URL noise. Term kind and SHACL lexical guards still
  // inspect the original spelling; literal datatype checks never repair input.
  const valid =
    field.kind === "iri"
      ? typeof raw === "string"
        ? raw
        : undefined
      : applyDatatypeValidity(mapper, raw);
  const checked = applyScalarGuards(field, valid);
  return projectValue(plan, checked);
}

/**
 * SameValueZero equality (native `Set` semantics: NaN matches NaN; +0 matches -0),
 * extended with `Date` VALUE equality: every read mints a fresh `Date` object, so
 * identity comparison would make `delete(date)` on a dateTime set always miss.
 */
function sameValueZero(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  const [x, y] = [linkOrText(a), linkOrText(b)];
  if (x && y) return "iri" in x ? "iri" in y && x.iri === y.iri : "text" in y && x.text === y.text;
  return (
    a === b ||
    (typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b))
  );
}

/**
 * Apply the CLOSED, DATA-ONLY value guards (numeric range + string length /
 * non-blank) fail-closed: a value violating a guard is DROPPED (→ `undefined`),
 * never coerced. Numbers are gated by `minInclusive`/`maxInclusive`; strings by
 * `minLength` and the singleton `nonBlank` (whitespace-only) drop. Applied on every
 * read, write, and set-member boundary regardless of the value's provenance.
 */
export function applyScalarGuards(field: ManifestField, value: unknown): unknown {
  if (field.in !== undefined && !field.in.some((member) => sameValueZero(member, value)))
    return undefined;
  const g = field.guards;
  if (g === undefined) return value;
  // Exact decimal bounds compare lexicals by value; no JS number is involved.
  if (
    field.decimal !== undefined &&
    (g.minInclusive !== undefined || g.maxInclusive !== undefined) &&
    !exactDecimalWithinBounds(value, g.minInclusive, g.maxInclusive)
  )
    return undefined;
  if (typeof value === "number") {
    const hasRange = g.minInclusive !== undefined || g.maxInclusive !== undefined;
    // NaN is unordered — both comparisons are false, so it would slip a range guard;
    // reject it explicitly when any range bound is declared (fail-closed).
    if (hasRange && Number.isNaN(value)) return undefined;
    if (g.minInclusive !== undefined && value < g.minInclusive) return undefined;
    if (g.maxInclusive !== undefined && value > g.maxInclusive) return undefined;
  }
  if (typeof value === "string") {
    if (
      g.iriPattern !== undefined &&
      !value.startsWith("https://") &&
      !(g.iriPattern === "http-https" && value.startsWith("http://"))
    )
      return undefined;
    // minLength counts Unicode CODE POINTS (not UTF-16 code units) to match
    // SHACL/XSD character-length semantics for astral characters.
    if (g.minLength !== undefined && [...value].length < g.minLength) return undefined;
    if (g.nonBlank === true && value.trim() === "") return undefined;
    if (g.stringPattern !== undefined && !matchesStringPattern(g.stringPattern, value))
      return undefined;
  }
  return value;
}

/**
 * Drop a value that does not conform to its datatype's narrowed value space, fail-
 * closed on every read + write + set-member boundary:
 *   - a NUMERIC field requires a `number` — a non-number (e.g. the STRING `"-1"`) is
 *     dropped, so it can never be serialized as a typed numeric literal
 *     (`"-1"^^xsd:positiveInteger`) — then the datatype's value space is enforced by
 *     its `numericValid` (integer subtypes: safe-integer + sign/range; decimal:
 *     finite; float/double: any number, incl. the permitted NaN/INF/-INF);
 *   - a string outside a `lexicalValid` lexical space (e.g. `xsd:duration`) is dropped.
 */
function applyDatatypeValidity(mapper: DatatypeMapper, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (mapper.jsType === "number") {
    if (typeof value !== "number") return undefined;
    if (mapper.numericValid && !mapper.numericValid(value)) return undefined;
    return value;
  }
  if (mapper.jsType === "string") {
    // A string-mapped field requires a string — a non-string (e.g. `set.add(123)` on
    // an xsd:duration set) is dropped fail-closed rather than reaching the serializer.
    if (typeof value !== "string") return undefined;
    if (mapper.lexicalValid && !mapper.lexicalValid(value)) return undefined;
    return value;
  }
  if (mapper.jsType === "date") {
    // A date field requires a TIME-VALID `Date` — a non-Date, or an `Invalid Date`
    // (whose `toISOString()` would throw the write, and which must never surface on
    // read), is dropped fail-closed like every other malformed value.
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return undefined;
    return value;
  }
  if (mapper.jsType === "boolean" && typeof value !== "boolean") return undefined;
  return value;
}

/**
 * Lazily yield the OBJECT terms of `(subject, predicate, *)` WITHOUT materialising the
 * full match — so a caller can stop early after a bounded number of reads. Prefers n3's
 * lazy `readQuads` generator (which yields on demand and can be abandoned mid-stream);
 * falls back to the RDF/JS `DatasetCore.match` for a non-n3 dataset (correct, if eager).
 * This is the streaming primitive the bounded single-link resolver relies on.
 */
function* matchObjects(dataset: DatasetCore, subject: Term, predicate: Term): Generator<Term> {
  const lazy = (
    dataset as unknown as {
      readQuads?: (s: Term, p: Term, o: Term | null, g: Term | null) => Iterable<{ object: Term }>;
    }
  ).readQuads;
  if (typeof lazy === "function") {
    for (const q of lazy.call(dataset, subject, predicate, null, null)) yield q.object;
    return;
  }
  for (const q of dataset.match(subject, predicate, null, null)) yield q.object;
}

/** The write-side guards of a link-or-text value, in the order an ordinary field has them. */
function guardEither(plan: FieldPlan, value: unknown): LinkOrText | undefined {
  return throughEither(plan, value, (sub, given) =>
    applyScalarGuards(sub.field, projectValue(sub, given)),
  );
}

/**
 * Wrap a live set so every `add` AND every read (iteration / has / size / forEach)
 * passes through the datatype + scalar guards fail-closed — a direct
 * `wrapper.field.add("P1W")` (xsd:duration) or `.add(0)` (minInclusive 1) can no
 * longer land an invalid member, and a pre-existing invalid member in untrusted pod
 * data is not surfaced on read. Reads validate raw terms before projection;
 * writes validate the term spelling that will actually be stored.
 * The base writes through @rdfjs/wrapper, while reads isolate malformed raw terms.
 */
function makeGuardedSet(
  doc: TermWrapper,
  predicate: string,
  base: Set<unknown>,
  field: ManifestField,
  mapper: DatatypeMapper,
): Set<unknown> {
  const plan = field.kind === "either" ? planField(field) : { field, mapper };
  const guard = (value: unknown): unknown => {
    if (plan.either) return guardEither(plan, value);
    // For an IRI-scheme field, CANONICALISE first (strip padding, normalise) so the
    // scalar guards (e.g. minLength) evaluate the STORED canonical form, not the raw
    // padded input — otherwise a padded IRI could pass minLength then be stored short.
    const v = projectValue(plan, value);
    return applyScalarGuards(field, v);
  };
  // Read members from the RAW dataset, mapping each object term inside `tryRead` so a
  // malformed member (e.g. a hostile literal on a numeric predicate that would make
  // the @rdfjs/wrapper mapper throw) is DROPPED fail-closed rather than aborting the
  // whole read (iteration / size / parse). Only guard-passing members surface, deduped.
  const validMembers = (): unknown[] => {
    const out: unknown[] = [];
    const seen = new Set<string>();
    const push = (g: unknown) => {
      if (g === undefined) return;
      // Dedup by VALUE. `String(date)` drops milliseconds (two distinct instants in
      // the same second would wrongly dedup), so a Date keys by its ISO instant.
      const key = g instanceof Date ? g.toISOString() : plan.either ? JSON.stringify(g) : String(g);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(g);
    };
    const pred = doc.factory.namedNode(predicate);
    for (const q of doc.dataset.match(doc as unknown as Term, pred, null, null)) {
      push(readTerm(doc, plan, q.object));
    }
    return out;
  };
  const guarded: Set<unknown> = {
    add(value: unknown) {
      assertIriEnumValue(field, value, false);
      assertExactDecimalInput(field, value);
      let member = sanitizeLiteral(plan, value);
      if (field.guards?.trim && typeof member === "string") member = member.trim();
      if (field.guards?.dropBlank && (member === "" || member === undefined || member === null))
        return guarded;
      const g = guard(member);
      if (g !== undefined) base.add(g);
      return guarded;
    },
    delete(value: unknown) {
      // Query the projected value; shape constraints apply to stored RDF terms,
      // whose lexical length may differ from this normalized JS value.
      const g = projectValue(plan, value);
      if (g === undefined) return false;
      // Remove every stored member whose GUARDED (canonical) form matches — a
      // non-canonical equivalent (`<http://x.org>` vs `http://x.org/`, `"01"^^integer`
      // vs `1`, `"0.00000010"^^decimal` vs `1e-7`) is still deleted. `base.delete(g)`
      // would serialise only the CANONICAL literal and miss the stored quad, so the
      // raw dataset quads are scanned + compared by SameValueZero and deleted directly.
      let deleted = false;
      const pred = doc.factory.namedNode(predicate);
      for (const q of [...doc.dataset.match(doc as unknown as Term, pred, null, null)]) {
        const gm = readTerm(doc, plan, q.object);
        if (gm !== undefined && sameValueZero(gm, g)) {
          doc.dataset.delete(q);
          deleted = true;
        }
      }
      return deleted;
    },
    has(value: unknown) {
      const g = projectValue(plan, value);
      // Membership by the SAME equality `delete` uses ({@link sameValueZero}: a NaN
      // member matches `has(NaN)` like a native `Set`, and a `Date` compares by
      // INSTANT) — every read mints a fresh `Date` object, so `Array.includes`
      // (object identity for Dates) would report `false` for the very member that
      // `delete(sameInstant)` removes, making has/delete inconsistent.
      return g !== undefined && validMembers().some((m) => sameValueZero(m, g));
    },
    clear() {
      base.clear();
    },
    forEach(callback: (v: unknown, v2: unknown, s: Set<unknown>) => void, thisArg?: unknown) {
      for (const v of validMembers()) callback.call(thisArg, v, v, guarded);
    },
    *keys() {
      yield* validMembers();
    },
    *values() {
      yield* validMembers();
    },
    *entries() {
      for (const value of validMembers()) yield [value, value] as [unknown, unknown];
    },
    *[Symbol.iterator]() {
      yield* validMembers();
    },
    get size() {
      return validMembers().length;
    },
    [Symbol.toStringTag]: "Set",
  } as Set<unknown>;
  return guarded;
}

/** Select the guarded RAW singleton using the documented canonical-first policy. */
function readSingleTerm(doc: TermWrapper, plan: FieldPlan): { term?: Term; present: boolean } {
  const { field } = plan;
  let present = false;
  for (const predicate of [field.predicate, ...(field.aliasPredicates ?? [])]) {
    // Migration reads deliberately resolve canonical first. Check DISTINCT raw
    // terms per predicate before mapping; ambiguity never falls back to aliases.
    let object: Term | undefined;
    for (const candidate of matchObjects(
      doc.dataset,
      doc as unknown as Term,
      doc.factory.namedNode(predicate),
    )) {
      if (object !== undefined && !object.equals(candidate)) return { present: true };
      object = candidate;
    }
    if (object === undefined) continue;
    present = true;
    if (field.maxCount === 0) return { present };
    // Undefined alone triggers fallback: false, zero and the empty string win.
    if (readTerm(doc, plan, object) !== undefined) return { term: object, present };
  }
  return { present };
}

/** Read a single (non-set) field's value, applying read-side guards, fail-closed. */
function readSingle(doc: TermWrapper, plan: FieldPlan): unknown {
  const { field } = plan;
  const { term, present } = readSingleTerm(doc, plan);
  if (term !== undefined) {
    if (field.hasValue && !term.equals(constraintTerm(field.hasValue.term, doc.factory)))
      return undefined;
    return readTerm(doc, plan, term);
  }
  // A present but malformed value must never be masked by a configured default.
  return !present &&
    !field.guards?.requiredFailClosed &&
    !field.hasValue &&
    field.maxCount !== 0 &&
    field.default !== undefined
    ? applyScalarGuards(field, projectValue(plan, field.default))
    : undefined;
}

/** Live set for a set field (mutations write through @rdfjs/wrapper's SetFrom). */
function predicateSet(doc: TermWrapper, plan: FieldPlan): Set<unknown> {
  const { field, mapper } = plan;
  if (!isSafeAbsoluteIri(field.predicate)) throw new TypeError("unsafe field predicate");
  const base = SetFrom.subjectPredicate(
    doc,
    field.predicate,
    mapper.as as ITermAsValueMapping<unknown>,
    mapper.from as unknown as ITermFromValueMapping<unknown>,
  );
  // Every set uses the raw-term, per-member tryRead path, including strings and booleans.
  return makeGuardedSet(doc, field.predicate, base as Set<unknown>, field, mapper);
}

/** Delete raw alias quads too, including malformed values a mapper would drop. */
function clearAliases(doc: TermWrapper, field: ManifestField): void {
  for (const alias of field.aliasPredicates ?? []) {
    const predicate = doc.factory.namedNode(alias);
    for (const quad of doc.dataset.match(doc as unknown as Term, predicate, null, null)) {
      doc.dataset.delete(quad);
    }
  }
}

/** Keep raw identities, even when several terms project to the same JS value. */
function retainedSetTerms(doc: TermWrapper, plan: FieldPlan): Term[] {
  const terms: Term[] = [];
  for (const predicate of [plan.field.predicate, ...(plan.field.aliasPredicates ?? [])]) {
    for (const term of matchObjects(
      doc.dataset,
      doc as unknown as Term,
      doc.factory.namedNode(predicate),
    )) {
      if (readTerm(doc, plan, term) !== undefined) terms.push(term);
    }
  }
  return terms;
}

/** Move retained terms through identity mappers, never through the JS writer. */
function replaceFieldTerms(doc: TermWrapper, plan: FieldPlan, terms: Term[]): void {
  if (!isSafeAbsoluteIri(plan.field.predicate)) throw new TypeError("unsafe field predicate");
  const canonical = SetFrom.subjectPredicate(
    doc,
    plan.field.predicate,
    TermAs.term,
    TermFrom.itself,
  );
  clearAliases(doc, plan.field);
  canonical.clear();
  for (const term of terms) {
    // Revalidate the original term, not its normalized/deduplicated projection.
    if (readTerm(doc, plan, term) !== undefined) canonical.add(term);
  }
}

/** A live union of guarded predicate sets; every mutation migrates retained values. */
function fieldSet(
  doc: TermWrapper,
  plan: FieldPlan,
  beforeWrite: () => void = () => {},
): Set<unknown> {
  const canonical = predicateSet(doc, plan);
  const aliases = plan.field.aliasPredicates ?? [];
  if (aliases.length === 0) return canonical;
  const sets = [
    canonical,
    ...aliases.map((predicate) =>
      predicateSet(doc, {
        ...plan,
        field: { ...plan.field, predicate },
      }),
    ),
  ];
  const members = (): unknown[] => {
    const out: unknown[] = [];
    for (const set of sets)
      for (const value of set) {
        if (!out.some((other) => sameValueZero(other, value))) out.push(value);
      }
    return out;
  };
  const union: Set<unknown> = {
    add(value) {
      assertIriEnumValue(plan.field, value, false);
      assertExactDecimalInput(plan.field, value);
      beforeWrite();
      // Retained terms were migrated verbatim. Normalize only new members.
      canonical.add(value);
      return union;
    },
    delete(value) {
      beforeWrite();
      return canonical.delete(value);
    },
    clear() {
      beforeWrite();
      canonical.clear();
    },
    has(value) {
      return sets.some((set) => set.has(value));
    },
    forEach(callback, thisArg?) {
      for (const value of members()) callback.call(thisArg, value, value, union);
    },
    *keys() {
      yield* members();
    },
    *values() {
      yield* members();
    },
    *entries() {
      for (const value of members()) yield [value, value] as [unknown, unknown];
    },
    *[Symbol.iterator]() {
      yield* members();
    },
    get size() {
      return members().length;
    },
    [Symbol.toStringTag]: "Set",
  } as Set<unknown>;
  return union;
}

/** Write a single (non-set) field's value, applying write-side guards, fail-closed. */
function writeSingle(doc: TermWrapper, plan: FieldPlan, value: unknown): void {
  const { field, mapper } = plan;
  assertIriEnumValue(field, value);
  assertExactDecimalInput(field, value);
  if (!isSafeAbsoluteIri(field.predicate)) throw new TypeError("unsafe field predicate");
  clearAliases(doc, field);
  let v = value;
  if (plan.either) {
    OptionalAs.object(
      doc,
      field.predicate,
      guardEither(plan, sanitizeLiteral(plan, v)) as never,
      mapper.from as unknown as (value: never, f: DataFactory) => Term,
    );
    return;
  }
  if (field.kind === "iri") {
    // An IRI value must be a string; the scheme filter (when present) also
    // canonicalises. A non-string is dropped fail-closed BEFORE the scalar guards, so
    // it can never reach NamedNodeFrom.string or slip a minLength/nonBlank guard.
    if (hasIriSchemeGuard(field)) v = fieldIri(field, v);
    else v = applyDatatypeValidity(mapper, v);
    v = applyScalarGuards(field, v); // scalar guards (e.g. minLength) apply to IRI writes too
    OptionalAs.object(
      doc,
      field.predicate,
      v as never,
      safeNamedNodeFrom as (value: never, f: DataFactory) => Term,
    );
    return;
  }
  // Literal field: sanitize a string value; DROP a non-string value fail-closed
  // (a mistyped value must never be coerced into garbage or throw the write). A
  // NARROWED-lexical datatype (e.g. xsd:duration) is NOT sanitized — sanitising first
  // would silently REPAIR an invalid value (`"PT30M\u0000"` → `"PT30M"`); it is
  // validated RAW by applyDatatypeValidity below, so an invalid input drops fail-closed.
  if (v !== undefined && mapper.jsType === "string") {
    v = typeof v === "string" ? sanitizeLiteral(plan, v) : undefined;
  }
  // Lexical validity (e.g. xsd:duration) + numeric-range / string-length guards.
  v = applyDatatypeValidity(mapper, v);
  v = applyScalarGuards(field, v);
  OptionalAs.object(
    doc,
    field.predicate,
    v as never,
    mapper.from as unknown as (value: never, f: DataFactory) => Term,
  );
}

/** Ordered links follow exact, safe same-document http(s) NamedNodes, like composites. */
function orderedItemIri(doc: TermWrapper, term: Term): boolean {
  return (
    term.termType === "NamedNode" &&
    isSafeAbsoluteIri(term.value) &&
    /^https?:\/\//i.test(term.value) &&
    term.value.split("#", 1)[0] === doc.value.split("#", 1)[0] &&
    term.value !== doc.value.split("#", 1)[0] &&
    term.value !== doc.value
  );
}

/** Items reuse the scalar reader/writer; cardinality on the outer field counts items. */
function orderedValuePlan(plan: FieldPlan): FieldPlan {
  const {
    ordered,
    collection: _collection,
    minCount: _min,
    maxCount: _max,
    ...scalar
  } = plan.field;
  if (!ordered) throw new TypeError("ordered descriptor is required");
  return { mapper: plan.mapper, field: { ...scalar, predicate: ordered.value } };
}

/** Undefined means the WHOLE field is invalid, including ambiguous positions. */
function readOrdered(doc: TermWrapper, plan: FieldPlan, scope?: ParseScope): unknown[] | undefined {
  const { field } = plan;
  const ordered = field.ordered;
  if (!ordered) return undefined;
  let reads = 0;
  const consume = () => ++reads <= MAX_CLASS_READS;
  const single = (subject: Term, predicate: string): Term | undefined => {
    let value: Term | undefined;
    for (const term of matchObjects(doc.dataset, subject, doc.factory.namedNode(predicate))) {
      if (!consume() || (value && !value.equals(term))) return undefined;
      value = term;
    }
    return value;
  };
  const items = new Set<string>();
  const positions = new Set<number>();
  const values: { position: number; value: unknown }[] = [];
  const valuePlan = orderedValuePlan(plan);
  for (const term of matchObjects(
    doc.dataset,
    doc as unknown as Term,
    doc.factory.namedNode(field.predicate),
  )) {
    if (!consume() || !orderedItemIri(doc, term)) return undefined;
    if (items.has(term.value)) continue;
    items.add(term.value);
    if (
      items.size > MAX_ORDERED_ITEMS ||
      (field.maxCount !== undefined && items.size > field.maxCount)
    )
      return undefined;
    if (!hasDatasetClass(doc, term.value, [ordered.itemClass], undefined, scope, consume))
      return undefined;
    const positionTerm = single(term, ordered.position);
    if (positionTerm?.termType !== "Literal" || positionTerm.datatype.value !== `${XSD}integer`)
      return undefined;
    const position = tryRead(() => readLiteral(positionTerm));
    if (
      typeof position !== "number" ||
      !Number.isSafeInteger(position) ||
      (ordered.minPosition !== undefined && position < ordered.minPosition) ||
      positions.has(position)
    )
      return undefined;
    positions.add(position);
    const valueTerm = single(term, ordered.value);
    if (!valueTerm) return undefined;
    const value = readTerm(doc, valuePlan, valueTerm);
    if (value === undefined) return undefined;
    values.push({ position, value });
  }
  if (items.size < Math.max(field.minCount ?? 0, field.guards?.requiredFailClosed ? 1 : 0))
    return undefined;
  return values.sort((a, b) => a.position - b.position).map(({ value }) => value);
}

/**
 * Stage replacement before migration/mutation; no raw quad construction or foreign deletion.
 *
 * The getter returns `undefined` both for an absent field and for a present but invalid
 * one, so a snapshot edit (`w.x = [...(w.x ?? []), item]`) after an untrusted append
 * would silently discard every valid item. An ordinary write therefore refuses to replace
 * a field whose current links fail {@link readOrdered}; only {@link resetOrderedField}
 * (`discardInvalid`) explicitly discards them (and skips the stored-link cap, so a field
 * flooded past {@link MAX_ORDERED_ITEMS} links stays repairable).
 */
function writeOrdered(
  doc: TermWrapper,
  plan: FieldPlan,
  raw: unknown,
  beforeWrite = () => {},
  discardInvalid = false,
): void {
  const { field } = plan;
  const ordered = field.ordered;
  if (!ordered) throw new TypeError("ordered descriptor is required");
  if (
    [field.predicate, ordered.position, ordered.value, ordered.itemClass].some(
      (iri) => !isSafeAbsoluteIri(iri),
    )
  )
    throw new TypeError("unsafe ordered field IRI");
  if (raw !== undefined && !Array.isArray(raw))
    throw new TypeError(`field ${field.name} requires an array`);
  const members: unknown[] = raw ?? [];
  if (members.length > MAX_ORDERED_ITEMS)
    throw new TypeError(`field ${field.name} exceeds the ${MAX_ORDERED_ITEMS}-item cap`);
  if (!discardInvalid) {
    const present = !matchObjects(
      doc.dataset,
      doc as unknown as Term,
      doc.factory.namedNode(field.predicate),
    ).next().done;
    if (present && readOrdered(doc, plan) === undefined)
      throw new TypeError(
        `field ${field.name} holds invalid ordered data; refusing to replace it implicitly ` +
          `(use resetOrderedField to discard it explicitly)`,
      );
  }
  const output = new Store([...doc.dataset.match()]);
  const focus = new TermWrapper(doc as unknown as Term, output, doc.factory);
  const links = SetFrom.subjectPredicate(focus, field.predicate, TermAs.term, TermFrom.itself);
  const documentIri = doc.value.split("#", 1)[0] as string;
  const itemPrefix = `${documentIri}#${field.name}-`;
  let oldItems = 0;
  for (const term of links) {
    if (++oldItems > MAX_ORDERED_ITEMS && !discardInvalid)
      throw new TypeError(`field ${field.name} exceeds the ${MAX_ORDERED_ITEMS}-item cap`);
    if (
      !orderedItemIri(doc, term) ||
      !term.value.startsWith(itemPrefix) ||
      !/^[1-9][0-9]*$/.test(term.value.slice(itemPrefix.length)) ||
      !output.countQuads(term.value, RDF_TYPE, ordered.itemClass, null)
    )
      continue;
    // A shared item is never ours to delete, even when another owner uses the same field.
    const exclusive = output
      .getQuads(null, null, term.value, null)
      .every(
        (q) => q.subject.equals(doc as unknown as Term) && q.predicate.value === field.predicate,
      );
    if (!exclusive) continue;
    for (const quad of output.getQuads(term.value, null, null, null)) {
      if (
        [ordered.position, ordered.value].includes(quad.predicate.value) ||
        (quad.predicate.value === RDF_TYPE &&
          quad.object.termType === "NamedNode" &&
          quad.object.value === ordered.itemClass)
      )
        output.delete(quad);
    }
  }
  links.clear();
  const valuePlan = orderedValuePlan(plan);
  let index = 0;
  let suffix = 0;
  for (const member of members) {
    let term: Term;
    do {
      const iri = subjectIri(documentIri, `${field.name}-${++suffix}`);
      term = doc.factory.namedNode(iri);
      if (!/^https?:\/\//i.test(iri))
        throw new TypeError("ordered item requires a same-document http(s) subject");
      // A cleaned-up item IRI is reused only once nothing remains on it: leftover
      // annotations (or planted triples) must not migrate onto a different member.
    } while (
      term.value === doc.value ||
      output.countQuads(term.value, null, null, null) ||
      output.countQuads(null, null, term.value, null)
    );
    const item = new TermWrapper(term, output, doc.factory);
    writeSingle(item, valuePlan, member);
    if (readSingle(item, valuePlan) === undefined) {
      suffix--;
      continue;
    }
    index++;
    SetFrom.subjectPredicate(item, RDF_TYPE, NamedNodeAs.string, safeNamedNodeFrom).add(
      ordered.itemClass,
    );
    writeSingle(
      item,
      planField({
        name: "position",
        predicate: ordered.position,
        kind: "literal",
        datatype: `${XSD}integer`,
      }),
      index,
    );
    links.add(term);
  }
  if (index < Math.max(field.minCount ?? 0, field.guards?.requiredFailClosed ? 1 : 0))
    throw new TypeError(`field ${field.name} violates sh:minCount`);
  if (field.maxCount !== undefined && index > field.maxCount)
    throw new TypeError(`field ${field.name} violates sh:maxCount`);
  // Capture the explicit delta before migration, preserving its unrelated canonicalisation.
  const removed = [...doc.dataset.match()].filter((q) => !output.has(q));
  const added = [...output].filter((q) => !doc.dataset.has(q));
  beforeWrite();
  for (const quad of removed) doc.dataset.delete(quad);
  for (const quad of added) doc.dataset.add(quad);
}

/** Per Wrapper prototype: the explicit discarding writer of each ordered field. */
const orderedResetters = new WeakMap<
  object,
  Map<string, (doc: TermWrapper, values: unknown) => void>
>();

/**
 * Explicitly replace an ordered field EVEN WHEN its current data is invalid, discarding
 * every existing owner link (and cleaning up genuine minted items exactly as an ordinary
 * replacement does). The ordinary setter refuses to replace a present-but-invalid field,
 * because its getter returns `undefined` and a snapshot edit would silently delete the
 * valid items. Call this only after deciding the stored list may be lost. `values`
 * defaults to `[]` (clear) and obeys the same cap, array and outer-cardinality checks.
 */
export function resetOrderedField(
  wrapper: EntityWrapper,
  fieldName: string,
  values: readonly unknown[] = [],
): void {
  let proto: object | null = Object.getPrototypeOf(wrapper);
  for (let depth = 0; proto !== null && depth < 32; depth++) {
    const reset = orderedResetters.get(proto)?.get(fieldName);
    if (reset) {
      reset(wrapper, values);
      return;
    }
    proto = Object.getPrototypeOf(proto);
  }
  throw new TypeError(`${fieldName} is not an ordered field of this wrapper`);
}

/**
 * Build a Wrapper class that stamps `typeIris` (via `mark`) and installs a per-field
 * accessor for each plan (a live set for a set field; a guarded getter/setter for a
 * single field). Shared by the flat entity and by every composite node — so a node's
 * flat fields go through the exact same audited read/write path as a flat entity's.
 */
function makeWrapperClass(
  owner: ShapeOwner,
  plans: FieldPlan[],
  context: MigrationContext,
): EntityWrapperConstructor {
  const { typeIris, aliasTypeIris = [] } = owner;
  const beforeWrite = (doc: TermWrapper, field?: ManifestField) =>
    migrateBeforeWrite(doc, context, { owner, iri: doc.value, field });
  class Wrapper extends TermWrapper {
    constructor(term: string | Term, dataset: DatasetCore, factory: DataFactory) {
      // A model Wrapper represents a named subject, never a literal or blank node.
      if (typeof term !== "string" && term.termType !== "NamedNode") {
        throw new TypeError("model subject must be a NamedNode");
      }
      subjectIri(typeof term === "string" ? term : term.value);
      super(typeof term === "string" ? factory.namedNode(term) : term, dataset, factory);
    }
    get id(): string {
      return this.value;
    }
    get types(): Set<string> {
      // A type write can make this node a focus of a constrained shape, so it is validated;
      // like main, it performs no alias migration.
      return hasWriteConstraints(context)
        ? guardedWriteSet(this, context, { owner, iri: this.value }, typeSet, false)
        : typeSet(this);
    }
    get isInstance(): boolean {
      return hasDatasetClass(this, this.value, [...typeIris, ...aliasTypeIris]);
    }
    mark(): this {
      if (hasWriteConstraints(context)) {
        stagedWrite(this, context, { owner, iri: this.value }, (staged) => {
          for (const t of typeIris) typeSet(staged).add(t);
        });
      } else {
        beforeWrite(this);
        for (const t of typeIris) this.types.add(t);
      }
      return this;
    }
  }

  const resetters = new Map<string, (doc: TermWrapper, values: unknown) => void>();
  orderedResetters.set(Wrapper.prototype, resetters);
  for (const plan of plans) {
    const { field } = plan;
    if (field.collection === "ordered") {
      resetters.set(field.name, (doc, values) => {
        // The explicit reset rewrites the same item nodes as the setter, so it is staged and
        // validated exactly like the setter whenever a write constraint applies.
        if (hasWriteConstraints(context)) {
          stagedWrite(doc, context, { owner, iri: doc.value, field }, (staged) =>
            writeOrdered(staged, plan, values, undefined, true),
          );
        } else {
          writeOrdered(doc, plan, values, () => beforeWrite(doc, field), true);
        }
      });
      Object.defineProperty(Wrapper.prototype, field.name, {
        get(this: TermWrapper) {
          return readOrdered(this, plan);
        },
        set(this: TermWrapper, value: unknown) {
          // An ordered write rewrites item nodes (types, positions, values) that a co-typed
          // shape or a checkAlso owner may constrain, so it is staged and validated too.
          if (hasWriteConstraints(context)) {
            stagedWrite(this, context, { owner, iri: this.value, field }, (staged) =>
              writeOrdered(staged, plan, value),
            );
          } else {
            writeOrdered(this, plan, value, () => beforeWrite(this, field));
          }
        },
        enumerable: false,
        configurable: true,
      });
    } else if (field.collection === "set") {
      Object.defineProperty(Wrapper.prototype, field.name, {
        get(this: TermWrapper) {
          if (!hasWriteConstraints(context))
            return fieldSet(this, plan, () => beforeWrite(this, field));
          return guardedWriteSet(this, context, { owner, iri: this.value, field }, (staged) =>
            fieldSet(staged, plan),
          );
        },
        enumerable: false,
        configurable: true,
      });
    } else {
      Object.defineProperty(Wrapper.prototype, field.name, {
        get(this: TermWrapper) {
          return readSingle(this, plan);
        },
        set(this: TermWrapper, value: unknown) {
          assertIriEnumValue(field, value);
          assertExactDecimalInput(field, value);
          if (hasWriteConstraints(context)) {
            stagedWrite(this, context, { owner, iri: this.value, field }, (staged) =>
              writeSingle(staged, plan, value),
            );
          } else {
            beforeWrite(this, field);
            writeSingle(this, plan, value);
          }
        },
        enumerable: false,
        configurable: true,
      });
    }
  }

  return Wrapper as unknown as EntityWrapperConstructor;
}

/**
 * Write one flat field's value from `data` onto `doc` (the build per-field logic: set
 * members through the guarded set; a single value through {@link writeSingle}, applying
 * emptyStringDrop / defaultNow / materializeDefault). Shared by the flat + composite paths.
 */
function writeFlatField(doc: TermWrapper, plan: FieldPlan, data: EntityData): void {
  const { field } = plan;
  const raw = data[field.name];
  if (field.collection === "ordered") {
    writeOrdered(doc, plan, raw);
    return;
  }
  if (field.collection === "set") {
    if (field.guards?.iriEnum && raw !== undefined && !Array.isArray(raw))
      throw new TypeError(`field ${field.name} requires an array of IRI enumeration members`);
    const set = fieldSet(doc, plan);
    const members = Array.isArray(raw) ? raw : [];
    for (const member of members) set.add(member);
    return;
  }
  let v = sanitizeLiteral(plan, raw);
  // emptyStringDrop drops ONLY an empty string (not a valid falsy 0 / false).
  if (field.kind === "literal" && field.guards?.emptyStringDrop && v === "") v = undefined;
  if (v === undefined && field.defaultNow) v = new Date();
  if (v === undefined && field.materializeDefault && field.default !== undefined) {
    v = field.default;
  }
  writeSingle(doc, plan, v);
}

const compareAsText = (a: unknown, b: unknown): number => String(a).localeCompare(String(b));

/** Exact decimal members sort by VALUE; equal values (`1.0`, `1.00`) by code-unit order. */
function compareExactMembers(a: unknown, b: unknown): number {
  const x = a as string;
  const y = b as string;
  return compareExactDecimals(x, y) || (x < y ? -1 : x > y ? 1 : 0);
}

/** Count distinct raw identities, before deduplication of the guarded JS projection. */
function setTermsConform(doc: TermWrapper, plan: FieldPlan): boolean {
  const { field } = plan;
  const seen = new Set<string>();
  let validCount = 0;
  for (const predicate of [field.predicate, ...(field.aliasPredicates ?? [])]) {
    for (const term of matchObjects(
      doc.dataset,
      doc as unknown as Term,
      doc.factory.namedNode(predicate),
    )) {
      // RDF term identity, including RDF 1.2 literal base direction.
      const key = termKey(term);
      if (seen.has(key)) continue;
      seen.add(key);
      if (field.maxCount !== undefined && seen.size > field.maxCount) return false;
      if (readTerm(doc, plan, term) === undefined) {
        // A surviving member must never mask another raw member's Violation.
        if (field.guards?.requiredFailClosed) return false;
      } else {
        // Optional sets retain their filtering policy, but even their minimum
        // counts RDF identities, not the subsequently deduplicated JS values.
        validCount++;
      }
    }
  }
  const min = Math.max(field.minCount ?? 0, field.guards?.requiredFailClosed ? 1 : 0);
  return validCount >= min;
}

/** sh:node conformance checks EVERY raw value, even on optional fields. */
function flatTermsConform(doc: TermWrapper, plan: FieldPlan): boolean {
  const seen = new Set<string>();
  const { field } = plan;
  for (const predicate of [field.predicate, ...(field.aliasPredicates ?? [])]) {
    for (const term of matchObjects(
      doc.dataset,
      doc as unknown as Term,
      doc.factory.namedNode(predicate),
    )) {
      // RDF term identity, including RDF 1.2 literal base direction.
      const key = termKey(term);
      if (seen.has(key)) continue;
      seen.add(key);
      if (field.maxCount !== undefined && seen.size > field.maxCount) return false;
      if (readTerm(doc, plan, term) === undefined) return false;
    }
  }
  return seen.size >= Math.max(field.minCount ?? 0, field.guards?.requiredFailClosed ? 1 : 0);
}

/**
 * Read one flat field from `doc` into `data` (the parse per-field logic). Returns
 * `"reject"` on a required failure, or on any violated constraint in strict nested
 * validation. Root optional fields retain their drop/filter policy. Projection is
 * shared so a migration backstop observes exactly the same values as public parses.
 */
function readFlatFieldInto(
  doc: TermWrapper,
  plan: FieldPlan,
  data: EntityData,
  strict = false,
  scope?: ParseScope,
): "ok" | "reject" {
  if (plan.field.collection === "ordered") {
    const values = readOrdered(doc, plan, scope);
    if (values === undefined)
      return strict ||
        plan.field.guards?.requiredFailClosed ||
        plan.field.ordered?.severity === "Violation"
        ? "reject"
        : "ok";
    if (values.length) data[plan.field.name] = values;
    return "ok";
  }
  if (strict && !flatTermsConform(doc, plan)) return "reject";
  const { field } = plan;
  if (field.collection === "set") {
    if (!setTermsConform(doc, plan)) return field.guards?.requiredFailClosed ? "reject" : "ok";
    const members = [...fieldSet(doc, plan)];
    const arr = field.guards?.sortOnRead
      ? members.slice().sort(field.decimal !== undefined ? compareExactMembers : compareAsText)
      : members;
    if (arr.length > 0) data[field.name] = arr;
    return "ok";
  }
  const value = readSingle(doc, plan);
  if (value === undefined) {
    if (field.guards?.requiredFailClosed || field.hasValue?.severity === "Violation")
      return "reject";
    return "ok";
  }
  data[field.name] = value;
  return "ok";
}

/** The single write-IRI-link primitive — routes through @rdfjs/wrapper (never a hand-built triple). */
function writeIriLink(doc: TermWrapper, predicate: string, targetIri: string): void {
  if (!isSafeAbsoluteIri(predicate)) throw new TypeError("unsafe link predicate");
  OptionalAs.object(
    doc,
    predicate,
    targetIri as never,
    safeNamedNodeFrom as (value: never, f: DataFactory) => Term,
  );
}

/** A write-time migration must preserve every previously recognised projection. */
export class MigrationError extends Error {
  override readonly name = "MigrationError";
}

interface ReadBudget {
  visits: number;
  migration?: MigrationBudget;
  scope?: ParseScope;
  /** One invariant evaluator (and read budget) per top-level parse, created on first use. */
  invariants?: InvariantEvaluator;
}

interface MigrationBudget {
  reads: number;
}
function migrationRead(budget: MigrationBudget): void {
  if (++budget.reads > MAX_CLASS_READS)
    throw new MigrationError("alias migration exceeds the 10,000-read validation budget");
}

/** Count raw field reads as well as shape visits and class traversal during re-parsing. */
function migrationDataset(store: Store, budget: MigrationBudget): DatasetCore {
  return new Proxy(store, {
    get(target, key) {
      if (key === "readQuads")
        return function* (...args: Parameters<Store["readQuads"]>) {
          for (const quad of target.readQuads(...args)) {
            migrationRead(budget);
            yield quad;
          }
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

type ShapeOwner = ManifestEntity | ManifestNode;
interface MigrationRequest {
  owner: ShapeOwner;
  iri: string;
  /** A field write migrates this field; mark migrates only explicit type aliases. */
  field?: ManifestField;
}

/**
 * The manifests a write's migration is checked against. `manifest` owns the migration
 * (the full owning model for generated node views); `checkAlso` adds the preservation
 * checks of every other manifest the wrappers were defined from, so an override can only
 * ADD owning context and can never drop a check the primary manifest would run.
 */
interface MigrationContext {
  manifest: ModelManifest;
  checkAlso: readonly ModelManifest[];
}

/**
 * Prove that only one flat scalar projection can be involved in migration.
 * Recompute from the current manifest. A shared type, subclass edge or
 * additional migration context could bring other shapes into the audit.
 */
function isolatedScalarOwner(owner: ShapeOwner, context: MigrationContext) {
  if (
    context.checkAlso.length ||
    !("subject" in owner) ||
    owner.typeIris.length !== 1 ||
    owner.aliasTypeIris?.some((iri) => !isSafeAbsoluteIri(iri)) ||
    owner.fields.some(
      (f) => f.collection || f.predicate === RDFS_SUBCLASS || f.predicate === RDF_TYPE,
    )
  )
    return undefined;
  const types = new Set([...owner.typeIris, ...(owner.aliasTypeIris ?? [])]);
  const owners = invariantOwners(context.manifest.entities);
  for (const other of owners) {
    if (other === owner) continue;
    if (
      other.typeIris.some((type) => types.has(type)) ||
      other.aliasTypeIris?.some((type) => types.has(type))
    )
      return undefined;
  }
  return { types, ownerCount: owners.length };
}

/**
 * Limit a field migration to one subject only if it is the only possible
 * focus in the data, across all graphs. Require the worst case to fit the
 * audit too: copying fewer quads can change N3's type iteration order.
 */
function canLimitMigration(
  dataset: DatasetCore,
  context: MigrationContext,
  { owner, iri, field }: MigrationRequest,
): boolean {
  if (!field) return false;
  const scope = isolatedScalarOwner(owner, context);
  if (!scope) return false;
  // The caller can use a different N3 version, or just DatasetCore.
  // Iterate bound matches lazily, without materialising their filtered stores.
  for (const _ of dataset.match(null, N3DataFactory.namedNode(RDFS_SUBCLASS))) return false;
  let count = 0;
  for (const q of dataset.match(null, N3DataFactory.namedNode(RDF_TYPE))) {
    if (
      q.subject.termType !== "NamedNode" ||
      q.subject.value !== iri ||
      q.object.termType !== "NamedNode" ||
      !scope.types.has(q.object.value)
    )
      return false;
    if (++count > MAX_CLASS_READS) return false;
  }
  // Type scan + candidate/class checks + recheck + two scalar projections.
  // Allow one added canonical term. Repeated predicates may share raw terms.
  let size = 0;
  if (dataset instanceof Store) size = dataset.countQuads(iri, null, null, null);
  else {
    for (const _ of dataset.match(N3DataFactory.namedNode(iri)))
      if (++size > MAX_CLASS_READS) return false;
  }
  const projection = owner.fields.length * (size + 1);
  return 2 * count + scope.ownerCount * (1 + count) + 4 + 2 * projection <= MAX_CLASS_READS;
}

/**
 * Whether a build must run the migration for `request` on its own result store.
 *
 * A build writes into a fresh store that holds only the canonical terms it has written
 * itself. A requested migration rewrites only `request.iri`, and only when that subject
 * carries one of the field's alias predicates (or, for `mark`, one of the owner's alias
 * types): that is the exact condition `migrateAliases` acts on. Without such a term the
 * migration is a no-op, so its audit compares identical before/after projections and could
 * only fail on its read budget, which a fresh build's own size (a large set, many
 * composite nodes, other owners in the manifest) must not exhaust. The probe reads the
 * actual partial store, so a field whose alias equals a predicate written earlier in the
 * same build, or an alias list changed after admission, still migrates. Builds with a
 * custom factory keep the full audit. Field guards and the final write-constraint
 * validation always run. Live edits deliberately keep the audit (and its budget) even
 * when it is a no-op: see the README's "Write costs and limits".
 */
function freshMigrationNeeded(
  store: Store,
  factory: DataFactory,
  { owner, iri, field }: MigrationRequest,
): boolean {
  if (factory !== N3DataFactory) return true;
  // A malformed alias (reachable only by mutating an admitted manifest) keeps the full
  // path, whose validation rejects it.
  const aliases = field ? field.aliasPredicates : owner.aliasTypeIris;
  if (aliases?.some((alias) => !isSafeAbsoluteIri(alias))) return true;
  if (field)
    return !!field.aliasPredicates?.some((alias) => store.countQuads(iri, alias, null, null));
  return !!owner.aliasTypeIris?.some((alias) => store.countQuads(iri, RDF_TYPE, alias, null));
}

/**
 * Whether a request-less (whole-store) canonicalisation can change `store`: only when some
 * subject carries an alias predicate or alias type of a migration-context owner. Without
 * one, `migrateAliases` touches nothing (it acts per subject on exactly those terms, and
 * restores link classes only where it deletes an alias type), so the audit could only fail
 * on its read budget. Unsafe aliases and a custom factory keep the full audit.
 */
function storeMigrationNeeded(
  store: Store,
  context: MigrationContext,
  factory: DataFactory,
): boolean {
  if (factory !== N3DataFactory) return true;
  for (const manifest of [context.manifest, ...context.checkAlso])
    for (const entity of manifest.entities)
      for (const node of isCompositeEntity(entity) ? entity.nodes : [entity]) {
        const types = node.aliasTypeIris ?? [];
        const predicates = node.fields.flatMap((f) => f.aliasPredicates ?? []);
        if ([...types, ...predicates].some((alias) => !isSafeAbsoluteIri(alias))) return true;
        if (types.some((alias) => store.countQuads(null, RDF_TYPE, alias, null))) return true;
        if (predicates.some((alias) => store.countQuads(null, alias, null, null))) return true;
      }
  return false;
}

/** Commit only a checked migration; a failed check cannot change the live dataset. */
function migrateBeforeWrite(
  doc: TermWrapper,
  context: MigrationContext,
  request: MigrationRequest,
): void {
  // With no aliases to migrate, the copy and whole-dataset preservation audit are
  // unnecessary. Be conservative about other owners (including every override):
  // co-typing and data-graph subclasses prevent assuming their focuses disjoint.
  const ownAliases = request.field ? request.field.aliasPredicates : request.owner.aliasTypeIris;
  if (
    !ownAliases?.length &&
    ![context.manifest, ...context.checkAlso].some((manifest) =>
      manifest.entities.some((entity) =>
        (isCompositeEntity(entity) ? entity.nodes : [entity]).some(
          (node) =>
            node !== request.owner &&
            (node.aliasTypeIris?.length ||
              node.fields.some((field) => field.aliasPredicates?.length)),
        ),
      ),
    )
  )
    return;
  const { dataset, factory } = doc;
  // Even a no-op migration must honour the shared audit budget. When the
  // field has aliases in the data, check their migration on a subject copy.
  const local = canLimitMigration(dataset, context, request);
  if (local && dataset instanceof Store) {
    if (ownAliases?.some((alias) => dataset.countQuads(request.iri, alias, null, null)))
      canonicalizeAliases(dataset, context, factory, request, true);
    else auditMigration(dataset, context, factory, request);
    // writeSingle clears every raw alias and canonical value across graphs.
    // N3 supports deletion during iteration, so the explicit write can
    // replace them directly without inserting the old value in between.
    return;
  }

  const output = canonicalizeAliases(dataset, context, factory, request, local);
  // A requested migration changes only this field or this subject's types
  // (including restored link classes). Snapshot both sides before live edits.
  const subject = factory.namedNode(request.iri);
  const predicates = request.field ? [request.field.predicate, ...(ownAliases ?? [])] : [RDF_TYPE];
  const removed = predicates.flatMap((predicate) =>
    [...dataset.match(subject, factory.namedNode(predicate))].filter((q) => !output.has(q)),
  );
  const added = predicates.flatMap((predicate) =>
    output.getQuads(subject, predicate, null, null).filter((q) => !dataset.has(q)),
  );
  for (const quad of removed) dataset.delete(quad);
  for (const quad of added) dataset.add(quad);
}

interface MigrationCheck {
  node: ShapeOwner;
  iri: string;
  byName: ReadonlyMap<string, ManifestNode>;
  strict: boolean;
  recognised: boolean;
  before: EntityData | undefined;
}

/** Establish ALL ownership and projections against the original, unmodified graph. */
function aliasFocusNodes(
  store: Store,
  manifest: ModelManifest,
  factory: DataFactory,
  budget: MigrationBudget,
  request?: MigrationRequest,
) {
  const scopes = new Map<ShapeOwner, Set<string>>();
  const checks = new Map<ShapeOwner, Map<string, MigrationCheck>>();
  const linkClasses: { iri: string; hasClass: string }[] = [];
  const readStore = migrationDataset(store, budget);
  const candidates = new Set<string>();
  for (const quad of store.readQuads(null, RDF_TYPE, null, null)) {
    migrationRead(budget);
    if (quad.subject.termType === "NamedNode" && isSafeAbsoluteIri(quad.subject.value))
      candidates.add(quad.subject.value);
  }
  for (const entity of manifest.entities) {
    const byName = new Map(
      (isCompositeEntity(entity) ? entity.nodes : []).map((node) => [node.name, node]),
    );
    const root = isCompositeEntity(entity) ? byName.get(entity.root) : entity;
    if (!root) continue;
    const remember = (node: ShapeOwner, iri: string, recognised: boolean): void => {
      let subjects = checks.get(node);
      if (!subjects) {
        subjects = new Map();
        checks.set(node, subjects);
      }
      const existing = subjects.get(iri);
      if (existing) {
        existing.recognised ||= recognised;
        return;
      }
      migrationRead(budget);
      const strict = node !== root;
      subjects.set(iri, {
        node,
        iri,
        byName,
        strict,
        recognised,
        before: parseShapeAt(node, iri, readStore, factory, byName, strict, {
          visits: 0,
          migration: budget,
        }),
      });
    };
    const visit = (node: ShapeOwner, iri: string): void => {
      let subjects = scopes.get(node);
      if (!subjects) {
        subjects = new Set();
        scopes.set(node, subjects);
      }
      if (subjects.has(iri)) return;
      subjects.add(iri);
      remember(node, iri, false);
      const doc = new TermWrapper(factory.namedNode(iri), store, factory);
      for (const field of node.fields) {
        if (field.kind !== "nested") continue;
        const child = byName.get(field.node as string);
        const link = resolveNestedTarget(doc, field.predicate);
        if (
          child &&
          !link.reject &&
          link.target !== undefined &&
          (field.hasClass === undefined ||
            hasDatasetClass(doc, link.target, [field.hasClass], budget))
        ) {
          if (field.hasClass !== undefined)
            linkClasses.push({ iri: link.target, hasClass: field.hasClass });
          visit(child, link.target);
        }
      }
    };
    // Snapshot every node shape that recognises a typed subject, even when that
    // node is not reachable from a composite root and will not itself migrate.
    for (const node of isCompositeEntity(entity) ? entity.nodes : [entity]) {
      for (const iri of candidates) {
        migrationRead(budget);
        const doc = new TermWrapper(factory.namedNode(iri), store, factory);
        if (hasDatasetClass(doc, iri, [...node.typeIris, ...(node.aliasTypeIris ?? [])], budget)) {
          remember(node, iri, true);
          if (node === root) visit(root, iri);
        }
      }
    }
  }
  const allChecks = [...checks.values()].flatMap((subjects) => [...subjects.values()]);
  // Direct wrappers may write an untyped or unreached focus. Include that focus
  // without discarding any checks or link-class proofs from the full owning model.
  if (request) {
    const subjects = scopes.get(request.owner) ?? new Set<string>();
    subjects.add(request.iri);
    scopes.set(request.owner, subjects);
    // Synthesize the focus check only in the manifest that OWNS the writing wrapper's
    // shape: every scan shares one budget, so a second (override) scan re-checking the
    // same projection would only double-count reads and reject legitimate large writes.
    const owns = manifest.entities.some((entity) =>
      isCompositeEntity(entity)
        ? entity.nodes.includes(request.owner as ManifestNode)
        : entity === request.owner,
    );
    if (owns && !checks.get(request.owner)?.has(request.iri)) {
      const composite = manifest.entities.find(
        (entity) =>
          isCompositeEntity(entity) && entity.nodes.includes(request.owner as ManifestNode),
      );
      const byName = new Map(
        composite && isCompositeEntity(composite)
          ? composite.nodes.map((node) => [node.name, node])
          : [],
      );
      allChecks.push({
        node: request.owner,
        iri: request.iri,
        byName,
        strict: false,
        recognised: false,
        before: parseShapeAt(request.owner, request.iri, readStore, factory, byName, false, {
          visits: 0,
          migration: budget,
        }),
      });
    }
  }
  return { scopes, checks: allChecks, linkClasses };
}

function sameProjection(
  a: EntityData | undefined,
  b: EntityData | undefined,
  node: ShapeOwner,
  byName: ReadonlyMap<string, ManifestNode>,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => {
      if (!Object.hasOwn(b, key)) return false;
      const left = a[key],
        right = b[key];
      return Array.isArray(left) && Array.isArray(right)
        ? left.length === right.length &&
            ([...node.fields, ...[...byName.values()].flatMap((n) => n.fields)].some(
              (f) => f.name === key && f.collection === "ordered",
            )
              ? left.every((value, index) => sameValueZero(value, right[index]))
              : left.every((value) => right.some((other) => sameValueZero(value, other))))
        : sameValueZero(left, right);
    })
  );
}

/** Only ever pass a private store to this mutating step. */
function migrateAliases(
  output: Store,
  factory: DataFactory,
  { scopes, linkClasses }: ReturnType<typeof aliasFocusNodes>,
  request?: MigrationRequest,
): void {
  const selectedScopes = request ? new Map([[request.owner, new Set([request.iri])]]) : scopes;
  const migratingTypes = new Set<string>();
  for (const [node, subjects] of selectedScopes)
    for (const iri of subjects) {
      if (
        !request?.field &&
        node.aliasTypeIris?.some((alias) => output.countQuads(iri, RDF_TYPE, alias, null))
      )
        migratingTypes.add(iri);
    }
  // Preserve actual DATA-graph class proofs before alias rdf:type deletion.
  for (const { iri, hasClass } of linkClasses) {
    if (!migratingTypes.has(iri)) continue;
    const doc = new TermWrapper(factory.namedNode(iri), output, factory);
    SetFrom.subjectPredicate(doc, RDF_TYPE, NamedNodeAs.string, safeNamedNodeFrom).add(hasClass);
  }
  for (const [node, subjects] of selectedScopes) {
    for (const field of node.fields) {
      if (request && field !== request.field) continue;
      if (!field.aliasPredicates?.length) continue;
      const plan = planField(field);
      for (const subject of subjects) {
        if (!field.aliasPredicates.some((alias) => output.countQuads(subject, alias, null, null))) {
          continue;
        }
        const doc = new TermWrapper(factory.namedNode(subject), output, factory);
        const terms =
          field.collection === "set"
            ? retainedSetTerms(doc, plan)
            : (() => {
                const { term } = readSingleTerm(doc, plan);
                return term === undefined ? [] : [term];
              })();
        replaceFieldTerms(doc, plan, terms);
      }
    }
    for (const alias of request?.field ? [] : (node.aliasTypeIris ?? [])) {
      for (const subject of subjects) {
        const doc = new TermWrapper(factory.namedNode(subject), output, factory);
        const types = SetFrom.subjectPredicate(
          doc,
          RDF_TYPE,
          NamedNodeAs.string,
          safeNamedNodeFrom,
        );
        if (types.delete(alias)) {
          for (const type of node.typeIris) types.add(type);
        }
      }
    }
  }
}

/** Snapshot all contexts before any changes, then recheck under the same budget. */
function auditMigration(
  store: Store,
  context: MigrationContext,
  factory: DataFactory,
  request: MigrationRequest | undefined,
  migrate?: (focus: ReturnType<typeof aliasFocusNodes>) => Store,
): Store {
  const budget: MigrationBudget = { reads: 0 };
  const focus = aliasFocusNodes(store, context.manifest, factory, budget, request);
  // Every other defining manifest's checks run too, under the same shared budget and
  // with the same write focus: the wrappers' owners belong to the PRIMARY manifest, so
  // only its scan can resolve an untyped, unreached composite focus.
  for (const other of context.checkAlso)
    focus.checks.push(...aliasFocusNodes(store, other, factory, budget, request).checks);
  const output = migrate?.(focus) ?? store;
  const readOutput = migrationDataset(output, budget);
  for (const check of focus.checks) {
    migrationRead(budget);
    const doc = new TermWrapper(factory.namedNode(check.iri), output, factory);
    if (
      check.recognised &&
      !hasDatasetClass(
        doc,
        check.iri,
        [...check.node.typeIris, ...(check.node.aliasTypeIris ?? [])],
        budget,
      )
    ) {
      throw new MigrationError(
        `alias migration changed type recognition for ${check.node.name} at ${check.iri}`,
      );
    }
    const after = parseShapeAt(
      check.node,
      check.iri,
      readOutput,
      factory,
      check.byName,
      check.strict,
      {
        visits: 0,
        migration: budget,
      },
    );
    if (!sameProjection(check.before, after, check.node, check.byName))
      throw new MigrationError(
        `alias migration changed the parsed result for ${check.node.name} at ${check.iri}`,
      );
  }
  return output;
}

/** Keep the original snapshot and iteration order for general migration audits. */
function canonicalizeAliases(
  dataset: DatasetCore,
  context: MigrationContext,
  factory: DataFactory,
  request?: MigrationRequest,
  local = false,
): Store {
  const store = new Store([
    ...(local && request ? dataset.match(factory.namedNode(request.iri)) : dataset.match()),
  ]);
  return auditMigration(store, context, factory, request, (focus) => {
    const output = local ? store : new Store([...store]);
    migrateAliases(output, factory, focus, request);
    return output;
  });
}

/** Assemble the shared serialize / storeToTurtle / parseDocument members over build + parse. */
function assembleEntity(
  core: {
    name: string;
    typeIri: string;
    Wrapper: EntityWrapperConstructor;
    subject: (resourceUrl: string) => string;
    build: (resourceUrl: string, data: EntityData) => Store;
    parse: (
      resourceUrl: string,
      dataset: DatasetCore,
      options?: ParseOptions,
    ) => EntityData | undefined;
  },
  context: MigrationContext,
  factory: DataFactory,
): ModelEntity {
  const { manifest } = context;
  const storeToTurtle = (store: Store): Promise<string> => {
    const aliases = manifest.entities
      .flatMap<ManifestEntity | ManifestNode>((entity) =>
        isCompositeEntity(entity) ? entity.nodes : [entity],
      )
      .flatMap((node) => [
        ...(node.aliasTypeIris ?? []),
        ...node.fields.flatMap((field) => field.aliasPredicates ?? []),
      ]);
    return serializeTurtle(
      storeMigrationNeeded(store, context, factory)
        ? canonicalizeAliases(store, context, factory)
        : new Store([...store.match()]),
      manifest.prefixes,
      aliases,
    );
  };
  const serialize = (resourceUrl: string, data: EntityData): Promise<string> =>
    storeToTurtle(core.build(resourceUrl, data));
  const parseDocument = async (
    resourceUrl: string,
    body: string,
    contentType: string | null = "text/turtle",
  ): Promise<EntityData | undefined> => {
    if (!isSafeAbsoluteIri(resourceUrl)) return undefined;
    const resolvedContentType = contentType ?? "text/turtle";
    const { parseRdf } = await import("@jeswr/fetch-rdf");
    const dataset = await parseRdf(body, resolvedContentType, { baseIRI: resourceUrl });
    return core.parse(resourceUrl, dataset);
  };
  return { ...core, serialize, storeToTurtle, parseDocument };
}

function makeEntity(
  entity: ManifestEntity,
  factory: DataFactory,
  migrationManifest: MigrationContext,
): ModelEntity {
  const plans = entity.fields.map(planField);
  const Wrapper = makeWrapperClass(entity, plans, migrationManifest);

  const subject = (resourceUrl: string): string =>
    subjectIri(resourceUrl, entity.subject.convention === "hash-it" ? "it" : undefined);

  const build = (resourceUrl: string, data: EntityData): Store => {
    const store = new Store();
    const doc = new Wrapper(subject(resourceUrl), store, factory);
    const request = { owner: entity, iri: doc.value };
    markUnchecked(
      doc,
      entity,
      freshMigrationNeeded(store, factory, request) ? migrationManifest : undefined,
    );
    for (const plan of plans) {
      const field = { ...request, field: plan.field };
      if (freshMigrationNeeded(store, factory, field))
        migrateBeforeWrite(doc, migrationManifest, field);
      writeFlatField(doc, plan, data);
    }
    // Validate the final built state once, so jointly valid fields work in any order.
    assertWriteConstraints(store, migrationManifest, factory, [{ owner: entity, iri: doc.value }]);
    return store;
  };

  const parse = (
    resourceUrl: string,
    dataset: DatasetCore,
    options: ParseOptions = {},
  ): EntityData | undefined => {
    if (options.scope !== undefined) checkParseScope(options.scope, dataset);
    if (!isSafeAbsoluteIri(resourceUrl)) return undefined;
    const iri = entity.subject.convention === "hash-it" ? `${resourceUrl}#it` : resourceUrl;
    if (!isSafeAbsoluteIri(iri)) return undefined;
    const doc = new Wrapper(subject(resourceUrl), dataset, factory);
    if (
      !(options.scope === undefined
        ? doc.isInstance
        : hasDatasetClass(
            doc,
            iri,
            [...entity.typeIris, ...(entity.aliasTypeIris ?? [])],
            undefined,
            options.scope,
          ))
    )
      return undefined;
    return parseShapeAt(entity, iri, dataset, factory, undefined, false, {
      visits: 0,
      scope: options.scope,
    });
  };

  return assembleEntity(
    { name: entity.name, typeIri: entity.typeIris[0] as string, Wrapper, subject, build, parse },
    migrationManifest,
    factory,
  );
}

/** The resolved per-node runtime of a composite entity (mirrors a flat entity's plan). */
interface NodeRuntime {
  readonly node: ManifestNode;
  readonly Wrapper: EntityWrapperConstructor;
  /** Plans for the node's FLAT (non-nested) fields. */
  readonly plans: FieldPlan[];
  /** The node's outgoing `nested` link fields. */
  readonly nested: ManifestField[];
}

/**
 * A global fail-closed budget on sub-node parse ATTEMPTS per composite parse — a defensive
 * backstop against a pathological manifest tree. A single-valued nested link resolves to
 * at most one target (ambiguity is rejected up-front), so the graph-walk is linear in the
 * tree; a legitimate document visits O(nodes) sub-nodes. This ceiling is far above any real
 * composite, and exceeding it fails the parse closed (returns undefined) rather than looping.
 */
const MAX_NODE_VISITS = 10000;

/**
 * A per-link READ budget — the number of raw object terms the single-link resolver will
 * examine on one predicate before failing closed. A legitimate maxCount-1 link has one
 * object; this bound stops a hostile document from forcing a large scan/allocation with a
 * fan-out of duplicate / non-http / distinct objects on one predicate (the streaming
 * resolver stops at the second distinct target or this many reads, whichever comes first).
 */
const MAX_LINK_READS = 32;

/** Bound dataset type/subclass traversal, including duplicate quads across graphs. */
const MAX_CLASS_READS = 10000;

/**
 * A caller-owned read budget shared by several public class walks in one operation.
 * Each walk keeps its own 10,000-read cap; once `reads` exceeds `limit`, every walk
 * charged to this budget returns false (fail closed) instead of throwing.
 */
export interface ClassWalkBudget {
  reads: number;
  readonly limit: number;
}

function sharedRead(shared: ClassWalkBudget | undefined): boolean {
  if (!shared) return true;
  // A caller-owned `reads` that is negative, fractional or non-finite (-Infinity would
  // never exceed the limit) fails closed rather than disabling the shared bound.
  if (!Number.isSafeInteger(shared.limit) || !Number.isSafeInteger(shared.reads)) return false;
  if (shared.reads < 0) return false;
  return ++shared.reads <= shared.limit;
}

/** SHACL class membership is rdf:type followed by rdfs:subClassOf* in the data. */
function hasDatasetClass(
  doc: TermWrapper,
  subject: string | Term,
  required: readonly string[],
  budget?: MigrationBudget,
  scope?: ParseScope,
  consume?: () => boolean,
  shared?: ClassWalkBudget,
): boolean {
  if (scope !== undefined && typeof subject === "string") {
    if (consume === undefined)
      return hasScopedDatasetClass(
        scope,
        doc.dataset,
        doc.factory,
        subject,
        required,
        matchObjects,
      );
    // Ordered reads retain their own cap even when class traversal uses a shared scope.
    // Throw on truncation so the scope cannot memoise an incomplete walk as a negative.
    const exhausted = {};
    const boundedObjects = function* (
      dataset: DatasetCore,
      focus: Term,
      predicate: Term,
    ): Iterable<Term> {
      for (const term of matchObjects(dataset, focus, predicate)) {
        if (!consume()) throw exhausted;
        yield term;
      }
    };
    try {
      return hasScopedDatasetClass(
        scope,
        doc.dataset,
        doc.factory,
        subject,
        required,
        boundedObjects,
      );
    } catch (error) {
      if (error === exhausted) return false;
      throw error;
    }
  }
  const focus = typeof subject === "string" ? doc.factory.namedNode(subject) : subject;
  // A literal has no outgoing triples, so it is never an instance of a class.
  if (focus.termType !== "NamedNode" && focus.termType !== "BlankNode") return false;
  const accepted = new Set(required);
  const pending: Term[] = [];
  const seen = new Set<string>();
  let reads = 0;
  const enqueue = (term: Term): boolean => {
    if (term.termType !== "NamedNode" && term.termType !== "BlankNode") return false;
    if (term.termType === "NamedNode" && accepted.has(term.value)) return true;
    const key = JSON.stringify([term.termType, term.value]);
    if (!seen.has(key)) {
      seen.add(key);
      pending.push(term);
    }
    return false;
  };
  for (const type of matchObjects(doc.dataset, focus, doc.factory.namedNode(RDF_TYPE))) {
    if (budget) migrationRead(budget);
    if (consume && !consume()) return false;
    if (++reads > MAX_CLASS_READS || !sharedRead(shared)) return false;
    if (enqueue(type)) return true;
  }
  const subClassOf = doc.factory.namedNode(RDFS_SUBCLASS);
  while (pending.length) {
    const type = pending.pop() as Term;
    for (const parent of matchObjects(doc.dataset, type, subClassOf)) {
      if (budget) migrationRead(budget);
      if (consume && !consume()) return false;
      if (++reads > MAX_CLASS_READS || !sharedRead(shared)) return false;
      if (enqueue(parent)) return true;
    }
  }
  return false;
}

/**
 * Check SHACL class membership through the data graph's bounded, cycle-safe
 * rdf:type / rdfs:subClassOf walk. Runtime schema interpreters may reuse this
 * without access to the internal migration budget context. Pass one `budget` to every
 * call in an operation to bound the operation's total walk, not just each call.
 */
export function hasDatasetClassForSchema(
  doc: TermWrapper,
  subject: string,
  required: readonly string[],
  budget?: ClassWalkBudget,
): boolean {
  return hasDatasetClass(doc, subject, required, undefined, undefined, undefined, budget);
}

interface NestedTargetResolution {
  /**
   * The link failed to resolve — ambiguous (>1 distinct target) or over the read budget.
   * The DISPOSITION is graded at the call site (SHACL G1 grading): a Violation-graded
   * (`requiredFailClosed`) link rejects the whole composite; an optional (Warning/Info)
   * link drops its field and admits.
   */
  readonly reject: boolean;
  /** The exact lexical http(s) target, when resolved and unambiguous (else undefined). */
  readonly target?: string;
  readonly present?: boolean;
}

/**
 * Resolve the SINGLE target of a `nested` (maxCount-1) link FAIL-CLOSED, streaming the raw
 * object terms with EARLY exit — never materialising the full candidate list. A non-http(s)
 * / unsafe IRI rejects the link. All raw term kinds count towards ambiguity. The instant a
 * SECOND distinct RDF target is seen the link is rejected; and if the raw object
 * reads exceed {@link MAX_LINK_READS} before resolving, the link is rejected (a hostile
 * fan-out on one predicate must not force unbounded work). Safe lexical IRIs are followed
 * exactly, preserving the linked RDF subject without URL canonicalisation. How a rejected link
 * affects the composite is decided by the CALLER per the link's grade (see
 * {@link NestedTargetResolution.reject}) — the resolver only reports the link failure.
 */
function resolveNestedTarget(doc: TermWrapper, predicate: string): NestedTargetResolution {
  const pred = doc.factory.namedNode(predicate);
  let target: string | undefined;
  let raw: Term | undefined;
  let reads = 0;
  for (const object of matchObjects(doc.dataset, doc as unknown as Term, pred)) {
    if (++reads > MAX_LINK_READS) return { reject: true };
    if (raw !== undefined && !raw.equals(object)) return { reject: true };
    raw = object;
    if (object.termType !== "NamedNode") continue;
    // Validate the lexical IRI without URL.href rewriting RDF subject identity.
    if (!isSafeAbsoluteIri(object.value) || !/^https?:\/\//i.test(object.value)) {
      return { reject: true };
    }
    if (target === undefined) target = object.value;
  }
  return { reject: false, target, present: raw !== undefined };
}

/** Composite node groups, so a write can follow nested links exactly as parse does. */
function nodeGroups(
  manifests: readonly ModelManifest[],
): Map<ShapeOwner, ReadonlyMap<string, ManifestNode>> {
  const groups = new Map<ShapeOwner, ReadonlyMap<string, ManifestNode>>();
  for (const manifest of manifests)
    for (const entity of manifest.entities) {
      if (!isCompositeEntity(entity)) continue;
      const byName = new Map(entity.nodes.map((node) => [node.name, node]));
      for (const node of entity.nodes) groups.set(node, byName);
    }
  return groups;
}

/**
 * Raw quads one invariant evaluation (a parse, or one write's validation) may read. Only
 * invariant atoms consume it; ordinary field reads keep their own bounds.
 */
const MAX_INVARIANT_READS = MAX_CLASS_READS;
/** Expression steps per evaluation; memoisation makes this linear in the nodes reached. */
const MAX_INVARIANT_STEPS = 100_000;

/** Internal signal: an invariant evaluation exhausted its budget (fails closed). */
class InvariantBudgetExceeded extends Error {}

function termKey(term: Term): string {
  return term.termType === "Literal"
    ? JSON.stringify([
        term.termType,
        term.value,
        term.datatype.value,
        term.language,
        // RDF 1.2 base direction: "x"@en--ltr and "x"@en--rtl are distinct value nodes.
        (term as { direction?: string }).direction ?? "",
      ])
    : JSON.stringify([term.termType, term.value]);
}

/**
 * Evaluates invariant expressions with SHACL semantics over the RAW data graph — never over
 * parsed values. An atom sees exactly what an external SHACL validator (or the emitted
 * shapes.ttl) sees: `hasValue` holds iff the exact term is among the focus node's raw objects
 * of the path predicate; `qualified` counts the distinct raw objects of the path (IRIs of any
 * scheme, blank nodes, literals) on whose own raw data the sub-expression holds. Nothing is
 * dropped by maxCount, datatype, guards, typing or a linked node's own reader, so a value the
 * reader would discard still makes a negated safety rule fail CLOSED.
 *
 * Each (node, predicate) is read once and each (node, sub-expression) is evaluated once, so the
 * work is linear in the linked nodes reached; reads and steps are both hard-bounded.
 */
class InvariantEvaluator {
  private reads = 0;
  private steps = 0;
  private readonly objectsByNode = new Map<string, Term[]>();
  private readonly memo = new Map<InvariantExpression, Map<string, boolean>>();
  constructor(
    readonly dataset: DatasetCore,
    readonly factory: DataFactory,
  ) {}

  /** Count one unit of raw graph work against the shared budget. */
  consume(): void {
    if (++this.reads > MAX_INVARIANT_READS) throw new InvariantBudgetExceeded();
  }

  /** Distinct raw objects of (focus, predicate), across graphs, read at most once. */
  objects(focus: Term, predicate: string): Term[] {
    if (focus.termType !== "NamedNode" && focus.termType !== "BlankNode") return [];
    const key = `${termKey(focus)} ${predicate}`;
    const cached = this.objectsByNode.get(key);
    if (cached) return cached;
    const seen = new Set<string>();
    const objects: Term[] = [];
    for (const object of matchObjects(this.dataset, focus, this.factory.namedNode(predicate))) {
      this.consume();
      const id = termKey(object);
      if (seen.has(id)) continue;
      seen.add(id);
      objects.push(object);
    }
    this.objectsByNode.set(key, objects);
    return objects;
  }

  holds(e: InvariantExpression, focus: Term, depth = 0, frames = 0): boolean {
    // The manifest grammar is bounded; these limits also stop a mutated (cyclic) tree.
    if (
      ++this.steps > MAX_INVARIANT_STEPS ||
      depth > MAX_INVARIANT_DEPTH ||
      frames > MAX_INVARIANT_ATOMS + MAX_INVARIANT_DEPTH
    )
      throw new InvariantBudgetExceeded();
    const key = termKey(focus);
    let byFocus = this.memo.get(e);
    const known = byFocus?.get(key);
    if (known !== undefined) return known;
    let result: boolean;
    if (e.op === "not") result = !this.holds(e.expression, focus, depth + 1, frames + 1);
    else if (e.op === "and")
      result = e.expressions.every((child) => this.holds(child, focus, depth + 1, frames + 1));
    else if (e.op === "or")
      result = e.expressions.some((child) => this.holds(child, focus, depth + 1, frames + 1));
    else if (e.op === "xone")
      // Every branch is evaluated, as a second one that holds breaks the rule.
      result =
        e.expressions.filter((child) => this.holds(child, focus, depth + 1, frames + 1)).length ===
        1;
    else if (e.op === "values") {
      const values = this.objects(focus, e.path);
      const { where } = e;
      const passing =
        where === undefined ? values.length : values.filter((v) => this.passes(where, v)).length;
      result =
        (e.every === undefined || passing === values.length) &&
        (e.min === undefined || passing >= e.min) &&
        (e.max === undefined || passing <= e.max);
    } else if (e.op === "compare") result = this.compares(e, focus);
    else if (e.op === "hasValue") {
      const expected = constraintTerm(e.term, this.factory);
      result = this.objects(focus, e.path).some((term) => term.equals(expected));
    } else if (e.op === "qualified") {
      let count = 0;
      result = false;
      for (const linked of this.objects(focus, e.path))
        if (this.holds(e.expression, linked, depth, frames + 1) && ++count >= e.minCount) {
          result = true;
          break;
        }
    } else throw new InvariantBudgetExceeded(); // unknown operator: fail closed
    if (!byFocus) {
      byFocus = new Map();
      this.memo.set(e, byFocus);
    }
    byFocus.set(key, result);
    return result;
  }

  private step(): void {
    if (++this.steps > MAX_INVARIANT_STEPS) throw new InvariantBudgetExceeded();
  }

  /** Whether one raw value is what a rule asks for. */
  private passes(test: ValueTest, value: Term): boolean {
    this.step();
    if ("terms" in test)
      return test.terms.some((term) => {
        this.step();
        return value.equals(constraintTerm(term, this.factory));
      });
    if ("numbers" in test) {
      const decimal = this.factory.namedNode(`${XSD}decimal`);
      const mine = orderedValue(value);
      return test.numbers.some((number) => {
        this.step();
        return (
          compareOrderedValues(mine, orderedValue(this.factory.literal(number, decimal))) === 0
        );
      });
    }
    if ("datatype" in test)
      return (
        value.termType === "Literal" &&
        value.datatype.value === test.datatype &&
        wellFormedLiteral(value)
      );
    if ("hasClass" in test)
      return hasDatasetClass(
        new TermWrapper(value, this.dataset, this.factory),
        value,
        [test.hasClass],
        undefined,
        undefined,
        () => {
          this.consume();
          return true;
        },
      );
    if (test.nodeKind === "Literal") return value.termType === "Literal";
    if (test.nodeKind === "IRI") return value.termType === "NamedNode";
    if (test.nodeKind === "BlankNodeOrIRI")
      return value.termType === "NamedNode" || value.termType === "BlankNode";
    throw new InvariantBudgetExceeded(); // unknown test: fail closed
  }

  /** Two fields of one record, as `sh:lessThan` and its siblings compare them. */
  private compares(e: Extract<InvariantExpression, { op: "compare" }>, focus: Term): boolean {
    const mine = this.objects(focus, e.path);
    const theirs = this.objects(focus, e.other);
    if (e.relation === "lessThan" || e.relation === "lessThanOrEquals") {
      // Each value is read once: a long one compared with many is not worth reading each time.
      const before = mine.map(orderedValue);
      const after = theirs.map(orderedValue);
      return before.every((a) =>
        after.every((b) => {
          this.step();
          const order = compareOrderedValues(a, b);
          // No order between them breaks the rule, as SHACL says.
          return order === -1 || (order === 0 && e.relation === "lessThanOrEquals");
        }),
      );
    }
    const others = new Set(theirs.map(termKey));
    const shared = mine.filter((term) => others.has(termKey(term))).length;
    if (e.relation === "disjoint") return shared === 0;
    if (e.relation === "equals") return shared === mine.length && shared === others.size;
    throw new InvariantBudgetExceeded(); // unknown relation: fail closed
  }

  /**
   * The first Violation invariant of `owner` that does not hold at `focus`. Warning/Info
   * invariants are advisory: the runtime has no reporting channel, so they are not evaluated
   * (and so can neither reject an entity nor exhaust the budget); external validators of the
   * emitted shapes.ttl report them.
   */
  violated(owner: ShapeOwner, focus: Term): EntityInvariant | undefined {
    for (const invariant of owner.invariants ?? [])
      if (invariant.severity === "Violation" && !this.holds(invariant.expression, focus))
        return invariant;
    return undefined;
  }
}

/** Parse-time invariant check; budget exhaustion rejects (only Violations are evaluated). */
function invariantsHold(
  node: ShapeOwner,
  focus: Term,
  dataset: DatasetCore,
  factory: DataFactory,
  budget: ReadBudget,
): boolean {
  if (!node.invariants?.some((invariant) => invariant.severity === "Violation")) return true;
  budget.invariants ??= new InvariantEvaluator(dataset, factory);
  try {
    return budget.invariants.violated(node, focus) === undefined;
  } catch (error) {
    if (error instanceof InvariantBudgetExceeded) return false;
    throw error;
  }
}

function hasOwnConstraints(owner: ShapeOwner): boolean {
  return (
    owner.invariants?.some((invariant) => invariant.severity === "Violation") === true ||
    owner.fields.some((field) => field.hasValue !== undefined)
  );
}

const writeConstraintCache = new WeakMap<ModelManifest, boolean>();
function hasWriteConstraints(context: MigrationContext): boolean {
  return [context.manifest, ...context.checkAlso].some((manifest) => {
    let found = writeConstraintCache.get(manifest);
    if (found === undefined) {
      // Advisory (Warning/Info) invariants are never evaluated, so alone they leave a
      // model on the ordinary, unstaged write path.
      found = invariantOwners(manifest.entities).some(hasOwnConstraints);
      writeConstraintCache.set(manifest, found);
    }
    return found;
  });
}

/** Every qualified path chain (outermost first) inside an expression. */
function qualifiedChains(
  e: InvariantExpression,
  prefix: string[] = [],
  out: string[][] = [],
  depth = 0,
): string[][] {
  if (depth > MAX_INVARIANT_ATOMS + MAX_INVARIANT_DEPTH) throw new InvariantBudgetExceeded();
  if (e.op === "not") qualifiedChains(e.expression, prefix, out, depth + 1);
  else if (e.op === "and" || e.op === "or" || e.op === "xone")
    for (const child of e.expressions) qualifiedChains(child, prefix, out, depth + 1);
  else if (e.op === "qualified") {
    const chain = [...prefix, e.path];
    out.push(chain);
    qualifiedChains(e.expression, chain, out, depth + 1);
  }
  // A linked node's type decides a class test, so writing that node can break its owner's rule.
  else if (e.op === "values" && e.where !== undefined && "hasClass" in e.where)
    out.push([...prefix, e.path]);
  return out;
}

/**
 * Validate a write's STAGED state before it is committed. Only focuses the write can affect
 * are checked, so an unrelated invalid sibling from the pod never blocks a write:
 *  - the written node under the writing wrapper's shape (`seeds`), and every node the write
 *    changes (`written`: the node itself, plus e.g. an ordered write's item nodes) under every
 *    shape it is a focus of (typed, or reached from a typed composite root via nested links);
 *  - the nested descendants of those focuses, since a link write can change which node is
 *    the child (sh:node applies the child's constraints to it, typed or not);
 *  - owners whose qualified invariants reach the written node: found by a bounded reverse
 *    lookup along each qualified path chain, so a linked node's write cannot flip its owner.
 * Each focus must keep its hasValue fields and its Violation invariants (raw-graph semantics).
 */
function assertWriteConstraints(
  store: DatasetCore,
  context: MigrationContext,
  factory: DataFactory,
  seeds: readonly { owner: ShapeOwner; iri: string }[],
  written: readonly string[] = [],
): void {
  if (!hasWriteConstraints(context)) return;
  const manifests = [context.manifest, ...context.checkAlso];
  const owners = manifests.flatMap((manifest) => invariantOwners(manifest.entities));
  const groups = nodeGroups(manifests);
  const evaluator = new InvariantEvaluator(store, factory);
  const consume = (): true => {
    evaluator.consume();
    return true;
  };
  const focuses = new Map<ShapeOwner, Set<string>>();
  try {
    const typed = (owner: ShapeOwner, iri: string): boolean =>
      hasDatasetClass(
        new TermWrapper(factory.namedNode(iri), store, factory),
        iri,
        [...owner.typeIris, ...(owner.aliasTypeIris ?? [])],
        undefined,
        undefined,
        consume,
      );
    /** Typed, or the sh:node child of a node that is itself a focus (acyclic, bounded). */
    const isFocus = (owner: ShapeOwner, iri: string, depth = 0): boolean => {
      if (depth > 64) throw new InvariantBudgetExceeded();
      if (typed(owner, iri)) return true;
      const group = groups.get(owner);
      if (!group || !("fragment" in owner)) return false;
      for (const parent of group.values())
        for (const field of parent.fields) {
          if (field.kind !== "nested" || field.node !== owner.name) continue;
          for (const q of store.match(
            null,
            factory.namedNode(field.predicate),
            factory.namedNode(iri),
            null,
          )) {
            consume();
            if (q.subject.termType === "NamedNode" && isFocus(parent, q.subject.value, depth + 1))
              return true;
          }
        }
      return false;
    };
    const descend = (owner: ShapeOwner, iri: string, depth = 0): void => {
      consume();
      if (depth > 64) throw new InvariantBudgetExceeded();
      let subjects = focuses.get(owner);
      if (!subjects) {
        subjects = new Set();
        focuses.set(owner, subjects);
      }
      if (subjects.has(iri)) return;
      subjects.add(iri);
      const doc = new TermWrapper(factory.namedNode(iri), store, factory);
      for (const field of owner.fields) {
        if (field.kind !== "nested") continue;
        const child = groups.get(owner)?.get(field.node as string);
        const link = resolveNestedTarget(doc, field.predicate);
        if (
          child &&
          !link.reject &&
          link.target !== undefined &&
          (field.hasClass === undefined ||
            hasDatasetClass(doc, link.target, [field.hasClass], undefined, undefined, consume))
        )
          descend(child, link.target, depth + 1);
      }
    };
    for (const seed of seeds) descend(seed.owner, seed.iri);
    for (const node of written) {
      for (const owner of owners) if (isFocus(owner, node)) descend(owner, node);
      // Reverse lookup: owners whose qualified chains end at, or pass through, the written node.
      for (const owner of owners)
        for (const invariant of owner.invariants ?? []) {
          if (invariant.severity !== "Violation") continue;
          for (const chain of qualifiedChains(invariant.expression)) {
            let level: Term[] = [factory.namedNode(node)];
            for (let i = chain.length - 1; i >= 0 && level.length; i--) {
              const next = new Map<string, Term>();
              for (const object of level)
                for (const q of store.match(
                  null,
                  factory.namedNode(chain[i] as string),
                  object,
                  null,
                )) {
                  consume();
                  next.set(termKey(q.subject), q.subject);
                }
              level = [...next.values()];
            }
            for (const candidate of level)
              if (candidate.termType === "NamedNode" && isFocus(owner, candidate.value))
                descend(owner, candidate.value);
          }
        }
    }
    for (const [owner, subjects] of focuses) {
      if (!hasOwnConstraints(owner)) continue;
      for (const iri of subjects) {
        const doc = new TermWrapper(factory.namedNode(iri), store, factory);
        for (const field of owner.fields) {
          if (!field.hasValue) continue;
          const selected = readSingleTerm(doc, planField(field)).term;
          if (!selected?.equals(constraintTerm(field.hasValue.term, factory)))
            throw new TypeError(`field ${field.name} requires sh:hasValue`);
        }
        const failed = evaluator.violated(owner, factory.namedNode(iri));
        if (failed)
          // The rule's own words go beside the error, for an app that wants to show them.
          throw new TypeError(`entity ${owner.name} violates invariant ${failed.shape}`, {
            cause: { shape: failed.shape, message: failed.message },
          });
      }
    }
  } catch (error) {
    if (error instanceof InvariantBudgetExceeded)
      throw new TypeError("invariant write validation exceeds its read budget");
    throw error;
  }
}

/** Internal build stamping avoids validation of an intentionally incomplete private store. */
function typeSet(doc: TermWrapper): Set<string> {
  return SetFrom.subjectPredicate(doc, RDF_TYPE, NamedNodeAs.string, safeNamedNodeFrom);
}

/** `mark()` without staged validation: build validates its final store once instead. */
function markUnchecked(
  doc: TermWrapper,
  owner: ShapeOwner,
  context: MigrationContext | undefined,
): void {
  if (context) migrateBeforeWrite(doc, context, { owner, iri: doc.value });
  for (const type of owner.typeIris) typeSet(doc).add(type);
}

/** Never leak an unchecked live set through chaining or the forEach callback. */
function guardedWriteSet<T>(
  doc: TermWrapper,
  context: MigrationContext,
  request: MigrationRequest,
  makeSet: (focus: TermWrapper) => Set<T>,
  migrate = true,
): Set<T> {
  const guarded = new Proxy(makeSet(doc), {
    get(target, key) {
      if (["add", "delete", "clear"].includes(String(key)))
        return (value: T) => {
          let result: unknown;
          stagedWrite(
            doc,
            context,
            request,
            (staged) => {
              const set = makeSet(staged);
              if (key === "add") result = set.add(value);
              else if (key === "delete") result = set.delete(value);
              else result = set.clear();
            },
            migrate,
          );
          return key === "add" ? guarded : result;
        };
      if (key === "forEach")
        return (callback: (v: T, v2: T, set: Set<T>) => void, thisArg?: unknown) => {
          for (const value of target) callback.call(thisArg, value, value, guarded);
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return guarded;
}

/**
 * Migration (as on main) and the explicit change both run in a copy; validation precedes the
 * first live mutation. `migrate: false` keeps main's migration-free rdf:type set writes.
 */
function stagedWrite(
  doc: TermWrapper,
  context: MigrationContext,
  request: MigrationRequest,
  change: (staged: TermWrapper) => void,
  migrate = true,
): void {
  const output = migrate
    ? canonicalizeAliases(doc.dataset, context, doc.factory, request)
    : new Store([...doc.dataset.match()]);
  change(new TermWrapper(doc as unknown as Term, output, doc.factory));
  const removed = [...doc.dataset.match()].filter((q) => !output.has(q));
  const added = [...output].filter((q) => !doc.dataset.has(q));
  // Every named subject the write changes is a written node: besides the wrapper's own node,
  // an ordered write rewrites its item nodes, which another shape may also constrain.
  const written = new Set([request.iri]);
  for (const q of [...removed, ...added])
    if (q.subject.termType === "NamedNode") written.add(q.subject.value);
  assertWriteConstraints(
    output,
    context,
    doc.factory,
    [{ owner: request.owner, iri: request.iri }],
    [...written],
  );
  for (const q of removed) doc.dataset.delete(q);
  for (const q of added) doc.dataset.add(q);
}

/** Whether a composite node or one of its nested descendants carries a SHACL Violation. */
function carriesViolations(
  node: ManifestNode,
  byName: ReadonlyMap<string, ManifestNode>,
  seen = new Set<ManifestNode>(),
): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (node.invariants?.some((invariant) => invariant.severity === "Violation")) return true;
  return node.fields.some((field) => {
    if (field.kind !== "nested") return field.hasValue?.severity === "Violation";
    const child = byName.get(field.node as string);
    return child !== undefined && carriesViolations(child, byName, seen);
  });
}

/**
 * Whether SHACL would report a Violation-graded `sh:hasValue` or node invariant of `child`
 * (or of its nested descendants) at a value node of `field` on `focus`. Evaluated over the
 * RAW graph, exactly as an external validator of the emitted shapes.ttl sees it: every raw
 * object of the link (any term kind; ambiguity, non-http IRIs and blank nodes included) is a
 * value node. An `sh:node` link applies the child shape to every value node; a class-only
 * (`sh:class`) link reaches only the value nodes that are themselves class-targeted focuses
 * (instances of the link class or the child's target classes). A fixed value fails iff its
 * exact term is not among the raw objects of its predicate or a read alias (`sh:hasValue`).
 * Budget exhaustion throws
 * {@link InvariantBudgetExceeded}, which the caller treats as a violation (fail closed).
 */
function linkViolates(
  focus: Term,
  field: ManifestField,
  child: ManifestNode,
  byName: ReadonlyMap<string, ManifestNode>,
  evaluator: InvariantEvaluator,
  depth = 0,
): boolean {
  if (depth > 64) throw new InvariantBudgetExceeded();
  const doc = new TermWrapper(focus, evaluator.dataset, evaluator.factory);
  const classes = [...(field.hasClass ? [field.hasClass] : []), ...child.typeIris];
  const consume = (): true => {
    evaluator.consume();
    return true;
  };
  for (const object of evaluator.objects(focus, field.predicate)) {
    if (field.classOnly && !hasDatasetClass(doc, object, classes, undefined, undefined, consume))
      continue;
    evaluator.consume();
    for (const own of child.fields) {
      if (own.kind === "nested") {
        const grandchild = byName.get(own.node as string);
        if (
          grandchild &&
          carriesViolations(grandchild, byName) &&
          linkViolates(object, own, grandchild, byName, evaluator, depth + 1)
        )
          return true;
      } else if (own.hasValue?.severity === "Violation") {
        // Read aliases count as the canonical predicate, as the reader migrates them.
        const expected = constraintTerm(own.hasValue.term, evaluator.factory);
        const predicates = [own.predicate, ...(own.aliasPredicates ?? [])];
        if (
          !predicates.some((predicate) =>
            evaluator.objects(object, predicate).some((term) => term.equals(expected)),
          )
        )
          return true;
      }
    }
    if (evaluator.violated(child, object) !== undefined) return true;
  }
  return false;
}

/** Parse at an ACTUAL focus IRI; only nested focus nodes use strict conformance. */
function parseShapeAt(
  node: ManifestEntity | ManifestNode,
  iri: string,
  dataset: DatasetCore,
  factory: DataFactory,
  byName: ReadonlyMap<string, ManifestNode> = new Map(),
  strict = false,
  budget: ReadBudget = { visits: 0 },
): EntityData | undefined {
  if (budget.migration) migrationRead(budget.migration);
  if (++budget.visits > MAX_NODE_VISITS || !isSafeAbsoluteIri(iri)) return undefined;
  const doc = new TermWrapper(factory.namedNode(iri), dataset, factory);
  const data: EntityData = {};
  for (const field of node.fields) {
    if (field.kind !== "nested") {
      if (readFlatFieldInto(doc, planField(field), data, strict, budget.scope) === "reject")
        return undefined;
      continue;
    }
    const child = byName.get(field.node as string);
    if (!child) return undefined;
    // A Violation invariant or fixed value of a PRESENT child rejects this node however the
    // link is graded: an optional link must not hide a child that external SHACL rejects.
    // (Migration audits compare field projections only, like the invariant check below.)
    if (!budget.migration && carriesViolations(child, byName)) {
      budget.invariants ??= new InvariantEvaluator(dataset, factory);
      try {
        if (linkViolates(doc as unknown as Term, field, child, byName, budget.invariants))
          return undefined;
      } catch (error) {
        if (error instanceof InvariantBudgetExceeded) return undefined;
        throw error;
      }
    }
    const required = field.guards?.requiredFailClosed === true;
    const link = resolveNestedTarget(doc, field.predicate);
    if (link.reject) {
      if (required || strict) return undefined;
      continue;
    }
    const childData =
      link.target !== undefined &&
      (field.hasClass === undefined ||
        hasDatasetClass(doc, link.target, [field.hasClass], budget.migration, budget.scope))
        ? // An sh:node child must conform, so any present violation rejects it (strict).
          // A class-only (sh:class) child is its own class-targeted focus node: its
          // optional Warning/Info failures degrade exactly as they do at the root, and
          // only its required (fail-closed) constraints can reject it.
          parseShapeAt(child, link.target, dataset, factory, byName, !field.classOnly, budget)
        : undefined;
    if (budget.visits > MAX_NODE_VISITS) return undefined;
    if (childData === undefined) {
      // An optional edge may degrade at the root. Inside sh:node a present
      // violation makes THIS child non-conforming; its incoming edge grades it.
      if (required || (strict && (link.present || (field.minCount ?? 0) > 0))) return undefined;
      continue;
    }
    Object.assign(data, childData);
  }
  // Migration audits compare field projections only; invariants are checked on the staged
  // write itself, and alias migration cannot change them (invariant paths carry no aliases).
  if (!budget.migration && !invariantsHold(node, doc as unknown as Term, dataset, factory, budget))
    return undefined;
  return data;
}

function makeCompositeEntity(
  entity: CompositeManifestEntity,
  factory: DataFactory,
  migrationManifest: MigrationContext,
): ModelEntity {
  const runtimes = new Map<string, NodeRuntime>();
  for (const node of entity.nodes) {
    const plans = node.fields.filter((f) => f.kind !== "nested").map(planField);
    const nested = node.fields.filter((f) => f.kind === "nested");
    runtimes.set(node.name, {
      node,
      Wrapper: makeWrapperClass(node, plans, migrationManifest),
      plans,
      nested,
    });
  }
  const rootRt = runtimes.get(entity.root);
  // The validator guarantees the root resolves; this is a defence-in-depth assertion.
  if (!rootRt) throw new Error(`composite root "${entity.root}" has no node runtime`);

  const nodeIri = (rt: NodeRuntime, resourceUrl: string): string =>
    subjectIri(resourceUrl, rt.node.fragment);

  const subject = (resourceUrl: string): string => nodeIri(rootRt, resourceUrl);

  // Whether a node's subtree carries CONTENT on build — either supplied `data` OR a
  // build-time default that `writeFlatField` materialises even when the value is absent
  // (`defaultNow`, `materializeDefault` with a default). A node is materialised only when
  // its subtree has content, so an absent OPTIONAL sub-node leaves no bare typed shell —
  // but a node whose fields are wholly DEFAULTED still materialises (matching the flat
  // build path, so a required defaulted sub-node is never silently omitted).
  const subtreeHasData = (rt: NodeRuntime, data: EntityData): boolean => {
    for (const plan of rt.plans) {
      const { field } = plan;
      const v = data[field.name];
      if (v !== undefined && !(Array.isArray(v) && v.length === 0)) return true;
      if (field.defaultNow) return true;
      if (field.materializeDefault && field.default !== undefined) return true;
    }
    for (const nf of rt.nested) {
      const child = runtimes.get(nf.node as string);
      if (child && subtreeHasData(child, data)) return true;
    }
    return false;
  };

  const build = (resourceUrl: string, data: EntityData): Store => {
    const store = new Store();
    const buildNode = (rt: NodeRuntime, force: boolean): string | undefined => {
      if (!force && !subtreeHasData(rt, data)) return undefined;
      const iri = nodeIri(rt, resourceUrl);
      const doc = new rt.Wrapper(iri, store, factory);
      const request = { owner: rt.node, iri: doc.value };
      markUnchecked(
        doc,
        rt.node,
        freshMigrationNeeded(store, factory, request) ? migrationManifest : undefined,
      );
      for (const plan of rt.plans) {
        const field = { ...request, field: plan.field };
        if (freshMigrationNeeded(store, factory, field))
          migrateBeforeWrite(doc, migrationManifest, field);
        writeFlatField(doc, plan, data);
      }
      for (const nf of rt.nested) {
        const child = runtimes.get(nf.node as string);
        if (!child) continue;
        const childIri = buildNode(child, false);
        if (childIri !== undefined) {
          // Assert the shape's explicit class on writes; build-time ontology
          // ancestry is not available to a validator of the resulting document.
          // (Unchecked like main's unguarded types set: the final store is validated below.)
          if (nf.hasClass !== undefined) {
            typeSet(new TermWrapper(factory.namedNode(childIri), store, factory)).add(nf.hasClass);
          }
          writeIriLink(doc, nf.predicate, childIri);
        }
      }
      return iri;
    };
    const rootIri = buildNode(rootRt, true) as string;
    assertWriteConstraints(store, migrationManifest, factory, [
      { owner: rootRt.node, iri: rootIri },
    ]);
    return store;
  };

  const parse = (
    resourceUrl: string,
    dataset: DatasetCore,
    options: ParseOptions = {},
  ): EntityData | undefined => {
    if (options.scope !== undefined) checkParseScope(options.scope, dataset);
    if (!isSafeAbsoluteIri(resourceUrl)) return undefined;
    const rootIri = `${resourceUrl}#${rootRt.node.fragment}`;
    if (!isSafeAbsoluteIri(rootIri)) return undefined;
    // Target classes select root resources; sh:node applies child property constraints
    // without making the child shape's target classes an additional constraint.
    const doc = new rootRt.Wrapper(rootIri, dataset, factory);
    if (
      !(options.scope === undefined
        ? doc.isInstance
        : hasDatasetClass(
            doc,
            rootIri,
            [...rootRt.node.typeIris, ...(rootRt.node.aliasTypeIris ?? [])],
            undefined,
            options.scope,
          ))
    )
      return undefined;
    return parseShapeAt(
      rootRt.node,
      rootIri,
      dataset,
      factory,
      new Map(entity.nodes.map((node) => [node.name, node])),
      false,
      { visits: 0, scope: options.scope },
    );
  };

  return assembleEntity(
    {
      name: entity.name,
      typeIri: rootRt.node.typeIris[0] as string,
      Wrapper: rootRt.Wrapper,
      subject,
      build,
      parse,
    },
    migrationManifest,
    factory,
  );
}

/**
 * Interpret a shape-manifest into a typed {@link Model}. The manifest is validated
 * FAIL-CLOSED first ({@link validateManifest}); an invalid manifest throws before
 * any accessor is installed.
 */
export function defineModel(input: unknown, options: DefineModelOptions = {}): Model {
  const manifest = validateManifest(input);
  const factory = options.factory ?? (N3DataFactory as unknown as DataFactory);
  // An override supplies the owning model's migration context; the primary manifest's
  // own preservation checks always still run, so the option can never weaken a write.
  const migrationManifest: MigrationContext =
    options.migrationManifest === undefined
      ? { manifest, checkAlso: [] }
      : { manifest: validateManifest(options.migrationManifest), checkAlso: [manifest] };
  const entities: Record<string, ModelEntity> = {};
  for (const entity of manifest.entities) {
    entities[entity.name] = isCompositeEntity(entity)
      ? makeCompositeEntity(entity, factory, migrationManifest)
      : makeEntity(entity, factory, migrationManifest);
  }
  return { manifest, prefixes: { ...manifest.prefixes }, entities };
}
