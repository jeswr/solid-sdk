// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  addItems,
  MAX_ITEM,
  packingFrom,
  putItemBack,
  readNotes,
  removeItem,
  tickItem,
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

const first = (text: string) => ({ text, nth: 0 });
const headed = "Clothes\n- [ ] Hat\n* [X] Socks\n\nBathroom\n- [ ] Hat\n- [ ] Soap\n\nBring cash";
it("ticks an item under its own heading and changes no other line", () => {
  expect(tickItem(headed, first("Socks"), false)).toBe(headed.replace("[X]", "[ ]"));
  expect(tickItem(headed, { text: "Hat", nth: 1 }, true)).toBe(
    headed.replace("Bathroom\n- [ ]", "Bathroom\n- [x]"),
  );
  // Another device added one above it and removed another.
  expect(tickItem("- [ ] Map\n- [ ] Hat", first("Hat"), true)).toBe("- [ ] Map\n- [x] Hat");
  expect(tickItem("- [ ] Map", first("Hat"), true)).toBe("- [ ] Map");
});
it("adds items below the last one, or begins a list", () => {
  const map = [{ text: "Map", done: false }];
  expect(addItems(headed, map)).toBe(headed.replace("Soap", "Soap\n- [ ] Map"));
  expect(addItems("Bring cash\n", map)).toBe("Bring cash\n\n- [ ] Map");
  expect(addItems(undefined, [{ text: "Hat", done: true }, ...map])).toBe("- [x] Hat\n- [ ] Map");
});
it("removes an item and puts it back where it was", () => {
  const second = { text: "Hat", nth: 1 };
  const without = removeItem(headed, second);
  expect(without).toBe(headed.replace("Bathroom\n- [ ] Hat", "Bathroom"));
  expect(putItemBack(without, headed, second)).toBe(headed);
  // It was never removed, or wasn't there to begin with.
  expect(putItemBack(headed, headed, second)).toBe(headed);
  expect(putItemBack(without, "", second)).toBe(without);
  expect(removeItem(without, second)).toBe(without);
  // What stood above it was ticked or removed since.
  const soap = first("Soap");
  const now = removeItem(headed, soap);
  expect(putItemBack(tickItem(now, second, true), headed, soap)).toBe(
    tickItem(headed, second, true),
  );
  expect(putItemBack(removeItem(now, second), headed, soap)).toBe(removeItem(headed, second));
  expect(removeItem("- [ ] Hat", first("Hat"))).toBeUndefined();
  expect(putItemBack(undefined, "- [ ] Hat", first("Hat"))).toBe("- [ ] Hat");
  expect(putItemBack("A", "A\n\nB\n- [ ] Hat", first("Hat"))).toBe("A\n- [ ] Hat");
  const spaced = "Bring cash\n\n- [ ] Hat\n- [ ] Map";
  expect(putItemBack(removeItem(spaced, first("Hat")), spaced, first("Hat"))).toBe(spaced);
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
