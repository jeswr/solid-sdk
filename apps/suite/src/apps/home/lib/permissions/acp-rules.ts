// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Access rules on Community Solid Server with ACP. Each place has a document of its own (`.acr`),
// and what the folders above give adds up with it. So the page shows both apart, and taking access
// away changes the one document that gives it. The rules are read as they are and not through
// `wacView`, which shows the sum: there, what an item gives and its folder gives too can't be told.
import {
  type EffectivePolicy,
  type Grant,
  type PodImplementation,
  readAcp,
  type Subject,
  writeAcp,
} from "@jeswr/pod-access";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { parseResource, subjectOf } from "../model/rdf";
import type { RestoreDelta, RevokeChange } from "./revoke";
import {
  ACL,
  ACP,
  clauseSignature,
  grantSignature,
  isExposureCondition,
  UnsupportedAccessError,
} from "./vocab";

/** That server's name for an access document. Others with ACP keep theirs at addresses of their own. */
export const isAcr = (document: string): boolean => new URL(document).pathname.endsWith(".acr");

/**
 * The neutral reader leaves "everyone" out of a rule that also names an app or a sign-in service.
 * Such a rule may still let everyone in, so say so.
 */
const exposed = (clause: Subject[]): Subject[] =>
  clause.length && clause.every(isExposureCondition) ? [{ kind: "public" }, ...clause] : clause;

/** Whether these are rules that add up with those of the folders above, as on that server. */
export const addsUp = (document: string, implementation?: PodImplementation): boolean =>
  isAcr(document) && (implementation === undefined || implementation === "css");

const modes = new Set(["Read", "Append", "Write", "Control"].map((mode) => ACL + mode));
const clauses = ["anyOf", "allOf", "noneOf"].map((name) => ACP + name);
const attributes = ["agent", "client", "issuer", "vc"].map((name) => ACP + name);
const types = new Set(
  ["AccessControlResource", "AccessControl", "Policy", "Matcher"].map((name) => ACP + name),
);

/** The access reader can omit inactive policies and unknown modes when reporting
 * grants. Replacing an ACR would erase them, including possible restrictions. */
export function editableAcp(dataset: DatasetCore, resource: string, url: string): EffectivePolicy {
  const policy = readAcp(dataset, resource, url, "css", true);
  for (const { subject, predicate, object } of dataset) {
    const name = predicate.value;
    if (name === `${ACP}allow` || name === `${ACP}deny`) {
      const rule = subjectOf(dataset, subject);
      if (
        !modes.has(object.value) ||
        (!rule.objects(`${ACP}allOf`).length && !rule.objects(`${ACP}anyOf`).length)
      )
        throw new UnsupportedAccessError();
    } else if (clauses.includes(name)) {
      const matcher = subjectOf(dataset, object);
      if (!attributes.some((attribute) => matcher.iris(attribute).length))
        throw new UnsupportedAccessError();
    } else if (name === `${ACP}resource`) {
      if (object.value !== resource) throw new UnsupportedAccessError();
    } else if (!name.startsWith(ACP) && (name !== `${NS.RDF}type` || !types.has(object.value))) {
      throw new UnsupportedAccessError();
    }
  }
  return policy;
}

/** A document's rules, as the page shows them. */
export function readAcpPolicy(
  dataset: DatasetCore,
  resource: string,
  document: string,
  implementation?: PodImplementation,
  onInactive?: () => void,
): EffectivePolicy {
  const policy = readAcp(
    dataset,
    resource,
    document,
    addsUp(document, implementation)
      ? "css"
      : implementation === "nss"
        ? undefined
        : implementation,
    false,
    onInactive,
  );
  return {
    ...policy,
    grants: policy.grants.map((grant) => ({ ...grant, who: grant.who.map(exposed) })),
  };
}

/** One way in: what a rule gives to one principal or combination of conditions, in one scope. */
interface Entry {
  grant: Grant;
  /** The rule it is part of, compared without names. */
  rule: string;
  clause: string;
}
const entries = (grants: readonly Grant[]): Entry[] =>
  grants.flatMap((grant) =>
    grant.who.map((clause) => ({
      grant: { ...grant, who: [clause] },
      rule: grantSignature({ ...grant, who: grant.who.map(exposed) }),
      clause: clauseSignature(exposed(clause)),
    })),
  );
const sameAccess = ({ grant: a }: Entry, { grant: b }: Entry): boolean =>
  a.appliesTo === b.appliesTo && grantSignature(a) === grantSignature(b);

const PUBLIC_READ: Grant = {
  modes: new Set(["read"]),
  who: [[{ kind: "public" }]],
  except: [],
  appliesTo: "resource",
  source: { url: "", node: "" },
};

/** Whether the owner can manage access by these rules, in a place or in what is inside it. */
const manages = (all: readonly Entry[], owner: string, scope: Grant["appliesTo"]): boolean =>
  all.some(
    ({ grant }) =>
      grant.appliesTo === scope &&
      grant.modes.has("control") &&
      !grant.except.length &&
      grant.who.some(
        ([subject, ...conditions]) =>
          !conditions.length &&
          (subject?.kind === "public" ||
            subject?.kind === "authenticated" ||
            (subject?.kind === "agent" && subject.webId === owner)),
      ),
  );

/** A changed document, with what puts the change back. */
export interface AcpChange {
  body: string;
  undo: RestoreDelta;
  /** The owner could manage access by the rules before, and can't by those after. */
  locksOut: boolean;
}

/**
 * The document without the access `changes` name, or with an earlier removal put back. Undefined
 * when a rule to take away isn't there any more. Throws on rules that can't be written back exactly.
 */
export async function changeAcp(
  dataset: DatasetCore,
  document: string,
  resource: string,
  work: { changes: readonly RevokeChange[]; keepReadable: boolean } | { restore: RestoreDelta },
  owner: string,
): Promise<AcpChange | undefined> {
  const policy = editableAcp(dataset, resource, document);
  const before = entries(policy.grants);
  const taken = new Set<Entry>();
  const added: Entry[] = [];
  const put = (entry: Entry) => {
    if (![...before, ...added].some((held) => !taken.has(held) && sameAccess(held, entry)))
      added.push(entry);
  };
  if ("restore" in work) {
    const parsed = async (documents: readonly string[]) =>
      (
        await Promise.all(
          documents.map(async (turtle) =>
            entries(
              editableAcp(await parseResource(turtle, "text/turtle", document), resource, document)
                .grants,
            ),
          ),
        )
      ).flat();
    for (const entry of await parsed(work.restore.remove))
      for (const held of before) if (sameAccess(held, entry)) taken.add(held);
    for (const entry of await parsed(work.restore.add)) put(entry);
  } else {
    for (const change of work.changes) {
      const clause = clauseSignature(change.clause ?? [change.subject]);
      const found = before.filter(
        (entry) =>
          entry.grant.appliesTo === change.scope &&
          entry.rule === change.signature &&
          entry.clause === clause,
      );
      if (change.resource !== resource || !found.length) return undefined;
      for (const entry of found) taken.add(entry);
    }
    if (work.keepReadable) for (const entry of entries([PUBLIC_READ])) put(entry);
  }
  const after = [...before.filter((entry) => !taken.has(entry)), ...added];
  const write = (all: readonly Entry[], denials: EffectivePolicy["denials"] = []) =>
    writeAcp({ grants: all.map(({ grant }) => grant), denials }, resource, document, "css");
  return {
    body: await write(after, policy.denials),
    undo: {
      source: document,
      resource,
      add: taken.size ? [await write([...taken])] : [],
      remove: added.length ? [await write(added)] : [],
    },
    locksOut: (["resource", "members"] as const).some(
      (scope) => manages(before, owner, scope) && !manages(after, owner, scope),
    ),
  };
}
