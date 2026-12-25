// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  addItems,
  MAX_ITEM,
  packingFrom,
  putItemBack,
  readNotes,
  readWords,
  removeItem,
  tickItem,
  unticked,
  writeText,
} from "../src/apps/trips/lib/packing";

it("reads the packing list out of the notes", () => {
  const notes = "Bring cash\n\n- [ ] Passport\n- [x] Charger\n* [X] Adapter";
  const read = readNotes(notes);
  expect(read).toEqual({
    text: "Bring cash",
    packing: [
      { text: "Passport", done: false },
      { text: "Charger", done: true },
      { text: "Adapter", done: true },
    ],
  });
});
it("leaves notes without a list exactly as they are", () => {
  const notes = "  - bread\n[x] not a list\n- [ ]\n";
  expect(readNotes(notes)).toEqual({ text: notes, packing: [] });
  expect(readNotes(undefined)).toEqual({ text: "", packing: [] });
});
it("takes one item from each line that is pasted", () => {
  expect(
    packingFrom("• Socks\n2. Hat\r\n\n- [x] Torch\n3 shirts").map(({ text, done }) => [text, done]),
  ).toEqual([
    ["Socks", false],
    ["Hat", false],
    ["Torch", true],
    ["3 shirts", false],
  ]);
  expect(packingFrom("x".repeat(500))[0]?.text).toHaveLength(MAX_ITEM);
});

const first = (text: string) => ({ field: "checklist" as const, text, nth: 0 });
const list = (checklist: string | undefined) => ({ notes: "- [ ] Hat", checklist });
const headed = "Clothes\n- [ ] Hat\n* [X] Socks\n\nBathroom\n- [ ] Hat\n- [ ] Soap\n\nBring cash";
it("reads a list from its own field, and one that was kept among the notes", () => {
  expect(readWords({ notes: "Cash\n- [x] Map", checklist: "Bag\n- [ ] Hat" })).toEqual({
    text: "Cash",
    packing: [
      { text: "Hat", done: false, field: "checklist" },
      { text: "Map", done: true, field: "notes" },
    ],
  });
  expect(readWords({})).toEqual({ text: "", packing: [] });
});
it("changes a list where it is kept", () => {
  const old = { notes: `Cash\n${headed}`, checklist: undefined };
  const hat = { field: "notes" as const, text: "Hat", nth: 1 };
  const map = [{ text: "Map", done: false }];
  expect(tickItem(old, hat, true).notes).toBe(
    old.notes.replace("Bathroom\n- [ ]", "Bathroom\n- [x]"),
  );
  expect(addItems(old, map)).toEqual({
    ...old,
    notes: old.notes.replace("Soap", "Soap\n- [ ] Map"),
  });
  expect(putItemBack(removeItem(old, hat), old, hat)).toEqual(old);
  expect(addItems({ ...old, checklist: "- [ ] Soap" }, map).checklist).toBe(
    "- [ ] Soap\n- [ ] Map",
  );
});
it("takes every tick off", () => {
  expect(unticked(headed)).toBe(headed.replace("[X]", "[ ]"));
  expect(unticked(undefined)).toBeUndefined();
});
it("ticks an item under its own heading and changes no other line", () => {
  const ticked = (now: string, item: ReturnType<typeof first>, done: boolean) =>
    tickItem(list(now), item, done);
  expect(ticked(headed, first("Socks"), false)).toEqual(list(headed.replace("[X]", "[ ]")));
  expect(ticked(headed, { ...first("Hat"), nth: 1 }, true)).toEqual(
    list(headed.replace("Bathroom\n- [ ]", "Bathroom\n- [x]")),
  );
  // Another device added one above it and removed another.
  expect(ticked("- [ ] Map\n- [ ] Hat", first("Hat"), true)).toEqual(list("- [ ] Map\n- [x] Hat"));
  expect(ticked("- [ ] Map", first("Hat"), true)).toEqual(list("- [ ] Map"));
});
it("adds items below the last one, or begins a list", () => {
  const map = [{ text: "Map", done: false }];
  const added = (checklist: string | undefined, items = map) =>
    addItems({ notes: "Cash", checklist }, items);
  expect(added(headed).checklist).toBe(headed.replace("Soap", "Soap\n- [ ] Map"));
  expect(added("Before Friday\n").checklist).toBe("Before Friday\n\n- [ ] Map");
  expect(added(undefined, [{ text: "Hat", done: true }, ...map])).toEqual({
    notes: "Cash",
    checklist: "- [x] Hat\n- [ ] Map",
  });
});
it("removes an item and puts it back where it was", () => {
  const now = list(headed);
  const second = { ...first("Hat"), nth: 1 };
  const without = removeItem(now, second);
  expect(without).toEqual(list(headed.replace("Bathroom\n- [ ] Hat", "Bathroom")));
  expect(putItemBack(without, now, second)).toEqual(now);
  // It was never removed, or wasn't there to begin with.
  expect(putItemBack(now, now, second)).toEqual(now);
  expect(putItemBack(without, list(""), second)).toEqual(without);
  expect(removeItem(without, second)).toEqual(without);
  // Undoing did nothing when another item had the same words.
  const twice = list("- [ ] Socks\n- [ ] Hat\n- [ ] Socks");
  expect(putItemBack(removeItem(twice, first("Socks")), twice, first("Socks"))).toEqual(twice);
  // What stood above it was ticked or removed since.
  const soap = first("Soap");
  const dry = removeItem(now, soap);
  expect(putItemBack(tickItem(dry, second, true), now, soap)).toEqual(tickItem(now, second, true));
  expect(putItemBack(removeItem(dry, second), now, soap)).toEqual(removeItem(now, second));
  expect(removeItem(list("- [ ] Hat"), first("Hat")).checklist).toBeUndefined();
  const back = (words: string | undefined, before: string) =>
    putItemBack(list(words), list(before), first("Hat")).checklist;
  expect(back(undefined, "- [ ] Hat")).toBe("- [ ] Hat");
  expect(back("A", "A\n\nB\n- [ ] Hat")).toBe("A\n- [ ] Hat");
  const spaced = "Bring cash\n\n- [ ] Hat\n- [ ] Map";
  expect(back(removeItem(list(spaced), first("Hat")).checklist, spaced)).toBe(spaced);
});
it("changes the words around the list and leaves each item below its heading", () => {
  const { text } = readNotes(headed);
  expect(text).toBe("Clothes\n\nBathroom\n\nBring cash");
  expect(writeText(headed, text)).toBe(headed);
  const edited = (from: string, to: string) => writeText(headed, text.replace(from, to));
  expect(edited("Bathroom", "Wash bag")).toBe(headed.replace("Bathroom", "Wash bag"));
  expect(edited("Bathroom", "Bathroom\nSmall bottles")).toBe(
    headed.replace("Soap", "Soap\nSmall bottles"),
  );
  expect(edited("Bathroom\n", "")).toBe(headed.replace("Bathroom\n", ""));
  expect(edited("Clothes", "Lisbon\nClothes")).toBe(`Lisbon\n${headed}`);
  expect(edited("Bring cash", "Bring cash\nCall Ana")).toBe(`${headed}\nCall Ana`);
  expect(readNotes(writeText(headed, "")).packing).toEqual(readNotes(headed).packing);
  expect(writeText("\n- [ ] Hat\n", "Bring cash ")).toBe("Bring cash\n\n\n- [ ] Hat");
  expect(writeText("\nBring cash\n- [ ] Hat\n\n", "Call Ana")).toBe("Call Ana\n- [ ] Hat");
  expect(writeText("old", " new ")).toBe("new");
  expect(writeText(undefined, " ")).toBeUndefined();
});
