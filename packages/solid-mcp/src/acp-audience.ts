// AUTHORED-BY Claude Opus 5.6
/**
 * Who can reach an item in a pod whose access is managed by ACP, for the everyday tools. The rules
 * are read and judged by `@jeswr/pod-access`, as the Suite's own apps do before they save.
 */
import { checkOwnerOnlyAuto } from "@jeswr/pod-access";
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
  while (target !== pod.root && !(await pod.head(target)).exists)
    target = new URL(target.endsWith("/") ? "../" : ".", target).href;
  const answer = await checkOwnerOnlyAuto({
    storage: createSolidBackend({ root: pod.root, fetch: pod.fetch }),
    url: target,
    ownerWebId: owner,
    forNewMember: target !== url,
    publicFetch:
      pod.publicFetch ??
      (async () => {
        throw new Error("Anonymous transport required");
      }),
  });
  // Only ACP is judged here. WAC has a check of its own, which this must never talk round.
  if (answer.detected.model !== "acp") return "unverifiable";
  if (answer.private) return "private";
  return answer.reasons.some(({ reason }) => reason === "non-owner") ? "shared" : "unverifiable";
}
