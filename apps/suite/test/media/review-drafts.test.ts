// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  isUnsaved,
  ReviewDrafts,
  type ReviewLibrary,
  reviewDraftsFor,
} from "../../src/apps/media/state/review-drafts";
import { record } from "./kit";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(review?: string) {
  const item = record({ review });
  const state = { records: [item] as MediaRecord[], loaded: true, offline: false };
  const write = (patch: Partial<MediaEntry>) => {
    state.records = state.records.map((other) => ({ ...other, data: { ...other.data, ...patch } }));
  };
  const change = vi.fn<ReviewLibrary["change"]>(async (_, patch) => write(patch));
  const onUnsaved = vi.fn();
  const library: ReviewLibrary = {
    records: () => state.records,
    loaded: () => state.loaded,
    offline: () => state.offline,
    change,
    onUnsaved,
  };
  const drafts = new ReviewDrafts();
  const close = drafts.open(library);
  return { item, state, write, change, onUnsaved, library, drafts, close };
}
const pause = () => vi.advanceTimersByTimeAsync(1300);
const stale = () =>
  new StorageError("precondition-failed", { url: "", method: "PUT", status: 412 });

it("keeps what is in a box that has focus, whatever happens to the saved review", async () => {
  const { item, write, drafts, change } = setup("Old");
  drafts.focus(item);
  write({ review: "From elsewhere" });
  expect(drafts.find(item)?.text).toBe("Old");
  await drafts.leave(item);
  expect(drafts.find(item)).toBeUndefined();
  // Typing over a version that was never seen is a conflict, found before anything is written.
  drafts.focus(item);
  drafts.type(item, "Mine");
  await pause();
  expect(drafts.find(item)?.state).toBe("conflict");
  drafts.focus(item);
  drafts.type(item, "Mine, longer");
  await pause();
  await drafts.leave(item);
  await drafts.retry(item);
  expect(change).not.toHaveBeenCalled();
  await drafts.keepMine({ ...item, data: { ...item.data, review: "From elsewhere" } });
  expect(change).toHaveBeenCalledExactlyOnceWith(expect.anything(), { review: "Mine, longer" });
  expect(drafts.getSnapshot()).toEqual([]);
});
it("saves what was typed during a save, at once if the box was left meanwhile", async () => {
  const { item, write, drafts, change } = setup();
  let finish = () => {};
  const slow: ReviewLibrary["change"] = async (_, patch) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    write(patch);
  };
  change.mockImplementationOnce(slow).mockImplementationOnce(slow);
  drafts.type(item, "One");
  await pause();
  drafts.type(item, "One two");
  await pause();
  expect(change).toHaveBeenCalledOnce();
  finish();
  await pause();
  expect(change).toHaveBeenLastCalledWith(expect.anything(), { review: "One two" });
  drafts.type(item, "One two three");
  void drafts.leave(item);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(change).toHaveBeenLastCalledWith(expect.anything(), { review: "One two three" });
  expect(drafts.getSnapshot()).toEqual([]);
});
it("clears a review, and forgets a draft that was taken away during its save", async () => {
  const { item, drafts, change } = setup("Old");
  drafts.type(item, "  ");
  await drafts.leave(item);
  expect(change).toHaveBeenCalledExactlyOnceWith(item, { review: undefined });
  change.mockRejectedValueOnce(new Error("Offline"));
  drafts.type({ ...item, data: { ...item.data, review: undefined } }, "New");
  const saving = drafts.leave(item);
  const taken = drafts.take(item);
  await saving;
  expect(taken?.state).toBe("saving");
  expect(drafts.getSnapshot()).toEqual([]);
  drafts.type({ ...item, data: { ...item.data, review: undefined } }, "Newer");
  const again = drafts.leave(item);
  drafts.take(item);
  await again;
  expect(drafts.getSnapshot()).toEqual([]);
});
it("tells a failure, a conflict and an item that has gone apart, and tries again when asked", async () => {
  const { item, state, drafts, change } = setup();
  change.mockRejectedValueOnce(new Error("Server error")).mockRejectedValueOnce(stale());
  drafts.type(item, "Loved it");
  await drafts.leave(item);
  expect(drafts.find(item)).toMatchObject({ state: "failed", text: "Loved it" });
  expect(drafts.hasUnsaved()).toBe(true);
  // Typing on after a failure is another try.
  drafts.type(item, "Loved it.");
  expect(drafts.find(item)?.state).toBe("idle");
  await drafts.leave(item);
  expect(drafts.find(item)?.state).toBe("conflict");
  await drafts.keepMine(item);
  expect(drafts.find(item)).toBeUndefined();

  change.mockImplementationOnce(async () => {
    state.records = [];
    throw stale();
  });
  state.records = [item];
  drafts.type(item, "Gone meanwhile");
  await drafts.leave(item);
  expect(drafts.find(item)?.state).toBe("gone");
  await drafts.retry(item);
  expect(drafts.find(item)?.state).toBe("gone");
  // Before the library has been read, a missing item says nothing.
  state.loaded = false;
  await drafts.retry(item);
  expect(drafts.find(item)?.state).toBe("idle");
  const draft = drafts.take(item);
  if (!draft) throw new Error("No draft");
  state.records = [item];
  await drafts.putBack({ ...draft, focused: false, state: "saving" });
  expect(state.records[0]?.data.review).toBe("Gone meanwhile");
  // Undoing a deletion does not settle a conflict.
  await drafts.putBack({ ...draft, focused: false, state: "conflict" });
  expect(drafts.find(item)?.state).toBe("conflict");
});
it("keeps a failed restore for copying without attaching it to a replacement at the old address", async () => {
  const { item, state, drafts, change, close, library } = setup();
  drafts.type(item, "Words to keep");
  const taken = drafts.take(item);
  if (!taken) throw new Error("Missing review");
  const copy = drafts.keepForCopy(taken);
  state.records = [{ ...item, data: { ...item.data, title: "A replacement" } }];
  close();
  drafts.open(library);
  drafts.saveAll();
  await pause();
  expect(drafts.find(item)).toBeUndefined();
  expect(drafts.hasUnsaved()).toBe(true);
  expect(drafts.take(copy)).toMatchObject({ text: "Words to keep", state: "gone" });
  expect(change).not.toHaveBeenCalled();
});

it("finds a draft by its item's address once the item has a new identifier", async () => {
  const { item, state, drafts, change } = setup();
  state.records = [{ ...item, id: "new:1", url: null }];
  change.mockImplementationOnce(async (_, patch) => {
    state.records = [{ ...item, id: "new:1", data: { ...item.data, ...patch } }];
  });
  drafts.type(state.records[0] as MediaRecord, "First");
  await pause();
  drafts.type(state.records[0] as MediaRecord, "Second");
  state.records = [{ ...item, data: { ...item.data, review: "First" } }];
  expect(drafts.find(item)?.text).toBe("Second");
  await drafts.leave(item);
  expect(state.records[0]?.data.review).toBe("Second");
  // Deleted by another tab just as its review was saved: the draft has nothing left to say.
  change.mockImplementationOnce(async () => {
    state.records = [];
  });
  drafts.type(item, "Third");
  state.records = [{ ...item, data: { ...item.data, review: undefined } }];
  await drafts.leave(item);
  expect(drafts.getSnapshot()).toEqual([]);
});
it("leaves a box that was entered but not changed alone when everything is saved", async () => {
  const { item, drafts, change } = setup("Old");
  drafts.focus(item);
  drafts.saveAll();
  await pause();
  expect(drafts.find(item)?.text).toBe("Old");
  expect(change).not.toHaveBeenCalled();
});
it("waits offline, saves everything when asked, and warns before the tab closes", async () => {
  const { item, state, drafts, change } = setup();
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leaving()).toBe(false);
  state.offline = true;
  drafts.type(item, "On the train");
  await drafts.leave(item);
  expect(change).not.toHaveBeenCalled();
  expect(leaving()).toBe(true);
  state.offline = false;
  drafts.saveAll();
  await vi.advanceTimersByTimeAsync(0);
  expect(change).toHaveBeenCalledOnce();
  expect(leaving()).toBe(false);
});
it("reports what is still unsaved once Media is closed, and carries on in the next library", async () => {
  const { item, state, drafts, close, onUnsaved, library } = setup();
  const heard = vi.fn();
  const stop = drafts.subscribe(heard);
  state.offline = true;
  drafts.type(item, "Kept");
  expect(heard).toHaveBeenCalled();
  stop();
  close();
  expect(onUnsaved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "Kept" }));
  const draft = drafts.getSnapshot()[0];
  expect(draft && isUnsaved(draft)).toBe(true);
  state.offline = false;
  drafts.open({ ...library });
  // An older library that closes late changes nothing.
  close();
  expect(onUnsaved).toHaveBeenCalledOnce();
  drafts.saveAll();
  await vi.advanceTimersByTimeAsync(0);
  expect(state.records[0]?.data.review).toBe("Kept");
});
it("does nothing without a draft or a library", async () => {
  const { item, drafts } = setup();
  await drafts.leave(item);
  await drafts.retry(item);
  await drafts.keepMine(item);
  expect(drafts.take(item)).toBeUndefined();
  const early = new ReviewDrafts();
  early.type(item, "Too early");
  await early.leave(item);
  expect(early.find(item)?.text).toBe("Too early");
  early.take(item);
});
it("keeps each account's drafts apart", () => {
  const mine = reviewDraftsFor("me");
  expect(reviewDraftsFor("me")).toBe(mine);
  expect(reviewDraftsFor("someone else")).not.toBe(mine);
  expect(reviewDraftsFor("me", "privateNote")).not.toBe(mine);
});

it("keeps a private note apart from the review", async () => {
  const item = record({ review: "For all", privateNote: "Old" });
  const change = vi.fn(async () => {});
  const drafts = new ReviewDrafts("privateNote");
  drafts.open({
    records: () => [item],
    loaded: () => true,
    offline: () => false,
    change,
    onUnsaved: vi.fn(),
  });
  drafts.focus(item);
  expect(drafts.find(item)?.text).toBe("Old");
  drafts.type(item, "A present from Sam");
  await drafts.leave(item);
  expect(change).toHaveBeenCalledExactlyOnceWith(item, { privateNote: "A present from Sam" });
});
