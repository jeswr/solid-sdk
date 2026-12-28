// AUTHORED-BY Claude Opus 5.5
/**
 * 06-tasks §6 `liveUpdates`: push change notifications for the open project and for every own
 * project shared with other people, so a collaborator's new, moved or deleted task shows up
 * without a reload. Each project watches two topics only, its tracker and its task folder: on
 * Solid servers every topic is a subscription and a socket of its own, so watching each task
 * resource would open one socket per task. Edits to an existing task's content reach the list
 * through the polls of shared projects (`TasksCache.pollOpen` and `pollShared`).
 *
 * Only projects inside the signed-in account's own storage are watched, and only change hints
 * inside that storage are passed on. The discovery and subscription requests may reach any URL
 * on the storage's own origin: a server that hosts pods under a path (`https://host/alice/`)
 * serves its storage description (`/.well-known/solid`) and notification endpoints
 * (`/.notifications/…`) at the server root, outside the pod. The authenticated fetch never
 * leaves that origin. Projects on other people's pods keep the background poll, which is also
 * the fallback when the server offers no push channel, so the watch itself never polls
 * (`pollIntervalMs: 0`).
 *
 * Watches are kept per project: a change to one project's topics restarts that project's watch
 * only. The first batch a watch delivers is the SDK's "now live" reconcile hint for every topic;
 * it reloads that project's task list once ({@link LiveWatcherOptions.onReconcile}) instead of
 * running full project discovery.
 */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import {
  type InvalidationWatch,
  type WatchInvalidationsOptions,
  watchInvalidations,
} from "@jeswr/pod-notifications";
import type { StoredProject } from "../model/store";

/** Changes arriving together reload each project once. */
export const LIVE_BATCH_MS = 150;

export interface LiveProject {
  url: string;
  topics: string[];
}

/** The own-storage projects to watch: the open one, plus every project with other members. */
export function liveProjects(
  projects: readonly StoredProject[],
  options: { storageUrl: string; webId: string; open?: string | undefined },
): LiveProject[] {
  return projects.flatMap((project) => {
    const folder = project.tracker.stateStore;
    if (
      !folder ||
      project.tracker.archivedAt ||
      !isWithinPodScope(options.storageUrl, project.url) ||
      !isWithinPodScope(options.storageUrl, folder)
    )
      return [];
    const shared = project.tracker.groupMembers.some((member) => member !== options.webId);
    if (!shared && project.url !== options.open) return [];
    return [{ url: project.url, topics: [project.url, folder] }];
  });
}

/** A key that changes exactly when the set of watched topics changes. */
export function liveKey(projects: readonly LiveProject[]): string {
  return JSON.stringify(projects.map((project) => [project.url, project.topics]));
}

/** Same origin as the storage: where a path-based server keeps discovery and channel endpoints. */
export function sameOrigin(storageUrl: string, url: string): boolean {
  try {
    return new URL(url).origin === new URL(storageUrl).origin;
  } catch {
    return false;
  }
}

export interface LiveWatcherOptions {
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  /** Receives each batch of changed URLs of one project. */
  onChange: (urls: string[]) => void;
  /** A watch went live: reload this project's task list once, without project discovery. */
  onReconcile: (projectUrl: string) => void;
  allowInsecureLoopback?: boolean;
  watch?: (options: WatchInvalidationsOptions) => InvalidationWatch;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface LiveWatcher {
  /** Start, keep or restart watches so exactly these projects are watched. */
  update(projects: readonly LiveProject[]): void;
  /** Stop every watch and drop queued changes. */
  stop(): void;
}

interface Entry {
  key: string;
  handle: InvalidationWatch;
  pending: Map<string, string>;
  timer: unknown;
  settled: boolean;
  stopped: boolean;
}

/** Keep one watch per project and restart only the projects whose topics changed. */
export function createLiveWatcher({
  storageUrl,
  fetch,
  onChange,
  onReconcile,
  allowInsecureLoopback = false,
  watch = watchInvalidations,
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}: LiveWatcherOptions): LiveWatcher {
  const entries = new Map<string, Entry>();
  let stopped = false;
  const close = (entry: Entry) => {
    entry.stopped = true;
    entry.pending.clear();
    if (entry.timer !== undefined) clearTimer(entry.timer);
    entry.timer = undefined;
    void entry.handle.close().catch(() => {});
  };
  const start = (project: LiveProject, key: string): Entry => {
    const topics = new Set(project.topics);
    const entry = {
      key,
      pending: new Map<string, string>(),
      timer: undefined as unknown,
      settled: false,
      stopped: false,
    } as Entry;
    const flush = () => {
      entry.timer = undefined;
      const events = [...entry.pending];
      entry.pending.clear();
      if (!events.length) return;
      const first = !entry.settled;
      entry.settled = true;
      // The first batch is the live-transition hint for every topic, not a change.
      if (first && events.every(([url, type]) => type === "Update" && topics.has(url)))
        onReconcile(project.url);
      else onChange(events.map(([url]) => url));
    };
    entry.handle = watch({
      fetch,
      storage: storageUrl,
      topics: project.topics,
      scope: (url) => sameOrigin(storageUrl, url),
      push: true,
      pollIntervalMs: 0,
      allowInsecureLoopback,
      onInvalidate: (event) => {
        if (entry.stopped || !isWithinPodScope(storageUrl, event.object)) return;
        // A membership change outranks an Update hint for the same URL.
        if (event.type !== "Update" || !entry.pending.has(event.object))
          entry.pending.set(event.object, event.type);
        entry.timer ??= setTimer(flush, LIVE_BATCH_MS);
      },
    });
    // Setup failures leave the background poll in charge.
    void entry.handle.ready.catch(() => {});
    return entry;
  };
  return {
    update(projects) {
      if (stopped) return;
      const wanted = new Map(projects.map((project) => [project.url, project]));
      for (const [url, entry] of entries) {
        const project = wanted.get(url);
        if (project && liveKey([project]) === entry.key) continue;
        close(entry);
        entries.delete(url);
      }
      for (const [url, project] of wanted) {
        if (!entries.has(url)) entries.set(url, start(project, liveKey([project])));
      }
    },
    stop() {
      stopped = true;
      for (const entry of entries.values()) close(entry);
      entries.clear();
    },
  };
}
