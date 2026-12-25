// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
// DOC-04 (sst-9qg): the Docs image popover edits the caption and replaces the image.
import { Dialog, DialogContent, DialogTitle } from "@jeswr/suite-ui";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { ImageUpload } from "../src/apps/docs/components/image-upload";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { type PickRequest, setPickerHost } from "../src/shell/pickers/pick";

HTMLElement.prototype.scrollIntoView = vi.fn();
Object.defineProperty(Range.prototype, "getClientRects", { value: () => [new DOMRect()] });
Object.defineProperty(Range.prototype, "getBoundingClientRect", { value: () => new DOMRect() });

const src = "https://pod.test/docs/plan.ttl/assets/old.png";
let editor: Editor;
let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
let runtime: DocumentPersistence;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: baseExtensions(vi.fn(async () => new Response(null, { status: 404 }))),
    content: {
      type: "doc",
      content: [
        {
          type: "image",
          attrs: { src, alt: "Old chart", caption: "Old caption", width: 300, textAlign: "center" },
        },
        { type: "paragraph" },
      ],
    },
  });
  editor.commands.setNodeSelection(0);
  fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));
  runtime = {
    stored: { url: "https://pod.test/docs/plan.ttl" },
    session: { fetch: fetchImpl },
  } as unknown as DocumentPersistence;
});
afterEach(() => {
  cleanup();
  editor.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const imageAttrs = () => editor.state.doc.firstChild?.attrs ?? {};

it("edits the alt text and caption of the selected image", async () => {
  const close = vi.fn();
  render(<ImageUpload editor={editor} runtime={runtime} file={null} figure close={close} />);
  expect(screen.getByRole("heading", { name: "Image details" })).toBeTruthy();
  const caption = screen.getByLabelText("Caption (optional)") as HTMLInputElement;
  expect(caption.value).toBe("Old caption");
  fireEvent.change(caption, { target: { value: "  New   caption " } });
  fireEvent.click(screen.getByRole("button", { name: "Save image details" }));
  expect(close).toHaveBeenCalledOnce();
  expect(imageAttrs()).toMatchObject({ alt: "Old chart", caption: "New caption" });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("clears a caption left empty", async () => {
  render(<ImageUpload editor={editor} runtime={runtime} file={null} figure close={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Caption (optional)"), { target: { value: " " } });
  fireEvent.click(screen.getByRole("button", { name: "Save image details" }));
  expect(imageAttrs().caption).toBeNull();
});

// A click in the text closed the question and threw the pasted picture away without a word.
it("keeps a picture that waits for its description when the page is clicked", async () => {
  const close = vi.fn();
  const file = new File(["pixels"], "new.png", { type: "image/png" });
  render(<ImageUpload editor={editor} runtime={runtime} file={file} figure close={close} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
  fireEvent.pointerDown(document.body);
  fireEvent.click(document.body);
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Insert image" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledOnce();
});

it("closes the details of a picture in the document when the page is clicked", async () => {
  const close = vi.fn();
  render(<ImageUpload editor={editor} runtime={runtime} file={null} figure close={close} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
  fireEvent.pointerDown(document.body);
  fireEvent.click(document.body);
  expect(close).toHaveBeenCalledOnce();
});

it("offers Drive and Photos for a replacement, and stays open while one is chosen", async () => {
  const close = vi.fn();
  const host = vi.fn<(request: PickRequest) => void>();
  const release = setPickerHost(host);
  render(<ImageUpload editor={editor} runtime={runtime} file={null} figure close={close} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
  fireEvent.click(screen.getByRole("button", { name: "Replace image…" }));
  release();
  expect(host).toHaveBeenCalledWith(expect.objectContaining({ give: "files", multiple: false }));
  // Opening it moves the focus out of the form.
  render(
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Add a picture</DialogTitle>
        <button type="button">hills.png</button>
      </DialogContent>
    </Dialog>,
  );
  const choice = await screen.findByRole("button", { name: "hills.png" });
  act(() => choice.focus());
  fireEvent.pointerDown(choice);
  fireEvent.click(choice);
  expect(close).not.toHaveBeenCalled();
});

it("replaces the image's bytes, keeping its size and alignment", async () => {
  const close = vi.fn();
  render(<ImageUpload editor={editor} runtime={runtime} file={null} figure close={close} />);
  const picker = screen.getByLabelText("Replacement image") as HTMLInputElement;
  // Cancelling the picker changes nothing.
  fireEvent.change(picker, { target: { files: [] } });
  expect(screen.getByRole("button", { name: "Replace image…" })).toBeTruthy();
  const click = vi.spyOn(picker, "click");
  fireEvent.click(screen.getByRole("button", { name: "Replace image…" }));
  expect(click).toHaveBeenCalledOnce();
  const file = new File(["pixels"], "new.png", { type: "image/png" });
  fireEvent.change(picker, { target: { files: [file] } });
  expect(screen.getByRole("button", { name: "Replacing with new.png" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Describe this image/), {
    target: { value: "New chart" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Replace image" }));
  });
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(fetchImpl).toHaveBeenCalledOnce();
  const attrs = imageAttrs();
  expect(attrs.src).not.toBe(src);
  expect(attrs.src).toMatch(/^https:\/\/pod\.test\/docs\/plan\/assets\/.+\.png$/);
  expect(attrs).toMatchObject({
    alt: "New chart",
    caption: "Old caption",
    width: 300,
    textAlign: "center",
  });
  // Still one image: replacing never inserts.
  expect(editor.getJSON().content?.filter((node) => node.type === "image")).toHaveLength(1);
});

it("does not insert when the image was removed while its replacement uploaded", async () => {
  const gate = Promise.withResolvers<void>();
  fetchImpl.mockImplementation(async () => {
    await gate.promise;
    return new Response(null, { status: 201 });
  });
  const close = vi.fn();
  render(<ImageUpload editor={editor} runtime={runtime} file={null} figure close={close} />);
  fireEvent.change(screen.getByLabelText("Replacement image"), {
    target: { files: [new File(["pixels"], "new.png", { type: "image/png" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Replace image" }));
  await act(async () => {
    editor.commands.setNodeSelection(0);
    editor.commands.deleteSelection();
  });
  await act(async () => gate.resolve());
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(editor.getJSON().content?.some((node) => node.type === "image")).toBe(false);
});

it("shows a replacement failure and retries", async () => {
  fetchImpl.mockResolvedValueOnce(new Response(null, { status: 500 }));
  const close = vi.fn();
  render(<ImageUpload editor={editor} runtime={runtime} file={null} figure close={close} />);
  fireEvent.change(screen.getByLabelText("Replacement image"), {
    target: { files: [new File(["pixels"], "new.png", { type: "image/png" })] },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Replace image" }));
  });
  await screen.findByRole("alert");
  // Choosing another file clears the failure.
  fireEvent.change(screen.getByLabelText("Replacement image"), {
    target: { files: [new File(["pixels"], "other.png", { type: "image/png" })] },
  });
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Replace image" }));
  });
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("captions a newly inserted image and keeps the plain alt-text popover for other hosts", async () => {
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  const file = new File(["pixels"], "chart.png", { type: "image/png" });
  const close = vi.fn();
  const { unmount } = render(
    <ImageUpload editor={editor} runtime={runtime} file={file} figure close={close} />,
  );
  expect((screen.getByLabelText("Caption (optional)") as HTMLInputElement).value).toBe("");
  expect(screen.queryByRole("button", { name: "Replace image…" })).toBeNull();
  fireEvent.change(screen.getByLabelText(/Describe this image/), { target: { value: "Chart" } });
  fireEvent.change(screen.getByLabelText("Caption (optional)"), { target: { value: "Fig 1" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Insert image" }));
  });
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  const inserted = editor.getJSON().content?.filter((node) => node.type === "image") ?? [];
  expect(inserted).toHaveLength(2);
  expect(inserted[1]?.attrs?.caption).toBe("Fig 1");
  unmount();
  render(<ImageUpload editor={editor} runtime={runtime} file={null} close={vi.fn()} />);
  expect(screen.getByRole("heading", { name: "Alt text" })).toBeTruthy();
  expect(screen.queryByLabelText("Caption (optional)")).toBeNull();
  expect(screen.getByRole("button", { name: "Save alt text" })).toBeTruthy();
});

// Each picture had to be described before it could be put in: one more step than writing needs.
it("inserts a picture without waiting for a description", async () => {
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  const file = new File(["pixels"], "chart.png", { type: "image/png" });
  const close = vi.fn();
  render(<ImageUpload editor={editor} runtime={runtime} file={file} figure close={close} />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Insert image" }));
  });
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  const inserted = editor.getJSON().content?.filter((node) => node.type === "image") ?? [];
  expect(inserted[1]?.attrs?.alt).toBeNull();
});
