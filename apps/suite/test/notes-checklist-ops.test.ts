// AUTHORED-BY Claude Opus 5.5
import { Editor, type JSONContent } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import "./drive-ui-dom";
import { notesExtensions } from "../src/apps/notes/editor/extensions";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import {
  applyChecklistOperation,
  checklistOperationLabels,
  checklistSummary,
} from "../src/apps/notes/lib/ui/checklist-ops";

const item = (text: string, checked?: boolean, nested?: JSONContent): JSONContent => ({
  type: "taskItem",
  ...(checked === undefined ? {} : { attrs: { checked } }),
  content: [{ type: "paragraph", content: [{ type: "text", text }] }, ...(nested ? [nested] : [])],
});
const list = (...items: JSONContent[]): JSONContent => ({ type: "taskList", content: items });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const texts = (node: JSONContent | undefined): string[] =>
  (node?.content ?? []).map((entry) => entry.content?.[0]?.content?.[0]?.text ?? "");
const checks = (node: JSONContent | undefined) =>
  (node?.content ?? []).map((entry) => entry.attrs?.checked === true);

describe("checklist summary", () => {
  it("counts nested task items and ticked ones", () => {
    const value = doc(
      { type: "paragraph" },
      list(item("A", true, list(item("A1", true), item("A2"))), item("B", false)),
    );
    expect(checklistSummary(value)).toEqual({ total: 4, ticked: 2 });
    expect(checklistSummary(doc({ type: "paragraph" }))).toEqual({ total: 0, ticked: 0 });
  });
});

describe("whole-checklist operations", () => {
  const value = doc(
    { type: "paragraph", content: [{ type: "text", text: "Shopping" }] },
    list(
      item("Milk", true),
      item("Bread"),
      item("Eggs", true, list(item("Brown", true))),
      item("Jam", false),
    ),
  );

  it("unticks every item, nested ones included, without mutating the input", () => {
    const before = structuredClone(value);
    const result = applyChecklistOperation(value, "untick-all");
    expect(value).toEqual(before);
    const tasks = result.content?.[1];
    expect(checks(tasks)).toEqual([false, false, false, false]);
    expect(checks(tasks?.content?.[2]?.content?.[1])).toEqual([false]);
    // Items that were already unticked are unchanged.
    expect(tasks?.content?.[1]).toEqual(value.content?.[1]?.content?.[1]);
    expect(result.content?.[0]).toEqual(value.content?.[0]);
  });

  it("moves ticked items to the bottom in their original order", () => {
    const result = applyChecklistOperation(value, "move-ticked-down");
    expect(texts(result.content?.[1])).toEqual(["Bread", "Jam", "Milk", "Eggs"]);
    expect(checks(result.content?.[1])).toEqual([false, false, true, true]);
    expect(texts(result.content?.[1]?.content?.[3]?.content?.[1])).toEqual(["Brown"]);
  });

  it("deletes ticked items and removes lists left empty", () => {
    const result = applyChecklistOperation(value, "delete-ticked");
    expect(texts(result.content?.[1])).toEqual(["Bread", "Jam"]);
    const nested = applyChecklistOperation(
      doc(list(item("Parent", false, list(item("Child", true))))),
      "delete-ticked",
    );
    expect(nested.content?.[0]?.content?.[0]?.content).toHaveLength(1);
    const emptied = applyChecklistOperation(doc(list(item("Only", true))), "delete-ticked");
    expect(emptied).toEqual(doc({ type: "paragraph" }));
    const kept = applyChecklistOperation(
      doc({ type: "paragraph" }, list(item("Only", true))),
      "delete-ticked",
    );
    expect(kept).toEqual(doc({ type: "paragraph" }));
  });

  it("drops a task list with no items and leaves leaf nodes alone", () => {
    expect(
      applyChecklistOperation(doc({ type: "taskList" }, { type: "paragraph" }), "untick-all"),
    ).toEqual(doc({ type: "paragraph" }));
    const leaf = { type: "text", text: "x" };
    expect(applyChecklistOperation(leaf, "untick-all")).toBe(leaf);
  });

  it("round-trips through the Notes editor profile", () => {
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: notesExtensions(),
      content: taskListHtml([
        { text: "Milk", checked: true },
        { text: "Bread", checked: false },
      ]),
    });
    try {
      editor.commands.setContent(applyChecklistOperation(editor.getJSON(), "move-ticked-down"));
      expect(editor.getHTML().indexOf("Bread")).toBeLessThan(editor.getHTML().indexOf("Milk"));
      editor.commands.setContent(applyChecklistOperation(editor.getJSON(), "delete-ticked"));
      expect(editor.getHTML()).not.toContain("Milk");
      expect(checklistSummary(editor.getJSON())).toEqual({ total: 1, ticked: 0 });
    } finally {
      editor.destroy();
    }
  });

  it("names each action in plain language", () => {
    expect(Object.values(checklistOperationLabels).map((label) => label.action)).toEqual([
      "Untick all items",
      "Move ticked items to the bottom",
      "Delete ticked items",
    ]);
  });
});
