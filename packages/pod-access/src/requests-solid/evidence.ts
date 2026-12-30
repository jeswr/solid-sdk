// AUTHORED-BY GPT-6.3 Astra
import type { AccessModesSnapshot } from "../roles/types.js";

/** The server's storage boundary and the exact WebID whose profile confirms it. */
export interface StorageOwner {
  storageRoot: string;
  owner: string;
}

/**
 * Read public evidence only. Check the nearest server-established storage, its declared
 * owner (CSS fallback to that storage's profile/card#me) and that WebID's pim:storage.
 * Returns undefined on uncertainty. Supply a pristine, guarded, unauthenticated transport.
 * This does not establish who wrote a particular document or authorise a session fetch.
 */
export async function verifyStorageOwner(
  target: string,
  options: { publicFetch: typeof fetch; signal?: AbortSignal },
): Promise<StorageOwner | undefined> {
  throw new Error("Storage owner verification unavailable");
}

/** A trusted session and deployment. ACP requires an explicit CSS assertion. */
export interface PolicyEvidenceOptions {
  fetch: typeof fetch;
  storageRoot: string;
  owner: string;
  model: "wac" | "acp";
  acpDialect?: "css";
  signal?: AbortSignal;
}

/** Strong validators for the resource and its own advertised policy, plus effective modes.
 * A null policyEtag means verified absence. The opaque version is for kind "resource".
 * Sources include governing policies, with their separate validators. */
export interface PolicyEvidence extends AccessModesSnapshot {
  model: "wac" | "acp";
  etag: string;
  control: string;
  policyEtag: string | null;
  sources: readonly { resource: string; control: string; etag: string }[];
  sealed: boolean;
  securing: boolean;
}

/**
 * GET/HEAD only. Refuse ambiguous discovery, weak validators, unsupported policies, other
 * controllers, unsafe policy self-management or non-owner inherited access. For CSS ACP
 * check every ancestor to the origin. The caller still checks direct and member modes.
 */
export async function readPolicyEvidence(
  url: string,
  options: PolicyEvidenceOptions,
): Promise<PolicyEvidence> {
  throw new Error("Access verification unavailable");
}
