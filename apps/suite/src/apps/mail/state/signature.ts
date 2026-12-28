// AUTHORED-BY Claude Opus 5.6
import type { PodSession } from "@/lib/session/pod-session";

/** The signature is a setting of this device, for each signed-in account and storage. */
export const SIGNATURE_PREFIX = "suite.mail.signature.v1.";
/** A longer one would crowd the message out of the link that hands it to an email app. */
export const MAX_SIGNATURE = 500;
/** The line that mail apps put between a message and its signature. */
const SEPARATOR = "\n\n-- \n";

type Owner = Pick<PodSession, "webId" | "storageUrl">;
const signatureKey = ({ webId, storageUrl }: Owner) =>
  `${SIGNATURE_PREFIX}${webId}\u0000${storageUrl}`;

export function readSignature(owner: Owner): string {
  try {
    return localStorage.getItem(signatureKey(owner)) ?? "";
  } catch {
    return ""; /* Private browsing may block storage. */
  }
}
/** Whether it could be kept. */
export function saveSignature(owner: Owner, signature: string): boolean {
  try {
    if (signature.trim()) localStorage.setItem(signatureKey(owner), signature);
    else localStorage.removeItem(signatureKey(owner));
    return true;
  } catch {
    return false;
  }
}
/** What a new message opens with: the signature, and under it what is quoted. */
export const signed = (signature: string, quoted = "") =>
  signature.trim() ? `${SEPARATOR}${signature.trim()}${quoted}` : quoted;
/** Where the writing goes on in a saved draft: above its signature, or at its end. */
export function writingEnd(text: string): number {
  const at = text.lastIndexOf(SEPARATOR);
  return at < 0 ? text.length : at;
}
