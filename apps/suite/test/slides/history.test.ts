// AUTHORED-BY Claude Fable 5.2
import { type Deck, newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import {
  COALESCE_MS,
  changedSlide,
  DECK_FIELD,
  DeckHistory,
  HISTORY_LIMIT,
  historyShortcut,
} from "../../src/apps/slides/state/history";
import "../drive-ui-dom";

const deck = (name: string): Deck => ({ ...newDeck(name, new Date(0)), slides: [] });

it("steps back and forward, and a new edit discards the redo steps", () => {
  const history = new DeckHistory();
  expect([history.canUndo, history.canRedo]).toEqual([false, false]);
  expect(history.undo(deck("now"))).toBeUndefined();
  expect(history.redo(deck("now"))).toBeUndefined();
  history.record(deck("a"));
  history.record(deck("b"));
  expect(history.undo(deck("c"))?.name).toBe("b");
  expect([history.canUndo, history.canRedo]).toEqual([true, true]);
  expect(history.undo(deck("b"))?.name).toBe("a");
  expect(history.canUndo).toBe(false);
  expect(history.redo(deck("a"))?.name).toBe("b");
  expect(history.redo(deck("b"))?.name).toBe("c");
  expect(history.canRedo).toBe(false);
  expect(history.undo(deck("c"))?.name).toBe("b");
  history.record(deck("b"));
  expect(history.canRedo).toBe(false);
});
it("joins rapid edits to one field into a single step, and nothing else", () => {
  const history = new DeckHistory();
  history.record(deck("start"), "s1:title", 0);
  history.record(deck("s"), "s1:title", COALESCE_MS - 1);
  history.record(deck("st"), "s1:title", 2 * COALESCE_MS - 2);
  expect(history.undo(deck("typed"))?.name).toBe("start");
  expect(history.canUndo).toBe(false);
  // A pause, another field, an untagged edit, and an undo each start a new step.
  const steps = new DeckHistory();
  steps.record(deck("1"), "s1:title", 0);
  steps.record(deck("2"), "s1:title", COALESCE_MS);
  steps.record(deck("3"), "s1:body", COALESCE_MS + 1);
  steps.record(deck("4"), undefined, COALESCE_MS + 2);
  steps.record(deck("5"), "s1:body", COALESCE_MS + 3);
  expect(steps.undo(deck("6"))?.name).toBe("5");
  steps.record(deck("7"), "s1:body", COALESCE_MS + 4);
  const seen: (string | undefined)[] = [];
  for (let current = deck("8"), previous = steps.undo(current); previous; ) {
    seen.push(previous.name);
    current = previous;
    previous = steps.undo(current);
  }
  expect(seen).toEqual(["7", "4", "3", "2", "1"]);
  // The first edit after the history empties is always its own step.
  const emptied = new DeckHistory();
  emptied.record(deck("a"), "name", 0);
  emptied.undo(deck("b"));
  emptied.record(deck("a"), "name", 1);
  expect(emptied.undo(deck("c"))?.name).toBe("a");
});
it("uses the clock when no time is given and forgets the oldest steps past the limit", () => {
  const history = new DeckHistory();
  history.record(deck("a"), "name");
  history.record(deck("b"), "name");
  expect(history.undo(deck("c"))?.name).toBe("a");
  const long = new DeckHistory();
  for (let step = 0; step < HISTORY_LIMIT + 5; step++) long.record(deck(String(step)));
  let count = 0;
  let oldest: Deck | undefined;
  for (let previous = long.undo(deck("end")); previous; previous = long.undo(previous)) {
    oldest = previous;
    count++;
  }
  expect(count).toBe(HISTORY_LIMIT);
  expect(oldest?.name).toBe("5");
});
it("finds the slide an undo changed, ignoring position", () => {
  const a = { ...newSlide("a"), title: "A" };
  const b = { ...newSlide("b"), title: "B" };
  const base = { ...deck("d"), slides: [a, b] };
  expect(changedSlide(base, { ...base, slides: [a, { ...b, title: "B2" }] })).toBe("b");
  expect(changedSlide({ ...base, slides: [a] }, base)).toBe("b");
  expect(
    changedSlide(base, {
      ...base,
      slides: [
        { ...b, position: 0 },
        { ...a, position: 1 },
      ],
    }),
  ).toBeUndefined();
  expect(changedSlide(base, { ...base, slides: [a] })).toBeUndefined();
});
it("maps the undo and redo shortcuts on either modifier", () => {
  const press = (key: string, mods: Partial<Parameters<typeof historyShortcut>[0]> = {}) =>
    historyShortcut({
      key,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      target: null,
      ...mods,
    });
  expect(press("z", { metaKey: true })).toBe("undo");
  expect(press("z", { ctrlKey: true })).toBe("undo");
  expect(press("Z", { metaKey: true, shiftKey: true })).toBe("redo");
  expect(press("z", { ctrlKey: true, shiftKey: true })).toBe("redo");
  expect(press("y", { ctrlKey: true })).toBe("redo");
  expect(press("y", { metaKey: true })).toBeNull();
  expect(press("y", { ctrlKey: true, shiftKey: true })).toBeNull();
  expect(press("z")).toBeNull();
  expect(press("z", { ctrlKey: true, altKey: true })).toBeNull();
  expect(press("x", { ctrlKey: true })).toBeNull();
  expect(press("z", { ctrlKey: true, target: window })).toBe("undo");
});
it("owns undo in deck fields and leaves other fields and dialogs to the browser", () => {
  document.body.innerHTML = `<input id="deck" ${DECK_FIELD}=""><textarea id="notes" ${DECK_FIELD}=""></textarea><input id="search"><button id="button"></button><div role="dialog"><button id="in-dialog"></button><textarea id="import" ${DECK_FIELD}=""></textarea></div><div contenteditable="true"><b id="rich"></b></div>`;
  const press = (id: string) =>
    historyShortcut({
      key: "z",
      metaKey: true,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      target: document.getElementById(id),
    });
  expect(press("deck")).toBe("undo");
  expect(press("notes")).toBe("undo");
  expect(press("button")).toBe("undo");
  expect(press("search")).toBeNull();
  expect(press("in-dialog")).toBeNull();
  expect(press("import")).toBeNull();
  expect(press("rich")).toBeNull();
  document.body.innerHTML = "";
});
