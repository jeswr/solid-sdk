// AUTHORED-BY Claude Opus 5.6
/**
 * Who a room's folders let in, on servers that use Access Control Policy (ACP) rather than Web
 * Access Control (WAC). Chat states its rules once, as WAC (`buildRoomAcl`); here the same three
 * rules are said in ACP. An ACP server ignores WAC rules without a word, so writing those there
 * leaves everyone but the pod's owner outside.
 */
import { readAcp } from "@jeswr/pod-access";
import type { DatasetCore } from "@rdfjs/types";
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
  const model = root ? modelOf(root.dataset) : "wac";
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
 * attaches one. Every other statement was made by the pod's owner and is kept.
 */
export function managedStatement(
  document: string,
): (quad: { subject: { value: string }; object: { value: string } }) => boolean {
  const owned = new Set(
    MANAGED_RULES.flatMap((name) => [
      policyIri(document, name),
      matcherIri(document, name),
      controlIri(document, name),
    ]),
  );
  return ({ subject, object }) => owned.has(subject.value) || owned.has(object.value);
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

/** Whether an existing access document lets anyone but `owner` do more than read. */
export function letsOthersWrite(
  model: AccessModel,
  container: string,
  document: string,
  dataset: DatasetCore,
  owner: string,
): boolean {
  if (model === "acp") {
    try {
      return readAcp(dataset, container, document, "css").grants.some(
        ({ modes, who }) =>
          [...modes].some((mode) => mode !== "read") &&
          // Everyone in a clause must match at once: one that names the owner lets in no one else.
          who.some(
            (clause) =>
              !clause.some((subject) => subject.kind === "agent" && subject.webId === owner),
          ),
      );
    } catch {
      // Rules that cannot be read could say anything.
      return true;
    }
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
