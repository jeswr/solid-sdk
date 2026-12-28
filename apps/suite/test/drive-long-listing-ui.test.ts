// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { h, key, mount } from "./drive-ui-dom";

vi.mock("../src/apps/drive/lib/client/client", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/client/client")>()),
  createSolidDriveClient: () => ({ list: vi.fn(async () => []), stat: vi.fn() }),
}));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: vi.fn(async () => []),
  ensureTypeRegistrations: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ ref: "" }),
  usePathname: () => "/drive/my",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { FileBrowser } from "../src/apps/drive/components/file-browser";
import * as menus from "../src/apps/drive/components/item-menu";
import { DriveProvider } from "../src/apps/drive/state/drive-context";
import { DriveUiProvider } from "../src/apps/drive/state/ui";

const ROOT = "https://pod.example/alice/";
const session: PodSession = {
  mode: "demo",
  webId: `${ROOT}profile/card#me`,
  storageUrl: ROOT,
  displayName: "Alice",
  fetch: vi.fn(),
  subscribe: () => () => {},
  reset: vi.fn(),
};
const items = Array.from({ length: 250 }, (_, n) => {
  const name = `file-${String(n).padStart(4, "0")}.txt`;
  return { url: `${ROOT}drive/${name}`, name, kind: "file" as const };
});
const listing = h(DriveProvider, {
  session,
  children: h(
    DriveUiProvider,
    null,
    h(FileBrowser, {
      title: "Long",
      items,
      columns: ["modified"],
      empty: { title: "Empty", icon: null },
    }),
  ),
});
const prefsKey = `suite.drive.prefs.${session.webId}`;

const ends = new Set<() => void>();
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      seen: () => void;
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        this.seen = () => callback([{ isIntersecting: true }]);
      }
      observe(target: Element) {
        if (target.classList.contains("drv-next-rows")) ends.add(this.seen);
      }
      unobserve() {}
      disconnect() {
        ends.delete(this.seen);
      }
    },
  );
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
  vi.restoreAllMocks();
});

it.each(["list", "grid"])("only creates actions for the opened %s menu", async (view) => {
  localStorage.setItem(prefsKey, JSON.stringify({ view }));
  const make = vi.spyOn(menus, "useItemMenu");
  const page = await mount(listing);
  expect(page.host.querySelectorAll("[data-url]")).toHaveLength(200);
  expect(make).not.toHaveBeenCalled();
  const first = page.host.querySelector<HTMLElement>("[data-url]") as HTMLElement;
  const second = page.host.querySelectorAll<HTMLElement>("[data-url]")[1] as HTMLElement;
  const check = async (target: HTMLElement) => {
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
    expect(make).toHaveBeenCalled();
    for (const [, targets] of make.mock.calls)
      expect(targets.map((item) => item.url)).toEqual([target.dataset.url]);
    await key(document.querySelector('[role="menu"]') as HTMLElement, "Escape");
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
    make.mockClear();
  };
  await key(first, "F10", true);
  await check(first);
  const more = page.host.querySelectorAll<HTMLElement>(".drv-more")[1] as HTMLElement;
  expect(more.getAttribute("aria-label")).toBe(
    `More actions for ${second.dataset.url?.split("/").pop()}`,
  );
  await key(more, "Enter");
  await check(second);
  await act(async () => {
    for (const seen of ends) seen();
  });
  expect(page.host.querySelectorAll("[data-url]")).toHaveLength(250);
  expect(make).not.toHaveBeenCalled();
  await page.unmount();
}, 60000);

// Every row used to be drawn at once, so each key press in a folder of thousands was slow.
it.each([
  "list",
  "grid",
])("a long %s starts with some rows and adds more as it scrolls", async (view) => {
  localStorage.setItem(prefsKey, JSON.stringify({ view }));
  const page = await mount(listing);
  const rows = () => page.host.querySelectorAll("[data-url]").length;
  await vi.waitFor(() => expect(rows()).toBe(200));
  if (view === "list")
    expect(page.host.querySelector("table")?.getAttribute("aria-rowcount")).toBe("251");
  expect(ends.size).toBe(1);
  await act(async () => {
    for (const seen of [...ends]) seen();
  });
  expect(rows()).toBe(250);
  await page.unmount();
}, 60_000);

it("the End key reaches the last item of a long listing, and Select all takes every one", async () => {
  const page = await mount(listing);
  const first = page.host.querySelector<HTMLElement>("[data-url]");
  const press = (key: string, init = {}) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
      );
    });
  await act(async () => first?.focus());
  await press("a", { ctrlKey: true });
  expect(page.host.textContent).toContain("250 selected");
  expect(page.host.querySelectorAll("[data-url]")).toHaveLength(200);
  await press("End");
  await vi.waitFor(() =>
    expect((document.activeElement as HTMLElement).dataset.url).toBe(items.at(-1)?.url),
  );
  expect(ends.size).toBe(0);
  await page.unmount();
}, 60_000);
