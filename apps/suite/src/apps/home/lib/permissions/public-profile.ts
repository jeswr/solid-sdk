// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// The account's own profile has to stay readable by everyone. Apps read it without signing in to
// find out where a person signs in, and a server reads it to check each request that says it comes
// from them: closed, it can lock its owner out of every app and of the pod itself.
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { type EffectivePolicy, type Subject, writeAcp } from "@jeswr/pod-access";
import { addGrant, MATERIALIZED_FROM } from "@jeswr/pod-access/roles";
import type { DatasetCore, Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { AclResource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { isStrongEtag } from "@/lib/strong-etag";
import { viewedTransport } from "../../../../lib/wac-view";
import { readResource, serializeTurtle } from "../model/rdf";
import { editableAcp } from "./acp-rules";
import { holdsProfile, profileOf } from "./profile-place";
import type { AgentRow, PermissionLine, PermissionResource } from "./types";
import {
  ACL,
  AccessNode,
  AUTHENTICATED,
  authorizationQuads,
  PUBLIC,
  SCOPES,
  SELECTORS,
} from "./vocab";
import { accessSystem, aclLink } from "./walk";
import { rulesWereSaved } from "./written";

export { holdsProfile, profileOf };

/** Said wherever public access is taken away and the profile's is left in place. */
export const PROFILE_STAYS_PUBLIC =
  "Your profile stays public, because apps read it to sign you in.";
/** Asked before the profile alone is closed. */
export const CLOSE_PROFILE = {
  title: "Stop everyone from reading your profile?",
  description:
    "Apps and your own server read your profile to sign you in. If it isn't public, you may not be able to sign in to any app, and you may not be able to change this back yourself.",
  keep: "Keep it public",
  close: "Make it private anyway",
};

export interface ProfileOwner {
  readonly fetch: typeof globalThis.fetch;
  readonly webId: string;
  readonly storageUrl: string;
}

/** Nothing was changed, because the profile would have stopped being public with it. */
export class ProfileNotKeptError extends Error {
  override name = "ProfileNotKeptError";
  constructor(cause?: unknown) {
    super("Nothing was changed, because your profile couldn't be kept public.", { cause });
  }
}

type Grant = Pick<PermissionResource, "url" | "modes" | "subject" | "clause">;
/** Read for everyone, without a condition on the app they use. */
const publicRead = ({ modes, subject, clause = [] }: Grant): boolean =>
  subject?.kind === "public" && clause.length < 2 && modes.includes("read");
/** The public Read that the profile's own rules give. */
export const isProfileRead = (
  resource: Grant & Pick<PermissionResource, "inherited">,
  webId: string,
): boolean => resource.url === profileOf(webId) && !resource.inherited && publicRead(resource);
/** Whether this one line is the profile's public access and nothing else. */
export const isProfileLine = (line: PermissionLine, webId: string): boolean =>
  line.resources.every((resource) => isProfileRead(resource, webId));

/** The public row's lines that a removal of all of it leaves: they only let people read the profile. */
export function profileLines(row: AgentRow, webId: string): PermissionLine[] {
  return row.lines.flatMap((line) => {
    const resources = line.resources.filter(
      (r) => isProfileRead(r, webId) && r.modes.every((mode) => mode === "read"),
    );
    return resources.length ? [{ ...line, resources }] : [];
  });
}

/** Whether taking away what a folder passes on would reach the profile's public Read. */
export const passesToProfile = (
  change: { resource: string; scope: string; subject: Subject; modes: readonly string[] },
  webId: string,
): boolean =>
  change.subject.kind === "public" &&
  change.scope === "members" &&
  change.modes.includes("read") &&
  holdsProfile(change.resource, webId);

const rules = (dataset: DatasetCore): AccessNode[] =>
  [...new AclResource(dataset, DataFactory).authorizations].map(
    (rule) => new AccessNode(rule as Term, dataset, DataFactory),
  );
const letsAnyoneRead = (rule: AccessNode, scopes: readonly string[], target: string): boolean =>
  rule.iris(`${ACL}agentClass`).includes(PUBLIC) &&
  rule.iris(`${ACL}mode`).includes(`${ACL}Read`) &&
  !rule.objects(`${ACL}origin`).length &&
  scopes.some((scope) => rule.iris(ACL + scope).includes(target));

/**
 * Give everyone Read of the profile by a rule of its own in its own access document. One copied
 * from a folder doesn't count: it goes when that folder's sharing ends. False: it was there.
 */
export function addProfileRead(dataset: DatasetCore, profile: string): boolean {
  if (
    rules(dataset).some(
      (rule) => letsAnyoneRead(rule, ["accessTo"], profile) && !rule.iris(MATERIALIZED_FROM).length,
    )
  )
    return false;
  const rule = new AccessNode(DataFactory.blankNode(), dataset, DataFactory);
  rule.values("http://www.w3.org/1999/02/22-rdf-syntax-ns#type").add(`${ACL}Authorization`);
  rule.values(`${ACL}accessTo`).add(profile);
  rule.values(`${ACL}agentClass`).add(PUBLIC);
  rule.values(`${ACL}mode`).add(`${ACL}Read`);
  return true;
}

/** What `folder` passes on to the profile, as rules of its own, without the access `losing` has. */
function ownRules(
  dataset: DatasetCore,
  source: string,
  folder: string,
  profile: string,
  losing: readonly string[],
): Store {
  const own = new Store();
  for (const rule of rules(dataset)) {
    if (!["default", "defaultForNew"].some((scope) => rule.iris(ACL + scope).includes(folder)))
      continue;
    const from = TermAs.term(rule);
    const copy = new AccessNode(DataFactory.blankNode(), own, DataFactory);
    for (const quad of authorizationQuads(dataset, from)) {
      const { value: name } = quad.predicate;
      if (!quad.subject.equals(from)) own.add(quad);
      else if (!SCOPES.some((scope) => name === ACL + scope))
        SetFrom.subjectPredicate(copy, name, TermAs.term, TermFrom.itself).add(quad.object);
    }
    for (const who of losing) copy.values(`${ACL}agentClass`).delete(who);
    // A rule for nobody is no rule. What is left of one is for an app, and never for everyone.
    if (!SELECTORS.some((name) => name !== "origin" && copy.iris(ACL + name).length)) {
      for (const quad of authorizationQuads(own, TermAs.term(copy))) own.delete(quad);
      continue;
    }
    copy.values(`${ACL}accessTo`).add(profile);
    // Goes when the folder stops giving it, as with any other item inside.
    copy.values(MATERIALIZED_FROM).add(source);
  }
  return own;
}

const parentOf = (url: string) => new URL(url.endsWith("/") ? ".." : ".", url).href;
const PUBLIC_READ: EffectivePolicy["grants"][number] = {
  modes: new Set(["read"]),
  who: [[{ kind: "public" }]],
  except: [],
  appliesTo: "resource",
  source: { url: "", node: "" },
};
const CLASSES: readonly [Subject["kind"], string][] = [
  ["public", PUBLIC],
  ["authenticated", AUTHENTICATED],
];

/**
 * Before public access to folders above the profile ends: make sure that the profile, if everyone
 * can read it now, stays readable by a rule of its own. Done first, so that it is never closed in
 * between. `losing`: who is about to lose access there, so that the profile doesn't keep more for
 * them than this. Throws `ProfileNotKeptError`, with nothing changed, when it can't be sure.
 */
export async function keepProfileReadable(
  owner: ProfileOwner,
  losing: readonly Subject["kind"][] = ["public"],
): Promise<void> {
  const profile = profileOf(owner.webId);
  if (!profile.startsWith(owner.storageUrl)) return;
  // The rules as they are: the view for ACP pods leaves out a rule that a folder gives as well.
  const transport = viewedTransport(owner.fetch);
  const http: typeof globalThis.fetch = (input, init) =>
    transport(assertWithinPodScope(owner.storageUrl, String(input)), {
      ...init,
      redirect: "error",
    });
  try {
    for (let attempt = 0; ; attempt++) {
      const write = await plan(http, owner, profile, losing);
      if (!write) return;
      const response = await http(write.url, {
        method: "PUT",
        headers: {
          "content-type": "text/turtle",
          ...(write.etag ? { "if-match": write.etag } : { "if-none-match": "*" }),
        },
        body: write.body,
      });
      if (response.ok) {
        if (!(await rulesWereSaved(http, write.url, write.body)))
          throw new Error("The profile's access rules weren't saved");
        return;
      }
      if (response.status !== 412 || attempt === 2)
        throw new Error(`Access update failed (${response.status})`);
    }
  } catch (cause) {
    throw new ProfileNotKeptError(cause);
  }
}

/** The access document of a place and what is in it, if it has one. */
async function documentOf(http: typeof globalThis.fetch, place: string) {
  const head = await http(place, { method: "HEAD" });
  const url = aclLink(head.headers, place);
  if (!head.ok || !url) throw new Error("The access rules couldn't be found");
  try {
    const { dataset, etag, headers } = await readResource(http, url);
    if (!isStrongEtag(etag)) throw new Error("The access rules have no version");
    return { url, dataset, etag, system: accessSystem(dataset, url, headers) };
  } catch (error) {
    if (error instanceof RdfFetchError && error.status === 404) return { url };
    throw error;
  }
}

/** The write that gives the profile its own public Read; undefined when none is needed. */
async function plan(
  http: typeof globalThis.fetch,
  owner: ProfileOwner,
  profile: string,
  losing: readonly Subject["kind"][],
): Promise<{ url: string; body: string; etag?: string } | undefined> {
  const { url, dataset, etag, system } = await documentOf(http, profile);
  // Community Solid Server's ACP: rules add up, so one more never takes anything away.
  if (url === `${profile}.acr`) {
    const policy = dataset ? editableAcp(dataset, profile, url) : { grants: [], denials: [] };
    const own = policy.grants.some(
      ({ who, except, modes, appliesTo }) =>
        appliesTo !== "members" &&
        !except.length &&
        modes.has("read") &&
        who.some((clause) => clause.length === 1 && clause[0]?.kind === "public"),
    );
    if (own) return undefined;
    const open = await profileReadable(owner);
    if (open === undefined) throw new Error("Couldn't tell whether the profile is public");
    if (!open) return undefined;
    const body = await writeAcp(
      { ...policy, grants: [...policy.grants, PUBLIC_READ] },
      profile,
      url,
      "css",
    );
    return { url, body, ...(etag ? { etag } : {}) };
  }
  if (dataset) {
    if (system !== "wac") throw new Error("Unsupported access rules");
    if (!rules(dataset).some((rule) => letsAnyoneRead(rule, ["accessTo"], profile)))
      return undefined;
    const next = new Store([...dataset]);
    return addProfileRead(next, profile)
      ? { url, etag, body: await serializeTurtle(next) }
      : undefined;
  }
  // Never create a new public policy for another place named in a Link header.
  if (url !== `${profile}.acl`) throw new Error("Unexpected profile access address");
  for (let at = parentOf(profile); ; at = parentOf(at)) {
    const above = await documentOf(http, at);
    if (!above.dataset) {
      if (at === owner.storageUrl) return undefined;
      continue;
    }
    if (above.system !== "wac") throw new Error("Unsupported access rules");
    if (!rules(above.dataset).some((r) => letsAnyoneRead(r, ["default", "defaultForNew"], at)))
      return undefined;
    const classes = CLASSES.filter(([kind]) => losing.includes(kind)).map(([, iri]) => iri);
    const next = ownRules(above.dataset, above.url, at, profile, classes);
    addProfileRead(next, profile);
    return { url, body: await serializeTurtle(next) };
  }
}

/**
 * Whether anyone can read the account's profile, asked without signing in. Undefined when no answer
 * says so, such as without a connection, or when the profile isn't in the account's own storage.
 */
export async function profileReadable(
  { webId, storageUrl }: Pick<ProfileOwner, "webId" | "storageUrl">,
  publicFetch: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init),
): Promise<boolean | undefined> {
  const profile = profileOf(webId);
  if (!profile.startsWith(storageUrl)) return undefined;
  try {
    const { ok, status, redirected } = await publicFetch(
      assertWithinPodScope(storageUrl, profile),
      {
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: { accept: "text/turtle" },
      },
    );
    if (redirected) return undefined;
    return ok ? true : status === 401 || status === 403 ? false : undefined;
  } catch {
    return undefined;
  }
}

/** Let everyone read the account's profile again, and no more than that. */
export async function makeProfileReadable(owner: ProfileOwner): Promise<void> {
  const profile = profileOf(owner.webId);
  const { failed } = await addGrant(
    [profile],
    { agent: { type: "public" }, role: "viewer", inherited: false, source: "" },
    {
      fetch: viewedTransport(owner.fetch),
      root: owner.storageUrl,
      webId: owner.webId,
      implementation: "css",
      ownRule: true,
    },
  );
  if (failed[0]) throw failed[0].error;
}
