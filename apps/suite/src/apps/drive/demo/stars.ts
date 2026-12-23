// AUTHORED-BY Claude Opus 5.6
import { DEMO_PLAIN_KEY, DEMO_ROOT } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/pod-session";
import { drivePreferencesKey } from "../state/prefs";

/** What Alice starred in the demo, by path in her storage. */
export const DEMO_STARS = [
  "drive/Harbour%20Map/Design%20proposal.pdf",
  "drive/Lisbon/",
  "drive/Little%20Lantern/Open%20day%20poster.pdf",
  "drive/Photos/Waffle%20on%20the%20way.jpg",
] as const;

/**
 * The stars to start a new demo with. Stars are kept in the browser rather than in the pod, so the
 * demo's own files cannot carry them. Undefined once any Drive preference has been saved, and for
 * a demo without these files.
 */
export async function demoStars(session: PodSession): Promise<string[] | undefined> {
  if (session.mode !== "demo" || session.storageUrl !== DEMO_ROOT) return undefined;
  try {
    if (
      localStorage.getItem(drivePreferencesKey(session.webId)) !== null ||
      localStorage.getItem(DEMO_PLAIN_KEY) !== null
    )
      return undefined;
    const stars = DEMO_STARS.map((path) => new URL(path, session.storageUrl).href);
    const first = await session.fetch(stars[0] as string, { method: "HEAD" });
    return first.ok ? stars : undefined;
  } catch {
    return undefined;
  }
}
