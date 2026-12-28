// AUTHORED-BY Claude Opus 5.6
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import type { InvalidationWatch, WatchInvalidationsOptions } from "@jeswr/pod-notifications";

/** Changes that arrive together are answered once. */
const SETTLE_MS = 300;
/** However often a resource changes, the answers are at least this far apart. */
export const LIVE_MIN_GAP_MS = 15_000;

/**
 * Whether to use a storage's live updates where its server offers them, which is found out from
 * the server itself. A capability can only turn them off.
 */
export const liveUpdatesAllowed = (caps: { liveUpdates?: boolean | undefined }): boolean =>
  caps.liveUpdates !== false;

export interface LiveWatchOptions {
  /** The storage that holds the topic. Requests stay on its server, and hints inside it. */
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  /** The resource to watch. Undefined, or one outside the storage, is not watched. */
  topic: () => Promise<string | null | undefined>;
  onChange: () => void;
  load?: () => Promise<{
    watchInvalidations(options: WatchInvalidationsOptions): InvalidationWatch;
  }>;
}

/**
 * Hear about changes to a resource, for as long as its server offers live updates. It reconnects by
 * itself, and says so with a change, since something may have been missed. A server that offers
 * none, refuses or can't be reached is no error: nothing is heard, so the caller keeps its own
 * slower refresh. Returns the function that stops it.
 */
export function watchLive({
  storageUrl,
  fetch,
  topic,
  onChange,
  load = () => import("@jeswr/pod-notifications"),
}: LiveWatchOptions): () => void {
  let stopped = false;
  let handle: InvalidationWatch | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = Number.NEGATIVE_INFINITY;
  const changed = () => {
    timer ??= setTimeout(
      () => {
        timer = undefined;
        last = Date.now();
        onChange();
      },
      Math.max(SETTLE_MS, last + LIVE_MIN_GAP_MS - Date.now()),
    );
  };
  void (async () => {
    const url = await topic();
    if (stopped || !url || !isWithinPodScope(storageUrl, url)) return;
    const { watchInvalidations } = await load();
    if (stopped) return;
    const { origin } = new URL(storageUrl);
    let connected = false;
    handle = watchInvalidations({
      fetch,
      storage: storageUrl,
      topics: [url],
      // A server that keeps pods under a path has its notification addresses outside them.
      scope: (address) => new URL(address).origin === origin,
      push: true,
      pollIntervalMs: 0,
      onInvalidate: (event) => {
        // The first hint only says that the connection is up; the caller has just read the topic.
        const first = !connected && event.type === "Update" && event.object === url;
        connected = true;
        if (!stopped && !first && isWithinPodScope(storageUrl, event.object)) changed();
      },
    });
    await handle.ready;
  })().catch(() => {});
  return () => {
    stopped = true;
    clearTimeout(timer);
    void handle?.close().catch(() => {});
  };
}
