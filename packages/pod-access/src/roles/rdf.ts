// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// Adapted from Drive sharing/{rdf,sharing,apply}.ts (Codex GPT-6.1-Sol / Codex),
// origin/main and claude/project-thread-okz5l7. No dependency on the application.
import type { DatasetCore, Term } from "@rdfjs/types";
import { DatasetWrapper, SetFrom } from "@rdfjs/wrapper";
import { AccessControlResource, AclResource, type Matcher, Policy } from "@solid/object";
import { type BlankNode, DataFactory, type NamedNode, Store } from "n3";
import { ACL, ACP, FOAF, MATERIALIZED_FROM, modeIri, RDF, RdfNode, readModes } from "../rdf.js";
import { readWac } from "../systems/wac.js";
import type { EffectivePolicy, Grant, Mode, PodImplementation, Subject } from "../types.js";
import { roleError } from "./errors.js";
import type { AgentRef } from "./types.js";

export { MATERIALIZED_FROM };

/** Role-local provenance; the offline policy API keeps its existing grant shape. */
export interface RolePolicy extends EffectivePolicy {
  grants: (Grant & { ownAcrManagement?: boolean })[];
}

export class Properties extends RdfNode {
  terms(predicate: string) {
    return SetFrom.subjectPredicate(
      this,
      predicate,
      (term) => term as Term,
      (term: Term) => term,
    );
  }
  values(predicate: string) {
    return SetFrom.subjectPredicate(
      this,
      predicate,
      (term) => {
        if (term.termType !== "NamedNode") throw new TypeError("IRI required");
        return term.value;
      },
      (value: string) => DataFactory.namedNode(value),
    );
  }
}
class Acrs extends DatasetWrapper {
  get resources() {
    return this.subjectsOf(`${ACP}resource`, AccessControlResource);
  }
  get typed() {
    return this.subjectsOf(`${RDF}type`, AccessControlResource);
  }
}
export function properties(term: Term, dataset: DatasetCore): Properties {
  return new Properties(term, dataset, DataFactory);
}
export function roots(dataset: DatasetCore): AccessControlResource[] {
  const all = new Acrs(dataset, DataFactory);
  const values = new Map<string, AccessControlResource>();
  for (const root of [...all.resources, ...all.typed]) {
    if (
      properties(root as Term, dataset).iris(`${ACP}resource`).length ||
      root.type.has(`${ACP}AccessControlResource`)
    )
      values.set(JSON.stringify([root.termType, root.value]), root);
  }
  return [...values.values()];
}
/** Clone via typed setters, retaining annotations and foreign targets without building quads. */
function clone(term: Term, from: DatasetCore, to: Store, exclude: string[]): Properties {
  const result = properties(to.createBlankNode(), to);
  const original = properties(term, from);
  for (const predicate of new Set([...from.match(term)].map((q) => q.predicate.value)))
    if (!exclude.includes(predicate))
      for (const object of original.terms(predicate)) result.terms(predicate).add(object);
  return result;
}
/** Remove every statement about a node, so a discarded rule or clone leaves nothing behind. */
function erase(term: Term, dataset: DatasetCore): void {
  const node = properties(term, dataset);
  for (const predicate of new Set([...dataset.match(term)].map((q) => q.predicate.value)))
    node.terms(predicate).clear();
}
type Node = BlankNode | NamedNode;
const termKey = (term: Term) => JSON.stringify([term.termType, term.value]);
/** A WAC statement: an `acl:` predicate, or an `acl:` type. */
const isWac = (quad: { predicate: Term; object: Term }) =>
  quad.predicate.value.startsWith(ACL) ||
  (quad.predicate.value === `${RDF}type` && quad.object.value.startsWith(ACL));
/**
 * Remove discarded WAC rules and everything only they held, in one order-independent pass.
 * Each `dropped` subject first loses its WAC statements (`acl:` predicates and `acl:` types).
 * Then each dropped subject, and each blank node reachable from a dropped subject or from a
 * removed statement, goes whole unless something outside that set refers to it (or it still
 * carries WAC statements, as a live rule does): references between removed nodes do not keep
 * each other. The access document's own subject (`document`) never goes: it keeps its other
 * statements, such as a seal or a securing mark. `detached` are blank nodes a caller already
 * unlinked, such as a removed blank-node principal: they go the same way.
 */
function dropRules(
  dataset: Store,
  dropped: readonly Node[],
  document?: string,
  detached: readonly BlankNode[] = [],
): void {
  const seeds: Node[] = [];
  for (const term of dropped) {
    const node = properties(term, dataset);
    for (const quad of [...dataset.match(term)].filter(isWac)) {
      node.terms(quad.predicate.value).delete(quad.object);
      if (quad.object.termType === "BlankNode") seeds.push(quad.object as BlankNode);
    }
    seeds.push(term);
  }
  seeds.push(...detached);
  sweep(
    dataset,
    seeds.filter((term) => !(term.termType === "NamedNode" && term.value === document)),
    (term) => [...dataset.match(term)].some(isWac),
  );
}
/**
 * Erase `seeds` and every blank node reachable from them, unless something outside that set
 * refers to one, or `live` says it still means something; a kept node keeps the nodes it reaches.
 * References between removed nodes do not keep each other, whatever their order.
 */
function sweep(dataset: Store, seeds: readonly Node[], live: (term: Node) => boolean): void {
  const candidates = new Map<string, Node>();
  const queue: Node[] = [];
  const consider = (term: Node) => {
    if (candidates.has(termKey(term))) return;
    candidates.set(termKey(term), term);
    queue.push(term);
  };
  for (const term of seeds) consider(term);
  // Blank nodes the candidates still point at go with them unless referred to from elsewhere.
  for (let index = 0; index < queue.length; index++)
    for (const quad of dataset.match(queue[index] as Node))
      if (quad.object.termType === "BlankNode") consider(quad.object as BlankNode);
  const kept = new Set<string>();
  const keep = (term: Term) => {
    const node = candidates.get(termKey(term));
    if (!node || kept.has(termKey(node))) return;
    kept.add(termKey(node));
    for (const quad of dataset.match(node)) keep(quad.object);
  };
  for (const term of candidates.values())
    if (
      live(term) ||
      [...dataset.match(null, null, term)].some((quad) => !candidates.has(termKey(quad.subject)))
    )
      keep(term);
  for (const [key, term] of candidates) if (!kept.has(key)) erase(term, dataset);
}
/**
 * Erase ACP nodes an edit detached (unlinked policies, matchers and controls, and discarded
 * clones) with every blank node only they reach, as `dropRules` does for WAC. Only blank nodes
 * are swept: nothing outside this document can name one, so a detached blank node is junk. Named
 * nodes may be named from elsewhere; `pruneAcp` clears their ACP statements and keeps the rest.
 */
function dropDetachedAcp(dataset: Store, detached: readonly Term[]): void {
  sweep(
    dataset,
    detached.filter((term): term is BlankNode => term.termType === "BlankNode"),
    () => false,
  );
}
export function agentSubject(agent: AgentRef): Subject {
  switch (agent.type) {
    case "webid":
      return { kind: "agent", webId: agent.id };
    case "group":
      return { kind: "group", group: agent.id };
    case "app":
      return { kind: "client", clientId: agent.id };
    default:
      return { kind: agent.type };
  }
}
export function subjectAgent(subject: Subject): AgentRef {
  switch (subject.kind) {
    case "agent":
      return { type: "webid", id: subject.webId };
    case "group":
      return { type: "group", id: subject.group };
    case "client":
      return { type: "app", id: subject.clientId };
    case "public":
    case "authenticated":
      return { type: subject.kind };
    default:
      throw roleError(
        "unsupported",
        "",
        "Conditional or special principals need a richer policy model",
      );
  }
}
export function agentKey(agent: AgentRef): string {
  return JSON.stringify("id" in agent ? [agent.type, agent.id] : [agent.type]);
}
function allowed(
  iris: Iterable<string>,
  model: "wac" | "acp",
  implementation: PodImplementation,
): Set<Mode> {
  const vocabulary = model === "acp" && implementation === "ess" ? ACP : ACL;
  const raw = [...iris];
  if (
    raw.some(
      (iri) =>
        !["read", "append", "write", "control"].some(
          (mode) => modeIri(mode as Mode).replace(ACL, vocabulary) === iri,
        ),
    )
  )
    throw new TypeError("Unknown access mode");
  return readModes(raw.map((iri) => iri.replace(vocabulary, ACL)));
}
function matcherSubjects(matcher: Matcher, implementation: PodImplementation): Subject[] {
  for (const q of matcher.dataset.match(matcher as Term))
    if (![`${RDF}type`, `${ACP}agent`, `${ACP}client`].includes(q.predicate.value))
      throw new TypeError("Conditional ACP matcher");
  if (matcher.client.size) {
    // PublicAgent is conjunction's identity. It activates ESS client matchers
    // without turning an app grant into a public grant.
    if (implementation === "ess" && !matcher.agent.size)
      throw new TypeError("ESS client matchers require an agent");
    if (matcher.agent.size && !matcher.agent.has(`${ACP}PublicAgent`))
      throw new TypeError("Conjoined ACP attributes");
    return [...matcher.client].map((clientId): Subject => {
      if (clientId.startsWith(ACP)) throw new TypeError("Unsupported special ACP client");
      return { kind: "client", clientId };
    });
  }
  return [
    ...[...matcher.agent].map((webId): Subject => {
      if (webId === `${ACP}PublicAgent`) return { kind: "public" };
      if (webId === `${ACP}AuthenticatedAgent`) return { kind: "authenticated" };
      if (webId.startsWith(ACP)) throw new TypeError("Unsupported special ACP agent");
      return { kind: "agent", webId };
    }),
  ];
}
function policySubjects(policy: Policy, implementation: PodImplementation): Subject[][] {
  if (policy.deny.size || policy.noneOf.size)
    throw new TypeError("ACP denial or exclusion needs a richer policy model");
  let result: Map<string, Subject> | undefined;
  const intersect = (values: Subject[]) => {
    const next = new Map(values.map((s) => [agentKey(subjectAgent(s)), s]));
    if (result === undefined || result.has('["public"]')) result = next;
    else if (!next.has('["public"]')) {
      // Distinct selectors can overlap even when their principal keys differ
      // (agent AND client, named agent AND authenticated, etc.). Never mistake
      // that conjunction for an inert policy or split it into unconditional rows.
      if (
        result.size &&
        next.size &&
        (result.size !== next.size || [...result.keys()].some((key) => !next.has(key)))
      )
        throw new TypeError("Conjoined ACP selectors need a richer policy model");
      if (!next.size) result.clear();
    }
  };
  for (const matcher of policy.allOf) intersect(matcherSubjects(matcher, implementation));
  if (policy.anyOf.size)
    intersect([...policy.anyOf].flatMap((matcher) => matcherSubjects(matcher, implementation)));
  // ESS's login requirement applies to the whole policy when any matcher has
  // clients, including a public anyOf alternative. Splitting that alternative
  // into a client-free policy (or removing its last client) would grant anonymous
  // access. Refuse projections that cannot retain this policy-level condition.
  if (
    implementation === "ess" &&
    result?.has('["public"]') &&
    [...policy.allOf, ...policy.anyOf].some((matcher) => matcher.client.size)
  )
    throw new TypeError("ESS client policy login requirements need a richer policy model");
  return [...(result?.values() ?? [])].map((subject) => [subject]);
}
/** Only ESS treats an ACR-self binding as management of the subject resource. */
function ownAcpTarget(
  target: string,
  resource: string,
  url: string,
  implementation: PodImplementation,
): boolean {
  return target === resource || (implementation === "ess" && target === url);
}
/** Role projection is a closed, unconditional subset; reject shapes it cannot preserve. */
export function readPolicy(
  dataset: Store,
  resource: string,
  url: string,
  model: "wac" | "acp",
  implementation: PodImplementation,
  selectedResource = resource,
): RolePolicy {
  for (const q of dataset) {
    if (q.graph.termType !== "DefaultGraph")
      throw new TypeError("Access RDF must use the default graph");
    const namespace = model === "wac" ? ACL : ACP;
    const names =
      model === "wac"
        ? [
            "accessTo",
            "default",
            "defaultForNew",
            "agent",
            "agentClass",
            "agentGroup",
            "mode",
            "origin",
          ]
        : [
            "resource",
            "accessControl",
            "memberAccessControl",
            "access",
            "memberAccess",
            "apply",
            "allow",
            "deny",
            "allOf",
            "anyOf",
            "noneOf",
            "agent",
            "client",
          ];
    if (
      q.predicate.value.startsWith(namespace) &&
      !names.some((name) => namespace + name === q.predicate.value)
    )
      throw new TypeError("Unknown access-control construct");
  }
  if (model === "wac") {
    for (const auth of new AclResource(dataset, DataFactory).authorizations)
      allowed(auth.mode, model, implementation);
    return readWac(dataset, resource, url, implementation);
  }
  const result: RolePolicy = { grants: [], denials: [] };
  const visited = new Set<string>();
  const visit = (term: Term) => visited.add(JSON.stringify([term.termType, term.value]));
  for (const root of roots(dataset)) {
    visit(root as Term);
    const node = properties(root as Term, dataset);
    const resources = node.iris(`${ACP}resource`);
    if (resources.length > 1) throw new TypeError("Ambiguous ACP target");
    const target = resources[0] ?? resource;
    if (!resources.length && root.value !== url) throw new TypeError("Unplaced ACP root");
    if (implementation !== "ess") {
      if (!resources.length) throw new TypeError("CSS ACP roots require a resource binding");
      if (target !== resource && root.memberAccessControl.size)
        throw new TypeError("Foreign CSS member controls need a richer scope model");
      if (target !== resource && target === selectedResource && root.accessControl.size)
        throw new TypeError(
          "CSS ancestor binding to the selected resource needs a richer scope model",
        );
      if (node.nodes(`${ACP}access`).length || node.nodes(`${ACP}memberAccess`).length)
        throw new TypeError("CSS management requires resource Control");
    }
    function add(policy: Policy, scope: Grant["appliesTo"], management: boolean) {
      visit(policy as Term);
      for (const matcher of [...policy.allOf, ...policy.anyOf, ...policy.noneOf])
        visit(matcher as Term);
      const who = policySubjects(policy, implementation);
      const modes = allowed(policy.allow, model, implementation);
      if (management) {
        if (modes.size && (modes.has("control") || !(modes.has("read") && modes.has("write"))))
          throw new TypeError("Partial ACR management");
        modes.clear();
        if (policy.allow.size) modes.add("control");
      } else if (implementation === "ess" && modes.has("control"))
        throw new TypeError("ACP management requires own ACR Read+Write");
      if (!ownAcpTarget(target, resource, url, implementation)) return;
      result.grants.push({
        modes,
        who,
        except: [],
        appliesTo: scope,
        source: { url, node: policy.value },
        // The same policy may be linked in both scopes. Classify each placement,
        // so exempting own-ACR management never discards member-ACR management.
        ownAcrManagement: management && scope === "resource",
      });
    }
    for (const [controls, scope] of [
      [root.accessControl, "resource"],
      [root.memberAccessControl, "members"],
    ] as const)
      for (const control of controls) {
        visit(control as Term);
        for (const policy of control.apply)
          add(policy, scope, implementation === "ess" && target === url);
      }
    for (const [policies, scope] of [
      [node.nodes(`${ACP}access`), "resource"],
      [node.nodes(`${ACP}memberAccess`), "members"],
    ] as const)
      for (const policy of policies)
        add(new Policy(policy as Term, dataset, DataFactory), scope, true);
  }
  for (const q of dataset)
    if (
      q.predicate.value.startsWith(ACP) &&
      !visited.has(JSON.stringify([q.subject.termType, q.subject.value]))
    )
      throw new TypeError("Detached ACP semantic node");
  return result;
}
/** Materialize the nearest WAC defaults. Container defaults continue to protect descendants. */
export function materialize(
  dataset: Store,
  governing: string,
  resource: string,
  source: string,
): Store {
  const result = new Store();
  for (const auth of new AclResource(dataset, DataFactory).authorizations) {
    const original = properties(auth as Term, dataset);
    if (
      ![...original.iris(`${ACL}default`), ...original.iris(`${ACL}defaultForNew`)].includes(
        governing,
      )
    )
      continue;
    const copied = clone(auth as Term, dataset, result, [
      `${ACL}accessTo`,
      `${ACL}default`,
      `${ACL}defaultForNew`,
    ]);
    copied.add(`${ACL}accessTo`, resource);
    copied.add(MATERIALIZED_FROM, source);
    if (resource.endsWith("/")) copied.add(`${ACL}default`, resource);
  }
  return result;
}
/** The WAC selector predicate (local name) and object IRI that name `agent`. */
function wacPrincipal(agent: AgentRef): [string, string] {
  const selector =
    agent.type === "webid" ? "agent" : agent.type === "group" ? "agentGroup" : "agentClass";
  const principal =
    "id" in agent
      ? agent.id
      : agent.type === "public"
        ? `${FOAF}Agent`
        : `${ACL}AuthenticatedAgent`;
  return [selector, principal];
}
/**
 * Split changed WAC principals from shared authorizations; preserve all other targets/defaults.
 * A rule left with no principal or no target is erased rather than kept as inert residue: its
 * whole subject (and blank nodes only it held) when nothing else references it, otherwise only
 * its WAC statements. The access document's own subject (`document`) keeps its other statements.
 * With `members`, `memberModes` (default `modes`) is the principal's contents access: equal
 * modes share one rule, different modes get a resource-only and a default-only rule.
 */
export function replaceWac(
  dataset: Store,
  resource: string,
  agent: AgentRef,
  modes: readonly Mode[],
  members = false,
  memberModes: readonly Mode[] = modes,
  document?: string,
): void {
  const [selector, principal] = wacPrincipal(agent);
  const dropped: Node[] = [];
  for (const auth of [...new AclResource(dataset, DataFactory).authorizations]) {
    const rule = properties(auth as Term, dataset);
    const scopes = ["accessTo", ...(members ? ["default", "defaultForNew"] : [])].filter((name) =>
      rule.values(ACL + name).has(resource),
    );
    if (!scopes.length || !rule.values(ACL + selector).has(principal)) continue;
    const targets = [`${ACL}accessTo`, `${ACL}default`, `${ACL}defaultForNew`];
    // Only an IRI names a principal: a copy holding nothing but a literal `acl:agent` is inert.
    const principals = ["agent", "agentGroup", "agentClass"].flatMap((name) =>
      [...rule.terms(ACL + name)].filter((term) => term.termType === "NamedNode"),
    );
    if (principals.length > 1) {
      const copy = clone(auth as Term, dataset, dataset, targets);
      copy.values(ACL + selector).delete(principal);
      for (const scope of scopes) copy.add(ACL + scope, resource);
    }
    for (const scope of scopes) rule.values(ACL + scope).delete(resource);
    if (!targets.some((predicate) => rule.terms(predicate).size > 0))
      dropped.push(auth as Term as Node);
  }
  dropRules(dataset, dropped, document);
  const same =
    modes.length === memberModes.length && modes.every((mode) => memberModes.includes(mode));
  const rules: [readonly Mode[], string[]][] =
    !members || same
      ? [[modes, ["accessTo", ...(members ? ["default"] : [])]]]
      : [
          [modes, ["accessTo"]],
          [memberModes, ["default"]],
        ];
  for (const [ruleModes, scopes] of rules) {
    if (ruleModes.length) addWacRule(dataset, resource, agent, ruleModes, scopes);
  }
}
/** Add a rule of its own that gives `agent` these modes on `resource`, for these WAC scopes. */
export function addWacRule(
  dataset: Store,
  resource: string,
  agent: AgentRef,
  modes: Iterable<Mode>,
  scopes: readonly string[],
): void {
  const [selector, principal] = wacPrincipal(agent);
  const rule = properties(dataset.createBlankNode(), dataset);
  rule.add(`${RDF}type`, `${ACL}Authorization`);
  for (const scope of scopes) rule.add(ACL + scope, resource);
  rule.add(ACL + selector, principal);
  for (const mode of modes) rule.add(`${ACL}mode`, modeIri(mode));
}
/**
 * Whether `agent` holds some of `modes` on `resource` only through rules copied from a folder
 * (`materializedFrom`), which go when that folder stops giving the access.
 */
export function heldByCopyOnly(
  dataset: Store,
  resource: string,
  agent: AgentRef,
  modes: ReadonlySet<Mode>,
): boolean {
  const [selector, principal] = wacPrincipal(agent);
  const direct = new Set<Mode>();
  const copied = new Set<Mode>();
  for (const auth of new AclResource(dataset, DataFactory).authorizations) {
    const rule = properties(auth as Term, dataset);
    if (!rule.values(`${ACL}accessTo`).has(resource) || !rule.values(ACL + selector).has(principal))
      continue;
    const held = rule.iris(MATERIALIZED_FROM).length ? copied : direct;
    for (const mode of readModes(rule.iris(`${ACL}mode`))) held.add(mode);
  }
  return [...modes].some((mode) => copied.has(mode) && !direct.has(mode));
}
/**
 * Keep only the listed principals in a WAC access document: remove every other agent, group
 * and agent class from every rule (whatever its targets or scope), then remove every rule left
 * with no principal, which would otherwise be an inert rule that verifiers cannot place.
 * A subject that uses WAC terms without the `acl:Authorization` type is removed, whoever
 * it names: the role reader never counted it, so the kept principals' typed rules already carry
 * the selection, and a strict verifier refuses the document while it remains. A principal that
 * is not an IRI is never a kept principal. Removed rules go as in `replaceWac`: blank nodes only
 * they held go too, and the access document's own subject (`document`) keeps its other statements.
 * Returns whether anything changed. It never adds a principal or a mode.
 */
export function retainWacPrincipals(
  dataset: Store,
  keep: readonly AgentRef[],
  document?: string,
): boolean {
  const keys = new Set(keep.map(agentKey));
  const selectors: [string, (term: Term) => AgentRef][] = [
    ["agent", (term) => ({ type: "webid", id: term.value })],
    ["agentGroup", (term) => ({ type: "group", id: term.value })],
    [
      "agentClass",
      // The role reader has already refused any other class.
      (term) => ({ type: term.value === `${FOAF}Agent` ? "public" : "authenticated" }),
    ],
  ];
  const rules = new Map<string, BlankNode | NamedNode>();
  for (const quad of dataset)
    if (quad.predicate.value.startsWith(ACL))
      rules.set(
        JSON.stringify([quad.subject.termType, quad.subject.value]),
        quad.subject as BlankNode | NamedNode,
      );
  let changed = false;
  const dropped: Node[] = [];
  const detached: BlankNode[] = [];
  for (const term of rules.values()) {
    const rule = properties(term, dataset);
    let principals = 0;
    const typed = [...rule.terms(`${RDF}type`)].some(
      (type) => type.termType === "NamedNode" && type.value === `${ACL}Authorization`,
    );
    if (typed)
      for (const [name, identify] of selectors)
        for (const value of [...rule.terms(ACL + name)]) {
          if (value.termType === "NamedNode" && keys.has(agentKey(identify(value)))) principals++;
          else {
            rule.terms(ACL + name).delete(value);
            if (value.termType === "BlankNode") detached.push(value as BlankNode);
            changed = true;
          }
        }
    if (principals) continue;
    dropped.push(term);
    changed = true;
  }
  dropRules(dataset, dropped, document, detached);
  return changed;
}
/** Detach only resource and own ACR controls; defaults and policy metadata remain intact. */
export function detachAcp(
  dataset: Store,
  resource: string,
  url: string,
  implementation: PodImplementation,
): void {
  for (const root of roots(dataset)) {
    const node = properties(root as Term, dataset);
    const target = node.iris(`${ACP}resource`)[0] ?? resource;
    if (!ownAcpTarget(target, resource, url, implementation)) continue;
    node.values(`${ACP}accessControl`).clear();
    node.values(`${ACP}access`).clear();
  }
}
/** Split only the selected principal's resource/management paths, retaining shared scopes. */
export function removeAcpAgent(
  dataset: Store,
  resource: string,
  url: string,
  agent: AgentRef,
  implementation: PodImplementation,
  members = false,
): void {
  const key = agentKey(agent);
  // Everything this edit unlinks or discards; swept at the end with what only it reaches.
  const detached: Term[] = [];
  // A matcher this edit emptied (no agent, client, issuer or VC left) matches nobody. Leaving it
  // in place yields an inert policy no verifier can place, so the policy is dropped instead:
  // an allOf with an emptied matcher, or an anyOf whose alternatives were all emptied, could
  // never have matched anyone else either, so dropping it changes no one else's access.
  const emptied = (matcher: Properties) =>
    ["agent", "client", "issuer", "vc"].every((name) => !matcher.terms(ACP + name).size);
  function withoutAgent(term: Term): Term | undefined {
    if (
      !policySubjects(new Policy(term, dataset, DataFactory), implementation).some(
        (clause) => agentKey(subjectAgent(clause[0] as Subject)) === key,
      )
    )
      return term;
    const copy = clone(term, dataset, dataset, [`${ACP}allOf`, `${ACP}anyOf`]);
    // Clones made for this policy. A dropped policy must not leave them behind as orphans.
    const made: Term[] = [copy as Term];
    let never = false;
    for (const name of ["allOf", "anyOf"]) {
      const matchers = properties(term, dataset).nodes(ACP + name);
      let kept = 0;
      for (const matcher of matchers) {
        const original = properties(matcher as Term, dataset);
        const subject = agentSubject(agent);
        const selector = subject.kind === "client" ? `${ACP}client` : `${ACP}agent`;
        const principal =
          "id" in agent
            ? agent.id
            : `${ACP}${agent.type === "public" ? "PublicAgent" : "AuthenticatedAgent"}`;
        let next: Term = matcher as Term;
        if (original.values(selector).has(principal)) {
          const split = clone(matcher as Term, dataset, dataset, []);
          split.values(selector).delete(principal);
          // Removing the last client must not leave its activation-only
          // PublicAgent behind as an unconditional public authorization.
          if (subject.kind === "client" && !split.values(selector).size)
            split.values(`${ACP}agent`).clear();
          made.push(split as Term);
          next = split as Term;
        }
        // An emptied matcher never matches, whether this edit emptied it or it was stored so.
        if (emptied(properties(next, dataset))) {
          if (name === "allOf") never = true;
          continue;
        }
        copy.terms(ACP + name).add(next);
        kept++;
      }
      if (name === "anyOf" && matchers.length && !kept) never = true;
    }
    if (never) detached.push(...made);
    else
      for (const node of made.slice(1)) if (emptied(properties(node, dataset))) detached.push(node);
    return never ? undefined : (copy as Term);
  }
  for (const root of roots(dataset)) {
    const node = properties(root as Term, dataset);
    const target = node.iris(`${ACP}resource`)[0] ?? resource;
    if (!ownAcpTarget(target, resource, url, implementation)) continue;
    for (const name of ["access", ...(members ? ["memberAccess"] : [])])
      for (const policy of [...node.nodes(ACP + name)]) {
        const next = withoutAgent(policy as Term);
        if (next === policy) continue;
        node.terms(ACP + name).delete(policy as Term);
        detached.push(policy as Term);
        if (next) node.terms(ACP + name).add(next);
      }
    for (const name of ["accessControl", ...(members ? ["memberAccessControl"] : [])])
      for (const control of [...node.nodes(ACP + name)]) {
        const policies = properties(control as Term, dataset).nodes(`${ACP}apply`);
        const next = policies.map((policy) => withoutAgent(policy as Term));
        if (next.every((policy, index) => policy === policies[index])) continue;
        const split = clone(control as Term, dataset, dataset, [`${ACP}apply`]);
        for (const policy of next) if (policy) split.terms(`${ACP}apply`).add(policy);
        node.terms(ACP + name).delete(control as Term);
        detached.push(
          control as Term,
          ...policies.filter((policy, index) => next[index] !== policy).map((p) => p as Term),
        );
        // A control left with no policy grants nothing; drop it rather than leave it inert.
        if (split.terms(`${ACP}apply`).size) node.terms(ACP + name).add(split as Term);
        else detached.push(split as Term);
      }
  }
  dropDetachedAcp(dataset, detached);
}
/**
 * Unlink, from this resource's controls, every allow policy that can match nobody: one with no
 * matcher, or whose matchers name no one. Such a policy grants nothing, so removing it changes
 * no access, but a strict verifier refuses a document that holds one. `members` also covers the
 * member controls. Returns whether anything changed. The unlinked blank nodes go whole, with every
 * blank node only they reach.
 */
export function dropInertAcp(
  dataset: Store,
  resource: string,
  url: string,
  implementation: PodImplementation,
  members = false,
): boolean {
  const detached: Term[] = [];
  const inert = (policy: Term) =>
    !policySubjects(new Policy(policy, dataset, DataFactory), implementation).length;
  for (const root of roots(dataset)) {
    const node = properties(root as Term, dataset);
    const target = node.iris(`${ACP}resource`)[0] ?? resource;
    if (!ownAcpTarget(target, resource, url, implementation)) continue;
    for (const name of ["access", ...(members ? ["memberAccess"] : [])])
      for (const policy of node.nodes(ACP + name))
        if (inert(policy as Term)) {
          node.terms(ACP + name).delete(policy as Term);
          detached.push(policy as Term);
        }
    for (const name of ["accessControl", ...(members ? ["memberAccessControl"] : [])])
      for (const control of node.nodes(ACP + name)) {
        const applied = properties(control as Term, dataset);
        for (const policy of applied.nodes(`${ACP}apply`))
          if (inert(policy as Term)) {
            applied.terms(`${ACP}apply`).delete(policy as Term);
            detached.push(policy as Term);
          }
        if (!applied.terms(`${ACP}apply`).size) {
          node.terms(ACP + name).delete(control as Term);
          detached.push(control as Term);
        }
      }
  }
  dropDetachedAcp(dataset, detached);
  return detached.length > 0;
}
/**
 * Choose the subject that anchors this resource's controls. ESS resolves an ACR by its canonical
 * URL, so ESS controls must live on that IRI: reuse it when it is unused or already this
 * resource's root (incoming annotations do not change that), and refuse any other occupant before
 * writing rather than attaching grants to a node ESS would never read. Other dialects use a fresh
 * blank root.
 */
function acpResourceRoot(
  dataset: Store,
  resource: string,
  url: string,
  implementation: PodImplementation,
): Properties {
  if (implementation !== "ess") return properties(DataFactory.blankNode(), dataset);
  const candidate = DataFactory.namedNode(url);
  const unused = !dataset.match(null, null, candidate).size && !dataset.match(candidate).size;
  // Only non-ACP statements (annotations) may point at a reused root; an ACP reference would mean
  // the node is also a control, policy or matcher, whose meaning a root's controls must not change.
  const acpReferenced = [...dataset.match(null, null, candidate)].some((quad) =>
    quad.predicate.value.startsWith(ACP),
  );
  const ownRoot =
    !acpReferenced &&
    roots(dataset).some(
      (root) =>
        root.equals(candidate) &&
        (properties(root as Term, dataset).iris(`${ACP}resource`)[0] ?? resource) === resource,
    );
  if (unused || ownRoot) return properties(candidate, dataset);
  throw roleError(
    "unsupported",
    url,
    "The access control resource's canonical subject is used by other statements, so ESS would not read new grants written elsewhere",
  );
}
/**
 * Write the unconditional subset using the trusted dialect's modes and management. `members`
 * also applies each control to the folder's members; `"only"` applies it to the members alone
 * (CSS dialect only: ESS own-ACR management has no members-only form).
 */
export function appendAcp(
  dataset: Store,
  resource: string,
  url: string,
  rows: Iterable<{ agent: AgentRef; modes: Set<Mode> }>,
  implementation: PodImplementation,
  members: boolean | "only" = false,
): void {
  if (members === "only" && implementation === "ess")
    throw roleError("unsupported", url, "ESS management has no members-only form");
  const entries = [...rows];
  // With nothing to add, an existing root for this resource already anchors the document; a
  // further blank root would be an empty orphan added on every such write. ESS always resolves
  // (or refuses) its canonical root, which is never a fresh node.
  const anchored =
    implementation !== "ess" &&
    roots(dataset).some((existing) =>
      properties(existing as Term, dataset)
        .iris(`${ACP}resource`)
        .includes(resource),
    );
  if (entries.length || !anchored) {
    const root = acpResourceRoot(dataset, resource, url, implementation);
    root.add(`${RDF}type`, `${ACP}AccessControlResource`);
    root.add(`${ACP}resource`, resource);
    appendAcpRows(dataset, root, entries, url, implementation, members);
  }
  pruneAcp(dataset);
}
function appendAcpRows(
  dataset: Store,
  root: Properties,
  rows: { agent: AgentRef; modes: Set<Mode> }[],
  url: string,
  implementation: PodImplementation,
  members: boolean | "only",
): void {
  const vocabulary = implementation === "ess" ? ACP : ACL;
  for (const row of rows) {
    const matcher = properties(DataFactory.blankNode(), dataset);
    const subject = agentSubject(row.agent);
    if (subject.kind === "client") {
      matcher.add(`${ACP}client`, subject.clientId);
      if (implementation === "ess") matcher.add(`${ACP}agent`, `${ACP}PublicAgent`);
    } else if (subject.kind === "agent") matcher.add(`${ACP}agent`, subject.webId);
    else if (subject.kind === "public" || subject.kind === "authenticated")
      matcher.add(
        `${ACP}agent`,
        `${ACP}${subject.kind === "public" ? "PublicAgent" : "AuthenticatedAgent"}`,
      );
    else throw roleError("unsupported", url, "ACP groups require a membership snapshot");
    const policy = properties(DataFactory.blankNode(), dataset);
    policy.terms(`${ACP}allOf`).add(matcher as Term);
    const control = properties(DataFactory.blankNode(), dataset);
    control.terms(`${ACP}apply`).add(policy as Term);
    if (members !== "only") root.terms(`${ACP}accessControl`).add(control as Term);
    if (members) root.terms(`${ACP}memberAccessControl`).add(control as Term);
    const resourceModes = new Set(row.modes);
    if (implementation === "ess") resourceModes.delete("control");
    for (const mode of resourceModes)
      policy.add(`${ACP}allow`, modeIri(mode).replace(ACL, vocabulary));
    if (row.modes.has("control") && implementation === "ess") {
      const management = properties(DataFactory.blankNode(), dataset);
      management.terms(`${ACP}allOf`).add(matcher as Term);
      management.add(`${ACP}allow`, `${vocabulary}Read`);
      management.add(`${ACP}allow`, `${vocabulary}Write`);
      root.terms(`${ACP}access`).add(management as Term);
    }
  }
}
/**
 * Detached policy/matcher RDF must not acquire meaning on a later read. Keep annotations, and
 * retain semantic nodes still shared by member/other controls.
 */
export function pruneAcp(dataset: Store): void {
  const reachable = new Set<string>();
  const visit = (term: Term) => {
    const key = JSON.stringify([term.termType, term.value]);
    if (reachable.has(key)) return;
    reachable.add(key);
    for (const name of [
      "accessControl",
      "memberAccessControl",
      "access",
      "memberAccess",
      "apply",
      "allOf",
      "anyOf",
      "noneOf",
    ])
      for (const child of properties(term, dataset).nodes(ACP + name)) visit(child as Term);
  };
  for (const acr of roots(dataset)) visit(acr as Term);
  for (const q of [...dataset]) {
    if (!q.predicate.value.startsWith(ACP)) continue;
    if (reachable.has(JSON.stringify([q.subject.termType, q.subject.value]))) continue;
    properties(q.subject, dataset).terms(q.predicate.value).clear();
  }
}
/**
 * Prune `agent`'s copied rules in a WAC document. A rule the roles layer copied
 * (`materializedFrom`) only from documents in `sources` keeps the agent while every mode it gives
 * is still granted by what the resource would inherit with no document of its own (`inherited`).
 * The markers only say where a copy came from: a folder ACL added since cuts those documents off,
 * so they never decide what is still granted. Otherwise the agent is taken off the rule, and the
 * modes still granted are given back in a narrowed copy of the rule (same scopes and markers).
 * Other principals on a rule keep it; a rule left with no principal is removed whole. Rules the
 * agent holds directly, copies naming a document not in `sources`, and rules that do not apply to
 * `resource` are left alone. Returns whether anything changed.
 */
export function pruneCopiedPrincipal(
  dataset: Store,
  resource: string,
  agent: AgentRef,
  sources: ReadonlySet<string>,
  inherited: ReadonlySet<Mode>,
): boolean {
  const [selector, principal] = wacPrincipal(agent);
  let changed = false;
  for (const auth of [...new AclResource(dataset, DataFactory).authorizations]) {
    const rule = properties(auth as Term, dataset);
    // Only rules that apply here: a document may hold rules for other targets or with none.
    if (![`${ACL}accessTo`, `${ACL}default`].some((scope) => rule.iris(scope).includes(resource)))
      continue;
    // A copy of a copy names every document it came from; all must be known sources.
    const from = rule.iris(MATERIALIZED_FROM);
    if (!from.length || !from.every((origin) => sources.has(origin))) continue;
    if (!rule.values(ACL + selector).has(principal)) continue;
    const granted = readModes([...inherited].map(modeIri));
    const modes = readModes(rule.iris(`${ACL}mode`));
    if ([...modes].every((mode) => granted.has(mode))) continue;
    const kept = [...modes].filter((mode) => granted.has(mode));
    if (kept.length) {
      const narrowed = clone(auth as Term, dataset, dataset, [
        `${ACL}agent`,
        `${ACL}agentGroup`,
        `${ACL}agentClass`,
        `${ACL}mode`,
      ]);
      narrowed.add(ACL + selector, principal);
      for (const mode of kept) narrowed.add(`${ACL}mode`, modeIri(mode));
    }
    rule.values(ACL + selector).delete(principal);
    changed = true;
    if (["agent", "agentGroup", "agentClass"].some((name) => rule.terms(ACL + name).size > 0))
      continue;
    for (const predicate of new Set(
      [...dataset.match(auth as unknown as BlankNode)].map((q) => q.predicate.value),
    ))
      rule.terms(predicate).clear();
  }
  return changed;
}
