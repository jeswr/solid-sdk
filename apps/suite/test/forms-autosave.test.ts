// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FormChangedError, type StoredForm } from "../src/apps/forms/lib/data/store";
import {
  addQuestion,
  addSection,
  type FieldDescriptor,
  type FormModel,
  literal,
  newForm,
  newQuestion,
  replaceQuestion,
} from "../src/apps/forms/lib/questions";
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

it("reopens a saved draft when only its private answer key has changed", () => {
  const version = (etag: string) => ({ ...at("start"), key: { etag, graph: {} as never } });
  const draft = new FormDraft({ save: vi.fn() }, version("one"));
  expect(draft.covers(version("one"))).toBe(true);
  expect(draft.covers(version("two"))).toBe(false);
  expect(draft.covers(at("start"))).toBe(false);
  draft.change(at("editing").model);
  expect(draft.covers(version("two"))).toBe(true);
});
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

it("takes back changes one at a time, and typing in one go", async () => {
  const { draft, change, spy } = setup(async (_stored, model) => at(model.label as string));
  const label = () => draft.getState().model.label;
  expect(draft.getState()).toMatchObject({ canUndo: false, canRedo: false });
  draft.undo();
  draft.redo();
  expect(spy).not.toHaveBeenCalled();
  change("T");
  vi.advanceTimersByTime(100);
  change("Te");
  vi.advanceTimersByTime(100);
  change("Tea");
  // A pause starts a new step, and so does another part of the form.
  await vi.advanceTimersByTimeAsync(2000);
  change("Tea party");
  draft.change({ ...draft.getState().model, thanks: "Ta" });
  draft.undo();
  expect(draft.getState().model).not.toHaveProperty("thanks");
  expect(label()).toBe("Tea party");
  draft.undo();
  expect(label()).toBe("Tea");
  draft.redo();
  expect(label()).toBe("Tea party");
  draft.undo();
  draft.undo();
  expect(label()).toBe("start");
  expect(draft.getState()).toMatchObject({ canUndo: false, canRedo: true });
  // What was taken back is saved like any other change.
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(spy.mock.calls.at(-1)?.[1].label).toBe("start");
  // Going on from here leaves the other way behind.
  change("Coffee");
  expect(draft.getState().canRedo).toBe(false);
});
it("takes back each added, removed or reworded part on its own", () => {
  const { draft } = setup(async (_stored, model) => at(model.label as string));
  const edit = (next: (model: FormModel) => FormModel) =>
    draft.change(next(draft.getState().model));
  edit((form) => addQuestion(form, newQuestion("1")));
  edit((form) => addQuestion(form, newQuestion("2")));
  edit((form) => addSection(form, "s"));
  for (const words of ["A", "Ab"])
    edit((form) => ({ ...form, groups: form.groups.map((group) => ({ ...group, label: words })) }));
  for (const words of ["N", "Na"])
    edit((form) => replaceQuestion(form, { ...(form.fields[0] as FieldDescriptor), label: words }));
  // Two parts at once, as moving a question changes.
  edit((form) => ({ ...form, label: "x", description: "y" }));
  for (const expected of [
    { label: "start", first: "Na", group: "Ab" },
    { first: undefined, group: "Ab" },
    { group: "New section" },
    { groups: 0, fields: 2 },
    { fields: 1 },
    { fields: 0 },
  ]) {
    draft.undo();
    const { label, fields, groups } = draft.getState().model;
    if ("label" in expected) expect(label).toBe(expected.label);
    if ("first" in expected) expect(fields[0]?.label).toBe(expected.first);
    if ("group" in expected) expect(groups[0]?.label).toBe(expected.group);
    if (expected.groups !== undefined) expect(groups).toHaveLength(expected.groups);
    if (expected.fields !== undefined) expect(fields).toHaveLength(expected.fields);
  }
  expect(draft.getState().canUndo).toBe(false);
});
it("forgets earlier steps once another version was chosen", async () => {
  const latest = at("theirs");
  const { draft, change } = setup(async () => {
    throw new FormChangedError(latest);
  });
  change("mine");
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(draft.getState().status).toBe("changed");
  await draft.settle("theirs");
  expect(draft.getState()).toMatchObject({ model: latest.model, canUndo: false, canRedo: false });
});

it("keeps a question's words when undoing a typed right answer", () => {
  const field = newQuestion("1", "multiline");
  const model = { ...at("a").model, fields: [field], quiz: { shown: false } };
  const draft = new FormDraft({ save: vi.fn() }, { ...at("a"), model });
  const named = { ...field, label: "What helps?" };
  draft.change({ ...model, fields: [named] });
  for (const answer of ["L", "Li", "Light"])
    draft.change({ ...model, fields: [{ ...named, right: [answer] }] });
  draft.undo();
  expect(draft.getState().model.fields).toEqual([named]);
  draft.redo();
  expect(draft.getState().model.fields[0]?.right).toEqual(["Light"]);
});

it("undoes each answer key tick and the number of marks separately from typing", () => {
  const field = {
    ...newQuestion("1", "grid"),
    rows: [
      { id: "a", label: "First" },
      { id: "b", label: "Next" },
    ],
    options: [literal("Yes"), literal("No")],
  };
  const model = { ...at("a").model, fields: [field], quiz: { shown: false } };
  const draft = new FormDraft({ save: vi.fn() }, { ...at("a"), model });
  const change = (first: string[], second: string[], marks = 1) =>
    draft.change({
      ...model,
      fields: [
        {
          ...field,
          marks,
          options: [
            { ...literal("Yes"), rightIn: first },
            { ...literal("No"), rightIn: second },
          ],
        },
      ],
    });
  change(["a"], []);
  change(["a"], ["b"]);
  change(["a"], ["b"], 2);
  change(["a"], ["b"], 20);
  const now = () => draft.getState().model.fields[0];
  draft.undo();
  expect(now()).toMatchObject({ marks: 1, options: [{ rightIn: ["a"] }, { rightIn: ["b"] }] });
  draft.undo();
  expect(now()?.options?.[1]?.rightIn).toEqual([]);
  draft.undo();
  expect(now()).toEqual(field);
  draft.redo();
  expect(now()?.options?.[0]?.rightIn).toEqual(["a"]);
});

it("takes back a reworded choice in one step, with the sections that go by it", () => {
  const choice = (value: string) => ({ value, termType: "Literal" as const });
  const field = {
    ...newQuestion("1", "choice"),
    options: [choice("Yes"), choice("P")],
  };
  const start = addQuestion(newForm("https://a.example/f.ttl#form"), field);
  const when = { question: field.path, answers: ["P"] };
  const model = { ...start, groups: [{ iri: "urn:g", label: "G", when }] };
  const draft = new FormDraft({ save: async (stored) => stored }, { ...at("a"), model });
  for (const word of ["Po", "Por", "Pork"]) {
    const now = draft.getState().model;
    const [question] = now.fields as [typeof field];
    draft.change(replaceQuestion(now, { ...question, options: [choice("Yes"), choice(word)] }));
  }
  expect(draft.getState().model.groups[0]?.when?.answers).toEqual(["Pork"]);
  draft.undo();
  expect(draft.getState()).toMatchObject({ canUndo: false, model: { groups: [{ when }] } });
});
