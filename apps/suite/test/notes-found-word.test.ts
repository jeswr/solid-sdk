// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { Editor, EditorContent } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { FindDecorations } from "../src/apps/docs/editor/find-plugin";
import { notesExtensions } from "../src/apps/notes/editor/extensions";
import { noteViewExtensions } from "../src/apps/notes/editor/recordings";
import { foundWord, searchedFrom, useFoundWord } from "../src/apps/notes/state/found-word";
import { act, h, mount } from "./drive-ui-dom";

afterEach(() => {
  vi.useRealTimers();
});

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

it.each([
  "blackbird",
  "blackbrd",
])("opens at the matching recording for %s without playing it", async (q) => {
  // A slow mount may outlast the delay for the editor to lay out its contents.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const read = vi.fn<typeof fetch>();
  const editor = new Editor({
    extensions: [...noteViewExtensions(read, "https://pod.example/"), FindDecorations],
    content:
      '<p>Garden</p><img src="https://pod.example/notes/media/one.webm" alt="River (0:25)"><img src="https://pod.example/notes/media/two.ogg" alt="Blackbird (0:13)">',
  });
  const announce = vi.fn();
  const scroll = vi.fn();
  const Opened = () => {
    useFoundWord(editor, () => `/notes/search?q=${q}`, announce);
    return h(EditorContent, { editor });
  };
  const ui = await mount(h(Opened));
  try {
    const names = ui.host.querySelectorAll<HTMLElement>(".notes-voice-title");
    expect(names).toHaveLength(2);
    const other = vi.fn();
    (names[0] as HTMLElement).scrollIntoView = other;
    const second = names[1] as HTMLElement;
    second.scrollIntoView = scroll;
    await act(() => vi.advanceTimersByTimeAsync(80));
    expect(other).not.toHaveBeenCalled();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "center" });
    expect(announce).toHaveBeenCalledWith('Showing the recording "Blackbird"');
    expect(read).not.toHaveBeenCalled();
  } finally {
    await ui.unmount();
    editor.destroy();
  }
});

it("opens at the picture found by description without moving the caret", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const read = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const editor = new Editor({
    extensions: [...noteViewExtensions(read, "https://pod.example/"), FindDecorations],
    content:
      '<p>Garden</p><img src="https://pod.example/notes/media/one.png" alt="Tulips"><img src="https://pod.example/notes/media/two.png" alt="Peonies by the fence">',
  });
  const caret = editor.state.selection.from;
  const announce = vi.fn();
  const Opened = () => {
    useFoundWord(editor, () => "/notes/search?q=peonies", announce);
    return h(EditorContent, { editor });
  };
  const ui = await mount(h(Opened));
  try {
    const images = [...ui.host.querySelectorAll("img")];
    expect(images).toHaveLength(2);
    const scroll = vi.fn();
    for (const image of images) image.scrollIntoView = scroll;
    await act(() => vi.advanceTimersByTimeAsync(80));
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "center" });
    expect(scroll.mock.contexts[0]).toBe(images[1]);
    expect(announce).toHaveBeenCalledWith('Showing the picture "Peonies by the fence"');
    expect(editor.state.selection.from).toBe(caret);
  } finally {
    await ui.unmount();
    editor.destroy();
  }
});

it("marks the place until something is typed, and leaves the caret alone", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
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
  await act(() => vi.advanceTimersByTimeAsync(80));
  expect(scroll).toHaveBeenCalledWith({ block: "center" });
  expect(announce).toHaveBeenCalledWith('Showing where the note has "seabass"');
  expect(editor.state.selection.from).toBe(caret);
  editor.commands.insertContent("x");
  expect(marks()).toEqual([]);
  await ui.unmount();
  await mount(h(Opened, { from: "/notes" }));
  expect(marks()).toEqual([]);
});
