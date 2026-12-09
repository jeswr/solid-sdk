// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2

import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import {
  type ClassifiedNanopublication,
  classifyNanopublications,
  createNanopubProvenanceReader,
  type FactProvenance,
  type Nanopublication,
  type Nanopublications,
  readNamedGraph,
} from "@jeswr/pkg-memory";
import type { DatasetCore, Term } from "@rdfjs/types";
import { DataFactory as df } from "n3";
import { codePointOrder } from "./assistant-import.js";
import { entities } from "./generated/model.js";
import { assertWithinLimits, MAX_PROJECTED_FACTS } from "./limits.js";
import { health, LABEL, RDF_TYPE, ReadNode, S } from "./read.js";
import { effectiveTime, readPeriod, temporalTime } from "./temporal.js";
import {
  type HealthCode,
  type HealthFact,
  type HealthFactBase,
  type HealthFactKind,
  HealthGraphError,
  type HealthGraphView,
} from "./types.js";

/** Explicit health-related subset of pkg-memory's special-category inventory. */
export const HEALTH_CATEGORIES: readonly string[] = Object.freeze(
  [
    "MedicalHealth",
    "BloodType",
    "Disability",
    "DNACode",
    "DrugTestResult",
    "Health",
    "PhysicalHealth",
    "HealthHistory",
    "FamilyHealthHistory",
    "IndividualHealthHistory",
    "HealthRecord",
    "Prescription",
    "Genetic",
    "MentalHealth",
  ].map((name) => `https://w3id.org/dpv/pd#${name}`),
);
const categories = new Set(HEALTH_CATEGORIES);
const models = {
  condition: entities.Condition,
  allergy: entities.AllergyIntolerance,
  medication: entities.MedicationStatement,
  observation: entities.Observation,
  immunization: entities.Immunization,
  encounter: entities.Encounter,
  note: entities.PropertyValue,
  document: entities.DigitalDocument,
};
export const FACT_KINDS = Object.freeze(Object.keys(models) as HealthFactKind[]);

function codingSystem(iri: string): HealthCode["system"] {
  if (/^https?:\/\/snomed\.info\/id\//.test(iri)) return "snomed";
  if (/^https?:\/\/loinc\.org\//.test(iri)) return "loinc";
  // id.who.int also serves ICD-11 (whose codes resemble ICD-10 chapters): only the
  // ICD-10 release path is ICD-10; other WHO ICD IRIs fall through to "other".
  if (
    /^https?:\/\/(?:id\.who\.int\/icd\/release\/10\/|purl\.bioontology\.org\/ontology\/ICD10)/i.test(
      iri,
    )
  )
    return "icd10";
  if (/^https?:\/\/(?:www\.)?(?:whocc\.no\/atc|purl\.bioontology\.org\/ontology\/ATC)/i.test(iri))
    return "atc";
  if (/^https?:\/\/(?:[^/]+\.)?dmd\.nhs\.uk\//i.test(iri)) return "dmd";
  return "other";
}
function readCode(node: ReadNode): HealthCode | undefined {
  const target = node.link(...health("hasCode"));
  if (!target) return undefined;
  const raw = new ReadNode(target, node.dataset);
  const code =
    target.termType === "NamedNode"
      ? new entities.CodeableConcept.Wrapper(target, node.dataset, df)
      : undefined;
  const concept = target.termType === "NamedNode" ? target.value : undefined;
  const linked = raw.link("http://www.w3.org/2004/02/skos/core#exactMatch");
  const iri = code?.exactMatch ?? linked?.value ?? concept;
  // Only a named match is exposed: a blank node's label means nothing outside this dataset.
  const exactMatch =
    code?.exactMatch ?? (linked?.termType === "NamedNode" ? linked.value : undefined);
  return {
    iri,
    ...(concept === undefined ? {} : { concept }),
    ...(exactMatch === undefined ? {} : { exactMatch }),
    value:
      code?.codeValue ??
      raw.text(
        "https://jeswr.org/ns/core#value",
        "https://w3id.org/jeswr/core#value",
        "http://www.w3.org/2004/02/skos/core#prefLabel",
        LABEL,
      ),
    system: iri ? codingSystem(iri) : "other",
  };
}
/**
 * Provenance from the nanopub's own envelope only, for a fact whose batch source
 * records cannot be read. Batch-graph data (source records, agent label, message
 * times and speakers) is omitted rather than guessed.
 */
function envelopeProvenance(np: Nanopublication): FactProvenance {
  return {
    generatedAt: np.generatedAt,
    agent: { iri: np.agent },
    batch: np.batch,
    attributedTo: [...np.attributedTo],
    sources: [],
    evidence: np.evidence.map(({ source, quote, locator }) => ({ source, quote, locator })),
  };
}
/**
 * A self-report is the owner's own statement. A `SelfReportedExplicit` nanopub
 * attributed to any other agent (an assistant export labelling its own facts) is
 * the other agent's claim, so it never projects above `might` until the owner
 * confirms it (a correction is attributed to the owner).
 */
function beliefOf(
  np: ClassifiedNanopublication,
  owner: string,
): ClassifiedNanopublication["belief"] {
  return np.belief === "definitely" &&
    np.epistemic === "SelfReportedExplicit" &&
    np.attributedTo.some((agent) => agent !== owner)
    ? "might"
    : np.belief;
}
function base(
  { provenance, unavailable }: { provenance: FactProvenance; unavailable: boolean },
  np: ClassifiedNanopublication,
  node: ReadNode,
  owner: string,
): HealthFactBase {
  return {
    ...(unavailable ? { provenanceUnavailable: true as const } : {}),
    id: np.id,
    assertionId: np.assertionId,
    subject: node.value,
    kind: "unrecognised",
    label: node.label ?? "Health fact",
    code: readCode(node),
    period: readPeriod(node),
    belief: beliefOf(np, owner),
    affectedBySkipped: np.affectedBySkipped,
    validity: np.validity,
    epistemic: np.epistemic,
    hedge: np.hedge,
    categories: [...np.categories],
    replacedBy: [...np.replacedBy],
    corroboration: np.corroboration,
    provenance,
  };
}
function project(
  base: HealthFactBase,
  kind: HealthFactKind,
  node: ReadNode,
): HealthFact | undefined {
  const result = { ...base, label: node.label ?? base.code?.value ?? humanise(kind) };
  const time = effectiveTime(node);
  switch (kind) {
    case "note": {
      const property = node.text(`${S}propertyID`);
      const value = node.text(`${S}value`);
      if (property === undefined || value === undefined) return undefined;
      return { ...result, kind, property, value, label: node.label ?? humanise(property) };
    }
    case "document": {
      const created = node.literal(`${S}dateCreated`);
      return {
        ...result,
        kind,
        name: result.label,
        dateCreated: created && temporalTime(created) !== undefined ? created.value : undefined,
      };
    }
    case "condition":
      return { ...result, kind, onset: base.period.start, abatement: base.period.end };
    case "allergy":
      return { ...result, kind, substance: node.label };
    case "medication": {
      const product = node.child(...health("medication"));
      const name =
        product?.term.termType === "NamedNode"
          ? new entities.MedicinalProduct.Wrapper(product.term, node.dataset, df).name
          : product?.label;
      const atcCode = product?.atcCode;
      return {
        ...result,
        kind,
        label: node.label ?? product?.label ?? result.label,
        product: {
          ...(product?.term.termType === "NamedNode" ? { iri: product.term.value } : {}),
          name: name ?? product?.label ?? "Medication",
          atcCode,
        },
        dose: node.dose,
        doseSchedule: node.text(`${S}doseSchedule`),
        code: base.code ?? (atcCode ? { value: atcCode, system: "atc" } : undefined),
      };
    }
    case "observation": {
      const value = node.observationValue;
      if (value === undefined) return undefined;
      const observation = new entities.Observation.Wrapper(node.term, node.dataset, df);
      return {
        ...result,
        kind,
        value,
        unit:
          observation.unitCode ??
          node.text(...health("unitCode")) ??
          observation.hasUnit ??
          node.link(...health("hasUnit"))?.value,
        interpretation: typeof value === "string" ? interpretation(value) : undefined,
        effectiveTime: time.value,
        effectiveTimeMs: time.time,
      };
    }
    case "immunization":
      return {
        ...result,
        kind,
        product: node.child(...health("medication"))?.label,
        date: time.value ?? base.period.start,
      };
    case "encounter":
      return {
        ...result,
        kind,
        date: time.value ?? base.period.start,
        recordedBy: new entities.Encounter.Wrapper(node.term, node.dataset, df).recordedBy,
      };
  }
}
function subjectNodes(graph: DatasetCore): ReadNode[] {
  const ids = new Map<string, Term>();
  for (const q of graph) {
    ids.set(`${q.subject.termType}:${q.subject.value}`, q.subject);
  }
  return [...ids.values()]
    .map((term) => new ReadNode(term, graph))
    .sort((a, b) => codePointOrder(a.value, b.value));
}
const observationModels = [
  entities.Observation,
  entities.VitalSign,
  entities.HeartRateObservation,
  entities.StepCountObservation,
  entities.SleepObservation,
];
function kinds(node: ReadNode): HealthFactKind[] {
  // Generated entity wrappers require named subjects. Legacy PropertyValue and
  // document blank nodes use the existing read-only compatibility view.
  if (node.term.termType === "BlankNode")
    return (["note", "document"] as const).filter((kind) =>
      node
        .terms(RDF_TYPE)
        .some((term) => term.termType === "NamedNode" && term.value === models[kind].typeIri),
    );
  return FACT_KINDS.filter((kind) =>
    (kind === "observation" ? observationModels : [models[kind]]).some(
      (model) => new model.Wrapper(node.term, node.dataset, df).isInstance,
    ),
  );
}
export function humanise(value: string): string {
  const words = value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const interpretations = new Map<string, "normal" | "abnormal" | "high" | "low" | undefined>([
  ["high", "high"],
  ["elevated", "high"],
  ["raised", "high"],
  ["low", "low"],
  ["decreased", "low"],
  ["reduced", "low"],
  ["abnormal", "abnormal"],
  ["positive", "abnormal"],
  ["normal", "normal"],
  ["negative", "normal"],
  ["unremarkable", "normal"],
  ["within normal limits", "normal"],
  ["borderline", undefined],
]);
/** Exact display phrases only; compound and negated text remains uninterpreted. */
function interpretation(value: string): "normal" | "abnormal" | "high" | "low" | undefined {
  return interpretations.get(value.trim().toLowerCase());
}
function linkedOwners(node: ReadNode, kind: HealthFactKind): import("@rdfjs/types").Term[] {
  if (kind !== "note" && kind !== "document") return [];
  return [
    ...(kind === "document" ? node.terms(`${S}about`) : []),
    ...[
      ...node.dataset.match(
        null,
        df.namedNode(`${S}${kind === "note" ? "additionalProperty" : "subjectOf"}`),
        node.term,
      ),
    ].map((q) => q.subject),
  ];
}
function foreign(node: ReadNode, owner: string, kinds: readonly HealthFactKind[]): boolean {
  // A health category or one owner link never overrides another subject.
  const links = [...node.owners, ...kinds.flatMap((kind) => linkedOwners(node, kind))];
  return links.some((term) => term.termType !== "NamedNode" || term.value !== owner);
}
/** Local, read-only projection. Apply purpose policy before supplying data to a consumer. */
export function projectHealthFacts(
  value: Nanopublications,
  options: { owner: string; now?: string },
): HealthGraphView {
  try {
    if (!isSafeAbsoluteIri(options.owner) || !/^https?:/.test(options.owner))
      throw new HealthGraphError("invalid-input");
    const view: HealthGraphView = {
      facts: [],
      byKind: {
        condition: [],
        allergy: [],
        medication: [],
        observation: [],
        immunization: [],
        encounter: [],
        note: [],
        document: [],
      },
      unrecognised: [],
      sources: [],
      excludedOtherSubjects: 0,
    };
    const reader = createNanopubProvenanceReader(value);
    // One unreadable provenance record (for example a duplicated source field from
    // a merged export) degrades only its own facts; the rest of the view renders.
    const provenanceCache = new Map<string, { provenance: FactProvenance; unavailable: boolean }>();
    const provenance = (np: Nanopublication) => {
      let result = provenanceCache.get(np.id);
      if (!result) {
        try {
          result = { provenance: reader(np), unavailable: false };
        } catch {
          result = { provenance: envelopeProvenance(np), unavailable: true };
        }
        provenanceCache.set(np.id, result);
      }
      return result;
    };
    const assertions = new Map<string, { graph: DatasetCore; nodes: ReadNode[] }>();
    const kindCache = new WeakMap<ReadNode, HealthFactKind[]>();
    const kindsOf = (node: ReadNode): HealthFactKind[] => {
      let result = kindCache.get(node);
      if (!result) {
        result = kinds(node);
        kindCache.set(node, result);
      }
      return result;
    };
    const foreignCache = new WeakMap<ReadNode, boolean>();
    const isForeign = (node: ReadNode): boolean => {
      let result = foreignCache.get(node);
      if (result === undefined) {
        result = foreign(node, options.owner, kindsOf(node));
        foreignCache.set(node, result);
      }
      return result;
    };
    // Envelopes sharing an assertion graph repeat its facts: refuse a read with too many.
    assertWithinLimits(value.nanopubs);
    const tooLarge = () => view.facts.length + view.unrecognised.length > MAX_PROJECTED_FACTS;
    interface Plan {
      entries: { node: ReadNode; kind: HealthFactKind }[];
      excluded: boolean;
      fallback?: ReadNode;
    }
    // What an assertion yields depends only on the assertion and on two properties of
    // the envelope's categories, so it is worked out once per assertion and variant:
    // each envelope then only builds the facts it produces (and those are capped).
    const plans = new Map<string, Plan>();
    const planFor = (
      assertionId: string,
      graph: DatasetCore,
      nodes: ReadNode[],
      category: boolean,
      hasCategories: boolean,
    ): Plan => {
      const key = `${assertionId}\n${category}\n${hasCategories}`;
      const known = plans.get(key);
      if (known) return known;
      const supporting = nodes.filter(
        (n) =>
          n.term.termType === "NamedNode" &&
          (new entities.MedicinalProduct.Wrapper(n.term, graph, df).isInstance ||
            new entities.CodeableConcept.Wrapper(n.term, graph, df).isInstance),
      );
      const qualifies =
        category ||
        supporting.some((n) => !isForeign(n) && n.owners.some((t) => t.value === options.owner));
      const plan: Plan = { entries: [], excluded: supporting.some(isForeign) };
      for (const node of nodes) {
        for (const kind of kindsOf(node)) {
          if (kind === "document" && !category && hasCategories) continue;
          const linked = linkedOwners(node, kind);
          if (isForeign(node)) {
            plan.excluded = true;
            continue;
          }
          if (
            (kind === "note" || kind === "document") &&
            !linked.some((t) => t.value === options.owner)
          )
            continue;
          if (
            !category &&
            kind !== "document" &&
            !node.owners.some((t) => t.value === options.owner)
          )
            continue;
          plan.entries.push({ node, kind });
        }
      }
      if (qualifies && plan.entries.length === 0) {
        // Explicit foreign subjects exclude the category fallback too. Never recover their labels.
        const candidates = nodes.filter(
          (node) => !kindsOf(node).some((kind) => kind === "note" || kind === "document"),
        );
        const owned = candidates.filter((n) => n.owners.length && !isForeign(n));
        const other = nodes.some(isForeign);
        if (other) plan.excluded = true;
        if (!other || owned.length)
          plan.fallback =
            owned[0] ??
            candidates.find((n) => n.label) ??
            candidates.find((n) => n.terms(RDF_TYPE).length) ??
            candidates[0];
      }
      plans.set(key, plan);
      return plan;
    };
    for (const np of classifyNanopublications(value)) {
      const category = np.categories.some((c) => categories.has(c));
      let assertion = assertions.get(np.assertionId);
      if (!assertion) {
        const graph = readNamedGraph(value.dataset, np.assertionId);
        assertion = { graph, nodes: subjectNodes(graph) };
        assertions.set(np.assertionId, assertion);
      }
      const plan = planFor(
        np.assertionId,
        assertion.graph,
        assertion.nodes,
        category,
        np.categories.length > 0,
      );
      for (const { node, kind } of plan.entries) {
        const metadata = base(provenance(np), np, node, options.owner);
        const fact = project(metadata, kind, node);
        if (fact) {
          view.facts.push(fact);
          view.byKind[kind].push(fact);
        } else view.unrecognised.push(metadata);
        if (tooLarge()) throw new HealthGraphError("too-large");
      }
      // At most one per envelope, so bounded by the nanopub cap.
      if (plan.fallback)
        view.unrecognised.push(base(provenance(np), np, plan.fallback, options.owner));
      if (plan.excluded) view.excludedOtherSubjects += 1;
    }
    // Keyed by batch and IRI: another batch citing the same IRI adds its own record
    // and can never replace this batch's kind or title.
    // Facts of one nanopub share its provenance object: visit each once so the
    // work follows the sources in the file, not facts times sources.
    const sources = new Map(
      [...new Set([...view.facts, ...view.unrecognised].map((f) => f.provenance))].flatMap(
        (provenance) =>
          provenance.sources.map(
            (s) =>
              [
                JSON.stringify([provenance.batch, s.iri]),
                { ...s, batch: provenance.batch },
              ] as const,
          ),
      ),
    );
    view.sources = [...sources.values()].sort(
      (a, b) => codePointOrder(a.iri, b.iri) || codePointOrder(a.batch, b.batch),
    );
    return view;
  } catch (error) {
    if (error instanceof HealthGraphError) throw error;
    throw new HealthGraphError("read-failed");
  }
}
