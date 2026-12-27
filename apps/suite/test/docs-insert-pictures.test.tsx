// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// A picture is in the document at once. Its bytes are saved, and its description asked for, after.
import { Editor, type JSONContent } from "@tiptap/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { PictureDescription } from "../src/apps/docs/components/picture-description";
import { editorExtensions } from "../src/apps/docs/editor/extensions";
import { imageTransfer } from "../src/apps/docs/editor/image-transfer";
import { insertPictures, type UndescribedPicture } from "../src/apps/docs/editor/insert-pictures";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { pictureUpload } from "../src/apps/docs/editor/picture-uploads";

HTMLElement.prototype.scrollIntoView = vi.fn();
Object.defineProperty(Range.prototype, "getClientRects", { value: () => [new DOMRect()] });
Object.defineProperty(Range.prototype, "getBoundingClientRect", { value: () => new DOMRect() });

const stored = { url: "https://pod.test/docs/plan.ttl" };
const png = (name = "chart.png") => new File(["pixels"], name, { type: "image/png" });
let editor: Editor;
let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
let runtime: DocumentPersistence;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ClipboardEvent", Event);
  const element = document.createElement("div");
  document.body.append(element);
  fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));
  editor = new Editor({
    element,
    extensions: editorExtensions(new Doc(), async () => new Response(null, { status: 404 })),
  });
  editor.commands.setContent("<p>Before and after</p><p>Last</p>");
  editor.commands.setTextSelection(7);
  runtime = {
    stored,
    session: { fetch: fetchImpl },
    change: vi.fn(),
    flush: vi.fn(),
  } as unknown as DocumentPersistence;
});
afterEach(() => {
  cleanup();
  editor.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const shape = () =>
  (editor.getJSON().content ?? []).map((node) =>
    node.type === "image"
      ? "picture"
      : ((node.content as JSONContent[] | undefined)?.map(({ text }) => text).join("") ?? ""),
  );
const altOf = () => {
  let alt: unknown;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "image") alt = node.attrs.alt;
  });
  return alt;
};
const rich = (html: string, files: File[]) =>
  imageTransfer({
    files,
    getData: (type: string) => (type === "text/html" ? html : ""),
  } as unknown as DataTransfer)?.rich;

it("is in the document, with the cursor after it, before any of it has been sent", async () => {
  const gate = Promise.withResolvers<Response>();
  fetchImpl.mockReturnValue(gate.promise);
  void insertPictures(editor, runtime, png());
  expect(shape()).toEqual(["Before", "picture", " and after", "Last"]);
  editor.commands.insertContent("then");
  expect(shape()).toEqual(["Before", "picture", "then and after", "Last"]);
  await act(async () => gate.resolve(new Response(null, { status: 201 })));
});

it("goes away with one undo, which leaves the words typed just before it", async () => {
  editor.commands.insertContent(" now");
  await insertPictures(editor, runtime, png());
  expect(shape()).toContain("picture");
  editor.commands.undo();
  expect(shape()).toEqual(["Before now and after", "Last"]);
  editor.commands.redo();
  expect(shape()).toContain("picture");
});

it("keeps a picture that couldn't be saved, and saves it when asked again", async () => {
  fetchImpl.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const [picture] = (await insertPictures(editor, runtime, png())) as [UndescribedPicture];
  await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("couldn't save"));
  expect(shape()).toContain("picture");
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await vi.waitFor(() => expect(pictureUpload(picture.src)).toBeUndefined());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetchImpl.mock.calls.map(([input]) => input)).toEqual([picture.src, picture.src]);
  const later = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(later);
  expect(later.defaultPrevented).toBe(false);
});

it("sends a picture again when the connection returns", async () => {
  fetchImpl.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const [picture] = (await insertPictures(editor, runtime, png())) as [UndescribedPicture];
  await vi.waitFor(() => expect(pictureUpload(picture.src)?.failed).toBe(true));
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(pictureUpload(picture.src)).toBeUndefined());
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

const holdsThePage = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};
// Only a picture that could be seen used to hold the page, so going to the list first lost it.
it("goes on asking before the only copy of a picture is lost, until it is taken out", async () => {
  fetchImpl.mockImplementation(async () => new Response(null, { status: 503 }));
  const [picture] = (await insertPictures(editor, runtime, png())) as [UndescribedPicture];
  await vi.waitFor(() => expect(pictureUpload(picture.src)?.failed).toBe(true));
  editor.commands.undo();
  await vi.waitFor(() => expect(holdsThePage()).toBe(false));
  editor.commands.redo();
  expect(holdsThePage()).toBe(true);
  editor.destroy();
  await Promise.resolve();
  expect(holdsThePage()).toBe(true);
  fetchImpl.mockResolvedValue(new Response(null, { status: 201 }));
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(holdsThePage()).toBe(false));
});

it("keeps a refused picture here until the writer chooses to try again", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const [picture] = (await insertPictures(editor, runtime, png())) as [UndescribedPicture];
    await vi.advanceTimersByTimeAsync(0);
    expect(holdsThePage()).toBe(true);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("You don't have access");
    expect(alert.textContent).toContain("Keep this page open");
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(400000);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(pictureUpload(picture.src)?.failed).toBe(true);
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(holdsThePage()).toBe(false);
    expect(document.activeElement).toBe(editor.view.dom);
  } finally {
    vi.useRealTimers();
  }
});
it("sends a picture again by itself, without announcing each try", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    fetchImpl.mockImplementation(async () => new Response(null, { status: 503 }));
    const [picture] = (await insertPictures(editor, runtime, png())) as [UndescribedPicture];
    await vi.advanceTimersByTimeAsync(0);
    expect(pictureUpload(picture.src)?.failed).toBe(true);
    const gate = Promise.withResolvers<Response>();
    fetchImpl.mockReturnValue(gate.promise);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(pictureUpload(picture.src)?.failed).toBe(true);
    gate.resolve(new Response(null, { status: 503 }));
    await vi.advanceTimersByTimeAsync(0);
    // One that was taken out is not sent any more.
    editor.commands.undo();
    await vi.advanceTimersByTimeAsync(400_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(holdsThePage()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("saves a new document again when a letter put the first save off", async () => {
  let saves = 0;
  Object.assign(runtime, {
    stored: undefined,
    flush: vi.fn(async () => {
      if (++saves === 2) Object.assign(runtime, { stored });
    }),
  });
  expect(await insertPictures(editor, runtime, png())).toHaveLength(1);
});

it("pastes text and its pictures as one step, and asks only about the undescribed ones", async () => {
  const asked = await insertPictures(
    editor,
    runtime,
    png(),
    rich(
      '<p>One</p><img src="file:///a.png" alt="A chart"><p>Two</p><img src="file:///b.png" alt="">',
      [png("a.png"), png("b.png")],
    ),
  );
  expect(shape().filter((part) => part === "picture")).toHaveLength(2);
  expect(shape().join("|")).toContain("One|picture|Two|picture");
  expect(asked).toHaveLength(1);
  expect(asked?.[0]?.file.name).toBe("b.png");
  expect(altOf()).toBeNull();
  editor.commands.undo();
  expect(shape()).toEqual(["Before and after", "Last"]);
});

it("saves a new document first, and puts the picture where the cursor was", async () => {
  const saved = Promise.withResolvers<void>();
  Object.assign(runtime, {
    stored: undefined,
    flush: vi.fn(async () => {
      await saved.promise;
      Object.assign(runtime, { stored });
    }),
  });
  const done = insertPictures(editor, runtime, png());
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  editor.commands.insertContent(" words");
  saved.resolve();
  expect(await done).toHaveLength(1);
  expect(shape()).toEqual(["Before", "picture", " and after", "Last words"]);
  expect(editor.state.selection.$from.parent.textContent).toBe("Last words");
});

it("keeps pasted text when the document has nowhere to put its pictures", async () => {
  Object.assign(runtime, { stored: undefined });
  const pasted = rich('<p>Keep</p><img src="file:///a.png">', [png("a.png")]);
  expect(await insertPictures(editor, runtime, png(), pasted)).toBeUndefined();
  expect(shape().join("")).toContain("Keep");
  expect(shape()).not.toContain("picture");
  expect(fetchImpl).not.toHaveBeenCalled();
});

async function question(count = 1) {
  const pictures: UndescribedPicture[] = [];
  for (let index = 0; index < count; index++)
    pictures.push(...((await insertPictures(editor, runtime, png())) ?? []));
  function Host() {
    const [open, setOpen] = useState(true);
    return open ? (
      <PictureDescription editor={editor} pictures={pictures} close={() => setOpen(false)} />
    ) : null;
  }
  render(<Host />);
  // Radix starts listening for outside clicks a moment after opening.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
}
const asked = () => screen.queryByRole("dialog", { name: "Describe the picture" });

it("offers a direct Tab from writing to the description and returns there after saving", async () => {
  await question(2);
  await act(async () => editor.view.focus());
  const { from } = editor.state.selection;
  expect(screen.getByRole("status").textContent).toContain("Tab");
  expect(fireEvent.keyDown(editor.view.dom, { key: "Tab", keyCode: 9 })).toBe(false);
  const describe = () => screen.getByLabelText(/Describe this picture/);
  expect(document.activeElement).toBe(describe());
  expect(screen.getByRole("status").textContent).toContain("Press Enter to save");
  expect(screen.getByRole("status").textContent).not.toContain("keep typing to skip");
  fireEvent.change(describe(), { target: { value: "A bright day" } });
  fireEvent.submit(describe().closest("form") as HTMLFormElement);
  expect(asked()?.textContent).toContain("Picture 2 of 2");
  expect(document.activeElement).toBe(describe());
  fireEvent.change(describe(), { target: { value: "Dark clouds" } });
  fireEvent.submit(describe().closest("form") as HTMLFormElement);
  expect(asked()).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
  expect(editor.state.selection.from).toBe(from);
  expect(
    editor
      .getJSON()
      .content?.filter((node) => node.type === "image")
      .map((node) => node.attrs?.alt),
  ).toEqual(["A bright day", "Dark clouds"]);
});

it("returns from a description on Escape and leaves Shift Tab alone", async () => {
  await question();
  await act(async () => editor.view.focus());
  fireEvent.keyDown(editor.view.dom, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(editor.view.dom);
  fireEvent.keyDown(editor.view.dom, { key: "Tab" });
  const input = screen.getByLabelText(/Describe this picture/);
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(asked()).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
  expect(altOf()).toBeNull();
});

it("takes a description without moving the cursor", async () => {
  await question();
  const { from } = editor.state.selection;
  const save = screen.getByRole("button", { name: "Save description" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Describe this picture/), {
    target: { value: " The quay " },
  });
  fireEvent.click(save);
  expect(altOf()).toBe("The quay");
  expect(asked()).toBeNull();
  expect(editor.state.selection.from).toBe(from);
});

it("marks a picture as decorative", async () => {
  await question();
  fireEvent.click(screen.getByLabelText("Decorative"));
  fireEvent.click(screen.getByRole("button", { name: "Save description" }));
  expect(altOf()).toBe("");
});

it.each([
  ["Skip", () => fireEvent.click(screen.getByRole("button", { name: "Skip" }))],
  [
    "a click elsewhere",
    () => {
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
    },
  ],
  ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
])("%s closes the question and keeps the picture", async (_, close) => {
  await question();
  close();
  expect(asked()).toBeNull();
  expect(shape()).toContain("picture");
  expect(altOf()).toBeNull();
});

it("closes when the writer goes on writing, and when the picture is undone", async () => {
  await question();
  await act(async () => editor.view.focus());
  await act(async () => {
    editor.commands.insertContent("x");
  });
  expect(asked()).toBeNull();
  cleanup();
  await question();
  await act(async () => {
    editor.commands.undo();
  });
  expect(asked()).toBeNull();
});

it("asks about several pictures one after another", async () => {
  await question(2);
  expect(asked()?.textContent).toContain("Picture 1 of 2");
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  expect(asked()?.textContent).toContain("Picture 2 of 2");
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  expect(asked()).toBeNull();
});
