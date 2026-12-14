// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
// DOC-10 (sst-i5x): version history as the `/docs/d/[ref]/history` page.
import { Editor, getSchema, type JSONContent } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { VersionHistory } from "../src/apps/docs/components/version-history";
import { baseExtensions, editorExtensions } from "../src/apps/docs/editor/extensions";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { type DocumentVersion, DocumentVersionStore } from "../src/apps/docs/lib/model/versions";

const resource = "https://pod.example/docs/plan.ttl";
const webId = "https://pod.example/profile#me";
const named: DocumentVersion = {
  url: `${resource}/one.ttl`,
  snapshot: `${resource}/one.bin`,
  created: "2026-11-10T10:00:00Z",
  name: "First draft",
  kind: "named",
  creator: webId,
};
const later: DocumentVersion = { ...named, url: `${resource}/two.ttl`, name: "Second draft" };
const json = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
let runtime: DocumentPersistence;
let editor: Editor;
function snapshot(text: string) {
  return prosemirrorJSONToYDoc(getSchema(baseExtensions(fetch)), json(text));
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
  const doc = snapshot("Live content");
  editor = new Editor({ extensions: editorExtensions(doc, fetch) });
  runtime = {
    doc,
    stored: { url: resource, data: { instanceId: "plan" } },
    readOnly: false,
    online: true,
    session: { webId, storageUrl: "https://pod.example/", displayName: "Alice", fetch: vi.fn() },
    flush: vi.fn().mockResolvedValue(undefined),
  } as unknown as DocumentPersistence;
  vi.spyOn(DocumentVersionStore.prototype, "list").mockResolvedValue([named, later]);
  vi.spyOn(DocumentVersionStore.prototype, "load").mockImplementation(async (version) =>
    snapshot(version.name ?? "Autosaved"),
  );
});
afterEach(() => {
  cleanup();
  editor.destroy();
  runtime.doc.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const button = (name: string | RegExp) => screen.getByRole("button", { name });

function Page({
  initialVersion,
  onSelect,
  nameVersion,
  routed = true,
}: {
  initialVersion?: string;
  onSelect?: (url: string | undefined) => void;
  nameVersion?: () => void;
  routed?: boolean;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen((value) => !value)}>
        Toggle
      </button>
      <VersionHistory
        runtime={runtime}
        editor={editor}
        title="Plan"
        zoom={100}
        open={open}
        close={() => setOpen(false)}
        naming={false}
        closeNaming={() => {}}
        routed={routed}
        pageHref={`/docs/d/ref/history`}
        initialVersion={initialVersion}
        onSelect={onSelect}
        nameVersion={nameVersion}
      />
    </>
  );
}

it("renders as a page: no page link, a document back button and the version from the address", async () => {
  const onSelect = vi.fn();
  render(<Page initialVersion={later.url} onSelect={onSelect} />);
  const preview = await screen.findByRole("textbox", { name: "Version preview" });
  expect(preview.textContent).toBe("Second draft");
  expect(onSelect).toHaveBeenLastCalledWith(later.url);
  expect(button(/Second draft/).getAttribute("aria-current")).toBe("true");
  expect(screen.queryByRole("link", { name: /as a page/ })).toBeNull();
  expect(button("Back to document")).toBeTruthy();
  expect(document.querySelector(".docs-version-history")?.getAttribute("data-routed")).toBe("true");
  // Browsing reports each selection, including the current version, so the address follows.
  fireEvent.click(button(/First draft/));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Version preview" }).textContent).toBe(
      "First draft",
    ),
  );
  expect(onSelect).toHaveBeenLastCalledWith(named.url);
  fireEvent.click(button("Current version"));
  expect(onSelect).toHaveBeenLastCalledWith(undefined);
  // The address's version is selected once: reopening does not reselect it.
  fireEvent.click(button("Toggle"));
  fireEvent.click(button("Toggle"));
  await screen.findByRole("heading", { name: "Version history" });
  expect(button("Current version").getAttribute("aria-current")).toBe("true");
});

it("ignores an address version that is not in the list", async () => {
  render(<Page initialVersion={`${resource}/gone.ttl`} />);
  await screen.findByRole("button", { name: /First draft/ });
  expect(button("Current version").getAttribute("aria-current")).toBe("true");
  expect(screen.queryByRole("textbox", { name: "Version preview" })).toBeNull();
});

it("links the panel to the history page and names the current version from the pane", async () => {
  const nameVersion = vi.fn();
  render(<Page routed={false} nameVersion={nameVersion} />);
  await screen.findByRole("button", { name: /First draft/ });
  const link = screen.getByRole("link", { name: "Open version history as a page" });
  expect(link.getAttribute("href")).toBe("/docs/d/ref/history");
  expect(button("Back to editing")).toBeTruthy();
  expect(document.querySelector(".docs-version-history")?.hasAttribute("data-routed")).toBe(false);
  fireEvent.click(button("Name current version"));
  expect(nameVersion).toHaveBeenCalledOnce();
});

it("keeps naming unavailable from the pane for a view-only document", async () => {
  const nameVersion = vi.fn();
  runtime.readOnly = true;
  render(<Page nameVersion={nameVersion} />);
  await screen.findByRole("button", { name: /First draft/ });
  const action = button(/Name current version/);
  expect(action.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(action);
  expect(nameVersion).not.toHaveBeenCalled();
});
