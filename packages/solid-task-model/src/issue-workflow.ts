// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { isHttpIri } from "./iri.js";
import { issueText } from "./issue-policy.js";
import { normalizePriority } from "./task-policy.js";
import type { TaskPriority } from "./task-types.js";
import type { Tracker, WorkflowDef, WorkflowStatus } from "./tracker.js";
import { rdf, rdfs, WF_ALLOWED_TRANS, WF_CLOSED, WF_OPEN, wf } from "./vocab.js";

const union = "http://www.w3.org/2002/07/owl#disjointUnionOf";
const nil = rdf("nil");
export const ui = (name: string) => `http://www.w3.org/ns/ui#${name}`;
const terms = (node: TermWrapper, predicate: string) =>
  SetFrom.subjectPredicate(node, predicate, TermAs.instance(TermWrapper), TermFrom.instance);
const iris = (node: TermWrapper, predicate: string) =>
  SetFrom.subjectPredicate(node, predicate, NamedNodeAs.string, NamedNodeFrom.string);
const at = (doc: TermWrapper, iri: string) => new TermWrapper(iri, doc.dataset, doc.factory);

/** Read both direct links and RDF collections. A malformed or circular list grants no moves. */
function members(head: TermWrapper): TermWrapper[] {
  const result: TermWrapper[] = [];
  const seen = new Set<string>();
  let cell = head;
  while (cell.value !== nil) {
    if (seen.has(cell.value)) return [];
    seen.add(cell.value);
    const first = [...terms(cell, rdf("first"))];
    const rest = [...terms(cell, rdf("rest"))];
    if (!first.length && !rest.length && cell === head) return [head];
    if (first.length !== 1 || rest.length !== 1) return [];
    result.push(first[0] as TermWrapper);
    cell = rest[0] as TermWrapper;
  }
  return result;
}

export function choices(doc: TermWrapper, klass: string): string[] {
  return [...terms(at(doc, klass), union)]
    .flatMap(members)
    .filter((term) => term.termType === "NamedNode" && isHttpIri(term.value))
    .map((term) => term.value);
}

/** Only a declared priority category can give a type a priority meaning. */
export function priorityChoices(doc: Tracker): Map<string, TaskPriority> {
  const levels = new Map<string, TaskPriority>();
  for (const category of doc.categories) {
    if (
      !/[/#]priority$/i.test(category) &&
      issueText(at(doc, category), rdfs("label"))?.toLowerCase() !== "priority"
    )
      continue;
    for (const choice of choices(doc, category)) {
      const priority = normalizePriority(
        issueText(at(doc, choice), rdfs("label")) ??
          choice
            .split(/[/#]/)
            .pop()
            ?.replace(/^priority-/i, ""),
      );
      if (priority) levels.set(choice, priority);
    }
  }
  return levels;
}

/** New tracker only. issuePane.js:157-197 checks both the list and the direct subclass edges. */
export function declareChoices(doc: TermWrapper, klass: string, values: string[]): void {
  let tail = at(doc, nil);
  for (const value of [...values].reverse()) {
    const cell = new TermWrapper(doc.factory.blankNode(), doc.dataset, doc.factory);
    iris(cell, rdf("first")).add(value);
    terms(cell, rdf("rest")).add(tail);
    iris(at(doc, value), rdfs("subClassOf")).add(klass);
    tail = cell;
  }
  terms(at(doc, klass), union).add(tail);
}

function transitions(doc: TermWrapper, iri: string, slugs: Map<string, string>): string[] {
  const links = [...terms(at(doc, iri), WF_ALLOWED_TRANS)];
  if (!links.length) return [...slugs.values()].filter((s) => s !== slugs.get(iri));
  const targets = new Set<string>();
  for (const action of links.flatMap(members)) {
    // wf.ttl:328-344 uses a list of actions with wf:final. Older trackers link states directly.
    const states = [...terms(action, wf("final"))];
    for (const target of states.length ? states : [action]) {
      const slug = slugs.get(target.value);
      if (target.termType === "NamedNode" && slug) targets.add(slug);
    }
  }
  return [...targets];
}

/** SolidOS names states freely, including classes outside the tracker document. */
export function issueWorkflow(doc: Tracker): WorkflowDef | undefined {
  const initial = doc.initialState;
  const states = new Set(choices(doc, doc.issueClass));
  if (!states.size) {
    const nn = doc.factory.namedNode.bind(doc.factory);
    for (const { subject, object } of doc.dataset.match(null, nn(rdfs("subClassOf")))) {
      if (
        subject.termType === "NamedNode" &&
        isHttpIri(subject.value) &&
        object.termType === "NamedNode" &&
        [WF_OPEN, WF_CLOSED].includes(object.value)
      )
        states.add(subject.value);
    }
    if (!states.size && (initial === WF_OPEN || initial === WF_CLOSED)) {
      states.add(WF_OPEN);
      states.add(WF_CLOSED);
    }
  }
  if (!states.size) return undefined;
  const ordered =
    initial && states.has(initial)
      ? [initial, ...[...states].filter((s) => s !== initial)]
      : [...states];
  const slugs = new Map<string, string>();
  const used = new Set<string>();
  const statuses = ordered.map((iri): WorkflowStatus => {
    const klass = at(doc, iri);
    const local =
      iri
        .split(/[/#]/)
        .pop()
        ?.replace(/^status-/, "") || iri;
    const slug = used.has(local) ? iri : local;
    used.add(slug);
    slugs.set(iri, slug);
    const color = issueText(klass, ui("backgroundColor"));
    return {
      iri,
      slug,
      label: issueText(klass, rdfs("label")) ?? local,
      terminal: iri === WF_CLOSED || iris(klass, rdfs("subClassOf")).has(WF_CLOSED),
      ...(color && { color }),
    };
  });
  return {
    statuses,
    transitions: Object.fromEntries(
      ordered.map((iri) => [slugs.get(iri), transitions(doc, iri, slugs)]),
    ),
  };
}
