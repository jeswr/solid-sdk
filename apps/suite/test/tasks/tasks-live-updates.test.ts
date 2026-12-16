// AUTHORED-BY Claude Opus 5.5
import type { InvalidationWatch, WatchInvalidationsOptions } from "@jeswr/pod-notifications";
import { describe, expect, it, vi } from "vitest";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import {
  createLiveWatcher,
  LIVE_BATCH_MS,
  liveKey,
  liveProjects,
  sameOrigin,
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
  it("watches the tracker and folder of the open project and own shared projects only", () => {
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
    const result = liveProjects([open, shared, solo, archived, foreign, escaped, unfiled], {
      storageUrl,
      webId,
      open: open.url,
    });
    expect(result).toEqual([
      { url: open.url, topics: [open.url, open.tracker.stateStore] },
      { url: shared.url, topics: [shared.url, shared.tracker.stateStore] },
    ]);
    expect(liveKey(result)).toBe(JSON.stringify(result.map((entry) => [entry.url, entry.topics])));
    expect(liveProjects([solo], { storageUrl, webId })).toEqual([]);
  });

  it("compares origins and refuses what is not a URL", () => {
    const pod = "https://pods.example/alice/";
    expect(sameOrigin(pod, "https://pods.example/.well-known/solid")).toBe(true);
    expect(sameOrigin(pod, "https://pods.example.evil/alice/")).toBe(false);
    expect(sameOrigin(pod, "not a url")).toBe(false);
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

const a = { url: `${storageUrl}a.ttl`, topics: [`${storageUrl}a.ttl`, `${storageUrl}a/`] };
const b = { url: `${storageUrl}b.ttl`, topics: [`${storageUrl}b.ttl`, `${storageUrl}b/`] };

describe("Tasks live update watch", () => {
  it("starts one push-only watch per project and turns the first live hint into one reload", async () => {
    vi.useFakeTimers();
    try {
      const { watches, watch } = fakeWatch();
      const onChange = vi.fn();
      const onReconcile = vi.fn();
      const fetch = vi.fn() as unknown as typeof globalThis.fetch;
      const live = createLiveWatcher({ storageUrl, fetch, onChange, onReconcile, watch });
      live.update([a, b]);
      expect(watches).toHaveLength(2);
      const [first, second] = watches;
      if (!first || !second) throw new Error("Expected two watches");
      expect(first.options).toMatchObject({
        fetch,
        storage: storageUrl,
        topics: a.topics,
        push: true,
        pollIntervalMs: 0,
        allowInsecureLoopback: false,
      });
      expect(first.options.scope(`${storageUrl}.well-known/solid`)).toBe(true);
      expect(first.options.scope("https://bob.example/x.ttl")).toBe(false);
      // First live: every topic gets an Update hint.
      for (const topic of a.topics) first.options.onInvalidate({ type: "Update", object: topic });
      // Hints outside the pod are dropped even when the server sends them.
      first.options.onInvalidate({ type: "Update", object: "https://bob.example/x.ttl" });
      // b's first batch carries a real membership change, so it is a change, not a hint.
      second.options.onInvalidate({ type: "Update", object: `${storageUrl}b/` });
      second.options.onInvalidate({ type: "Add", object: `${storageUrl}b/` });
      second.options.onInvalidate({ type: "Update", object: `${storageUrl}b/` });
      expect(onChange).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(LIVE_BATCH_MS);
      expect(onReconcile).toHaveBeenCalledExactlyOnceWith(a.url);
      expect(onChange).toHaveBeenCalledExactlyOnceWith([`${storageUrl}b/`]);
      // Later hints are changes: a reconnect gap may hide tracker edits.
      for (const topic of a.topics) first.options.onInvalidate({ type: "Update", object: topic });
      await vi.advanceTimersByTimeAsync(LIVE_BATCH_MS);
      expect(onChange).toHaveBeenLastCalledWith(a.topics);
      expect(onReconcile).toHaveBeenCalledOnce();
      first.options.onInvalidate({ type: "Delete", object: `${storageUrl}a/1.ttl` });
      live.stop();
      first.options.onInvalidate({ type: "Update", object: a.url });
      await vi.advanceTimersByTimeAsync(LIVE_BATCH_MS);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(first.close).toHaveBeenCalledOnce();
      expect(second.close).toHaveBeenCalledOnce();
      live.update([a]);
      expect(watches).toHaveLength(2);
      // Stopping with nothing watched is harmless.
      createLiveWatcher({ storageUrl, fetch, onChange, onReconcile, watch }).stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("restarts only the project whose topics changed", () => {
    const { watches, watch } = fakeWatch();
    const live = createLiveWatcher({
      storageUrl,
      fetch: vi.fn() as unknown as typeof globalThis.fetch,
      onChange: vi.fn(),
      onReconcile: vi.fn(),
      watch,
    });
    live.update([a, b]);
    live.update([{ ...a, topics: [...a.topics] }, b]);
    expect(watches).toHaveLength(2);
    const moved = { ...b, topics: [b.url, `${storageUrl}moved/`] };
    live.update([a, moved]);
    expect(watches).toHaveLength(3);
    expect(watches[0]?.close).not.toHaveBeenCalled();
    expect(watches[1]?.close).toHaveBeenCalledOnce();
    expect(watches[2]?.options.topics).toEqual(moved.topics);
    live.update([moved]);
    expect(watches[0]?.close).toHaveBeenCalledOnce();
    expect(watches[2]?.close).not.toHaveBeenCalled();
    live.stop();
    expect(watches[2]?.close).toHaveBeenCalledOnce();
  });

  it("drops a batch whose timer fires after the watch stopped", () => {
    const { watches, watch } = fakeWatch(true);
    const onChange = vi.fn();
    const onReconcile = vi.fn();
    let fire: (() => void) | undefined;
    const cleared: unknown[] = [];
    const live = createLiveWatcher({
      storageUrl,
      fetch: vi.fn() as unknown as typeof globalThis.fetch,
      onChange,
      onReconcile,
      allowInsecureLoopback: true,
      watch,
      setTimer: (callback) => {
        fire = callback;
        return 1;
      },
      clearTimer: (timer) => cleared.push(timer),
    });
    live.update([a]);
    expect(watches[0]?.options.allowInsecureLoopback).toBe(true);
    watches[0]?.options.onInvalidate({ type: "Update", object: a.url });
    live.stop();
    expect(cleared).toEqual([1]);
    fire?.();
    expect(onChange).not.toHaveBeenCalled();
    expect(onReconcile).not.toHaveBeenCalled();
  });

  it("uses the SDK watch and real timers by default", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    const live = createLiveWatcher({
      storageUrl,
      fetch: fetch as unknown as typeof globalThis.fetch,
      onChange: vi.fn(),
      onReconcile: vi.fn(),
    });
    live.update([a]);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    live.stop();
  });
});
