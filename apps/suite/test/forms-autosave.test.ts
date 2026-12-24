// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FormChangedError, type StoredForm } from "../src/apps/forms/lib/data/store";
import { newForm } from "../src/apps/forms/lib/questions";
import { AUTOSAVE_MS, FormDraft } from "../src/apps/forms/state/autosave";
import type { Unsaved } from "../src/shell/lib/unsaved";

const URL_ = "https://pod.example/forms/a.ttl";
const at = (label: string, etag = label): StoredForm => ({
  url: URL_,
  etag,
  modified: null,
  model: { ...newForm(`${URL_}#form`), label },
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(
  save: (
    stored: StoredForm,
    model: StoredForm["model"],
    keepalive?: boolean,
  ) => Promise<StoredForm>,
) {
  const spy = vi.fn(save);
  const saved = vi.fn();
  const draft = new FormDraft({ save: spy }, at("start"), saved);
  const change = (label: string) => draft.change({ ...draft.getState().model, label });
  return { draft, change, spy, saved };
}

it("saves the latest words once, a moment after the last key", async () => {
  const { draft, change, spy, saved } = setup(async (_stored, model) => at(model.label as string));
  const seen: string[] = [];
  const stop = draft.subscribe(() => seen.push(draft.getState().status));
  change("a");
  change("ab");
  expect(draft.unsaved).toBe(true);
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0]?.[1].label).toBe("ab");
  expect(draft.getState().status).toBe("saved");
  expect(draft.unsaved).toBe(false);
  expect(saved).toHaveBeenCalledWith(at("ab"));
  stop();
  const { length } = seen;
  change("abc");
  expect(seen).toHaveLength(length);
});
it("saves words typed during a save afterwards, over that save", async () => {
  let finish: (() => void) | undefined;
  const { draft, change, spy } = setup(
    (_stored, model) =>
      new Promise((resolve) => {
        finish = () => resolve(at(model.label as string));
      }),
  );
  change("one");
  const saving = draft.flush();
  change("two");
  finish?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(spy).toHaveBeenCalledTimes(2);
  expect(spy.mock.calls[1]?.[0].etag).toBe("one");
  finish?.();
  await saving;
  expect(draft.getState()).toMatchObject({ status: "saved", model: { label: "two" } });
});
it("lets the last save outlive the page, and only that one", async () => {
  const { draft, change, spy } = setup(async (_stored, model) => at(model.label as string));
  change("going");
  await draft.flush(true);
  change("back again");
  await draft.flush();
  await draft.flush();
  expect(spy.mock.calls.map((call) => call[2])).toEqual([true, false]);
});
it("keeps the words after a failed save and saves them next time", async () => {
  let fail = true;
  const { draft, change } = setup(async (_stored, model) => {
    if (fail) throw new Error("offline");
    return at(model.label as string);
  });
  change("kept");
  await draft.flush();
  expect(draft.getState()).toMatchObject({ status: "failed", model: { label: "kept" } });
  expect(draft.unsaved).toBe(true);
  fail = false;
  await draft.flush();
  expect(draft.getState().status).toBe("saved");
});
it("asks which version to keep when the form changed elsewhere", async () => {
  const theirs = at("theirs", "v2");
  let clash = true;
  const make = () =>
    setup(async (_stored, model) => {
      if (clash) throw new FormChangedError(theirs);
      return at(model.label as string, "v3");
    });
  const mine = make();
  mine.change("mine");
  await mine.draft.flush();
  expect(mine.draft.getState()).toMatchObject({ status: "changed", model: { label: "mine" } });
  // Nothing is written until they choose, however much more they type.
  mine.change("mine!");
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(mine.spy).toHaveBeenCalledTimes(1);
  clash = false;
  await mine.draft.settle("mine");
  expect(mine.spy.mock.calls[1]?.[0]).toBe(theirs);
  expect(mine.draft.getState()).toMatchObject({ status: "saved", model: { label: "mine!" } });
  await mine.draft.settle("theirs");
  expect(mine.draft.getState().model.label).toBe("mine!");

  clash = true;
  const other = make();
  other.change("mine");
  await other.draft.flush();
  await other.draft.settle("theirs");
  expect(other.draft.getState()).toMatchObject({ status: "saved", model: { label: "theirs" } });
  expect(other.draft.unsaved).toBe(false);
  expect(other.spy).toHaveBeenCalledTimes(1);
});
it("needs nobody to be told about a save", async () => {
  const draft = new FormDraft(
    { save: async (_stored, model) => at(model.label as string) },
    at("a"),
  );
  draft.change(at("b").model);
  await draft.flush();
  expect(draft.getState().status).toBe("saved");
});
it("says so when the last words can't be saved after the page has closed", async () => {
  const fails: (Error | undefined)[] = [new Error("offline"), new Error("offline"), undefined];
  const { draft, change, saved } = setup(async (_stored, model) => {
    const failure = fails.shift();
    if (failure) throw failure;
    return at(model.label as string);
  });
  const lost: Unsaved[] = [];
  const withdraw = vi.fn();
  const tell = (unsaved: Unsaved) => {
    lost.push(unsaved);
    return withdraw;
  };
  change("  Tea ");
  await draft.leave(tell);
  expect(lost).toEqual([{ app: "Forms", what: "form Tea", retry: expect.any(Function) }]);
  expect(await lost[0]?.retry?.()).toMatchObject({ what: "form Tea" });
  expect(withdraw).not.toHaveBeenCalled();
  // Saved on request or by the form itself, opened again: the message goes either way.
  expect(await lost[0]?.retry?.()).toBeUndefined();
  expect(withdraw).toHaveBeenCalledOnce();
  expect(saved).toHaveBeenCalledOnce();
  await draft.leave(tell);
  expect(lost).toHaveLength(1);
});
it("doesn't replace another version from a closed page, and leaves an open page to say so", async () => {
  const { draft, change, spy } = setup(async () => {
    throw new FormChangedError(at("theirs", "v2"));
  });
  const tell = vi.fn();
  change("");
  await draft.leave(tell);
  expect(tell).toHaveBeenCalledExactlyOnceWith({
    app: "Forms",
    what: "form without a name",
    changed: true,
  });
  // Opened again by the time the answer came: the page asks which version to keep.
  draft.subscribe(() => {});
  await draft.leave(tell);
  expect(tell).toHaveBeenCalledOnce();
  expect(spy).toHaveBeenCalledOnce();
});
