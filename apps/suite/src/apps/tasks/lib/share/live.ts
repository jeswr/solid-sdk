// AUTHORED-BY Claude Opus 5.5
/**
 * 06-tasks §6 `liveUpdates`: push change notifications for the open project and for every own
 * project shared with other people, so a collaborator's edit updates rows in place without a
 * reload. Solid container subscriptions see only membership, so each loaded task resource is a
 * topic of its own (up to {@link LIVE_TASK_LIMIT} per project).
 *
 * Only projects inside the signed-in account's own storage are watched: the authenticated fetch
 * then reaches nothing but that storage's notification service. Projects on other people's pods
 * keep the background poll (`TasksCache.pollShared`), which is also the fallback when the server
 * offers no push channel, so the watch itself never polls (`pollIntervalMs: 0`).
 */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import {
  type InvalidationWatch,
  type WatchInvalidationsOptions,
  watchInvalidations,
} from "@jeswr/pod-notifications";
import type { StoredProject } from "../model/store";

/** The most task resources one project subscribes to. */
export const LIVE_TASK_LIMIT = 100;
/** Changes arriving together reload each project once. */
export const LIVE_BATCH_MS = 150;

export interface LiveProject {
  url: string;
  topics: string[];
}

/**
 * The own-storage projects to watch: the open one, plus every project with other members. Topics
 * are the tracker, its task folder and the loaded task resources, in a stable order.
 */
export function liveProjects(
  projects: readonly StoredProject[],
  tasks: Readonly<Record<string, { items: readonly { url: string }[] } | undefined>>,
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
    const items = (tasks[project.url]?.items ?? [])
      .map((task) => task.url)
      .filter((url) => url.startsWith(folder) && isWithinPodScope(options.storageUrl, url))
      .sort()
      .slice(0, LIVE_TASK_LIMIT);
    return [{ url: project.url, topics: [project.url, folder, ...items] }];
  });
}

/** A key that changes exactly when the set of watched topics changes. */
export function liveKey(projects: readonly LiveProject[]): string {
  return JSON.stringify(projects.map((project) => [project.url, project.topics]));
}

export interface LiveOptions {
  projects: readonly LiveProject[];
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  /** Receives each batch of changed URLs. */
  onChange: (urls: string[]) => void;
  allowInsecureLoopback?: boolean;
  watch?: (options: WatchInvalidationsOptions) => InvalidationWatch;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

/** Start one watch per project; the returned function stops them all and drops queued changes. */
export function watchLiveProjects({
  projects,
  storageUrl,
  fetch,
  onChange,
  allowInsecureLoopback = false,
  watch = watchInvalidations,
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}: LiveOptions): () => void {
  let stopped = false;
  let timer: unknown;
  const pending = new Set<string>();
  const flush = () => {
    timer = undefined;
    const urls = [...pending];
    pending.clear();
    if (!stopped && urls.length) onChange(urls);
  };
  const handles = projects.map((project) => {
    const handle = watch({
      fetch,
      storage: storageUrl,
      topics: project.topics,
      scope: (url) => isWithinPodScope(storageUrl, url),
      push: true,
      pollIntervalMs: 0,
      allowInsecureLoopback,
      onInvalidate: (event) => {
        if (stopped) return;
        pending.add(event.object);
        timer ??= setTimer(flush, LIVE_BATCH_MS);
      },
    });
    // Setup failures leave the background poll in charge.
    void handle.ready.catch(() => {});
    return handle;
  });
  return () => {
    stopped = true;
    pending.clear();
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    for (const handle of handles) void handle.close().catch(() => {});
  };
}
