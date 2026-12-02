// AUTHORED-BY Claude Opus 5.5
// SDK-APP-04 decide() for LWS access requests. The request service is requester-writable, so
// listing tolerates bad records and an approval is bound to the exact record the owner reviewed.
import { StorageError } from "@jeswr/storage-client";
import type { ListedRecord } from "../lws.js";
import { agentUrl } from "../requests-solid/http.js";
import type { AccessMode } from "../types.js";
import { roleError } from "./errors.js";
import {
  core,
  isReservedTarget,
  type LwsRolesOptions,
  lwsAgentKey,
  lwsModes,
  reservedTargets,
} from "./lws.js";
import { isCanonicalTarget } from "./targets.js";
import type { ResourceKind, Role, RoleError } from "./types.js";

/** Most request records one listing reads; more are reported as `truncated`. */
export const MAX_LWS_REQUESTS = 100;

const PUBLIC = "http://xmlns.com/foaf/0.1/Agent";

/** One requested resource: exact target, modes and the request's own constraints. */
export interface LwsRequestedTarget {
  target: string;
  modes: AccessMode[];
  purpose?: string;
  expiresAt?: Date;
}
/**
 * A request record. `version` binds what was listed (record ETag and decoded content); pass the
 * listed entry back to `decideLwsRequest` unchanged. Unreadable records can only be denied or dismissed.
 */
export type LwsRequestEntry =
  | {
      id: string;
      status: "pending";
      /** The single requesting agent (multi-agent envelopes are listed as unreadable). */
      agent: string;
      targets: LwsRequestedTarget[];
      inbox?: string;
      version: string;
    }
  | {
      id: string;
      status: "unreadable";
      reason:
        | "malformed"
        | "container"
        | "multiple-agents"
        | "public"
        | "agent-class"
        | "conflicting-constraints"
        | "non-canonical"
        | "reserved-target";
      version: string;
    };
/** A bounded listing of the request service. */
export interface LwsRequestListing {
  requests: LwsRequestEntry[];
  /** More than MAX_LWS_REQUESTS members are listed; only the first were read. */
  truncated: boolean;
}
export interface LwsDecision {
  approve: boolean;
  /** viewer or editor; omitted grants the highest role the request fully asks for. */
  role?: Role;
  /** At most the request's own expiry, and in the future. Defaults to the request's expiry. */
  expiresAt?: Date;
}
export interface LwsDecideOptions extends LwsRolesOptions {
  now?: () => Date;
  /**
   * The kind of each target, by URL. Unlisted targets are folders when they end in `/`, else
   * `kind` when the request has a single target, else `resource`. `kind` with several targets
   * is refused: it would label every target alike.
   */
  kinds?: Readonly<Record<string, ResourceKind>>;
}
export interface LwsDecisionGrant {
  target: string;
  /** The grant record URL. */
  url: string;
  agent: string;
  role: Role;
  modes: AccessMode[];
  /** The effective expiry written; null when the grant has none. */
  expiresAt: Date | null;
  purpose?: string;
  /** An identical existing grant was reused (a retried approval writes nothing new). */
  reused: boolean;
}
export interface LwsDecisionResult {
  id: string;
  status: "approved" | "denied";
  grants: LwsDecisionGrant[];
  /** Whether the request record was deleted from the request service. */
  requestRemoved: boolean;
}

function iso(date: Date | undefined): string | null {
  return date ? date.toISOString() : null;
}
function entry(record: ListedRecord, reserved: readonly string[]): LwsRequestEntry {
  const base = { id: record.id };
  const unreadable = (reason: Extract<LwsRequestEntry, { status: "unreadable" }>["reason"]) => ({
    ...base,
    status: "unreadable" as const,
    reason,
    version: JSON.stringify(["lws-request", record.id, record.etag]),
  });
  if (record.container) return unreadable("container");
  if (record.grants === null) return unreadable("malformed");
  const agents = new Set(record.grants.map((g) => lwsAgentKey(g.agent)));
  if (agents.size !== 1) return unreadable("multiple-agents");
  const agent = [...agents][0] as string;
  if (agent === PUBLIC) return unreadable("public");
  // Solid agent classes (acp:PublicAgent, acp:/acl:AuthenticatedAgent) name everyone too.
  try {
    agentUrl(agent);
  } catch {
    return unreadable("agent-class");
  }
  // Another spelling of a target (query, `//`, dot segment, `%67`) could name an access service.
  if (record.grants.some((g) => !isCanonicalTarget(g.target))) return unreadable("non-canonical");
  // The access services themselves are never grantable: a grant there could mint more grants.
  if (record.grants.some((g) => isReservedTarget(g.target, reserved)))
    return unreadable("reserved-target");
  const byTarget = new Map<string, LwsRequestedTarget>();
  for (const g of record.grants) {
    const previous = byTarget.get(g.target);
    if (previous && (previous.purpose !== g.purpose || iso(previous.expiresAt) !== iso(g.expires)))
      return unreadable("conflicting-constraints");
    const modes = new Set<AccessMode>([...(previous?.modes ?? []), ...g.modes]);
    byTarget.set(g.target, {
      target: g.target,
      modes: [...modes].sort(),
      ...(g.purpose !== undefined && { purpose: g.purpose }),
      ...(g.expires !== undefined && { expiresAt: g.expires }),
    });
  }
  const targets = [...byTarget.values()].sort((a, b) => a.target.localeCompare(b.target));
  const inbox = record.grants[0]?.inbox;
  return {
    ...base,
    status: "pending",
    agent,
    targets,
    ...(inbox !== undefined && { inbox }),
    version: JSON.stringify([
      "lws-request",
      record.id,
      record.etag,
      agent,
      inbox ?? null,
      targets.map((t) => [t.target, t.modes, t.purpose ?? null, iso(t.expiresAt)]),
    ]),
  };
}

/**
 * List the LWS access request service, reading at most MAX_LWS_REQUESTS members. A member that
 * is a container, cannot be read or decoded, names several agents, the public or an agent class,
 * spells a target non-canonically, targets an access service, or asks for one target under
 * different constraints is listed as `unreadable` instead of failing the listing: anyone may
 * write to the request service. When `truncated`, reach a known request with `readLwsRequest`.
 */
export async function listLwsRequests(options: LwsRolesOptions): Promise<LwsRequestListing> {
  const c = core(options);
  const { records, truncated } = await c.listRequestRecords(MAX_LWS_REQUESTS);
  const reserved = reservedTargets(options.storage);
  return { requests: records.map((r) => entry(r, reserved)), truncated };
}

/**
 * Read one request record by URL (for example from an LDN notification), however far into the
 * listing it is. Only members the advertised request service lists are read; anything else
 * returns undefined. The entry is classified exactly as `listLwsRequests` would list it.
 */
export async function readLwsRequest(
  id: string,
  options: LwsRolesOptions,
): Promise<LwsRequestEntry | undefined> {
  const record = await core(options).findRequestRecord(id);
  return record === undefined ? undefined : entry(record, reservedTargets(options.storage));
}

async function remove(options: LwsRolesOptions, record: ListedRecord): Promise<void> {
  const etag = record.etag?.trim();
  if (!etag || etag === "*")
    throw new StorageError("precondition-required", {
      url: record.id,
      method: "DELETE",
      status: 428,
    });
  await options.storage.delete(record.id, { ifMatch: record.etag as string });
}

/**
 * Delete a listed request record by URL with its current ETag, without decoding it. Ids that are
 * not listed by the advertised request service are never deleted (returns false).
 */
export async function dismissLwsRequest(id: string, options: LwsRolesOptions): Promise<boolean> {
  const record = await core(options).findRequestRecord(id);
  if (record === undefined) return false;
  await remove(options, record);
  return true;
}

/** The modes an approval grants: the chosen role's, never more than requested, never Delete. */
function granted(
  requested: readonly AccessMode[],
  role: Role | undefined,
  kind: ResourceKind,
  id: string,
): { role: Role; modes: AccessMode[] } {
  const asked = new Set(requested);
  const covers = (r: Role) => lwsModes(r, kind).resource.every((m) => asked.has(m));
  if (role !== undefined) {
    if (role !== "viewer" && role !== "editor")
      throw roleError("unsupported", id, "LWS approvals grant the viewer or editor role");
    if (!covers(role))
      throw roleError("unsupported", id, "The role grants more than the request asks for");
    return { role, modes: lwsModes(role, kind).resource };
  }
  for (const candidate of ["editor", "viewer"] as const)
    if (covers(candidate)) return { role: candidate, modes: lwsModes(candidate, kind).resource };
  throw roleError("unsupported", id, "The request asks for no grantable role");
}

/**
 * Decide an LWS access request listed by `listLwsRequests`. Only that record is re-read; it must
 * still match the listed entry's `version` (`conflict` otherwise), so an approval grants exactly
 * what the owner reviewed. Approval creates one grant per target (reusing an identical existing
 * grant), then deletes the request; denial deletes the request. Nothing is ever granted to the
 * public, beyond the request, or past its expiry.
 */
export async function decideLwsRequest(
  reviewed: LwsRequestEntry,
  decision: LwsDecision,
  options: LwsDecideOptions,
): Promise<LwsDecisionResult> {
  if (typeof reviewed?.version !== "string" || typeof reviewed.id !== "string")
    throw new TypeError("Pass the entry listed by listLwsRequests, including its version");
  if (
    decision.expiresAt !== undefined &&
    (!(decision.expiresAt instanceof Date) || !Number.isFinite(decision.expiresAt.getTime()))
  )
    throw new TypeError("Expected a valid expiry date");
  const c = core(options);
  const record = await c.findRequestRecord(reviewed.id);
  if (record === undefined)
    throw roleError("conflict", reviewed.id, "The request is no longer listed");
  const current = entry(record, reservedTargets(options.storage));
  if (current.version !== reviewed.version)
    throw roleError("conflict", reviewed.id, "The request changed after it was reviewed");
  if (!decision.approve) {
    await remove(options, record);
    return { id: record.id, status: "denied", grants: [], requestRemoved: true };
  }
  if (current.status !== "pending")
    throw roleError("unsupported", record.id, "An unreadable request can only be denied");
  const now = (options.now ?? (() => new Date()))().getTime();
  const single = current.targets.length === 1;
  if (options.kind !== undefined && !single)
    throw new TypeError("Pass kinds per target for a request with several targets");
  // Plan every target before the first write.
  const planned = current.targets.map((t) => {
    const kind =
      options.kinds?.[t.target] ??
      (t.target.endsWith("/") ? "folder" : single ? (options.kind ?? "resource") : "resource");
    const { role, modes } = granted(t.modes, decision.role, kind, record.id);
    if (
      decision.expiresAt !== undefined &&
      t.expiresAt !== undefined &&
      decision.expiresAt.getTime() > t.expiresAt.getTime()
    )
      throw new RangeError("The approval cannot last longer than the request asks");
    const expires = decision.expiresAt ?? t.expiresAt;
    if (expires !== undefined && expires.getTime() <= now)
      throw new RangeError("The approval would already have expired");
    return { ...t, role, modes, expires };
  });
  c.service("accessGrants");
  const existing = (await c.records("AccessGrant")).filter((r) =>
    r.grants.every((g) => lwsAgentKey(g.agent) === current.agent),
  );
  const written: LwsDecisionGrant[] = [];
  for (const p of planned) {
    const same = existing.find(
      (r) =>
        r.grants.length > 0 &&
        r.grants.every(
          (g) =>
            g.target === p.target && g.purpose === p.purpose && iso(g.expires) === iso(p.expires),
        ) &&
        [...new Set(r.grants.flatMap((g) => g.modes))].sort().join() ===
          p.modes.slice().sort().join(),
    );
    try {
      const url =
        same?.id ??
        ((
          await c.client.share(
            p.target,
            {
              agent: current.agent,
              modes: p.modes,
              ...(p.purpose !== undefined && { purpose: p.purpose }),
              ...(p.expires !== undefined && { expires: p.expires }),
            },
            {},
          )
        ).id as string);
      written.push({
        target: p.target,
        url,
        agent: current.agent,
        role: p.role,
        modes: p.modes,
        expiresAt: p.expires ? new Date(p.expires.getTime()) : null,
        ...(p.purpose !== undefined && { purpose: p.purpose }),
        reused: same !== undefined,
      });
    } catch (error) {
      if (written.length === 0) throw error;
      // Report what is already live: a later deny only deletes the request, it revokes nothing.
      throw Object.assign(
        roleError("partial-approval", record.id, "The approval stopped part-way"),
        { grants: written, cause: error },
      ) as RoleError & { grants: LwsDecisionGrant[]; cause: unknown };
    }
  }
  let requestRemoved = true;
  try {
    await remove(options, record);
  } catch {
    // The grants stand; a retry of this approval reuses them and removes the request.
    requestRemoved = false;
  }
  return { id: record.id, status: "approved", grants: written, requestRemoved };
}
