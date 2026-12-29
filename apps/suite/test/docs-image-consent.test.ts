// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  documentImageConsent,
  documentScopedFetch,
  imageConsent,
} from "../src/apps/docs/editor/document-fetch";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { printDocument } from "../src/apps/docs/editor/print-document";

const OWN = "https://alice.example/photos/a.png";
const SHARED = "https://bob.example/docs/plan/assets/b.png";
const REMOTE = "https://images.example/c.png";
const OTHER = "https://pictures.example/d.png";
const png = () => new Response("pixels", { headers: { "content-type": "image/png" } });
const plain = vi.fn<typeof fetch>(async () => png());
const authenticated = vi.fn<typeof fetch>(async () => png());
const session = { fetch: authenticated, storageUrl: "https://alice.example/" };
const resource = () => "https://bob.example/docs/plan.ttl";
let editor: Editor | undefined;

beforeEach(() => {
  plain.mockClear();
  authenticated.mockClear();
  vi.stubGlobal("fetch", plain);
  URL.createObjectURL = vi.fn(() => "blob:image");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function open(sources: string[], images = imageConsent(session, resource), editable = false) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    editable,
    extensions: baseExtensions(documentScopedFetch(session, resource), images),
    content: {
      type: "doc",
      content: sources.map((src) => ({ type: "image", attrs: { src, alt: "Chart" } })),
    },
  });
  return editor.view.dom;
}
const requested = (mock: typeof plain) => mock.mock.calls.map(([input]) => String(input));
const button = (root: Element, name: string) =>
  [...root.querySelectorAll("button")].find((item) => item.textContent === name);

it("loads the reader's own and the document's own images, and no others, on opening", async () => {
  const root = open([OWN, SHARED, REMOTE]);
  await vi.waitFor(() => expect(requested(authenticated)).toEqual([OWN, SHARED]));
  expect(plain).not.toHaveBeenCalled();
  expect(root.textContent).toContain("“Chart” is stored on images.example");
  expect(root.querySelectorAll(".docs-image-prompt")).toHaveLength(1);
});

it("loads one image after its button is pressed", async () => {
  const root = open([REMOTE, OTHER]);
  button(root, "Load image from images.example")?.click();
  await vi.waitFor(() => expect(requested(plain)).toEqual([REMOTE]));
  await vi.waitFor(() => expect(root.querySelector("img")?.getAttribute("src")).toBe("blob:image"));
  expect(root.querySelector("img")?.hidden).toBe(false);
  expect(button(root, "Load image from images.example")).toBeUndefined();
  expect(button(root, "Load image from pictures.example")).toBeDefined();
  expect(authenticated).not.toHaveBeenCalled();
});

// The hidden picture has no width, so resizing it saved the smallest one for everybody.
it("offers to resize an image only once it is on screen, and keeps the buttons its own", async () => {
  const root = open([REMOTE], undefined, true);
  editor?.commands.setNodeSelection(0);
  const handle = () => root.querySelector('[role="slider"]');
  const load = button(root, "Load image from images.example");
  const owns = (target: Element | null | undefined) => {
    const event = new Event("mousedown");
    const view = editor?.view as unknown as { docView: { children: unknown[] } };
    const [image] = view.docView.children as { stopEvent(event: Event): boolean }[];
    target?.dispatchEvent(event);
    return image?.stopEvent(event);
  };
  expect(handle()).toBeNull();
  editor?.commands.updateAttributes("image", { alt: "Sales" });
  expect(handle()).toBeNull();
  expect(owns(load)).toBe(true);
  expect(owns(root.querySelector("img"))).toBe(false);
  load?.click();
  await vi.waitFor(() => expect(handle()).not.toBeNull());
  expect(owns(handle())).toBe(true);
});

it("loads every image in the document after one choice, and leaves the document unchanged", async () => {
  const root = open([REMOTE, OTHER], undefined, true);
  const before = editor?.getHTML();
  button(root, "Load all images in this document")?.click();
  await vi.waitFor(() => expect(requested(plain)).toEqual([REMOTE, OTHER]));
  expect(root.querySelector(".docs-image-prompt")).toBeNull();
  expect(editor?.getHTML()).toBe(before);
});

it("shares one choice between the views of an open document, but not with another document", () => {
  const runtime = { session, stored: { url: resource() } };
  documentImageConsent(runtime).allowAll();
  expect(documentImageConsent(runtime).allowed(REMOTE)).toBe(true);
  expect(documentImageConsent({ ...runtime }).allowed(REMOTE)).toBe(false);
});

it("prints the description of an image that was not loaded, without waiting for it", async () => {
  const root = open([REMOTE]);
  let printed = "";
  window.print = vi.fn(() => {
    printed = root.querySelector(".docs-image > span:not([class])")?.textContent ?? "";
  });
  await printDocument(root as HTMLElement);
  expect(printed).toBe("Chart");
  expect(plain).not.toHaveBeenCalled();
});
