// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  MAX_ITEM,
  packingFrom,
  readNotes,
  readWords,
  writeNotes,
  writeWords,
} from "../src/apps/trips/lib/packing";

it("reads the packing list out of the notes and writes it back", () => {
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
  expect(readNotes(writeNotes(read.text, read.packing))).toEqual(read);
  expect(writeNotes("", [])).toBeUndefined();
  expect(writeNotes("", [{ text: "Hat", done: false }])).toBe("- [ ] Hat");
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
it("keeps the list in its own field, with one that was kept in the notes and what is beside it", () => {
  const words = readWords({
    notes: "Bring cash\n\n- [x] Charger",
    checklist: "Before Friday\n- [ ] Passport",
  });
  expect(words).toEqual({
    text: "Bring cash",
    beside: "Before Friday",
    packing: [
      { text: "Passport", done: false },
      { text: "Charger", done: true },
    ],
  });
  const written = writeWords(words);
  expect(written).toEqual({
    notes: "Bring cash",
    checklist: "Before Friday\n\n- [ ] Passport\n- [x] Charger",
  });
  expect(readWords(written)).toEqual(words);
  expect(writeWords(readWords({}))).toEqual({ notes: undefined, checklist: undefined });
});
