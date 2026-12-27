// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { expect, it, vi } from "vitest";
import { NoteConflictError } from "../src/apps/notes/lib/model/errors";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createPendingDrafts, type PendingDraft } from "../src/apps/notes/state/pending-drafts";

const note: StoredNote = {
  url: "https://pod.example/notes/a.ttl",
  title: "Original",
  body: "Body",
  labels: [],
  etag: '"v1"',
  location: "active",
  format: "text/html",
  revisions: [],
};
const draft = { title: "Latest", body: "Latest body", labels: ["A"] };
function fixture(initial: PendingDraft[] = []) {
  const persist = vi.fn();
  return { pending: createPendingDrafts({ initial, persist }), persist };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("does nothing without edits, and warns only while a draft is unsaved", async () => {
  const { pending } = fixture();
  const save = vi.fn();
  const event = { preventDefault: vi.fn(), returnValue: "unchanged" };
  expect(pending.all()).toEqual([]);
  expect(pending.get(note.url)).toBeUndefined();
  expect(await pending.flush(note, save)).toBe(note);
  expect(await pending.retry()).toEqual([]);
  pending.resolve(note, false);
  pending.beforeUnload(event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(event.returnValue).toBe("unchanged");
  pending.change(note, draft, save);
  pending.beforeUnload(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(event.returnValue).toBe("");
  expect(save).not.toHaveBeenCalled();
});

it("persists the latest complete draft and ETag synchronously, independently of its caller", async () => {
  const { pending, persist } = fixture();
  const save = vi.fn(async (baseline, input) => ({ ...baseline, ...input, etag: '"v2"' }));
  const listener = vi.fn();
  const unsubscribe = pending.subscribe(listener);
  pending.change(note, draft, save);
  const updated = { ...draft, title: "Newest", labels: ["A", "B"] };
  pending.change({ ...note, etag: '"stale"' }, updated, save);
  updated.labels.push("Must not leak");
  expect(persist).toHaveBeenLastCalledWith([
    {
      note,
      draft: { ...draft, title: "Newest", labels: ["A", "B"] },
      status: "saving",
    },
  ]);
  expect(save).not.toHaveBeenCalled();
  await pending.retry();
  expect(save).toHaveBeenCalledExactlyOnceWith(
    note,
    { ...draft, title: "Newest", labels: ["A", "B"] },
    '"v1"',
  );
  expect(persist).toHaveBeenLastCalledWith([]);
  expect(listener).toHaveBeenLastCalledWith(note.url, expect.objectContaining({ etag: '"v2"' }));
  const calls = listener.mock.calls.length;
  unsubscribe();
  pending.change(note, draft, save);
  expect(listener).toHaveBeenCalledTimes(calls);
});

it("single-flights writes, drains edits made mid-save with the acknowledged ETag, and retains the prompt", async () => {
  const { pending, persist } = fixture();
  const first = deferred<StoredNote>();
  const second = deferred<StoredNote>();
  const save = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  pending.change(note, draft, save);
  const saving = pending.flush(note, save);
  expect(pending.flush(note, save)).toBe(saving);
  const latest = { ...draft, body: "Even newer" };
  pending.change(note, latest, save);
  const saved = { ...note, ...draft, etag: '"v2"' };
  first.resolve(saved);
  await Promise.resolve();
  expect(save).toHaveBeenLastCalledWith(saved, latest, '"v2"');
  expect(persist).toHaveBeenLastCalledWith([{ note: saved, draft: latest, status: "saving" }]);
  const event = { preventDefault: vi.fn(), returnValue: "" };
  pending.beforeUnload(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  second.resolve({ ...saved, ...latest, etag: '"v3"' });
  expect(await saving).toMatchObject({ ...latest, etag: '"v3"' });
  expect(pending.all()).toEqual([]);
  event.preventDefault.mockClear();
  pending.beforeUnload(event);
  expect(event.preventDefault).not.toHaveBeenCalled();
});

it("hydrates failed drafts after reload, retains them on reconnect failure, then retries successfully", async () => {
  const { pending, persist } = fixture([{ note, draft, status: "failed" }]);
  expect(await pending.retry()).toEqual([]); // No authenticated writer until Notes opens.
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockImplementationOnce(async (baseline, input) => ({ ...baseline, ...input, etag: '"v2"' }));
  pending.bind(note, save);
  expect((await pending.retry())[0]?.status).toBe("rejected");
  expect(pending.get(note.url)).toEqual({ note, draft, status: "failed" });
  expect(persist).toHaveBeenLastCalledWith([{ note, draft, status: "failed" }]);
  await pending.retry();
  expect(pending.get(note.url)).toBeUndefined();
  expect(save).toHaveBeenCalledTimes(2);
});

it("retains conflicts across unmount/reload and edits; only Keep mine rebases their validator", async () => {
  const { pending, persist } = fixture();
  const save = vi
    .fn()
    .mockRejectedValueOnce(new NoteConflictError(note.url))
    .mockImplementationOnce(async (baseline, input) => ({ ...baseline, ...input, etag: '"v3"' }));
  pending.change(note, draft, save);
  await expect(pending.flush(note, save)).rejects.toBeInstanceOf(NoteConflictError);
  const edited = { ...draft, title: "My newest title" };
  pending.change(note, edited, save);
  await expect(pending.flush(note, save)).rejects.toBeInstanceOf(NoteConflictError);
  expect(await pending.retry()).toEqual([]);
  expect(save).toHaveBeenCalledOnce();
  const stored = persist.mock.lastCall?.[0] as PendingDraft[];
  const reopened = fixture(stored).pending;
  expect(reopened.get(note.url)?.status).toBe("conflict");
  const remote = { ...note, body: "Remote", etag: '"remote"' };
  reopened.resolve(remote, true);
  await reopened.flush(remote, save);
  expect(save).toHaveBeenLastCalledWith(remote, edited, '"remote"');
  expect(reopened.all()).toEqual([]);
});

it("Load latest discards the retained conflict and prevents another local write", async () => {
  const { pending, persist } = fixture([{ note, draft, status: "conflict" }]);
  const listener = vi.fn();
  pending.subscribe(listener);
  const remote = { ...note, title: "Remote", etag: '"remote"' };
  pending.resolve(remote, false);
  expect(persist).toHaveBeenLastCalledWith([]);
  expect(listener).toHaveBeenCalledExactlyOnceWith(note.url, remote);
  expect(await pending.retry()).toEqual([]);
  expect(pending.all()).toEqual([]);
});

it("stops draining when Write is revoked during a save and retains the newer local draft", async () => {
  const { pending } = fixture();
  const first = deferred<StoredNote>();
  const save = vi.fn(() => first.promise);
  pending.change(note, draft, save);
  const saving = pending.flush(note, save);
  const latest = { ...draft, body: "Edited while saving" };
  pending.change(note, latest, save);
  pending.bind({ ...note, readOnly: true }, save);
  first.resolve({ ...note, ...draft, etag: '"v2"' });
  await expect(saving).rejects.toMatchObject({ status: 403 });
  expect(save).toHaveBeenCalledOnce();
  expect(pending.get(note.url)).toMatchObject({ draft: latest, status: "read-only" });
  pending.change(note, { ...draft, title: "Must not replace local changes" }, save);
  pending.resolve({ ...note, etag: '"remote"' }, false);
  expect(pending.get(note.url)).toMatchObject({ draft: latest, status: "read-only" });
  expect(await pending.retry()).toEqual([]);
});

it("keeps a restore's preserve flag for one save only, even when edits arrive meanwhile", async () => {
  const { pending } = fixture();
  const first = deferred<StoredNote>();
  const inputs: unknown[] = [];
  const save = vi.fn(async (baseline: StoredNote, input: unknown) => {
    inputs.push(input);
    return inputs.length === 1 ? first.promise : { ...baseline, etag: '"v3"' };
  });
  pending.change(note, { ...draft, preserveCurrent: true }, save);
  const flushing = pending.flush(note, save);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  pending.change(
    note,
    {
      ...draft,
      body: "Typed after",
      preserveCurrent: true,
      restoredMentions: ["https://a.example/#me"],
    },
    save,
  );
  first.resolve({ ...note, ...draft, etag: '"v2"' });
  await flushing;
  expect(inputs).toEqual([
    { ...draft, preserveCurrent: true },
    { ...draft, body: "Typed after", labels: ["A"] },
  ]);
  expect(pending.get(note.url)).toBeUndefined();
});

it("forgets every draft when the person discards them, also one being saved", async () => {
  const { pending, persist } = fixture();
  const other = { ...note, url: "https://pod.example/notes/b.ttl" };
  const saving = deferred<StoredNote>();
  pending.change(note, draft, () => saving.promise);
  pending.change(other, draft, vi.fn());
  const flushed = pending.flush(note, () => saving.promise);
  pending.forget();
  expect(pending.all()).toEqual([]);
  expect(persist).toHaveBeenLastCalledWith([]);
  const saved = { ...note, etag: '"v2"' };
  saving.resolve(saved);
  expect(await flushed).toBe(saved);
  expect(pending.all()).toEqual([]);
});

it("does not bring back a discarded draft whose save then fails", async () => {
  const { pending } = fixture();
  const saving = deferred<void>();
  const save = async () => {
    await saving.promise;
    throw new Error("offline");
  };
  pending.change(note, draft, save);
  const flushed = pending.flush(note, save);
  pending.forget();
  saving.resolve();
  await expect(flushed).rejects.toThrow("offline");
  expect(pending.all()).toEqual([]);
});

it("keeps changes a save took in from elsewhere when more was typed meanwhile", async () => {
  const { pending } = fixture();
  const first = deferred<StoredNote>();
  const inputs: { title: string }[] = [];
  const save = vi.fn(async (baseline: StoredNote, input: unknown) => {
    inputs.push(input as { title: string });
    return inputs.length === 1 ? first.promise : { ...baseline, ...(input as object) };
  });
  pending.change(note, { ...draft, title: "Shop" }, save);
  const flushing = pending.flush(note, save);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  pending.change(note, { ...draft, title: "Shopping" }, save);
  // The save merged a body and a label written on another device.
  first.resolve({
    ...note,
    ...draft,
    title: "Shop",
    body: "Theirs",
    labels: [...draft.labels, "Home"],
    etag: '"v2"',
  });
  await flushing;
  expect(inputs[1]).toEqual({
    ...draft,
    title: "Shopping",
    body: "Theirs",
    labels: [...draft.labels, "Home"],
  });
});

it("asks when what was typed meanwhile changes the same words as a merged save", async () => {
  const { pending } = fixture();
  const first = deferred<StoredNote>();
  const save = vi.fn(async () => first.promise);
  const heard = vi.fn();
  pending.subscribe(heard);
  pending.change(note, { ...draft, body: "Mine" }, save);
  const flushing = pending.flush(note, save);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  pending.change(note, { ...draft, title: "Later" }, save);
  const saved = { ...note, ...draft, title: "Theirs", body: "Mine", etag: '"v2"' };
  first.resolve(saved);
  await expect(flushing).rejects.toMatchObject({ name: "NoteConflictError" });
  expect(heard).toHaveBeenCalledWith(note.url, saved);
  expect(pending.get(note.url)).toMatchObject({
    status: "conflict",
    note: saved,
    draft: { title: "Later" },
  });
  expect(save).toHaveBeenCalledOnce();
});

it("discards one draft and what it was recovered from, and leaves the others", () => {
  const other = { ...note, url: "https://pod.example/notes/b.ttl" };
  const persist = vi.fn();
  const saved = vi.fn();
  const entry = { note, draft, status: "read-only" as const };
  const pending = createPendingDrafts({
    initial: [entry, { ...entry, note: other }],
    persist,
    saved,
  });
  pending.discard(note.url);
  expect(pending.all().map((left) => left.note.url)).toEqual([other.url]);
  expect(saved).toHaveBeenCalledExactlyOnceWith(note.url);
  expect(persist).toHaveBeenLastCalledWith([{ ...entry, note: other }]);
});

it("drops only the reviewed words and only after successful device cleanup", () => {
  const beforeDiscard = vi.fn().mockImplementationOnce(() => {
    throw new Error("Still saved");
  });
  const entry = { note, draft, status: "conflict" as const };
  const pending = createPendingDrafts({ initial: [entry], persist: vi.fn(), beforeDiscard });
  expect(() => pending.discard(note.url, { ...draft, title: "Older" })).toThrow("changed");
  expect(beforeDiscard).not.toHaveBeenCalled();
  expect(() => pending.discard(note.url, draft)).toThrow("Still saved");
  expect(pending.get(note.url)).toBe(entry);
  pending.discard(note.url, draft);
  expect(pending.get(note.url)).toBeUndefined();
  expect(beforeDiscard).toHaveBeenCalledTimes(2);
});

it("keeps a conflict's base while typing and resumes a refused draft only with write access", async () => {
  const base = { ...draft, title: "Original local title" };
  const { pending } = fixture([{ note, draft, base, status: "conflict" }]);
  const save = vi.fn(async () => ({ ...note, etag: '"v2"' }));
  const edited = { ...draft, title: "Edited" };
  pending.change(note, edited, save);
  expect(pending.get(note.url)).toMatchObject({ draft: edited, base, status: "conflict" });
  pending.bind({ ...note, readOnly: true }, save);
  await pending.retry();
  expect(save).not.toHaveBeenCalled();
  expect(pending.get(note.url)?.status).toBe("read-only");
  pending.bind({ ...note, readOnly: false }, save);
  expect(pending.get(note.url)?.status).toBe("saving");
  await pending.retry();
  expect(save).toHaveBeenCalledWith({ ...note, readOnly: false }, edited, note.etag);
});

it("keeps theirs in the history where the two texts can't be compared, or mine was a restore", () => {
  const theirs = { ...note, body: "<table><tr><td>Theirs</td></tr></table>", etag: '"v2"' };
  const restore = { ...draft, preserveCurrent: true };
  const { pending } = fixture([{ note, draft: restore, status: "conflict" }]);
  pending.resolve(theirs, true);
  expect(pending.get(note.url)?.draft).toEqual(restore);
  vi.stubGlobal("window", {});
  const inBrowser = fixture([{ note, draft: restore, status: "conflict" }]).pending;
  inBrowser.resolve(theirs, true);
  vi.unstubAllGlobals();
  expect(inBrowser.get(note.url)?.draft).toEqual(restore);
});

it("only releases an adopted draft once when loading the pod version", () => {
  const saved = vi.fn();
  const pending = createPendingDrafts({
    initial: [{ note, draft, status: "conflict" }],
    persist: vi.fn(),
    saved,
  });
  pending.resolve({ ...note, etag: '"new"' }, false);
  pending.discard(note.url);
  expect(saved).toHaveBeenCalledExactlyOnceWith(note.url);
});
