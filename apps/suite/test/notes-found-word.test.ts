// AUTHORED-BY Claude Opus 5.6
import { Editor } from "@tiptap/react";
import { expect, it, vi } from "vitest";
import { FindDecorations } from "../src/apps/docs/editor/find-plugin";
import { notesExtensions } from "../src/apps/notes/editor/extensions";
import { foundWord, searchedFrom, useFoundWord } from "../src/apps/notes/state/found-word";
import { act, h, mount } from "./drive-ui-dom";

const editorOf = (content: string) =>
  new Editor({
    extensions: [...notesExtensions(fetch, "https://pod.example/"), FindDecorations],
    content,
  });

it("knows the search a note was opened from", () => {
  expect(searchedFrom("/notes/search?q=sea+bass&type=lists")).toBe("sea bass");
  expect(searchedFrom("/notes/search?type=lists")).toBe("");
  expect(searchedFrom("/notes?q=sea")).toBe("");
  expect(searchedFrom(undefined)).toBe("");
});

it("finds the words as the note has them", () => {
  const { doc } = editorOf("<p>Bread</p><p>Grilled Seabass tonight</p>").state;
  expect(foundWord(doc, "seabass tonight")).toBe("seabass tonight");
  expect(foundWord(doc, "tonight sea")).toBe("Seabass");
  // One slip away, as the search itself allows.
  expect(foundWord(doc, "seebass")).toBe("Seabass");
  expect(foundWord(doc, "violin")).toBe("");
  expect(foundWord(doc, "")).toBe("");
});

it("marks the place until something is typed, and leaves the caret alone", async () => {
  const editor = editorOf("<p>Bread</p><p>Grilled seabass tonight</p>");
  const announce = vi.fn();
  const scroll = vi.fn();
  const Opened = ({ from }: { from: string }) => {
    useFoundWord(editor, () => from, announce);
    return null;
  };
  const marks = () => [...editor.view.dom.querySelectorAll<HTMLElement>(".docs-find-active")];
  const caret = editor.state.selection.from;
  const ui = await mount(h(Opened, { from: "/notes/search?q=seabass" }));
  expect(marks().map((mark) => mark.textContent)).toEqual(["seabass"]);
  for (const mark of marks()) mark.scrollIntoView = scroll;
  await act(() => new Promise((resolve) => setTimeout(resolve, 80)));
  expect(scroll).toHaveBeenCalledWith({ block: "center" });
  expect(announce).toHaveBeenCalledWith('Showing where the note has "seabass"');
  expect(editor.state.selection.from).toBe(caret);
  editor.commands.insertContent("x");
  expect(marks()).toEqual([]);
  await ui.unmount();
  await mount(h(Opened, { from: "/notes" }));
  expect(marks()).toEqual([]);
});
