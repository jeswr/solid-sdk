// AUTHORED-BY Claude Opus 5.5
import type { InvalidationWatch, WatchInvalidationsOptions } from "@jeswr/pod-notifications";
import { describe, expect, it, vi } from "vitest";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import {
  LIVE_BATCH_MS,
  LIVE_TASK_LIMIT,
  liveKey,
  liveProjects,
  watchLiveProjects,
} from "../../src/apps/tasks/lib/share/live";

const storageUrl = "https://alice.example/";
const webId = `${storageUrl}profile/card#me`;
const bob = "https://bob.example/profile#me";

function project(
  name: string,
  tracker: { members?: string[]; archived?: boolean; folder?: string | null; root?: string } = {},
): StoredProject {
  const root = tracker.root ?? `${storageUrl}tasks/projects/`;
  return {
    url: `${root}${name}.ttl`,
    etag: '"1"',
    tracker: {
      stateStore: tracker.folder === null ? undefined : (tracker.folder ?? `${root}${name}/`),
      archivedAt: tracker.archived ? new Date() : undefined,
      groupMembers: tracker.members ?? [webId],
    },
  } as unknown as StoredProject;
}

describe("Tasks live update topics", () => {
  it("watches the open project and own shared projects, never other people's pods", () => {
    const open = project("open");
    const shared = project("shared", { members: [webId, bob] });
    const solo = project("solo");
    const archived = project("archived", { members: [webId, bob], archived: true });
    const foreign = project("foreign", { members: [webId, bob], root: "https://bob.example/t/" });
    const escaped = project("escaped", {
      members: [webId, bob],
      folder: "https://bob.example/folder/",
    });
    const unfiled = project("unfiled", { members: [webId, bob], folder: null });
    const items = Array.from({ length: LIVE_TASK_LIMIT + 2 }, (_, index) => ({
      url: `${shared.tracker.stateStore}${String(index).padStart(3, "0")}.ttl`,
    }));
    const result = liveProjects(
      [open, shared, solo, archived, foreign, escaped, unfiled],
      {
        [shared.url]: {
          items: [
            ...items.reverse(),
            { url: "https://bob.example/elsewhere.ttl" },
            { url: `${storageUrl}tasks/projects/other/x.ttl` },
          ],
        },
      },
      { storageUrl, webId, open: open.url },
    );
    expect(result.map((entry) => entry.url)).toEqual([open.url, shared.url]);
    expect(result[0]?.topics).toEqual([open.url, open.tracker.stateStore]);
    const topics = result[1]?.topics ?? [];
    expect(topics.slice(0, 3)).toEqual([
      shared.url,
      shared.tracker.stateStore,
      `${shared.tracker.stateStore}000.ttl`,
    ]);
    expect(topics).toHaveLength(LIVE_TASK_LIMIT + 2);
    expect(liveKey(result)).toBe(JSON.stringify(result.map((entry) => [entry.url, entry.topics])));
    expect(liveProjects([solo], {}, { storageUrl, webId })).toEqual([]);
  });
});

function fakeWatch(closeFails = false) {
  const watches: { options: WatchInvalidationsOptions; close: ReturnType<typeof vi.fn> }[] = [];
  const watch = (options: WatchInvalidationsOptions): InvalidationWatch => {
    const close = vi.fn(async () => {
      if (closeFails) throw new Error("close failed");
    });
    watches.push({ options, close });
    return { ready: Promise.reject(new Error("no push")), close };
  };
  return { watches, watch };
}

describe("Tasks live update watch", () => {
  it("starts one push-only watch per project, batches changes and stops cleanly", async () => {
    vi.useFakeTimers();
    try {
      const { watches, watch } = fakeWatch();
      const onChange = vi.fn();
      const fetch = vi.fn() as unknown as typeof globalThis.fetch;
      const stop = watchLiveProjects({
        projects: [
          { url: "a", topics: [`${storageUrl}a.ttl`] },
          { url: "b", topics: [`${storageUrl}b.ttl`] },
        ],
        storageUrl,
        fetch,
        onChange,
        watch,
      });
      expect(watches).toHaveLength(2);
      const [first, second] = watches;
      if (!first || !second) throw new Error("Expected two watches");
      expect(first.options).toMatchObject({
        fetch,
        storage: storageUrl,
        topics: [`${storageUrl}a.ttl`],
        push: true,
        pollIntervalMs: 0,
        allowInsecureLoopback: false,
      });
      expect(first.options.scope(`${storageUrl}tasks/x.ttl`)).toBe(true);
      expect(first.options.scope("https://bob.example/x.ttl")).toBe(false);
      first.options.onInvalidate({ type: "Update", object: `${storageUrl}a.ttl` });
      second.options.onInvalidate({ type: "Update", object: `${storageUrl}b.ttl` });
      first.options.onInvalidate({ type: "Update", object: `${storageUrl}a.ttl` });
      expect(onChange).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(LIVE_BATCH_MS);
      expect(onChange).toHaveBeenCalledExactlyOnceWith([
        `${storageUrl}a.ttl`,
        `${storageUrl}b.ttl`,
      ]);
      first.options.onInvalidate({ type: "Update", object: `${storageUrl}a.ttl` });
      stop();
      first.options.onInvalidate({ type: "Update", object: `${storageUrl}a.ttl` });
      await vi.advanceTimersByTimeAsync(LIVE_BATCH_MS);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(first.close).toHaveBeenCalledOnce();
      expect(second.close).toHaveBeenCalledOnce();
      // Stopping with nothing queued is harmless.
      watchLiveProjects({ projects: [], storageUrl, fetch, onChange, watch })();
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a batch whose timer fires after the watch stopped", () => {
    const { watches, watch } = fakeWatch(true);
    const onChange = vi.fn();
    let fire: (() => void) | undefined;
    const stop = watchLiveProjects({
      projects: [{ url: "a", topics: [`${storageUrl}a.ttl`] }],
      storageUrl,
      fetch: vi.fn() as unknown as typeof globalThis.fetch,
      onChange,
      allowInsecureLoopback: true,
      watch,
      setTimer: (callback) => {
        fire = callback;
        return 1;
      },
      clearTimer: () => {},
    });
    expect(watches[0]?.options.allowInsecureLoopback).toBe(true);
    watches[0]?.options.onInvalidate({ type: "Update", object: `${storageUrl}a.ttl` });
    stop();
    fire?.();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses the SDK watch and real timers by default", async () => {
    const onChange = vi.fn();
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    const stop = watchLiveProjects({
      projects: [{ url: "a", topics: [`${storageUrl}a.ttl`] }],
      storageUrl,
      fetch: fetch as unknown as typeof globalThis.fetch,
      onChange,
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    stop();
  });
});
