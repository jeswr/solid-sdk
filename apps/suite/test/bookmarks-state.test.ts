// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6

import type {
  BookmarkListing,
  BookmarkRepository,
  StoredBookmark,
} from "@jeswr/solid-bookmark/pod";
import { BookmarkPrivacyError } from "@jeswr/solid-bookmark/pod";
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import { createLibraryStore } from "../src/apps/bookmarks/state/library-store";
import { UNDO_MS } from "../src/apps/bookmarks/state/undo-window";
import { BinUnavailableError } from "../src/lib/bin";
import { PrivateContainerError } from "../src/lib/private-container-error";

const record = (id = "one"): StoredBookmark => ({
  url: `https://pod.example/bookmarks/${id}.ttl`,
  etag: '"1"',
  data: { url: "https://example.org/", title: "Original", tags: ["old"] },
});
function setup() {
  const first = record();
  const repo: BookmarkRepository = {
    registration: "registered",
    initialize: vi.fn(async () => {}),
    list: vi.fn(async () => ({ items: [first], skipped: [] })),
    create: vi.fn(async (data) => ({
      url: "https://pod.example/bookmarks/new.ttl",
      etag: '"new"',
      data,
    })),
    update: vi.fn(async (previous, patch) => ({
      ...previous,
      etag: '"2"',
      data: { ...previous.data, ...patch },
    })),
    remove: vi.fn(async () => {}),
  };
  const failure = vi.fn();
  const read = vi.fn<(url: string) => Promise<StoredBookmark | undefined>>(async () => first);
  const store = createLibraryStore(repo, failure, read);
  return { repo, failure, store, first, read };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
describe("optimistic bookmark library", () => {
  it("publishes child failures and registration status without blanking readable bookmarks", async () => {
    const { repo, store, first } = setup();
    const skipped = [{ url: "https://pod.example/blocked.ttl", reason: "forbidden" as const }];
    vi.mocked(repo.list).mockResolvedValueOnce({ items: [first], skipped });
    Object.defineProperty(repo, "registration", { value: "failed", configurable: true });
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ status: "ready", skipped, registration: "failed" });
    expect(store.getSnapshot().items[0]?.id).toBe(first.url);
    Object.defineProperty(repo, "registration", { value: "registered" });
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ skipped: [], registration: "registered" });
  });
  it("shows bookmarks first and publishes the registration outcome when it settles", async () => {
    const { repo, store, first } = setup();
    const registering = deferred<void>();
    Object.defineProperty(repo, "registration", { value: "pending", configurable: true });
    Object.assign(repo, { registrationSettled: registering.promise });
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ status: "ready", registration: "pending" });
    expect(store.getSnapshot().items[0]?.id).toBe(first.url);
    Object.defineProperty(repo, "registration", { value: "failed" });
    registering.resolve();
    await vi.waitFor(() => expect(store.getSnapshot().registration).toBe("failed"));
    expect(store.getSnapshot().items).toHaveLength(1);
  });
  it("doesn't republish the list when registration settled with the same status", async () => {
    const { repo, store } = setup();
    const registering = deferred<void>();
    Object.assign(repo, { registrationSettled: registering.promise });
    await store.load();
    const loaded = store.getSnapshot();
    registering.resolve();
    await registering.promise;
    expect(store.getSnapshot()).toBe(loaded);
  });
  it("tags an untagged record and drops edits to a create that failed", async () => {
    const { store, repo, first, failure } = setup();
    vi.mocked(repo.list).mockResolvedValue({
      items: [{ ...first, data: { url: first.data.url } }],
      skipped: [],
    });
    await store.load();
    await store.tag([first.url], ["new"]);
    expect(store.getSnapshot().items[0]?.data.tags).toEqual(["new"]);
    const creating = deferred<StoredBookmark>();
    vi.mocked(repo.create).mockReturnValueOnce(creating.promise);
    const add = store.add([{ id: "local", data: { url: "https://example.net/" } }]);
    const edit = store.edit(["local"], { title: "Queued edit" });
    creating.reject(new Error("Create failed"));
    await add;
    await edit;
    expect(store.getSnapshot().items).toHaveLength(1);
    expect(failure).toHaveBeenCalledOnce();
    expect(repo.update).toHaveBeenCalledTimes(1);
  });
  it("finishes a change already queued when Bookmarks closes", async () => {
    const { store, repo, first } = setup();
    await store.load();
    const write = store.edit([first.url], { title: "Pending" });
    store.dispose();
    await write;
    expect(repo.update).toHaveBeenCalledOnce();
  });
  it("stops a bulk write when the closed session refuses it, and hands back what was typed", async () => {
    const { store, repo, first, failure } = setup();
    vi.mocked(repo.list).mockResolvedValue({ items: [first, record("two")], skipped: [] });
    await store.load();
    const pending = deferred<StoredBookmark>();
    vi.mocked(repo.update).mockReturnValueOnce(pending.promise);
    const write = store.edit([first.url, record("two").url], { title: "Pending" });
    await Promise.resolve();
    store.dispose();
    vi.mocked(repo.update).mockRejectedValue(new Error("Sign in to continue"));
    pending.resolve(first);
    await write;
    expect(repo.update).toHaveBeenCalledTimes(2);
    expect(failure).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      left: 1,
      total: 2,
      closed: { text: "Pending" },
    });
  });
  it("hands back links, but no text for other changes, that fail after Bookmarks closes", async () => {
    const { store, repo, first, failure } = setup();
    await store.load();
    vi.mocked(repo.create).mockRejectedValue(new Error("offline"));
    vi.mocked(repo.update).mockRejectedValue(new Error("offline"));
    const add = store.add([{ id: "x", data: { url: "https://example.net/", title: "New" } }]);
    const tag = store.tag([first.url], ["new"]);
    store.dispose();
    await Promise.all([add, tag]);
    expect(failure.mock.calls.map(([, unsaved]) => unsaved.closed)).toEqual([
      { text: "https://example.net/" },
      { text: "" },
    ]);
  });
  it("does not publish an in-flight save which settles after account teardown", async () => {
    const { store, repo, first } = setup();
    await store.load();
    const pending = deferred<StoredBookmark>();
    vi.mocked(repo.update).mockReturnValueOnce(pending.promise);
    const write = store.edit([first.url], { title: "Pending" });
    await Promise.resolve();
    const listener = vi.fn();
    store.subscribe(listener);
    store.dispose();
    pending.reject(new Error("Late failure"));
    await write;
    expect(listener).not.toHaveBeenCalled();
  });
  it("keeps local IDs stable on refresh and skips unchanged fields and duplicate tags", async () => {
    const { store, repo, first } = setup();
    await store.load();
    await store.edit([first.url], { title: "Original" });
    await store.tag([first.url], ["old"]);
    expect(repo.update).not.toHaveBeenCalled();
    expect(store.resourceFor("local")).toBe("local");
    await store.add([{ id: "local", data: { url: "https://example.net/", title: "New" } }]);
    const created = await vi.mocked(repo.create).mock.results[0]?.value;
    if (!created) throw new Error("Missing created fixture");
    expect(store.resourceFor("local")).toBe(created.url);
    vi.mocked(repo.list).mockResolvedValue({ items: [first, created], skipped: [] });
    await store.load();
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual([first.url, "local"]);
    await store.add([{ id: "local", data: created.data }]);
    expect(repo.create).toHaveBeenCalledOnce();
    await store.edit(["local"], { title: "Still editable" });
    expect(store.getSnapshot().items[1]?.data.title).toBe("Still editable");
  });
  it("loads and publishes stable snapshots to subscribers", async () => {
    const { store } = setup();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(store.getSnapshot().status).toBe("loading");
    await store.load();
    expect(store.getSnapshot().status).toBe("ready");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    await store.load();
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it("makes adds, edits, archive, bulk tags and delete visible immediately", async () => {
    const { store, first, repo } = setup();
    await store.load();
    const edit = store.edit([first.url], { title: "New", archived: true });
    expect(store.getSnapshot().items[0]?.data.title).toBe("New");
    expect(store.getSnapshot().saving).toBe(1);
    await edit;
    await store.tag([first.url], [" new "]);
    expect(store.getSnapshot().items[0]?.data.tags).toEqual(["new", "old"]);
    await store.tag([first.url], [" "]);
    expect(repo.update).toHaveBeenCalledTimes(2);
    const add = store.add([{ id: "local", data: { url: "https://example.net/" } }]);
    expect(store.getSnapshot().items).toHaveLength(2);
    await add;
    const commit = vi.fn();
    const undo = store.remove([first.url], commit);
    expect(store.getSnapshot().items).toHaveLength(1);
    undo();
    undo();
    expect(store.getSnapshot().items).toHaveLength(2);
    await store.settled();
    expect(repo.create).toHaveBeenCalledTimes(1);
    expect(repo.remove).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(store.getSnapshot().saving).toBe(0);
  });
  it("rolls back both failed edits without resurrecting an unconfirmed value", async () => {
    const { store, repo, failure, first } = setup();
    await store.load();
    const pending = deferred<StoredBookmark>();
    vi.mocked(repo.update)
      .mockImplementationOnce(() => pending.promise)
      .mockRejectedValueOnce(new Error("second"));
    const one = store.edit([first.url], { title: "First edit" });
    const two = store.edit([first.url], { title: "Second edit", notes: "New note" });
    expect(store.getSnapshot().items[0]?.data.title).toBe("Second edit");
    pending.reject(new Error("first"));
    await one;
    await two;
    expect(store.getSnapshot().items[0]?.data).toEqual(first.data);
    expect(failure).toHaveBeenCalledTimes(2);
  });
  it("keeps newer changes to unrelated fields and uses confirmed versions in order", async () => {
    const { store, repo, first } = setup();
    await store.load();
    vi.mocked(repo.update).mockRejectedValueOnce(new Error("offline"));
    void store.edit([first.url], { archived: true });
    await store.edit([first.url], { title: "Keep me" });
    expect(store.getSnapshot().items[0]?.data).toMatchObject({ title: "Keep me" });
    expect(store.getSnapshot().items[0]?.data.archived).toBeUndefined();
    await store.tag([first.url], ["x"]);
    expect(vi.mocked(repo.update).mock.calls[2]?.[0].etag).toBe('"2"');
  });
  it("commits a conditional delete only after the undo window, restoring the item on failure", async () => {
    vi.useFakeTimers();
    try {
      const { store, repo, first, failure } = setup();
      await store.load();
      vi.mocked(repo.remove).mockRejectedValueOnce(new Error("denied"));
      const commit = vi.fn();
      const undo = store.remove([first.url], commit);
      await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
      expect(repo.remove).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await store.settled();
      expect(repo.remove).toHaveBeenCalledWith(first);
      expect(commit).toHaveBeenCalledOnce();
      expect(store.getSnapshot().items).toHaveLength(1);
      expect(failure).toHaveBeenCalledOnce();
      undo();
      expect(repo.create).not.toHaveBeenCalled();
      store.remove([first.url], commit);
      await vi.advanceTimersByTimeAsync(UNDO_MS);
      expect(store.getSnapshot().items).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps the undo window open while Undo is under the pointer", async () => {
    vi.useFakeTimers();
    try {
      const { store, repo, first } = setup();
      await store.load();
      let hovered = true;
      const undo = store.remove([first.url], vi.fn(), () => hovered);
      await vi.advanceTimersByTimeAsync(UNDO_MS * 3);
      expect(repo.remove).not.toHaveBeenCalled();
      undo();
      expect(store.getSnapshot().items).toHaveLength(1);
      store.remove([first.url], vi.fn(), () => hovered);
      await vi.advanceTimersByTimeAsync(UNDO_MS);
      hovered = false;
      await vi.advanceTimersByTimeAsync(1500);
      await store.settled();
      expect(repo.remove).toHaveBeenCalledExactlyOnceWith(first);
    } finally {
      vi.useRealTimers();
    }
  });
  it("carries out a removal still inside its undo window when Bookmarks closes, once", async () => {
    vi.useFakeTimers();
    try {
      const { store, repo, first } = setup();
      await store.load();
      const commit = vi.fn();
      store.remove([first.url], commit);
      store.dispose();
      store.remove([first.url], commit)();
      await vi.advanceTimersByTimeAsync(UNDO_MS);
      expect(repo.remove).toHaveBeenCalledExactlyOnceWith(first);
      expect(commit).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it("moves a deleted bookmark to the bin, and deletes it when the pod can't keep one", async () => {
    vi.useFakeTimers();
    try {
      const { repo, failure, read, first } = setup();
      const put = vi.fn(async (_item: { url: string; etag: string }) => {});
      const unkept = vi.fn();
      const store = createLibraryStore(repo, failure, read, { put }, unkept);
      const removeNow = async () => {
        await store.load();
        store.remove([first.url], vi.fn());
        await vi.advanceTimersByTimeAsync(UNDO_MS);
        await store.settled();
      };
      await removeNow();
      expect(put).toHaveBeenCalledExactlyOnceWith({ url: first.url, etag: first.etag });
      expect(repo.remove).not.toHaveBeenCalled();
      expect(store.getSnapshot().items).toEqual([]);
      // Any other failure leaves the bookmark where it was.
      put.mockRejectedValueOnce(new PrivateContainerError("bookmarks"));
      await removeNow();
      expect(repo.remove).not.toHaveBeenCalled();
      expect(failure).toHaveBeenCalledOnce();
      expect(store.getSnapshot().items).toHaveLength(1);
      expect(unkept).not.toHaveBeenCalled();
      put.mockRejectedValueOnce(new BinUnavailableError());
      await removeNow();
      expect(repo.remove).toHaveBeenCalledExactlyOnceWith(first);
      expect(unkept).toHaveBeenCalledExactlyOnceWith(1);
      const quiet = createLibraryStore(repo, failure, read, {
        put: () => Promise.reject(new BinUnavailableError()),
      });
      await quiet.load();
      quiet.remove([first.url], vi.fn());
      await vi.advanceTimersByTimeAsync(UNDO_MS);
      await quiet.settled();
      expect(repo.remove).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("fences editor changes against both refreshes and preceding optimistic writes", async () => {
    const { store, repo, first, failure } = setup();
    await store.load();
    const current = { ...first, etag: '"external"', data: { ...first.data, notes: "Remote" } };
    vi.mocked(repo.list).mockResolvedValueOnce({ items: [current], skipped: [] });
    await store.load();
    expect(() => store.edit([first.url], { notes: "Local" }, first.data)).toThrow("changed");
    await store.edit([first.url], { title: "Local title" }, first.data);
    expect(repo.update).toHaveBeenCalledWith(current, { title: "Local title" });
    expect(store.getSnapshot().items[0]?.data.notes).toBe("Remote");

    vi.mocked(repo.update).mockRejectedValueOnce(new Error("Earlier edit failed"));
    const pending = store.edit([first.url], { title: "Optimistic" });
    const opening = store.getSnapshot().items[0]?.data;
    await store.edit([first.url], { title: "From editor" }, opening);
    await pending;
    expect(repo.update).toHaveBeenCalledTimes(2);
    expect(failure.mock.lastCall?.[0]).toMatchObject({
      message: expect.stringContaining("changed"),
    });
    expect(() => store.edit(["missing"], { title: "Gone" }, first.data)).toThrow("changed");
  });
  it.each([
    new StorageError("rate-limited", { url: record().url, method: "POST", status: 429 }),
    new StorageError("unauthenticated", { url: record().url, method: "POST", status: 401 }),
    new BookmarkPrivacyError(),
  ])("stops terminal imports and retries only failed and unattempted bookmarks (%s)", async (error) => {
    const { store, repo, failure } = setup();
    await store.load();
    // Six are sent at once, so four others are on their way when the second is refused.
    const sent = ["saved", "failed", "third", "fourth", "fifth", "sixth"];
    const batch = [...sent, "unattempted", "untouched"].map((id) => ({
      id,
      data: { url: `https://example.net/${id}` },
    }));
    const initialCreate = vi.mocked(repo.create).getMockImplementation();
    const firstSave = deferred<StoredBookmark>();
    const [saved] = batch;
    if (!saved) throw new Error("Missing import fixture");
    vi.mocked(repo.create).mockReturnValueOnce(firstSave.promise).mockRejectedValueOnce(error);
    const importing = store.importBookmarks(batch);
    await store.retryImport();
    firstSave.resolve({
      url: "https://pod.example/bookmarks/saved.ttl",
      etag: '"saved"',
      data: saved.data,
    });
    await importing;
    expect(repo.create).toHaveBeenCalledTimes(6);
    expect(failure).toHaveBeenCalledWith(error, { left: 3, total: 8 });
    expect(store.getSnapshot().importRemaining).toBe(3);
    expect(store.getSnapshot().items.map(({ data }) => data.url)).toContain(saved.data.url);
    if (initialCreate) vi.mocked(repo.create).mockImplementation(initialCreate);
    await store.retryImport();
    expect(
      vi
        .mocked(repo.create)
        .mock.calls.slice(6)
        .map(([data]) => data),
    ).toEqual([1, 6, 7].map((index) => batch[index]?.data));
    expect(store.getSnapshot().importRemaining).toBe(0);
  });
  it("keeps the access refusal when a second import fails and retries both with their notes", async () => {
    const { store, repo, failure } = setup();
    await store.load();
    const denied = new StorageError("forbidden", {
      url: record().url,
      method: "POST",
      status: 403,
    });
    const batch = ["First", "Second", "Saved"].map((id) => ({
      id,
      data: { url: `https://example.net/${id}`, notes: `${id} highlight` },
    }));
    vi.mocked(repo.create)
      .mockRejectedValueOnce(denied)
      .mockRejectedValueOnce(new Error("Offline"));
    await store.importBookmarks(batch);
    expect(failure).toHaveBeenCalledExactlyOnceWith(denied, { left: 2, total: 3 });
    expect(store.getSnapshot().importRemaining).toBe(2);
    await store.retryImport();
    expect(
      vi
        .mocked(repo.create)
        .mock.calls.slice(3)
        .map(([data]) => data),
    ).toEqual(batch.slice(0, 2).map(({ data }) => data));
    expect(store.getSnapshot().importRemaining).toBe(0);
  });
  it("changes many bookmarks six at a time and says how far it has come", async () => {
    vi.useFakeTimers();
    try {
      const { store, repo } = setup();
      const many = Array.from({ length: 30 }, (_, index) => record(`many-${index}`));
      vi.mocked(repo.list).mockResolvedValue({ items: many, skipped: [] });
      await store.load();
      let open = 0;
      let most = 0;
      vi.mocked(repo.update).mockImplementation(async (previous, patch) => {
        most = Math.max(most, ++open);
        await new Promise((resolve) => setTimeout(resolve, 300));
        open--;
        return { ...previous, data: { ...previous.data, ...patch } };
      });
      const seen: unknown[] = [];
      const last = new Set<unknown>();
      let renders = 0;
      store.subscribe(() => {
        renders++;
        const { items, progress } = store.getSnapshot();
        if (items[29]) last.add(items[29]);
        if (progress) seen.push(progress);
      });
      const saving = store.tag(
        many.map(({ url }) => url),
        ["later"],
      );
      await vi.advanceTimersByTimeAsync(1500);
      await saving;
      expect(most).toBe(6);
      expect(seen[0]).toEqual({ done: 7, total: 30 });
      // Not once for each bookmark, which made a long change slower the longer it was.
      expect(renders).toBeLessThan(10);
      // The same object from the press to the end, so its row is drawn once and not at each step.
      expect(last.size).toBe(1);
      expect(store.getSnapshot()).toMatchObject({ saving: 0, progress: null });
      expect(store.getSnapshot().items.every(({ data }) => data.tags?.includes("later"))).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });
  it("shows what has arrived while a long list is opening, and only then", async () => {
    const { store, repo, first } = setup();
    const rest = deferred<BookmarkListing>();
    let arrive: ((items: StoredBookmark[]) => void) | undefined;
    vi.mocked(repo.list).mockImplementation(async (options) => {
      arrive = options?.onProgress;
      return rest.promise;
    });
    const loading = store.load();
    arrive?.([]);
    expect(store.getSnapshot().items).toHaveLength(0);
    arrive?.([first]);
    // Straight after: too soon to draw again.
    arrive?.([first, record("two")]);
    expect(store.getSnapshot()).toMatchObject({ status: "loading", items: [{ id: first.url }] });
    expect(store.getSnapshot().items).toHaveLength(1);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 600);
    arrive?.([first, record("two")]);
    expect(store.getSnapshot().items).toHaveLength(2);
    // Each time it waits longer than the last.
    clock.mockReturnValue(Date.now() + 600);
    arrive?.([first]);
    expect(store.getSnapshot().items).toHaveLength(2);
    clock.mockRestore();
    const item = store.getSnapshot().items[0];
    rest.resolve({ items: [first, record("two")], skipped: [] });
    await loading;
    expect(store.getSnapshot()).toMatchObject({ status: "ready" });
    expect(store.getSnapshot().items).toHaveLength(2);
    // The same object, so its row is not drawn again.
    expect(store.getSnapshot().items[0]).toBe(item);
    const later = store.reload();
    expect(repo.list).toHaveBeenLastCalledWith(expect.objectContaining({ onlyChanged: true }));
    arrive?.([first]);
    expect(store.getSnapshot().items).toHaveLength(2);
    await later;
  });
  it("handles partial bulk failures and ignores missing records", async () => {
    const { store, repo, first } = setup();
    vi.mocked(repo.list).mockResolvedValue({ items: [first, record("two")], skipped: [] });
    await store.load();
    vi.mocked(repo.update).mockRejectedValueOnce(new Error("conflict"));
    await store.edit([first.url, record("two").url, "missing"], { archived: true });
    expect(store.getSnapshot().items.map((item) => Boolean(item.data.archived))).toEqual([
      false,
      true,
    ]);
    vi.mocked(repo.create).mockRejectedValueOnce(new Error("create failure"));
    await store.add([{ id: "failed", data: { url: "https://example.net/" } }]);
    expect(store.getSnapshot().items).toHaveLength(2);
  });
  it("fences stale refreshes and reports read errors, clearing denied data", async () => {
    const { store, repo, first } = setup();
    await store.load();
    const slow = deferred<BookmarkListing>();
    vi.mocked(repo.list).mockReturnValueOnce(slow.promise);
    const read = store.load();
    await store.edit([first.url], { title: "Keep" });
    slow.resolve({ items: [first], skipped: [] });
    await read;
    expect(store.getSnapshot().items[0]?.data.title).toBe("Keep");
    vi.mocked(repo.list).mockRejectedValueOnce(new Error("offline"));
    await store.load();
    expect(store.getSnapshot().status).toBe("error");
    expect(store.getSnapshot().items).toHaveLength(1);
    vi.mocked(repo.list).mockRejectedValueOnce({ code: "forbidden" });
    await store.load();
    expect(store.getSnapshot().items).toEqual([]);
  });
  it("clears previously read bookmarks and shows an error when the session expires", async () => {
    const { store, repo } = setup();
    await store.load();
    expect(store.getSnapshot().items).toHaveLength(1);
    const error = { code: "unauthenticated" };
    vi.mocked(repo.list).mockRejectedValueOnce(error);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ status: "error", error, items: [] });
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ status: "ready", error: null });
    expect(store.getSnapshot().items).toHaveLength(1);
  });
  it("fences out-of-order successes, errors and disposed sessions", async () => {
    const { store, repo } = setup();
    const slow = deferred<BookmarkListing>();
    vi.mocked(repo.list).mockReturnValueOnce(slow.promise);
    const old = store.load();
    await store.load();
    slow.reject(new Error("stale error"));
    await old;
    expect(store.getSnapshot().status).toBe("ready");
    const late = deferred<BookmarkListing>();
    vi.mocked(repo.list).mockReturnValueOnce(late.promise);
    const read = store.load();
    store.dispose();
    late.resolve({ items: [], skipped: [] });
    await read;
    await store.edit([record().url], { title: "Ignored" });
    expect(repo.update).not.toHaveBeenCalled();
    expect(store.getSnapshot().items).toHaveLength(1);
  });
  it("renames, merges and deletes a tag on every bookmark that has it", async () => {
    const { repo, store } = setup();
    await store.load();
    expect(await store.retag("old", " New ")).toBe(true);
    expect(store.getSnapshot().items[0]?.data.tags).toEqual(["New"]);
    await store.tag([store.getSnapshot().items[0]?.id as string], ["b"]);
    await store.retag("New", "b");
    expect(store.getSnapshot().items[0]?.data.tags).toEqual(["b"]);
    await store.retag("b", null);
    expect(store.getSnapshot().items[0]?.data.tags).toEqual([]);
    vi.mocked(repo.update).mockClear();
    for (const to of ["", "none"]) expect(await store.retag("none", to)).toBe(true);
    expect(await store.retag("missing", "other")).toBe(true);
    expect(repo.update).not.toHaveBeenCalled();
  });
  it("reports a save that failed so the typed words can come back", async () => {
    const { repo, store, failure } = setup();
    await store.load();
    vi.mocked(repo.create).mockRejectedValueOnce(new Error("offline"));
    expect(await store.add([{ id: "new", data: { url: "https://example.org/new" } }])).toBe(false);
    expect(failure).toHaveBeenCalledOnce();
  });
  it("asks for the version a pod left out before the next change", async () => {
    const { repo, store, first, read, failure } = setup();
    await store.load();
    // Community Solid Server answers a PUT without an ETag.
    vi.mocked(repo.update).mockImplementation(async (record, patch) => {
      if (!record.etag) throw new Error("This pod did not supply a version for a safe edit");
      return { ...record, etag: null, data: { ...record.data, ...patch } };
    });
    await store.edit([first.url], { archived: true });
    const written = store.getSnapshot().items[0]?.data;
    // The pod may give the tags back in another order.
    read.mockResolvedValue({
      ...first,
      etag: '"2"',
      data: { ...written, tags: ["old"] } as StoredBookmark["data"],
    });
    expect(await store.edit([first.url], { archived: false })).toBe(true);
    expect(vi.mocked(repo.update).mock.calls[1]?.[0].etag).toBe('"2"');
    expect(failure).not.toHaveBeenCalled();
    // Somebody else's change in between is a conflict, not something to write over.
    read.mockResolvedValue({ ...first, etag: '"3"', data: { ...first.data, title: "Theirs" } });
    expect(await store.edit([first.url], { notes: "Mine" })).toBe(false);
    expect(repo.update).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().items[0]?.data.title).toBe("Theirs");
  });
  it("uses the matching read after a quick save with a weak version", async () => {
    const { repo, store, first, read } = setup();
    await store.load();
    const fresh = {
      ...first,
      url: "https://pod.example/bookmarks/new.ttl",
      etag: '"fresh"',
      data: { url: first.data.url, title: "Saved just now" },
    };
    vi.mocked(repo.create).mockResolvedValueOnce({ ...fresh, etag: 'W/"old"' });
    read.mockResolvedValue(fresh);
    expect(await store.add([{ id: "quick", data: fresh.data }])).toBe(true);
    expect(await store.edit(["quick"], { notes: "Additional details" })).toBe(true);
    expect(repo.update).toHaveBeenCalledExactlyOnceWith(fresh, { notes: "Additional details" });
  });

  it.each([
    "weak",
    "unversioned",
    "replaced",
    "refused",
  ])("doesn't delete a just-saved link on a %s read", async (step) => {
    const { repo, store, first, read, failure } = setup();
    await store.load();
    const saved = { ...first, url: "https://pod.example/bookmarks/new.ttl", etag: 'W/"old"' };
    vi.mocked(repo.create).mockResolvedValueOnce(saved);
    await store.add([{ id: "quick", data: first.data }]);
    if (step === "refused") read.mockRejectedValue(new Error("Can't read"));
    else if (step === "replaced")
      read.mockResolvedValue({
        ...saved,
        etag: '"new"',
        data: { ...saved.data, notes: "Keep this" },
      });
    else read.mockResolvedValue({ ...saved, etag: step === "weak" ? 'W/"new"' : null });
    vi.useFakeTimers();
    try {
      store.remove(["quick"], vi.fn());
      await vi.advanceTimersByTimeAsync(UNDO_MS);
      await store.settled();
    } finally {
      vi.useRealTimers();
    }
    expect(repo.remove).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledOnce();
    expect(store.getSnapshot().items.find((item) => item.id === "quick")).toBeDefined();
  });

  it.each([
    "gone",
    "offline",
  ])("handles a refresh after a conditional delete finds the link %s", async (state) => {
    const { repo, store, first, read, failure } = setup();
    await store.load();
    vi.mocked(repo.remove).mockRejectedValueOnce(
      new StorageError("precondition-failed", { url: first.url, method: "DELETE" }),
    );
    if (state === "gone") read.mockResolvedValueOnce(undefined);
    else read.mockRejectedValueOnce(new Error("Offline"));
    vi.useFakeTimers();
    try {
      store.remove([first.url], vi.fn());
      await vi.advanceTimersByTimeAsync(UNDO_MS);
      await store.settled();
    } finally {
      vi.useRealTimers();
    }
    expect(repo.remove).toHaveBeenCalledExactlyOnceWith(first);
    expect(failure).toHaveBeenCalledOnce();
    expect(store.getSnapshot().items).toHaveLength(state === "gone" ? 0 : 1);
  });

  it("adds several tags to a bookmark in one write", async () => {
    const { repo, store, first } = setup();
    await store.load();
    await store.tag([first.url], ["b", "a", " a "]);
    expect(repo.update).toHaveBeenCalledExactlyOnceWith(first, { tags: ["a", "b", "old"] });
  });
  it("takes the newer version after a conflict, so the next try can be saved", async () => {
    const { repo, store, first, read } = setup();
    await store.load();
    const newer = { ...first, etag: '"9"', data: { ...first.data, notes: "From the phone" } };
    read.mockResolvedValue(newer);
    vi.mocked(repo.update).mockRejectedValueOnce(
      new StorageError("precondition-failed", { url: first.url, method: "PUT" }),
    );
    const opening = store.getSnapshot().items[0]?.data;
    expect(await store.edit([first.url], { title: "Mine" }, opening)).toBe(false);
    const latest = store.getSnapshot().items[0]?.data;
    expect(latest?.notes).toBe("From the phone");
    expect(await store.edit([first.url], { title: "Mine" }, latest)).toBe(true);
    expect(repo.update).toHaveBeenLastCalledWith(newer, { title: "Mine" });
  });
});

it("never falls through to permanent delete when the second read still has no version", async () => {
  const { read, repo, failure, first } = setup();
  const missing = { ...first, etag: null };
  vi.mocked(repo.list).mockResolvedValueOnce({ items: [missing], skipped: [] });
  read.mockResolvedValue(missing);
  const put = vi.fn();
  const store = createLibraryStore(repo, failure, read, { put });
  await store.load();
  store.remove([first.url], vi.fn());
  store.dispose();
  await store.settled();
  expect(failure).toHaveBeenCalledOnce();
  expect(put).not.toHaveBeenCalled();
  expect(repo.remove).not.toHaveBeenCalled();
});
