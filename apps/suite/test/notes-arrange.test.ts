// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { rememberText } from "../src/apps/notes/lib/model/text";
import { captureToNote, taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { continueList, itemsToText, textToItems } from "../src/apps/notes/lib/ui/capture-text";
import { arrangeCards, keepOrder, moveCard } from "../src/apps/notes/lib/ui/card-order";
import {
  CARD_ITEMS,
  cardChecklist,
  checklistItems,
  textBesideChecklist,
} from "../src/apps/notes/lib/ui/checklist";
import { gridColumns, packCards } from "../src/apps/notes/lib/ui/masonry";
import { blockEnd, levelRows, moveRows, stepRows } from "../src/apps/notes/lib/ui/task-tree";

const item = (text: string, checked = false, indent?: number) => ({
  text,
  checked,
  ...(indent ? { indent } : {}),
});
/** The text after an edit, with `|` where typing goes on. */
function enter(marked: string) {
  const at = marked.indexOf("|");
  const text = marked.replace("|", "");
  const edit = continueList(text, at, at);
  return edit && `${text.slice(0, edit.from)}${edit.insert}|${text.slice(edit.to)}`;
}

describe("packing cards", () => {
  it("fits one or two columns on phones and readable ones elsewhere", () => {
    expect(gridColumns(300)).toEqual({ columns: 1, gap: 12, column: 300 });
    expect(gridColumns(343)).toEqual({ columns: 2, gap: 12, column: 165.5 });
    expect(gridColumns(1040)).toEqual({ columns: 4, gap: 16, column: 248 });
  });
  it("fills the shortest column, so no card starts above one before it", () => {
    const { places, height } = packCards([100, 40, 60, 10, 90], 2, 10);
    expect(places).toEqual([
      { column: 0, top: 0 },
      { column: 1, top: 0 },
      { column: 1, top: 50 },
      { column: 0, top: 110 },
      { column: 1, top: 120 },
    ]);
    expect(height).toBe(210);
    const tops = places.map(({ top }) => top);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(packCards([], 3, 10).height).toBe(0);
  });
});

it("works out each text once and forgets the oldest past its limit", () => {
  const asked: string[] = [];
  const read = rememberText((text) => {
    asked.push(text);
    return text.length;
  }, 2);
  for (const text of ["a", "a", "bb", "ccc", "bb", "a"]) expect(read(text)).toBe(text.length);
  expect(asked).toEqual(["a", "bb", "ccc", "a"]);
});

describe("arranging cards", () => {
  const notes = ["new", "a", "b", "c"].map((url) => ({ url }));
  it("puts notes nobody placed first and the rest in the kept order", () => {
    expect(arrangeCards(notes, [])).toEqual(notes);
    expect(arrangeCards(notes, ["c", "gone", "a", "b"]).map(({ url }) => url)).toEqual([
      "new",
      "c",
      "a",
      "b",
    ]);
  });
  it("moves one card and ignores moves out of range", () => {
    expect(moveCard(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    for (const [from, to] of [
      [1, 1],
      [-1, 0],
      [0, -1],
      [3, 0],
      [0, 3],
    ] as const)
      expect(moveCard(["a", "b", "c"], from, to)).toEqual(["a", "b", "c"]);
  });
  // Notes this device could not show lost their places, on every device.
  it("keeps the other section's places, and those of notes that are not known here", () => {
    expect(keepOrder(["b", "a"], ["pin", "a", "b", "x"], new Set(["a", "b", "pin"]))).toEqual([
      "b",
      "a",
      "pin",
      "x",
    ]);
  });
  it("forgets the stand-in address of a note that has its own by now", () => {
    const id = "0b9e3a52-9f0c-4a5e-8a53-0123456789ab";
    const root = "https://pod.example/notes/";
    const [waiting, sent] = [`${root}pending-offline-${id}.ttl`, `${root}pending-${id}.ttl`];
    // A real note may have a name that starts the same way.
    const review = `${root}pending-review.ttl`;
    expect(keepOrder(["a"], [waiting, sent, review], new Set(["a", waiting]))).toEqual([
      "a",
      waiting,
      review,
    ]);
  });
});

describe("moving checklist items", () => {
  const rows = [
    { id: "Clothes", depth: 0 },
    { id: "Socks", depth: 1 },
    { id: "Coat", depth: 1 },
    { id: "Food", depth: 0 },
    { id: "Fruit", depth: 1 },
  ];
  const read = (value: readonly { id: string; depth: number }[] | undefined) =>
    value?.map(({ id, depth }) => `${"-".repeat(depth)}${id}`).join(" ");
  it("takes nested items along", () => {
    expect(blockEnd(rows, 0)).toBe(3);
    expect(read(moveRows(rows, 0, 5, 0))).toBe("Food -Fruit Clothes -Socks -Coat");
    expect(read(moveRows(rows, 3, 0, 0))).toBe("Food -Fruit Clothes -Socks -Coat");
    expect(read(moveRows(rows, 0, 2, 0))).toBe(read(rows));
  });
  it("never leaves an item more than one level below its parent, and keeps siblings siblings", () => {
    expect(read(moveRows(rows, 1, 0, 2))).toBe("Socks Clothes -Coat Food -Fruit");
    expect(
      read(
        levelRows([
          { id: "A", depth: 3 },
          { id: "B", depth: 3 },
        ]),
      ),
    ).toBe("A B");
    // Used to end as "B -C --D A": C became D's parent.
    const nested = [
      { id: "A", depth: 0 },
      { id: "B", depth: 1 },
      { id: "C", depth: 2 },
      { id: "D", depth: 2 },
    ];
    expect(read(stepRows(nested, 1, "up")?.rows)).toBe("B -C -D A");
  });
  it("steps past whole items and stops at the ends", () => {
    expect(read(stepRows(rows, 3, "up")?.rows)).toBe("Food -Fruit Clothes -Socks -Coat");
    expect(stepRows(rows, 3, "up")?.index).toBe(0);
    expect(read(stepRows(rows, 0, "down")?.rows)).toBe("Food -Fruit Clothes -Socks -Coat");
    expect(stepRows(rows, 0, "down")?.index).toBe(2);
    expect(read(stepRows(rows, 2, "up")?.rows)).toBe("Clothes -Coat -Socks Food -Fruit");
    expect(stepRows(rows, 0, "up")).toBeUndefined();
    expect(stepRows(rows, 4, "down")).toBeUndefined();
  });
  it("changes a level by one where that makes sense", () => {
    expect(read(stepRows(rows, 2, "indent")?.rows)).toBe("Clothes -Socks --Coat Food -Fruit");
    expect(read(stepRows(rows, 2, "outdent")?.rows)).toBe("Clothes -Socks Coat Food -Fruit");
    expect(stepRows(rows, 0, "indent")).toBeUndefined();
    expect(stepRows(rows, 1, "indent")).toBeUndefined();
    expect(stepRows(rows, 0, "outdent")).toBeUndefined();
  });
});

describe("typed lists in the capture box", () => {
  it("continues the kind of list the caret is in", () => {
    expect(enter("- milk|")).toBe("- milk\n- |");
    expect(enter("  * milk| and bread")).toBe("  * milk\n  * | and bread");
    expect(enter("9. nine|")).toBe("9. nine\n10. |");
    expect(enter("1) one|")).toBe("1) one\n2) |");
    expect(enter("[x] done|")).toBe("[x] done\n[ ] |");
    expect(enter("- [ ] open|\nnext")).toBe("- [ ] open\n- [ ] |\nnext");
  });
  it("ends the list on an empty item and leaves plain lines alone", () => {
    expect(enter("- milk\n- |")).toBe("- milk\n|");
    expect(enter("- |milk")).toBe("- \n- |milk");
    expect(enter("milk|")).toBeUndefined();
    expect(enter("-5 degrees|")).toBeUndefined();
  });
  it("turns lines into items and back without losing ticks", () => {
    expect(textToItems("- Milk\n\n[x] Bread\n- [ ] Eggs\n1. Tea\n2. Milk\nplain")).toEqual([
      item("Milk"),
      item("Bread", true),
      item("Eggs"),
      item("Tea"),
      item("Milk"),
      item("plain"),
    ]);
    expect(textToItems("  ")).toEqual([item("")]);
    // A number that doesn't count up from 1 is part of the text.
    const films = "2001. A Space Odyssey\n1. Jaws\n1984. The novel";
    expect(textToItems(films).map(({ text }) => text)).toEqual([
      "2001. A Space Odyssey",
      "Jaws",
      "1984. The novel",
    ]);
    expect(itemsToText([item("Milk"), item(" "), item("Bread", true)])).toBe("Milk\n[x] Bread");
  });
  it("keeps nesting in both directions, whatever the lines are set in with", () => {
    const nested = [item("Clothes"), item("Socks", true, 1), item("Wool", false, 2), item("Food")];
    expect(itemsToText(nested)).toBe("Clothes\n  [x] Socks\n    Wool\nFood");
    expect(textToItems(itemsToText(nested))).toEqual(nested);
    expect(textToItems("- a\n\t- b\n\t- c")).toEqual([
      item("a"),
      item("b", false, 1),
      item("c", false, 1),
    ]);
    expect(captureToNote("Trip", itemsToText(nested))?.body).toContain("Socks");
  });
});

describe("captured notes", () => {
  it("saves typed lists as lists", () => {
    expect(captureToNote("Paint", "- white\n- <grey>\nthen\n1. sand\n2. paint")).toEqual({
      title: "Paint",
      body: "<ul><li><p>white</p></li><li><p>&lt;grey&gt;</p></li></ul><p>then</p><ol><li><p>sand</p></li><li><p>paint</p></li></ol>",
    });
    // A list has no first line to take away for a title.
    expect(captureToNote("", "- white\n- grey")).toEqual({
      title: "",
      body: "<ul><li><p>white</p></li><li><p>grey</p></li></ul>",
    });
    expect(captureToNote("Films", "1. Jaws\n1984. The novel")?.body).toBe(
      "<ol><li><p>Jaws</p></li></ol><p>1984. The novel</p>",
    );
    expect(captureToNote("[ ] Odd title", "text")).toEqual({
      title: "[ ] Odd title",
      body: "<p>text</p>",
    });
    expect(captureToNote("", "1984. A novel")).toEqual({
      title: "1984. A novel",
      body: "",
    });
  });
  it("keeps images, also on their own or beside a list", () => {
    const images = [{ src: 'https://pod.example/a.png?"', alt: "A <bird>" }];
    const html = '<img src="https://pod.example/a.png?&quot;" alt="A &lt;bird&gt;">';
    expect(captureToNote("", "", undefined, images)).toEqual({ title: "", body: html });
    expect(captureToNote("", "", [item("")], images)).toEqual({ title: "", body: html });
    expect(captureToNote("Trip", "", [item("Ferry")], images)?.body).toBe(
      taskListHtml([item("Ferry")]) + html,
    );
    expect(captureToNote("", "", [item("")])).toBeUndefined();
  });
  it("nests items under the one above and reads them back", () => {
    const items = [item("Clothes"), item("Socks", true, 1), item("Wool", false, 2), item("Food")];
    expect(checklistItems(taskListHtml(items))).toEqual(items);
  });
});

describe("checklists on cards", () => {
  it("lists open items first, then ticked ones while there is room", () => {
    const items = [item("a", true), ...["b", "c", "d", "e", "f", "g"].map((text) => item(text))];
    const { shown, more, ticked } = cardChecklist(items, new Set());
    expect(shown.map((row) => row.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect({ more, ticked }).toEqual({ more: 0, ticked: 1 });
    const kept = cardChecklist(items, new Set([0]));
    expect(kept.shown[0]?.index).toBe(0);
    expect(kept.shown).toHaveLength(CARD_ITEMS);
    expect({ more: kept.more, ticked: kept.ticked }).toEqual({ more: 1, ticked: 0 });
  });
  it("brings an item that a search found into view", () => {
    const items = ["a", "b", "c", "d", "e", "f", "g", "h"].map((text) => item(text));
    const shown = (found: number[]) =>
      cardChecklist(items, new Set(), new Set(found)).shown.map((row) => row.index);
    // Found among the first ones: nothing moves.
    expect(shown([1])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(shown([7])).toEqual([7, 0, 1, 2, 3, 4]);
    expect(cardChecklist(items, new Set(), new Set([7])).more).toBe(2);
  });
  it("shows the text around a checklist, without items or lone headings", () => {
    expect(
      textBesideChecklist(
        `<h2>Bring</h2><p>Leave at six</p>${taskListHtml([item("Coat"), item("Hat", false, 1)])}<ul><li>Bus</li></ul>`,
      ),
    ).toBe("Leave at six\nBus");
  });
});
