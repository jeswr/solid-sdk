// AUTHORED-BY Codex GPT-6
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** The SDK adds the WebID. Keep the pod key within its 64-character namespace limit. */
export function editNamespace(storageUrl: string): string {
  const root = new URL(storageUrl).href;
  return `edits-${bytesToHex(sha256(new TextEncoder().encode(root))).slice(0, 56)}`;
}

export const EDIT_NAMESPACE = /^edits-[a-f0-9]{56}:/;

/** Only an exact pod version can authorize a replacement. */
export const strongVersion = (etag: string | null | undefined): etag is string =>
  typeof etag === "string" && /^"[!#-~\u0080-\u00ff]*"$/.test(etag);
