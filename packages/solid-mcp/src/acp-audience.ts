// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * Who can reach an item in a pod whose access is managed by ACP. The rules
 * are read and judged by `@jeswr/pod-access`, as the Suite's own apps do before they save.
 */
import { checkOwnerOnlyAuto, checkPresetAccess, createOwnerOnlySweep } from "@jeswr/pod-access";
import { parseWacAllow } from "@jeswr/storage-capabilities";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import type { PodPort } from "./pod-port.js";

export type Audience = "private" | "shared" | "unverifiable";

/**
 * `url` need not exist yet: the nearest folder above it that does then says what it would inherit.
 * `publicFetch` carries no credentials. It asks, as the public, whether the folders above a
 * Community Solid Server pod let everybody in, since their rules reach down into the pod; without
 * it such a pod stays `unverifiable`.
 */
export async function acpAudience(
  pod: Pick<Required<PodPort>, "root" | "head"> & {
    fetch: typeof fetch;
    publicFetch?: typeof fetch | undefined;
  },
  url: string,
  owner: string,
): Promise<Audience> {
  if (!owner) return "unverifiable";
  let target = url;
  let advertised: string | undefined;
  while (target !== pod.root) {
    const metadata = await pod.head(target);
    if (metadata.aclError || (metadata.acr?.length ?? 0) > 1) return "unverifiable";
    if (target === url) {
      if (metadata.wacAllow !== undefined && parseWacAllow(metadata.wacAllow)?.public.length !== 0)
        return "unverifiable";
      advertised = metadata.acr?.[0] ?? metadata.acl;
    }
    if (metadata.exists) break;
    target = new URL(target.endsWith("/") ? "../" : ".", target).href;
  }
  const storage = createSolidBackend({ root: pod.root, fetch: pod.fetch });
  const answer = await checkOwnerOnlyAuto({
    storage,
    url: target,
    ownerWebId: owner,
    forNewMember: target !== url,
    // Detection and evaluation can inspect the same version within this
    // observation. Never reuse reads for another target or across a write.
    sweep: createOwnerOnlySweep(),
    publicFetch:
      pod.publicFetch ??
      (async () => {
        throw new Error("Anonymous transport required");
      }),
  });
  // Only ACP is judged here. WAC has a check of its own, which this must never talk round.
  if (answer.detected.model !== "acp") return "unverifiable";
  if (answer.private) {
    // A server can already hold rules for an absent file. Once its parent
    // exists, check those too, before sending private data to the new URL.
    if (
      !url.endsWith("/") &&
      target === new URL(".", url).href &&
      !(await checkPresetAccess({
        storage: {
          ...storage,
          read(endpoint, options) {
            // A 404 can already advertise the file's own ACR. Never let
            // a check of a different, folder-derived URL vouch for it.
            if (advertised !== undefined && endpoint !== advertised)
              throw new Error("Inconsistent access document");
            return storage.read(endpoint, options);
          },
        },
        url,
        ownerWebId: owner,
        acpDialect: answer.detected.dialect,
      }))
    )
      return "unverifiable";
    return "private";
  }
  return answer.reasons.some(({ reason }) => reason === "non-owner") ? "shared" : "unverifiable";
}
