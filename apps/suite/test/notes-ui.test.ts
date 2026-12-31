// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import {
  captureTitle,
  captureToNote,
  escapeHtml,
  taskListHtml,
} from "../src/apps/notes/lib/ui/capture";
import { checklistItems, toggleChecklistItem } from "../src/apps/notes/lib/ui/checklist";

describe("quick capture HTML", () => {
  it("shortens titles at a grapheme and nearby word boundary, never losing text", () => {
    expect(captureTitle("a".repeat(200))).toBe("a".repeat(200));
    expect(captureTitle("a".repeat(201))).toBe(`${"a".repeat(199)}…`);
    expect(captureTitle(`${"a".repeat(180)} longword${"b".repeat(30)}`)).toBe(
      `${"a".repeat(180)}…`,
    );
    expect(captureTitle(`a ${"b".repeat(200)}`)).toBe(`a ${"b".repeat(197)}…`);
    expect(captureTitle(` ${"b".repeat(200)}`)).toBe(` ${"b".repeat(198)}…`);
    for (const cluster of ["🌱", "e\u0301", "👨‍👩‍👧‍👦"]) {
      const title = captureTitle(cluster.repeat(201));
      expect(title.length).toBeLessThanOrEqual(200);
      expect(title.slice(0, -1).length % cluster.length).toBe(0);
    }
    const line = "a".repeat(201);
    // Too long for a title: it is text, once.
    expect(captureToNote("", `${line}\nRest`)).toEqual({
      title: "",
      body: `<p>${line}</p><p>Rest</p>`,
    });
    expect(captureToNote(line, "Rest")).toEqual({
      title: `${"a".repeat(199)}…`,
      body: `<p>${line}</p><p>Rest</p>`,
    });
  });
  it("keeps a long list title in full above the items, just like a long text title", () => {
    const title = `${"🍓".repeat(100)} <ripe>`;
    const items = [{ text: "Berries", checked: true }];
    expect(captureToNote(`1. ${title}`, "Next")?.body).toBe(
      `<p>1. ${"🍓".repeat(100)} &lt;ripe&gt;</p><p>Next</p>`,
    );
    expect(captureToNote(title, "", items)).toEqual({
      title: `${"🍓".repeat(99)}…`,
      body: `<p>${"🍓".repeat(100)} &lt;ripe&gt;</p>${taskListHtml(items)}`,
    });
  });
  it("keeps instructions between checklist sections and never promotes a later line to the title", () => {
    const start = taskListHtml([{ text: "Eggs", checked: false }]);
    const end = taskListHtml([
      { text: "Flour", checked: true },
      { text: "Milk", checked: false },
    ]);
    const text = "[ ] Eggs\r\nMix <well>\r\n[x] Flour\r\n- [ ] Milk\r\nBake";
    const body = `${start}<p>Mix &lt;well&gt;</p>${end}<p>Bake</p>`;
    expect(captureToNote("", text)).toEqual({ title: "", body });
    expect(captureToNote("Cake", text)).toEqual({ title: "Cake", body });
    expect(captureToNote("", `Cake\n${text}`)).toEqual({ title: "Cake", body });
  });
  it("escapes markup and preserves Unicode", () => {
    expect(escapeHtml(`&<>"'🌱`)).toBe("&amp;&lt;&gt;&quot;&#39;🌱");
    expect(captureToNote("A title", "Hello <world>\nNext & last")).toEqual({
      title: "A title",
      body: "<p>Hello &lt;world&gt;</p><p>Next &amp; last</p>",
    });
    expect(captureToNote("", "First line\nBody\n\nLast")).toEqual({
      title: "First line",
      body: "<p>Body</p><p>Last</p>",
    });
    expect(captureToNote("Title only", "")).toEqual({ title: "Title only", body: "" });
  });
  it("ignores empty captures and empty list rows", () => {
    expect(captureToNote("", "")).toBeUndefined();
    expect(captureToNote(" ", "", [])).toBeUndefined();
    expect(captureToNote("", "", [{ text: "  ", checked: false }])).toBeUndefined();
    expect(captureToNote("List", "", [])).toEqual({ title: "List", body: "" });
    expect(
      captureToNote("", "", [
        { text: " ", checked: false },
        { text: "Milk", checked: true },
      ]),
    ).toEqual({ title: "", body: taskListHtml([{ text: "Milk", checked: true }]) });
    expect(taskListHtml([])).toBe("");
  });
  it("matches TipTap task HTML and parses quick-capture checklist syntax", () => {
    const rows = [
      { text: "<one>", checked: false },
      { text: "two & three", checked: true },
    ];
    const html = taskListHtml(rows);
    expect(html).toContain('<ul data-type="taskList">');
    expect(html).toContain('<li data-type="taskItem" data-checked="false">');
    expect(html).toContain('checked="checked"');
    expect(checklistItems(html)).toEqual(rows);
    expect(captureToNote("", "[ ] Milk\n[x] Bread")).toEqual({
      title: "",
      body: taskListHtml([
        { text: "Milk", checked: false },
        { text: "Bread", checked: true },
      ]),
    });
    expect(() => captureToNote("", "[X] Unsupported")).toThrow("Unsupported checklist syntax");
  });
});
describe("checklist projection and conditional edits", () => {
  it("extracts nested tasks in order, without merging descendant text", () => {
    expect(
      checklistItems(
        `<p>Not a task</p><ul><li>Ordinary</li><li data-type="taskItem" data-checked="true"><p>Parent &amp; literal &amp;lt;</p><ul><li data-type="taskItem"><p>Child</p><script>bad()</script></li></ul></li></ul>`,
      ),
    ).toEqual([
      { text: "Parent & literal &lt;", checked: true },
      { text: "Child", checked: false, indent: 1 },
    ]);
    expect(checklistItems("")).toEqual([]);
    expect(checklistItems('<li data-type="taskItem"><p></p></li>')).toEqual([
      { text: "", checked: false },
    ]);
  });
  it("changes only a task opening tag and accepts both quote styles", () => {
    const html = `<p>Keep <b>everything</b></p><ul><li>Ordinary</li><li data-type='taskItem' data-checked='false'><p>One</p></li><li data-type="taskItem" data-checked="true"><p>Two</p></li><li data-type="taskItem"><p>Three</p></li></ul>`;
    expect(toggleChecklistItem(html, 0)).toBe(
      html.replace("data-checked='false'", 'data-checked="true"'),
    );
    expect(toggleChecklistItem(html, 1)).toBe(
      html.replace('data-checked="true"', 'data-checked="false"'),
    );
    expect(toggleChecklistItem(html, 2)).toBe(
      html.replace('<li data-type="taskItem">', '<li data-type="taskItem" data-checked="true">'),
    );
    expect(checklistItems(toggleChecklistItem(html, 0))[0]?.checked).toBe(true);
  });
  it("rejects invalid or stale item indices", () => {
    for (const index of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => toggleChecklistItem("", index)).toThrow(RangeError);
    expect(() => toggleChecklistItem("<p>No tasks</p>", 0)).toThrow("Task no longer exists");
    expect(() => toggleChecklistItem(taskListHtml([{ text: "One", checked: false }]), 1)).toThrow(
      "Task no longer exists",
    );
  });
});
