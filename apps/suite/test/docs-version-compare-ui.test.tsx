// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { Editor, getSchema, type JSONContent } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { VersionHistory } from "../src/apps/docs/components/version-history";
import { baseExtensions, editorExtensions } from "../src/apps/docs/editor/extensions";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import * as diff from "../src/apps/docs/lib/diff";
import { type DocumentVersion, DocumentVersionStore } from "../src/apps/docs/lib/model/versions";

const copyDocument = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/docs/editor/copy", () => ({ copyDocument }));

const resource = "https://pod.example/docs/plan.ttl";
const webId = "https://pod.example/profile#me";
const day = (offset: number, hour: number) => {
  const date = new Date();
  date.setDate(date.getDate() - offset);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};
const versions: DocumentVersion[] = [
  { url: "auto-today", snapshot: "s1", created: day(0, 1), kind: "automatic", creator: webId },
  { url: "named", snapshot: "s2", created: day(1, 2), kind: "named", name: "First draft" },
  {
    url: "auto-yesterday",
    snapshot: "s3",
    created: day(1, 1),
    kind: "automatic",
    name: "Before restore",
  },
];
const json = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
let runtime: DocumentPersistence;
let editor: Editor;
function snapshot(text: string) {
  const doc = prosemirrorJSONToYDoc(getSchema(baseExtensions(fetch)), json(text));
  doc.getMap("document").set("instanceId", "plan");
  return doc;
}
const openCopy = vi.fn();
function view() {
  return render(
    <VersionHistory
      runtime={runtime}
      editor={editor}
      title="Plan"
      zoom={100}
      open
      close={vi.fn()}
      naming={false}
      closeNaming={vi.fn()}
      openCopy={openCopy}
    />,
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const doc = snapshot("Hello brave world");
  editor = new Editor({ extensions: editorExtensions(doc, fetch) });
  runtime = {
    doc,
    store: { name: "docs store" },
    stored: { url: resource, data: { instanceId: "plan" } },
    readOnly: false,
    online: true,
    session: { webId, storageUrl: "https://pod.example/", displayName: "Alice", fetch: vi.fn() },
    flush: vi.fn().mockResolvedValue(undefined),
  } as unknown as DocumentPersistence;
  vi.spyOn(DocumentVersionStore.prototype, "list").mockResolvedValue(versions);
  vi.spyOn(DocumentVersionStore.prototype, "load").mockImplementation(async () =>
    snapshot("Hello old world"),
  );
});
afterEach(() => {
  cleanup();
  editor.destroy();
  runtime.doc.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  copyDocument.mockReset();
  openCopy.mockReset();
});
const button = (name: string | RegExp) => screen.getByRole("button", { name });
async function select() {
  fireEvent.click(await screen.findByRole("button", { name: /First draft/ }));
  return screen.findByRole("textbox", { name: "Version preview" });
}

it("groups versions as named first, then by day, labelling unnamed ones Autosaved", async () => {
  view();
  await screen.findByText("First draft");
  expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
    "Named versions",
    "Today",
    "Yesterday",
  ]);
  const today = screen.getByRole("region", { name: "Today" });
  expect(today.textContent).toContain("Autosaved");
  expect(screen.getByRole("region", { name: "Yesterday" }).textContent).toContain("Before restore");
  expect(screen.queryByRole("button", { name: "Show changes" })).toBeNull();
});

it("toggles a comparison with the current document using text-only decorations", async () => {
  view();
  fireEvent.click(await screen.findByRole("button", { name: /First draft/ }));
  // Until the preview loads the toggle is inert.
  const pending = button("Show changes");
  expect(pending.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(pending);
  expect(pending.getAttribute("aria-pressed")).toBe("false");
  const preview = await screen.findByRole("textbox", { name: "Version preview" });
  expect(preview.querySelector(".docs-diff-deleted")).toBeNull();
  expect(screen.queryByText(/since this version/)).toBeNull();
  fireEvent.click(button("Show changes"));
  await waitFor(() => expect(preview.querySelector("del.docs-diff-deleted")).toBeTruthy());
  expect(button("Show changes").getAttribute("aria-pressed")).toBe("true");
  expect(preview.querySelector("del.docs-diff-deleted")?.textContent).toContain("o");
  expect(preview.querySelector("ins.docs-diff-inserted")?.textContent).toBeTruthy();
  expect(screen.getByText(/changes? since this version/)).toBeTruthy();
  expect(editor.getText()).toBe("Hello brave world");
  fireEvent.click(button("Show changes"));
  await waitFor(() => expect(preview.querySelector(".docs-diff-deleted")).toBeNull());
  expect(screen.queryByText(/since this version/)).toBeNull();
});

it("reports identical versions, single changes and comparisons that exceed the diff bounds", async () => {
  vi.mocked(DocumentVersionStore.prototype.load).mockImplementation(async () =>
    snapshot("Hello brave world"),
  );
  view();
  await select();
  fireEvent.click(button("Show changes"));
  await screen.findByText("No changes since this version");
  fireEvent.click(button("Show changes"));
  const spy = vi.spyOn(diff, "diffDocuments").mockImplementationOnce(() => {
    throw new RangeError("Document diff work limit exceeded");
  });
  fireEvent.click(button("Show changes"));
  await screen.findByText("These versions are too different to compare.");
  spy.mockRestore();
  cleanup();
  vi.mocked(DocumentVersionStore.prototype.load).mockImplementation(async () =>
    snapshot("Hello brave world!"),
  );
  view();
  await select();
  fireEvent.click(button("Show changes"));
  await screen.findByText("1 change since this version");
});

it("makes a copy of the previewed version and reports a failed copy", async () => {
  copyDocument.mockResolvedValueOnce({ url: "https://pod.example/docs/copy.ttl" });
  view();
  await select();
  fireEvent.click(button("Make a copy"));
  await waitFor(() => expect(openCopy).toHaveBeenCalledWith("https://pod.example/docs/copy.ttl"));
  expect(copyDocument).toHaveBeenCalledWith(
    runtime.store,
    runtime.stored,
    runtime.session,
    expect.objectContaining({ type: "doc" }),
    { page: {} },
  );
  expect(JSON.stringify(copyDocument.mock.calls[0]?.[3])).toContain("Hello old world");
  copyDocument.mockRejectedValueOnce(new Error("quota"));
  fireEvent.click(button("Make a copy"));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "We couldn't copy this version. Please try again.",
    ),
  );
  expect(openCopy).toHaveBeenCalledTimes(1);
});

it("needs a connection and a saved document to copy, and works without an openCopy handler", async () => {
  copyDocument.mockResolvedValue({ url: "copy" });
  const first = render(
    <VersionHistory
      runtime={runtime}
      editor={editor}
      title="Plan"
      zoom={100}
      open
      close={vi.fn()}
      naming={false}
      closeNaming={vi.fn()}
    />,
  );
  await select();
  await act(async () => fireEvent.click(button("Make a copy")));
  expect(copyDocument).toHaveBeenCalledTimes(1);
  (runtime as { online: boolean }).online = false;
  first.rerender(
    <VersionHistory
      runtime={runtime}
      editor={editor}
      title="Plan"
      zoom={100}
      open
      close={vi.fn()}
      naming={false}
      closeNaming={vi.fn()}
    />,
  );
  expect(button("Make a copy").getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button("Make a copy"));
  expect(copyDocument).toHaveBeenCalledTimes(1);
  runtime.stored = undefined;
  first.rerender(
    <VersionHistory
      runtime={runtime}
      editor={editor}
      title="Plan"
      zoom={100}
      open
      close={vi.fn()}
      naming={false}
      closeNaming={vi.fn()}
    />,
  );
  expect(screen.queryByRole("button", { name: "Make a copy" })).toBeNull();
});
