// AUTHORED-BY Claude Fable 5.2
// The role layer over LWS ODRL grants (SDK-APP-04). Grants are separate records in the
// storage's AccessGrantService, read and written only through the LWS share()/revoke() client.
import { createLwsAccess, iri } from "../lws.js";
import type { AccessGrant, AccessMode, Mode } from "../types.js";
import { type Announcement, announce, notification } from "./announce.js";
import { roleError } from "./errors.js";
import { modesToRole, rolesToModes } from "./mapping.js";
import { agentKey } from "./rdf.js";
import type {
  AgentRef,
  GrantSnapshot,
  LwsRolesOptions,
  LwsSetGrantsOptions,
  OdrlRoleContext,
  Role,
  RoleGrant,
  SetGrantsResult,
} from "./types.js";

type Lws = ReturnType<typeof createLwsAccess>;
/** One listed grant; LWS listings always carry the record URL as `id`. */
type Entry = AccessGrant;

/** Grants of one agent under one purpose and expiry; separate records combine their modes. */
interface Group {
  agent: AgentRef;
  purpose?: string;
  expiresAt?: Date;
  modes: Set<AccessMode>;
  ids: Set<string>;
}
interface Desired {
  grant: AccessGrant;
  role: Role;
  modes: Set<AccessMode>;
}
interface Change {
  url: string;
  revoke: string[];
  share?: AccessGrant;
}
interface Plan {
  url: string;
  version: string;
  changes: Change[];
}

/** LWS role options carry a storage client; Solid role options carry only a fetch. */
export function isLws(options: object): options is LwsRolesOptions {
  return "storage" in options && typeof options.storage === "object" && options.storage !== null;
}

/** The LWS grant client. Every operation refuses (`unsupported`) unless the model is odrl-grants. */
function client(options: LwsRolesOptions): Lws {
  return createLwsAccess({ storage: options.storage, storageId: options.storageId });
}
function context(options: LwsRolesOptions): OdrlRoleContext {
  return {
    model: "odrl-grants",
    ...(options.commentsContainer !== undefined && {
      commentsContainer: options.commentsContainer,
    }),
  };
}
function groupKey(agent: AgentRef, purpose: string | undefined, expiresAt: Date | undefined) {
  return JSON.stringify([agentKey(agent), purpose ?? null, expiresAt?.getTime() ?? null]);
}
function groups(entries: readonly Entry[]): Map<string, Group> {
  const result = new Map<string, Group>();
  for (const entry of entries) {
    const agent: AgentRef =
      typeof entry.agent === "string" ? { type: "webid", id: entry.agent } : { type: "public" };
    const key = groupKey(agent, entry.purpose, entry.expires);
    const group = result.get(key) ?? {
      agent,
      ...(entry.purpose !== undefined && { purpose: entry.purpose }),
      ...(entry.expires !== undefined && { expiresAt: entry.expires }),
      modes: new Set<AccessMode>(),
      ids: new Set<string>(),
    };
    for (const mode of entry.modes) group.modes.add(mode);
    group.ids.add(entry.id as string);
    result.set(key, group);
  }
  return result;
}
function sameModes(a: Set<AccessMode>, b: Set<AccessMode>): boolean {
  return a.size === b.size && [...a].every((mode) => b.has(mode));
}
/** Delete has no role; a grant carrying it is never rounded to one. */
function roleOf(group: Group, options: LwsRolesOptions, comments?: Group): Role | undefined {
  if (group.modes.has("delete")) return undefined;
  const plain = (modes: Set<AccessMode> | undefined) =>
    [...(modes ?? [])].filter((mode): mode is Mode => mode !== "delete");
  return modesToRole(
    { resource: plain(group.modes), comments: plain(comments?.modes), acr: [] },
    options.kind ?? "resource",
    context(options),
  );
}
function fingerprint(entries: readonly Entry[]) {
  return entries
    .map((entry) => [
      entry.id,
      typeof entry.agent === "string" ? entry.agent : null,
      [...entry.modes].sort(),
      entry.purpose ?? null,
      entry.expires?.getTime() ?? null,
    ])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
function version(
  url: string,
  options: LwsRolesOptions,
  entries: readonly Entry[],
  comments: readonly Entry[] | undefined,
) {
  return JSON.stringify([
    "odrl-grants",
    options.kind ?? "resource",
    url,
    fingerprint(entries),
    options.commentsContainer ?? null,
    comments ? fingerprint(comments) : null,
  ]) as GrantSnapshot["version"];
}
async function read(url: string, options: LwsRolesOptions, access: Lws) {
  const entries = await access.grants(url);
  const comments =
    options.commentsContainer !== undefined
      ? await access.grants(options.commentsContainer)
      : undefined;
  return { entries, comments, version: version(url, options, entries, comments) };
}

/**
 * Read LWS grants as roles. LWS has no inheritance, so every row is direct; `source` is the
 * (first) grant record. Grants of one agent that differ in purpose or expiry stay separate
 * rows, and a grant that maps to no role (Delete, or a partial set) is omitted, never rounded.
 */
export async function readLwsGrants(url: string, options: LwsRolesOptions): Promise<GrantSnapshot> {
  const state = await read(url, options, client(options));
  const comments = groups(state.comments ?? []);
  const grants: RoleGrant[] = [];
  for (const [key, group] of groups(state.entries)) {
    const role = roleOf(group, options, comments.get(key));
    if (role === undefined) continue;
    grants.push({
      agent: group.agent,
      role,
      ...(group.expiresAt !== undefined && { expiresAt: new Date(group.expiresAt.getTime()) }),
      ...(group.purpose !== undefined && { purpose: group.purpose }),
      inherited: false,
      source: [...group.ids].sort()[0] as string,
    });
  }
  return { url, grants, version: state.version };
}

/** Validate and map the whole selection before any request. */
function selection(grants: readonly RoleGrant[], options: LwsRolesOptions): Map<string, Desired> {
  const desired = new Map<string, Desired>();
  for (const grant of grants) {
    if (grant.inherited)
      throw roleError("inherited-grant", "", "LWS grants are never inherited; select direct rows");
    const agent = grant.agent;
    if (agent.type !== "webid" && agent.type !== "public")
      throw roleError("unsupported", "", "LWS grants support only WebID agents and the public");
    if (agent.type === "webid") iri(agent.id);
    if (grant.purpose !== undefined) iri(grant.purpose);
    if (
      grant.expiresAt !== undefined &&
      !(grant.expiresAt instanceof Date && Number.isFinite(grant.expiresAt.getTime()))
    )
      throw new TypeError("expiresAt must be a valid Date");
    // Manager is refused here (`unsupported`): LWS grants cannot express Control.
    const mapped = rolesToModes(grant.role, options.kind ?? "resource", context(options));
    const key = groupKey(agent, grant.purpose, grant.expiresAt);
    if (desired.has(key)) throw roleError("invalid-response", "", "Duplicate role grant");
    desired.set(key, {
      role: grant.role,
      modes: new Set<AccessMode>(mapped.resource),
      grant: constrained(agent, mapped.resource, grant.purpose, grant.expiresAt),
    });
  }
  return desired;
}
function constrained(
  agent: AgentRef,
  modes: readonly AccessMode[],
  purpose: string | undefined,
  expiresAt: Date | undefined,
): AccessGrant {
  return {
    agent: agent.type === "webid" ? agent.id : { public: true },
    modes: [...modes],
    ...(purpose !== undefined && { purpose }),
    ...(expiresAt !== undefined && { expires: new Date(expiresAt.getTime()) }),
  };
}

async function plan(
  url: string,
  desired: Map<string, Desired>,
  options: LwsSetGrantsOptions,
  access: Lws,
  pending: Announcement[],
): Promise<Plan> {
  const state = await read(url, options, access);
  if (options.expected !== undefined) {
    const expected = options.expected;
    const token =
      typeof expected.version === "string" && expected.url === url
        ? expected.version
        : Object.hasOwn(expected, url)
          ? expected[url as keyof typeof expected]
          : undefined;
    if (token !== state.version)
      throw roleError("conflict", url, "Grant snapshot is stale or does not cover this URL");
  }
  const current = groups(state.entries);
  const comments = groups(state.comments ?? []);
  const changes: Change[] = [];
  /** Announce a role this plan gives or changes; an unchanged selection stays silent. */
  const told = (wanted: Desired) => {
    if (typeof wanted.grant.agent === "string")
      pending.push({ url, agent: wanted.grant.agent, role: wanted.role });
  };
  /** A record is deleted whole, so it may only hold the grants being replaced. */
  const whole = (target: string, entries: readonly Entry[], group: Group, key: string) => {
    for (const entry of entries) {
      const agent: AgentRef =
        typeof entry.agent === "string" ? { type: "webid", id: entry.agent } : { type: "public" };
      if (
        group.ids.has(entry.id as string) &&
        groupKey(agent, entry.purpose, entry.expires) !== key
      )
        throw roleError(
          "unsupported",
          target,
          "A grant record holding several grants cannot be edited as one role",
        );
    }
    return [...group.ids].sort();
  };
  for (const [key, group] of current) {
    const wanted = desired.get(key);
    const role = roleOf(group, options, comments.get(key));
    // An unchanged selection keeps its records, including many-to-one chatroom modes.
    if (wanted && (role === wanted.role || sameModes(group.modes, wanted.modes))) continue;
    // A richer explicit grant cannot silently disappear through a lossy role projection.
    if (role === undefined)
      throw roleError("unsupported", url, "Partial permissions need a richer policy model");
    changes.push({
      url,
      revoke: whole(url, state.entries, group, key),
      ...(wanted && { share: wanted.grant }),
    });
    if (wanted) told(wanted);
  }
  for (const [key, wanted] of desired)
    if (!current.has(key)) {
      changes.push({ url, revoke: [], share: wanted.grant });
      told(wanted);
    }
  const container = options.commentsContainer;
  if (container !== undefined) {
    const listed = state.comments as readonly Entry[];
    for (const key of new Set([...current.keys(), ...desired.keys()])) {
      const wanted = desired.get(key);
      const group = comments.get(key);
      if (wanted?.role === "commenter") {
        if (group?.modes.has("append") || group?.modes.has("write")) continue;
        changes.push({
          url: container,
          revoke: [],
          share: { ...wanted.grant, modes: ["append"] },
        });
        told(wanted);
        continue;
      }
      const before = current.get(key);
      if (!before || !group) continue;
      // An agent leaving the selection keeps no comment access behind a row that is gone.
      const leaving = wanted === undefined;
      if (!leaving && roleOf(before, options, group) !== "commenter") continue;
      if (group.modes.has("write"))
        throw roleError("unsupported", container, "Comments Write cannot be revoked as Append");
      const rest = leaving ? [] : [...group.modes].filter((mode) => mode !== "append");
      changes.push({
        url: container,
        revoke: whole(container, listed, group, key),
        ...(rest.length > 0 && {
          share: constrained(group.agent, rest, group.purpose, group.expiresAt),
        }),
      });
    }
  }
  // Removals first: a failure part-way never leaves a revoked grant waiting behind a new one.
  changes.sort((a, b) => Number(a.share !== undefined) - Number(b.share !== undefined));
  return { url, version: state.version, changes };
}

/**
 * Full-set role diff over LWS ODRL grants. The whole selection is validated before any request;
 * `expiresAt` and `purpose` are written as grant constraints. Each resource is re-read just
 * before its writes and refused (`conflict`) when it changed. A batch is not atomic: per
 * resource, replaced records are revoked before their replacement is shared.
 */
export async function setLwsGrants(
  urls: string[],
  grants: RoleGrant[],
  options: LwsSetGrantsOptions,
): Promise<SetGrantsResult> {
  const desired = selection(grants, options);
  const access = client(options);
  const result: SetGrantsResult = { applied: [], failed: [], notification: notification(options) };
  const pending: Announcement[] = [];
  const plans: Plan[] = [];
  for (const url of new Set(urls)) {
    try {
      plans.push(await plan(url, desired, options, access, pending));
    } catch (error) {
      result.failed.push({ url, error });
    }
  }
  for (const { url, version: planned, changes } of plans) {
    try {
      if (changes.length > 0 && (await read(url, options, access)).version !== planned)
        throw roleError("conflict", url, "Grants changed before apply");
      for (const change of changes) {
        for (const id of change.revoke) await access.revoke(change.url, id);
        if (change.share) await access.share(change.url, change.share, {});
      }
      result.applied.push(url);
    } catch (error) {
      result.failed.push({ url, error });
    }
  }
  await announce(result, pending, options);
  return result;
}
