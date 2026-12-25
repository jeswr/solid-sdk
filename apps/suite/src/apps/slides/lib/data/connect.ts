// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { openDeckRepository } from "@jeswr/solid-slides";
import { appFolderFetch } from "@/lib/app-folder";
import { sharedTransport } from "@/lib/other-pods/transport";
import type { PodSession } from "@/lib/session/pod-session";
/**
 * Storage discovery picks the Solid or LWS backend. Only the demo pod, a plain Solid transport
 * without a storage description, is opened as Solid without one.
 */
export function connectSlides(session: PodSession) {
  return openDeckRepository({
    fetch: appFolderFetch(session, "slides"),
    storageUrl: session.storageUrl,
    profile: session.webId,
    assumeSolidWhenUndescribed: session.mode === "demo",
    sharedFetch: sharedTransport(session),
  });
}
