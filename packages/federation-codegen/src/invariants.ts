// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex (GPT-6.1 Sol)
import {
  COMPARISON_RELATIONS,
  type ConstraintTerm,
  comparisonProblem,
  type EntityInvariant,
  type HasValueConstraint,
  type InvariantExpression,
  LIST_OPERATORS,
  MAX_FIELD_ATOMS,
  type ManifestField,
  type ValueTest,
  validateConstraintTerm,
  validateValueTest,
} from "@jeswr/model-runtime";
import type { Term } from "@rdfjs/types";
import { AdmissionError, type AdmissionViolation } from "./admission.js";
import { compareStrings, Graph, RDF, RDFS, SH, XSD } from "./rdf.js";
import {
  enumValues,
  type NodeShapeModel,
  type NormalizedShapes,
  propertySources,
  type ShapeConstraint,
} from "./shapes.js";

export function shapeTerm(term: Term): ConstraintTerm {
  if (term.termType === "NamedNode") return { kind: "iri", value: term.value };
  if (term.termType === "Literal" && !term.language)
    return { kind: "literal", value: term.value, datatype: term.datatype.value };
  return reject(term.value, "hasValue requires an IRI or an admitted typed literal");
}

function reject(subject: string, message: string): never {
  throw new AdmissionError([{ code: "invalid-invariant", severity: "error", subject, message }]);
}

/** Check against the conjoined field, never an incomplete merged source. */
function checkedTerm(term: ConstraintTerm, c: ShapeConstraint): ConstraintTerm {
  const field: ManifestField = {
    name: "value",
    predicate: c.pathIri,
    kind: c.kind,
    ...(c.datatype ? { datatype: c.datatype } : {}),
    ...(enumValues(c) ? { in: enumValues(c) } : {}),
    ...(c.maxCount !== undefined ? { maxCount: c.maxCount } : {}),
    guards: {
      ...(c.minLength !== undefined ? { minLength: c.minLength } : {}),
      ...(c.maxLength !== undefined ? { maxLength: c.maxLength } : {}),
      ...(c.minInclusive !== undefined ? { minInclusive: c.minInclusive } : {}),
      ...(c.maxInclusive !== undefined ? { maxInclusive: c.maxInclusive } : {}),
      ...(c.pattern === "\\S" ? { nonBlank: true } : {}),
      ...(c.pattern === "^https://" ? { iriPattern: "https" as const } : {}),
      ...(c.pattern === "^https?://" ? { iriPattern: "http-https" as const } : {}),
    },
  };
  try {
    return validateConstraintTerm(term, field);
  } catch (error) {
    return reject(c.shapeIri, String(error));
  }
}

/** The field as far as a rule about its values has to know it. */
function ruleField(c: ShapeConstraint): ManifestField {
  return {
    name: "value",
    predicate: c.pathIri,
    kind: c.kind,
    ...(c.datatype ? { datatype: c.datatype } : {}),
  };
}

export function propertyHasValue(c: ShapeConstraint): HasValueConstraint | undefined {
  const sources = propertySources(c).filter((s) => s.hasValue !== undefined);
  if (!sources.length) return undefined;
  if (c.maxCount !== 1 || c.ordered || c.node || (c.hasClass && !c.conceptIris))
    return reject(c.shapeIri, "property hasValue requires an admitted scalar or enum field");
  const term = checkedTerm(sources[0]?.hasValue as ConstraintTerm, c);
  if (sources.some((s) => JSON.stringify(s.hasValue) !== JSON.stringify(term)))
    return reject(c.shapeIri, "conflicting merged hasValue constraints");
  const severity = sources.some((s) => !s.severity || s.severity === `${SH}Violation`)
    ? "Violation"
    : sources.some((s) => s.severity === `${SH}Warning`)
      ? "Warning"
      : "Info";
  return { term, severity };
}

/** The parts of a property shape that make it a rule about the record instead of a field. */
const RULE_COMPONENTS = [
  ...COMPARISON_RELATIONS,
  "qualifiedValueShape",
  "qualifiedMinCount",
  "qualifiedMaxCount",
];

/**
 * A property shape with a comparison or a qualified count and no other constraint. One that mixes
 * them with a field's own constraints is not a rule, and admission refuses it.
 */
export function isFieldRule(graph: Graph, property: Term): boolean {
  // A type is never a field, and the property reader refuses it by name.
  if (graph.objects(property, `${SH}path`)[0]?.value === `${RDF}type`) return false;
  const says = graph.store
    .getQuads(property as never, null, null, null)
    .map((q) => q.predicate.value);
  const about = ["path", "severity", "message", "description", "name"].map((name) => SH + name);
  const rest = says.filter((p) => !about.includes(p) && p !== `${RDF}type`);
  return rest.length > 0 && rest.every((p) => RULE_COMPONENTS.some((name) => p === SH + name));
}

/** What a node shape with a logical operator may say besides. */
const LOGICAL_SHAPE = [
  `${RDF}type`,
  `${SH}targetClass`,
  `${SH}property`,
  ...["not", ...LIST_OPERATORS].map((op) => SH + op),
  `${SH}message`,
  `${SH}severity`,
  `${RDFS}label`,
  `${RDFS}comment`,
];

/**
 * Whether a shape's `sh:xone` is one this parser reads. One in a shape that says more (such as
 * `sh:closed`) is left to admission, which refuses it next to everything else it finds there.
 */
export function readsXone(graph: Graph, shape: Term | string): boolean {
  return graph.store
    .getQuads(shape as never, null, null, null)
    .every((q) => LOGICAL_SHAPE.includes(q.predicate.value));
}

/** A plain decimal as the runtime compares it: digits on both sides of any point. */
const plainNumber = (lexical: string) => lexical.replace(/^([+-]?)\./, "$10.").replace(/\.$/, "");

export interface ShapeInvariants {
  byClass: Map<string, EntityInvariant[]>;
  /** Nodes fully checked by this closed parser; ordinary admission must not reinterpret them. */
  consumed: Set<string>;
}

/**
 * Parse the ORIGINAL graph at each call, independently of the compiled manifest.
 *
 * `propertyViolations` collects each property-level `sh:hasValue` rejection instead of
 * throwing it, so admission can report it next to every other diagnostic (sst-mrmf).
 * Undefined (the default) throws, as every compile and fidelity path needs. Structural
 * rejections of the logical graph always throw.
 */
export function shapeInvariants(
  shapes: NormalizedShapes,
  propertyViolations?: AdmissionViolation[],
): ShapeInvariants {
  const graph = new Graph(shapes.quads);
  const consumed = new Set<string>();
  const byClass = new Map<string, EntityInvariant[]>();
  const incoming = new Map<string, number>();
  const key = (t: Term) => JSON.stringify([t.termType, t.value]);
  for (const q of graph.store) incoming.set(key(q.object), (incoming.get(key(q.object)) ?? 0) + 1);
  const one = (node: Term | string, key: string): Term => {
    const terms = graph.objects(node, `${SH}${key}`);
    if (terms.length !== 1 || !terms[0])
      return reject(typeof node === "string" ? node : node.value, `expected one sh:${key}`);
    return terms[0];
  };
  const take = (node: Term): void => {
    if (
      !["BlankNode", "NamedNode"].includes(node.termType) ||
      consumed.has(node.value) ||
      incoming.get(key(node)) !== 1
    )
      reject(node.value, "expression/list nodes must be used once (no reuse or cycles)");
    consumed.add(node.value);
  };
  const closed = (node: Term | string, allowed: string[]): void => {
    for (const q of graph.store.getQuads(node as Term, null, null, null))
      if (!allowed.includes(q.predicate.value))
        reject(q.subject.value, `unsupported expression predicate ${q.predicate.value}`);
  };
  const fieldAt = (path: Term, focus: NodeShapeModel, where: string): ShapeConstraint => {
    if (path.termType !== "NamedNode")
      reject(where, "expression paths must be single predicate IRIs");
    const c = focus.properties.find((p) => p.pathIri === path.value);
    if (!c || c.aliasPredicates || c.ordered)
      return reject(where, "path must identify a direct field on the current entity");
    return c;
  };
  const integer = (node: Term, name: string, least: number): number | undefined => {
    if (!graph.objects(node, `${SH}${name}`).length) return undefined;
    const n = one(node, name);
    if (
      n.termType !== "Literal" ||
      n.datatype.value !== `${XSD}integer` ||
      !/^\+?\d+$/.test(n.value) ||
      Number(n.value) < least ||
      Number(n.value) > 1000
    )
      reject(node.value, `sh:${name} must be an xsd:integer from ${least} to 1000`);
    return Number(n.value);
  };
  /** The members of a list whose cells belong to this expression alone. */
  const members = (head: Term, where: string, most: number): Term[] => {
    const found: Term[] = [];
    let cell = head;
    while (!(cell.termType === "NamedNode" && cell.value === `${RDF}nil`)) {
      take(cell);
      closed(cell, [`${RDF}first`, `${RDF}rest`]);
      const first = graph.objects(cell, `${RDF}first`);
      const rest = graph.objects(cell, `${RDF}rest`);
      if (first.length !== 1 || rest.length !== 1 || !first[0] || !rest[0])
        return reject(cell.value, "malformed RDF list");
      if (found.push(first[0]) > most) reject(where, `a list exceeds ${most} members`);
      cell = rest[0];
    }
    if (!found.length) reject(where, "a list must not be empty");
    return found;
  };
  /** One number: the same least and greatest value. */
  const sameNumber = (node: Term): string => {
    const [least, most] = [one(node, "minInclusive"), one(node, "maxInclusive")];
    if (least.termType !== "Literal" || !least.equals(most))
      reject(node.value, "a number in a rule must have one value");
    return plainNumber(least.value);
  };
  const ValueTests = ["in", "minInclusive", "datatype", "class", "nodeKind"];
  const says = (node: Term, name: string) => graph.objects(node, `${SH}${name}`).length > 0;
  /** `sh:or` of numbers, and not of expressions about paths. */
  const orOfNumbers = (node: Term): boolean => {
    const head = graph.objects(node, `${SH}or`)[0];
    const first = head && graph.objects(head, `${RDF}first`)[0];
    return first !== undefined && says(first, "minInclusive") && !says(first, "path");
  };
  const isValueTest = (node: Term) =>
    !says(node, "path") && (ValueTests.some((name) => says(node, name)) || orOfNumbers(node));
  /** What `node` asks of one value of `c`. The caller has closed the node's predicates. */
  const valueTest = (node: Term, c: ShapeConstraint): ValueTest => {
    const kinds = [...ValueTests, "or"].filter((name) => says(node, name));
    if (kinds.length !== 1) reject(node.value, "a rule asks one thing of a value");
    const kind = kinds[0] as string;
    // Only one number is written with it, as `sh:minInclusive` and `sh:maxInclusive` of that number.
    if (says(node, "maxInclusive") && kind !== "minInclusive")
      reject(node.value, "a rule asks one thing of a value");
    let test: ValueTest;
    if (kind === "in") test = { terms: members(one(node, "in"), node.value, 256).map(shapeTerm) };
    else if (kind === "minInclusive") test = { numbers: [sameNumber(node)] };
    else if (kind === "or")
      test = {
        numbers: members(one(node, "or"), node.value, 256).map((number) => {
          take(number);
          closed(number, [`${SH}minInclusive`, `${SH}maxInclusive`]);
          return sameNumber(number);
        }),
      };
    else {
      const value = one(node, kind);
      if (value.termType !== "NamedNode") return reject(node.value, `invalid sh:${kind}`);
      if (kind === "datatype") test = { datatype: value.value };
      else if (kind === "class") test = { hasClass: value.value };
      else test = { nodeKind: value.value.replace(SH, "") as "IRI" };
    }
    try {
      return validateValueTest(test, ruleField(c));
    } catch (error) {
      return reject(node.value, String(error));
    }
  };
  const TestPredicates = [...ValueTests, "maxInclusive", "or"].map((name) => SH + name);
  /** A count of values of one kind: `sh:qualifiedValueShape` with a test and no path of its own. */
  const qualifiedCount = (node: Term, c: ShapeConstraint): InvariantExpression => {
    const target = one(node, "qualifiedValueShape");
    take(target);
    closed(target, TestPredicates);
    const min = integer(node, "qualifiedMinCount", 0);
    const max = integer(node, "qualifiedMaxCount", 0);
    if (min === undefined && max === undefined)
      reject(node.value, "a qualified shape needs a count");
    if (min !== undefined && max !== undefined && min > max) reject(node.value, "impossible count");
    return {
      op: "values",
      path: c.pathIri,
      where: valueTest(target, c),
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
    };
  };
  const metadataOf = (node: string): Pick<EntityInvariant, "severity" | "message"> => {
    const severity = graph.objects(node, `${SH}severity`);
    if (
      severity.length > 1 ||
      (severity[0] &&
        (severity[0].termType !== "NamedNode" ||
          ![`${SH}Violation`, `${SH}Warning`, `${SH}Info`].includes(severity[0].value)))
    )
      reject(node, "invalid invariant severity");
    const message = graph.objects(node, `${SH}message`);
    if (
      message.length > 1 ||
      message.some(
        (t) => t.termType !== "Literal" || (!t.language && t.datatype.value !== `${XSD}string`),
      )
    )
      reject(node, "expected at most one literal message");
    return {
      severity: (severity[0]?.value.slice(SH.length) ?? "Violation") as EntityInvariant["severity"],
      ...(message[0] ? { message: message[0].value } : {}),
    };
  };
  for (const shape of shapes.nodeShapes) {
    const invariants: EntityInvariant[] = [];
    for (const rule of shape.fieldRules ?? []) {
      const node = { termType: "NamedNode", value: rule } as Term;
      take(node);
      const { severity, message } = metadataOf(rule);
      const c = fieldAt(one(rule, "path"), shape, rule);
      const relation = COMPARISON_RELATIONS.find((name) => graph.objects(rule, SH + name).length);
      let expression: InvariantExpression;
      const about = ["path", "severity", "message", "description", "name"].map((n) => SH + n);
      about.push(`${RDF}type`);
      if (relation) {
        closed(rule, [...about, SH + relation]);
        const other = fieldAt(one(rule, relation), shape, rule);
        const problem =
          other === c
            ? "a field can't be compared with itself"
            : comparisonProblem(relation, ruleField(c), ruleField(other));
        if (problem) reject(rule, problem);
        expression = { op: "compare", path: c.pathIri, relation, other: other.pathIri };
      } else {
        const parts = ["qualifiedValueShape", "qualifiedMinCount", "qualifiedMaxCount"];
        closed(rule, [...about, ...parts.map((name) => SH + name)]);
        expression = qualifiedCount(node, c);
      }
      invariants.push({
        shape: rule,
        severity,
        expression,
        ...(message !== undefined ? { message } : {}),
      });
    }
    for (const shapeIri of shape.shapeIris ?? [shape.iri]) {
      let atoms = 0;
      let fieldAtoms = 0;
      const fieldAtom = () => {
        if (++fieldAtoms > MAX_FIELD_ATOMS)
          reject(shapeIri, `field atoms exceed ${MAX_FIELD_ATOMS}`);
      };
      const parse = (node: Term, focus: NodeShapeModel, depth: number): InvariantExpression => {
        if (depth > 4) reject(shapeIri, "logical depth exceeds 4");
        take(node);
        // All of several property shapes: how "none of the others" is written.
        const parts = graph.objects(node, `${SH}property`);
        if (parts.length) {
          closed(node, [`${SH}property`]);
          if (parts.length > 16) reject(node.value, "logical list exceeds 16 operands");
          const expressions = parts.map((part) => parse(part, focus, depth + 1));
          expressions.sort((a, b) => compareStrings(JSON.stringify(a), JSON.stringify(b)));
          return { op: "and", expressions };
        }
        const operators = ["not", ...LIST_OPERATORS].filter(
          (op) => says(node, op) && !(op === "or" && says(node, "path")),
        );
        if (operators.length) {
          if (operators.length !== 1)
            reject(node.value, "expression must have exactly one operator");
          const op = operators[0] as "not" | (typeof LIST_OPERATORS)[number];
          closed(node, [`${SH}${op}`]);
          return logical(op, one(node, op), focus, depth);
        }
        const path = one(node, "path");
        const c = fieldAt(path, focus, node.value);
        const qualifiedTest = graph.objects(node, `${SH}qualifiedValueShape`)[0];
        if (qualifiedTest && isValueTest(qualifiedTest)) {
          fieldAtom();
          const own = ["path", "qualifiedValueShape", "qualifiedMinCount", "qualifiedMaxCount"];
          closed(
            node,
            own.map((name) => SH + name),
          );
          return qualifiedCount(node, c);
        }
        if (says(node, "minCount") || says(node, "maxCount")) {
          // How many values there are and, for "must be one of", what every one of them is.
          fieldAtom();
          closed(node, [`${SH}path`, `${SH}minCount`, `${SH}maxCount`, ...TestPredicates]);
          const min = integer(node, "minCount", 0);
          const max = integer(node, "maxCount", 0);
          if (min !== undefined && max !== undefined && min > max)
            reject(node.value, "impossible count");
          const tested = [...ValueTests, "maxInclusive", "or"].some((name) => says(node, name));
          return {
            op: "values",
            path: path.value,
            ...(tested ? { where: valueTest(node, c), every: true as const } : {}),
            ...(min !== undefined ? { min } : {}),
            ...(max !== undefined ? { max } : {}),
          };
        }
        if (++atoms > 16) reject(shapeIri, "total atoms exceeds 16");
        if (graph.objects(node, `${SH}hasValue`).length) {
          closed(node, [`${SH}path`, `${SH}hasValue`]);
          return {
            op: "hasValue",
            path: path.value,
            term: checkedTerm(shapeTerm(one(node, "hasValue")), c),
          };
        }
        closed(node, [`${SH}path`, `${SH}qualifiedMinCount`, `${SH}qualifiedValueShape`]);
        const n = one(node, "qualifiedMinCount");
        if (
          n.termType !== "Literal" ||
          n.datatype.value !== `${XSD}integer` ||
          !/^\+?\d+$/.test(n.value) ||
          !Number.isSafeInteger(Number(n.value)) ||
          Number(n.value) < 1 ||
          Number(n.value) > 16
        )
          reject(node.value, "qualified minimum must be a positive xsd:integer <= 16");
        const target = c.node
          ? shapes.nodeShapes.find((s) => (s.shapeIris ?? [s.iri]).includes(c.node as string))
          : shapes.nodeShapes.find((s) => s.targetClass === c.hasClass);
        if (c.kind !== "iri" || !target || (!c.node && !c.compositeLink && c.maxCount === 1))
          return reject(
            node.value,
            "qualified path requires a composite link or class-linked IRI collection with a projected target",
          );
        return {
          op: "qualified",
          path: path.value,
          targetClass: target.targetClass,
          minCount: Number(n.value),
          expression: parse(one(node, "qualifiedValueShape"), target, depth),
        };
      };
      const logical = (
        op: "not" | (typeof LIST_OPERATORS)[number],
        operand: Term,
        focus: NodeShapeModel,
        depth: number,
      ): InvariantExpression => {
        if (depth > 4) reject(shapeIri, "logical depth exceeds 4");
        if (op === "not") return { op, expression: parse(operand, focus, depth + 1) };
        const expressions: InvariantExpression[] = [];
        let cell = operand;
        while (!(cell.termType === "NamedNode" && cell.value === `${RDF}nil`)) {
          take(cell);
          closed(cell, [`${RDF}first`, `${RDF}rest`]);
          const first = graph.objects(cell, `${RDF}first`),
            rest = graph.objects(cell, `${RDF}rest`);
          if (first.length !== 1 || rest.length !== 1 || !first[0] || !rest[0])
            reject(cell.value, "malformed logical RDF list");
          if (expressions.length >= 16) reject(cell.value, "logical list exceeds 16 operands");
          expressions.push(parse(first[0] as Term, focus, depth + 1));
          cell = rest[0] as Term;
        }
        if (!expressions.length) reject(shapeIri, "logical lists must be non-empty");
        if (op === "xone" && expressions.length < 2)
          reject(shapeIri, "sh:xone needs at least two operands");
        return { op, expressions };
      };
      for (const op of ["not", ...LIST_OPERATORS] as const) {
        if (!graph.objects(shapeIri, `${SH}${op}`).length) continue;
        if (op === "xone" && !readsXone(graph, shapeIri)) continue;
        closed(shapeIri, LOGICAL_SHAPE);
        const { severity, message } = metadataOf(shapeIri);
        invariants.push({
          shape: shapeIri,
          severity,
          expression: logical(op, one(shapeIri, op), shape, 0),
          ...(message !== undefined ? { message } : {}),
        });
      }
    }
    if (invariants.length) byClass.set(shape.targetClass, invariants);
    for (const c of shape.properties) {
      for (const source of propertySources(c))
        if (graph.objects(source.shapeIri, `${SH}hasValue`).length > 1)
          reject(source.shapeIri, "expected one sh:hasValue");
      if (!propertyViolations) propertyHasValue(c);
      else
        try {
          propertyHasValue(c);
        } catch (error) {
          if (!(error instanceof AdmissionError)) throw error;
          propertyViolations.push(...error.violations);
        }
    }
  }
  return { byClass, consumed };
}
