// @vitest-environment jsdom
// AUTHORED-BY Codex
import { TooltipProvider } from "@jeswr/suite-ui";
import { act, createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { TitleConflictError } from "../src/apps/docs/lib/model";
import type { PodSession } from "../src/lib/session/pod-session";

const mocks = vi.hoisted(() => ({ runtime: null as DocumentPersistence | null }));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/docs/d/test",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/apps/docs/hooks/use-document", () => ({
  useDocument: () => ({ runtime: mocks.runtime, error: null, recover: vi.fn() }),
}));
// Keep this focused on the SSR output; editor creation itself only runs after hydration.
vi.mock("@tiptap/react", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useEditor: () => null,
}));

import { DocsSidebar } from "../src/apps/docs/components/common";
import { DocumentEditor } from "../src/apps/docs/components/document-editor";
import { ModifiedTime } from "../src/apps/docs/components/modified-time";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("hydrates the Docs editor across a minute boundary without changing its initial text", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  window.matchMedia = globalThis.matchMedia;
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-26T12:00:59Z"));
  const doc = new Doc();
  const session = {
    displayName: "Alice",
    webId: "https://pod.test/profile#me",
    storageUrl: "https://pod.test/",
    fetch: vi.fn(),
  } as unknown as PodSession;
  mocks.runtime = {
    doc,
    session,
    state: "saved",
    localState: "saved",
    online: true,
    lastSaved: Date.parse("2026-10-26T12:00:00Z"),
    title: "Plan",
    readOnly: false,
    flush: vi.fn(),
  } as unknown as DocumentPersistence;
  const tree = createElement(
    TooltipProvider,
    null,
    createElement(DocumentEditor, { session, resource: undefined }),
  );
  const html = renderToString(tree);
  now.mockReturnValue(Date.parse("2026-10-26T12:01:01Z"));
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  const errors: unknown[] = [];
  const root = hydrateRoot(host, tree, { onRecoverableError: (error) => errors.push(error) });
  try {
    await act(async () => {});
    expect(errors).toEqual([]);
    expect(host.textContent).toContain("Saved to your pod · 1 min ago");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    doc.destroy();
  }
});

it("puts an icon beside every place in the sidebar", () => {
  const host = document.createElement("div");
  host.innerHTML = renderToString(createElement(DocsSidebar));
  const links = Array.from(host.querySelectorAll("nav a"));
  expect(links).toHaveLength(5);
  for (const link of links)
    expect(link.querySelector("svg")?.getAttribute("aria-hidden"), link.textContent ?? "").toBe(
      "true",
    );
});
it("renders a working Docs Trash link to Drive's unfiltered trash route", () => {
  const host = document.createElement("div");
  host.innerHTML = renderToString(createElement(DocsSidebar));
  const link = Array.from(host.querySelectorAll("a")).find((link) => link.textContent === "Trash");
  expect(link?.getAttribute("href")).toBe("/drive/trash");
});
it.each([
  ["saved", "Saved on this device"],
  ["saving", "Saving on this device…"],
  ["retrying", "Not saved. Trying again on this device"],
  ["failed", "Couldn't save on this device"],
])("round27 offline and trash banners report the actual local %s state", (localState, message) => {
  const doc = new Doc();
  const session = {
    displayName: "Alice",
    webId: "https://pod.test/profile#me",
    storageUrl: "https://pod.test/",
    fetch: vi.fn(),
  } as unknown as PodSession;
  mocks.runtime = {
    doc,
    session,
    state: "retrying",
    localState,
    online: false,
    trashed: true,
    lastSaved: Date.now(),
    title: "Plan",
    readOnly: false,
  } as unknown as DocumentPersistence;
  try {
    const html = renderToString(
      createElement(
        TooltipProvider,
        null,
        createElement(DocumentEditor, { session, resource: undefined }),
      ),
    );
    const host = document.createElement("div");
    host.innerHTML = html;
    expect(host.textContent).toContain(`Moved to trash. ${message}`);
    expect(host.textContent).toContain(`Offline. ${message}`);
    expect(html).not.toContain("Saved to your pod");
    if (localState !== "saved") expect(host.textContent).not.toContain("Saved on this device");
  } finally {
    doc.destroy();
    mocks.runtime = null;
  }
});
it.each([
  ["saved", "Saved on this device"],
  ["saving", "Saving on this device…"],
  ["retrying", "Not saved. Trying again on this device"],
  ["failed", "Couldn't save on this device"],
])("round27 save-error and title-conflict dialogs report the local %s state", async (localState, message) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  window.matchMedia = globalThis.matchMedia;
  const doc = new Doc();
  const session = {
    displayName: "Alice",
    webId: "https://pod.test/profile#me",
    storageUrl: "https://pod.test/",
    fetch: vi.fn(),
  } as unknown as PodSession;
  mocks.runtime = {
    doc,
    session,
    state: "failed",
    localState,
    online: true,
    lastSaved: Date.now(),
    title: "Plan",
    readOnly: false,
  } as unknown as DocumentPersistence;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () =>
    root.render(
      createElement(
        TooltipProvider,
        null,
        createElement(DocumentEditor, { session, resource: undefined }),
      ),
    );
  try {
    await act(async () => render());
    const why = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Why?",
    );
    expect(why).toBeDefined();
    await act(async () => why?.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(message);
    await act(async () => root.render(null));
    mocks.runtime.conflict = new TitleConflictError(
      "https://pod.test/docs/plan.ttl",
      "Mine",
      "Theirs",
    );
    await act(async () => render());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      `Choose the title to keep. ${message}.`,
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    doc.destroy();
    mocks.runtime = null;
  }
});
it("offers copy recovery and keeps a retry available if saving fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  window.matchMedia = globalThis.matchMedia;
  const doc = new Doc();
  const session = { displayName: "Alice" } as PodSession;
  const resolveAccessConflict = vi.fn().mockRejectedValueOnce(new Error("offline"));
  mocks.runtime = {
    doc,
    session,
    title: "Private draft",
    readOnly: true,
    online: true,
    accessConflict: { url: "https://pod.test/docs/plan.ttl" },
    resolveAccessConflict,
  } as unknown as DocumentPersistence;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(createElement(DocumentEditor, { session, resource: undefined })),
    );
    const copy = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Save your changes as a copy",
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Private draft");
    await act(async () => copy?.click());
    expect(resolveAccessConflict).toHaveBeenCalledWith(true);
    expect(host.textContent).toContain("still on this device");
    expect(copy?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    doc.destroy();
    mocks.runtime = null;
  }
});
it("links the separate copy containing edits from a retired log", () => {
  const doc = new Doc();
  const session = {
    displayName: "Alice",
    webId: "https://pod.test/profile#me",
    storageUrl: "https://pod.test/",
    fetch: vi.fn(),
  } as unknown as PodSession;
  mocks.runtime = {
    doc,
    session,
    state: "saved",
    online: true,
    lastSaved: Date.now(),
    title: "Plan",
    recoveredCopy: "https://pod.test/docs/recovered.ttl",
  } as unknown as DocumentPersistence;
  try {
    const host = document.createElement("div");
    host.innerHTML = renderToString(
      createElement(DocumentEditor, { session, resource: undefined }),
    );
    const link = [...host.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === "a separate copy",
    );
    expect(link?.getAttribute("href")).toMatch(/^\/docs\/d\//);
    expect(host.textContent).toContain("Your pending edits were saved");
  } finally {
    doc.destroy();
    mocks.runtime = null;
  }
});
it("keeps the document non-editable with visible Syncing feedback while opening", () => {
  mocks.runtime = null;
  const html = renderToString(
    createElement(DocumentEditor, { session: {} as PodSession, resource: undefined }),
  );
  expect(html).toContain("Syncing…");
  expect(html).not.toContain('contenteditable="true"');
  expect(html).not.toContain('aria-label="Document title"');
});
it("hydrates list timestamps independently of browser clocks and locale formatting", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const value = "2026-10-26T12:00:00Z";
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-26T12:00:59Z"));
  const locale = vi.spyOn(Date.prototype, "toLocaleString").mockImplementation(() => {
    throw new Error("locale-dependent render");
  });
  const tree = createElement(ModifiedTime, { value });
  const host = document.createElement("div");
  host.innerHTML = renderToString(tree);
  expect(host.querySelector("time")?.textContent).toBe(value);
  expect(now).not.toHaveBeenCalled();
  now.mockReturnValue(Date.parse("2026-10-26T12:01:01Z"));
  const errors: unknown[] = [];
  const root = hydrateRoot(host, tree, { onRecoverableError: (error) => errors.push(error) });
  try {
    await act(async () => {});
    expect(errors).toEqual([]);
    expect(locale).not.toHaveBeenCalled();
    expect(host.querySelector("time")?.textContent).toBe("1 min ago");
    expect(host.querySelector("time")?.title).toBe(value);
    await act(async () => root.render(createElement(ModifiedTime, { value: undefined })));
    expect(host.textContent).toBe("Date unknown");
  } finally {
    await act(async () => root.unmount());
  }
});
// Shared documents are read as any visitor would, so an editor saw only "View only. Ask the owner".
it.each([
  ["https://dana.test/docs/plan.ttl", true, "If its owner made you an editor", true],
  ["https://dana.test/docs/plan.ttl", false, "Ask its owner if you need to edit", false],
  ["https://pod.test/pod-docs/plan.ttl", true, "older version of Docs", false],
])("says why %s is view only (account can be sent: %s)", (url, grant, words, offers) => {
  const doc = new Doc();
  const grantResource = vi.fn();
  const session = {
    mode: "solid",
    displayName: "Alice",
    webId: "https://pod.test/profile#me",
    storageUrl: "https://pod.test/",
    fetch: vi.fn(),
    ...(grant ? { grantResource } : {}),
  } as unknown as PodSession;
  mocks.runtime = {
    doc,
    session,
    state: "saved",
    localState: "saved",
    online: true,
    lastSaved: Date.now(),
    title: "Plan",
    readOnly: true,
    stored: { url, data: { title: "Plan", body: "" }, readOnly: true },
  } as unknown as DocumentPersistence;
  try {
    const host = document.createElement("div");
    host.innerHTML = renderToString(
      createElement(
        TooltipProvider,
        null,
        createElement(DocumentEditor, { session, resource: url }),
      ),
    );
    const notice = host.querySelector(".docs-view-only");
    expect(notice?.textContent).toContain(words);
    const buttons = [...(notice?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
    expect(buttons).toEqual([...(offers ? ["Open with your account"] : []), "Make a copy"]);
    expect(grantResource).not.toHaveBeenCalled();
  } finally {
    doc.destroy();
  }
});
