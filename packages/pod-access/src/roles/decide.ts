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
import type { AccessGrant, Mode } from "../types.js";
import { roleError } from "./errors.js";
import { modesToRole, rolesToModes } from "./mapping.js";
import type { ResourceKind, Role } from "./types.js";

/** An owner's decision on an LWS access request. */
export interface LwsDecision {
  approve: boolean;
  /** Viewer narrows a wider request. A role above what was requested is refused. */
  role?: "viewer" | "editor";
  /** Written as the grant's expiry constraint; defaults to the expiry the request asked for. */
  expiresAt?: Date;
}
export interface LwsDecideOptions {
  storage: StorageClient;
  /** Canonical storage identifier (`description.id`). */
  storageId: string;
  kind?: ResourceKind;
}
export interface LwsDecisionResult {
  status: "approved" | "denied";
  /** One AccessGrant per requested resource; empty for a denial. */
  grants: { target: string; url: string; role: Role }[];
  /** A denial deleted the request record; false when it was already gone. */
  dismissed: boolean;
  expiresAt?: Date;
}

const ORDER: readonly Role[] = ["viewer", "commenter", "editor", "manager"];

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
  // Deny: the request record is deleted; nothing is granted.
  if (!approve) return { status: "denied", grants: [], dismissed: await access.dismiss(id) };
  // The caller's copy of the request is never trusted: approve what the service lists now.
  const entries = (await access.requests()).filter((entry) => entry.id === id);
  if (entries.length === 0) throw roleError("conflict", id, "The access request no longer exists");
  const kind = options.kind ?? "resource";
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
    const expires = expiry ?? entry.expires;
    const grant: AccessGrant = {
      agent,
      // Only requested modes: a role never adds a mode the requester did not ask for.
      modes: rolesToModes(role, kind, context).resource.filter((mode) =>
        entry.modes.includes(mode),
      ),
      ...(entry.purpose !== undefined && { purpose: entry.purpose }),
      ...(expires !== undefined && { expires }),
    };
    return { target: entry.target, role, grant };
  });
  const grants: LwsDecisionResult["grants"] = [];
  for (const { target, role, grant } of planned) {
    // A replayed approval finds its own earlier grant and writes nothing.
    const existing = (await access.grants(target)).find(
      (entry) =>
        entry.agent === grant.agent &&
        entry.purpose === grant.purpose &&
        entry.expires?.getTime() === grant.expires?.getTime() &&
        [...entry.modes].sort().join() === [...grant.modes].sort().join(),
    );
    const written = existing ?? (await access.share(target, grant, {}));
    grants.push({ target, url: written.id as string, role });
  }
  return {
    status: "approved",
    grants,
    dismissed: false,
    ...(expiry !== undefined && { expiresAt: expiry }),
  };
}

/**
 * Decide an access request. With LWS options (`storage` is a storage client) an approval POSTs
 * one AccessGrant per requested resource, carrying the request's agent, purpose and expiry, and
 * a denial deletes the request record. With Solid options (`storage` is the storage root URL)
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
