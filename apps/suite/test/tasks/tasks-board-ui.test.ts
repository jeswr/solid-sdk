// AUTHORED-BY Claude Opus 5.5
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { encodeRef } from "../../src/lib/refs";
import { act, click, h, key, mount } from "../drive-ui-dom";
import { frameCache } from "./tasks-frame-fixtures";

const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/p/board",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
}));
let search = "";
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));
let cache: TasksCache;
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => {
    const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
    return {
      ...snapshot,
      cache,
      inboxUrl: cache.inboxUrl,
      createTask: cache.createTask.bind(cache),
      updateTask: cache.updateTask.bind(cache),
      deleteTask: cache.deleteTask.bind(cache),
      moveTaskToProject: cache.moveTaskToProject.bind(cache),
      ensureLabels: cache.ensureLabels.bind(cache),
      renameProject: cache.renameProject,
      addSection: cache.addSection,
      renameSection: cache.renameSection,
      moveSection: cache.moveSection.bind(cache),
      deleteSection: cache.deleteSection.bind(cache),
    };
  },
}));

import { toast } from "@jeswr/suite-ui";
import { BoardView } from "../../src/apps/tasks/components/board/board-view";
import {
  useLayoutSwitch,
  type ViewMode,
  ViewToggle,
} from "../../src/apps/tasks/components/view-toggle";
import { BoardRowsMenu, ViewToolsContext } from "../../src/apps/tasks/components/view-tools";
import { ProjectView } from "../../src/apps/tasks/components/views/project-view";

const PREFS = "suite.tasks.prefs";
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function project(titles: string[], sections: string[] = []) {
  const result = await frameCache();
  cache = result.cache;
  for (const name of sections) await cache.addSection(result.inbox, name);
  const inbox = cache.getSnapshot().projects[0] as StoredProject;
  for (const title of titles) await cache.createTask(inbox, { title });
  return { ...result, inbox };
}
const viewOf = (title: string) => {
  const found = cache.getSnapshot().views.find((task) => task.title === title);
  if (!found) throw new Error(`Missing ${title}`);
  return found;
};
const status = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('.suite-sr-only[role="status"]')?.textContent;
function press(element: Element, init: KeyboardEventInit) {
  return act(async () => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}
function byText(selector: string, text: string, root: ParentNode = document) {
  const found = [...root.querySelectorAll<HTMLElement>(selector)].find(
    (element) => element.textContent?.trim() === text,
  );
  if (!found) throw new Error(`Missing ${text}`);
  return found;
}
const row = (host: HTMLElement, title: string) =>
  host.querySelector<HTMLElement>(`[data-tsk-row="${viewOf(title).url}"]`) as HTMLElement;
const settle = () =>
  act(async () => {
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  });

describe("project board", () => {
  it("edits a positive WIP limit from the section menu and renders an accessible warning above the limit", async () => {
    vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
    const { inbox, pod } = await project([], ["Doing"]);
    const section = inbox.tracker.sections[0];
    if (!section) throw new Error("Missing section");
    await cache.createTask(inbox, { title: "First", sectionId: section.id });
    await cache.createTask(inbox, { title: "Second", sectionId: section.id });
    const { host } = await mount(h(BoardView, { projectUrl: inbox.url }));
    const trigger = host.querySelector<HTMLElement>('[aria-label="Section actions for Doing"]');
    if (!trigger) throw new Error("Missing section menu");
    await key(trigger, "Enter");
    await click(byText('[role="menuitem"]', "Set WIP limit…"));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const input = dialog?.querySelector<HTMLInputElement>('input[type="number"]');
    if (!dialog || !input) throw new Error("Missing limit input");
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    const type = (value: string) =>
      act(() => {
        set?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("0");
    expect((byText("button", "Save", dialog) as HTMLButtonElement).disabled).toBe(true);
    await type("1.5");
    expect((byText("button", "Save", dialog) as HTMLButtonElement).disabled).toBe(true);
    await type("2");
    pod.requests.length = 0;
    await act(() =>
      dialog
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await settle();
    expect(pod.mutations()[0]?.headers.get("If-Match")).toBeTruthy();
    await act(() => vi.waitFor(() => expect(document.activeElement).toBe(trigger)));
    expect(host.querySelector(".tsk-count")?.textContent).toBe("2 / 2");
    expect(host.querySelector("[data-over-wip]")).toBeNull();
    const current = cache.getSnapshot().projects[0] as StoredProject;
    await act(() =>
      cache.updateProject(current, (tracker) => tracker.setSectionWipLimit(section.id, 1)),
    );
    const warning = host.querySelector("[data-over-wip]");
    expect(host.querySelector(".tsk-count")?.textContent).toBe("2 / 1");
    expect(
      document.getElementById(warning?.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe("Over WIP limit");
    await key(trigger, "Enter");
    await click(byText('[role="menuitem"]', "Remove WIP limit"));
    await settle();
    expect(host.querySelector(".tsk-count")?.textContent).toBe("2");
    expect(host.querySelector("[data-over-wip]")).toBeNull();
  });

  it("persists horizontal lanes and moves a task to a priority row from the keyboard menu", async () => {
    const { inbox, store, pod } = await project(["Task"], ["Doing", "Done"]);
    // The heading's Rows menu, as the app shows it.
    const { host } = await mount(
      h(
        ViewToolsContext,
        { value: h(BoardRowsMenu, { projectUrl: inbox.url }) },
        h(BoardView, { projectUrl: inbox.url }),
      ),
    );
    const rows = byText("button", "Rows: None", host);
    await act(() => rows.focus());
    await key(rows, "Enter");
    await act(async () => byText('[role="menuitemradio"]', "Priority").click());
    await settle();
    expect(JSON.parse(localStorage.getItem(PREFS) ?? "{}").boardGrouping).toEqual({
      [encodeRef(inbox.url)]: "priority",
    });
    expect(
      [...host.querySelectorAll(".tsk-swimlane > h2")].map((heading) => heading.textContent),
    ).toEqual(["P1", "P2", "P3", "P4"]);
    for (const lane of host.querySelectorAll(".tsk-swimlane"))
      expect(lane.querySelectorAll(".tsk-board-column")).toHaveLength(3);
    for (const column of host.querySelectorAll(".tsk-swimlane .tsk-board-column"))
      expect(column.getAttribute("aria-label")).toBeTruthy();
    expect(host.querySelector('.tsk-swimlane[aria-label="P4"] .tsk-card-title')?.textContent).toBe(
      "Task",
    );
    const trigger = host.querySelector<HTMLElement>("[aria-label=\"Actions for 'Task'\"]");
    if (!trigger) throw new Error("Missing task menu");
    await act(() => trigger.focus());
    await key(trigger, "Enter");
    await key(byText('[role="menuitem"]', "Move to row…"), "ArrowRight");
    await act(() =>
      vi.waitFor(() => expect(document.querySelector('[role="menuitemradio"]')).toBeTruthy()),
    );
    pod.requests.length = 0;
    await key(byText('[role="menuitemradio"]', "P1"), "Enter");
    await settle();
    expect((await store.readTask(viewOf("Task").url)).task.priority).toBe("high");
    expect(pod.mutations()).toHaveLength(1);
    expect(pod.mutations()[0]?.headers.has("If-Match")).toBe(true);
    expect(host.querySelector('.tsk-swimlane[aria-label="P1"] .tsk-card-title')?.textContent).toBe(
      "Task",
    );
    const movedTrigger = host.querySelector<HTMLElement>(
      '.tsk-swimlane[aria-label="P1"] button[aria-label="Actions for \'Task\'"]',
    );
    expect(trigger.isConnected).toBe(false);
    expect(movedTrigger).toBeTruthy();
    await act(() => vi.waitFor(() => expect(document.activeElement).toBe(movedTrigger)));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(status(host)).toContain("P1");
  });

  it("groups by first label and explains why keyboard moves between label rows are disabled", async () => {
    const { inbox } = await project(["Task"]);
    await cache.updateProject(inbox, (tracker) => {
      tracker.defineCategory("Label", "Red");
      tracker.defineCategory("Label", "Blue");
    });
    localStorage.setItem(
      PREFS,
      JSON.stringify({ boardGrouping: { [encodeRef(inbox.url)]: "label" } }),
    );
    const { host } = await mount(h(BoardView, { projectUrl: inbox.url }));
    expect(
      host.querySelector('.tsk-swimlane[aria-label="No label"] .tsk-card-title')?.textContent,
    ).toBe("Task");
    await key(
      host.querySelector<HTMLElement>("[aria-label=\"Actions for 'Task'\"]") as HTMLElement,
      "Enter",
    );
    await key(byText('[role="menuitem"]', "Move to row…"), "ArrowRight");
    await act(() =>
      vi.waitFor(() => expect(document.querySelector('[role="menuitemradio"]')).toBeTruthy()),
    );
    expect(byText('[role="menuitemradio"]', "Red").getAttribute("aria-disabled")).toBe("true");
    expect(status(host)).toContain("Tasks cannot be moved between Label rows");
  });

  it("assigns and unassigns a card using the keyboard row menu", async () => {
    const { inbox, store } = await project(["Task"]);
    const bob = "https://bob.test/profile#me";
    await cache.updateProject(inbox, (tracker) => tracker.setGroupMembers([bob]));
    localStorage.setItem(
      PREFS,
      JSON.stringify({ boardGrouping: { [encodeRef(inbox.url)]: "assignee" } }),
    );
    const { host } = await mount(h(BoardView, { projectUrl: inbox.url }));
    for (const name of ["bob.test", "Unassigned"]) {
      const trigger = host.querySelector<HTMLElement>("[aria-label=\"Actions for 'Task'\"]");
      if (!trigger) throw new Error("Missing task menu");
      await act(() => trigger.focus());
      await key(trigger, "Enter");
      await key(byText('[role="menuitem"]', "Move to row…"), "ArrowRight");
      await act(() =>
        vi.waitFor(() => expect(document.querySelector('[role="menuitemradio"]')).toBeTruthy()),
      );
      await key(byText('[role="menuitemradio"]', name), "Enter");
      await settle();
      expect((await store.readTask(viewOf("Task").url)).task.assignee).toBe(
        name === "bob.test" ? bob : undefined,
      );
      expect(
        host.querySelector(`.tsk-swimlane[aria-label="${name}"] .tsk-card-title`)?.textContent,
      ).toBe("Task");
      const movedTrigger = host.querySelector<HTMLElement>(
        `.tsk-swimlane[aria-label="${name}"] button[aria-label="Actions for 'Task'"]`,
      );
      expect(trigger.isConnected).toBe(false);
      expect(movedTrigger).toBeTruthy();
      await act(() => vi.waitFor(() => expect(document.activeElement).toBe(movedTrigger)));
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(status(host)).toContain(name);
    }
  });

  it("orders children among flat cards and keeps their parent when moved from the menu", async () => {
    const { inbox, store, pod } = await project(["Root", "Other"]);
    const root = viewOf("Root");
    const created = await cache.createTask(inbox, { title: "Child", parent: root.id });
    if (!created) throw new Error("Missing child");
    const child = await cache.updateTask(created, (task) => {
      task.rank = 3;
    });
    if (!child) throw new Error("Missing ranked child");
    const { host } = await mount(h(BoardView, { projectUrl: inbox.url }));
    const order = () => [...host.querySelectorAll(".tsk-card-title")].map((el) => el.textContent);
    expect(order()).toEqual(["Root", "Other", "Child"]);
    await key(
      host.querySelector<HTMLElement>("button[aria-label=\"Actions for 'Child'\"]") as HTMLElement,
      "Enter",
    );
    pod.requests.length = 0;
    await click(byText('[role="menuitem"]', "Move up"));
    await settle();
    expect(order()).toEqual(["Root", "Child", "Other"]);
    expect(status(host)).toBe("Moved 'Child' to No section, position 2.");
    expect((await store.readTask(child.url)).task.parent).toBe(root.id);
    expect(pod.mutations()).toHaveLength(1);
    expect(pod.mutations()[0]?.headers.get("If-Match")).toBe(child.etag);
  });

  it("renders section columns in order with a leading No section column and priority cards", async () => {
    const { inbox } = await project(["Loose"], ["Doing", "Done"]);
    const doing = cache.getSnapshot().projects[0]?.tracker.sections[0]?.id as string;
    await cache.createTask(inbox, { title: "Urgent", sectionId: doing, priority: "high" });
    const { host } = await mount(h("main", null, h(BoardView, { projectUrl: inbox.url })));
    const columns = [
      ...host.querySelectorAll<HTMLElement>(
        ".tsk-board-column[aria-label], .tsk-board-column[aria-labelledby]",
      ),
    ];
    expect(columns.map((column) => column.getAttribute("aria-label") ?? "No section")).toEqual([
      "No section",
      "Doing",
      "Done",
    ]);
    expect(columns[0]?.querySelector(".tsk-card-title")?.textContent).toBe("Loose");
    const urgent = columns[1]?.querySelector<HTMLElement>(".tsk-card");
    expect(urgent?.textContent).toContain("Urgent");
    expect(urgent?.dataset.priority).toBe("1");
    expect(urgent?.querySelector(".tsk-drag-handle")?.getAttribute("aria-roledescription")).toBe(
      "draggable",
    );
    expect(document.title).toBe("Inbox board · Tasks · Solid Suite");
  });

  it("omits No section when every task has one and moves a card with ⋯ → Move to section…", async () => {
    const { inbox } = await project([], ["Doing", "Done"]);
    const [doing, done] = cache.getSnapshot().projects[0]?.tracker.sections ?? [];
    await cache.createTask(inbox, { title: "Pay rent", sectionId: doing?.id });
    const { host } = await mount(h("main", null, h(BoardView, { projectUrl: inbox.url })));
    expect(host.textContent).not.toContain("No section");
    const menuButton = host.querySelector<HTMLElement>(
      ".tsk-card button[aria-label=\"Actions for 'Pay rent'\"]",
    ) as HTMLElement;
    await key(menuButton, "Enter");
    const sub = byText('[role="menuitem"]', "Move to section…");
    await key(sub, "ArrowRight");
    await act(async () => {
      await vi.waitFor(() => expect(document.querySelector('[role="menuitemradio"]')).toBeTruthy());
    });
    await act(async () => byText('[role="menuitemradio"]', done?.name ?? "").click());
    await settle();
    expect(viewOf("Pay rent").sectionId).toBe(done?.id);
    expect(status(host)).toBe("Moved 'Pay rent' to Done, position 1.");
    expect(toast.success).toHaveBeenCalledWith("Moved to Done");
  });
});

function Layout({ projectUrl, mode }: { projectUrl: string; mode: ViewMode }) {
  return h(ViewToggle, { mode, onChoose: useLayoutSwitch(projectUrl, mode) });
}
describe("List | Board toggle", () => {
  it("persists the layout per project and navigates; b and Shift+L switch from the keyboard", async () => {
    const { inbox } = await project([]);
    const ref = encodeRef(inbox.url);
    const { host, render } = await mount(h(Layout, { projectUrl: inbox.url, mode: "list" }));
    await act(async () => byText("button", "Board", host).click());
    expect(router.push).toHaveBeenLastCalledWith(`/tasks/p/${ref}/board`);
    expect(JSON.parse(localStorage.getItem(PREFS) ?? "{}").viewMode).toEqual({ [ref]: "board" });
    // The route renders the board.
    await render(h(Layout, { projectUrl: inbox.url, mode: "board" }));
    expect(byText("button", "Board", host).getAttribute("aria-checked")).toBe("true");
    await press(document.body, { key: "L", shiftKey: true });
    expect(router.push).toHaveBeenLastCalledWith(`/tasks/p/${ref}`);
    expect(JSON.parse(localStorage.getItem(PREFS) ?? "{}").viewMode).toEqual({ [ref]: "list" });
    await render(h(Layout, { projectUrl: inbox.url, mode: "list" }));
    router.push.mockClear();
    // Typing in a field never switches; the current layout is a no-op.
    const field = document.createElement("input");
    document.body.append(field);
    await press(field, { key: "b" });
    await press(document.body, { key: "L", shiftKey: true });
    expect(router.push).not.toHaveBeenCalled();
    await press(document.body, { key: "b" });
    expect(router.push).toHaveBeenLastCalledWith(`/tasks/p/${ref}/board`);
    field.remove();
  });

  it("opens a project in its persisted board layout; the Inbox stays a list", async () => {
    const { inbox } = await project(["Pay rent"]);
    const home = (await cache.createProject("Home")) as StoredProject;
    localStorage.setItem(
      PREFS,
      JSON.stringify({
        viewMode: { [encodeRef(home.url)]: "board", [encodeRef(inbox.url)]: "board" },
      }),
    );
    await mount(h("main", null, h(ProjectView, { projectUrl: home.url })));
    expect(router.replace).toHaveBeenCalledWith(`/tasks/p/${encodeRef(home.url)}/board`);
    router.replace.mockClear();
    await mount(h("main", null, h(ProjectView, { inbox: true })));
    expect(router.replace).not.toHaveBeenCalled();
  });
});

it("focuses the add-task row for ?add=1 and drops only that param, in place", async () => {
  for (const name of [
    "matchMedia",
    "HTMLFormElement",
    "HTMLInputElement",
    "HTMLElement",
    "DocumentFragment",
    "Document",
    "ShadowRoot",
  ] as const)
    vi.stubGlobal(name, window[name]);
  await project(["First"]);
  search = "add=1&keep=value";
  const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
  try {
    await mount(h("main", null, h(ProjectView, { inbox: true })));
    // The mocked URL never changes, so the effect may run again; each call drops only `add`.
    await act(() => vi.waitFor(() => expect(replaceState).toHaveBeenCalled()));
    for (const call of replaceState.mock.calls)
      expect(call).toEqual([null, "", "/tasks/p/board?keep=value"]);
    expect(router.replace).not.toHaveBeenCalled();
  } finally {
    search = "";
    replaceState.mockRestore();
  }
});

describe("keyboard reorder and multi-select", () => {
  it("reorders with Alt+↓ and the ⋯ Move up item, announcing the new place", async () => {
    await project(["First", "Second", "Third"]);
    const { host } = await mount(h("main", null, h(ProjectView, { inbox: true })));
    const first = row(host, "First");
    await act(() => first.focus());
    await press(first, { key: "ArrowDown", altKey: true });
    await settle();
    expect([...host.querySelectorAll(".tsk-task-title")].map((title) => title.textContent)).toEqual(
      ["Second", "First", "Third"],
    );
    expect(status(host)).toBe("Moved 'First' to No section, position 2.");
    const third = row(host, "Third");
    await act(() => third.focus());
    await key(third, "F10", true);
    await click(byText('[role="menuitem"]', "Move up"));
    await settle();
    expect([...host.querySelectorAll(".tsk-task-title")].map((title) => title.textContent)).toEqual(
      ["Second", "Third", "First"],
    );
    expect(status(host)).toBe("Moved 'Third' to No section, position 2.");
  });

  it("never moves a task twice when Retry follows a Move up with an unknown outcome", async () => {
    const { pod, failures } = await project(["First", "Second", "Third"]);
    const { host } = await mount(h("main", null, h(ProjectView, { inbox: true })));
    const third = viewOf("Third").url;
    // A proxy answers 502 although the pod applied the PUT, and the read-back fails once.
    let readBack = false;
    pod.intercept = (request) => {
      if (request.method === "PUT" && request.url === third) {
        pod.seed(request.url, request.body);
        readBack = true;
        return new Response(null, { status: 502 });
      }
      if (readBack && request.method === "GET" && request.url === third) {
        readBack = false;
        throw new TypeError("Read unavailable");
      }
    };
    const row3 = row(host, "Third");
    await act(() => row3.focus());
    await press(row3, { key: "ArrowUp", altKey: true });
    await settle();
    pod.intercept = undefined;
    expect(failures).toHaveBeenCalledOnce();
    expect(status(host)).toBe("Couldn't move 'Third'.");
    // The failure refresh shows the move already landed; Retry must not move it again.
    expect([...host.querySelectorAll(".tsk-task-title")].map((title) => title.textContent)).toEqual(
      ["First", "Third", "Second"],
    );
    pod.requests.length = 0;
    const [, retry] = failures.mock.calls[0] as [unknown, () => void];
    await act(async () => retry());
    await settle();
    expect(pod.mutations()).toEqual([]);
    expect([...host.querySelectorAll(".tsk-task-title")].map((title) => title.textContent)).toEqual(
      ["First", "Third", "Second"],
    );
    expect(status(host)).toBe("Moved 'Third' to No section, position 2.");
  });

  it("offers no reordering in a sorted list: no Move up/down, Alt+↓ writes nothing", async () => {
    localStorage.setItem(PREFS, JSON.stringify({ sort: { "/tasks/p/board": "name" } }));
    const { pod } = await project(["Second", "First"], ["Doing"]);
    const { host } = await mount(h("main", null, h(ProjectView, { inbox: true })));
    expect([...host.querySelectorAll(".tsk-task-title")].map((title) => title.textContent)).toEqual(
      ["First", "Second"],
    );
    const first = row(host, "First");
    await act(() => first.focus());
    pod.requests.length = 0;
    await press(first, { key: "ArrowDown", altKey: true });
    await settle();
    expect(pod.mutations()).toEqual([]);
    await key(first, "F10", true);
    const items = [...document.querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent,
    );
    expect(items).not.toContain("Move up");
    expect(items).not.toContain("Move down");
    expect(items).toContain("Move to section…");
    expect(items).toContain("Move to project…");
  });

  it("extends with Shift+↓, selects all with Ctrl+A and sets priority for the whole selection", async () => {
    const { store } = await project(["a", "b", "c", "d"]);
    const { host } = await mount(h("main", null, h(ProjectView, { inbox: true })));
    const a = row(host, "a");
    await act(() => a.focus());
    await key(a, " ");
    expect(host.querySelector(".tsk-bulk-count")?.textContent).toBe("1 selected");
    await press(a, { key: "ArrowDown", shiftKey: true });
    const b = row(host, "b");
    expect(document.activeElement).toBe(b);
    await press(b, { key: "ArrowDown", shiftKey: true });
    expect(host.querySelector(".tsk-bulk-count")?.textContent).toBe("3 selected");
    await press(row(host, "c"), { key: "ArrowUp", shiftKey: true });
    expect(host.querySelector(".tsk-bulk-count")?.textContent).toBe("2 selected");
    await press(b, { key: "a", ctrlKey: true });
    expect(host.querySelector(".tsk-bulk-count")?.textContent).toBe("4 selected");
    expect(
      [...host.querySelectorAll(".tsk-select")].every(
        (circle) => circle.getAttribute("aria-pressed") === "true",
      ),
    ).toBe(true);
    await click(byText('[role="toolbar"] button', "Priority", host));
    await act(async () => byText(".tsk-bulk-panel button", "P1").click());
    await settle();
    for (const title of ["a", "b", "c", "d"])
      expect((await store.readTask(viewOf(title).url)).task.priority).toBe("high");
    expect(toast.success).toHaveBeenCalledWith("Set P1 on 4 tasks", undefined);
    expect(host.querySelector(".tsk-bulk")).toBeNull();
  });

  it("confirms a multi-task delete and offers one Undo for the batch", async () => {
    await project(["a", "b", "c"]);
    const { host } = await mount(h("main", null, h(ProjectView, { inbox: true })));
    await click(row(host, "a").querySelector(".tsk-select") as Element);
    await click(row(host, "b").querySelector(".tsk-select") as Element);
    expect(host.querySelector(".tsk-bulk-count")?.textContent).toBe("2 selected");
    await click(byText('[role="toolbar"] button', "Delete", host));
    expect(byText('[role="alertdialog"] h2', "Delete 2 tasks? This can't be undone.")).toBeTruthy();
    await click(byText('[role="alertdialog"] button', "Delete"));
    expect([...host.querySelectorAll(".tsk-task-title")].map((title) => title.textContent)).toEqual(
      ["c"],
    );
    expect(toast.success).toHaveBeenCalledWith("Deleted 2 tasks", expect.anything());
    const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1] as unknown as {
      action: { onClick: () => void };
    };
    await act(async () => options.action.onClick());
    expect(host.querySelectorAll("[data-tsk-row]")).toHaveLength(3);
  });

  it("shift-clicks a selection circle to select a range from the last toggled row", async () => {
    await project(["a", "b", "c", "d"]);
    const { host } = await mount(h("main", null, h(ProjectView, { inbox: true })));
    await click(row(host, "a").querySelector(".tsk-select") as Element);
    await act(async () => {
      row(host, "c")
        .querySelector(".tsk-select")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    });
    expect(host.querySelector(".tsk-bulk-count")?.textContent).toBe("3 selected");
    await click(byText('[role="toolbar"] button', "Clear", host));
    expect(host.querySelector(".tsk-bulk")).toBeNull();
  });
});

describe("touch selection and board completion", () => {
  function touch(target: Element, type: string, point?: { x: number; y: number }) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", {
      value: point ? [{ clientX: point.x, clientY: point.y }] : [],
    });
    target.dispatchEvent(event);
  }

  it("selects a row from its ⋯ menu, the explicit equivalent of a long-press", async () => {
    await project(["a", "b"]);
    const { host } = await mount(h("main", null, h(ProjectView, { inbox: true })));
    const trigger = row(host, "b").querySelector<HTMLElement>(
      "button[aria-label=\"Actions for 'b'\"]",
    ) as HTMLElement;
    await key(trigger, "Enter");
    await act(async () => byText('[role="menuitem"]', "Select").click());
    expect(host.querySelector(".tsk-bulk-count")?.textContent).toBe("1 selected");
    expect(row(host, "b").querySelector(".tsk-select")?.getAttribute("aria-pressed")).toBe("true");
    await key(trigger, "Enter");
    await act(async () => byText('[role="menuitem"]', "Deselect").click());
    expect(host.querySelector(".tsk-bulk")).toBeNull();
  });

  it("long-presses an item that cannot be dragged to select it, and cancels on movement", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await project(["a"]);
      const onLongPress = vi.fn();
      const { useTaskDrag } = await import("../../src/apps/tasks/components/dnd/use-task-drag");
      function Probe() {
        const drag = useTaskDrag(viewOf("a"), undefined, { onLongPress });
        return h("div", { "data-probe": "", ...drag.touch });
      }
      const { host } = await mount(h(Probe));
      const probe = host.querySelector("[data-probe]") as HTMLElement;
      await act(() => touch(probe, "touchstart", { x: 10, y: 10 }));
      await act(() => touch(probe, "touchmove", { x: 30, y: 10 }));
      await act(() => vi.advanceTimersByTime(400));
      expect(onLongPress).not.toHaveBeenCalled();
      await act(() => touch(probe, "touchstart", { x: 10, y: 10 }));
      await act(() => touch(probe, "touchmove", { x: 12, y: 11 }));
      await act(() => vi.advanceTimersByTime(300));
      expect(onLongPress).toHaveBeenCalledOnce();
      await act(() => touch(probe, "touchstart", { x: 10, y: 10 }));
      await act(() => touch(probe, "touchend"));
      await act(() => vi.advanceTimersByTime(400));
      expect(onLongPress).toHaveBeenCalledOnce();
      const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      Object.defineProperty(menu, "pointerType", { value: "touch" });
      probe.dispatchEvent(menu);
      expect(menu.defaultPrevented).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a touch drag released in place as a long-press", async () => {
    const { isStationaryTouch } = await import("../../src/apps/tasks/components/dnd/tasks-dnd");
    const touchStart = Object.assign(new Event("touchstart"), { touches: [] });
    expect(isStationaryTouch({ activatorEvent: touchStart, delta: { x: 3, y: 4 } })).toBe(true);
    expect(isStationaryTouch({ activatorEvent: touchStart, delta: { x: 6, y: 8 } })).toBe(false);
    expect(
      isStationaryTouch({ activatorEvent: new Event("pointerdown"), delta: { x: 0, y: 0 } }),
    ).toBe(false);
  });

  it("completes a board card from its circle with an Undo toast", async () => {
    const { inbox, store } = await project(["Pay rent"]);
    const { host } = await mount(h("main", null, h(BoardView, { projectUrl: inbox.url })));
    const check = host.querySelector<HTMLInputElement>(
      ".tsk-card input[aria-label=\"Complete 'Pay rent'\"]",
    ) as HTMLInputElement;
    expect(check.type).toBe("checkbox");
    await act(async () => check.click());
    await act(async () => {
      await vi.waitFor(() => expect(toast.success).toHaveBeenCalled(), { timeout: 3000 });
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Completed 'Pay rent'",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
    );
    const url = viewOf("Pay rent").url;
    expect((await store.readTask(url)).task.state).toBe("closed");
    const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1] as unknown as {
      action: { onClick: () => void };
    };
    await act(async () => options.action.onClick());
    await settle();
    expect((await store.readTask(url)).task.state).toBe("open");
  });
});
