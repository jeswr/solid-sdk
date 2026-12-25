// AUTHORED-BY Claude Opus 5.6
// Random access control resources, read as a PodSpaces source and planned for Web Access Control,
// against a small evaluator of its own that gives every doubt to the stricter answer. Whatever the
// reader grants, that evaluator grants too.
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { acrUrl, COLLEAGUE, FILE, FRIEND, OWNER, ROOT } from "../test/ess-documents.js";
import { scopePolicy } from "./policy.js";
import { ACL, ACP, RDF } from "./rdf.js";
import { readAcp } from "./systems/acp.js";
import { translatePolicy } from "./translation.js";
import type { EffectivePolicy, Grant, Mode, Subject } from "./types.js";

type Triple = [subject: string, predicate: string, object: string];
interface Caller {
  agent?: string;
  client?: string;
}
const APP = "https://app.example/id";
const callers: Caller[] = [undefined, OWNER, FRIEND, COLLEAGUE].flatMap((agent) =>
  [undefined, APP].map((client) => ({ ...(agent && { agent }), ...(client && { client }) })),
);
const ACR = acrUrl(FILE);
const FAR = `${ROOT}rules.ttl`;
const scopes = ["resource", "members"] as const;

/** The same sequence on every run (mulberry32). */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (p: number) => next() < p;
  const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] as T;
  const some = <T>(items: readonly T[], p: number) => items.filter(() => chance(p));
  return { chance, pick, some };
}

/** Rules as they could be, and which part of them the ACR's own document holds. */
function rules(seed: number): { all: Triple[]; here: Triple[] } {
  const { chance, pick, some } = random(seed);
  const all: Triple[] = [];
  const names = (kind: string, count: number) =>
    Array.from({ length: count }, (_, i) =>
      chance(0.04) ? `${FAR}#${kind}${i}` : chance(0.1) ? `_:${kind}${i}` : `${ACR}#${kind}${i}`,
    );
  const matchers = names("matcher", 4);
  const policies = names("policy", 3);
  const controls = names("control", 3);
  const add = (subject: string, name: string, objects: string[]) => {
    for (const object of objects) all.push([subject, ACP + name, object]);
  };
  for (const matcher of matchers) {
    const roles = ["PublicAgent", "AuthenticatedAgent", "OwnerAgent", "CreatorAgent"];
    if (chance(0.9))
      add(matcher, "agent", [pick([OWNER, FRIEND, COLLEAGUE, ...roles.map((role) => ACP + role)])]);
    if (chance(0.1)) add(matcher, "agent", [FRIEND]);
    if (chance(0.2)) add(matcher, "client", [pick([APP, `${ACP}PublicClient`])]);
    if (chance(0.05)) add(matcher, "issuer", ["https://login.example/"]);
    if (chance(0.05)) add(matcher, "vc", ["https://vc.example/Member"]);
  }
  const modes = ["Read", "Append", "Write", "Control"].map((name) => ACL + name);
  for (const policy of policies) {
    if (chance(0.8)) add(policy, "allow", some([...modes, `${ACP}Read`], 0.5));
    if (chance(0.4)) add(policy, "deny", some([...modes, `${ACP}Write`], 0.4));
    if (chance(0.3)) add(policy, "allOf", some(matchers, 0.3));
    if (chance(0.8)) add(policy, "anyOf", some(matchers, 0.4));
    if (chance(0.2)) add(policy, "noneOf", [pick(matchers)]);
  }
  for (const control of controls) {
    add(control, "apply", some(policies, 0.5));
    if (chance(0.2)) add(control, "access", [pick(policies)]);
  }
  const attach = (root: string) => {
    add(root, "accessControl", some(controls, 0.5));
    add(root, "memberAccessControl", some(controls, 0.3));
    if (chance(0.1)) add(root, "memberAccess", [pick(policies)]);
    if (chance(0.1)) add(root, "accessMembers", [pick(policies)]);
  };
  if (chance(0.95)) attach(ACR);
  if (chance(0.3)) all.push([ACR, `${RDF}type`, `${ACP}AccessControlResource`]);
  if (chance(0.3)) add(ACR, "resource", [FILE]);
  if (chance(0.08)) {
    const other = pick([`${ACR}#other`, "_:other", FILE]);
    if (chance(0.7)) attach(other);
    if (chance(0.5)) all.push([other, `${RDF}type`, `${ACP}AccessControlResource`]);
    if (chance(0.3)) add(other, "resource", [pick([FILE, ROOT])]);
  }
  const here = all.filter(([subject]) => !subject.startsWith(FAR) || chance(0.5));
  return { all, here };
}

/** What the strictest server that follows Inrupt's documentation would allow. */
function strictest(all: Triple[], caller: Caller, scope: (typeof scopes)[number]): Set<Mode> {
  const of = (subject: string, name: string) =>
    all.filter(([s, p]) => s === subject && p === ACP + name).map(([, , object]) => object);
  /** `sure`: only what certainly matches. Otherwise also what might. */
  const matches = (matcher: string, sure: boolean): boolean => {
    const [agents, clients, issuers, vcs] = ["agent", "client", "issuer", "vc"].map((name) =>
      of(matcher, name),
    ) as [string[], string[], string[], string[]];
    if (agents.length + clients.length + issuers.length + vcs.length === 0) return false;
    if (sure && (!agents.length || issuers.length || vcs.length)) return false;
    if (sure && clients.length && !caller.agent) return false;
    const is = (agent: string) =>
      agent === `${ACP}PublicAgent` ||
      (caller.agent !== undefined &&
        (agent === caller.agent ||
          agent === `${ACP}AuthenticatedAgent` ||
          (agent === `${ACP}OwnerAgent` && caller.agent === OWNER) ||
          (agent === `${ACP}CreatorAgent` && caller.agent === FRIEND)));
    return (
      (!agents.length || agents.some(is)) &&
      (!clients.length ||
        clients.some((client) => client === `${ACP}PublicClient` || client === caller.client))
    );
  };
  const applies = (policy: string, sure: boolean) => {
    const [every, any, none] = ["allOf", "anyOf", "noneOf"].map((name) => of(policy, name)) as [
      string[],
      string[],
      string[],
    ];
    return (
      every.length + any.length > 0 &&
      every.every((matcher) => matches(matcher, sure)) &&
      (!any.length || any.some((matcher) => matches(matcher, sure))) &&
      !none.some((matcher) => matches(matcher, !sure))
    );
  };
  /** Rules on any node that might be an ACR restrict. Only the ACR opens, at its own address. */
  const attached = (roots: string[], names: string[]) =>
    roots.flatMap((root) => names.flatMap((name) => of(root, name)));
  const anywhere = [...new Set(all.map(([subject]) => subject))].filter(
    (subject) => !of(subject, "resource").some((resource) => resource !== FILE),
  );
  const modesOf = (policies: string[], field: string, sure: boolean) =>
    new Set(
      policies
        .filter((policy) => applies(policy, sure))
        .flatMap((policy) => of(policy, field))
        .filter((mode) => !sure || mode.startsWith(ACL))
        .map((mode) => mode.replace(ACP, ACL)),
    );
  const link = scope === "resource" ? "accessControl" : "memberAccessControl";
  const direct = scope === "resource" ? [] : ["memberAccess"];
  const older = scope === "resource" ? [] : ["accessMembers"];
  const policies = (roots: string[], name: string) =>
    attached(roots, [link]).flatMap((control) => of(control, name));
  const isAcr = (subject: string) =>
    all.some(
      ([s, p, o]) =>
        s === subject && (p === `${ACP}resource` || o === `${ACP}AccessControlResource`),
    );
  // Without a word at that address, whatever else says to be the ACR.
  const acr = all.some(([subject]) => subject === ACR) ? [ACR] : anywhere.filter(isAcr);
  const allowed = modesOf(policies(acr, "apply"), "allow", true);
  const denied = modesOf(policies(anywhere, "apply"), "deny", false);
  const rulesAllowed = modesOf(
    [...policies(acr, "access"), ...attached(acr, direct)],
    "allow",
    true,
  );
  const rulesDenied = modesOf(
    [...policies(anywhere, "access"), ...attached(anywhere, [...direct, ...older])],
    "deny",
    false,
  );
  const result = new Set<Mode>();
  const has = (name: string) => allowed.has(ACL + name) && !denied.has(ACL + name);
  if (has("Read")) result.add("read");
  if (has("Write")) result.add("write");
  if (
    (has("Append") || (has("Write") && !denied.has(`${ACL}Append`))) &&
    !denied.has(`${ACL}Write`)
  )
    result.add("append");
  if (
    ["Read", "Write"].every((name) => rulesAllowed.has(ACL + name) && !rulesDenied.has(ACL + name))
  )
    result.add("control");
  return result;
}

/** What a policy of ours says this caller may do. */
function granted(policy: EffectivePolicy, caller: Caller): Set<Mode> {
  const is = (subject: Subject): boolean => {
    if (subject.kind === "public") return true;
    if (subject.kind === "authenticated") return caller.agent !== undefined;
    if (subject.kind === "agent") return caller.agent === subject.webId;
    if (subject.kind === "owner") return caller.agent === OWNER;
    if (subject.kind === "creator") return caller.agent === FRIEND;
    if (subject.kind === "client") return caller.client === subject.clientId;
    throw new Error(`A condition nobody can check was granted: ${subject.kind}`);
  };
  const modes = (list: Grant[], every: (subject: Subject) => boolean) =>
    new Set(
      list
        .filter((rule) => rule.who.some((clause) => clause.every(every)) && !rule.except.some(is))
        .flatMap((rule) => [...rule.modes]),
    );
  // A denial under a condition nobody can check counts.
  const denied = modes(
    policy.denials,
    (subject) => subject.kind === "issuer" || subject.kind === "vc" || is(subject),
  );
  return modes(policy.grants, is).difference(denied);
}

it("never grants more than the strictest server would, for thousands of random rules", {
  timeout: 60_000,
}, () => {
  const term = (value: string) =>
    value.startsWith("_:") ? DataFactory.blankNode(value.slice(2)) : DataFactory.namedNode(value);
  const wider: object[] = [];
  let read = 0;
  let opened = 0;
  let restricted = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const { all, here } = rules(seed);
    const dataset = new Store(
      here.map(([s, p, o]) => DataFactory.quad(term(s), DataFactory.namedNode(p), term(o))),
    );
    let policy: EffectivePolicy;
    try {
      policy = readAcp(dataset, FILE, ACR, "ess");
    } catch {
      continue; // Refused: nobody but the new owner gets anything.
    }
    read++;
    for (const scope of scopes) {
      const source = scopePolicy(policy, scope);
      const { policy: planned } = translatePolicy(source, "wac", {
        resourceUrl: FILE,
        sourceOwner: OWNER,
        targetOwner: "https://new.example/#me",
        groups: new Map(),
      });
      for (const caller of callers) {
        const may = strictest(all, caller, scope);
        const says = granted(source, caller);
        const does = granted(planned, caller);
        for (const mode of [...says, ...does])
          if (!may.has(mode)) wider.push({ seed, scope, caller, mode });
        if (does.size) opened++;
        if (source.denials.length && says.size) restricted++;
      }
    }
  }
  expect(wider).toEqual([]);
  // The rules are ordinary enough to say something.
  expect(read).toBeGreaterThan(1000);
  expect(opened).toBeGreaterThan(1000);
  expect(restricted).toBeGreaterThan(300);
});
