// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { TooltipProvider } from "@jeswr/suite-ui";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentList } from "../src/apps/docs/components/document-list";
import { returnToList } from "../src/apps/docs/hooks/use-list-place";
import { sharingSaved } from "../src/apps/docs/hooks/use-shared-label";
import type { DocumentEntry } from "../src/apps/docs/lib/model";
import { applyToDocuments } from "../src/apps/drive/lib/documents/folder-sharing";
import type * as Adapter from "../src/apps/drive/lib/sharing/adapter";
import {
  closePlacement,
  currentPlacement,
  offerPlacement,
} from "../src/apps/drive/state/placement-offers";
import { sharePlacement } from "../src/apps/drive/state/share-placement";
import type { PodSession } from "../src/lib/session/pod-session";

const state = vi.hoisted(() => ({
  store: { list: vi.fn(), read: vi.fn(), save: vi.fn() },
  params: new URLSearchParams(),
  router: { push: vi.fn() },
  sharing: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => state.router,
  useSearchParams: () => state.params,
}));
vi.mock("../src/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<typeof Adapter>()),
  loadSharing: state.sharing,
}));
vi.mock("../src/apps/drive/lib/documents/folder-sharing", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/documents/folder-sharing")>()),
  applyToDocuments: vi.fn(),
}));
vi.mock("../src/apps/docs/hooks/use-docs-store", () => ({ useDocsStore: () => state.store }));
vi.mock("../src/apps/docs/editor/drafts", () => ({ listLocalDrafts: async () => [] }));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children }: { children: ReactNode }) =>
    createElement("div", { className: "suite-main" }, children),
}));

const URLS = Array.from({ length: 12 }, (_, index) => `https://pod.test/docs/d${index}.ttl`);
const entries = URLS.map(
  (url, index) =>
    ({
      url,
      name: url.split("/").at(-1),
      title: `Document ${index}`,
      isContainer: false,
      legacy: false,
      readOnly: false,
      modified: "2026-11-10T10:00:00Z",
    }) as DocumentEntry,
);
const sharedTo = (people: number, link = "none") => ({
  contentsDiffer: false,
  state: {
    link,
    people: Array.from({ length: people }, (_, i) => ({ webId: `https://p${i}.test/#me` })),
  },
});
let session: PodSession;
let root: ReturnType<typeof createRoot>;
const render = () =>
  act(async () =>
    root.render(createElement(TooltipProvider, null, createElement(DocumentList, { session }))),
  );
const cells = () =>
  [...document.querySelectorAll(".docs-table tbody .docs-shared")].map((cell) => cell.textContent);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  // Answers are kept for each transport, so every test has its own.
  session = {
    webId: "https://pod.test/profile#me",
    storageUrl: "https://pod.test/",
    fetch: async () => new Response(null, { status: 404 }),
  } as unknown as PodSession;
  state.store.list.mockReset().mockResolvedValue(entries);
  state.sharing.mockReset().mockResolvedValue(sharedTo(0));
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  const pending = currentPlacement(session);
  if (pending) closePlacement(pending);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const viewer = "https://viewer.test/#me";
const folder = "https://pod.test/drive/Family/";
const placed = {
  url: URLS[0] as string,
  name: "Document 0",
  app: "docs",
  identity: { instanceId: "original" },
  shortcut: `${folder}Plan.shortcut.ttl`,
} as const;

async function showOffer() {
  state.sharing.mockResolvedValueOnce({
    contentsDiffer: false,
    state: { link: "none", people: [{ webId: viewer, role: "viewer" }] },
  });
  await offerPlacement(session, folder, [placed]);
  await render();
  await vi.waitFor(() => expect(cells()).toEqual(URLS.map(() => "—")));
  const offer = currentPlacement(session);
  if (!offer) throw new Error("Expected a pending sharing offer");
  return offer;
}

it("refreshes just the affected Shared cell after confirming a folder offer", async () => {
  const offer = await showOffer();
  vi.mocked(applyToDocuments).mockImplementationOnce(async () => {
    state.sharing.mockResolvedValue(sharedTo(1));
    return { added: [placed], failed: [], remaining: [] };
  });
  state.sharing.mockClear();
  await act(async () => sharePlacement(session, offer, new Set([viewer]), false));
  await vi.waitFor(() => expect(cells()[0]).toBe("1 person"));
  expect(state.sharing).toHaveBeenCalledOnce();
  expect(state.sharing.mock.calls[0]?.[1]).toBe(placed.url);
});

it("renames the pending sharing notice and dialog with the saved document", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  await showOffer();
  const button = (text: string) => {
    const found = [...document.querySelectorAll("button")].find(
      (node) => node.getAttribute("aria-label") === text || node.textContent === text,
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  await vi.waitFor(() => button("Review sharing"), { timeout: 10000 });
  await act(async () => {
    button("Actions for Document 0").dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
    );
  });
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((node) => node.textContent === "Rename")
      ?.click(),
  );
  const input = await vi.waitFor(() => {
    const node = document.querySelector<HTMLInputElement>("#rename-title");
    if (!node) throw new Error("Rename dialog is not open");
    return node;
  });
  const title = "Family plan";
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const saved = { url: placed.url, data: { ...placed.identity, title } };
  state.store.read.mockResolvedValueOnce({ ...saved, data: { ...saved.data, title: placed.name } });
  state.store.save.mockResolvedValueOnce(saved);
  await act(async () => button("Save title").click());
  expect(button("Review sharing").closest('[role="status"]')?.textContent).toContain(title);
  await act(async () => button("Review sharing").click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(title);
});

it("says who each document is shared with in Drive's words, and reads it again once changed", async () => {
  const answers = [sharedTo(1), sharedTo(0, "viewer"), sharedTo(3)];
  state.sharing.mockImplementation(async (_session: unknown, url: string) => {
    const index = URLS.indexOf(url);
    if (index === 3) throw new Error("503");
    return answers[index] ?? sharedTo(0);
  });
  await render();
  // What couldn't be read is never shown as private.
  await vi.waitFor(() =>
    expect(cells().slice(0, 5)).toEqual(["1 person", "Link", "3 people", "Unknown", "—"]),
  );
  await vi.waitFor(() => expect(state.sharing).toHaveBeenCalledTimes(URLS.length));
  answers[0] = sharedTo(2);
  await act(async () => sharingSaved(session, URLS[0] as string));
  await vi.waitFor(() => expect(cells()[0]).toBe("2 people"));
  expect(state.sharing).toHaveBeenCalledTimes(URLS.length + 1);
});

it("reads access only once the list has loaded, a few documents at a time", async () => {
  let listed = (_: DocumentEntry[]) => {};
  state.store.list.mockReturnValue(
    new Promise<DocumentEntry[]>((resolve) => {
      listed = resolve;
    }),
  );
  let active = 0;
  let peak = 0;
  state.sharing.mockImplementation(async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active--;
    return sharedTo(1);
  });
  await render();
  expect(state.sharing).not.toHaveBeenCalled();
  await act(async () => listed(entries));
  await vi.waitFor(() => expect(cells()).toEqual(URLS.map(() => "1 person")));
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(4);
});

it("opens where it was left after Back or the editor's own way back, and at its top otherwise", async () => {
  history.replaceState(null, "", "/docs");
  const scroller = () => document.querySelector(".suite-main") as HTMLElement;
  const leave = async () => {
    await act(async () => {
      scroller().scrollTop = 420;
      scroller().dispatchEvent(new Event("scroll"));
    });
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement("div")));
  };
  await render();
  await leave();
  dispatchEvent(new PopStateEvent("popstate"));
  await render();
  await vi.waitFor(() => expect(scroller().scrollTop).toBe(420));
  await leave();
  returnToList();
  await render();
  await vi.waitFor(() => expect(scroller().scrollTop).toBe(420));
  await leave();
  await render();
  expect(scroller().scrollTop).toBe(0);
  // Someone who starts scrolling before the rows are there keeps their own place.
  await leave();
  let listed = (_: DocumentEntry[]) => {};
  state.store.list.mockReturnValue(new Promise((resolve) => (listed = resolve)));
  session = { ...session, webId: "https://pod.test/other#me" };
  returnToList();
  await render();
  scroller().dispatchEvent(new Event("wheel"));
  await act(async () => listed(entries));
  expect(scroller().scrollTop).toBe(0);
});
