// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import {
  type EntryData,
  type JournalEntry,
  JournalPhotoLeftError,
  JournalPrivacyError,
  type JournalStore,
} from "@jeswr/solid-journal";
import { describe, expect, it, vi } from "vitest";
import { UNDO_MS } from "../src/apps/bookmarks/state/undo-window";
import { JournalController } from "../src/apps/journal/state/journal-controller";
import { BinUnavailableError } from "../src/lib/bin";

const data: EntryData = { text: "Today was a good day.", created: new Date("2026-11-11") };
const original: JournalEntry = { ...data, url: "https://pod.example/journal/one.ttl", etag: '"1"' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture() {
  let version = 1;
  const server = new Map([[original.url, original]]);
  const store: JournalStore = {
    container: "https://pod.example/journal/",
    initialize: vi.fn(async () => {}),
    register: vi.fn(async () => {}),
    makePrivate: vi.fn(async () => {}),
    list: vi.fn(async () => [...server.values()]),
    read: vi.fn(async (url) => {
      const entry = server.get(url);
      if (!entry) throw new Error("The entry is no longer available");
      return entry;
    }),
    save: vi.fn(async (value, existing) => {
      const saved = {
        ...value,
        url: existing?.url ?? "https://pod.example/journal/new.ttl",
        etag: `"${++version}"`,
      };
      server.set(saved.url, saved);
      return saved;
    }),
    remove: vi.fn(async (entry) => {
      server.delete(entry.url);
    }),
    attach: vi.fn(async () => "https://pod.example/journal/photo.png"),
    photo: vi.fn(),
  };
  const failed = vi.fn();
  const controller = new JournalController(store, failed);
  return { store, failed, controller, server };
}
it("keeps a draft and explains a privacy refusal so the user can safely retry", async () => {
  const { store, controller } = fixture();
  const message = "This journal entry is shared. Review its permissions in Drive.";
  vi.mocked(store.save).mockRejectedValueOnce(new JournalPrivacyError(message));
  controller.save(data);
  await controller.settled();
  expect(controller.getSnapshot().failed).toMatchObject([
    { data, conflict: false, privacyMessage: message },
  ]);
  controller.retryFailed();
  await controller.settled();
  expect(controller.getSnapshot().failed).toEqual([]);
});

it("loads, notifies subscribers and stops notifying after unsubscribe", async () => {
  const { controller } = fixture();
  const changed = vi.fn();
  const stop = controller.subscribe(changed);
  expect(controller.getSnapshot().loading).toBe(true);
  await controller.load();
  expect(controller.getSnapshot().entries).toEqual([original]);
  expect(changed).toHaveBeenCalledOnce();
  stop();
  await controller.load();
  expect(changed).toHaveBeenCalledOnce();
});

it.each([
  false,
  true,
])("follows a pending save's validator and URL (new draft: %s)", async (isNew) => {
  const { store, controller } = fixture();
  await controller.load();
  const upload = deferred<string>();
  vi.mocked(store.attach).mockReturnValueOnce(upload.promise);
  controller.save({ ...data, title: "First" }, isNew ? undefined : original, [new Blob(["photo"])]);
  await vi.waitFor(() => expect(store.attach).toHaveBeenCalledOnce());
  const pending = controller.getSnapshot().entries.find((entry) => entry.title === "First");
  expect(pending?.etag).toBeNull();
  controller.save({ ...data, title: "Second" }, pending);
  upload.resolve("https://pod.example/journal/photo.png");
  await controller.settled();
  const calls = vi.mocked(store.save).mock.calls;
  const result = await vi.mocked(store.save).mock.results[0]?.value;
  expect(calls[1]?.[1]).toEqual(result);
  expect(calls[1]?.[1]?.url).not.toMatch(/^draft:/);
  expect(calls[1]?.[1]?.etag).toBeTruthy();
  expect(calls[1]?.[0].images).toContain("https://pod.example/journal/photo.png");
  expect(store.read).not.toHaveBeenCalled();
  expect(controller.getSnapshot().failed).toEqual([]);
  expect(controller.getSnapshot().entries.find((entry) => entry.url === result.url)?.title).toBe(
    "Second",
  );
});

it("re-resolves a missing validator on each non-conflict Retry and permits Discard", async () => {
  const { store, controller, server } = fixture();
  await controller.load();
  const missing = { ...original, etag: null };
  vi.mocked(store.read).mockRejectedValueOnce(new Error("offline"));
  controller.save({ ...data, title: "My words" }, missing);
  await controller.settled();
  expect(controller.getSnapshot().failed[0]).toMatchObject({ conflict: false, existing: missing });
  expect(store.save).not.toHaveBeenCalled();
  const fresh = { ...original, etag: '"fresh"' };
  server.set(original.url, fresh);
  controller.retryFailed();
  await controller.settled();
  expect(store.read).toHaveBeenCalledTimes(2);
  expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ title: "My words" }), fresh);
  expect(controller.getSnapshot().failed).toEqual([]);
  vi.mocked(store.attach).mockRejectedValueOnce(new TypeError("Unsupported photo"));
  controller.save(data, fresh, [new Blob(["bad"])]);
  await controller.settled();
  const failure = controller.getSnapshot().failed[0];
  expect(failure?.conflict).toBe(false);
  controller.discardFailed(failure?.id ?? -1);
  expect(controller.getSnapshot().failed).toEqual([]);
});

it.each([
  "save",
  "delete",
])("does not use a newer writer's version for a queued %s after a PUT without an ETag", async (action) => {
  const { controller, store, server } = fixture();
  const first = { ...original, text: "First edit", etag: null };
  vi.mocked(store.save).mockResolvedValueOnce(first);
  const remote = { ...first, text: "Written on the laptop", etag: '"laptop"' };
  server.set(original.url, remote);
  controller.save(first, original);
  if (action === "save") controller.save({ ...data, text: "Second edit" }, original);
  else controller.remove(original);
  await controller.settled();
  expect(server.get(original.url)).toEqual(remote);
  expect(store.remove).not.toHaveBeenCalled();
  expect(store.save).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().failed).toMatchObject([
    { conflict: true, data: action === "save" ? { text: "Second edit" } : null },
  ]);
});

it("resolves a weak PUT version only against the same journal entry", async () => {
  const { controller, store, server } = fixture();
  const weak = { ...original, etag: 'W/"a"' };
  controller.save({ ...data, text: "Mine" }, weak);
  await controller.settled();
  expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ text: "Mine" }), original);
  const current = { ...weak, text: "Changed elsewhere" };
  server.set(original.url, current);
  controller.remove(weak);
  await controller.settled();
  expect(store.remove).not.toHaveBeenCalled();
  expect(controller.getSnapshot().failed).toMatchObject([{ conflict: true }]);
});

it("will not send a weak version with a journal edit or an explicit overwrite", async () => {
  const { controller, store, server } = fixture();
  const weak = { ...original, etag: 'W/"only"' };
  server.set(original.url, weak);
  controller.save({ ...data, text: "More words" }, weak);
  await controller.settled();
  expect(store.save).not.toHaveBeenCalled();
  const failed = controller.getSnapshot().failed[0];
  expect(failed?.data?.text).toBe("More words");
  controller.retryFailed();
  await controller.settled();
  expect(store.save).not.toHaveBeenCalled();
  server.set(original.url, { ...weak, text: "Other words" });
  controller.retryFailed();
  await controller.settled();
  const conflict = controller.getSnapshot().failed[0];
  expect(conflict?.conflict).toBe(true);
  controller.overwriteFailed(conflict?.id ?? -1);
  await controller.settled();
  expect(store.save).not.toHaveBeenCalled();
});

it.each([
  "save",
  "delete",
] as const)("handles a queued %s when the initial draft save fails", async (action) => {
  const { store, controller } = fixture();
  vi.mocked(store.save).mockRejectedValueOnce(new Error("offline"));
  controller.save(data);
  const pending = controller.getSnapshot().entries[0];
  if (!pending) throw new Error("Missing draft");
  expect(pending.url).toMatch(/^draft:/);
  const revised = { ...data, text: "More words" };
  if (action === "save") controller.save(revised, pending);
  else controller.remove(pending);
  await controller.settled();
  expect(store.read).not.toHaveBeenCalled();
  expect(store.remove).not.toHaveBeenCalled();
  expect(controller.getSnapshot().failed).toMatchObject([{ data, conflict: false }]);
  if (action === "save") expect(store.save).toHaveBeenLastCalledWith(revised, undefined);
  else expect(store.save).toHaveBeenCalledOnce();
});

it("re-reads after a failed save still lacks a validator, instead of retrying it forever", async () => {
  const { store, controller } = fixture();
  const missing = { ...original, etag: null };
  vi.mocked(store.read).mockResolvedValueOnce(missing);
  vi.mocked(store.save).mockRejectedValueOnce(new Error("Reload this entry before editing it"));
  controller.save(data, missing);
  await controller.settled();
  expect(controller.getSnapshot().failed[0]).toMatchObject({ conflict: false, existing: missing });
  controller.retryFailed();
  await controller.settled();
  expect(store.read).toHaveBeenCalledTimes(2);
  expect(vi.mocked(store.save).mock.calls[1]?.[1]?.etag).toBe(original.etag);
  expect(controller.getSnapshot().failed).toEqual([]);
});

it("overwrites one entry despite another shared entry being skipped from the journal", async () => {
  const { store, controller, server } = fixture();
  vi.mocked(store.list).mockImplementation(async (options) => {
    if (!options?.onPrivacySkip) throw new JournalPrivacyError("Other entry is shared");
    options.onPrivacySkip("https://pod.example/journal/shared.ttl");
    return [...server.values()];
  });
  await controller.load();
  vi.mocked(store.save).mockRejectedValueOnce({ code: "precondition-failed" });
  controller.save({ ...data, text: "My words" }, original);
  await controller.settled();
  const fresh = { ...original, etag: '"remote"' };
  server.set(original.url, fresh);
  controller.overwriteFailed(controller.getSnapshot().failed[0]?.id ?? -1);
  await controller.settled();
  expect(store.read).toHaveBeenCalledExactlyOnceWith(original.url);
  expect(vi.mocked(store.save).mock.calls[1]?.[1]).toEqual(fresh);
  expect(controller.getSnapshot()).toMatchObject({ failed: [], skipped: 1, error: false });
  expect(controller.getSnapshot().entries[0]?.text).toBe("My words");
});

it("clears a conflicted create through an explicit fresh create", async () => {
  const { store, controller } = fixture();
  const interrupted = new WeakSet<EntryData>();
  const save = vi.mocked(store.save).getMockImplementation();
  vi.mocked(store.save).mockImplementation(async (value, existing) => {
    if (value === data || interrupted.has(value)) {
      interrupted.add(value);
      throw { code: "precondition-failed" };
    }
    if (!save) throw new Error("Missing save");
    return save(value, existing);
  });
  controller.save(data);
  await controller.settled();
  const conflict = controller.getSnapshot().failed[0];
  expect(conflict).toMatchObject({ conflict: true, key: expect.stringMatching(/^draft:/) });
  controller.overwriteFailed(conflict?.id ?? -1);
  await controller.settled();
  expect(store.read).not.toHaveBeenCalled();
  expect(vi.mocked(store.save).mock.calls[1]?.[1]).toBeUndefined();
  expect(vi.mocked(store.save).mock.calls[1]?.[0]).not.toBe(data);
  expect(controller.getSnapshot().failed).toEqual([]);
  expect(controller.getSnapshot().entries.some((entry) => entry.text === data.text)).toBe(true);
});
it("paints saves immediately and serialises writes against confirmed versions", async () => {
  const { store, controller } = fixture();
  await controller.load();
  const first = deferred<JournalEntry>();
  vi.mocked(store.save).mockReturnValueOnce(first.promise);
  controller.save({ ...data, title: "first" }, original);
  controller.save({ ...data, title: "second" }, original);
  expect(controller.getSnapshot().entries[0]?.title).toBe("second");
  expect(controller.getSnapshot().saving).toBe(2);
  first.resolve({ ...original, title: "first", etag: '"2"' });
  await controller.settled();
  expect(vi.mocked(store.save).mock.calls[1]?.[1]?.etag).toBe('"2"');
  expect(controller.getSnapshot().entries[0]?.title).toBe("second");
  expect(controller.getSnapshot().saving).toBe(0);
});
it("doesn't resurrect failed writes when both pending updates fail, and retains retry data", async () => {
  const { store, controller, failed } = fixture();
  await controller.load();
  vi.mocked(store.save)
    .mockRejectedValueOnce(new Error("offline"))
    .mockRejectedValueOnce(new Error("offline"));
  controller.save({ ...data, title: "first" }, original);
  controller.save({ ...data, title: "second" }, original);
  await controller.settled();
  expect(controller.getSnapshot().entries).toEqual([original]);
  expect(controller.getSnapshot().failed).toHaveLength(2);
  expect(failed).toHaveBeenCalledTimes(2);
  controller.retryFailed();
  await controller.settled();
  expect(controller.getSnapshot().entries[0]?.title).toBe("second");
  expect(controller.getSnapshot().failed).toEqual([]);
});
it("doesn't let an older failure roll back a newer successful update", async () => {
  const { store, controller } = fixture();
  await controller.load();
  vi.mocked(store.save).mockRejectedValueOnce(new Error("offline"));
  controller.save({ ...data, title: "old" }, original);
  controller.save({ ...data, title: "new" }, original);
  await controller.settled();
  expect(controller.getSnapshot().entries[0]?.title).toBe("new");
});
it("fences stale reads started before writes and overlapping reloads", async () => {
  const { store, controller } = fixture();
  const old = deferred<JournalEntry[]>();
  vi.mocked(store.list).mockReturnValueOnce(old.promise);
  const loading = controller.load();
  controller.save({ ...data, title: "new" });
  await controller.settled();
  old.resolve([original]);
  await loading;
  expect(controller.getSnapshot().entries.some((entry) => entry.title === "new")).toBe(true);
  const delayed = deferred<JournalEntry[]>();
  vi.mocked(store.list).mockReturnValueOnce(delayed.promise);
  const read = controller.load();
  vi.mocked(store.list).mockResolvedValueOnce([original]);
  await controller.load();
  delayed.resolve([]);
  await read;
  expect(controller.getSnapshot().entries).toEqual([original]);
});
it("retains loaded content during a read error and permits retry", async () => {
  const { store, controller } = fixture();
  await controller.load();
  vi.mocked(store.list).mockRejectedValueOnce(new Error("network"));
  await controller.load();
  expect(controller.getSnapshot()).toMatchObject({
    loading: false,
    error: true,
    entries: [original],
  });
  await controller.load();
  expect(controller.getSnapshot().error).toBe(false);
});
it("ignores a stale read failure and skips a reload while a write is pending", async () => {
  const { store, controller } = fixture();
  const old = deferred<JournalEntry[]>();
  vi.mocked(store.list).mockReturnValueOnce(old.promise);
  const reading = controller.load();
  await controller.load();
  old.reject(new Error("late network error"));
  await reading;
  expect(controller.getSnapshot().error).toBe(false);
  const save = deferred<JournalEntry>();
  vi.mocked(store.save).mockReturnValueOnce(save.promise);
  controller.save({ ...data, title: "pending" }, original);
  await controller.load();
  expect(controller.getSnapshot().entries[0]?.title).toBe("pending");
  save.resolve({ ...original, title: "pending" });
  await controller.settled();
});
it("optimistically removes an entry, rolls back on failure and retries deletion", async () => {
  const { store, controller } = fixture();
  await controller.load();
  vi.mocked(store.remove).mockRejectedValueOnce(new Error("offline"));
  controller.remove(original);
  expect(controller.getSnapshot().entries).toEqual([]);
  await controller.settled();
  expect(controller.getSnapshot().entries).toEqual([original]);
  controller.retryFailed();
  await controller.settled();
  expect(controller.getSnapshot().entries).toEqual([]);
});
it("uploads photos in the background and retains files after failure", async () => {
  const { store, controller } = fixture();
  const photo = new Blob(["image"], { type: "image/png" });
  vi.mocked(store.attach).mockRejectedValueOnce(new Error("offline"));
  controller.save(data, undefined, [photo]);
  expect(controller.getSnapshot().entries).toHaveLength(1);
  await controller.settled();
  expect(controller.getSnapshot().failed[0]?.photos).toEqual([photo]);
  controller.retryFailed();
  await controller.settled();
  expect(
    controller.getSnapshot().entries.find((entry) => entry.url.endsWith("new.ttl"))?.images,
  ).toEqual(["https://pod.example/journal/photo.png"]);
});
it("clears previously loaded records when access is revoked", async () => {
  const { store, controller } = fixture();
  await controller.load();
  vi.mocked(store.list).mockRejectedValueOnce({ code: "forbidden" });
  await controller.load();
  expect(controller.getSnapshot()).toMatchObject({ entries: [], error: true });
});
it("retains uploaded photo references when a later upload fails, then retries only the remaining photo", async () => {
  const { store, controller } = fixture();
  const first = new Blob(["first"], { type: "image/png" });
  const second = new Blob(["second"], { type: "image/png" });
  vi.mocked(store.attach)
    .mockResolvedValueOnce("https://pod.example/journal/first.png")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce("https://pod.example/journal/second.png");
  controller.save(data, undefined, [first, second]);
  await controller.settled();
  expect(controller.getSnapshot().failed[0]?.photos).toEqual([second]);
  expect(controller.getSnapshot().failed[0]?.data?.images).toEqual([
    "https://pod.example/journal/first.png",
  ]);
  controller.retryFailed();
  await controller.settled();
  expect(store.attach).toHaveBeenCalledTimes(3);
  expect(
    controller.getSnapshot().entries.find((entry) => entry.url.endsWith("new.ttl"))?.images,
  ).toEqual(["https://pod.example/journal/first.png", "https://pod.example/journal/second.png"]);
});

it("uses the editor's ETag after a notification refresh, for saves and deletes", async () => {
  const { store, controller, server } = fixture();
  await controller.load();
  const changed = { ...original, text: "Another device's words", etag: '"remote"' };
  server.set(original.url, changed);
  await controller.load();
  controller.save({ ...data, text: "My draft" }, original);
  await controller.settled();
  expect(vi.mocked(store.save).mock.calls[0]?.[1]?.etag).toBe(original.etag);
  controller.remove(original);
  await controller.settled();
  // Only our confirmed save may advance the validator, never the remote refresh.
  expect(vi.mocked(store.remove).mock.calls[0]?.[0].etag).toBe('"2"');
});

it("retains conflicts and photos through retry, then conditionally overwrites only on explicit choice", async () => {
  const { store, controller, server } = fixture();
  await controller.load();
  const changed = { ...original, text: "Other device", etag: '"remote"' };
  server.set(original.url, changed);
  vi.mocked(store.save).mockRejectedValueOnce({ code: "precondition-failed" });
  const photo = new Blob(["photo"], { type: "image/png" });
  controller.save({ ...data, text: "My words" }, original, [photo]);
  await controller.settled();
  expect(controller.getSnapshot().entries).toEqual([changed]);
  const conflict = controller.getSnapshot().failed[0];
  expect(conflict).toMatchObject({
    conflict: true,
    data: { text: "My words", images: [expect.any(String)] },
  });
  controller.retryFailed();
  await controller.settled();
  expect(store.save).toHaveBeenCalledOnce();
  expect(controller.getSnapshot().failed).toEqual([conflict]);
  controller.overwriteFailed(conflict?.id ?? -1);
  await controller.settled();
  expect(vi.mocked(store.save).mock.calls[1]?.[1]).toEqual(changed);
  expect(store.attach).toHaveBeenCalledOnce();
  expect(controller.getSnapshot().entries[0]?.text).toBe("My words");
  expect(controller.getSnapshot().failed).toEqual([]);
});

it("blocks queued edits after a conflict and allows Discard mine without writing", async () => {
  const { store, controller } = fixture();
  await controller.load();
  vi.mocked(store.save).mockRejectedValueOnce({ code: "precondition-failed" });
  controller.save({ ...data, text: "First" }, original);
  controller.save({ ...data, text: "Latest words" }, original);
  await controller.settled();
  expect(store.save).toHaveBeenCalledOnce();
  expect(controller.getSnapshot().failed.map((edit) => edit.conflict)).toEqual([true, true]);
  for (const edit of controller.getSnapshot().failed) controller.discardFailed(edit.id);
  controller.overwriteFailed(-1);
  expect(controller.getSnapshot().failed).toEqual([]);
  expect(controller.getSnapshot().entries).toEqual([original]);
  expect(store.save).toHaveBeenCalledOnce();
});

it("keeps a repeated overwrite conflict and never retries it automatically", async () => {
  const { store, controller } = fixture();
  await controller.load();
  vi.mocked(store.save).mockRejectedValue({ code: "precondition-failed" });
  controller.save(data, original);
  await controller.settled();
  controller.overwriteFailed(controller.getSnapshot().failed[0]?.id ?? -1);
  await controller.settled();
  expect(controller.getSnapshot().failed[0]?.conflict).toBe(true);
  controller.retryFailed();
  await controller.settled();
  expect(store.save).toHaveBeenCalledTimes(2);
});

it("reports skipped private entries and exposes explicit container repair", async () => {
  const { store, controller, failed } = fixture();
  vi.mocked(store.list).mockImplementationOnce(async (options) => {
    options?.onPrivacySkip?.(original.url);
    return [];
  });
  await controller.load();
  expect(controller.getSnapshot().skipped).toBe(1);
  vi.mocked(store.list).mockRejectedValueOnce(new JournalPrivacyError("shared", undefined, true));
  await controller.load();
  expect(controller.getSnapshot()).toMatchObject({ entries: [], needsPrivacy: true });
  await controller.makePrivate();
  expect(store.makePrivate).toHaveBeenCalledOnce();
  expect(controller.getSnapshot()).toMatchObject({ skipped: 0, needsPrivacy: false });
  vi.mocked(store.makePrivate).mockRejectedValueOnce(new Error("offline"));
  await controller.makePrivate();
  expect(failed).toHaveBeenCalledOnce();
  vi.mocked(store.makePrivate).mockRejectedValueOnce(
    new JournalPrivacyError("Review both scopes in Drive"),
  );
  await controller.makePrivate();
  expect(controller.getSnapshot().privacyMessage).toBe("Review both scopes in Drive");
});

it("preserves a conflict as an edit if the remote entry disappears during explicit overwrite", async () => {
  const { store, controller, server } = fixture();
  await controller.load();
  vi.mocked(store.save).mockRejectedValueOnce({ code: "precondition-failed" });
  controller.save(data, original);
  await controller.settled();
  server.delete(original.url);
  controller.overwriteFailed(controller.getSnapshot().failed[0]?.id ?? -1);
  await controller.settled();
  expect(controller.getSnapshot().failed[0]).toMatchObject({
    conflict: true,
    existing: original,
    data,
  });
  controller.retryFailed();
  await controller.settled();
  expect(store.save).toHaveBeenCalledOnce();
});

it("keeps the original validator on a normal failed-save retry after a remote refresh", async () => {
  const { store, controller, server } = fixture();
  await controller.load();
  vi.mocked(store.save).mockRejectedValueOnce(new Error("network"));
  controller.save(data, original);
  server.set(original.url, { ...original, etag: '"remote"' });
  await controller.settled();
  controller.retryFailed();
  await controller.settled();
  expect(vi.mocked(store.save).mock.calls[1]?.[1]?.etag).toBe(original.etag);
});

it("retains delete conflicts until explicit overwrite uses the refreshed validator", async () => {
  const { store, controller, server } = fixture();
  await controller.load();
  vi.mocked(store.remove).mockRejectedValueOnce({ code: "precondition-failed" });
  controller.remove(original);
  const changed = { ...original, etag: '"remote"' };
  server.set(original.url, changed);
  await controller.settled();
  expect(controller.getSnapshot().failed[0]).toMatchObject({ data: null, conflict: true });
  controller.retryFailed();
  await controller.settled();
  expect(store.remove).toHaveBeenCalledOnce();
  controller.overwriteFailed(controller.getSnapshot().failed[0]?.id ?? -1);
  await controller.settled();
  expect(vi.mocked(store.remove).mock.calls[1]?.[0]).toEqual(changed);
  expect(controller.getSnapshot().entries).toEqual([]);
});

it("reports an edit settled when saved, discarded or replaced, never on failure alone", async () => {
  const { store, controller } = fixture();
  const settled = vi.fn();
  controller.save(data, undefined, [], settled);
  expect(settled).not.toHaveBeenCalled();
  await controller.settled();
  expect(settled).toHaveBeenCalledOnce();

  const discarded = vi.fn();
  vi.mocked(store.save).mockRejectedValueOnce(new Error("offline"));
  controller.save(data, undefined, [], discarded);
  await controller.settled();
  expect(discarded).not.toHaveBeenCalled();
  controller.discardFailed(controller.getSnapshot().failed[0]?.id as number);
  expect(discarded).toHaveBeenCalledOnce();

  const replaced = vi.fn();
  vi.mocked(store.save).mockRejectedValueOnce(new Error("offline"));
  controller.save(data, original, [], replaced);
  await controller.settled();
  controller.save({ ...data, text: "Newer" }, original);
  await controller.settled();
  // Another save of the entry does not hold these words, so they wait for a choice.
  expect(replaced).not.toHaveBeenCalled();
  expect(controller.getSnapshot().failed).toMatchObject([{ data, conflict: true }]);
  controller.discardFailed(controller.getSnapshot().failed[0]?.id as number);
  expect(replaced).toHaveBeenCalledOnce();

  // An unrelated failed entry stays.
  vi.mocked(store.save).mockRejectedValueOnce(new Error("offline"));
  controller.save({ ...data, text: "Another entry" });
  await controller.settled();
  controller.save({ ...data, text: "Newest" }, original);
  await controller.settled();
  expect(controller.getSnapshot().failed).toMatchObject([{ data: { text: "Another entry" } }]);
  controller.discardFailed(controller.getSnapshot().failed[0]?.id as number);

  const overwritten = vi.fn();
  vi.mocked(store.save).mockRejectedValueOnce(
    Object.assign(new Error("changed"), { code: "precondition-failed" }),
  );
  controller.save(data, undefined, [], overwritten);
  await controller.settled();
  controller.overwriteFailed(controller.getSnapshot().failed[0]?.id as number);
  expect(overwritten).not.toHaveBeenCalled();
  await controller.settled();
  expect(overwritten).toHaveBeenCalledOnce();
});

it("refuses a stale draft's save even after this page saved a newer version", async () => {
  const { store, controller } = fixture();
  await controller.load();
  controller.save({ ...data, text: "First draft" }, original);
  await controller.settled();
  // Two drafts began from version 1; following our own save would silently replace the first.
  controller.save({ ...data, text: "Second draft" }, original, [], undefined, {
    exact: true,
    draft: "two",
  });
  await controller.settled();
  expect(vi.mocked(store.save).mock.calls[1]?.[1]).toEqual(original);
});

it("gives a failed edit back for more writing without settling its draft", async () => {
  const { store, controller } = fixture();
  const settled = vi.fn();
  vi.mocked(store.save).mockRejectedValueOnce(new Error("offline"));
  controller.save(data, original, [], settled, { exact: true, draft: "one" });
  await controller.settled();
  const failed = controller.getSnapshot().failed[0];
  expect(failed).toMatchObject({ draft: "one", exact: true });
  controller.takeBack(failed?.id as number);
  expect(controller.getSnapshot().failed).toEqual([]);
  expect(settled).not.toHaveBeenCalled();
});

it("saves words as a new entry once the entry they belong to was deleted elsewhere", async () => {
  const { store, controller, server } = fixture();
  await controller.load();
  server.delete(original.url);
  vi.mocked(store.save).mockRejectedValueOnce({ code: "precondition-failed" });
  controller.save({ ...data, text: "Not lost" }, original);
  await controller.settled();
  controller.saveFailedAsNew(-1);
  controller.saveFailedAsNew(controller.getSnapshot().failed[0]?.id as number);
  await controller.settled();
  expect(vi.mocked(store.save).mock.lastCall?.[1]).toBeUndefined();
  expect(controller.getSnapshot()).toMatchObject({ failed: [], entries: [{ text: "Not lost" }] });
});

it("drops a failed deletion once the entry was edited instead", async () => {
  const { store, controller } = fixture();
  await controller.load();
  vi.mocked(store.remove).mockRejectedValueOnce(new Error("offline"));
  controller.remove(original);
  await controller.settled();
  controller.save({ ...data, text: "Kept after all" }, original);
  await controller.settled();
  expect(controller.getSnapshot().failed).toEqual([]);
});

it("hides a deleted entry at once, brings it back on Undo and deletes it on leaving", async () => {
  vi.useFakeTimers();
  try {
    const { store, controller } = fixture();
    await controller.load();
    const committed = vi.fn();
    const undo = controller.removeWithUndo(original, committed, () => false);
    expect(controller.getSnapshot()).toMatchObject({ entries: [], removing: 1 });
    // A refresh during the window does not bring it back.
    await controller.load();
    expect(controller.getSnapshot().entries).toEqual([]);
    undo();
    expect(controller.getSnapshot()).toMatchObject({ entries: [original], removing: 0 });
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(store.remove).not.toHaveBeenCalled();
    controller.removeWithUndo(original, committed, () => false);
    controller.dispose();
    await controller.settled();
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(original);
    expect(committed).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ entries: [], removing: 0 });
  } finally {
    vi.useRealTimers();
  }
});

it("shows a screenful as soon as it is here, then the rest as it arrives", async () => {
  const { store, controller } = fixture();
  const all = Array.from({ length: 60 }, (_, index) => ({
    ...original,
    url: `https://pod.example/journal/${index}.ttl`,
  }));
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const seen: number[] = [];
  controller.subscribe(() => seen.push(controller.getSnapshot().entries.length));
  vi.mocked(store.list).mockImplementation(async (options) => {
    for (let count = 1; count <= 60; count++) {
      if (count === 40) now.mockReturnValue(2000);
      options?.onProgress?.(() => all.slice(0, count));
    }
    return all;
  });
  try {
    await controller.load();
    expect(seen).toEqual([20, 40, 60]);
    expect(controller.getSnapshot().loading).toBe(false);
    // Everything is on screen from then on: reading it again must not make it shrink.
    seen.length = 0;
    await controller.load();
    expect(seen).toEqual([60]);
  } finally {
    now.mockRestore();
  }
});
it("shows nothing from a first reading that a save has overtaken", async () => {
  const { store, controller } = fixture();
  const reading = deferred<void>();
  vi.mocked(store.list).mockImplementationOnce(async (options) => {
    await reading.promise;
    for (let count = 0; count < 30; count++) options?.onProgress?.(() => [original]);
    return [original];
  });
  const opening = controller.load();
  controller.save(data);
  reading.resolve();
  await opening;
  await controller.settled();
  expect(controller.getSnapshot()).toMatchObject({ loading: false, saving: 0 });
  expect(controller.getSnapshot().entries).toHaveLength(2);
  expect(store.list).toHaveBeenLastCalledWith(expect.objectContaining({ onlyChanged: true }));
});
describe("importing entries", () => {
  const items = (count: number, photos: () => Blob[] = () => []) =>
    Array.from({ length: count }, (_, index) => ({
      data: { ...data, text: `Entry ${index}` },
      photos,
    }));
  function importing() {
    const setup = fixture();
    let id = 0;
    vi.mocked(setup.store.save).mockImplementation(async (value) => {
      const saved = { ...value, url: `https://pod.example/journal/i${++id}.ttl`, etag: '"1"' };
      setup.server.set(saved.url, saved);
      return saved;
    });
    return setup;
  }
  it("adds every entry with its photos and reports how far it is", async () => {
    const { store, controller } = importing();
    await controller.load();
    let time = 1000;
    const now = vi.spyOn(Date, "now").mockImplementation(() => (time += 300));
    const progress: (number | undefined)[] = [];
    controller.subscribe(() => progress.push(controller.getSnapshot().importing?.done));
    const under = controller.importEntries(items(8, () => [new Blob(["a"]), new Blob(["b"])]));
    // A second import waits for the first.
    await controller.importEntries(items(1));
    await under;
    now.mockRestore();
    expect(store.attach).toHaveBeenCalledTimes(16);
    expect(vi.mocked(store.save).mock.calls[0]?.[0].images).toHaveLength(2);
    expect(progress[0]).toBe(0);
    expect(progress).toContain(8);
    expect(controller.getSnapshot().importing).toBeNull();
    expect(controller.getSnapshot().entries).toHaveLength(9);
  });
  it("goes on past an entry that can't be saved, and says how many are left", async () => {
    const { store, controller } = importing();
    vi.mocked(store.save).mockRejectedValueOnce(new Error("Too long"));
    await controller.importEntries(items(7));
    expect(controller.getSnapshot().importing).toEqual({
      done: 6,
      failed: 1,
      total: 7,
      running: false,
    });
    controller.dismissImport();
    expect(controller.getSnapshot().importing).toBeNull();
  });
  it("keeps every refused photo clean-up visible through another import and a successful retry", async () => {
    const { store, controller } = importing();
    const photo = (name: string) => new JournalPhotoLeftError(`${store.container}${name}.png`);
    const one = photo("one");
    const two = photo("two");
    const three = photo("three");
    vi.mocked(store.attach)
      .mockRejectedValueOnce(one)
      .mockRejectedValueOnce(two)
      .mockRejectedValueOnce({ status: 403 })
      .mockRejectedValueOnce(new JournalPrivacyError("Check the folder"));
    const pictures = () => [new Blob(["a"])];
    await controller.importEntries(items(10, pictures));
    expect(store.attach).toHaveBeenCalledTimes(5);
    expect(controller.getSnapshot().importing?.privacyMessage).toContain("You don't have access.");
    expect(controller.getSnapshot().importing?.privacyMessage).toContain("Check the folder");
    const seen = controller.getSnapshot().unverifiedPhotos;
    expect(seen).toEqual([one.url, two.url]);
    await controller.importEntries(items(9, pictures));
    expect(controller.getSnapshot().importing).toBeNull();
    expect(controller.getSnapshot().unverifiedPhotos).toEqual(seen);
    vi.mocked(store.attach).mockRejectedValueOnce(three);
    controller.save(data, undefined, pictures());
    await controller.settled();
    expect(controller.getSnapshot().failed[0]?.photos).toHaveLength(1);
    expect(controller.getSnapshot().failed[0]?.data?.images).toBeUndefined();
    controller.dismissPhotoWarnings(seen);
    controller.retryFailed();
    await controller.settled();
    expect(controller.getSnapshot().unverifiedPhotos).toEqual([three.url]);
    controller.dismissPhotoWarnings([three.url]);
    expect(controller.getSnapshot().unverifiedPhotos).toEqual([]);
  });
  it.each([
    new JournalPrivacyError("shared"),
    Object.assign(new Error("offline"), { code: "network" }),
  ])("stops when no entry could be saved: %s", async (error) => {
    const { store, controller } = importing();
    vi.mocked(store.save).mockRejectedValue(error);
    await controller.importEntries(items(40));
    expect(vi.mocked(store.save).mock.calls.length).toBeLessThanOrEqual(5);
    expect(controller.getSnapshot().importing).toMatchObject({ done: 0, failed: 40 });
    // A photo left in the pod where others may see it must be named.
    expect(controller.getSnapshot().importing?.privacyMessage).toBe(
      error instanceof JournalPrivacyError ? "shared" : undefined,
    );
  });
  it("stops when Journal closes, and leaves reading again to a save under way", async () => {
    const { store, controller } = importing();
    const slow = deferred<JournalEntry>();
    vi.mocked(store.save).mockReturnValueOnce(slow.promise);
    controller.save(data);
    await vi.waitFor(() => expect(store.save).toHaveBeenCalled());
    await controller.importEntries(items(1));
    expect(store.list).not.toHaveBeenCalled();
    slow.resolve(original);
    await controller.settled();
    vi.mocked(store.save).mockClear();
    controller.dispose();
    await controller.importEntries(items(3));
    expect(store.save).not.toHaveBeenCalled();
  });
});

describe("with Recently deleted", () => {
  const removing = async (put: () => Promise<void>, existing = original) => {
    const { store, failed } = fixture();
    const unbinned = vi.fn();
    const bin = { put: vi.fn(put) };
    const controller = new JournalController(store, failed, bin, unbinned);
    await controller.load();
    controller.remove(existing);
    await controller.settled();
    return { store, failed, unbinned, bin, controller };
  };
  it("moves the version the person deleted there", async () => {
    const { store, bin, unbinned } = await removing(async () => {});
    expect(bin.put).toHaveBeenCalledExactlyOnceWith({ url: original.url, etag: '"1"' });
    expect(store.remove).not.toHaveBeenCalled();
    expect(unbinned).not.toHaveBeenCalled();
  });
  it("keeps the entry, and the choice to try again, when it can't be moved", async () => {
    const { store, failed, controller } = await removing(async () => {
      throw Object.assign(new Error("changed"), { code: "precondition-failed" });
    });
    expect(store.remove).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().failed).toMatchObject([{ data: null, conflict: true }]);
    expect(controller.getSnapshot().entries).toHaveLength(1);
  });
  it("keeps the original entry and its photo while a refused move waits for retry", async () => {
    const photo = "https://pod.example/journal/192fd562-7455-40ad-b455-c25ce7a8b788.png";
    const { controller, store } = await removing(
      async () => {
        throw Object.assign(new Error("Refused"), { status: 403 });
      },
      { ...original, images: [photo] },
    );
    expect(store.remove).not.toHaveBeenCalled();
    expect(controller.getSnapshot().failed[0]?.privacyMessage).toBe("You don't have access.");
    expect(controller.getSnapshot().failed[0]?.existing?.images).toEqual([photo]);
  });
  it("doesn't move an entry its journal refuses to delete", async () => {
    const { store, failed, server } = fixture();
    const bin = { put: vi.fn(async ({ url }: { url: string }) => void server.delete(url)) };
    const moveAway = vi.fn().mockRejectedValue(new Error("Wait for this entry to sync"));
    const controller = new JournalController({ ...store, moveAway }, failed, bin);
    await controller.load();
    controller.remove(original);
    await controller.settled();
    expect(bin.put).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().entries).toHaveLength(1);
    moveAway.mockImplementation(async (_entry, move) => move());
    controller.retryFailed();
    await controller.settled();
    expect(bin.put).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().entries).toEqual([]);
  });
  it("deletes for good, and says so, when the pod can't have a bin", async () => {
    const unavailable = async () => {
      throw Object.assign(Object.create(BinUnavailableError.prototype), { message: "no bin" });
    };
    const { store, unbinned } = await removing(unavailable);
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(original);
    expect(unbinned).toHaveBeenCalledOnce();
    const { store: plain, failed } = fixture();
    const controller = new JournalController(plain, failed, { put: vi.fn(unavailable) });
    controller.remove(original);
    await controller.settled();
    expect(plain.remove).toHaveBeenCalledOnce();
  });
});
it("won't adopt a different version after a save without a validator", async () => {
  const { store, server, failed } = fixture();
  const put = vi.fn();
  const controller = new JournalController(store, failed, { put });
  const missing = { ...original, etag: null };
  server.set(original.url, { ...original, text: "Another tab's new words" });
  controller.remove(missing);
  await controller.settled();
  expect(put).not.toHaveBeenCalled();
  expect(store.remove).not.toHaveBeenCalled();
  expect(controller.getSnapshot().failed).toMatchObject([{ conflict: true, existing: missing }]);
  expect(controller.getSnapshot().entries[0]?.text).toBe("Another tab's new words");
});
it("refuses an unversioned deletion and keeps access refusals distinct", async () => {
  const { store, server, failed } = fixture();
  const put = vi.fn();
  const controller = new JournalController(store, failed, { put });
  const missing = { ...original, etag: null };
  server.set(missing.url, missing);
  controller.remove(missing);
  await controller.settled();
  expect(put).not.toHaveBeenCalled();
  expect(store.remove).not.toHaveBeenCalled();
  expect(controller.getSnapshot().failed).toMatchObject([{ conflict: false }]);
  server.set(original.url, original);
  put.mockRejectedValueOnce({ status: 403 });
  controller.retryFailed();
  await controller.settled();
  expect(controller.getSnapshot().failed[0]?.privacyMessage).toBe("You don't have access.");
  expect(store.remove).not.toHaveBeenCalled();
  vi.mocked(store.list).mockRejectedValueOnce({ status: 403 });
  await controller.load();
  expect(controller.getSnapshot()).toMatchObject({
    error: true,
    privacyMessage: "You don't have access.",
    entries: [],
  });
});

it("also clears private entries if the session has expired", async () => {
  const { store, controller } = fixture();
  await controller.load();
  expect(controller.getSnapshot().entries).toHaveLength(1);
  vi.mocked(store.list).mockRejectedValueOnce({ code: "unauthenticated" });
  await controller.load();
  expect(controller.getSnapshot()).toMatchObject({ entries: [], error: true });
});

it("keeps words and photos in one waiting edit before releasing its draft", async () => {
  const { store, controller } = fixture();
  const photos = [new Blob(["image"], { type: "image/png" })];
  const staged = { ...original, ...data, etag: "journal-local-revision" };
  const stage = vi.fn(async () => staged);
  Object.assign(store, { stage });
  vi.mocked(store.list).mockResolvedValue([staged]);
  const settled = vi.fn();
  controller.save(data, original, photos, settled);
  await controller.settled();
  expect(stage).toHaveBeenCalledWith(data, original, photos);
  expect(settled).toHaveBeenCalledOnce();
  expect(store.attach).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
  expect(controller.getSnapshot().entries).toEqual([staged]);
  stage.mockRejectedValueOnce(new Error("Disk is full"));
  controller.save(data, staged, photos, settled);
  await controller.settled();
  expect(settled).toHaveBeenCalledOnce();
  expect(controller.getSnapshot().failed).toMatchObject([{ data, photos }]);
});

it("carries newly queued photos into words edited while the first save was pending", async () => {
  const { store, controller } = fixture();
  const saving = deferred<JournalEntry>();
  const stage = vi.fn(
    async (_data: EntryData, _entry: JournalEntry, _photos: Blob[]) => saving.promise,
  );
  const image = "https://pod.example/journal/first.png";
  const existing = "https://pod.example/journal/older.png";
  const earlier = { ...original, images: [existing] };
  const first = { ...earlier, etag: "journal-local-first", images: [existing, image] };
  Object.assign(store, { stage });
  controller.save(earlier, earlier, [new Blob(["image"])]);
  await vi.waitFor(() => expect(stage).toHaveBeenCalledOnce());
  const pending = controller.getSnapshot().entries[0];
  controller.save({ ...data, text: "Another thought", images: [] }, pending);
  saving.resolve(first);
  await controller.settled();
  expect(stage).toHaveBeenLastCalledWith(
    { ...data, text: "Another thought", images: [image] },
    first,
    [],
  );
  expect(store.attach).not.toHaveBeenCalled();
  expect(controller.getSnapshot().failed).toEqual([]);
});
