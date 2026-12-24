// AUTHORED-BY Claude Opus 5.6
import type { AboveThePod } from "./access-detect.js";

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
