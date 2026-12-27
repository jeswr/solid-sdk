// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/**
 * L1 (tier-a) — the STRUCTURAL admission validator (design §4). Pure JS,
 * FAIL-CLOSED, run on every generation: it refuses to generate from an ontology /
 * profile that would produce a silently-incomplete model. The reasoner (tier-b) is
 * a publish-time concern and NOT part of this module.
 *
 * Checks (scoped to the sector namespace — reused external terms are not gated):
 *   1. Every class + property carries a label AND a definition.
 *   2. Every property carries rdfs:domain + rdfs:range OR a machine-readable
 *      waiver (`fedgen:deliberatelyUnconstrained`).
 *   3. Every instance-data class has a NodeShape, every literal property in it
 *      states an explicit sh:datatype, and every property states a cardinality.
 *   4. Every closed `sh:in` enumeration is a well-formed, NON-EMPTY RDF list — an
 *      empty/malformed `sh:in` fails closed (design §4 item 4 / G2). The shape model
 *      surfaces a present-but-malformed list as an empty value set.
 */

import { literalMapper, VALIDATED_DATATYPES } from "@jeswr/model-runtime";
import type { NormalizedOntology } from "./adapter.js";
import { isFailClosedSeverity, isHttpPattern, stringPatternGuard } from "./compile.js";
import { type CodegenConfig, isCompositeConfig } from "./config.js";
import { alternatives } from "./either.js";
import { readsXone, shapeInvariants } from "./invariants.js";
import { orderedItemTargets } from "./ordered.js";
import { Graph, RDF, SH, XSD } from "./rdf.js";
import {
  implicitClassTargets,
  localName,
  type NormalizedShapes,
  propertySources,
  sharedAliasPredicates,
} from "./shapes.js";

export type AdmissionSeverity = "error" | "warning";

export interface AdmissionViolation {
  code: string;
  severity: AdmissionSeverity;
  subject: string;
  message: string;
}

export interface AdmissionReport {
  /** True when there are no ERROR-severity violations (warnings do not block). */
  ok: boolean;
  namespace: string;
  violations: AdmissionViolation[];
}

/** Thrown by {@link assertAdmitted} when the ontology / profile is not admissible. */
export class AdmissionError extends Error {
  override readonly name = "AdmissionError";
  readonly violations: AdmissionViolation[];
  constructor(violations: AdmissionViolation[]) {
    const errors = violations.filter((v) => v.severity === "error");
    super(
      `ontology admission failed (${errors.length} error(s)):\n` +
        errors.map((v) => `  [${v.code}] ${v.subject}: ${v.message}`).join("\n"),
    );
    this.violations = violations;
  }
}

function inNamespace(iri: string, namespace: string): boolean {
  return iri.startsWith(namespace);
}

/**
 * Run the tier-a structural checks. `namespace` scopes which terms are gated
 * (typically the ontology's `vann:preferredNamespaceUri`).
 */
export function admit(
  ontology: NormalizedOntology,
  shapes: NormalizedShapes,
  namespace: string,
  config?: CodegenConfig,
): AdmissionReport {
  const violations: AdmissionViolation[] = [];
  let invariants: ReturnType<typeof shapeInvariants>;
  const add = (code: string, severity: AdmissionSeverity, subject: string, message: string) =>
    violations.push({ code, severity, subject, message });
  try {
    orderedItemTargets(shapes, config);
  } catch (error) {
    if (!(error instanceof AdmissionError)) throw error;
    violations.push(...error.violations);
    // The ordinary scalar admission pass assumes a validated item projection.
    // Return its closed diagnostic rather than mapping a rejected datatype.
    return { ok: false, namespace, violations };
  }
  try {
    // A property-level sh:hasValue rejection is collected, not thrown, so it cannot hide
    // the rest of the scan (sst-mrmf). A structural rejection of the logical graph still
    // ends admission: its consumed-node set would be incomplete.
    invariants = shapeInvariants(shapes, violations);
  } catch (error) {
    if (!(error instanceof AdmissionError)) throw error;
    violations.push(...error.violations);
    return { ok: false, namespace, violations };
  }

  // Inspect the ORIGINAL constraint graph, not just the lossy normalized projection.
  // Metadata never constrains accepted instance data. Every other sh:* predicate
  // must have an effective runtime projection; unknown components fail even at
  // advisory severity. This also covers external / orphan / nested shape subjects.
  for (const subject of implicitClassTargets(shapes.quads)) {
    add(
      "implicit-class-target",
      "error",
      subject,
      "implicit class targets are not modeled by the runtime",
    );
  }
  for (const predicate of sharedAliasPredicates(shapes)) {
    add(
      "shared-canonical-alias",
      "error",
      predicate,
      "shared canonical predicate with aliases has potentially overlapping owners",
    );
  }
  const childTargets = new Set(
    (config?.entities ?? []).flatMap((entity) =>
      isCompositeConfig(entity)
        ? Object.entries(entity.nodes)
            .filter(([name]) => name !== entity.root)
            .map(([, node]) => node.targetClass)
        : [],
    ),
  );
  const childProperties = new Set(
    shapes.nodeShapes
      .filter((shape) => childTargets.has(shape.targetClass))
      .flatMap((shape) => shape.properties.flatMap(propertySources).map((c) => c.shapeIri)),
  );
  const graph = new Graph(shapes.quads);
  const shapeByIri = new Map(
    shapes.nodeShapes.flatMap((shape) =>
      (shape.shapeIris ?? [shape.iri]).map((iri) => [iri, shape] as const),
    ),
  );
  const constraintByIri = new Map(
    shapes.nodeShapes.flatMap((shape) =>
      shape.properties.flatMap((c) =>
        propertySources(c).map(
          (source) =>
            [
              source.shapeIri,
              {
                ...source,
                // Validate source guards against the conjoined value kind. A lexical
                // guard cannot disappear behind another shape's numeric/date datatype.
                kind: c.kind,
                datatype: c.datatype,
                conceptIris: c.conceptIris,
              },
            ] as const,
        ),
      ),
    ),
  );
  const nestedShapeIris = new Set<string>();
  // Check each conjoined field. Another shape can supply its datatype or cardinality.
  for (const shape of shapes.nodeShapes) {
    for (const c of shape.properties) {
      if (c.maxLength === undefined) continue;
      if (
        c.kind !== "literal" ||
        c.datatype !== `${XSD}string` ||
        c.maxCount !== 1 ||
        (c.minCount ?? 0) > 0 ||
        c.hasValue !== undefined
      )
        add(
          "unsupported-constraint",
          "error",
          c.shapeIri,
          "maxLength requires an optional xsd:string singleton",
        );
      if ((c.minLength ?? 0) > c.maxLength)
        add("unsupported-constraint", "error", c.shapeIri, "minLength exceeds maxLength");
    }
  }
  // The sh:node / sh:class exemption below is decided per property-shape subject,
  // but a named property shape can be referenced by several NodeShapes. Exempt it
  // only when EVERY referencing constraint is ordered with the same descriptor;
  // a shape shared with a plain owner would otherwise compile that owner's field
  // without its sh:node / sh:class constraint.
  const orderedUses = new Map<string, Set<string>>();
  for (const s of shapes.nodeShapes)
    for (const c of s.properties)
      for (const source of propertySources(c)) {
        const uses = orderedUses.get(source.shapeIri) ?? new Set<string>();
        uses.add(c.ordered ? JSON.stringify([c.ordered.position, c.ordered.value]) : "");
        orderedUses.set(source.shapeIri, uses);
      }
  const orderedShapeIris = new Set<string>();
  for (const [shapeIri, uses] of orderedUses) {
    if (![...uses].some((use) => use !== "")) continue;
    if (uses.size === 1) orderedShapeIris.add(shapeIri);
    else
      add(
        "invalid-ordered",
        "error",
        shapeIri,
        "ordered property shape is shared with a non-ordered or differently ordered owner",
      );
  }
  for (const entity of config?.entities ?? []) {
    if (!isCompositeConfig(entity)) continue;
    for (const node of Object.values(entity.nodes)) {
      const shape = shapes.nodeShapes.find((s) => s.targetClass === node.targetClass);
      for (const c of shape?.properties ?? []) {
        if (node.links?.[c.name ?? localName(c.pathIri)] !== undefined)
          for (const source of propertySources(c)) nestedShapeIris.add(source.shapeIri);
      }
    }
  }
  const structuralPredicates = new Set(
    [...constraintByIri.values()]
      .filter((c) => nestedShapeIris.has(c.shapeIri))
      .map((c) => c.pathIri),
  );
  structuralPredicates.add(`${RDF}type`);
  for (const c of constraintByIri.values()) {
    if (
      (!nestedShapeIris.has(c.shapeIri) && structuralPredicates.has(c.pathIri)) ||
      (c.aliasPredicates ?? []).some((alias) => structuralPredicates.has(alias))
    ) {
      add("reserved-predicate", "error", c.shapeIri, "field claims a runtime structural predicate");
    }
  }
  // Only complex paths already checked by parseShapes have a runtime projection.
  // Orphan paths and unsupported sh:* components still fail the closed allowlist.
  const aliasPathRoots = new Set(
    shapes.quads
      .filter(
        (q) =>
          q.predicate.value === `${SH}path` &&
          q.object.termType === "BlankNode" &&
          (constraintByIri.get(q.subject.value)?.aliasPredicates?.length ?? 0) > 0,
      )
      .map((q) => q.object.value),
  );
  const metadata = new Set(["name", "description", "message", "order", "group", "severity"]);
  const propertyComponents = new Set([
    "path",
    "datatype",
    "nodeKind",
    "minCount",
    "maxCount",
    "in",
    "minInclusive",
    "maxInclusive",
    "minLength",
    "maxLength",
    "pattern",
    "class",
    "node",
    "hasValue",
  ]);
  const nodeComponents = new Set(["targetClass", "property", "not", "and", "or", "xone"]);
  // The two alternatives of a link-or-text property were read whole by parseShapes.
  const eitherAlternatives = new Set(
    [...constraintByIri.values()]
      .filter((c) => c.either)
      .flatMap((c) => (alternatives(graph, c.shapeIri) ?? []).map((t) => t.value)),
  );
  const aliasPathComponents = new Set(["alternativePath"]);
  const subjects = new Map(
    shapes.quads
      .filter(
        (q) =>
          q.predicate.value.startsWith(SH) ||
          (q.predicate.value === `${RDF}type` &&
            [`${SH}NodeShape`, `${SH}PropertyShape`].includes(q.object.value)),
      )
      .map((q) => [q.subject.value, q.subject]),
  );
  for (const subject of subjects.values()) {
    if (invariants.consumed.has(subject.value) || eitherAlternatives.has(subject.value)) continue;
    const isProperty =
      graph.objects(subject, `${SH}path`).length > 0 ||
      graph.has(subject, `${RDF}type`, `${SH}PropertyShape`);
    const c = constraintByIri.get(subject.value);
    const isNested = nestedShapeIris.has(subject.value);
    for (const q of graph.store.getQuads(subject, null, null, null)) {
      if (!q.predicate.value.startsWith(SH)) continue;
      const component = q.predicate.value.slice(SH.length);
      if (metadata.has(component)) continue;
      if (component === "or" && c?.either) {
        if (isNested)
          add("unsupported-constraint", "error", subject.value, "a nested link is never text");
        continue;
      }
      const unsupported = (reason: string, severity: AdmissionSeverity = "error") =>
        add("unsupported-constraint", severity, subject.value, `${q.predicate.value}: ${reason}`);
      const components = aliasPathRoots.has(subject.value)
        ? aliasPathComponents
        : isProperty
          ? propertyComponents
          : nodeComponents;
      if (!components.has(component)) {
        unsupported("no runtime projection");
        continue;
      }
      if (component === "xone" && !(shapeByIri.has(subject.value) && readsXone(graph, subject))) {
        unsupported("no runtime projection");
        continue;
      }
      if (["not", "and", "or"].includes(component) && !shapeByIri.has(subject.value))
        unsupported("logical constraints require a projected NodeShape");
      if ((component === "hasValue" || component === "maxLength") && !c)
        unsupported(`${component} requires a projected property`);
      const isAliasedTarget =
        component === "targetClass" &&
        (shapeByIri.get(subject.value)?.aliasTypeIris?.length ?? 0) > 0;
      if (
        component !== "property" &&
        !isAliasedTarget &&
        graph.objects(subject, q.predicate.value).length !== 1
      ) {
        unsupported("multiple constraint parameters cannot be projected");
      }
      if (
        component === "path" &&
        q.object.termType !== "NamedNode" &&
        !aliasPathRoots.has(q.object.value)
      )
        unsupported("only direct IRI or admitted alternative paths are supported");
      if (component === "nodeKind" && ![`${SH}IRI`, `${SH}Literal`].includes(q.object.value))
        unsupported("only IRI and Literal node kinds are projected");
      if (component === "datatype" && !VALIDATED_DATATYPES.includes(q.object.value)) {
        unsupported("datatype has no validated runtime mapping");
      }
      if (component === "pattern") {
        const isString =
          c?.kind === "iri" ||
          (c?.datatype !== undefined && literalMapper(c.datatype).jsType === "string");
        if (
          !c ||
          (!(c.kind === "iri" && isHttpPattern(c.pattern)) &&
            !(isString && c.pattern === "\\S") &&
            stringPatternGuard(c) === undefined)
        )
          unsupported("unknown pattern; no reviewed closed guard");
      }
      if (
        component === "minLength" &&
        c?.kind !== "iri" &&
        (!c?.datatype || literalMapper(c.datatype).jsType !== "string")
      )
        unsupported("minLength requires a string-valued projection");
      if (
        ["minInclusive", "maxInclusive"].includes(component) &&
        (!c?.datatype || literalMapper(c.datatype).jsType !== "number")
      )
        unsupported("numeric bounds require a numeric projection");
      if (
        isNested &&
        [
          "hasValue",
          "pattern",
          "in",
          "minLength",
          "maxLength",
          "minInclusive",
          "maxInclusive",
        ].includes(component)
      )
        unsupported("nested links cannot carry scalar guards");
      if (component === "node") {
        if (
          q.object.termType !== "NamedNode" ||
          c?.node !== q.object.value ||
          !shapeByIri.has(q.object.value)
        ) {
          unsupported("inline or unprojected sh:node reference");
        }
        if (config !== undefined && !isNested && !orderedShapeIris.has(subject.value))
          unsupported("sh:node requires a projected composite link");
      }
      if (
        component === "class" &&
        !isNested &&
        !orderedShapeIris.has(subject.value) &&
        c?.conceptIris === undefined &&
        config !== undefined
      ) {
        // Root advisory hints retain their documented omission policy. A child
        // reached through sh:node must enforce even present optional constraints.
        const advisory = !childProperties.has(subject.value) && !isFailClosedSeverity(c?.severity);
        unsupported(
          "class conformance requires a composite link; advisory flat hints are omitted",
          advisory ? "warning" : "error",
        );
      }
    }
  }

  // 1. Labels + definitions on every sector class + property.
  for (const c of ontology.classes) {
    if (!inNamespace(c.iri, namespace)) continue;
    if (c.labels.length === 0)
      add("missing-label", "error", c.iri, "class has no rdfs:label / skos:prefLabel");
    if (c.definitions.length === 0)
      add("missing-definition", "error", c.iri, "class has no rdfs:comment / skos:definition");
  }
  const describedByShapes = new Set(
    shapes.nodeShapes.flatMap((s) =>
      s.properties
        .filter((c) => c.either || (c.kind === "iri" && c.in !== undefined))
        .map((c) => c.pathIri),
    ),
  );
  for (const p of ontology.properties) {
    if (!inNamespace(p.iri, namespace)) continue;
    if (p.labels.length === 0)
      add("missing-label", "error", p.iri, "property has no rdfs:label / skos:prefLabel");
    if (p.definitions.length === 0)
      add("missing-definition", "error", p.iri, "property has no rdfs:comment / skos:definition");
    // 2. domain + range, or an explicit waiver. RDFS has no range for "a link or text",
    //    nor for "one of these datatypes", so the shapes that say so stand in for it.
    if (!(p.domain && p.range) && !p.unconstrainedWaiver && !describedByShapes.has(p.iri)) {
      add(
        "missing-domain-range",
        "error",
        p.iri,
        "property lacks rdfs:domain + rdfs:range and has no fedgen:deliberatelyUnconstrained waiver",
      );
    }
  }

  // 3. Every instance-data class (a sector owl:Class) has a NodeShape covering it;
  //    literal properties carry a datatype; every property states a cardinality.
  const shapeByTarget = new Map(shapes.nodeShapes.map((s) => [s.targetClass, s]));
  const conceptClasses = new Set(
    shapes.nodeShapes
      .flatMap((s) => s.properties.flatMap(propertySources))
      .filter((c) => c.conceptIris !== undefined)
      .map((c) => c.hasClass),
  );
  for (const c of ontology.classes) {
    if (!inNamespace(c.iri, namespace)) continue;
    const shape = shapeByTarget.get(c.iri);
    if (!shape) {
      if (conceptClasses.has(c.iri)) continue;
      add(
        "missing-shape",
        "error",
        c.iri,
        "instance-data class has no SHACL NodeShape (sh:targetClass)",
      );
      continue;
    }
    for (const prop of shape.properties) {
      if (prop.kind === "literal" && prop.datatype === undefined) {
        add(
          "missing-datatype",
          "error",
          prop.pathIri,
          `literal property in ${shape.iri} has no explicit sh:datatype`,
        );
      }
      // 4. A declared sh:in must extract to a non-empty, well-formed value set.
      if (prop.in !== undefined && prop.in.length === 0) {
        add(
          "invalid-enum",
          "error",
          prop.pathIri,
          `property in ${shape.iri} declares an empty or malformed sh:in enumeration`,
        );
      }
      // A property SHOULD state a cardinality (warning, not blocking): a legitimately
      // unbounded set (e.g. tags) has neither, which is intentional — the ratchet.
      if (prop.minCount === undefined && prop.maxCount === undefined) {
        add(
          "missing-cardinality",
          "warning",
          prop.pathIri,
          `property in ${shape.iri} states neither sh:minCount nor sh:maxCount (unbounded set — advisory)`,
        );
      }
    }
  }

  const ok = violations.every((v) => v.severity !== "error");
  return { ok, namespace, violations };
}

/** Admit or throw {@link AdmissionError} fail-closed. */
export function assertAdmitted(
  ontology: NormalizedOntology,
  shapes: NormalizedShapes,
  namespace: string,
): AdmissionReport {
  const report = admit(ontology, shapes, namespace);
  if (!report.ok) throw new AdmissionError(report.violations);
  return report;
}
