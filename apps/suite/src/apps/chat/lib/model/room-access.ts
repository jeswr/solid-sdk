// AUTHORED-BY Claude Opus 5.6
/**
 * Who a room's folders let in, on servers that use Access Control Policy (ACP) rather than Web
 * Access Control (WAC). Chat states its rules once, as WAC (`buildRoomAcl`); here the same three
 * rules are said in ACP. An ACP server ignores WAC rules without a word, so writing those there
 * leaves everyone but the pod's owner outside.
 */
import { readAcp } from "@jeswr/pod-access";
import type { DatasetCore } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import {
  AccessControl,
  AccessControlResource,
  AclResource,
  Authorization,
  Matcher,
  Policy,
} from "@solid/object";
import { DataFactory, Store } from "n3";
import { NS } from "./rdf";
import { ChatModelError } from "./validation";

const ACP = "http://www.w3.org/ns/solid/acp#";
/** The rules Chat owns in a room's or member folder's access document. Others are the owner's. */
const MANAGED_RULES = ["owner", "members", "writer"] as const;
const ATTACHES = new Set([`${ACP}accessControl`, `${ACP}memberAccessControl`]);
const policyIri = (document: string, name: string) => `${document}#${name}`;
const matcherIri = (document: string, name: string) => `${document}#${name}-matcher`;
const controlIri = (document: string, name: string) => `${document}#${name}-control`;

export type AccessModel = "wac" | "acp";
/** What a pod's root says, kept per connection. A failure to ask is not. */
const known = new WeakMap<typeof globalThis.fetch, Map<string, AccessModel>>();

/** Every policy, whatever the document calls the resource it is attached to. */
class AcpRules extends AclResource {
  get policies(): Iterable<Policy> {
    return this.subjectsOf(`${ACP}allow`, Policy);
  }
}

/** The access model the pod's own root rules are written in. */
function modelOf(rules: DatasetCore): AccessModel {
  const policies = [...new AcpRules(rules, DataFactory).policies];
  if (!policies.length) return "wac";
  // Community Solid Server grants `acl:` modes. A dialect with others would ignore ours.
  if (policies.some(({ allow }) => [...allow].some((mode) => !mode.startsWith(NS.ACL))))
    throw new ChatModelError("access-unsupported");
  return "acp";
}

/**
 * Which rules the server follows, given the access document it advertises for a folder. One named
 * `.acl` is WAC's own convention, so nothing more is asked. Otherwise the rules at the pod's root
 * decide, which `readRoot` reads: the server wrote those itself, while a folder's own may be ones
 * Chat once wrote in the wrong model.
 */
export async function accessModel(
  fetch: typeof globalThis.fetch,
  base: string,
  document: string,
  readRoot: () => Promise<{ dataset: DatasetCore } | undefined>,
): Promise<AccessModel> {
  if (new URL(document).pathname.endsWith(".acl")) return "wac";
  const models = known.get(fetch) ?? new Map<string, AccessModel>();
  known.set(fetch, models);
  const settled = models.get(base);
  if (settled) return settled;
  const root = await readRoot();
  // No rules at the root says nothing for certain, so it is asked again next time.
  if (!root) return "wac";
  const model = modelOf(root.dataset);
  models.set(base, model);
  return model;
}

/** The rules of `buildRoomAcl`, for the ACP document `document` of `container`. */
function acpRules(container: string, document: string, rules: Store): Store {
  const dataset = new Store();
  const root = new AccessControlResource(document, dataset, DataFactory);
  root.type.add(`${ACP}AccessControlResource`);
  root.resource = container;
  for (const name of MANAGED_RULES) {
    const rule = new Authorization(policyIri(document, name), rules, DataFactory);
    if (!rule.agent.size) continue;
    const matcher = new Matcher(matcherIri(document, name), dataset, DataFactory);
    matcher.type.add(`${ACP}Matcher`);
    for (const agent of rule.agent) matcher.agent.add(agent);
    const policy = new Policy(policyIri(document, name), dataset, DataFactory);
    policy.type.add(`${ACP}Policy`);
    policy.allOf.add(matcher);
    for (const mode of rule.mode) policy.allow.add(mode);
    const control = new AccessControl(controlIri(document, name), dataset, DataFactory);
    control.type.add(`${ACP}AccessControl`);
    control.apply.add(policy);
    // Each rule covers the folder and everything in it (`acl:accessTo` with `acl:default`).
    root.accessControl.add(control);
    root.memberAccessControl.add(control);
  }
  return dataset;
}

/** `rules` (from `buildRoomAcl`) as the server's own model says them. */
export const rulesFor = (
  model: AccessModel,
  container: string,
  document: string,
  rules: Store,
): Store => (model === "acp" ? acpRules(container, document, rules) : rules);

/**
 * Whether Chat owns a statement of an access document: it is about one of Chat's rules, or it
 * attaches one to the folder. Every other statement was made by the pod's owner and is kept, one
 * that only refers to a rule of Chat's included: a condition taken out of a rule would widen it.
 */
export function managedStatement(
  document: string,
): (quad: {
  subject: { value: string };
  predicate: { value: string };
  object: { value: string };
}) => boolean {
  const controls = new Set(MANAGED_RULES.map((name) => controlIri(document, name)));
  const owned = new Set([
    ...controls,
    ...MANAGED_RULES.flatMap((name) => [policyIri(document, name), matcherIri(document, name)]),
  ]);
  return ({ subject, predicate, object }) =>
    owned.has(subject.value) || (ATTACHES.has(predicate.value) && controls.has(object.value));
}

/** Everyone Chat's own rules in an access document name, in either model. Only the owner writes one. */
export function namedPeople(document: string, dataset: DatasetCore): Set<string> {
  return new Set(
    MANAGED_RULES.flatMap((name) => [
      ...new Authorization(policyIri(document, name), dataset, DataFactory).agent,
      ...new Matcher(matcherIri(document, name), dataset, DataFactory).agent,
    ]),
  );
}
/** The people Chat's `#writer` rule names, in either model. */
export function writers(document: string, dataset: DatasetCore): Set<string> {
  return new Set([
    ...new Authorization(policyIri(document, "writer"), dataset, DataFactory).agent,
    ...new Matcher(matcherIri(document, "writer"), dataset, DataFactory).agent,
  ]);
}

/** Every subject with an `acl:mode` is a rule, whether or not it is typed `acl:Authorization`. */
class AclRules extends AclResource {
  get rules(): Iterable<Authorization> {
    return this.subjectsOf(`${NS.ACL}mode`, Authorization);
  }
}

/** Who an ACP document lets in, and to what: `undefined` when it holds rules that cannot be read. */
function acpGrants(container: string, document: string, dataset: DatasetCore, owner: string) {
  // Community Solid Server applies a policy that says only whom it leaves out to nobody. Chat
  // writes into a folder it did not make only when no reading of its rules lets others write.
  for (const { allOf, anyOf } of new AcpRules(dataset, DataFactory).policies)
    if (!allOf.size && !anyOf.size) return undefined;
  try {
    return readAcp(dataset, container, document, "css").grants.map((grant) => ({
      ...grant,
      // Everyone in a clause must match at once: one that names the owner lets in no one else.
      others: grant.who.filter(
        (clause) => !clause.some((subject) => subject.kind === "agent" && subject.webId === owner),
      ),
    }));
  } catch {
    return undefined;
  }
}

/** Whether an existing access document lets anyone but `owner` do more than read. */
export function letsOthersWrite(
  model: AccessModel,
  container: string,
  document: string,
  dataset: DatasetCore,
  owner: string,
): boolean {
  if (model === "acp") {
    const grants = acpGrants(container, document, dataset, owner);
    // Rules that cannot be read could say anything.
    return (
      !grants ||
      grants.some(({ modes, others }) => others.length > 0 && [...modes].some((m) => m !== "read"))
    );
  }
  for (const rule of new AclRules(dataset, DataFactory).rules)
    if (
      [...rule.mode].some((mode) => mode !== `${NS.ACL}Read`) &&
      ([...rule.agent].some((agent) => agent !== owner) ||
        rule.agentClass.size > 0 ||
        rule.agentGroup !== undefined)
    )
      return true;
  return false;
}

/** The access rules of one folder, as they were read or written. */
export interface FolderRules {
  folder: string;
  document: string;
  dataset: DatasetCore;
}
/** Somebody who gets into a room by a rule Chat does not own, and the folder that rule is on. */
export interface Opening {
  folder: string;
  /** `group` names one Chat does not look into; `unclear` is a rule Chat cannot read. */
  to: "anyone" | "signed-in" | "group" | "unclear" | "people";
  /** Who, when `to` is `people`. */
  people: string[];
}
const opening = (folder: string, to: Opening["to"], people: string[] = []): Opening => ({
  folder,
  to,
  people,
});

/**
 * Whom a folder's WAC rules let in, among the people `counts` picks and those no rule names.
 * Chat's own rules name members only, so they never count once they match the member list.
 */
export function wacOpenings(
  { folder, dataset }: FolderRules,
  counts: (person: string) => boolean,
): Opening[] {
  const rules = [...new AclRules(dataset, DataFactory).rules];
  const classes = new Set(rules.flatMap(({ agentClass }) => [...agentClass]));
  if (classes.has(`${NS.FOAF}Agent`)) return [opening(folder, "anyone")];
  if (classes.has(`${NS.ACL}AuthenticatedAgent`)) return [opening(folder, "signed-in")];
  const people = [...new Set(rules.flatMap(({ agent }) => [...agent]))].filter(counts);
  return [
    ...(classes.size ? [opening(folder, "unclear")] : []),
    ...(rules.some(({ agentGroup }) => agentGroup !== undefined) ? [opening(folder, "group")] : []),
    ...(people.length ? [opening(folder, "people", people)] : []),
  ];
}

/** Everything a node of an ACP document may say that Community Solid Server follows. */
const ACP_TERMS = new Set(
  [
    ...["resource", "accessControl", "memberAccessControl", "apply", "allow", "deny"],
    ...["allOf", "anyOf", "noneOf", "agent", "client", "issuer", "vc"],
  ].map((term) => ACP + term),
);
class AcpRoot extends AccessControlResource {
  /** Everything the rules are for; only one makes sense. */
  get resources(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${ACP}resource`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
/** Every node that attaches rules to something, typed or not. */
class AcpRoots extends AclResource {
  get roots(): AcpRoot[] {
    const roots = [...ATTACHES].flatMap((term) => [...this.subjectsOf(term, AcpRoot)]);
    return [...new Map(roots.map((root) => [`${root.termType} ${root.value}`, root])).values()];
  }
}
/** Someone asking: their WebID, or nobody in particular who is or isn't signed in. */
interface Asker {
  person?: string;
  signedIn: boolean;
}
/**
 * Whether a matcher takes `asker`. Which app and provider they come with is up to them, so a
 * condition on those `may` be met but never surely is. The server knows of no credentials, owners
 * or creators, so conditions on them are never met.
 */
function matches(matcher: Matcher, { person, signedIn }: Asker, may: boolean): boolean {
  const { agent, client, issuer, vc } = matcher;
  if (!agent.size && !client.size && !issuer.size) return false;
  return (
    !vc.size &&
    (!agent.size ||
      agent.has(`${ACP}PublicAgent`) ||
      (signedIn && agent.has(`${ACP}AuthenticatedAgent`)) ||
      (person !== undefined && agent.has(person))) &&
    (!client.size || client.has(`${ACP}PublicClient`) || (may && signedIn)) &&
    (!issuer.size || (may && signedIn))
  );
}
/** Whether a policy applies to `asker`: possibly (`may`), or whatever app they use. */
function applies({ allOf, anyOf, noneOf }: Policy, asker: Asker, may: boolean): boolean {
  // As the server has it, a policy that says only whom it leaves out applies to nobody.
  if (!allOf.size && !anyOf.size) return false;
  return (
    [...allOf].every((matcher) => matches(matcher, asker, may)) &&
    (!anyOf.size || [...anyOf].some((matcher) => matches(matcher, asker, may))) &&
    ![...noneOf].some((matcher) => matches(matcher, asker, !may))
  );
}
/** The policies a folder's ACP document applies: to what is in the folder, or to it as well. */
function policiesOf({ folder, dataset }: FolderRules, itself: boolean, may: boolean) {
  return new AcpRoots(dataset, DataFactory).roots.flatMap((root) => {
    const own = root.resources.size === 1 && root.resources.has(folder);
    // Rules placed on something else: they may let someone in, and never surely keep them out.
    if (!own && !may) return [];
    const controls = [...root.memberAccessControl, ...(itself || !own ? root.accessControl : [])];
    return controls.flatMap(({ apply }) => [...apply]);
  });
}
/**
 * Whom ACP rules let into a folder and what is in it, among the people `counts` picks and those
 * no rule names. `above` are the folders it is in, whose rules for what they hold all reach it;
 * `own` are its own rules, absent for a folder still to be made. A mode that any of these rules
 * surely denies someone is not theirs, wherever it is granted.
 */
export function acpOpenings(
  above: readonly FolderRules[],
  own: FolderRules | undefined,
  counts: (person: string) => boolean,
): Opening[] {
  const chain = above.map((rules) => ({ rules, itself: false }));
  if (own) chain.push({ rules: own, itself: true });
  // What reaches the folder's contents is a part of what reaches the folder, so is not enough to
  // keep someone out of both.
  const denying = chain.flatMap(({ rules }) => policiesOf(rules, false, false));
  const allowed = (granting: readonly Policy[], asker: Asker): boolean => {
    const denied = new Set(
      denying.filter((policy) => applies(policy, asker, false)).flatMap(({ deny }) => [...deny]),
    );
    return granting.some(
      (policy) =>
        applies(policy, asker, true) && [...policy.allow].some((mode) => !denied.has(mode)),
    );
  };
  return chain.flatMap(({ rules, itself }) => {
    const { folder, dataset } = rules;
    if (
      [...dataset].some(
        ({ predicate }) => predicate.value.startsWith(ACP) && !ACP_TERMS.has(predicate.value),
      )
    )
      return [opening(folder, "unclear")];
    const granting = policiesOf(rules, itself, true).filter(({ allow }) => allow.size > 0);
    if (allowed(granting, { signedIn: false })) return [opening(folder, "anyone")];
    if (allowed(granting, { signedIn: true })) return [opening(folder, "signed-in")];
    const named = new Set(
      granting.flatMap(({ allOf, anyOf }) =>
        [...allOf, ...anyOf].flatMap(({ agent }) =>
          [...agent].filter((person) => !person.startsWith(ACP)),
        ),
      ),
    );
    const people = [...named].filter(
      (person) => counts(person) && allowed(granting, { person, signedIn: true }),
    );
    return people.length ? [opening(folder, "people", people)] : [];
  });
}

/**
 * The people a folder's old rules name as members, when an ACP document still holds rules Chat
 * wrote in WAC's terms, which its server ignores. Undefined when it holds none.
 */
export function wacMembers({ document, dataset }: FolderRules): Set<string> | undefined {
  const [owner, members] = ["owner", "members"].map(
    (name) => new Authorization(policyIri(document, name), dataset, DataFactory),
  ) as [Authorization, Authorization];
  return owner.mode.size ? new Set([...owner.agent, ...members.agent]) : undefined;
}
