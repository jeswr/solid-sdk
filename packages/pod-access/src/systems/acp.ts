// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type { DatasetCore } from "@rdfjs/types";
import { AccessControlResource, type Matcher, Policy } from "@solid/object";
import { DataFactory, Store } from "n3";
import { ACL, ACP, copyDataset, modeIri, RDF, RdfNode, readModes, serialize } from "../rdf.js";
import type { EffectivePolicy, Grant, Subject } from "../types.js";
import { assertUnvalidatedTargetAcp } from "./acp-target.js";

// Refusals are plain Errors branded privately: a caught error exposes no constructor
// or prototype whose mutation could change later classification.
const tooComplex = new WeakSet<object>();
/** Reject expressions whose bounded neutral representation cannot preserve safety. */
function policyTooComplex(message: string): Error {
  const error = new Error(message);
  error.name = "PolicyTooComplex";
  tooComplex.add(error);
  return error;
}
/** Identify bounded-representation refusals without exposing an internal error class. */
export function isPolicyTooComplex(error: unknown): boolean {
  return typeof error === "object" && error !== null && tooComplex.has(error);
}
/** Independently established ACP server semantics supported by the migrator. */
export type AcpDialect = "css" | "ess";
/** The credential type of an Inrupt access grant, in a matcher written by its `setVcAccess`. */
const ACCESS_GRANT = "http://www.w3.org/ns/solid/vc#SolidAccessGrant";
/** Canonical vocabulary after the caller has established activation and scope. */
export function canonicalAcpModeIris(values: Iterable<string>): string[] {
  return [...values].map((value) =>
    value.startsWith(ACP) ? ACL + value.slice(ACP.length) : value,
  );
}
/**
 * ESS 2, like the ACP specification, names modes acl:*. Only its much older releases used acp:*,
 * so those activate no source grant. Editable RDF cannot select a dialect.
 */
const ESS_MODES = ["Read", "Write", "Append", "Control"].map((name) => ACL + name);
/** What only an ACR says: which rules apply to its resource and to what is in it. */
const ATTACHES = new Set(
  ["accessControl", "memberAccessControl", "memberAccess", "accessMembers"].map(
    (name) => ACP + name,
  ),
);
function product(left: Subject[][], right: Subject[][]): Subject[][] {
  if (left.length * right.length > 64) throw policyTooComplex("ACP policy exceeds 64 clauses");
  return left.flatMap((a) => right.map((b) => [...a, ...b]));
}
function matcherClauses(matcher: Matcher, dialect?: AcpDialect, negative = false): Subject[][] {
  // Source grants use the narrower established ESS subset. This requirement
  // cannot describe all active target policies; target reads validate separately.
  if (dialect === "ess" && !matcher.agent.size) return [];
  let result: Subject[][] = [[]];
  let present = false;
  const attributes: Subject[][] = [
    [...matcher.agent].map((webId) => {
      if (webId === `${ACP}PublicAgent`) return { kind: "public" };
      if (webId === `${ACP}AuthenticatedAgent`) return { kind: "authenticated" };
      if (webId === `${ACP}OwnerAgent`) return { kind: "owner" };
      if (webId === `${ACP}CreatorAgent`) return { kind: "creator" };
      return { kind: "agent", webId };
    }),
    [...matcher.client].map((clientId) =>
      clientId === `${ACP}PublicClient` ? { kind: "public" } : { kind: "client", clientId },
    ),
    negative && matcher.issuer.size
      ? [{ kind: "public" }]
      : [...matcher.issuer].map((issuer) => ({ kind: "issuer", issuer })),
    negative && matcher.vc.size
      ? [{ kind: "public" }]
      : [...matcher.vc].map((vcType) => ({ kind: "vc", vcType })),
  ];
  // ESS client matching may require login, including PublicClient. Positive
  // source clauses keep that requirement; uncertain denials stay broader.
  if (dialect === "ess" && matcher.client.size) attributes.push([{ kind: "authenticated" }]);
  // CSS's reference implementation ANDs different attributes, ORs values of one attribute.
  for (const attribute of attributes.filter((values) => values.length > 0)) {
    present = true;
    result = product(
      result,
      attribute.map((subject) => [subject]),
    );
  }
  return present
    ? result.map((clause) =>
        clause.some((subject) => subject.kind !== "public")
          ? clause.filter((subject) => subject.kind !== "public")
          : [{ kind: "public" }],
      )
    : [];
}
/**
 * CSS 7.2 AcpReader + AuthAuxiliaryReader use acl:* modes and resource Control.
 * The explicit ESS dialect accepts the separately documented PodSpaces forms: a typed root
 * without acp:resource, and Read+Write on the ACR itself as Control, written as acp:access (and
 * acp:memberAccess) on the root, or as acp:access on one of its access controls. The older name
 * acp:accessMembers only restricts there: grants under it are left out and reported. Editable RDF
 * is not evidence that a server implements these forms.
 * Unknown/CSS source grants using them fail closed; denials use their broadest
 * plausible scope. Target reads use the widest plausible permissions: unsupported
 * matchers reject the path rather than silently removing a possible grant.
 */
export function readAcp(
  input: DatasetCore,
  resource: string,
  url: string,
  dialect?: AcpDialect,
  target = false,
  onInactive?: (node: string, reason: string, accessGrant?: boolean) => void,
): EffectivePolicy {
  const dataset = copyDataset(input);
  if (target && dialect !== "css") assertUnvalidatedTargetAcp(dataset, resource);
  const result: EffectivePolicy = { grants: [], denials: [] };
  // CSS enumerates EVERY acp:resource statement, not only the requested IRI.
  // Track the entire reachable graph so detached/unknown controls fail closed.
  const key = (term: { termType: string; value: string }) =>
    JSON.stringify([term.termType, term.value]);
  const visited = new Set<string>();
  const semanticNodes = new Set<string>();
  const visit = (term: { termType: string; value: string }, predicates: string[]) => {
    semanticNodes.add(key(term));
    for (const name of predicates) visited.add(`${key(term)}:${ACP}${name}`);
  };
  const roots = new Map<string, import("@rdfjs/types").Term>();
  for (const q of dataset.match(null, DataFactory.namedNode(`${ACP}resource`)))
    roots.set(key(q.subject), q.subject);
  const hasResourceStatements = roots.size > 0;
  for (const q of dataset.match(
    null,
    DataFactory.namedNode(`${RDF}type`),
    DataFactory.namedNode(`${ACP}AccessControlResource`),
  ))
    roots.set(key(q.subject), q.subject);
  const acr = DataFactory.namedNode(url);
  const essSource = dialect === "ess" && !target;
  // Inrupt's client types neither the ACR nor what it is for, so its own address counts as well,
  // whatever else in the document looks like an ACR.
  if (essSource && [...dataset.match(acr)].some((quad) => quad.predicate.value.startsWith(ACP)))
    roots.set(key(acr), acr);
  const saysItself = essSource && roots.has(key(acr));
  // Rules kept in another document may well apply. Statements about them here need not be all
  // there is: a denial or an exception may only be there.
  const requireLocal = (node: { value: string }) => {
    if (
      !target &&
      dialect !== "css" &&
      /^https?:/i.test(node.value) &&
      node.value.split("#")[0] !== url
    )
      throw new TypeError("ACP rules in another document are not read");
  };
  for (const term of roots.values()) {
    visit(term, [
      "resource",
      "accessControl",
      "memberAccessControl",
      "access",
      "memberAccess",
      "accessMembers",
    ]);
    const acr = new AccessControlResource(term, dataset, DataFactory);
    const node = new RdfNode(term, dataset, DataFactory);
    const resources = node.iris(`${ACP}resource`);
    if (!resources.length && hasResourceStatements)
      throw new TypeError("Unplaced ACP resource node");
    if (resources.length > 1) throw new TypeError("Ambiguous ACP resource scope");
    const own = !resources.length || resources[0] === resource;
    const auxiliary = resources[0] === url;
    // Inrupt's server says what applies at the ACR's own address. Where that has a say, a grant on
    // another node may count for nothing, even one typed as an ACR or bound to this resource.
    // Rules for the ACR itself (acp:resource names it) are a form of their own.
    const atAcr = term.termType === "NamedNode" && term.value === url;
    const elsewhere = saysItself && !atAcr && !auxiliary;
    function addPolicy(
      policy: Policy,
      appliesTo: Grant["appliesTo"],
      control = false,
      foreign = false,
      fallback = false,
      restrictsOnly = false,
    ): void {
      visit(policy, ["allow", "deny", "allOf", "anyOf", "noneOf"]);
      requireLocal(policy);
      // Recorded before any filtering: denial-only, noneOf-only and inactive
      // policies still make the resource's own ACR explicit.
      if (appliesTo !== "members") result.explicit = true;
      const all = [...policy.allOf];
      const any = [...policy.anyOf];
      for (const matcher of [...all, ...any, ...policy.noneOf]) {
        visit(matcher, ["agent", "client", "issuer", "vc"]);
        requireLocal(matcher);
        // The source's per-matcher agent requirement is only a narrowing subset.
        // ESS also accepts policy-level client requirements and VC-only policies.
        // No trusted creator metadata is available for existing target resources.
        // Reject every unmodelled target shape, including uncertain exclusions.
      }
      if (!all.length && !any.length) {
        return;
      }
      const expand = (matcherDialect?: AcpDialect, negative = false): Subject[][] => {
        let clauses: Subject[][] = [[]];
        for (const matcher of all)
          clauses = product(clauses, matcherClauses(matcher, matcherDialect, negative));
        if (any.length)
          clauses = product(
            clauses,
            any.flatMap((matcher) => matcherClauses(matcher, matcherDialect, negative)),
          );
        return clauses;
      };
      const who = expand(dialect);
      // A conjunction inside noneOf cannot be flattened to OR exclusions. Fail closed.
      // For source grants, a possibly active exclusion remains restrictive even
      // outside the ESS matcher subset we can positively establish.
      const excluded = [...policy.noneOf].flatMap((matcher) =>
        matcherClauses(matcher, target ? dialect : undefined, !target && dialect === "ess"),
      );
      if (excluded.some((clause) => clause.length !== 1))
        throw policyTooComplex("Conjunctive ACP exclusions need a richer normal form");
      const convert = (values: Iterable<string>) => readModes(canonicalAcpModeIris(values));
      for (const [field, values] of [
        ["grants", policy.allow],
        ["denials", policy.deny],
      ] as const) {
        const rawModes = [...values];
        // What an unknown mode takes away is not known either.
        if (
          field === "denials" &&
          !target &&
          dialect !== "css" &&
          canonicalAcpModeIris(rawModes).some((mode) => !ESS_MODES.includes(mode))
        )
          throw new TypeError("Unknown ACP mode in a denial");
        // Establish source activation before normalizing vocabularies: ESS does
        // not grant acp:* modes. Denials keep both plausible vocabularies.
        const establishedModes =
          !target && dialect === "ess" && field === "grants"
            ? rawModes.filter((mode) => !restrictsOnly && ESS_MODES.includes(mode))
            : rawModes;
        if (establishedModes.length !== rawModes.length)
          onInactive?.(
            policy.value,
            restrictsOnly
              ? "A source grant was omitted: Inrupt's current client does not use acp:accessMembers."
              : "Source grant modes were omitted: only established acl:* modes activate ESS grants.",
          );
        const modes = convert(establishedModes);
        const uncertain =
          dialect !== "ess" &&
          (control || fallback || rawModes.some((value) => value.startsWith(ACP)));
        if (modes.size && uncertain && (target || field === "grants"))
          throw new TypeError(
            "Unsupported ACP grant or target restriction requires an established ESS dialect",
          );
        // CSS supplies neither owner, creator nor vc in AcpReader.createContext.
        // Such an exclusion can narrow a grant, but cannot weaken a source denial
        // or be trusted to restrict existing target permissions.
        const uncertainRole = (subject: Subject) =>
          subject.kind === "owner" || subject.kind === "creator" || subject.kind === "vc";
        if (target && dialect !== "ess" && [...who.flat(), ...excluded.flat()].some(uncertainRole))
          throw new TypeError("Target ACP owner/creator/vc matcher enforcement is not established");
        // Source denials use the broadest plausible interpretation. Requiring
        // an agent must never silently remove a possibly effective denial.
        let activeWho =
          !target && field === "denials" && dialect === "ess" ? expand(undefined, true) : who;
        if (field === "grants" || dialect === "css") {
          activeWho = who.filter((clause) =>
            dialect === "ess"
              ? !clause.some((subject) => subject.kind === "issuer" || subject.kind === "vc")
              : !clause.some(uncertainRole),
          );
          // ESS may require login for a whole policy once any matcher names a
          // client. Source grants take that narrower reading for every alternative.
          if (
            field === "grants" &&
            !target &&
            dialect === "ess" &&
            [...all, ...any, ...policy.noneOf].some((matcher) => matcher.client.size)
          )
            activeWho = activeWho.map((clause) => [
              ...clause.filter((subject) => subject.kind !== "public"),
              // A named agent, owner or creator is already an authenticated identity.
              ...(clause.some((subject) =>
                ["authenticated", "agent", "owner", "creator"].includes(subject.kind),
              )
                ? []
                : [{ kind: "authenticated" } as const]),
            ]);
          const written = dialect === "ess" ? expand() : who;
          // A matcher without any attribute matches nobody: Inrupt's client leaves one behind
          // when access is taken away, so nothing is lost.
          if (field === "grants" && modes.size && activeWho.length !== written.length)
            onInactive?.(
              policy.value,
              "Source grant clauses were omitted: matcher activation or enforcement is not established for the source dialect.",
              written.filter(
                (clause) =>
                  !clause.some(
                    (subject) => subject.kind === "vc" && subject.vcType === ACCESS_GRANT,
                  ),
              ).length === activeWho.length,
            );
        }
        const canonical = rawModes.map((mode) => mode.replace(ACP, ACL));
        if (
          target &&
          !control &&
          field === "denials" &&
          canonical.includes(`${ACL}Append`) !== canonical.includes(`${ACL}Write`)
        )
          throw new TypeError("Target ACP Write/Append denial implication is ambiguous");
        if (control) {
          const hasControl =
            field === "grants"
              ? modes.has("read") && modes.has("write")
              : modes.has("read") || modes.has("write");
          modes.clear();
          if (hasControl) modes.add("control");
        } else if (dialect === "ess" && (field === "grants" || target) && modes.delete("control")) {
          onInactive?.(
            policy.value,
            "Inactive ESS resource Control was ignored; ESS controls ACR access through access/memberAccess policies.",
          );
        }
        if (modes.size && (foreign || elsewhere) && field === "grants")
          throw new TypeError("Cannot safely place grants from another ACP resource node");
        const denialMatchers = [...policy.noneOf].filter(
          (matcher) => dialect !== "ess" || (!matcher.issuer.size && !matcher.vc.size),
        );
        if (
          !target &&
          field === "denials" &&
          modes.size &&
          denialMatchers.length !== policy.noneOf.size
        )
          onInactive?.(
            policy.value,
            "Source denial exemptions were omitted: ESS issuer or credential matching is unestablished, so the denial applies more broadly.",
          );
        const exclusions =
          !target && field === "denials"
            ? denialMatchers.flatMap((matcher) =>
                matcherClauses(matcher, dialect).flatMap((clause) => {
                  // A named identity already implies login. Any other conjunction is
                  // narrower than each of its subjects, so it must never become
                  // separate exemptions; dropping it keeps the denial broad.
                  const simplified = clause.some((subject) =>
                    ["agent", "owner", "creator"].includes(subject.kind),
                  )
                    ? clause.filter((subject) => subject.kind !== "authenticated")
                    : clause;
                  return simplified.length === 1 ? simplified : [];
                }),
              )
            : excluded.flat();
        if (modes.size)
          result[field].push({
            modes,
            who: activeWho,
            except:
              !target && (field === "denials" || dialect === "css")
                ? exclusions.filter((subject) => !uncertainRole(subject))
                : exclusions,
            appliesTo,
            source: { url, node: policy.value },
          });
      }
    }
    // Inrupt's client links the policies for the ACR itself from an access control.
    const acrPolicies = (ac: import("@rdfjs/types").Term, scope: Grant["appliesTo"]) => {
      visit(ac, ["apply", "access"]);
      requireLocal(ac);
      for (const policy of new RdfNode(ac, dataset, DataFactory).nodes(`${ACP}access`))
        addPolicy(
          new Policy(policy as unknown as import("@rdfjs/types").Term, dataset, DataFactory),
          scope,
          true,
          !own,
          !resources.length,
        );
    };
    for (const ac of acr.accessControl) {
      acrPolicies(ac as unknown as import("@rdfjs/types").Term, "resource");
      for (const policy of ac.apply)
        addPolicy(
          policy,
          own ? "resource" : auxiliary ? "resource" : "both",
          !own && auxiliary,
          !own && !auxiliary,
          !resources.length,
        );
    }
    for (const ac of acr.memberAccessControl) {
      acrPolicies(ac as unknown as import("@rdfjs/types").Term, "members");
      for (const policy of ac.apply)
        addPolicy(policy, own ? "members" : "both", false, !own, !resources.length);
    }
    for (const [predicate, scope] of [
      ["access", "resource"],
      ["memberAccess", "members"],
      ["accessMembers", "members"],
    ] as const)
      for (const policy of node.nodes(ACP + predicate))
        addPolicy(
          new Policy(policy as unknown as import("@rdfjs/types").Term, dataset, DataFactory),
          scope,
          true,
          // Direct access policies count only on the canonical ACR subject; any
          // other subject's placement is not established as enforced.
          !own || term.termType !== "NamedNode" || term.value !== url,
          !resources.length,
          // The older name may still restrict. Whether it still opens anything is not established.
          essSource && predicate === "accessMembers",
        );
  }
  for (const quad of dataset) {
    // Inrupt's client leaves policies and matchers behind that nothing links to: they do nothing.
    // Something that attaches rules is not one of those, wherever it is.
    if (essSource && !semanticNodes.has(key(quad.subject)) && !ATTACHES.has(quad.predicate.value))
      continue;
    // Text where a node belongs would be read as nothing at all.
    if (quad.predicate.value.startsWith(ACP) && quad.object.termType === "Literal")
      throw new TypeError("ACP statements need nodes, not text");
    if (
      (quad.predicate.value.startsWith(ACP) &&
        !visited.has(`${key(quad.subject)}:${quad.predicate.value}`)) ||
      (target &&
        semanticNodes.has(key(quad.subject)) &&
        quad.predicate.value !== `${RDF}type` &&
        !quad.predicate.value.startsWith(ACP))
    )
      throw new TypeError("Unplaced or unknown ACP construct");
  }

  return result;
}

/** Serialize ACP rules with acl:* modes, and separate ACR controls in the ESS dialect. */
export async function writeAcp(
  policy: EffectivePolicy,
  resource: string,
  url: string,
  dialect: AcpDialect = "css",
  nodePrefix = url,
): Promise<string> {
  const dataset = new Store();
  const acr = new RdfNode(url, dataset, DataFactory);
  acr.add(`${RDF}type`, `${ACP}AccessControlResource`);
  acr.add(`${ACP}resource`, resource);
  let index = 0;
  function matcher(subject: Subject): string {
    const node = new RdfNode(`${nodePrefix}#matcher-${index++}`, dataset, DataFactory);
    node.add(`${RDF}type`, `${ACP}Matcher`);
    switch (subject.kind) {
      case "agent":
        node.add(`${ACP}agent`, subject.webId);
        break;
      case "public":
        node.add(`${ACP}agent`, `${ACP}PublicAgent`);
        break;
      case "authenticated":
        node.add(`${ACP}agent`, `${ACP}AuthenticatedAgent`);
        break;
      case "owner":
        node.add(`${ACP}agent`, `${ACP}OwnerAgent`);
        break;
      case "creator":
        node.add(`${ACP}agent`, `${ACP}CreatorAgent`);
        break;
      case "client":
        node.add(`${ACP}client`, subject.clientId);
        break;
      case "issuer":
        node.add(`${ACP}issuer`, subject.issuer);
        break;
      case "vc":
        node.add(`${ACP}vc`, subject.vcType);
        break;
      default:
        throw new TypeError("Unsupported ACP subject");
    }
    // PublicAgent is the identity element of conjunction. It activates ESS's
    // conditional matchers without weakening the client/issuer/VC condition.
    if (dialect === "ess" && ["client", "issuer", "vc"].includes(subject.kind))
      node.add(`${ACP}agent`, `${ACP}PublicAgent`);
    return node.value;
  }
  for (const [field, rules] of [
    ["allow", policy.grants],
    ["deny", policy.denials],
  ] as const)
    for (const rule of rules)
      for (const clause of rule.who) {
        if (field === "deny" && rule.modes.has("append") !== rule.modes.has("write"))
          throw new TypeError(
            "ACP denials must deny both Write and Append to prevent derived Append access",
          );
        const p = new RdfNode(`${nodePrefix}#policy-${index++}`, dataset, DataFactory);
        const ac = new RdfNode(`${nodePrefix}#control-${index++}`, dataset, DataFactory);
        p.add(`${RDF}type`, `${ACP}Policy`);
        ac.add(`${ACP}apply`, p.value);
        for (const subject of clause) p.add(`${ACP}allOf`, matcher(subject));
        for (const subject of rule.except) p.add(`${ACP}noneOf`, matcher(subject));
        for (const mode of rule.modes) {
          if (dialect === "ess" && mode === "control") continue;
          p.add(ACP + field, modeIri(mode));
        }
        if (rule.appliesTo !== "members") acr.add(`${ACP}accessControl`, ac.value);
        if (rule.appliesTo !== "resource") acr.add(`${ACP}memberAccessControl`, ac.value);
        if (dialect === "ess" && rule.modes.has("control")) {
          // ACR edit permissions use the same conditions as the resource's Control grant.
          const controlPolicy = new RdfNode(
            `${nodePrefix}#acr-policy-${index++}`,
            dataset,
            DataFactory,
          );
          for (const subject of clause) controlPolicy.add(`${ACP}allOf`, matcher(subject));
          for (const subject of rule.except) controlPolicy.add(`${ACP}noneOf`, matcher(subject));
          controlPolicy.add(ACP + field, `${ACL}Read`);
          controlPolicy.add(ACP + field, `${ACL}Write`);
          if (rule.appliesTo !== "members") acr.add(`${ACP}access`, controlPolicy.value);
          if (rule.appliesTo !== "resource") acr.add(`${ACP}memberAccess`, controlPolicy.value);
        }
      }
  return serialize(dataset);
}
