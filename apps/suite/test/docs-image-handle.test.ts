// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { NodeSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { imageWidth } from "../src/apps/docs/editor/image-handle";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
const pointer = (type: string, clientX: number) => new MouseEvent(type, { bubbles: true, clientX });
function open(editable = true) {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    // Drawn at half size: the page is zoomed to 50%.
    new DOMRect(0, 0, 200, 100),
  );
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    editable,
    extensions: baseExtensions(vi.fn(async () => new Response(null, { status: 404 }))),
    content: {
      type: "doc",
      content: [
        {
          type: "image",
          attrs: {
            src: "https://pod.test/a.png",
            alt: "A",
            width: 400,
            height: 300,
            caption: "Shed",
          },
        },
      ],
    },
  });
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)));
  const handle = () => element.querySelector<HTMLElement>(".docs-image-handle");
  return { editor, element, handle, attrs: () => editor.state.doc.firstChild?.attrs };
}

it("keeps a width between a thumbnail and the page", () => {
  expect(imageWidth(10, 600)).toBe(48);
  expect(imageWidth(300.4, 600)).toBe(300);
  expect(imageWidth(900, 600)).toBe(600);
  expect(imageWidth(900, 0)).toBe(48);
});
it("resizes by dragging the corner, at any zoom, and keeps the caption and shape", () => {
  const { editor, element, handle, attrs } = open();
  const grip = handle() as HTMLElement;
  const updates = vi.fn();
  editor.on("update", updates);
  grip.dispatchEvent(pointer("pointermove", 90));
  grip.dispatchEvent(pointer("pointerdown", 100));
  grip.dispatchEvent(pointer("pointermove", 80));
  grip.dispatchEvent(pointer("pointermove", 50));
  expect(element.querySelector("img")?.style.width).toBe("300px");
  // Nothing is stored until the drag ends, so one undo takes the whole drag back.
  expect(updates).not.toHaveBeenCalled();
  grip.dispatchEvent(pointer("pointerup", 50));
  expect(updates).toHaveBeenCalledOnce();
  expect(attrs()).toMatchObject({ width: 300, height: null, alt: "A", caption: "Shed" });
  expect(handle()).not.toBeNull();
  expect(editor.getHTML()).toContain('width="300"');
  editor.destroy();
});
it("stores nothing when a drag is cancelled or goes nowhere", () => {
  const { editor, element, handle, attrs } = open();
  const grip = handle() as HTMLElement;
  grip.dispatchEvent(pointer("pointerdown", 100));
  grip.dispatchEvent(pointer("pointermove", 50));
  grip.dispatchEvent(pointer("pointercancel", 50));
  grip.dispatchEvent(pointer("pointerup", 50));
  expect(element.querySelector("img")?.style.width).toBe("400px");
  grip.dispatchEvent(pointer("pointerdown", 100));
  grip.dispatchEvent(pointer("pointerup", 100));
  expect(attrs()).toMatchObject({ width: 400, height: 300 });
  editor.destroy();
});
it("resizes with the arrow keys and tells a screen reader the width", () => {
  const { editor, handle, attrs } = open();
  const grip = handle() as HTMLElement;
  expect(grip.getAttribute("role")).toBe("slider");
  expect(grip.getAttribute("aria-valuetext")).toBe("67% of the page");
  const key = (name: string) =>
    grip.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
    );
  key("ArrowRight");
  expect(attrs()?.width).toBe(420);
  key("ArrowDown");
  expect(attrs()?.width).toBe(380);
  key("Tab");
  expect(attrs()?.width).toBe(380);
  editor.destroy();
});
it("shows no handle in a document that can only be read, or once the image is left", () => {
  const reading = open(false);
  expect(reading.handle()).toBeNull();
  reading.editor.destroy();
  const { editor, handle } = open();
  expect(handle()).not.toBeNull();
  editor.commands.insertContentAt(1, "<p>After</p>");
  editor.commands.setTextSelection(3);
  expect(handle()).toBeNull();
  editor.destroy();
});
