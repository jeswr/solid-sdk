// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
import { Editor } from "@tiptap/react";
import { afterEach, expect, it } from "vitest";
import { tableCommands } from "../src/apps/docs/components/table-actions";
import { editorActions, insertLabelledTable, runSlash } from "../src/apps/docs/editor/actions";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { formattingState } from "../src/apps/docs/hooks/use-editor-changes";

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});
function editor(content = "<p>Before</p>") {
  const created = new Editor({ extensions: baseExtensions(fetch), content });
  editors.push(created);
  return created;
}
const headers = (e: Editor) =>
  [...e.view.dom.querySelectorAll("th")].map((cell) => cell.textContent);

it("merges the selected cells and splits them again", () => {
  const e = editor(
    "<table><tr><th>Name</th><th>Cost</th></tr><tr><td>Ferry</td><td>12</td></tr></table>",
  );
  const command = (name: string) => {
    const [, run, disabled] = tableCommands(e).find(([label]) => label === name) ?? [];
    return { run: run as () => void, disabled };
  };
  const cells: number[] = [];
  e.state.doc.descendants((node, position) => {
    if (node.type.name === "tableCell") cells.push(position);
  });
  const [anchorCell, headCell] = cells as [number, number];
  e.commands.setTextSelection(anchorCell + 2);
  expect(command("Merge cells").disabled).toBe(true);
  expect(command("Split cell").disabled).toBe(true);
  const before = formattingState(e);
  e.commands.setCellSelection({ anchorCell, headCell });
  // The toolbar draws its table menu again.
  expect(formattingState(e)).not.toBe(before);
  expect(command("Merge cells").disabled).toBe(false);
  command("Merge cells").run();
  expect(e.view.dom.querySelector("td")?.getAttribute("colspan")).toBe("2");
  expect(e.view.dom.querySelector("td")?.textContent).toBe("Ferry12");
  expect(command("Split cell").disabled).toBe(false);
  command("Split cell").run();
  expect(e.view.dom.querySelectorAll("td")).toHaveLength(2);
});

it("labels every header cell of an inserted table and selects the first label (sst-5afc)", () => {
  const e = editor();
  e.commands.setTextSelection(e.state.doc.content.size - 1);
  insertLabelledTable(e.chain().focus());
  expect(headers(e)).toEqual(["Column 1", "Column 2", "Column 3"]);
  expect(e.view.dom.querySelectorAll("td")).toHaveLength(6);
  const { from, to } = e.state.selection;
  expect(e.state.doc.textBetween(from, to)).toBe("Column 1");
  // Typing replaces the selected label.
  e.commands.insertContent("Name");
  expect(headers(e)).toEqual(["Name", "Column 2", "Column 3"]);
});

it("uses labelled headers from the slash menu and the Insert table action", () => {
  const slash = editor();
  runSlash(slash, "Table", () => {});
  expect(headers(slash)).toEqual(["Column 1", "Column 2", "Column 3"]);
  const toolbar = editor();
  const action = editorActions(toolbar, {
    link: () => {},
    image: () => {},
    find: () => {},
    count: () => {},
  }).find((item) => item.label === "Insert table");
  action?.run();
  expect(headers(toolbar)).toEqual(["Column 1", "Column 2", "Column 3"]);
});

// AUTHORED-BY Claude Opus 5.5
it("returns false and labels nothing when no table was inserted inside an existing table (review L6)", async () => {
  const { Extension } = await import("@tiptap/react");
  const content =
    "<table><tr><th><p></p></th><th><p></p></th></tr><tr><td><p>a</p></td><td><p>b</p></td></tr></table>";
  for (const inserted of [true, false]) {
    // insertTable that inserts nothing: one reports success anyway, one reports failure.
    const noop = Extension.create({
      name: `noopTable${inserted}`,
      priority: 0,
      addCommands: () => ({ insertTable: () => () => inserted }),
    });
    const e = new Editor({ extensions: [...baseExtensions(fetch), noop], content });
    editors.push(e);
    e.commands.setTextSelection(4);
    expect(insertLabelledTable(e.chain().focus())).toBe(false);
    expect(headers(e)).toEqual(["", ""]);
  }
  // Outside any table, an insert that changes nothing finds no table either.
  const noop = Extension.create({
    name: "noopTableOutside",
    priority: 0,
    addCommands: () => ({ insertTable: () => () => true }),
  });
  const outside = new Editor({ extensions: [...baseExtensions(fetch), noop], content: "<p>x</p>" });
  editors.push(outside);
  expect(insertLabelledTable(outside.chain().focus())).toBe(false);
  // A real insert inside an existing table nests a new, labelled table and keeps the old one.
  const nested = editor(content);
  nested.commands.setTextSelection(4);
  expect(insertLabelledTable(nested.chain().focus())).toBe(true);
  expect(headers(nested)).toContain("Column 1");
});
