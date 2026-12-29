// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/**
 * Compile a normalized SHACL shape model + the per-domain codegen config into a
 * {@link ModelManifest} (model.json) — the VERIFIED PROJECTION of shapes.ttl
 * (design §7.2). Shape-derived fields (name, predicate, kind, datatype, cardinality,
 * the http(s) scheme guard from an `^https?://` pattern, requiredFailClosed from
 * minCount) come straight from the shape; the historical lexical guards come from
 * the config. Every field's guard provenance is recorded so the fidelity assertion
 * can prove each traces to EITHER a shape constraint OR a config entry.
 *
 * The result is validated fail-closed by the runtime's own `validateManifest`.
 */

import {
  type AnyManifestEntity,
  type CompositeManifestEntity,
  expandDatatype,
  literalMapper,
  type ManifestEntity,
  type ManifestField,
  type ManifestFieldGuards,
  type ManifestNode,
  type ModelManifest,
  RUNTIME_MAJOR,
  type StringPattern,
  validateManifest,
  XSD,
} from "@jeswr/model-runtime";
import {
  assertClassOwnership,
  type CodegenConfig,
  type CompositeEntityConfig,
  entityConfigFor,
  type FieldConfig,
  isCompositeConfig,
} from "./config.js";
import { propertyHasValue, shapeInvariants } from "./invariants.js";
import { orderedItemTargets, orderedScalar, resolveOrdered } from "./ordered.js";
import { iriSchemeForPattern } from "./patterns.js";
import { SH } from "./rdf.js";
import {
  enumValues,
  implicitClassTargets,
  localName,
  type NodeShapeModel,
  type NormalizedShapes,
  propertySources,
  type ShapeConstraint,
  type ShapeKind,
  sharedAliasPredicates,
} from "./shapes.js";

export { iriSchemeForPattern };

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A `sh:minCount ≥ 1` compiles to a fail-closed requirement ONLY at
 * `sh:severity sh:Violation` (SHACL's default when severity is ABSENT). A
 * Warning/Info-graded minCount is ADVISORY — it stays in shapes.ttl for
 * validation-time but compiles to NO runtime guard (design G1).
 */
export function isFailClosedSeverity(severity: string | undefined): boolean {
  return severity === undefined || severity === `${SH}Violation`;
}

function requiresPresence(c: ShapeConstraint): boolean {
  return propertySources(c).some(
    (source) => (source.minCount ?? 0) >= 1 && isFailClosedSeverity(source.severity),
  );
}

/** Which guards on a field came from the config (vs the shape) — for traceability. */
export interface FieldProvenance {
  /** The entity's target class — provenance is keyed per ENTITY, not globally. */
  targetClass: string;
  fieldName: string;
  configGuards: string[];
}

export interface CompileResult {
  manifest: ModelManifest;
  provenance: FieldProvenance[];
}

export function isHttpPattern(pattern: string | undefined): boolean {
  return iriSchemeForPattern(pattern) !== undefined;
}

/**
 * Closed LITERAL string patterns with a reviewed runtime projection, matched by exact
 * pattern TEXT (no regex is ever compiled from shape input). `^[A-Z]{3}$` (the
 * ISO 4217 alphabetic currency-code shape) maps to `upper-alpha-3`, and a 24-hour `HH:MM`
 * to `time-of-day`: as a person writes it, and as Concord does, which groups the pattern of
 * a datatype before anchoring it. Every other pattern, including equivalent spellings,
 * stays unsupported.
 */
const STRING_PATTERN_TEXTS = new Map<string, StringPattern>([
  ["^[A-Z]{3}$", "upper-alpha-3"],
  ["^([01][0-9]|2[0-3]):[0-5][0-9]$", "time-of-day"],
  ["^(([01][0-9]|2[0-3]):[0-5][0-9])$", "time-of-day"],
]);
export function stringPatternFor(pattern: string | undefined): StringPattern | undefined {
  return pattern === undefined ? undefined : STRING_PATTERN_TEXTS.get(pattern);
}

/**
 * The closed string-pattern guard a constraint projects to: a reviewed pattern on a
 * literal whose datatype is exactly `xsd:string`, else `undefined`.
 */
export function stringPatternGuard(constraint: {
  kind: ShapeKind;
  datatype?: string;
  pattern?: string;
}): StringPattern | undefined {
  if (constraint.kind !== "literal" || constraint.datatype === undefined) return undefined;
  if (expandDatatype(constraint.datatype) !== `${XSD}string`) return undefined;
  return stringPatternFor(constraint.pattern);
}

/** Class compatibility uses ONLY explicit rdfs:subClassOf edges from the input ontology. */
export function classConforms(shapes: NormalizedShapes, actual: string, required: string): boolean {
  const stack = [actual];
  const seen = new Set<string>();
  while (stack.length) {
    const current = stack.pop() as string;
    if (current === required) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(shapes.superClasses?.[current] ?? []));
  }
  return false;
}

/** Structural target compatibility; actual class membership is checked in the data graph. */
export function linkTargetConforms(
  shapes: NormalizedShapes,
  c: ShapeConstraint,
  targetClass: string,
): boolean {
  // A bare IRI constraint never requests any child shape's property constraints.
  if (c.node === undefined && c.hasClass === undefined) return false;
  if (c.hasClass !== undefined) {
    // Without sh:node, only this exact class selects the projected shape.
    if (c.node === undefined && targetClass !== c.hasClass) return false;
    // The canonical projection must be compatible with the ontology. This is
    // only a build-time mapping check, never proof that a linked subject (whose
    // type may be an alias) satisfies sh:class. Retain that constraint below.
    if (!classConforms(shapes, targetClass, c.hasClass)) return false;
  }
  if (c.node !== undefined) {
    const target = shapes.nodeShapes.find((shape) =>
      (shape.shapeIris ?? [shape.iri]).includes(c.node as string),
    );
    if (target === undefined || target.targetClass !== targetClass) return false;
  }
  return true;
}

function collectionOf(constraint: ShapeConstraint): "set" | undefined {
  return constraint.maxCount === 1 ? undefined : "set";
}

/**
 * True when a field's runtime value is a JS string — the ONLY surface the runtime's
 * lexical guards (`minLength` / `nonBlank`) act on (`applyScalarGuards` gates them on
 * `typeof value === "string"`). An IRI value is a string; a literal is a string only
 * for string-valued datatypes — a numeric / boolean / date datatype surfaces as a
 * `number` / `boolean` / `Date`, where the runtime SKIPS these guards, so emitting one
 * there is a silent no-op the fidelity assertion would miscount as real coverage. The
 * datatype → JS-type decision is single-sourced from the audited runtime's
 * `literalMapper`, never re-encoded here.
 */
function hasStringRuntimeValue(constraint: ShapeConstraint): boolean {
  if (constraint.kind === "iri") return true;
  if (constraint.datatype === undefined) return true;
  return literalMapper(constraint.datatype).jsType === "string";
}

function compileField(
  constraint: ShapeConstraint,
  fieldConfig: FieldConfig | undefined,
  provenance: FieldProvenance,
  resolvedName?: string,
  shapes?: NormalizedShapes,
): ManifestField {
  if (constraint.ordered) {
    if (!shapes) throw new TypeError("ordered field requires its item shape");
    const { value, descriptor } = resolveOrdered(shapes, constraint);
    for (const key of [
      "default",
      "defaultNow",
      "materializeDefault",
      "trim",
      "dropBlank",
      "sortOnRead",
      "emptyStringDrop",
    ] as const)
      if (fieldConfig?.[key] !== undefined)
        throw new TypeError(`ordered field ${constraint.name} cannot configure ${key}`);
    const field = compileField(
      orderedScalar({ ...constraint, ordered: undefined }, value),
      fieldConfig,
      provenance,
      resolvedName,
    );
    field.collection = "ordered";
    field.ordered = descriptor;
    return field;
  }
  const name = resolvedName ?? constraint.name ?? localName(constraint.pathIri);
  const field: ManifestField = {
    name,
    predicate: constraint.pathIri,
    ...(constraint.aliasPredicates ? { aliasPredicates: [...constraint.aliasPredicates] } : {}),
    kind: constraint.kind,
  };
  const collection = collectionOf(constraint);
  if (collection) field.collection = collection;
  if (constraint.kind === "literal" && constraint.datatype) field.datatype = constraint.datatype;
  if (fieldConfig?.decimal !== undefined) {
    // Opt-in exact mapping (config-declared, traced by fidelity). Restricted to a literal
    // typed exactly xsd:decimal or plain xsd:integer: the bounded and signed integer
    // subtypes carry sign/range value spaces with no reviewed exact-string projection.
    // Shape constraints that only have a numeric projection fail closed instead of being
    // silently dropped.
    if (fieldConfig.decimal !== "exact") {
      throw new Error(`field ${name} config decimal must be "exact"`);
    }
    const exactDatatype =
      constraint.kind === "literal" && constraint.datatype !== undefined
        ? expandDatatype(constraint.datatype)
        : undefined;
    if (exactDatatype !== `${XSD}decimal` && exactDatatype !== `${XSD}integer`) {
      throw new Error(
        `field ${name} config decimal "exact" requires an xsd:decimal or xsd:integer literal`,
      );
    }
    if (constraint.in !== undefined) {
      throw new Error(`field ${name} config decimal "exact" cannot project a sh:in enumeration`);
    }
    // A bound is compared against the exact lexical by value. Only a safe-integer bound
    // has an exact spelling the runtime projects; any other bound fails closed.
    for (const bound of [constraint.minInclusive, constraint.maxInclusive]) {
      if (bound !== undefined && !Number.isSafeInteger(bound)) {
        throw new Error(
          `field ${name} config decimal "exact" can only project safe-integer numeric bounds`,
        );
      }
    }
    field.decimal = "exact";
    provenance.configGuards.push("decimal");
  }
  if (constraint.minCount !== undefined) field.minCount = constraint.minCount;
  if (constraint.maxCount !== undefined) field.maxCount = constraint.maxCount;
  // G2 — a closed `sh:in` value set compiles to the manifest's enum list. An empty
  // array is present-but-malformed (admission blocks it) — never emit an empty enum.
  const values = enumValues(constraint);
  if (values !== undefined) field.in = values;

  const guards: ManifestFieldGuards = {};
  if (constraint.conceptIris !== undefined) guards.iriEnum = true;

  // Shape-derived: http(s) scheme guard from an ^https?:// pattern on an IRI field.
  if (constraint.kind === "iri" && isHttpPattern(constraint.pattern)) {
    guards.iriScheme = iriSchemeForPattern(constraint.pattern);
    guards.iriPattern = iriSchemeForPattern(constraint.pattern);
  }
  // A link-or-text field: each kind of value brings the guards of its own alternative.
  if (constraint.either) {
    const { linkPattern, textPattern, textMinLength } = constraint.either;
    if (linkPattern !== undefined) {
      guards.iriScheme = iriSchemeForPattern(linkPattern);
      guards.iriPattern = iriSchemeForPattern(linkPattern);
    }
    if (textPattern !== undefined) guards.nonBlank = true;
    if (textMinLength !== undefined) guards.minLength = textMinLength;
    for (const key of Object.keys(fieldConfig ?? {}))
      if (!["rename", "sanitizeText", "requiredFailClosed"].includes(key))
        throw new TypeError(`link-or-text field ${name} cannot configure ${key}`);
  }
  // G1 — SEVERITY-AWARE requiredness: fail-closed on absence only when the required
  // constraint is Violation-graded (or severity absent, SHACL's default). A
  // Warning/Info minCount ≥ 1 is advisory and compiles to NO runtime guard.
  if (requiresPresence(constraint)) {
    guards.requiredFailClosed = true;
  }
  // G3 — closed, named numeric-range / string-length guards (pure DATA numbers).
  if (constraint.minInclusive !== undefined) guards.minInclusive = constraint.minInclusive;
  if (constraint.maxInclusive !== undefined) guards.maxInclusive = constraint.maxInclusive;
  // minLength is a LEXICAL guard — emit it only where the runtime value is a string
  // (an IRI or a string-valued literal). On a numeric / boolean / date literal the
  // runtime never applies it, so emitting it would be a no-op that fidelity would
  // wrongly count as coverage.
  if (constraint.minLength !== undefined && hasStringRuntimeValue(constraint)) {
    guards.minLength = constraint.minLength;
  }
  if (constraint.maxLength !== undefined) guards.maxLength = constraint.maxLength;
  if (constraint.pattern === "\\S" && hasStringRuntimeValue(constraint)) guards.nonBlank = true;
  // Shape-derived closed string pattern (such as `^[A-Z]{3}$`, on an xsd:string literal).
  const stringPattern = stringPatternGuard(constraint);
  if (stringPattern !== undefined) guards.stringPattern = stringPattern;

  // Config-supplied guards (recorded as provenance so fidelity can trace them).
  if (fieldConfig) {
    const record = (key: string) => provenance.configGuards.push(key);
    if (fieldConfig.iriScheme !== undefined) {
      const requiredScheme = iriSchemeForPattern(constraint.pattern);
      if (requiredScheme === "https" && fieldConfig.iriScheme !== "https") {
        throw new Error(`field ${name} config widens the https-only pattern scheme`);
      }
      guards.iriScheme = fieldConfig.iriScheme;
      record("iriScheme");
    }
    if (fieldConfig.requiredFailClosed !== undefined) {
      if (guards.requiredFailClosed === true && fieldConfig.requiredFailClosed !== true) {
        throw new Error(`field ${name} config cannot disable requiredFailClosed on a MUST`);
      }
      guards.requiredFailClosed = fieldConfig.requiredFailClosed;
      record("requiredFailClosed");
    }
    if (fieldConfig.emptyStringDrop !== undefined) {
      guards.emptyStringDrop = fieldConfig.emptyStringDrop;
      record("emptyStringDrop");
    }
    if (fieldConfig.nonBlank !== undefined) {
      if (guards.nonBlank && !fieldConfig.nonBlank)
        throw new Error(`field ${name} config cannot disable the nonblank pattern`);
      guards.nonBlank = fieldConfig.nonBlank;
      record("nonBlank");
    }
    if (fieldConfig.sanitizeText !== undefined) {
      guards.sanitizeText = fieldConfig.sanitizeText;
      record("sanitizeText");
    }
    if (fieldConfig.trim !== undefined) {
      guards.trim = fieldConfig.trim;
      record("trim");
    }
    if (fieldConfig.dropBlank !== undefined) {
      guards.dropBlank = fieldConfig.dropBlank;
      record("dropBlank");
    }
    if (fieldConfig.sortOnRead !== undefined) {
      guards.sortOnRead = fieldConfig.sortOnRead;
      record("sortOnRead");
    }
    if (fieldConfig.default !== undefined) {
      if (requiresPresence(constraint)) {
        throw new Error(`field ${name} config default cannot satisfy a Violation MUST`);
      }
      field.default = fieldConfig.default;
      record("default");
    }
    if (fieldConfig.defaultNow !== undefined) {
      field.defaultNow = fieldConfig.defaultNow;
      record("defaultNow");
    }
    if (fieldConfig.materializeDefault !== undefined) {
      field.materializeDefault = fieldConfig.materializeDefault;
      record("materializeDefault");
    }
  }

  if (Object.keys(guards).length > 0) field.guards = guards;
  const hasValue = propertyHasValue(constraint);
  if (hasValue) field.hasValue = hasValue;
  return field;
}

// The entity / composite name is emitted into model.d.ts in identifier + string-literal
// positions; require a plain identifier so it can never break the generated types
// (defence in depth — the config is trusted, but a typo must fail loudly).
function assertIdentifier(name: string, what: string): void {
  if (!IDENTIFIER_RE.test(name)) throw new Error(`${what} "${name}" is not a valid identifier`);
}

function compileEntity(
  shape: NodeShapeModel,
  config: CodegenConfig,
  provenance: FieldProvenance[],
  shapes: NormalizedShapes,
): ManifestEntity {
  const entityConfig = entityConfigFor(config, shape.targetClass);
  if (!entityConfig) {
    throw new Error(`no codegen config entity for target class ${shape.targetClass}`);
  }
  assertIdentifier(entityConfig.name, "codegen config entity name");
  const fields: ManifestField[] = shape.properties.map((constraint) => {
    const name = constraint.name ?? localName(constraint.pathIri);
    const prov: FieldProvenance = {
      targetClass: shape.targetClass,
      fieldName: name,
      configGuards: [],
    };
    const fieldConfig = entityConfig.fields?.[name];
    const field = compileField(constraint, fieldConfig, prov, undefined, shapes);
    provenance.push(prov);
    return field;
  });

  // Reject a config that references a field the shape does not declare (a silent
  // guard on a non-existent field would never be traceable).
  const shapeFieldNames = new Set(fields.map((f) => f.name));
  for (const configuredName of Object.keys(entityConfig.fields ?? {})) {
    if (!shapeFieldNames.has(configuredName)) {
      throw new Error(
        `codegen config for ${shape.targetClass} configures unknown field "${configuredName}"`,
      );
    }
  }

  return {
    name: entityConfig.name,
    typeIris: [shape.targetClass],
    ...(shape.aliasTypeIris ? { aliasTypeIris: [...shape.aliasTypeIris] } : {}),
    subject: entityConfig.subject,
    fields,
  };
}

/**
 * Compile a COMPOSITE entity config over the shapes it CLAIMS (one NodeShape per node,
 * by target class). Each node's shape properties are partitioned by the node config:
 * `fields` → flat fields (via {@link compileField}, with the composite rename), `links`
 * → nested link fields (an IRI-link property → a sub-node; the requiredFailClosed
 * cross-node MUST derives from the shape's Violation-graded minCount, G1). A property in
 * neither is omitted only at the root. Children must project every constraint;
 * root omissions still undergo MUST/alias coverage checks in fidelity.
 */
function compileCompositeEntity(
  compConfig: CompositeEntityConfig,
  shapeByTarget: Map<string, NodeShapeModel>,
  shapes: NormalizedShapes,
  typeAliases: ReadonlySet<string>,
  provenance: FieldProvenance[],
): CompositeManifestEntity {
  assertIdentifier(compConfig.name, "codegen composite entity name");
  const nodeNames = Object.keys(compConfig.nodes);
  if (!nodeNames.includes(compConfig.root)) {
    throw new Error(
      `composite ${compConfig.name} root "${compConfig.root}" is not a declared node`,
    );
  }
  // Fidelity + provenance key composite fields by node target class, so the nodes must
  // have distinct target classes (a config-level restriction, documented).
  const seenTargets = new Set<string>();
  for (const nodeName of nodeNames) {
    const tc = compConfig.nodes[nodeName]?.targetClass as string;
    if (seenTargets.has(tc)) {
      throw new Error(`composite ${compConfig.name} reuses target class ${tc} across nodes`);
    }
    seenTargets.add(tc);
  }

  // The composite projects ONE flat object, so EVERY emitted field name (a flat field's
  // resolved/renamed name AND a nested link's name) must be globally unique across the
  // nodes — a collision would produce an ambiguous *Data / duplicate TS property. Tracked
  // here, keyed name → the node that first claimed it, so a clash names both nodes.
  const claimedNames = new Map<string, string>();
  const claimName = (name: string, nodeName: string): void => {
    const prior = claimedNames.get(name);
    if (prior !== undefined) {
      throw new Error(
        `composite ${compConfig.name} emits duplicate field name "${name}" (nodes "${prior}" and "${nodeName}"); the flat projection needs globally-unique names — use a distinct rename`,
      );
    }
    claimedNames.set(name, nodeName);
  };

  const nodes: ManifestNode[] = nodeNames.map((nodeName) => {
    const nodeConfig = compConfig.nodes[nodeName];
    if (!nodeConfig) throw new Error(`composite ${compConfig.name} node "${nodeName}" missing`);
    const shape = shapeByTarget.get(nodeConfig.targetClass);
    if (!shape) {
      throw new Error(
        `composite ${compConfig.name} node "${nodeName}" references target class ${nodeConfig.targetClass} with no NodeShape`,
      );
    }
    const flatCfg = nodeConfig.fields ?? {};
    const links = nodeConfig.links ?? {};
    const shapeFieldNames = new Set(shape.properties.map((c) => c.name ?? localName(c.pathIri)));
    // A shape field may not be both a flat field and a link.
    for (const fieldName of Object.keys(flatCfg)) {
      if (fieldName in links) {
        throw new Error(
          `composite ${compConfig.name} node "${nodeName}" projects "${fieldName}" as both a field and a link`,
        );
      }
      if (!shapeFieldNames.has(fieldName)) {
        throw new Error(
          `composite ${compConfig.name} node "${nodeName}" configures unknown field "${fieldName}"`,
        );
      }
    }
    for (const [fieldName, targetNode] of Object.entries(links)) {
      if (!shapeFieldNames.has(fieldName)) {
        throw new Error(
          `composite ${compConfig.name} node "${nodeName}" links unknown field "${fieldName}"`,
        );
      }
      if (!nodeNames.includes(targetNode)) {
        throw new Error(
          `composite ${compConfig.name} link "${fieldName}" targets unknown node "${targetNode}"`,
        );
      }
    }

    const fields: ManifestField[] = [];
    for (const constraint of shape.properties) {
      const shapeFieldName = constraint.name ?? localName(constraint.pathIri);
      const targetNode = links[shapeFieldName];
      if (targetNode !== undefined) {
        if (constraint.aliasPredicates !== undefined) {
          throw new Error("read aliases are not supported on nested links");
        }
        // A NESTED link — the shape property MUST be an IRI-valued link.
        if (constraint.kind !== "iri") {
          throw new Error(
            `composite ${compConfig.name} node "${nodeName}" links non-IRI property "${shapeFieldName}"`,
          );
        }
        // A nested link is a SINGLE-VALUED tree edge (the runtime models it as maxCount 1):
        // a multi-valued (or unbounded) link property would silently drop its set semantics
        // if compiled as one edge, so reject it fail-closed. Set-valued nested links are a
        // documented future feature.
        if (constraint.maxCount !== 1) {
          throw new Error(
            `composite ${compConfig.name} node "${nodeName}" links the multi-valued property "${shapeFieldName}" (maxCount ${constraint.maxCount ?? "unbounded"}); a nested link must be single-valued (sh:maxCount 1) — set-valued nested links are a documented future feature`,
          );
        }
        const targetClass = compConfig.nodes[targetNode]?.targetClass;
        if (constraint.hasClass !== undefined && typeAliases.has(constraint.hasClass)) {
          throw new Error(
            `composite ${compConfig.name} link ${shapeFieldName} sh:class ${constraint.hasClass} is a target type alias removed by migration`,
          );
        }
        if (!targetClass || !linkTargetConforms(shapes, constraint, targetClass)) {
          throw new Error(
            `composite ${compConfig.name} link ${shapeFieldName} target class does not conform to sh:class / sh:node`,
          );
        }
        claimName(shapeFieldName, nodeName);
        const nested: ManifestField = {
          name: shapeFieldName,
          predicate: constraint.pathIri,
          kind: "nested",
          node: targetNode,
          ...(constraint.minCount !== undefined ? { minCount: constraint.minCount } : {}),
          ...(constraint.node === undefined && constraint.hasClass !== undefined
            ? { classOnly: true }
            : {}),
          ...(constraint.hasClass !== undefined ? { hasClass: constraint.hasClass } : {}),
        };
        // G1 — the cross-node MUST: fail-closed only when Violation-graded (or severity
        // absent, SHACL's default). A Warning/Info link is advisory (no runtime guard).
        if (requiresPresence(constraint)) {
          nested.guards = { requiredFailClosed: true };
        }
        // The nested requiredFailClosed is shape-derived (no config guards).
        provenance.push({
          targetClass: nodeConfig.targetClass,
          fieldName: shapeFieldName,
          configGuards: [],
        });
        fields.push(nested);
        continue;
      }
      const fieldConfig = flatCfg[shapeFieldName];
      if (fieldConfig === undefined) {
        if (nodeName !== compConfig.root)
          throw new Error(
            `composite ${compConfig.name} omits child shape constraint ${constraint.pathIri}`,
          );
        continue; // Root omissions still undergo MUST/alias fidelity checks.
      }
      if (
        nodeName !== compConfig.root &&
        constraint.hasClass !== undefined &&
        !constraint.ordered &&
        constraint.conceptIris === undefined
      )
        throw new Error(
          `child shape sh:class constraint ${constraint.pathIri} requires a projected composite link`,
        );
      const resolvedName = fieldConfig.rename ?? constraint.name ?? localName(constraint.pathIri);
      assertIdentifier(resolvedName, "composite field name");
      claimName(resolvedName, nodeName);
      const prov: FieldProvenance = {
        targetClass: nodeConfig.targetClass,
        fieldName: resolvedName,
        configGuards: [],
      };
      const field = compileField(constraint, fieldConfig, prov, resolvedName, shapes);
      provenance.push(prov);
      fields.push(field);
    }

    return {
      name: nodeName,
      typeIris: [nodeConfig.targetClass],
      ...(shape.aliasTypeIris ? { aliasTypeIris: [...shape.aliasTypeIris] } : {}),
      fragment: nodeConfig.fragment,
      fields,
    };
  });

  for (const node of nodes) {
    for (const field of nodes.flatMap((owner) => owner.fields)) {
      const prefix = `${field.name}-`;
      if (
        field.collection === "ordered" &&
        node.fragment.startsWith(prefix) &&
        /^[1-9][0-9]*$/.test(node.fragment.slice(prefix.length))
      )
        throw new Error(
          `composite ${compConfig.name} node "${node.name}" fragment "${node.fragment}" collides with ordered field "${field.name}" item fragments`,
        );
    }
  }

  return { name: compConfig.name, kind: "composite", root: compConfig.root, nodes };
}

/** Compile the normalized shapes + config into a validated manifest + provenance. */
export function compileManifest(shapes: NormalizedShapes, config: CodegenConfig): CompileResult {
  assertClassOwnership(config);
  const invariants = shapeInvariants(shapes);
  const orderedTargets = orderedItemTargets(shapes, config);
  if (implicitClassTargets(shapes.quads).length)
    throw new TypeError("implicit class targets are not modeled by the runtime");
  if (sharedAliasPredicates(shapes).length)
    throw new TypeError(
      "shared canonical predicate with aliases has potentially overlapping owners",
    );
  // Check every property BEFORE any projection can discard datatype/cardinality,
  // including nested links and optional properties omitted by a composite.
  for (const shape of shapes.nodeShapes) {
    for (const c of shape.properties) {
      if (c.conceptIris !== undefined && (c.kind !== "iri" || enumValues(c)?.length === 0))
        throw new TypeError(`property ${c.shapeIri} has an invalid concept IRI enumeration`);
      if (c.kind === "iri" && c.datatype !== undefined) {
        throw new TypeError(
          `property ${c.shapeIri} has an incompatible datatype and IRI node kind`,
        );
      }
      if (c.minCount !== undefined && c.maxCount !== undefined && c.minCount > c.maxCount) {
        throw new TypeError(
          `property ${c.shapeIri} has impossible cardinality: minCount > maxCount`,
        );
      }
    }
  }
  const provenance: FieldProvenance[] = [];
  const shapeByTarget = new Map(shapes.nodeShapes.map((s) => [s.targetClass, s]));
  const typeAliases = new Set(shapes.nodeShapes.flatMap((shape) => shape.aliasTypeIris ?? []));

  // Every target class a composite claims as a node — such a shape is NOT also compiled
  // to a flat entity (the composite owns it). A double-claim across composites is an error.
  const claimedByComposite = new Map<string, string>(); // target class → composite name
  for (const entityConfig of config.entities) {
    if (!isCompositeConfig(entityConfig)) {
      if (!shapeByTarget.has(entityConfig.targetClass)) {
        throw new Error(
          `entity ${entityConfig.name} has no NodeShape for target class ${entityConfig.targetClass}`,
        );
      }
      continue;
    }
    for (const nodeName of Object.keys(entityConfig.nodes)) {
      const tc = entityConfig.nodes[nodeName]?.targetClass as string;
      const prior = claimedByComposite.get(tc);
      if (prior !== undefined) {
        throw new Error(
          prior === entityConfig.name
            ? `composite ${entityConfig.name} reuses target class ${tc} across its nodes`
            : `target class ${tc} is claimed by both composites ${prior} and ${entityConfig.name}`,
        );
      }
      claimedByComposite.set(tc, entityConfig.name);
    }
  }

  // Flat entities in shape order (skipping composite-claimed shapes); then composites in
  // config order — a deterministic ordering.
  const flatEntities: AnyManifestEntity[] = shapes.nodeShapes
    .filter(
      (shape) =>
        !claimedByComposite.has(shape.targetClass) && !orderedTargets.has(shape.targetClass),
    )
    .map((shape) => compileEntity(shape, config, provenance, shapes));
  const compositeEntities: AnyManifestEntity[] = config.entities
    .filter(isCompositeConfig)
    .map((c) => compileCompositeEntity(c, shapeByTarget, shapes, typeAliases, provenance));

  for (const entity of [...flatEntities, ...compositeEntities]) {
    const owners = "nodes" in entity ? entity.nodes : [entity];
    for (const owner of owners) {
      const constraints = invariants.byClass.get(owner.typeIris[0] as string);
      if (constraints) owner.invariants = structuredClone(constraints);
    }
  }

  const manifest: ModelManifest = validateManifest({
    manifestVersion: 1,
    runtime: { name: "@jeswr/model-runtime", major: RUNTIME_MAJOR },
    prefixes: config.prefixes,
    entities: [...flatEntities, ...compositeEntities],
  });

  return { manifest, provenance };
}
