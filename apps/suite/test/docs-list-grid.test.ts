// @vitest-environment jsdom
// AUTHORED-BY Claude Fable 5.2
import { TooltipProvider } from "@jeswr/suite-ui";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentList } from "../src/apps/docs/components/document-list";
import { THUMBNAIL_CHARACTERS, thumbnailLines } from "../src/apps/docs/lib/convert/thumbnail";
import type { DocumentEntry } from "../src/apps/docs/lib/model";
import type { PodSession } from "../src/lib/session/pod-session";

const state = vi.hoisted(() => ({
  store: { list: vi.fn(), read: vi.fn(), save: vi.fn() },
  params: new URLSearchParams(),
  router: { push: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => state.router,
  useSearchParams: () => state.params,
}));
vi.mock("../src/apps/docs/hooks/use-docs-store", () => ({ useDocsStore: () => state.store }));
vi.mock("../src/apps/docs/editor/drafts", () => ({ listLocalDrafts: async () => [] }));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children, actions }: { children: ReactNode; actions: ReactNode }) =>
    createElement("div", null, actions, children),
}));
vi.mock("@/components/templates/template-picker", () => ({ TemplateLauncher: () => null }));

const session = {
  webId: "https://pod.test/profile#me",
  storageUrl: "https://pod.test/",
  fetch: vi.fn(),
} as unknown as PodSession;
const entry = (name: string, extra: Partial<DocumentEntry> = {}): DocumentEntry => ({
  url: `https://pod.test/docs/${name.toLowerCase()}.ttl`,
  name: `${name.toLowerCase()}.ttl`,
  title: name,
  isContainer: false,
  legacy: false,
  readOnly: false,
  modified: "2026-11-10T10:00:00Z",
  ...extra,
});
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
async function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(createElement(TooltipProvider, null, createElement(DocumentList, { session }))),
  );
}
const button = (label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) as HTMLButtonElement;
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
  state.store.list.mockReset();
  state.store.read.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("switches between list and grid, remembers the choice and renders text-only thumbnails", async () => {
  state.store.list.mockResolvedValue([
    entry("Plan"),
    entry("", { url: "https://pod.test/docs/untitled.ttl", legacy: true }),
    entry("Notes", { url: "https://pod.test/docs/notes.ttl" }),
    entry("Gone", { url: "https://pod.test/docs/gone.ttl" }),
    entry("Broken", { url: "https://pod.test/docs/broken.ttl" }),
  ]);
  state.store.read.mockImplementation(async (url: string) => {
    if (url.endsWith("gone.ttl")) return undefined;
    if (url.endsWith("broken.ttl")) throw new Error("403");
    if (url.endsWith("notes.ttl"))
      return { data: { body: "# Heading\n\nText", format: "text/markdown" } };
    return {
      data: {
        body: '<h1>Title</h1><p>Hello <strong>world</strong><img src="https://evil.example/x.png" onerror="alert(1)"></p><script>alert(2)</script><p><a href="javascript:alert(3)">link</a></p>',
        format: "text/html",
      },
    };
  });
  localStorage.setItem("suite.docs.starred", JSON.stringify(["https://pod.test/docs/plan.ttl"]));
  await mount();
  await vi.waitFor(() => expect(host.querySelector("table.docs-table")).not.toBeNull());
  expect(button("List view").getAttribute("aria-pressed")).toBe("true");
  expect(state.store.read).not.toHaveBeenCalled();
  await act(async () => button("Grid view").click());
  expect(localStorage.getItem("suite.docs.view")).toBe("grid");
  expect(button("Grid view").getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector("table.docs-table")).toBeNull();
  const cards = host.querySelectorAll(".docs-grid > .docs-card");
  expect(cards).toHaveLength(5);
  await vi.waitFor(() =>
    expect(host.querySelectorAll('.docs-card-thumbnail[data-state="ready"]')).toHaveLength(5),
  );
  const plan = Array.from(cards).find((card) => card.textContent?.includes("Plan")) as Element;
  const thumbnail = plan.querySelector(".docs-card-thumbnail") as HTMLElement;
  expect(Array.from(thumbnail.querySelectorAll("p")).map((p) => p.textContent)).toEqual([
    "Title",
    "Hello world",
    "link",
  ]);
  expect(thumbnail.querySelector("img,script,a,strong")).toBeNull();
  expect(thumbnail.getAttribute("aria-hidden")).toBe("true");
  expect(plan.querySelector("a")?.getAttribute("href")).toContain("/docs/d/");
  expect(plan.querySelector('[aria-label="Starred"]')).not.toBeNull();
  expect(host.textContent).toContain("Untitled document");
  expect(host.textContent).toContain("Older location");
  expect(host.textContent).toContain("# Heading");
  // The same row actions are available on a card.
  expect(button("Actions for Plan")).not.toBeNull();
  await act(async () => root.unmount());
  await mount();
  await vi.waitFor(() => expect(host.querySelector(".docs-grid")).not.toBeNull());
  await act(async () => button("List view").click());
  expect(host.querySelector("table.docs-table")).not.toBeNull();
  expect(localStorage.getItem("suite.docs.view")).toBe("list");
});

it("limits concurrent thumbnail reads, ignores late results and survives blocked storage", async () => {
  const names = ["A", "B", "C", "D", "E", "F"];
  state.store.list.mockResolvedValue(names.map((name) => entry(name)));
  const pending: ((value: unknown) => void)[] = [];
  state.store.read.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  await mount();
  await vi.waitFor(() => expect(host.querySelector("table.docs-table")).not.toBeNull());
  await act(async () => button("Grid view").click());
  expect(host.querySelector(".docs-grid")).not.toBeNull();
  await vi.waitFor(() => expect(state.store.read).toHaveBeenCalledTimes(4));
  await act(async () => {
    pending[0]?.({ data: { body: "<p>First</p>", format: "text/html" } });
  });
  await vi.waitFor(() => expect(state.store.read).toHaveBeenCalledTimes(5));
  expect(host.querySelectorAll('.docs-card-thumbnail[data-state="loading"]')).toHaveLength(5);
  await act(async () => root.unmount());
  await act(async () => {
    for (const resolve of pending.splice(0)) resolve(undefined);
  });
  await vi.waitFor(() => expect(state.store.read).toHaveBeenCalledTimes(6));
  await act(async () => {
    for (const resolve of pending.splice(0)) resolve(undefined);
  });
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  state.store.list.mockResolvedValue([entry("A")]);
  await mount();
  await vi.waitFor(() => expect(host.querySelector("table.docs-table")).not.toBeNull());
  await act(async () => window.dispatchEvent(new Event("storage")));
  expect(button("List view").getAttribute("aria-pressed")).toBe("true");
});

it("reduces bodies to at most 400 characters of plain text lines", () => {
  expect(THUMBNAIL_CHARACTERS).toBe(400);
  expect(
    thumbnailLines(
      "<p>One</p><ul><li>Two<br>Three</li></ul><table><tr><td>a</td><td>b</td></tr></table>",
    ),
  ).toEqual(["One", "Two", "Three", "ab"]);
  expect(thumbnailLines("<p>  spaced \n  out  </p><p></p>")).toEqual(["spaced out"]);
  expect(
    thumbnailLines('<p onclick="x()">Safe<iframe src="https://evil.example"></iframe></p>'),
  ).toEqual(["Safe"]);
  const long = thumbnailLines(`<p>${"word ".repeat(200)}</p><p>never shown</p>`);
  expect(long).toHaveLength(1);
  expect(Array.from(long[0] as string).length).toBeLessThanOrEqual(401);
  expect(long[0]?.endsWith("…")).toBe(true);
  expect(thumbnailLines("<p>abcde</p><p>fghij</p><p>k</p>", "text/html", 10)).toEqual([
    "abcde",
    "fghij",
  ]);
  expect(thumbnailLines("<p>abcde</p><p>fghijk</p>", "text/html", 8)).toEqual(["abcde", "fgh…"]);
  expect(thumbnailLines("line one\n\n<b>raw</b> 😀😀", "text/markdown", 14)).toEqual([
    "line one",
    "<b>raw…",
  ]);
  expect(thumbnailLines("")).toEqual([]);
});
