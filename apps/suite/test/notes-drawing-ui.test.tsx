// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { SCENE_PALETTE } from "@jeswr/excalidraw-scene";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CapturedDrawing, DrawingDialog } from "../src/apps/notes/components/drawing";
import { useNoteDrawing } from "../src/apps/notes/components/drawing/note-drawing";
import { notesExtensions } from "../src/apps/notes/editor/extensions";
import { noteViewExtensions } from "../src/apps/notes/editor/recordings";
import { DRAWING_BYTES, strokesIn, withStrokes } from "../src/apps/notes/lib/drawing/png";
import type { Drawing } from "../src/apps/notes/lib/drawing/strokes";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, click, deferred, key, mount } from "./drive-ui-dom";
import { nativeSheet } from "./notes-native-sheet";

const root = "https://example.test/alice/";
const src = `${root}notes/media/map.png`;
const changed = `${root}notes/media/updated.png`;
const dot: Drawing = {
  width: 300,
  height: 200,
  strokes: [{ colour: SCENE_PALETTE[0].hex, tool: "pen", width: 1.5, points: [[100, 100]] }],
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
  const downloads: string[] = [];
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  await click(button("Save drawing as a file"));
  expect(downloads).toEqual(["drawing.png"]);
  const copy = vi.mocked(URL.createObjectURL).mock.calls.at(-1)?.[0];
  expect(copy).toBe(save.mock.calls[0]?.[0]);
  expect(await strokesIn(copy as Blob)).toMatchObject({
    strokes: [expect.objectContaining({ tool: "pen" })],
  });
  expect(close).not.toHaveBeenCalled();
  await click(button("Cancel"));
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("can't be undone");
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

it("offers the editable PNG on the phone and keeps the drawing and description when the sheet closes", async () => {
  const sheet = nativeSheet();
  sheet.share.mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
  const save = vi
    .fn<(file: File | undefined, alt: string) => Promise<void>>()
    .mockRejectedValue({ status: 403 });
  const close = vi.fn();
  await mount(<DrawingDialog onSave={save} onClose={close} />);
  await point("pointerdown", "pen", 1, 70, 75);
  await point("pointerup", "pen", 1, 70, 75);
  await describeDrawing("Bridge over the river");
  await click(button("Done"));
  const file = save.mock.calls[0]?.[0] as File;
  await click(button("Save drawing as a file"));
  expect(sheet.click).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(sheet.share).toHaveBeenCalledOnce());
  expect(sheet.begin).toHaveBeenCalledExactlyOnceWith({
    name: "drawing.png",
    mimeType: "image/png",
    size: file.size,
  });
  expect(sheet.bytes()).toEqual(Buffer.from(await file.arrayBuffer()));
  expect(
    (document.querySelector(".notes-drawing-description input") as HTMLInputElement).value,
  ).toBe("Bridge over the river");
  expect(paper().getAttribute("aria-label")).toBe("Paper, 1 stroke");
  expect(close).not.toHaveBeenCalled();
  await click(button("Save drawing as a file"));
  await vi.waitFor(() => expect(sheet.share).toHaveBeenCalledTimes(2));
});

it("drops a stale download when the drawing changes and keeps Done steady above the keyboard", async () => {
  const save = vi
    .fn(async (_file?: File, _alt?: string) => {})
    .mockRejectedValueOnce(new Error("Offline"));
  await mount(<DrawingDialog drawing={dot} alt="Old" onSave={save} onClose={vi.fn()} />);
  await point("pointerdown", "mouse", 1, 15, 15);
  await point("pointerup", "mouse", 1, 25, 25);
  await click(button("Done"));
  expect(button("Save drawing as a file")).toBeTruthy();
  await click(button("Undo"));
  expect(document.body.textContent).not.toContain("Save drawing as a file");
  await describeDrawing("Old pier");
  await click(button("Cancel"));
  const warning = document.querySelector('[role="alertdialog"]')?.textContent;
  expect(warning).toContain("original drawing");
  expect(warning).toContain("can't be undone");
  await click(button("Keep editing"));
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  document.documentElement.setAttribute("data-phone-keyboard", "");
  try {
    button("Done").dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  } finally {
    document.documentElement.removeAttribute("data-phone-keyboard");
  }
  await click(button("Done"));
  expect(save).toHaveBeenLastCalledWith(undefined, "Old pier");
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

it.each([
  false,
  true,
])("reads the leading PNG once and reuses it on reselection (drawing %s)", async (drawn) => {
  const first = deferred<Response>();
  const http = vi.fn<typeof fetch>().mockReturnValueOnce(first.promise);
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: noteViewExtensions(http, root),
    content: `<img src="${src}" alt="First"><p>Words</p>`,
  });
  function Host() {
    const drawing = useNoteDrawing(editor, true, http, async () => changed, root);
    return (
      <>
        {drawing.change && (
          <button type="button" onClick={drawing.change}>
            Change
          </button>
        )}
        {drawing.dialog}
      </>
    );
  }
  const ui = await mount(<Host />);
  try {
    expect(editor.state.selection.from).toBe(0);
    expect(http).toHaveBeenCalledOnce();
    await act(async () => {
      first.resolve(new Response(drawn ? await withStrokes(png, dot) : png));
    });
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector("img")?.dataset.docsImageState).toBe("loaded"),
    );
    expect(ui.host.textContent?.includes("Change")).toBe(drawn);
    for (let index = 0; index < 3; index++) {
      await act(() => editor.commands.setTextSelection(2));
      expect(ui.host.textContent).not.toContain("Change");
      await act(() => editor.commands.setNodeSelection(0));
      expect(ui.host.textContent?.includes("Change")).toBe(drawn);
    }
    expect(http.mock.calls.map(([url]) => url)).toEqual([src]);
    // A new node at the old address can contain a different version of the file.
    await act(() => editor.commands.deleteSelection());
    http.mockResolvedValueOnce(new Response(drawn ? png : await withStrokes(png, dot)));
    await act(() =>
      editor.commands.insertContentAt(0, { type: "image", attrs: { src, alt: "Second" } }),
    );
    await act(() => editor.commands.setNodeSelection(0));
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector("img")?.dataset.docsImageState).toBe("loaded"),
    );
    expect(ui.host.textContent?.includes("Change")).toBe(!drawn);
    expect(http.mock.calls.map(([url]) => url)).toEqual([src, src]);
  } finally {
    first.resolve(new Response(png));
    await ui.unmount();
    editor.destroy();
  }
});

it("uses the version shown in each frame even when two copies have the same address", async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(await withStrokes(png, dot)))
    .mockResolvedValueOnce(new Response(png));
  const image = `<img src="${src}" alt="First">`;
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: noteViewExtensions(http, root),
    content: `${image}<p>Words</p>${image}`,
  });
  function Host() {
    const drawing = useNoteDrawing(editor, true, http, async () => changed, root);
    return drawing.change ? <span>Change</span> : null;
  }
  const ui = await mount(<Host />);
  try {
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelectorAll('img[data-docs-image-state="loaded"]')).toHaveLength(
        2,
      ),
    );
    expect(ui.host.textContent).toBe("Change");
    await act(() => editor.commands.setNodeSelection(8));
    expect(ui.host.textContent).toBe("");
    await act(() => editor.commands.setNodeSelection(0));
    expect(ui.host.textContent).toBe("Change");
    expect(http).toHaveBeenCalledTimes(2);
  } finally {
    await ui.unmount();
    editor.destroy();
  }
});

it("does not download a PNG too large for a drawing again when selected", async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response(png, { headers: { "content-length": String(DRAWING_BYTES + 1) } }),
    );
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: noteViewExtensions(http, root),
    content: `<p>Words</p><img src="${src}" alt="Photo">`,
  });
  function Host() {
    return useNoteDrawing(editor, true, http, async () => changed, root).dialog;
  }
  const ui = await mount(<Host />);
  try {
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector("img")?.dataset.docsImageState).toBe("loaded"),
    );
    await act(() => editor.commands.setNodeSelection(7));
    expect(http).toHaveBeenCalledOnce();
    expect(paper()).toBeNull();
  } finally {
    await ui.unmount();
    editor.destroy();
  }
});

it("retries a leading PNG only when pressed after the editor's read failed", async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(await withStrokes(png, dot)));
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: noteViewExtensions(http, root),
    content: `<img src="${src}" alt="Map">`,
  });
  function Host() {
    return useNoteDrawing(editor, true, http, async () => changed, root).dialog;
  }
  const ui = await mount(<Host />);
  try {
    const image = editor.view.dom.querySelector("img") as HTMLImageElement;
    expect(image.dataset.docsImageState).toBe("error");
    expect(http).toHaveBeenCalledOnce();
    await click(image);
    await vi.waitFor(() => expect(paper()?.getAttribute("aria-label")).toBe("Paper, 1 stroke"));
    expect(http).toHaveBeenCalledTimes(2);
  } finally {
    await ui.unmount();
    editor.destroy();
  }
});

it("opens the drawing that was tapped even before a phone has moved the selection", async () => {
  const bytes = await (await withStrokes(png, dot)).arrayBuffer();
  const http = async () => new Response(bytes, { headers: { "content-type": "image/png" } });
  const editor = new Editor({
    element: document.createElement("div"),
    content: `<img src="${src}" alt="First"><p>Words</p><img src="${src}" alt="Second">`,
    extensions: notesExtensions(http, root),
  });
  function Host() {
    return useNoteDrawing(editor, true, http, async () => changed, root).dialog;
  }
  editor.commands.setNodeSelection(0);
  const ui = await mount(<Host />);
  try {
    await click(editor.view.dom.querySelectorAll("img")[1] as Element);
    expect(editor.state.selection.from).toBe(8);
    expect(
      document.querySelector<HTMLInputElement>(".notes-drawing-description input")?.value,
    ).toBe("Second");
    await describeDrawing("The other map");
    await click(button("Done"));
    expect(editor.getHTML()).toContain('alt="First"');
    expect(editor.getHTML()).toContain('alt="The other map"');
  } finally {
    await ui.unmount();
    editor.destroy();
  }
});

it("tries the same drawing again after a failed read without having to select something else", async () => {
  const bytes = await (await withStrokes(png, dot)).arrayBuffer();
  const picture = () => new Response(bytes, { headers: { "content-type": "image/png" } });
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockImplementation(async () => picture());
  const editor = new Editor({
    element: document.createElement("div"),
    content: `<p>Words</p><img src="${src}" alt="Map">`,
    extensions: notesExtensions(async () => picture(), root),
  });
  function Host() {
    return useNoteDrawing(editor, true, http, async () => changed, root).dialog;
  }
  const ui = await mount(<Host />);
  try {
    const image = editor.view.dom.querySelector("img") as Element;
    await act(() => editor.commands.setNodeSelection(7));
    expect(http).toHaveBeenCalledOnce();
    expect(paper()).toBeNull();
    await click(image);
    expect(http).toHaveBeenCalledTimes(2);
    expect(paper()?.getAttribute("aria-label")).toBe("Paper, 1 stroke");
  } finally {
    await ui.unmount();
    editor.destroy();
  }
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
