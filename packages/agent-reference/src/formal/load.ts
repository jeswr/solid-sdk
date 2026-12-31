// AUTHORED-BY Codex GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Store } from "n3";

/** A subject as n3 accepts it: an RDF/JS term or an IRI. */
type Subject = NonNullable<Parameters<Store["getObjects"]>[0]>;

const ns = "https://answerableagents.org/ns/";
const ans = "https://answerableagents.org/ns#";
const skos = "http://www.w3.org/2004/02/skos/core#";
const type = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const partOf = "http://purl.org/dc/terms/isPartOf";
const specPath = "../../docs/specs/agent/";
export const documents = [
  { file: "01-core.md", iri: `${ns}spec/core/0.7` },
  { file: "06-decision-semantics.md", iri: `${ns}spec/decision-semantics/0.1` },
] as const;
export type ReadText = (packagePath: string) => string;

export interface ProseClause {
  document: string;
  section: string;
  id: string;
  text: string;
}
export interface Clause extends ProseClause {
  iri: string;
  level: string;
  status: "Formalised" | "PartlyFormalised" | "ProseOnly";
  because?: string;
  formalisedBy: string[];
  carriedBy: string[];
}
export type Direction = "inbound" | "outbound";
export interface Phase {
  checks: string[];
  requiresEarlier?: string;
}
export interface VerdictRestriction {
  verdict: string;
  checks: string[];
  endsRun: boolean;
  allowedBy: string[];
}
/** The one case in which a check gives a verdict. */
export interface VerdictCase {
  check: string;
  verdict: string;
  reason: string;
  outcome: string;
  endsRun: boolean;
  /** Another message of this kind, with the same value of this body member, awaits a decision. */
  waitsBehind: { kind: string; member: string };
}
export interface OutcomeRow {
  name: string;
  outcome: string;
  hold: boolean;
  allowedBy: string[];
  only: boolean;
}
export interface Gate {
  /** The order of first verdicts, as the tables of sections 5.2 and 5.3 give it. */
  order: string[];
  /** The ordering assertion of CORE-C-1c. */
  phases: Phase[];
  requiresPass?: string;
  verdicts: string[];
  restrictions: VerdictRestriction[];
  /** The only verdicts that a check gives, where it does not give all those of its gate. */
  limits: { check: string; verdicts: string[]; ending: string[] }[];
  cases: VerdictCase[];
  outcomes: string[];
  rows: OutcomeRow[];
}
export interface Conditions {
  curable?: boolean;
  canApprove?: boolean;
}
export interface DecisionRule extends Conditions {
  iri: string;
  gate: string;
  clause: string;
  outcome: string;
  precedence: number;
  necessaryOnly: boolean;
  atCheck?: string;
  quantifier: "all" | "any";
  verdicts: string[];
}

export function readProse(read: ReadText) {
  return documents.map(({ file, iri }) => ({ iri, source: read(specPath + file) }));
}
export type Prose = ReturnType<typeof readProse>;

/** Same numbered bullets as the conformance matrix, including suffixes and bold titles. */
export function proseClauses(prose: Prose): ProseClause[] {
  const clauses: ProseClause[] = [];
  for (const { iri, source } of prose) {
    let section = "";
    for (const match of source.matchAll(
      /^#{2,3} (.+)$|^- \*\*([A-Z][\w-]*-\d+[a-z]?)\.(.*(?:\n[ \t]+[^\n]*)*)/gm,
    )) {
      if (match[1]) section = match[1];
      else if (match[2] && match[3])
        clauses.push({
          document: iri,
          section,
          id: match[2],
          text: match[3].replace("**", "").trim(),
        });
    }
  }
  return clauses;
}

/** The shapes graph is separate. Old shape IRIs are evidence links, not validation targets. */
export function loadGraph(read: ReadText) {
  const formal = (name: string) => parseRdfSync(read(`${specPath}formal/answerable-${name}.ttl`));
  const data = formal("clauses");
  for (const name of ["answerable-registries", "answerable", "answerable-profiles"])
    data.addQuads([...parseRdfSync(read(`vocab/${name}.ttl`))]);
  data.addQuads([...formal("decision-semantics")]);
  return { data, shapes: formal("formal.shacl") };
}

/** Resolve SKOS notations by full IRI and scheme, never by splitting a URL. */
export function loadSemantics(read: ReadText) {
  const { data, shapes } = loadGraph(read);
  const lists = data.extractLists();
  const nodes = (subject: Subject, predicate: string) => data.getObjects(subject, predicate, null);
  const values = (subject: Subject, predicate: string) =>
    nodes(subject, predicate).map((n) => n.value);
  const subjects = (predicate: string, object: string) =>
    data.getSubjects(predicate, object, null).map((n) => n.value);
  const instances = (name: string) => subjects(type, ans + name);
  const members = (scheme: string) => subjects(`${skos}inScheme`, ns + scheme);
  function one(subject: Subject, predicate: string) {
    const found = values(subject, predicate);
    if (found.length !== 1) throw new Error(`Expected one ${predicate} on ${subject}`);
    return found[0] as string;
  }
  function listTerms(subject: Subject, property: string) {
    const items = lists[one(subject, ans + property)];
    if (!items) throw new Error(`Invalid list ${property} on ${String(subject)}`);
    return items;
  }
  const list = (subject: Subject, property: string) =>
    listTerms(subject, property).map((item) => item.value);
  const optionalBoolean = (subject: Subject, name: string) => {
    const flag = values(subject, ans + name)[0];
    return flag === undefined ? undefined : flag === "true" || flag === "1";
  };
  const notation = (iri: string) => one(iri, `${skos}notation`);
  const label = (iri: string) => one(iri, `${skos}prefLabel`);
  const undefinedReferences = new Set<string>();
  function code(iri: string, scheme: string) {
    if (
      !values(iri, `${skos}inScheme`).includes(ns + scheme) ||
      !values(iri, `${skos}notation`).length
    ) {
      undefinedReferences.add(iri);
      return iri;
    }
    return notation(iri);
  }
  const codes = (iri: Subject, prop: string, scheme: string) =>
    values(iri, ans + prop).map((item) => code(item, scheme));
  const clauseIds = (node: Subject) =>
    values(node, `${ans}allowedBy`).map((iri) => one(iri, `${ans}clauseId`));
  const gate = (name: Direction): Gate => {
    const iri = `${ns}checks/${name}`;
    return {
      order: list(iri, "checkOrder").map((item) => code(item, "checks")),
      phases: listTerms(iri, "phases").map((phase) => ({
        checks: codes(phase, "phaseCheck", "checks"),
        requiresEarlier: codes(phase, "requiresEarlier", "checks")[0],
      })),
      requiresPass: codes(iri, "requiresPass", "checks")[0],
      verdicts: codes(iri, "allowedVerdict", "verdicts"),
      restrictions: nodes(iri, `${ans}verdictRestriction`).map((node) => ({
        verdict: code(one(node, `${ans}verdict`), "verdicts"),
        checks: codes(node, "atCheck", "checks"),
        endsRun: optionalBoolean(node, "endsRun") ?? false,
        allowedBy: clauseIds(node),
      })),
      limits: nodes(iri, `${ans}verdictLimit`).map((node) => ({
        check: code(one(node, `${ans}atCheck`), "checks"),
        verdicts: codes(node, "verdict", "verdicts"),
        ending: codes(node, "endingVerdict", "verdicts"),
      })),
      cases: nodes(iri, `${ans}verdictCase`).map((node) => {
        const behind = nodes(node, `${ans}waitsBehind`)[0] as Subject;
        return {
          check: code(one(node, `${ans}atCheck`), "checks"),
          verdict: code(one(node, `${ans}verdict`), "verdicts"),
          reason: code(one(node, `${ans}verdictReason`), "reason-codes"),
          outcome: code(one(node, `${ans}outcome`), "outcomes"),
          endsRun: optionalBoolean(node, "endsRun") ?? false,
          waitsBehind: {
            kind: notation(one(behind, `${ans}messageKind`)),
            member: one(behind, `${ans}sameMember`).replace(/^.*[#/]/, ""),
          },
        };
      }),
      outcomes: codes(iri, "allowedOutcome", "outcomes"),
      rows: nodes(iri, `${ans}outcomeRow`).map((node) => ({
        name: one(node, `${skos}prefLabel`),
        outcome: code(one(node, `${ans}outcome`), "outcomes"),
        hold: optionalBoolean(node, "hold") ?? false,
        allowedBy: clauseIds(node),
        only: optionalBoolean(node, "only") ?? false,
      })),
    };
  };
  const gates = { inbound: gate("inbound"), outbound: gate("outbound") };
  const checks = members("checks")
    .filter((iri) => values(iri, `${skos}broader`).length)
    .map((iri) => ({
      id: notation(iri),
      name: values(iri, `${ans}checkName`)[0] ?? label(iri),
      question: values(iri, `${ans}question`)[0],
      secondPartOf: codes(iri, "secondPartOf", "checks")[0],
      settlement: values(iri, `${skos}broader`).includes(`${ns}checks/settlement`),
    }));
  const verdicts = members("verdicts").map((iri) => ({
    id: notation(iri),
    meaning: values(iri, `${ans}tableMeaning`)[0] ?? one(iri, `${skos}definition`),
    result: code(one(iri, `${skos}broader`), "results"),
    requiresGroup: values(iri, `${ans}requiresGroup`)[0],
  }));
  const outcomes = members("outcomes")
    .filter((iri) => values(iri, `${skos}broader`).length)
    .map((iri) => ({
      id: notation(iri),
      verdict: code(one(iri, `${ans}decisionVerdict`), "verdicts"),
    }));
  const rules: DecisionRule[] = instances("DecisionRule").map((iri) => {
    const every = codes(iri, "allVerdicts", "verdicts");
    return {
      iri,
      gate: code(one(iri, `${ans}gate`), "checks"),
      clause: one(iri, `${ans}clause`),
      outcome: code(one(iri, `${ans}outcome`), "outcomes"),
      precedence: Number(one(iri, `${ans}precedence`)),
      necessaryOnly: optionalBoolean(iri, "necessaryOnly") ?? false,
      quantifier: every.length ? "all" : "any",
      verdicts: every.length ? every : codes(iri, "anyVerdict", "verdicts"),
      atCheck: codes(iri, "atCheck", "checks")[0],
      curable: optionalBoolean(iri, "curable"),
      canApprove: optionalBoolean(iri, "canApprove"),
    };
  });

  const groupIris = subjects(`${skos}topConceptOf`, `${ns}reason-codes`);
  const groups = groupIris.map((iri) => ({
    iri,
    name: label(iri),
    codes: subjects(`${skos}broader`, iri)
      .filter((item) => values(item, `${skos}inScheme`).includes(`${ns}reason-codes`))
      .map(notation),
  }));
  const reasons = new Map(
    [...members("reason-codes"), ...members("reason-codes/reference")]
      .filter((iri) => !groupIris.includes(iri))
      .map((iri) => {
        const ancestors = new Set([iri]);
        for (const parent of ancestors)
          for (const broader of values(parent, `${skos}broader`)) ancestors.add(broader);
        const applicability = new Set<string>();
        for (const ancestor of ancestors) {
          for (const check of codes(ancestor, "appliesToCheck", "checks")) applicability.add(check);
          for (const direction of codes(ancestor, "appliesToGate", "checks"))
            if (direction === "inbound" || direction === "outbound")
              for (const check of gates[direction].order) applicability.add(check);
        }
        const context = values(iri, `${ans}contextReason`)[0];
        return [
          notation(iri),
          {
            iri,
            groups: groupIris.filter((group) => ancestors.has(group)),
            checks: [...applicability],
            context: context ? code(context, "reason-codes") : notation(iri),
          },
        ] as const;
      }),
  );
  const candidates = new Set(codes(`${ns}rule/items`, "candidateReason", "reason-codes"));
  const reasonOrders = data
    .getSubjects(`${ans}reasonOrder`, null, null)
    .map((n) => n.value)
    .map((iri) => ({
      iri,
      codes: list(iri, "reasonOrder").map((item) => code(item, "reason-codes")),
    }));
  const clauses: Clause[] = instances("Clause").map((iri) => ({
    iri,
    id: one(iri, `${ans}clauseId`),
    document: one(iri, partOf),
    section: one(iri, `${ans}section`),
    level: code(one(iri, `${ans}level`), "levels"),
    text: one(iri, `${ans}text`),
    status: one(iri, `${ans}formalisation`).slice(ans.length) as Clause["status"],
    because: values(iri, `${ans}proseOnlyBecause`)[0],
    formalisedBy: values(iri, `${ans}formalisedBy`),
    carriedBy: values(iri, `${ans}carriedBy`),
  }));
  const definitions = new Set(data.getSubjects(null, null, null).map((term) => term.value));
  for (const name of ["answerable", "answerable-profiles"]) {
    const existing: Store = parseRdfSync(read(`vocab/${name}.shacl.ttl`));
    for (const node of existing.getSubjects(type, "http://www.w3.org/ns/shacl#NodeShape", null))
      definitions.add(node.value);
  }
  return {
    data,
    shapes,
    clauses,
    gates,
    checks,
    verdicts,
    outcomes,
    rules,
    groups,
    reasons,
    candidates,
    reasonOrders,
    definitions,
    undefinedReferences,
    requiresReason: optionalBoolean(`${ns}rule/reasons`, "requiresReason"),
    itemOrder: list(`${ns}rule/items`, "orderedCases"),
    coverageOrder: list(`${ns}rule/uncovered`, "orderedCases"),
  };
}
export type Semantics = ReturnType<typeof loadSemantics>;
