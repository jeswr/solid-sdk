// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CapturedDrawing,
  DrawingDialog,
  useNoteDrawing,
} from "../src/apps/notes/components/drawing";
import { notesExtensions } from "../src/apps/notes/editor/extensions";
import { strokesIn, withStrokes } from "../src/apps/notes/lib/drawing/png";
import type { Drawing } from "../src/apps/notes/lib/drawing/strokes";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, click, deferred, key, mount } from "./drive-ui-dom";

const root = "https://example.test/alice/";
const src = `${root}notes/media/map.png`;
const changed = `${root}notes/media/updated.png`;
const dot: Drawing = {
  width: 300,
  height: 200,
  strokes: [{ colour: "#202124", tool: "pen", width: 1.5, points: [[100, 100]] }],
};
const png = new Blob(
  [
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  ],
  { type: "image/png" },
);
const button = (label: string) => {
  const control = [...document.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === label,
  );
  expect(control, label).toBeDefined();
  return control as HTMLButtonElement;
};
const paper = () => document.querySelector(".notes-drawing-surface") as HTMLCanvasElement;
const describeDrawing = (text: string) =>
  act(() => {
    const input = document.querySelector(".notes-drawing-description input") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const point = (type: string, pointerType: string, pointerId: number, x: number, y: number) =>
  act(() => {
    paper().dispatchEvent(
      Object.assign(
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
        { pointerId, pointerType, pressure: 0.75 },
      ),
    );
  });

beforeEach(() => {
  const canvas = window.HTMLCanvasElement.prototype;
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 200));
  vi.spyOn(canvas, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this,
      fill: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      setTransform: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
  });
  vi.spyOn(canvas, "toBlob").mockImplementation((done) => done(png));
  vi.stubGlobal("devicePixelRatio", 2);
  vi.stubGlobal("Path2D", class {});
  vi.stubGlobal("matchMedia", (media: string) => ({ ...window.matchMedia(media), matches: true }));
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:drawing");
});
afterEach(() => vi.restoreAllMocks());

it("keeps the ink and description on a refusal and retries without the erased strokes", async () => {
  const save = vi.fn<(file: File | undefined, alt: string) => Promise<void>>();
  save.mockRejectedValueOnce({ status: 403 }).mockResolvedValue(undefined);
  const close = vi.fn();
  const ui = await mount(<DrawingDialog onSave={save} onClose={close} />);
  expect(button("Done").disabled).toBe(true);
  await point("pointerdown", "touch", 1, 20, 10);
  await point("pointerup", "touch", 1, 20, 10);
  await point("pointerdown", "touch", 2, 40, 50);
  // A pen overtakes a resting hand.
  await point("pointerdown", "pen", 3, 20, 120);
  await point("pointermove", "pen", 3, 90, 120);
  await point("pointerup", "touch", 2, 40, 50);
  await point("pointerup", "pen", 3, 90, 120);
  expect(paper().getAttribute("aria-label")).toBe("Paper, 2 strokes");
  await click(button("Eraser"));
  await point("pointerdown", "mouse", 4, 20, 10);
  await point("pointerup", "mouse", 4, 20, 10);
  expect(paper().getAttribute("aria-label")).toBe("Paper, 1 stroke");
  await key(button("Eraser"), "z", false, true);
  expect(paper().getAttribute("aria-label")).toBe("Paper, 2 strokes");
  await click(button("Redo"));
  await describeDrawing("Footbridge");
  await click(button("Done"));
  expect(close).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("You don't have access");
  expect(leavingNeedsWarning()).toBe(true);
  await click(button("Cancel"));
  await click(button("Keep editing"));
  await click(button("Done"));
  expect(save).toHaveBeenCalledTimes(2);
  const [file, alt] = save.mock.calls[1] ?? [];
  if (!file) throw new Error("No file on retry");
  expect(alt).toBe("Footbridge");
  expect(await strokesIn(file)).toEqual({
    width: 300,
    height: 200,
    strokes: [
      {
        ...dot.strokes[0],
        points: [
          [20, 120],
          [90, 120],
        ],
        pressures: [0.75, 0.75],
      },
    ],
  });
  expect(close).toHaveBeenCalledOnce();
  await ui.unmount();
  expect(leavingNeedsWarning()).toBe(false);
});

it("keeps quick flicks and interrupted pen strokes, and drops a cancelled touch", async () => {
  const saved = vi.fn(async (_file?: File) => {});
  await mount(<DrawingDialog onSave={saved} onClose={vi.fn()} />);
  await point("pointerdown", "touch", 1, 7, 10);
  await point("pointercancel", "touch", 1, 7, 10);
  expect(button("Done").disabled).toBe(true);
  await point("pointerdown", "mouse", 2, 1, 1);
  await point("pointerup", "mouse", 2, 25, 25);
  await point("pointerdown", "pen", 3, 5, 50);
  await point("pointermove", "pen", 3, 50, 50);
  await point("lostpointercapture", "pen", 3, 50, 50);
  await point("pointerdown", "touch", 4, 10, 90);
  await point("pointerup", "touch", 4, 100, 90);
  expect(paper().getAttribute("aria-label")).toBe("Paper, 2 strokes");
  await click(button("Done"));
  const file = saved.mock.calls[0]?.[0];
  if (!file) throw new Error("No drawing saved");
  expect((await strokesIn(file))?.strokes.map(({ points }) => points)).toEqual([
    [
      [1, 1],
      [25, 25],
    ],
    [
      [5, 50],
      [50, 50],
    ],
  ]);
});

it("opens a captured drawing from its cover, without a second download", async () => {
  const file = await withStrokes(png, dot);
  const bytes = await file.arrayBuffer();
  const http = vi.fn(async () => new Response(bytes, { headers: { "content-type": "image/png" } }));
  const open = vi.fn();
  const image = { src, alt: "Map" };
  await mount(
    <CapturedDrawing image={image} number={1} disabled={false} fetchImpl={http} onOpen={open} />,
  );
  await click(button("Change drawing 1"));
  expect(open).toHaveBeenCalledWith({ of: image, drawing: dot });
  expect(http).toHaveBeenCalledOnce();
});

async function writing() {
  const picture = await withStrokes(png, dot);
  const bytes = await picture.arrayBuffer();
  const http = vi.fn(async () => new Response(bytes, { headers: { "content-type": "image/png" } }));
  const upload = vi.fn<() => Promise<string>>().mockResolvedValue(changed);
  const image = `<img src="${src}" alt="Map">`;
  const editor = new Editor({
    element: document.createElement("div"),
    content: `${image}<p>Words</p>${image}<p>End</p>`,
    extensions: notesExtensions(http, root),
  });
  function Host() {
    const drawing = useNoteDrawing(editor, true, http, upload, root);
    return (
      <>
        <button type="button" onClick={drawing.draw}>
          New
        </button>
        {drawing.change && (
          <button type="button" onClick={drawing.change}>
            Change
          </button>
        )}
        {drawing.dialog}
      </>
    );
  }
  // Select the second of two copies, even if both have exactly the same description.
  editor.commands.setNodeSelection(8);
  const ui = await mount(<Host />);
  await click(button("Change"));
  const finish = async () => {
    await ui.unmount();
    editor.destroy();
  };
  return { editor, upload, finish };
}

it("edits the selected copy only, tracking it through other edits while uploading", async () => {
  const { editor, upload, finish } = await writing();
  try {
    await point("pointerdown", "mouse", 1, 5, 5);
    await point("pointerup", "mouse", 1, 5, 5);
    const pending = deferred<string>();
    upload.mockReturnValueOnce(pending.promise);
    await click(button("Done"));
    await act(() => editor.commands.insertContentAt(2, "First "));
    await act(() => pending.resolve(changed));
    expect(editor.getHTML()).toContain("First Words");
    const images = editor.getJSON().content?.filter((item) => item.type === "image");
    expect(images?.map((item) => item.attrs?.src)).toEqual([src, changed]);
  } finally {
    await finish();
  }
});

it("changes just one description without uploading a second picture", async () => {
  const { editor, upload, finish } = await writing();
  try {
    await describeDrawing("View from the north");
    await click(button("Done"));
    expect(upload).not.toHaveBeenCalled();
    const images = editor.getJSON().content?.filter((item) => item.type === "image");
    expect(images?.map((item) => item.attrs?.alt)).toEqual(["Map", "View from the north"]);
  } finally {
    await finish();
  }
});

it("keeps a new description even when the original was removed elsewhere", async () => {
  const { editor, upload, finish } = await writing();
  try {
    await describeDrawing("Sketch of the harbour");
    await act(() => editor.commands.deleteSelection());
    await click(button("Done"));
    expect(upload).not.toHaveBeenCalled();
    expect(editor.getText()).toContain("Words");
    expect(editor.getText()).toContain("End");
    const images = editor.getJSON().content?.filter((item) => item.type === "image");
    expect(images?.map((item) => item.attrs?.alt)).toEqual(["Map", "Sketch of the harbour"]);
  } finally {
    await finish();
  }
});
