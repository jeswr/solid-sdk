// AUTHORED-BY Claude Opus 5.6
import type { HomeSession } from "./use-domain-items";

/** Reading the whole pod again just because the window got focus waits this long. */
export const REVALIDATE_MS = 60_000;

/** Run at most once per {@link REVALIDATE_MS}, counting from now. */
function limited(run: () => void): () => void {
  let last = Date.now();
  return () => {
    if (Date.now() - last < REVALIDATE_MS) return;
    last = Date.now();
    run();
  };
}

/**
 * Hear about changes that can alter what Home and Permissions show. The agent rewrites its
 * heartbeat all the time, on every page that shows its status, and that never changes an item or
 * who can see it, while answering a change here means reading the whole pod again.
 *
 * A session reports the storage root itself each time the window gets focus. That says only that
 * something may have changed, so it goes to `revalidate`; a real change names what changed and is
 * always heard at once.
 */
export function onStorageChange(
  session: Pick<HomeSession, "storageUrl"> & { subscribe?: HomeSession["subscribe"] | undefined },
  listener: () => void,
  revalidate: () => void = limited(listener),
): (() => void) | undefined {
  const heartbeat = new URL("agent/control/heartbeat.ttl", session.storageUrl).href;
  return session.subscribe?.((url) => {
    if (url === session.storageUrl) revalidate();
    else if (url !== heartbeat) listener();
  });
}
