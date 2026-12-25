// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { isContainerUrl } from "@jeswr/guarded-fetch";
import type { DatasetCore, Term } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { AclResource, Authorization } from "@solid/object";
import { DataFactory } from "n3";
import { ShareError } from "./types";

export const ACL = "http://www.w3.org/ns/auth/acl#";
const PUBLIC = "http://xmlns.com/foaf/0.1/Agent";
export class ScopedAuthorization extends Authorization {
  values(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, NamedNodeAs.string, NamedNodeFrom.string);
  }
}
/** Change one principal after the caller has checked the policy and both scopes.
 * Only a comments container can give a principal Append without making its
 * existing and future members appendable. */
export function applyWacChange(
  dataset: DatasetCore,
  resource: string,
  principal: { kind: "webid"; webId: string } | { kind: "public" } | { kind: "group"; id: string },
  add: string[],
  remove: string[],
  commentsUrl?: string,
) {
  const predicate =
    ACL + { public: "agentClass", group: "agentGroup", webid: "agent" }[principal.kind];
  const identifier =
    principal.kind === "public"
      ? PUBLIC
      : principal.kind === "group"
        ? principal.id
        : principal.webId;
  // The projection has validated effective scopes. Comments may use split container
  // and member grants; ordinary folders still require symmetric authorizations.
  const container = isContainerUrl(resource);
  const comments = container && resource === commentsUrl;
  const modes = new Set<string>();
  for (const auth of [...new AclResource(dataset, DataFactory).authorizations]) {
    const scoped = new ScopedAuthorization(auth as Term, dataset, DataFactory);
    if (!scoped.values(predicate).has(identifier)) continue;
    const own = scoped.values(`${ACL}accessTo`).has(resource);
    const members =
      container &&
      (scoped.values(`${ACL}default`).has(resource) ||
        scoped.values(`${ACL}defaultForNew`).has(resource));
    if (container && !comments && own !== members) throw new ShareError("unsupported");
    if (!own && !members) continue;
    if (own) for (const mode of auth.mode) modes.add(mode);
    // Split the principal away from ALL other principals before changing its target scope.
    const isolated = copyAuthorization(auth);
    scoped.values(predicate).delete(identifier);
    if (!scoped.agent.size && !scoped.agentClass.size && !scoped.values(`${ACL}agentGroup`).size)
      dropAuthorization(scoped);
    isolated.values(`${ACL}agent`).clear();
    isolated.values(`${ACL}agentClass`).clear();
    isolated.values(`${ACL}agentGroup`).clear();
    isolated.values(predicate).add(identifier);
    isolated.values(`${ACL}accessTo`).delete(resource);
    if (container) {
      isolated.values(`${ACL}default`).delete(resource);
      isolated.values(`${ACL}defaultForNew`).delete(resource);
    }
    if (
      !isolated.values(`${ACL}accessTo`).size &&
      !isolated.values(`${ACL}default`).size &&
      !isolated.values(`${ACL}defaultForNew`).size
    ) {
      dropAuthorization(isolated);
    }
  }
  for (const mode of remove) modes.delete(ACL + mode);
  for (const mode of add) modes.add(ACL + mode);
  if (!modes.size) return;
  const grant = new ScopedAuthorization(DataFactory.blankNode(), dataset, DataFactory);
  grant.type.add(`${ACL}Authorization`);
  grant.values(`${ACL}accessTo`).add(resource);
  grant.values(predicate).add(identifier);
  for (const mode of modes) grant.mode.add(mode);
  const memberModes = [...modes].filter((mode) => !comments || mode !== `${ACL}Append`);
  if (container && memberModes.length) {
    if (memberModes.length === modes.size) grant.values(`${ACL}default`).add(resource);
    else {
      const members = new ScopedAuthorization(DataFactory.blankNode(), dataset, DataFactory);
      members.type.add(`${ACL}Authorization`);
      members.values(`${ACL}default`).add(resource);
      members.values(predicate).add(identifier);
      for (const mode of memberModes) members.mode.add(mode);
    }
  }
}
export function copyAuthorization(auth: Authorization): ScopedAuthorization {
  const copy = new ScopedAuthorization(DataFactory.blankNode(), auth.dataset, DataFactory);
  for (const quad of [...auth.dataset.match(auth as Term)])
    SetFrom.subjectPredicate(copy, quad.predicate.value, TermAs.term, TermFrom.itself).add(
      quad.object,
    );
  return copy;
}
export function dropAuthorization(auth: Authorization): void {
  for (const quad of [...auth.dataset.match(auth as Term)]) auth.dataset.delete(quad);
}
