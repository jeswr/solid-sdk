// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Claude Fable 5.2 (storage confinement, fallback reasons, discovery fetch)
import type { DerivedSession } from "@jeswr/app-session";
import type { MusicStore } from "@jeswr/pod-music";

/** The resolved music library container `base` + how it was discovered. */
export interface MusicBase {
  /** The music library container URL (always ends in "/"). Passed to <MusicLibrary base>. */
  base: string;
  /**
   * True when `base` is the conventional `${podRoot}music/` fallback rather than
   * a Type-Index registration for `mo:Track`. Drives the host's discovery banner.
   */
  isFallback: boolean;
  /**
   * Why the fallback was used: nothing usable is registered (`unregistered`), the profile or
   * its index could not be read (`unreadable`), or the only registrations point outside the
   * session's pod root (`outside`). Absent when the base was discovered.
   */
  reason?: "unregistered" | "unreadable" | "outside";
}

/**
 * Whether a discovered container lies in the session's pod root: same HTTP(S) origin and a
 * path below the root, with no credentials and no percent-encoded dots or separators.
 */
export function isUnderPodRoot(container: string, podRoot: string): boolean {
  if (!URL.canParse(container) || !URL.canParse(podRoot)) return false;
  const root = new URL(asContainer(podRoot));
  const candidate = new URL(container);
  if (root.protocol !== "https:" && root.protocol !== "http:") return false;
  if (candidate.origin !== root.origin || candidate.username || candidate.password) return false;
  return candidate.pathname.startsWith(root.pathname) && !/%(2e|2f|5c)/i.test(candidate.pathname);
}

/**
 * The fetch for discovery reads (the WebID profile and the Type Index it names): the session
 * fetch for an address inside the pod root, the public fetch for anything else. The profile
 * decides where its index lives, so an index elsewhere is never read with the session fetch.
 */
export function discoveryFetch(
  podRoot: string,
  sessionFetch: typeof fetch,
  publicFetch: typeof fetch,
): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return (isUnderPodRoot(url, podRoot) ? sessionFetch : publicFetch)(input, init);
  };
}

/** Ensure a container URL ends in a single trailing slash. */
function asContainer(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

/**
 * Given a Type-Index-registered `tracks/` container, return its PARENT — the
 * music library `base` that `MusicStore` expects (it derives `tracks/` back under
 * it). Returns undefined when the registered container does not end in a
 * recognisable `tracks/` segment, so the caller falls back to the conventional
 * path rather than guessing a wrong base. Exported for unit testing.
 */
export function musicBaseFromTracksContainer(tracksContainer: string): string | undefined {
  const slashed = asContainer(tracksContainer);
  // Strip a single trailing `tracks/` segment: `.../music/tracks/` → `.../music/`.
  const match = slashed.match(/^(.*\/)tracks\/$/);
  return match ? match[1] : undefined;
}

/**
 * Resolve the music library `base` for the session. Tries the user's Type Index
 * first (via the data layer's `findTrackContainers`), deriving the music base as
 * the PARENT of a registered `tracks/` container; falls back to the conventional
 * `${podRoot}music/` when there is no usable registration and records why, so the
 * host's banner can say what happened. A discovery read that throws (a 401/403,
 * a server or parse error) is `unreadable`, not "no registration". The fallback
 * always yields a usable base, never an error to the user.
 *
 * The registered container comes from the PUBLIC Type Index, which other apps
 * (or, with a loose ACL, other people) can write, and the library then reads it
 * with the session's authenticated fetch as "Your music library". A base is
 * therefore accepted only inside `session.podRoot`.
 *
 * `store` is a `MusicStore` whose `fetch` is the host's {@link discoveryFetch}: pod-auth's
 * `auth.fetch` inside the pod root, the public fetch elsewhere. The store's own `base` is irrelevant
 * here — `findTrackContainers` reads the type index off the WebID, not the base.
 */
export async function discoverMusicBase(
  store: Pick<MusicStore, "findTrackContainers">,
  session: DerivedSession,
): Promise<MusicBase> {
  const conventional = (reason: NonNullable<MusicBase["reason"]>): MusicBase => ({
    base: asContainer(`${session.podRoot}music/`),
    isFallback: true,
    reason,
  });
  let containers: string[];
  try {
    containers = await store.findTrackContainers(session.webId);
  } catch {
    return conventional("unreadable");
  }
  let reason: NonNullable<MusicBase["reason"]> = "unregistered";
  for (const container of containers) {
    const base = musicBaseFromTracksContainer(container);
    if (!base) continue;
    if (isUnderPodRoot(base, session.podRoot)) return { base, isFallback: false };
    reason = "outside";
  }
  return conventional(reason);
}
