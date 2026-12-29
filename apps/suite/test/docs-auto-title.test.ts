// AUTHORED-BY Claude Opus 5.6
import { Editor } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { useAutoTitle } from "../src/apps/docs/hooks/use-auto-title";
import { h, mount } from "./drive-ui-dom";

/** The parts of a new, unsaved document that naming it uses. */
function draft() {
  const editor = new Editor({ extensions: baseExtensions(vi.fn()) });
  const runtime = {
    title: "",
    stored: undefined,
    readOnly: false,
    stageTitle: vi.fn((title: string) => {
      runtime.title = title;
    }),
  };
  // The first letter typed names and saves the document.
  editor.on("update", () => {
    runtime.title ||= editor.getText().trim();
  });
  let name: (title: string) => void = () => {};
  const Follow = () => {
    name = useAutoTitle(runtime as unknown as DocumentPersistence, editor);
    return null;
  };
  const type = (text: string) => {
    for (const letter of text) editor.commands.insertContent({ type: "text", text: letter });
  };
  const nameIt = (title: string) => {
    name(title);
    runtime.title = title;
  };
  return { editor, runtime, type, nameIt, open: () => mount(h(Follow)) };
}
// Every document used to be called after the first letter typed into it.
it("names a new document after its whole first line, and no further", async () => {
  const { editor, runtime, type, open } = draft();
  const view = await open();
  type("Minutes");
  expect(runtime.title).toBe("M");
  await vi.waitFor(() => expect(runtime.title).toBe("Minutes"));
  type(" of the May meeting");
  editor.commands.splitBlock();
  type("Present: everyone");
  expect(runtime.title).toBe("Minutes of the May meeting");
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(runtime.title).toBe("Minutes of the May meeting");
  editor.commands.setTextSelection(1);
  type("Old ");
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(runtime.title).toBe("Minutes of the May meeting");
  await view.unmount();
  editor.destroy();
});
it("keeps the first title when another tab joins in on the first line", async () => {
  const { editor, runtime, type, open } = draft();
  const view = await open();
  type("Meeting agenda");
  await vi.waitFor(() => expect(runtime.title).toBe("Meeting agenda"));
  runtime.stageTitle.mockClear();
  editor.view.dispatch(
    editor.state.tr.insertText("Today’s ", 1).setMeta(ySyncPluginKey, { isChangeOrigin: true }),
  );
  type(" and notes");
  editor.view.dom.dispatchEvent(new FocusEvent("blur"));
  await view.unmount();
  expect(editor.getText()).toBe("Today’s Meeting agenda and notes");
  expect(runtime.stageTitle).not.toHaveBeenCalled();
  expect(runtime.title).toBe("Meeting agenda");
  editor.destroy();
});

it("still follows a local undo on the first line", async () => {
  const { editor, runtime, type, open } = draft();
  const view = await open();
  type("Meeting agenda");
  editor.view.dispatch(
    editor.state.tr
      .delete(8, 15)
      .setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: true }),
  );
  await view.unmount();
  expect(runtime.title).toBe("Meeting");
  editor.destroy();
});

it("leaves a title the person chose alone", async () => {
  const { editor, runtime, type, open } = draft();
  const view = await open();
  type("Mi");
  runtime.title = "Committee";
  type("nutes");
  editor.view.dom.dispatchEvent(new FocusEvent("blur"));
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(runtime.stageTitle).not.toHaveBeenCalled();
  expect(runtime.title).toBe("Committee");
  await view.unmount();
  editor.destroy();
});
it("takes the last letters when the page is left mid-line", async () => {
  const { editor, runtime, type, open } = draft();
  const view = await open();
  type("Trip to Ghent");
  await view.unmount();
  expect(runtime.title).toBe("Trip to Ghent");
  editor.destroy();
});
// Most people name the document and then write: the first line must not take that name's place.
it("keeps a title given before the first word is written", async () => {
  const { editor, runtime, type, nameIt, open } = draft();
  const view = await open();
  nameIt("Plan");
  type("cat on a mat");
  editor.commands.splitBlock();
  type("cat and cat");
  editor.view.dom.dispatchEvent(new FocusEvent("blur"));
  await new Promise((resolve) => setTimeout(resolve, 500));
  await view.unmount();
  expect(runtime.stageTitle).not.toHaveBeenCalled();
  expect(runtime.title).toBe("Plan");
  editor.destroy();
});
it("goes back to following the first line when the person clears the title again", async () => {
  const { editor, runtime, type, nameIt, open } = draft();
  const view = await open();
  nameIt("Pl");
  nameIt("");
  type("Shopping");
  await vi.waitFor(() => expect(runtime.title).toBe("Shopping"));
  await view.unmount();
  editor.destroy();
});
