// AUTHORED-BY Claude Opus 5.6
import { act, type ReactNode, useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { click, h, key, mount } from "../drive-ui-dom";
import { storage, webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let pathname = "/tasks/inbox";
let cache: TasksCache;
let phone = false;
let online = true;
let status = "ready";
let sharingAvailable = true;
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  useRouter: () => router,
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () =>
    status === "ready" ? { status, session: { webId, storageUrl: storage } } : { status },
}));
vi.mock("@/components/templates/template-picker", () => ({
  TemplatePicker: ({
    open,
    onOpenChange,
  }: {
    open: boolean;
    onOpenChange: (v: boolean) => void;
  }) => (open ? h("button", { onClick: () => onOpenChange(false) }, "Close templates") : null),
}));
vi.mock("../../src/apps/tasks/components/share-project", () => ({
  ShareProject: ({ onClose }: { onClose: () => void }) =>
    h("button", { onClick: onClose }, "Close sharing"),
}));
vi.mock("../../src/shell/sync/requires-online", () => ({
  useNeedsConnection: () => ({ disabled: !online }),
}));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    ...useSyncExternalStore(cache.subscribe, cache.getSnapshot),
    cache,
    webId,
    sharingAvailable,
  }),
}));

import { ViewTools } from "../../src/apps/tasks/components/view-tools";
import { encodeRef } from "../../src/lib/refs";

let project: StoredProject;
const media = new Set<() => void>();
beforeEach(async () => {
  phone = false;
  online = true;
  status = "ready";
  sharingAvailable = true;
  router.push.mockClear();
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return phone;
    },
    addEventListener: (_: string, listener: () => void) => media.add(listener),
    removeEventListener: (_: string, listener: () => void) => media.delete(listener),
  }));
  cache = (await frameCache()).cache;
  project = (await cache.createProject("Home")) as StoredProject;
  pathname = `/tasks/p/${encodeRef(project.url)}`;
});
const tools = () => h(ViewTools, { project, projectUrl: project.url }) as ReactNode;
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button")].find(
    (item) => item.getAttribute("aria-label") === name || item.textContent === name,
  );
const items = () =>
  [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].map((item) => item.textContent);
const item = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
    (item) => item.textContent === name,
  ) as HTMLElement;
async function openMenu() {
  const trigger = button("More options") as HTMLElement;
  await act(() => trigger.focus());
  await key(trigger, "Enter");
}

it("shows the layout and Share beside a project's heading, and the rest in the menu", async () => {
  await mount(h("main", null, tools()));
  expect(document.querySelector('[aria-label="Project layout"]')).toBeTruthy();
  await click(button("Share") as HTMLElement);
  await click(button("Close sharing") as HTMLElement);
  expect(button("Close sharing")).toBeUndefined();
  await openMenu();
  expect(items()).toEqual(["Show completed tasks", "New from template…"]);
  await click(item("Show completed tasks"));
  expect(JSON.parse(localStorage.getItem("suite.tasks.prefs") ?? "{}").showCompletedInProject).toBe(
    true,
  );
  await openMenu();
  await click(item("New from template…"));
  await click(button("Close templates") as HTMLElement);
  expect(button("Close templates")).toBeUndefined();
});

it("moves the layout and Share into the menu on a phone", async () => {
  const { render } = await mount(h("main", null, tools()));
  phone = true;
  await act(() => {
    for (const listener of media) listener();
  });
  expect(document.querySelector('[aria-label="Project layout"]')).toBeNull();
  expect(button("Share")).toBeUndefined();
  await openMenu();
  expect(items()).toEqual([
    "View as board",
    "Share…",
    "Show completed tasks",
    "New from template…",
  ]);
  await click(item("View as board"));
  expect(router.push).toHaveBeenLastCalledWith(`${pathname}/board`);
  await openMenu();
  await click(item("Share…"));
  expect(button("Close sharing")).toBeTruthy();
  pathname += "/board";
  sharingAvailable = false;
  await render(h("main", null, tools()));
  await openMenu();
  expect(items()).toEqual(["View as list", "Show completed tasks", "New from template…"]);
  await click(item("View as list"));
  expect(router.push).toHaveBeenLastCalledWith(pathname.replace("/board", ""));
});

it("disables what needs a connection or a session", async () => {
  phone = true;
  online = false;
  status = "loading";
  await mount(h("main", null, tools()));
  await openMenu();
  expect(item("Share…").getAttribute("aria-disabled")).toBe("true");
  expect(item("New from template…").getAttribute("aria-disabled")).toBe("true");
});

it("offers no project controls in a view of every project", async () => {
  pathname = "/tasks/today";
  await mount(h("main", null, h(ViewTools, { project: undefined, projectUrl: undefined })));
  expect(document.querySelector('[aria-label="Project layout"]')).toBeNull();
  expect(button("Sort: Default")).toBeTruthy();
  await key(document.body, "b");
  expect(router.push).not.toHaveBeenCalled();
  await openMenu();
  expect(items()).toEqual(["New from template…"]);
});
