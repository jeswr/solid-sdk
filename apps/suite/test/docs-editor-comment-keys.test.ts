// @vitest-environment jsdom
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { TooltipProvider } from "@jeswr/suite-ui";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import type { PodSession } from "../src/lib/session/pod-session";

const mocks = vi.hoisted(() => ({ runtime: null as DocumentPersistence | null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/docs/d/ref",
}));
vi.mock("../src/apps/docs/hooks/use-document", () => ({
  useDocument: () => ({ runtime: mocks.runtime, error: null, recover: vi.fn() }),
}));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({
    children,
    context,
    actions,
    sidebar,
  }: {
    children: ReactNode;
    context: ReactNode;
    actions: ReactNode;
    sidebar: ReactNode;
  }) => createElement("div", null, context, actions, sidebar, children),
}));

import { DocumentEditor } from "../src/apps/docs/components/document-editor";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function mount(storedUrl?: string) {
  const session = {
    displayName: "Alice",
    webId: "https://pod.test/profile#me",
    storageUrl: "https://pod.test/",
    fetch: vi.fn(async () => new Response(null, { status: 404 })),
    subscribe: () => () => {},
  } as unknown as PodSession;
  const doc = new Doc();
  mocks.runtime = {
    doc,
    session,
    title: "Plan",
    state: "saved",
    localState: "saved",
    online: true,
    lastSaved: Date.now(),
    readOnly: false,
    capture: vi.fn(),
    flush: vi.fn(),
    change: vi.fn(),
    draw: vi.fn(),
    forceSave: vi.fn(),
    ...(storedUrl ? { stored: { url: storedUrl } } : {}),
  } as unknown as DocumentPersistence;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        TooltipProvider,
        null,
        createElement(DocumentEditor, { session, resource: undefined }),
      ),
    ),
  );
  const body = await vi.waitFor(() => {
    const body = host.querySelector<HTMLElement>('[aria-label="Document body"]');
    expect(body).not.toBeNull();
    return body as HTMLElement;
  });
  return {
    host,
    body,
    async close() {
      await act(async () => root.unmount());
      doc.destroy();
    },
  };
}
const pane = () => document.querySelector('aside[aria-label="Comments"]');
async function press(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

it("toggles the comments pane with ] only when focus is outside editable text", async () => {
  const view = await mount("https://pod.test/docs/plan.ttl");
  try {
    expect((await press(view.body, { key: "]" })).defaultPrevented).toBe(false);
    expect(pane()).toBeNull();
    const title = view.host.querySelector('[aria-label="Document title"]') as HTMLElement;
    await press(title, { key: "]" });
    expect(pane()).toBeNull();
    expect((await press(document.body, { key: "]", ctrlKey: true })).defaultPrevented).toBe(false);
    expect((await press(document.body, { key: "]" })).defaultPrevented).toBe(true);
    expect(pane()).not.toBeNull();
    await press(document.body, { key: "]" });
    expect(pane()).toBeNull();
  } finally {
    await view.close();
  }
});

it("claims Mod+Alt+N and Mod+Alt+P for comment navigation and leaves the header quiet", async () => {
  const view = await mount("https://pod.test/docs/plan.ttl");
  try {
    for (const code of ["KeyN", "KeyP"]) {
      const event = await press(view.body, { code, key: "x", ctrlKey: true, altKey: true });
      expect(event.defaultPrevented).toBe(true);
    }
    expect((await press(view.body, { code: "KeyN", key: "n" })).defaultPrevented).toBe(false);
    expect(view.host.querySelector(".docs-collab")).toBeNull();
    expect(view.host.querySelector(".docs-save")?.getAttribute("title")).toContain(
      "Other people's changes appear within a few seconds",
    );
  } finally {
    await view.close();
  }
});

it("hides the collaboration chip for an unsaved draft", async () => {
  const view = await mount();
  try {
    expect(view.host.querySelector(".docs-collab")).toBeNull();
  } finally {
    await view.close();
  }
});

it("leaves ], [ and Mod+Alt+N/P to an open dialog or menu and to handled keys (L8)", async () => {
  const view = await mount("https://pod.test/docs/plan.ttl");
  try {
    for (const role of ["dialog", "menu"]) {
      const overlay = document.createElement("div");
      overlay.setAttribute("role", role);
      const control = document.createElement("button");
      overlay.append(control);
      document.body.append(overlay);
      expect((await press(control, { key: "]" })).defaultPrevented).toBe(false);
      expect(pane()).toBeNull();
      expect((await press(control, { key: "[" })).defaultPrevented).toBe(false);
      const step = await press(control, { code: "KeyN", key: "x", ctrlKey: true, altKey: true });
      expect(step.defaultPrevented).toBe(false);
      overlay.remove();
    }
    // A key some other handler already claimed is not acted on again.
    const handled = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "]" });
    handled.preventDefault();
    await act(async () => {
      document.body.dispatchEvent(handled);
    });
    expect(pane()).toBeNull();
    // Outside any overlay the shortcut still works.
    expect((await press(document.body, { key: "]" })).defaultPrevented).toBe(true);
    expect(pane()).not.toBeNull();
  } finally {
    await view.close();
  }
});
