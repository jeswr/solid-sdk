// AUTHORED-BY Claude Fable 5.2
// decide() for both protocols (SDK-APP-04): LWS approvals are ODRL AccessGrants written here;
// Solid decisions are the ./requests-solid pipeline (SDK-APP-06), reached through this entry.
import type { StorageClient } from "@jeswr/storage-client";
import { createLwsAccess, iri } from "../lws.js";
import {
  type DecideOptions,
  type DecisionResult,
  decide as decideSolid,
  type RequestDecision,
} from "../requests-solid/approval.js";
import type { AccessGrant, AccessRequest, Mode } from "../types.js";
import { roleError } from "./errors.js";
import { modesToRole, rolesToModes } from "./mapping.js";
import type { ResourceKind, Role, RoleError } from "./types.js";

/** An owner's decision on an LWS access request. */
export interface LwsDecision {
  approve: boolean;
  /** Viewer narrows a wider request. A role above what was requested is refused. */
  role?: "viewer" | "editor";
  /**
   * Written as the grant's expiry constraint; defaults to the expiry the request asked for. A
   * time after the request's own expiry, or one that has already passed, is refused.
   */
  expiresAt?: Date;
}
export interface LwsDecideOptions {
  storage: StorageClient;
  /** Canonical storage identifier (`description.id`). */
  storageId: string;
  kind?: ResourceKind;
  /**
   * Required to approve: the entries of this request exactly as the owner reviewed them (every
   * `access.requests()` entry whose `id` is the request's). The request is re-read and compared
   * with them (agent, resource, modes, purpose, expiry); any difference refuses the approval
   * with `conflict` before anything is written. A denial ignores it.
   */
  expected?: readonly AccessRequest[];
  /** The clock used to refuse an approval that has already expired. */
  now?: () => Date;
}
/** One AccessGrant an approval wrote (or found from an earlier run). */
export interface LwsApprovedGrant {
  target: string;
  /** The grant record. */
  url: string;
  /** The agent the grant names. */
  agent: string;
  role: Role;
  /** The expiry constraint written on this grant; absent when it has none. */
  expiresAt?: Date;
}
export interface LwsDecisionResult {
  status: "approved" | "denied";
  /** One AccessGrant per requested resource; empty for a denial. */
  grants: LwsApprovedGrant[];
  /**
   * The request record was deleted: by a denial, or after every grant of an approval was
   * written. False when it was already gone, or when an approval could not delete it (it is
   * then still listed; approve again or deny to clear it).
   */
  dismissed: boolean;
  /** The effective expiry, when every grant carries the same one. */
  expiresAt?: Date;
}
/**
 * An approval that failed after writing grants. Every grant this call wrote was withdrawn
 * again unless `grants` names it: those records are still in force and must be revoked by the
 * caller. Grants found from an earlier approval are never withdrawn and never listed here.
 */
export interface LwsApprovalError extends RoleError {
  code: "approval-failed";
  /** Grants written by this call that could not be withdrawn; empty when `rolledBack`. */
  grants: LwsApprovedGrant[];
  rolledBack: boolean;
  /** The failure that stopped the approval. */
  cause: unknown;
  /** Why each grant in `grants` could not be withdrawn, in the same order. */
  rollbackErrors: unknown[];
}

const ORDER: readonly Role[] = ["viewer", "commenter", "editor", "manager"];

/** What an approval grants from a request: everything an owner reviews, in a stable order. */
function fingerprint(entries: readonly AccessRequest[]): string {
  return JSON.stringify(
    entries
      .map((entry) =>
        JSON.stringify([
          entry.target,
          entry.agent,
          [...new Set(entry.modes)].sort(),
          entry.purpose ?? null,
          entry.expires?.getTime() ?? null,
        ]),
      )
      .sort(),
  );
}
/** Snapshot the reviewed entries; they must all belong to the request being decided. */
function reviewed(expected: unknown, id: string): string {
  if (
    !Array.isArray(expected) ||
    expected.length === 0 ||
    expected.some(
      (entry) =>
        entry === null ||
        typeof entry !== "object" ||
        entry.id !== id ||
        typeof entry.target !== "string" ||
        !Array.isArray(entry.modes) ||
        (entry.expires !== undefined &&
          !(entry.expires instanceof Date && Number.isFinite(entry.expires.getTime()))),
    )
  )
    throw new TypeError(
      "An LWS approval needs options.expected: the reviewed entries of this request",
    );
  return fingerprint(expected as AccessRequest[]);
}

async function decideLws(
  request: { id: string },
  decision: LwsDecision,
  options: LwsDecideOptions,
): Promise<LwsDecisionResult> {
  // Copy the decision before the first await, so later caller mutations cannot change it.
  const id = request.id;
  iri(id);
  const approve = decision.approve;
  const chosen = decision.role;
  if (
    typeof approve !== "boolean" ||
    (chosen !== undefined && !["viewer", "editor"].includes(chosen))
  )
    throw new TypeError("A decision needs approve and an optional viewer or editor role");
  const expiresAt = decision.expiresAt;
  if (
    expiresAt !== undefined &&
    !(expiresAt instanceof Date && Number.isFinite(expiresAt.getTime()))
  )
    throw new TypeError("expiresAt must be a valid Date");
  const expiry = expiresAt && new Date(expiresAt.getTime());
  const access = createLwsAccess({ storage: options.storage, storageId: options.storageId });
  // Deny: the request record is deleted without decoding it; nothing is granted.
  if (!approve) return { status: "denied", grants: [], dismissed: await access.dismiss(id) };
  // An approval is bound to what the owner reviewed. There is no way to approve without it.
  const consented = reviewed(options.expected, id);
  const now = (options.now?.() ?? new Date()).getTime();
  const kind = options.kind ?? "resource";
  const record = (await access.requestRecords()).find((entry) => entry.id === id);
  if (record === undefined) throw roleError("conflict", id, "The access request no longer exists");
  if (record.status === "unreadable")
    throw roleError("unsupported", id, "The access request cannot be read; deny it to remove it");
  // The request service is untrusted: the re-read record must still say what was reviewed.
  const entries = record.requests;
  if (fingerprint(entries) !== consented)
    throw roleError("conflict", id, "The access request changed after it was reviewed");
  const context = { model: "odrl-grants" } as const;
  // Check every requested resource before the first grant is written.
  const planned = entries.map((entry) => {
    const agent = entry.agent;
    if (typeof agent !== "string")
      throw roleError("unsupported", entry.target, "A request for public access is never approved");
    const asked = modesToRole(
      entry.modes.filter((mode): mode is Mode => mode !== "delete"),
      kind,
      context,
    );
    if (asked === undefined)
      throw roleError("unsupported", entry.target, "The requested modes match no sharing role");
    const role = chosen ?? asked;
    if (ORDER.indexOf(role) > ORDER.indexOf(asked))
      throw roleError("unsupported", entry.target, "An approval never exceeds the request");
    if (
      expiry !== undefined &&
      entry.expires !== undefined &&
      expiry.getTime() > entry.expires.getTime()
    )
      throw roleError("unsupported", entry.target, "An approval never outlasts the request");
    const expires = expiry ?? entry.expires;
    if (expires !== undefined && expires.getTime() <= now)
      throw roleError("unsupported", entry.target, "The approval would already have expired");
    const grant: AccessGrant = {
      agent,
      // Only requested modes: a role never adds a mode the requester did not ask for.
      modes: rolesToModes(role, kind, context).resource.filter((mode) =>
        entry.modes.includes(mode),
      ),
      ...(entry.purpose !== undefined && { purpose: entry.purpose }),
      ...(expires !== undefined && { expires }),
    };
    return { target: entry.target, agent, role, grant };
  });
  // One decision is one agent's consent: an envelope naming several agents is not approved whole.
  if (new Set(planned.map((item) => item.agent)).size > 1)
    throw roleError("unsupported", id, "A request naming several agents cannot be approved as one");
  const grants: LwsApprovedGrant[] = [];
  const written: LwsApprovedGrant[] = [];
  try {
    for (const { target, agent, role, grant } of planned) {
      // A replayed approval finds its own earlier grant and writes nothing.
      const existing = (await access.grants(target)).find(
        (entry) =>
          entry.agent === grant.agent &&
          entry.purpose === grant.purpose &&
          entry.expires?.getTime() === grant.expires?.getTime() &&
          [...entry.modes].sort().join() === [...grant.modes].sort().join(),
      );
      const stored = existing ?? (await access.share(target, grant, {}));
      const entry: LwsApprovedGrant = {
        target,
        url: stored.id as string,
        agent,
        role,
        ...(grant.expires !== undefined && { expiresAt: new Date(grant.expires.getTime()) }),
      };
      if (existing === undefined) written.push(entry);
      grants.push(entry);
    }
  } catch (cause) {
    // Never leave an unreported grant: withdraw what this call wrote, newest first.
    const left: LwsApprovedGrant[] = [];
    const rollbackErrors: unknown[] = [];
    for (const entry of written.reverse()) {
      try {
        await access.revoke(entry.target, entry.url);
      } catch (error) {
        left.push(entry);
        rollbackErrors.push(error);
      }
    }
    throw Object.assign(
      roleError(
        "approval-failed",
        id,
        left.length === 0
          ? "The approval failed and every grant it wrote was withdrawn"
          : "The approval failed and some grants it wrote are still in force",
      ),
      { grants: left, rolledBack: left.length === 0, cause, rollbackErrors },
    );
  }
  // The request is decided: remove it so it is no longer listed as pending. Its ETag is the one
  // just compared, so a record that changed meanwhile stays. Failure never undoes the approval.
  const dismissed = await access.dismiss(id, record.etag ?? undefined).catch(() => false);
  const times = new Set(grants.map((entry) => entry.expiresAt?.getTime()));
  const shared = times.size === 1 ? (grants[0] as LwsApprovedGrant).expiresAt : undefined;
  return {
    status: "approved",
    grants,
    dismissed,
    ...(shared !== undefined && { expiresAt: new Date(shared.getTime()) }),
  };
}

/**
 * Decide an access request. With LWS options (`storage` is a storage client) an approval POSTs
 * one AccessGrant per requested resource, carrying the request's agent, purpose and expiry, only
 * when the re-read request still equals `options.expected` (what the owner reviewed), then
 * deletes the request record; a failure part-way withdraws the grants it wrote and throws an
 * `approval-failed` RoleError (`LwsApprovalError`). A denial deletes the request record. With Solid options (`storage` is the storage root URL)
 * this is `decide` from `./requests-solid`.
 */
export function decide(
  request: { id: string },
  decision: RequestDecision,
  options: DecideOptions,
): Promise<DecisionResult>;
export function decide(
  request: { id: string },
  decision: LwsDecision,
  options: LwsDecideOptions,
): Promise<LwsDecisionResult>;
export function decide(
  request: { id: string },
  decision: RequestDecision | LwsDecision,
  options: DecideOptions | LwsDecideOptions,
): Promise<DecisionResult | LwsDecisionResult> {
  return typeof options.storage === "string"
    ? decideSolid(request, decision, options as DecideOptions)
    : decideLws(request, decision, options as LwsDecideOptions);
}
