// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { NoteConflictError } from "../src/apps/notes/lib/model/errors";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createPendingDrafts, type PendingDraft } from "../src/apps/notes/state/pending-drafts";
import { deferred } from "./drive-ui-dom";

const note: StoredNote = {
  url: "https://pod.example/notes/a.ttl",
  title: "Original",
  body: "",
  labels: [],
  etag: '"v1"',
  location: "active",
  format: "text/html",
  revisions: [],
};
function fixture(initial: PendingDraft[] = []) {
  const persist = vi.fn();
  return { pending: createPendingDrafts({ initial, persist }), persist };
}

const text = (...lines: string[]) => lines.map((line) => `<p>${line}</p>`).join("");
it("keeps my words in a clash, and everything else the other person did", async () => {
  // Keep mine used to put back my whole text, which silently undid all their other changes.
  const { pending } = fixture();
  const start = { ...note, body: text("One", "Two", "Three") };
  const latest = { ...start, title: "Renamed", body: text("One theirs", "Two", "Three", "Four") };
  const save = vi.fn(async () => Promise.reject(new NoteConflictError(note.url)));
  pending.change(start, { ...start, body: text("One mine", "Two", "Three") }, save);
  await expect(pending.flush(start, save)).rejects.toThrow();
  pending.resolve({ ...latest, etag: '"v2"' }, true);
  expect(pending.get(note.url)).toMatchObject({
    status: "saving",
    note: { etag: '"v2"' },
    draft: { title: "Renamed", body: text("One mine", "Two", "Three", "Four") },
  });
});

it("compares with what I typed over, though a save brought their words in meanwhile", async () => {
  const { pending, persist } = fixture();
  const first = deferred<StoredNote>();
  const save = vi.fn(async () => first.promise);
  const start = { ...note, body: text("One", "Two") };
  pending.change(start, { ...start, body: text("One m", "Two") }, save);
  const flushing = pending.flush(start, save);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  pending.change(start, { ...start, body: text("One mine", "Two") }, save);
  const theirs = { ...start, body: text("One theirs", "Two, too"), etag: '"v2"' };
  first.resolve(theirs);
  await expect(flushing).rejects.toMatchObject({ name: "NoteConflictError" });
  // What it was typed over outlives further typing and a reload.
  pending.change(start, { ...start, body: text("One mine!", "Two") }, save);
  expect(pending.get(note.url)).toMatchObject({
    status: "conflict",
    base: { body: text("One m", "Two") },
  });
  const stored = persist.mock.lastCall?.[0] as PendingDraft[];
  const reopened = fixture(stored).pending;
  reopened.resolve(theirs, true);
  expect(reopened.get(note.url)?.draft.body).toBe(text("One mine!", "Two, too"));
  expect(reopened.get(note.url)?.base).toBeUndefined();
});
