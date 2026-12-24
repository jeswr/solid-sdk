// AUTHORED-BY Claude Opus 5.6
import { watchInvalidations } from "@jeswr/pod-notifications";
import type { PodSession } from "./pod-session";

/** How often to look when the pod can't tell us of changes by itself. */
const LOOK_EVERY_MS = 10_000;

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
  const watch = watchInvalidations({
    topics: [topic],
    fetch: session.fetch,
    // A pod names the addresses used from here on. The account goes to its own server only.
    scope: (url) => new URL(url).origin === origin,
    onInvalidate: ({ object }) => changed(object),
    pollIntervalMs: LOOK_EVERY_MS,
  });
  // Without it the page is as good as before: it looks again when it gets the focus.
  watch.ready.catch(() => {});
  return () => {
    stop();
    void watch.close().catch(() => {});
  };
}
