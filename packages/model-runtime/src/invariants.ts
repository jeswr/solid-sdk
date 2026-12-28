// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
import type { DataFactory, Term } from "@rdfjs/types";
import { DataFactory as Factory } from "n3";
import { orderKind } from "./compare.js";
import {
  expandDatatype,
  iriMapper,
  isExactDecimalLexical,
  literalMapper,
  readLiteral,
  VALIDATED_DATATYPES,
  XSD,
} from "./datatypes.js";
import { isSafeAbsoluteIri, withinLengthBounds } from "./guards.js";
import {
  type AnyManifestEntity,
  isCompositeEntity,
  type ManifestEntity,
  ManifestError,
  type ManifestField,
  type ManifestNode,
} from "./manifest.js";

export type ConstraintTerm =
  | { kind: "iri"; value: string }
  | { kind: "literal"; value: string; datatype: string };
export type ConstraintSeverity = "Violation" | "Warning" | "Info";
export interface HasValueConstraint {
  term: ConstraintTerm;
  severity: ConstraintSeverity;
}
export type InvariantExpression =
  | { op: "hasValue"; path: string; term: ConstraintTerm }
  | { op: "not"; expression: InvariantExpression }
  | { op: "and"; expressions: InvariantExpression[] }
  | { op: "or"; expressions: InvariantExpression[] }
  /** Exactly one of these holds. */
  | { op: "xone"; expressions: InvariantExpression[] }
  /**
   * How many values a field has (`min`, `max`), counting only those that pass `where`; `every`
   * asks that all of them pass it. "Given" is `min: 1` and "not given" `max: 0`.
   */
  | { op: "values"; path: string; where?: ValueTest; every?: true; min?: number; max?: number }
  /** Two fields of one record. The order relations hold between every value and every value. */
  | { op: "compare"; path: string; relation: ComparisonRelation; other: string }
  | {
      op: "qualified";
      path: string;
      targetClass: string;
      minCount: number;
      expression: InvariantExpression;
    };
export const COMPARISON_RELATIONS = ["lessThan", "lessThanOrEquals", "equals", "disjoint"] as const;
export type ComparisonRelation = (typeof COMPARISON_RELATIONS)[number];
/** What one raw value has to be. */
export type ValueTest =
  /** Exactly one of these terms. */
  | { terms: ConstraintTerm[] }
  /** A number equal to one of these, however either is written. */
  | { numbers: string[] }
  | { datatype: string }
  /** An instance in the data graph. */
  | { hasClass: string }
  | { nodeKind: "IRI" | "BlankNodeOrIRI" | "Literal" };
export interface EntityInvariant {
  shape: string;
  severity: ConstraintSeverity;
  message?: string;
  expression: InvariantExpression;
}
export type InvariantOwner = ManifestEntity | ManifestNode;
export const MAX_INVARIANT_DEPTH = 4;
export const MAX_INVARIANT_ATOMS = 16;
/** `values` and `compare` read one field each: "at most one of ten" takes 90 of them. */
export const MAX_FIELD_ATOMS = 128;
export const MAX_TEST_TERMS = 256;
/** Every operator over a list. */
export const LIST_OPERATORS = ["and", "or", "xone"] as const;

function fail(message: string): never {
  throw new ManifestError(`invariant: ${message}`);
}
function object(raw: unknown, keys: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("expected an object");
  for (const key of Object.keys(raw)) if (!keys.includes(key)) fail(`unknown key ${key}`);
  return raw as Record<string, unknown>;
}
function iri(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 4096 || !isSafeAbsoluteIri(raw))
    fail("expected a safe absolute IRI");
  return raw;
}
export function constraintTerm(term: ConstraintTerm, factory: DataFactory = Factory): Term {
  return term.kind === "iri"
    ? factory.namedNode(term.value)
    : factory.literal(term.value, factory.namedNode(term.datatype));
}

/** Why two fields can't be compared this way, or undefined if they can. */
export function comparisonProblem(
  relation: ComparisonRelation,
  a: Pick<ManifestField, "kind" | "datatype">,
  b: Pick<ManifestField, "kind" | "datatype">,
): string | undefined {
  if (relation === "lessThan" || relation === "lessThanOrEquals") {
    const [x, y] = [a, b].map((f) => (f.kind === "literal" ? orderKind(f.datatype) : undefined));
    if (x === undefined || x !== y)
      return "order comparisons need two number, two date or two dateTime fields";
    return undefined;
  }
  // These compare whole RDF terms, so terms of different kinds could never be the same.
  const links = (f: Pick<ManifestField, "kind">) => f.kind === "iri" || f.kind === "nested";
  if (a.kind === "either" || b.kind === "either") return undefined;
  if (links(a) !== links(b)) return "one field holds links and the other literals";
  if (!links(a) && expandDatatype(a.datatype as string) !== expandDatatype(b.datatype as string))
    return "equality comparisons need fields of the same datatype";
  return undefined;
}

/** Check a test against the field whose values it is for, so it can never be one that no value passes. */
export function validateValueTest(raw: unknown, field: ManifestField): ValueTest {
  const t = object(raw, ["terms", "numbers", "datatype", "hasClass", "nodeKind"]);
  if (Object.keys(t).length !== 1) fail("a value test must have exactly one kind");
  const literal = field.kind === "literal" || field.kind === "either";
  const link = field.kind !== "literal";
  if (t.terms !== undefined) {
    if (!Array.isArray(t.terms) || !t.terms.length || t.terms.length > MAX_TEST_TERMS)
      fail(`a value test must list 1 to ${MAX_TEST_TERMS} terms`);
    return {
      terms: t.terms.map((raw): ConstraintTerm => {
        const term = object(raw, ["kind", "value", "datatype"]);
        if (typeof term.value !== "string" || term.value.length > 4096) fail("invalid term value");
        if (term.kind === "iri" && term.datatype === undefined) {
          if (!link) fail("an address can't be a value of a literal field");
          return { kind: "iri", value: iri(term.value) };
        }
        const datatype = field.kind === "either" ? `${XSD}string` : field.datatype;
        if (term.kind !== "literal" || !literal || term.datatype !== expandDatatype(datatype ?? ""))
          fail("term is incompatible with field datatype/kind");
        const checked: ConstraintTerm = {
          kind: "literal",
          value: term.value,
          datatype: term.datatype as string,
        };
        const rdf = constraintTerm(checked);
        let canonical: Term;
        try {
          canonical = literalMapper(checked.datatype).from(readLiteral(rdf) as never, Factory);
        } catch {
          return fail("invalid literal");
        }
        // Terms are compared as they are written, so one that this runtime writes another way
        // (a date without its zone) would never match. Both spellings of a boolean are listed.
        if (!rdf.equals(canonical) && checked.datatype !== `${XSD}boolean`)
          fail("literal must have the field's canonical lexical form");
        return checked;
      }),
    };
  }
  if (t.numbers !== undefined) {
    if (field.kind !== "literal" || orderKind(field.datatype) !== "number")
      fail("a test for numbers requires a number field");
    if (!Array.isArray(t.numbers) || !t.numbers.length || t.numbers.length > MAX_TEST_TERMS)
      fail(`a value test must list 1 to ${MAX_TEST_TERMS} numbers`);
    if (!t.numbers.every(isExactDecimalLexical)) fail("expected plain numbers");
    return { numbers: [...(t.numbers as string[])] };
  }
  if (t.datatype !== undefined) {
    if (!literal || !VALIDATED_DATATYPES.includes(t.datatype as string))
      fail("a datatype test requires a literal field and a validated datatype");
    return { datatype: t.datatype as string };
  }
  if (t.hasClass !== undefined) {
    if (!link) fail("a class test requires a link");
    return { hasClass: iri(t.hasClass) };
  }
  if (t.nodeKind !== "IRI" && t.nodeKind !== "BlankNodeOrIRI" && t.nodeKind !== "Literal")
    fail("invalid node kind");
  return { nodeKind: t.nodeKind };
}

/** Exact, writable RDF identity, checked against the owning field's complete scalar contract. */
export function validateConstraintTerm(raw: unknown, field: ManifestField): ConstraintTerm {
  const t = object(raw, ["kind", "value", "datatype"]);
  if (typeof t.value !== "string" || t.value.length > 4096) fail("invalid term value");
  if (field.kind === "nested" || field.collection === "ordered")
    fail("hasValue requires a scalar value field");
  // The term below is read and canonicalised through the default number mapper, which
  // has no exact projection: property constraints and invariant atoms both fail closed.
  if (field.decimal !== undefined) fail("hasValue is not supported on an exact decimal field");
  let term: ConstraintTerm;
  let value: unknown;
  try {
    if (t.kind === "iri" && field.kind === "iri" && t.datatype === undefined) {
      term = { kind: "iri", value: iri(t.value) };
      value = term.value;
    } else if (
      t.kind === "literal" &&
      field.kind === "literal" &&
      t.datatype === expandDatatype(field.datatype as string)
    ) {
      term = { kind: "literal", value: t.value, datatype: iri(t.datatype) };
      const rdf = constraintTerm(term);
      value = readLiteral(rdf);
      if (!rdf.equals(literalMapper(term.datatype).from(value as never, Factory)))
        fail("literal must have the field's canonical lexical form");
    } else return fail("term is incompatible with field datatype/kind");
  } catch (error) {
    if (error instanceof ManifestError) throw error;
    return fail("invalid literal");
  }
  const g = field.guards;
  if (field.maxCount === 0) fail("hasValue is incompatible with maxCount 0");
  if (
    field.in &&
    !field.in.some((v) =>
      constraintTerm(term).equals(
        (field.kind === "iri" ? iriMapper() : literalMapper(field.datatype as string)).from(
          v as never,
          Factory,
        ),
      ),
    )
  )
    fail("term is outside field enumeration");
  if (
    typeof value === "number" &&
    ((Number.isNaN(value) && (g?.minInclusive !== undefined || g?.maxInclusive !== undefined)) ||
      (g?.minInclusive !== undefined && value < g.minInclusive) ||
      (g?.maxInclusive !== undefined && value > g.maxInclusive))
  )
    fail("term is outside field bounds");
  if (typeof value === "string") {
    if (!withinLengthBounds(value, g?.minLength, g?.maxLength) || (g?.nonBlank && !value.trim()))
      fail("term violates string guards");
    for (const scheme of [g?.iriPattern, g?.iriScheme])
      if (
        scheme &&
        !value.startsWith("https://") &&
        !(scheme === "http-https" && value.startsWith("http://"))
      )
        fail("term violates IRI scheme");
  }
  return term;
}
export function validateHasValue(raw: unknown, field: ManifestField): HasValueConstraint {
  const c = object(raw, ["term", "severity"]);
  if (field.collection !== undefined) fail("property hasValue requires a singleton field");
  if (
    field.default !== undefined ||
    field.defaultNow !== undefined ||
    field.materializeDefault !== undefined
  )
    fail("hasValue cannot be combined with defaults");
  return { term: validateConstraintTerm(c.term, field), severity: severity(c.severity) };
}
function severity(raw: unknown): ConstraintSeverity {
  if (raw !== "Violation" && raw !== "Warning" && raw !== "Info") fail("invalid severity");
  return raw;
}

export function invariantOwners(entities: AnyManifestEntity[]): InvariantOwner[] {
  return entities.flatMap<InvariantOwner>((e) => (isCompositeEntity(e) ? e.nodes : [e]));
}

/** Validate every path in its own entity context, including the qualified target context. */
export function validateEntityInvariants(entities: AnyManifestEntity[]): void {
  const owners = invariantOwners(entities);
  const groups = new Map<InvariantOwner, ReadonlyMap<string, ManifestNode>>();
  for (const entity of entities) {
    if (!isCompositeEntity(entity)) continue;
    const nodes = new Map(entity.nodes.map((node) => [node.name, node]));
    for (const node of entity.nodes) groups.set(node, nodes);
  }
  for (const owner of owners) {
    if (owner.invariants === undefined) continue;
    if (
      !Array.isArray(owner.invariants) ||
      !owner.invariants.length ||
      owner.invariants.length > 64
    )
      fail("invariants must contain 1 to 64 constraints");
    const atomsByShape = new Map<string, number>();
    const fieldAtomsByShape = new Map<string, number>();
    const seen = new Set<unknown>();
    owner.invariants = owner.invariants.map((raw) => {
      const c = object(raw, ["shape", "severity", "message", "expression"]);
      const shape = iri(c.shape);
      const parse = (
        rawExpr: unknown,
        focus: InvariantOwner,
        depth: number,
      ): InvariantExpression => {
        if (depth > MAX_INVARIANT_DEPTH || seen.has(rawExpr))
          fail("expression depth or reuse bound exceeded");
        seen.add(rawExpr);
        const e = object(rawExpr, [
          "op",
          "path",
          "term",
          "targetClass",
          "minCount",
          "expression",
          "expressions",
          "where",
          "every",
          "min",
          "max",
          "relation",
          "other",
        ]);
        const keys = (allowed: string[]) => object(e, allowed);
        if (e.op === "not") {
          keys(["op", "expression"]);
          return { op: "not", expression: parse(e.expression, focus, depth + 1) };
        }
        if (e.op === "and" || e.op === "or" || e.op === "xone") {
          keys(["op", "expressions"]);
          if (!Array.isArray(e.expressions) || !e.expressions.length || e.expressions.length > 16)
            fail("logical list must contain 1 to 16 expressions");
          if (e.op === "xone" && e.expressions.length < 2)
            fail("exactly one of several needs at least two expressions");
          return {
            op: e.op,
            expressions: e.expressions.map((child) => parse(child, focus, depth + 1)),
          };
        }
        const ofField = e.op === "values" || e.op === "compare";
        const counts = ofField ? fieldAtomsByShape : atomsByShape;
        const atoms = (counts.get(shape) ?? 0) + 1;
        counts.set(shape, atoms);
        if (atoms > (ofField ? MAX_FIELD_ATOMS : MAX_INVARIANT_ATOMS)) fail("too many atoms");
        const path = iri(e.path);
        const fieldAt = (predicate: string): ManifestField => {
          const fields = focus.fields.filter((f) => f.predicate === predicate);
          if (fields.length !== 1 || !fields[0])
            fail("path must identify one field on the current entity");
          // Atoms read the raw path predicate exactly as SHACL does; a read alias would make the
          // runtime's field and the atom disagree, so it is not understood (fail closed).
          if (fields[0].aliasPredicates?.length) fail("invariant paths cannot carry read aliases");
          return fields[0];
        };
        const field = fieldAt(path);
        if (ofField && field.collection === "ordered") fail("a rule can't read an ordered field");
        if (e.op === "compare") {
          keys(["op", "path", "relation", "other"]);
          const relation = COMPARISON_RELATIONS.find((known) => known === e.relation);
          if (relation === undefined) return fail("unknown comparison");
          const other = fieldAt(iri(e.other));
          if (other === field) fail("a field can't be compared with itself");
          if (other.collection === "ordered") fail("a rule can't read an ordered field");
          const problem = comparisonProblem(relation, field, other);
          if (problem) fail(problem);
          return { op: "compare", path, relation, other: other.predicate };
        }
        if (e.op === "values") {
          keys(["op", "path", "where", "every", "min", "max"]);
          for (const n of [e.min, e.max])
            if (
              n !== undefined &&
              (!Number.isInteger(n) || (n as number) < 0 || (n as number) > 1000)
            )
              fail("a count must be a whole number up to 1000");
          if (e.min === undefined && e.max === undefined && e.every === undefined)
            fail("a rule on values must ask for something");
          if (e.min !== undefined && e.max !== undefined && (e.min as number) > (e.max as number))
            fail("impossible count");
          if (e.every !== undefined && (e.every !== true || e.where === undefined))
            fail("every must be true and needs a test");
          return {
            op: "values",
            path,
            ...(e.where !== undefined ? { where: validateValueTest(e.where, field) } : {}),
            ...(e.every ? { every: true as const } : {}),
            ...(e.min !== undefined ? { min: e.min as number } : {}),
            ...(e.max !== undefined ? { max: e.max as number } : {}),
          };
        }
        if (e.op === "hasValue") {
          keys(["op", "path", "term"]);
          return {
            op: "hasValue",
            path,
            term: validateConstraintTerm(
              e.term,
              field.kind === "nested" ? { ...field, kind: "iri" } : field,
            ),
          };
        }
        if (e.op !== "qualified") fail("unknown operator");
        keys(["op", "path", "targetClass", "minCount", "expression"]);
        if (field.kind !== "nested" && (field.kind !== "iri" || field.collection !== "set"))
          fail("qualified path requires a composite link or IRI collection");
        if (
          !Number.isInteger(e.minCount) ||
          (e.minCount as number) < 1 ||
          (e.minCount as number) > 16
        )
          fail("qualified minimum must be 1 to 16");
        const targetClass = iri(e.targetClass);
        const targets = owners.filter((o) => o.typeIris.includes(targetClass));
        if (targets.length !== 1 || !targets[0]) fail("qualified target must identify one entity");
        const target = targets[0];
        if (field.kind === "nested" && groups.get(focus)?.get(field.node as string) !== target)
          fail("qualified target differs from link target");
        return {
          op: "qualified",
          path,
          targetClass,
          minCount: e.minCount as number,
          expression: parse(e.expression, target, depth),
        };
      };
      const result: EntityInvariant = {
        shape,
        severity: severity(c.severity),
        expression: parse(c.expression, owner, 0),
      };
      if (c.message !== undefined) {
        if (typeof c.message !== "string" || c.message.length > 4096) fail("invalid message");
        result.message = c.message;
      }
      return result;
    });
  }
}
