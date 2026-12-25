// AUTHORED-BY Claude Opus 5.6
import type { AboveThePod } from "./access-detect.js";

/**
 * Asks, as the signed-in owner, for a name that does not exist in the folder that holds the pod at
 * `root`: the shape of pod-auth's `accessAboveStorage(root, { signal })`. Only `"closed"` (the pod
 * refused a request that carried the owner's credentials) counts; any other answer refuses. So does
 * a plain `undefined`, which `auth.accessAboveStorage?.(…)` gives where a session lacks the call.
 */
export type SignedInAbove = (
  root: string,
  signal: AbortSignal | undefined,
) => Promise<"closed" | "open" | "none" | "unknown" | undefined> | undefined;

/**
 * What the folders above an ACP pod give the public inside it. CSS evaluates the member rules of
 * every folder up to the server's root, above the pod too, and a CSS server's public root lets
 * anyone read, write and control everything below it. The answer for a name that does not exist
 * tells: 401 or 403 when the public may not read there, 404 (or a resource) when it may. Asked
 * inside the pod, that includes what the pod's own root passes on; pass the folder that holds the
 * pod as `folder` to ask beside it instead.
 */
export async function publicFromAbove(
  root: string,
  publicFetch: typeof globalThis.fetch,
  signal: AbortSignal | undefined,
  folder: string = root,
): Promise<AboveThePod> {
  if (new URL(root).pathname === "/") return "closed";
  const response = await publicFetch(new URL(crypto.randomUUID(), folder).href, {
    method: "HEAD",
    credentials: "omit",
    redirect: "manual",
    cache: "no-store",
    ...(signal && { signal }),
  });
  if (response.status === 401 || response.status === 403) return "closed";
  return response.ok || response.status === 404 ? "public" : "unknown";
}

/**
 * Whether the folders above an ACP pod pass anything on, as far as the public and the signed-in
 * owner can tell. The owner's own request finds what the public's cannot: a rule for every signed-in
 * account (`acp:AuthenticatedAgent`). It has to be about a name beside the pod, because inside it
 * the owner may read anyway. An answer other than "closed" does not say who the rule is for, so it
 * is "unknown" and never "public". `publicAbove` gives the public's answer (`publicFromAbove`), which
 * the caller may have asked for ahead; the owner's request goes out only once that is "closed". A
 * pod at its origin's root has no folder above it.
 */
export async function fromAbove(
  root: string,
  publicAbove: () => Promise<AboveThePod>,
  signedInAbove: SignedInAbove,
  signal: AbortSignal | undefined,
): Promise<AboveThePod> {
  if (new URL(root).pathname === "/") return "closed";
  const above = await publicAbove();
  if (above !== "closed") return above;
  return (await signedInAbove(root, signal)) === "closed" ? "closed" : "unknown";
}
