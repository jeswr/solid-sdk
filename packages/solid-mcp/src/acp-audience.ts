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

// Storage and the anonymous above-pod check interpret even a denial or a
// missing document by status. Bind that status to the requested address first.
function exactEvidence(transport: typeof fetch): typeof fetch {
  return async (input, init) => {
    const requested = input instanceof Request ? input.url : input.toString();
    const response = await transport(input, init);
    if (response.redirected || (response.url && response.url !== requested)) {
      void response.body?.cancel().catch(() => {});
      throw new Error("Access check answered for another resource");
    }
    return response;
  };
}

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
  const missing: { target: string; advertised?: string }[] = [];
  for (let depth = 0; target !== pod.root; depth++) {
    if (depth >= 64 || !target.startsWith(pod.root)) return "unverifiable";
    const metadata = await pod.head(target);
    if (
      metadata.exists === undefined ||
      metadata.aclError ||
      (metadata.acr?.length ?? 0) > 1 ||
      (metadata.acl !== undefined && metadata.acr?.length)
    )
      return "unverifiable";
    if (
      target === url &&
      metadata.wacAllow !== undefined &&
      parseWacAllow(metadata.wacAllow)?.public.length !== 0
    )
      return "unverifiable";
    if (metadata.exists) break;
    missing.push({ target, advertised: metadata.acr?.[0] ?? metadata.acl });
    target = new URL(target.endsWith("/") ? "../" : ".", target).href;
  }
  const checkedFetch = exactEvidence(pod.fetch);
  const storage = createSolidBackend({ root: pod.root, fetch: checkedFetch });
  const answer = await checkOwnerOnlyAuto({
    storage,
    url: target,
    ownerWebId: owner,
    forNewMember: target !== url,
    // Detection and evaluation can inspect the same version within this
    // observation. Never reuse reads for another target or across a write.
    sweep: createOwnerOnlySweep(),
    publicFetch: pod.publicFetch
      ? exactEvidence(pod.publicFetch)
      : async () => {
          throw new Error("Anonymous transport required");
        },
  });
  // Only ACP is judged here. WAC has a check of its own, which this must never talk round.
  if (answer.detected.model !== "acp") return "unverifiable";
  if (answer.private) {
    if (!missing.length) return "private";
    if (!url.endsWith("/") && target === new URL(".", url).href) {
      const advertised = missing[0]?.advertised;
      const allowed = await checkPresetAccess({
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
      });
      return allowed ? "private" : "unverifiable";
    }
    // checkPresetAccess covers files with an existing parent. A missing
    // folder can also have rules, including rules inherited by a new file.
    // Without a live folder to evaluate, require absence at every level.
    const suffix = answer.detected.dialect === "css" ? ".acr" : "?ext=acr";
    if (!answer.detected.accessDocument.endsWith(suffix)) return "unverifiable";
    for (const member of missing) {
      const endpoint = member.target + suffix;
      if (member.advertised !== undefined && member.advertised !== endpoint) return "unverifiable";
      try {
        const response = await checkedFetch(endpoint, {
          method: "GET",
          redirect: "manual",
          cache: "no-cache",
        });
        void response.body?.cancel().catch(() => {});
        if (response.status !== 404) return "unverifiable";
      } catch {
        return "unverifiable";
      }
    }
    return "private";
  }
  return answer.reasons.some(({ reason }) => reason === "non-owner") ? "shared" : "unverifiable";
}
