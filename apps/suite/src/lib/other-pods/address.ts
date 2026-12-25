// AUTHORED-BY Claude Opus 5.6
import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/types";

/**
 * Whether a link to someone else's item may be followed. An item outside the reader's own server
 * must be at a public https address, so a link can't make their browser ask something on their own
 * network.
 */
export function mayOpenAddress(
  session: Pick<PodSession, "mode" | "storageUrl">,
  url: string,
): boolean {
  return (
    new URL(url).origin === new URL(session.storageUrl).origin ||
    (session.mode === "demo" && isDemoAddress(url)) ||
    isPublicHttpsUrl(url)
  );
}
