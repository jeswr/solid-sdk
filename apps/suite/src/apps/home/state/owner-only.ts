// AUTHORED-BY Claude Opus 5.5
"use client";
import { checkOwnerOnly } from "@jeswr/pod-access";
import { createPodClient } from "@jeswr/storage-client";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import type { PodSession } from "@/lib/session/pod-session";
import type { OwnerOnlyCheck } from "../lib/permissions/history";

/**
 * Whether a folder in this session's pod is the owner's alone, by pod-access `checkOwnerOnly`
 * (raw effective access on the folder and every ancestor). ACP is read as the CSS dialect, the
 * only one request approval writes records under; anything else is refused, not assumed private.
 */
export function sessionOwnerOnly(
  session: Pick<PodSession, "mode" | "storageUrl" | "webId" | "fetch">,
): OwnerOnlyCheck {
  return async (folder) => {
    const capabilities = await sessionCapabilitiesCache(session);
    const client = await createPodClient({
      fetch: session.fetch,
      storage: session.storageUrl,
      capabilities,
    });
    const result = await checkOwnerOnly({
      storage: client.storage,
      url: folder,
      ownerWebId: session.webId,
      acpDialect: "css",
    });
    return result.private;
  };
}
