// AUTHORED-BY Claude Opus 5.6
import type { HomeSession } from "./use-domain-items";

/**
 * Hear about changes that can alter what Home and Permissions show. The agent rewrites its
 * heartbeat all the time, on every page that shows its status, and that never changes an item or
 * who can see it, while answering a change here means reading the whole pod again.
 */
export function onStorageChange(
  session: Pick<HomeSession, "storageUrl"> & { subscribe?: HomeSession["subscribe"] | undefined },
  listener: () => void,
): (() => void) | undefined {
  const heartbeat = new URL("agent/control/heartbeat.ttl", session.storageUrl).href;
  return session.subscribe?.((url) => {
    if (url !== heartbeat) listener();
  });
}
