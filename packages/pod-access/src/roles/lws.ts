// AUTHORED-BY Claude Opus 5.5
// SDK-APP-04 role layer over LWS ODRL access grants: project grant records to roles and apply a
// full role selection as grant records, through the public StorageClient only.
import type { StorageClient } from "@jeswr/storage-client";
import { StorageError } from "@jeswr/storage-client";
import { iri, type ListedRecord, lwsCore } from "../lws.js";
import type { Notify } from "../notify.js";
import { agentUrl } from "../requests-solid/http.js";
import type { AccessGrant, AccessMode, AccessRequest, LwsReadEvidence } from "../types.js";
import { type Announcement, deliver } from "./announce.js";
import { roleError } from "./errors.js";
import { rolesToModes } from "./mapping.js";
import { isCanonicalTarget, isReservedTarget, reservedTargets } from "./targets.js";
import type { AgentRef, ResourceKind, Role, RoleGrant, SetGrantsResult } from "./types.js";

export { isReservedTarget, reservedTargets } from "./targets.js";

const PUBLIC = "http://xmlns.com/foaf/0.1/Agent";

/** The LWS storage the role layer works on; authentication stays in storage-client. */
export interface LwsRolesOptions {
  storage: StorageClient;
  /** Canonical storage identifier (`description.id`), which can differ from `storage.root`. */
  storageId: string;
  kind?: ResourceKind;
  /** The resource's comments container; required for commenters on a document. */
  commentsContainer?: string;
}
/** Access on a resource, or on its comments container, that no role row shows. */
export interface LwsKeptGrant {
  url: string;
  agent: AgentRef;
  /**
   * `comments-only`: comments-container access that the agent's rows do not account for (no role
   * on the resource, or more than its role includes); `unprojected`: access on the resource that
   * no role expresses.
   */
  reason: "comments-only" | "unprojected";
}
/** Grants on one resource as roles, with an opaque version token over the records read. */
export interface LwsGrantSnapshot extends Partial<LwsReadEvidence> {
  readonly url: string;
  grants: RoleGrant[];
  readonly version: string;
  /**
   * Agents holding access that `grants` does not show, one entry per agent: display them beside
   * the rows so the list is not read as complete. Informational only; `setLwsGrants` ignores it.
   */
  readonly unshown: LwsKeptGrant[];
}
export interface LwsSetGrantsOptions extends LwsRolesOptions {
  /** Read-modify-write baseline: a snapshot, or a version per selected URL. */
  expected?: Omit<LwsGrantSnapshot, "unshown"> | Readonly<Record<string, string>>;
  /** The caller's WebID: the notification actor, never notified itself. */
  webId?: string;
  notify?: boolean;
  message?: string;
  /** Required with `notify`: LWS storage has no session fetch to build a default notifier. */
  notifier?: Notify;
}

type Core = ReturnType<typeof lwsCore>;
type Strict = ListedRecord & { grants: AccessRequest[] };
interface Contribution {
  record: Strict;
  key: string;
  agent: AgentRef;
  modes: AccessMode[];
  purpose?: string;
  expires?: Date;
}
interface Group {
  agent: AgentRef;
  modes: Set<AccessMode>;
  records: Strict[];
  purpose?: string;
  expires?: Date;
}

/** Refuse a target spelled other than canonically (see `isCanonicalTarget`). */
export function canonicalTarget(target: string): void {
  if (!isCanonicalTarget(target))
    throw roleError(
      "unsupported",
      target,
      "LWS targets must be canonical: no query, fragment, empty or dot segment, or encoded unreserved character",
    );
}
export function core(options: LwsRolesOptions): Core {
  return lwsCore({ storage: options.storage, storageId: options.storageId });
}
export function lwsAgentKey(agent: AccessRequest["agent"]): string {
  return typeof agent === "string" ? agent : PUBLIC;
}
export function agentRef(agent: AccessRequest["agent"]): AgentRef {
  return typeof agent === "string" ? { type: "webid", id: agent } : { type: "public" };
}
function constraintKey(purpose: string | undefined, expires: Date | undefined): string {
  return JSON.stringify([purpose ?? null, expires?.toISOString() ?? null]);
}

/** LWS modes for a role. Managers need Control, which ODRL grants cannot express. */
export function lwsModes(role: Role, kind: ResourceKind, commentsContainer?: string) {
  if (role === "manager")
    throw roleError("unsupported", "", "LWS access grants cannot express the manager role");
  const mapped = rolesToModes(role, kind, commentsContainer ? { commentsContainer } : {});
  return {
    resource: [...mapped.resource] as AccessMode[],
    comments: [...mapped.comments] as AccessMode[],
  };
}

/** The role a set of resource modes fully expresses; delete or stray modes never round up. */
export function lwsRole(
  modes: ReadonlySet<AccessMode>,
  kind: ResourceKind,
  commenter: boolean,
): Role | undefined {
  if (!modes.has("read") || modes.has("delete") || modes.has("control")) return undefined;
  if (modes.size === 1) return commenter ? "commenter" : "viewer";
  const edits =
    kind === "chatroom" ? modes.has("append") : modes.has("write") && modes.has("append");
  return edits ? "editor" : undefined;
}

function contributions(records: readonly Strict[], target: string): Contribution[] {
  return records.flatMap((record) =>
    record.grants
      .filter((g) => g.target === target)
      .map((g) => ({
        record,
        key: lwsAgentKey(g.agent),
        agent: agentRef(g.agent),
        modes: [...g.modes],
        ...(g.purpose !== undefined && { purpose: g.purpose }),
        ...(g.expires !== undefined && { expires: g.expires }),
      })),
  );
}
/** Per agent, per (purpose, expiry): the combined modes and contributing records. */
function groups(list: readonly Contribution[]): Map<string, Map<string, Group>> {
  const result = new Map<string, Map<string, Group>>();
  for (const c of list) {
    const byKey = result.get(c.key) ?? new Map<string, Group>();
    result.set(c.key, byKey);
    const key = constraintKey(c.purpose, c.expires);
    const group = byKey.get(key) ?? {
      agent: c.agent,
      modes: new Set<AccessMode>(),
      records: [],
      ...(c.purpose !== undefined && { purpose: c.purpose }),
      ...(c.expires !== undefined && { expires: c.expires }),
    };
    byKey.set(key, group);
    for (const mode of c.modes) group.modes.add(mode);
    if (!group.records.includes(c.record)) group.records.push(c.record);
  }
  return result;
}
/** Exactly Append on the comments container under the same constraints makes a commenter. */
function commenterGroup(
  comments: Map<string, Map<string, Group>>,
  agent: string,
  key: string,
): boolean {
  const group = comments.get(agent)?.get(key);
  return group !== undefined && group.modes.size === 1 && group.modes.has("append");
}

interface State {
  url: string;
  records: Strict[];
  resource: Map<string, Map<string, Group>>;
  comments: Map<string, Map<string, Group>>;
  version: string;
}
/** Use exactly the same target scope for the display limit and the version token. */
function matchesScope(url: string, comments: string | undefined) {
  return (grant: AccessRequest) => grant.target === url || grant.target === comments;
}
function state(records: Strict[], url: string, options: LwsRolesOptions): State {
  const comments = options.commentsContainer;
  const matches = matchesScope(url, comments);
  const relevant = records
    .filter((r) => r.grants.some(matches))
    .map((r) => [r.id, r.etag])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return {
    url,
    records,
    resource: groups(contributions(records, url)),
    comments: comments ? groups(contributions(records, comments)) : new Map(),
    version: JSON.stringify(["lws", url, options.kind ?? "resource", comments ?? null, relevant]),
  };
}
function project(s: State, options: LwsRolesOptions): RoleGrant[] {
  const kind = options.kind ?? "resource";
  const rows: RoleGrant[] = [];
  for (const [agent, byKey] of s.resource)
    for (const [key, group] of byKey) {
      const role = lwsRole(group.modes, kind, commenterGroup(s.comments, agent, key));
      if (role === undefined) continue;
      for (const record of [...group.records].sort((a, b) => a.id.localeCompare(b.id)))
        rows.push({
          agent: group.agent,
          role,
          inherited: false,
          source: record.id,
          ...(group.purpose !== undefined && { purpose: group.purpose }),
          ...(group.expires !== undefined && { expiresAt: new Date(group.expires.getTime()) }),
        });
    }
  return rows;
}

/**
 * Agents whose access `project` does not show in full. An agent with resource access that fits no
 * role is `unprojected`; otherwise an agent with comments-container access that is not the Append
 * of one of its commenter rows is `comments-only`. Reads state only.
 */
function unshown(s: State, options: LwsRolesOptions): LwsKeptGrant[] {
  const kind = options.kind ?? "resource";
  const result: LwsKeptGrant[] = [];
  for (const agent of new Set([...s.resource.keys(), ...s.comments.keys()])) {
    const current = [...(s.resource.get(agent) ?? new Map<string, Group>())];
    const commentGroups = [...(s.comments.get(agent) ?? new Map<string, Group>())];
    const partial = current.find(
      ([key, group]) =>
        lwsRole(group.modes, kind, commenterGroup(s.comments, agent, key)) === undefined,
    );
    if (partial !== undefined) {
      result.push({ url: s.url, agent: partial[1].agent, reason: "unprojected" });
      continue;
    }
    const extra = commentGroups.find(([key]) => {
      const group = s.resource.get(agent)?.get(key);
      return (
        group === undefined ||
        lwsRole(group.modes, kind, commenterGroup(s.comments, agent, key)) !== "commenter"
      );
    });
    if (extra !== undefined)
      result.push({ url: s.url, agent: extra[1].agent, reason: "comments-only" });
  }
  return result;
}

function validateScope(c: Core, url: string, options: LwsRolesOptions): void {
  c.service("accessGrants");
  c.scoped(url);
  if (options.commentsContainer !== undefined) c.scoped(options.commentsContainer);
}

async function load(c: Core, url: string, options: LwsRolesOptions): Promise<State> {
  validateScope(c, url, options);
  return state(await c.records("AccessGrant"), url, options);
}

/**
 * Read one resource's LWS grants as roles. Every record targets exact resources, so rows are
 * never inherited; `source` is the grant record. Modes that fit no role (Delete, Create alone,
 * Modify without Create) are omitted, never rounded up. `unshown` names each agent holding such
 * access, or comments-container access its rows do not account for. With `allowPartial`, a
 * partial listing keeps the known rows for display and has no usable write version.
 */
export function readLwsGrants(
  url: string,
  options: LwsRolesOptions & { allowPartial: true },
): Promise<LwsGrantSnapshot & LwsReadEvidence>;
export function readLwsGrants(
  url: string,
  options: LwsRolesOptions & { allowPartial?: boolean },
): Promise<LwsGrantSnapshot>;
export async function readLwsGrants(
  url: string,
  input: LwsRolesOptions & { allowPartial?: boolean },
): Promise<LwsGrantSnapshot> {
  const options = { ...input };
  const c = core(options);
  validateScope(c, url, options);
  const { records, ...evidence } =
    options.allowPartial === true
      ? await c.listRecords("AccessGrant", matchesScope(url, options.commentsContainer))
      : { records: await c.records("AccessGrant") };
  const s = state(
    records.filter((record): record is Strict => record.grants !== null),
    url,
    options,
  );
  return {
    url,
    grants: project(s, options),
    // A strict version is always a JSON array, so even a version-only baseline cannot match.
    version: "partial" in evidence && evidence.partial ? "partial" : s.version,
    unshown: unshown(s, options),
    ...evidence,
  };
}

interface Desired {
  agent: AgentRef;
  role: Role;
  purpose?: string;
  expires?: Date;
}
/** Validate the whole selection before any I/O. */
function selection(grants: readonly RoleGrant[], options: LwsSetGrantsOptions) {
  const desired = new Map<string, Desired>();
  for (const grant of grants) {
    if (grant.inherited) throw roleError("inherited-grant", grant.source, "LWS grants are exact");
    let key: string;
    if (grant.agent.type === "webid") {
      iri(grant.agent.id);
      // foaf:Agent and the Solid agent classes (acp:PublicAgent, acp:/acl:AuthenticatedAgent).
      try {
        agentUrl(grant.agent.id);
      } catch {
        throw roleError("unsupported", "", "Agent classes cannot be granted as a WebID");
      }
      key = grant.agent.id;
    } else if (grant.agent.type === "public") key = PUBLIC;
    else throw roleError("unsupported", "", "LWS grants support WebIDs and the public only");
    lwsModes(grant.role, options.kind ?? "resource", options.commentsContainer);
    if (grant.purpose !== undefined) iri(grant.purpose);
    if (
      grant.expiresAt !== undefined &&
      (!(grant.expiresAt instanceof Date) || !Number.isFinite(grant.expiresAt.getTime()))
    )
      throw new TypeError("Expected a valid expiry date");
    const value: Desired = {
      agent: key === PUBLIC ? { type: "public" } : { type: "webid", id: key },
      role: grant.role,
      ...(grant.purpose !== undefined && { purpose: grant.purpose }),
      ...(grant.expiresAt !== undefined && { expires: new Date(grant.expiresAt.getTime()) }),
    };
    const previous = desired.get(key);
    // Rows read back repeat per contributing record; different choices for one agent cannot apply.
    if (
      previous &&
      (previous.role !== value.role ||
        constraintKey(previous.purpose, previous.expires) !==
          constraintKey(value.purpose, value.expires))
    )
      throw roleError("unsupported", "", "LWS roles allow one role per agent");
    desired.set(key, value);
  }
  return desired;
}

/**
 * `kept` lists agents whose access this call left as it was because no role shows it; inspect it
 * before claiming exclusivity.
 */
export interface LwsSetGrantsResult extends SetGrantsResult {
  kept: LwsKeptGrant[];
}
interface Plan {
  deletes: Strict[];
  creates: { target: string; grant: AccessGrant }[];
  announcements: Announcement[];
  kept: LwsKeptGrant[];
}
function exclusive(record: Strict, target: string, agent: string): boolean {
  return record.grants.every((g) => g.target === target && lwsAgentKey(g.agent) === agent);
}
function plan(s: State, desired: Map<string, Desired>, options: LwsSetGrantsOptions): Plan {
  const kind = options.kind ?? "resource";
  const comments = options.commentsContainer;
  const result: Plan = { deletes: [], creates: [], announcements: [], kept: [] };
  const remove = (records: Iterable<Strict>, target: string, agent: string) => {
    for (const record of records) {
      if (!exclusive(record, target, agent))
        throw roleError(
          "unsupported",
          s.url,
          "A grant record that also covers another resource or agent cannot change here",
        );
      if (!result.deletes.includes(record)) result.deletes.push(record);
    }
  };
  for (const agent of new Set([...s.resource.keys(), ...s.comments.keys(), ...desired.keys()])) {
    const wanted = desired.get(agent);
    const current = [...(s.resource.get(agent) ?? new Map<string, Group>())];
    const roles = current.map(([key, group]) =>
      lwsRole(group.modes, kind, commenterGroup(s.comments, agent, key)),
    );
    const partial = roles.some((role) => role === undefined);
    const commentGroups = [...(s.comments.get(agent)?.values() ?? [])];
    if (wanted === undefined) {
      // Comments-container access with no role on this resource is not shown: leave and report it.
      if (current.length === 0) {
        result.kept.push({
          url: s.url,
          agent: (commentGroups[0] as Group).agent,
          reason: "comments-only",
        });
        continue;
      }
      // Unprojected (partial or Delete) access was never shown as a role; it stays untouched.
      if (partial) {
        if (roles.some((role) => role !== undefined))
          throw roleError("unsupported", s.url, "Partial grants need a richer policy model");
        result.kept.push({
          url: s.url,
          agent: (current[0] as [string, Group])[1].agent,
          reason: "unprojected",
        });
        continue;
      }
    } else {
      if (partial)
        throw roleError("unsupported", s.url, "Partial grants need a richer policy model");
      const key = constraintKey(wanted.purpose, wanted.expires);
      // Unchanged role and constraints: nothing is replanned. Comments access the role does not
      // account for (beyond Append, or under other constraints) is left as it is and reported.
      if (current.length === 1 && current[0]?.[0] === key && roles[0] === wanted.role) {
        const extra = commentGroups.filter(
          (g) => wanted.role !== "commenter" || constraintKey(g.purpose, g.expires) !== key,
        );
        if (extra.length > 0)
          result.kept.push({ url: s.url, agent: wanted.agent, reason: "comments-only" });
        continue;
      }
      if (!roles.includes(wanted.role) && wanted.agent.type === "webid")
        result.announcements.push({ url: s.url, agent: wanted.agent.id, role: wanted.role });
    }
    remove(
      current.flatMap(([, group]) => group.records),
      s.url,
      agent,
    );
    // An agent leaving the commenter role also leaves the comments container (never more).
    if (commentGroups.some((g) => g.modes.size !== 1 || !g.modes.has("append")))
      throw roleError("unsupported", s.url, "Comments access beyond Append cannot change here");
    remove(
      commentGroups.flatMap((group) => group.records),
      comments as string,
      agent,
    );
    if (wanted) {
      const modes = lwsModes(wanted.role, kind, comments);
      const grant = (values: AccessMode[]): AccessGrant => ({
        agent: wanted.agent.type === "webid" ? wanted.agent.id : { public: true },
        modes: values,
        ...(wanted.purpose !== undefined && { purpose: wanted.purpose }),
        ...(wanted.expires !== undefined && { expires: wanted.expires }),
      });
      result.creates.push({ target: s.url, grant: grant(modes.resource) });
      if (modes.comments.length)
        result.creates.push({ target: comments as string, grant: grant(modes.comments) });
    }
  }
  return result;
}

function expectedToken(
  expected: NonNullable<LwsSetGrantsOptions["expected"]>,
  url: string,
): string | undefined {
  if (typeof expected.version === "string" && expected.url === url) return expected.version;
  return Object.hasOwn(expected, url) ? (expected as Record<string, string>)[url] : undefined;
}

/**
 * Apply a full role selection to each LWS resource: revoke changed or removed agents' grant
 * records (conditional DELETE), then create one record per new role. Each resource is re-read,
 * version-checked and planned immediately before its writes; failures are per URL.
 */
export async function setLwsGrants(
  urls: string[],
  grants: RoleGrant[],
  options: LwsSetGrantsOptions,
): Promise<LwsSetGrantsResult> {
  const c = core(options);
  c.service("accessGrants");
  const reserved = reservedTargets(options.storage);
  for (const url of [
    ...urls,
    ...(options.commentsContainer !== undefined ? [options.commentsContainer] : []),
  ]) {
    c.scoped(url);
    canonicalTarget(url);
    if (isReservedTarget(url, reserved))
      throw roleError("unsupported", url, "Access services cannot be shared");
  }
  const desired = selection(grants, options);
  if (options.notify === true && (options.notifier === undefined || options.webId === undefined))
    throw new TypeError("LWS notifications need a notifier and the caller's webId");
  const result: LwsSetGrantsResult = {
    applied: [],
    failed: [],
    kept: [],
    notification: {
      requested: options.notify ?? false,
      delivered: false,
      ...(options.message !== undefined && { message: options.message }),
    },
  };
  const announcements: Announcement[] = [];
  for (const url of new Set(urls)) {
    try {
      const s = await load(c, url, options);
      if (options.expected !== undefined && expectedToken(options.expected, url) !== s.version)
        throw roleError("conflict", url, "Grant snapshot is stale or does not cover this URL");
      const steps = plan(s, desired, options);
      // Revoke before share: a failure part-way leaves less access, never more.
      for (const record of steps.deletes) {
        const etag = record.etag?.trim();
        if (!etag || etag === "*")
          throw new StorageError("precondition-required", {
            url: record.id,
            method: "DELETE",
            status: 428,
          });
        await options.storage.delete(record.id, { ifMatch: record.etag as string });
      }
      for (const { target, grant } of steps.creates) await c.client.share(target, grant, {});
      result.applied.push(url);
      result.kept.push(...steps.kept);
      announcements.push(...steps.announcements);
    } catch (error) {
      result.failed.push({ url, error });
    }
  }
  if (options.notify === true) {
    const deliveries = await deliver(announcements, result.applied, {
      webId: options.webId as string,
      notifier: options.notifier as Notify,
      ...(options.message !== undefined && { message: options.message }),
    });
    result.notification.deliveries = deliveries;
    result.notification.delivered =
      deliveries.length > 0 && deliveries.every((d) => d.result.delivered);
  }
  return result;
}
