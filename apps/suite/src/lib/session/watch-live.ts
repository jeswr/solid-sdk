// AUTHORED-BY Claude Opus 5.6
import { watchInvalidations } from "@jeswr/pod-notifications";
import type { PodSession } from "./pod-session";

/** How often to look when the pod can't tell us of changes by itself. */
export const LOOK_EVERY_MS = 3_000;
/** How often once nothing has changed for a while, so that a page left open asks for little. */
export const QUIET_EVERY_MS = 10_000;
export const QUIET_AFTER_MS = 5 * 60_000;

/** Nobody sees a page that is in the background: the next look waits until it is shown again. */
function whileShown(lastChange: () => number) {
  return {
    setTimeout(look: () => void, delay: number): () => void {
      // Only the looks: the same timers renew a subscription and check that it is still alive.
      const looks = delay === LOOK_EVERY_MS;
      if (looks && document.hidden) {
        const shown = () => {
          document.removeEventListener("visibilitychange", shown);
          look();
        };
        document.addEventListener("visibilitychange", shown);
        return () => document.removeEventListener("visibilitychange", shown);
      }
      const quiet = looks && Date.now() - lastChange() > QUIET_AFTER_MS;
      const timer = setTimeout(look, quiet ? QUIET_EVERY_MS : delay);
      return () => clearTimeout(timer);
    },
    clearTimeout: (stop: unknown) => (stop as () => void)(),
  };
}

/**
 * Hear of changes to something that is open, in this pod or another person's, as they are saved.
 * A folder also tells of what is added to it. The page still reads the change itself: `changed`
 * is only a hint, and also comes once the watch has begun and after a lost connection.
 */
export function watchLive(
  session: Pick<PodSession, "mode" | "fetch" | "subscribe">,
  topic: string,
  changed: (url: string) => void,
): () => void {
  // What this device saved for the demo or while offline.
  const stop = session.subscribe((url) => {
    if (url === topic || (topic.endsWith("/") && url.startsWith(topic))) changed(url);
  });
  if (session.mode === "demo") return stop;
  const { origin } = new URL(topic);
  const watch = (push: boolean) => {
    const next = watchInvalidations({
      topics: [topic],
      fetch: push ? asking : session.fetch,
      // A pod names the addresses used from here on. The account goes to its own server only.
      scope: (url) => new URL(url).origin === origin,
      onInvalidate: (event) => {
        // Where a pod doesn't describe itself every look says "changed", without having seen one.
        if ("via" in event) last = Date.now();
        changed(event.object);
      },
      pollIntervalMs: LOOK_EVERY_MS,
      // Also while asking to be told: a pod that can't tell is looked at from the first watch.
      timers: whileShown(() => last),
      ...(!push && { push }),
    });
    // Without it the page is as good as before: it looks again when it gets the focus.
    next.ready.catch(() => {});
    return next;
  };
  // Some servers take subscriptions at an address outside the pod, where the account isn't sent.
  // They refuse, and would each time: look for changes instead.
  const asking: typeof fetch = async (input, init) => {
    const response = await session.fetch(input, init);
    if (init?.method === "POST" && response.status === 401 && !ended && !refused) {
      refused = true;
      void current.close().catch(() => {});
      current = watch(false);
    }
    return response;
  };
  let last = Date.now();
  let ended = false;
  let refused = false;
  let current = watch(true);
  return () => {
    stop();
    ended = true;
    void current.close().catch(() => {});
  };
}
