// AUTHORED-BY Codex GPT-6.1-Sol
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { encodeRef } from "../../src/lib/refs";
import { act, h, key, mount } from "../drive-ui-dom";
import { webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let pathname = "/tasks/inbox";
let search = "";
let params: { ref?: string } = {};
const replace = vi.fn();
let cache: TasksCache;
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
  useParams: () => params,
  useRouter: () => ({ replace, push: vi.fn() }),
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: { webId } }),
}));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ actions, children }: { actions: ReactNode; children: ReactNode }) =>
    h("div", null, h("header", null, actions), h("main", null, children)),
}));
vi.mock("../../src/apps/tasks/components/sidebar", () => ({ TasksSidebar: () => null }));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  TasksProvider: ({ children }: { children: ReactNode }) => children,
  useTasks: () => ({ ...cache.getSnapshot(), cache, webId, inboxUrl: cache.inboxUrl }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Toaster: () => null,
}));

import { TasksApp } from "../../src/apps/tasks/components/tasks-app";
import { ViewToolsSlot } from "../../src/apps/tasks/components/view-tools";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  for (const name of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
    "DocumentFragment",
    "FormData",
  ] as const)
    vi.stubGlobal(name, window[name]);
  search = "";
  params = {};
  replace.mockClear();
  localStorage.clear();
  cache = (await frameCache()).cache;
});

it.each([
  "/tasks/completed",
  "/tasks/today",
  "/tasks/upcoming",
  "/tasks/l/bills",
])("shows view options on %s", async (path) => {
  pathname = path;
  const { host } = await mount(h(TasksApp, null, h(ViewToolsSlot)));
  expect(host.querySelector("main .tsk-sort")).not.toBeNull();
  // The top bar stays the shell's own, so phones do not give it a second row.
  expect(host.querySelector("header")?.textContent).toBe("");
});

it.each([
  "/tasks/inbox",
  "/tasks/p/aHR0cHM6Ly9hbGljZS5leGFtcGxlL2hvbWUudHRs",
])("keeps the saved sort control on %s", async (path) => {
  pathname = path;
  localStorage.setItem("suite.tasks.prefs", JSON.stringify({ sort: { [path]: "priority" } }));
  const { host } = await mount(h(TasksApp, null, h(ViewToolsSlot)));
  expect(host.querySelector(".tsk-sort")?.textContent).toBe("Sort: Priority");
});

it("opens the composer for the launcher's New task and drops the request (sst-239c)", async () => {
  pathname = "/tasks/inbox";
  search = "create=task";
  const opened = vi.fn();
  addEventListener("tasks:quick-add", opened);
  try {
    await mount(h(TasksApp, null, "View content"));
    expect(opened).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledWith("/tasks/inbox");
  } finally {
    removeEventListener("tasks:quick-add", opened);
  }
});

// The phone drawer closes when its "Add task" is pressed, so the button that opened the composer
// is no longer there to take focus back.
it("moves focus to the add button when what opened the composer has gone", async () => {
  pathname = "/tasks/inbox";
  await mount(h(TasksApp, null, "View content"));
  const opener = document.body.appendChild(document.createElement("button"));
  opener.focus();
  await act(() => window.dispatchEvent(new Event("tasks:quick-add")));
  opener.remove();
  const title = document.querySelector<HTMLElement>('[role="dialog"] textarea');
  if (!title) throw new Error("Missing composer");
  await key(title, "Escape");
  await act(() => vi.waitFor(() => expect(document.activeElement?.className).toContain("tsk-fab")));
});

// A new project can be opened while the pod is still creating it. Its page then moved to another
// address, which closed the composer over it, and a task typed there went nowhere.
it.each([
  ["", ""],
  ["/board", "/board"],
])("keeps the composer open while a new project gets its address%s", async (view, moved) => {
  const show = (url: string) => {
    params = { ref: encodeRef(url) };
    pathname = `/tasks/p/${params.ref}${view}`;
  };
  const creating = cache.createProject("Plot 12");
  const pending = cache.getSnapshot().projects.at(-1) as StoredProject;
  expect(pending.url).toContain("/pending-");
  show(pending.url);
  const { render } = await mount(h(TasksApp, null, "View content"));
  await act(() => window.dispatchEvent(new Event("tasks:quick-add")));
  const title = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      title(),
      "Mend the fence",
    );
    title()?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => creating.then(() => {}));
  const created = (await creating) as StoredProject;
  await render(h(TasksApp, null, "View content"));
  expect(replace).toHaveBeenCalledWith(`/tasks/p/${encodeRef(created.url)}${moved}`);
  show(created.url);
  await render(h(TasksApp, null, "View content"));
  expect(title()?.value).toBe("Mend the fence");
  expect(document.querySelector('[role="dialog"] [role="combobox"]')?.textContent).toBe("Plot 12");
  await key(title() as HTMLElement, "Enter");
  await act(() =>
    vi.waitFor(() =>
      expect(cache.getSnapshot().tasks[created.url]?.items.map((item) => item.task.title)).toEqual([
        "Mend the fence",
      ]),
    ),
  );
  // Going anywhere else still closes it.
  params = {};
  pathname = "/tasks/today";
  await render(h(TasksApp, null, "View content"));
  expect(title()).toBeNull();
});
