// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { mergeNotes } from "../src/apps/notes/lib/merge";
import { checklistItems } from "../src/apps/notes/lib/ui/checklist";

const task = (text: string, checked = false, nested = "") =>
  `<li data-checked="${checked}" data-type="taskItem"><label><input type="checkbox"${checked ? ' checked="checked"' : ""}><span></span></label><div><p>${text}</p></div>${nested}</li>`;
const tasks = (...items: string[]) => `<ul data-type="taskList">${items.join("")}</ul>`;
const note = (body: string, title = "List", labels: string[] = []) => ({ title, body, labels });
const merge = (base: string, mine: string, theirs: string) =>
  mergeNotes(note(base), note(mine), note(theirs))?.body;
/** What each item says, its tick and its level. */
const rows = (html: string | undefined) =>
  checklistItems(html ?? "").map(
    (item) => `${">".repeat(item.indent ?? 0)}${item.text}${item.checked ? " x" : ""}`,
  );

describe("merging a note changed in two places", () => {
  const base = tasks(task("Milk"), task("Eggs"), task("Bread"));

  it("keeps ticks made on two phones at once", () => {
    const mine = tasks(task("Milk", true), task("Eggs"), task("Bread"));
    const theirs = tasks(task("Milk"), task("Eggs"), task("Bread", true));
    expect(rows(merge(base, mine, theirs))).toEqual(["Milk x", "Eggs", "Bread x"]);
  });

  it("sees one list in the capture box's spelling and the editor's, and merges the ticks", () => {
    const typed = base.replaceAll(
      'data-checked="false" data-type="taskItem"',
      'data-type="taskItem" data-checked="false"',
    );
    const mine = `${tasks(task("Milk"), task("Eggs"), task("Bread", true))}<p></p>`;
    const theirs = typed.replace('data-checked="false"', 'data-checked="true"');
    expect(rows(merge(typed, mine, theirs))).toEqual(["Milk x", "Eggs", "Bread x"]);
  });

  it("writes the tick as the editor does, box included", () => {
    const mine = tasks(task("Milk", true), task("Eggs"), task("Bread"));
    const theirs = tasks(task("Milk"), task("Eggs", true), task("Bread"));
    expect(merge(base, mine, theirs)).toBe(
      tasks(task("Milk", true), task("Eggs", true), task("Bread")),
    );
  });

  it("keeps items that both add, and one of an item both add alike", () => {
    const mine = tasks(task("Milk"), task("Eggs"), task("Bread"), task("Tea"), task("Rice"));
    const theirs = tasks(task("Milk"), task("Eggs"), task("Bread"), task("Rice"), task("Jam"));
    expect(rows(merge(base, mine, theirs)).sort()).toEqual(
      ["Bread", "Eggs", "Jam", "Milk", "Rice", "Tea"].sort(),
    );
  });

  it("puts what is added at the start first", () => {
    const mine = tasks(task("Tea"), task("Milk"), task("Eggs"), task("Bread"));
    const theirs = tasks(task("Milk", true), task("Eggs"), task("Bread"));
    expect(rows(merge(base, mine, theirs))).toEqual(["Tea", "Milk x", "Eggs", "Bread"]);
  });

  it("keeps an item reworded here and ticked there, while another is typed after it", () => {
    const mine = tasks(task("Milk"), task("Eggs"), task("Bread, brown"), task("Tea"));
    const theirs = tasks(task("Milk"), task("Eggs"), task("Bread", true));
    expect(rows(merge(base, mine, theirs))).toEqual(["Milk", "Eggs", "Bread, brown x", "Tea"]);
  });

  it("takes a completely new wording of an item with its tick", () => {
    const mine = tasks(task("Milk"), task("Oat cakes"), task("Bread"));
    const theirs = tasks(task("Milk"), task("Eggs", true), task("Bread"));
    expect(rows(merge(base, mine, theirs))).toEqual(["Milk", "Oat cakes x", "Bread"]);
  });

  it("follows a move on either side and keeps the other side's tick", () => {
    const moved = tasks(task("Bread"), task("Milk"), task("Eggs"));
    const ticked = tasks(task("Milk"), task("Eggs"), task("Bread", true), task("Tea"));
    const want = ["Bread x", "Tea", "Milk", "Eggs"];
    expect(rows(merge(base, moved, ticked))).toEqual(want);
    expect(rows(merge(base, ticked, moved))).toEqual(want);
  });

  it("deletes an item that was only ticked elsewhere, and keeps one that was reworded", () => {
    const mine = tasks(task("Milk"));
    const theirs = tasks(task("Milk"), task("Eggs, a dozen"), task("Bread", true));
    const want = ["Milk", "Eggs, a dozen"];
    expect(rows(merge(base, mine, theirs))).toEqual(want);
    expect(rows(merge(base, theirs, mine))).toEqual(want);
  });

  it("keeps levels, and an item indented here with a tick there", () => {
    const nested = tasks(task("Trip", false, tasks(task("Tent"), task("Stove"))), task("Food"));
    const mine = tasks(task("Trip", false, tasks(task("Tent"), task("Stove"), task("Food"))));
    const theirs = tasks(
      task("Trip", false, tasks(task("Tent", true), task("Stove"))),
      task("Food", true),
    );
    expect(rows(merge(nested, mine, theirs))).toEqual(["Trip", ">Tent x", ">Stove", ">Food x"]);
  });

  it("merges paragraphs, bullet and numbered lists around each other", () => {
    const before =
      "<h2>Plan</h2><p>One</p><ul><li><p>a</p></li></ul><ol><li><p>b</p></li></ol><p>End</p>";
    const mine = before.replace("<p>One</p>", "<p>One more</p>");
    const theirs = before
      .replace("<li><p>b</p></li>", "<li><p>b</p></li><li><p>c</p></li>")
      .replace("<p>End</p>", "");
    expect(merge(before, mine, theirs)).toBe(
      "<h2>Plan</h2><p>One more</p><ul><li><p>a</p></li></ul><ol><li><p>b</p></li><li><p>c</p></li></ol>",
    );
  });

  it("keeps loose text and unusual lists whole", () => {
    const odd = "<ul><li><p>a</p><ul><li><p>b</p></li></ul><p>after</p></li></ul>";
    const mine = `Loose${odd}<p>Mine</p>`;
    const theirs = `Loose${odd}<p>x</p>`.replace("<p>x</p>", "").replace("Loose", "Loose text");
    expect(merge(`Loose${odd}`, mine, theirs)).toBe(`Loose text${odd}<p>Mine</p>`);
  });

  it("leaves the same words changed differently to the person", () => {
    expect(merge("<p>Meet at 5</p>", "<p>Meet at 6</p>", "<p>Meet at 7</p>")).toBeUndefined();
    expect(mergeNotes(note("", "A"), note("", "B"), note("", "C"))).toBeUndefined();
  });

  it("tells an emptied or shortened item from another one", () => {
    const three = tasks(task("Milk"), task("Eggs"), task("Bread"));
    // One item went and another was cut short, so places alone don't say which is which.
    const mine = tasks(task("Milk"), task("Bre"));
    expect(
      rows(merge(three, mine, tasks(task("Milk", true), task("Eggs"), task("Bread")))),
    ).toEqual(["Milk x", "Bre"]);
    const emptied = tasks(task("Milk"), task(""));
    expect(
      rows(merge(three, emptied, tasks(task("Milk", true), task("Eggs"), task("Bread")))),
    ).toEqual(["Milk x", ""]);
    const ended = tasks(task("Milk"), task("Brown bread"));
    expect(
      rows(merge(three, ended, tasks(task("Milk", true), task("Eggs"), task("Bread")))),
    ).toEqual(["Milk x", "Brown bread"]);
  });

  it("keeps an item added after one that the other side deleted", () => {
    const without = tasks(task("Milk"), task("Bread"));
    const added = tasks(task("Milk"), task("Eggs"), task("Tea"), task("Bread"));
    for (const [mine, theirs] of [
      [without, added],
      [added, without],
    ] as const)
      expect(rows(merge(base, mine, theirs))).toEqual(["Milk", "Tea", "Bread"]);
  });

  it("asks the person where there is no page to read the notes with", () => {
    vi.stubGlobal("window", undefined);
    try {
      expect(merge("<p>a</p>", "<p>b</p>", "<p>c</p>")).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not hold up the page over a very large rewrite", () => {
    const many = (word: string) =>
      Array.from({ length: 2100 }, (_, index) => `<p>${word}${index}</p>`).join("");
    expect(merge(many("a"), many("b"), `${many("a")}<p>x</p>`)).toBeUndefined();
    expect(merge(many("a"), `${many("a")}<p>x</p>`, many("b"))).toBeUndefined();
  });

  it("takes whichever side changed, and merges title and labels by themselves", () => {
    expect(merge("<p>a</p>", "<p>b</p>", "<p>a</p>")).toBe("<p>b</p>");
    expect(merge("<p>a</p>", "<p>a</p>", "<p>b</p>")).toBe("<p>b</p>");
    expect(merge("<p>a</p>", "<p>b</p>", "<p>b</p>")).toBe("<p>b</p>");
    expect(
      mergeNotes(
        note("", "A", ["Home", "Old"]),
        note("", "B", ["Home", "Mine"]),
        note("", "A", ["Home", "Old", "Theirs"]),
      ),
    ).toEqual({ title: "B", body: "", labels: ["Home", "Theirs", "Mine"] });
    expect(mergeNotes(note("", "A"), note("", "A"), note("", "C"))?.title).toBe("C");
  });
});

describe("keeping one's own words where both changed the same ones", () => {
  const text = (...lines: string[]) => lines.map((line) => `<p>${line}</p>`).join("");
  const mineWins = (base: string, mine: string, theirs: string) =>
    mergeNotes(note(base), note(mine, "Mine"), note(theirs, "Theirs", ["Home"]), true);

  // "Keep mine" used to replace the whole note, with every other change the other person made.
  it("takes mine for those words only, and the title, and everything else from both", () => {
    expect(
      mineWins(
        text("Dinner", "Bread", "Tea"),
        text("Dinner at six", "Bread", "Tea"),
        text("Dinner at eight", "Brown bread", "Tea", "Milk"),
      ),
    ).toEqual({
      title: "Mine",
      body: text("Dinner at six", "Brown bread", "Tea", "Milk"),
      labels: ["Home"],
    });
  });

  it("does so when I moved things too", () => {
    expect(
      mineWins(
        text("One", "Two", "Three", "Four"),
        text("One mine", "Two", "Four", "Three"),
        text("One theirs", "Two", "Three", "Four"),
      )?.body,
    ).toBe(text("One mine", "Two", "Four", "Three"));
  });
});
