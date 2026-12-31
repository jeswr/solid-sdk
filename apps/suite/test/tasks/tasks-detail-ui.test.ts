// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import "./en-gb-reader";
import { type ReactNode, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredTask } from "../../src/apps/tasks/lib/model/store";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { decodeRef, encodeRef } from "../../src/lib/refs";
import { leavingNeedsWarning } from "../../src/shell/lib/leave-warning";
import { act, click, deferred, h, key, mount } from "../drive-ui-dom";
import { storage, webId } from "./pod";
import { frameCache, frameStore } from "./tasks-frame-fixtures";

let cache: TasksCache;
let route = { pathname: "/tasks/inbox", query: "" };
const routeListeners = new Set<() => void>();
const router = { replace: vi.fn(), push: vi.fn() };
let dismissDetails: (() => void) | undefined;
let replaceState: ReturnType<typeof vi.spyOn>;
function useRoute() {
  return useSyncExternalStore(
    (listener) => {
      routeListeners.add(listener);
      return () => {
        routeListeners.delete(listener);
      };
    },
    () => route,
  );
}
vi.mock("next/navigation", () => ({
  usePathname: () => useRoute().pathname,
  useSearchParams: () => new URLSearchParams(useRoute().query),
  useParams: () => ({}),
  useRouter: () => router,
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: { webId, storageUrl: storage } }),
}));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({
    children,
    details,
    onDetailsClose,
  }: {
    children: ReactNode;
    details: ReactNode;
    onDetailsClose?: () => void;
  }) => {
    dismissDetails = onDetailsClose;
    return h("main", null, children, details);
  },
}));
vi.mock("../../src/apps/tasks/components/sidebar", () => ({ TasksSidebar: () => null }));
vi.mock("../../src/apps/tasks/components/sort-menu", () => ({ SortMenu: () => null }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Toaster: () => null,
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));
const { offerNotificationPermission } = vi.hoisted(() => ({
  offerNotificationPermission: vi.fn(),
}));
vi.mock("../../src/apps/tasks/state/reminders", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  offerNotificationPermission,
}));
vi.mock("../../src/apps/tasks/state/tasks-context", async () => ({
  TasksProvider: ({ children }: { children: ReactNode }) => children,
  ...(await import("./tasks-context-mock")).tasksContext(() => ({
    cache,
    webId,
    inboxUrl: cache.inboxUrl,
    createTask: cache.createTask.bind(cache),
    updateTask: cache.updateTask.bind(cache),
    updateProject: cache.updateProject.bind(cache),
    moveTaskToProject: cache.moveTaskToProject.bind(cache),
    deleteTask: cache.deleteTask.bind(cache),
  })),
}));

import { toast } from "@jeswr/suite-ui";
import { TaskDetail } from "../../src/apps/tasks/components/detail/task-detail";
import { TasksApp } from "../../src/apps/tasks/components/tasks-app";
import { parseTypedDue } from "../../src/apps/tasks/components/views/reschedule-popover";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";

function Detail({ url }: { url: string }) {
  const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  const project = snapshot.projects.find((project) =>
    snapshot.tasks[project.url]?.items.some((task) => task.url === url),
  );
  const stored = project && snapshot.tasks[project.url]?.items.find((task) => task.url === url);
  return stored && project ? h(TaskDetail, { stored, project, onClose: vi.fn() }) : null;
}
function textarea(label: string) {
  const input = document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
  if (!input) throw new Error(`Missing ${label}`);
  return input;
}
async function type(input: HTMLTextAreaElement | HTMLInputElement, value: string) {
  await act(() => {
    const prototype =
      input instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : window.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function input(label: string) {
  const fieldLabel = [...document.querySelectorAll("label")].find(
    (element) => element.textContent === label,
  );
  const field =
    document.querySelector(`input[aria-label="${label}"]`) ??
    (fieldLabel && document.getElementById(fieldLabel.htmlFor));
  if (!(field instanceof HTMLInputElement)) throw new Error(`Missing ${label}`);
  return field;
}
async function navigate(pathname: string, query = "") {
  await act(() => {
    route = { pathname, query };
    for (const listener of routeListeners) listener();
  });
}
async function moveFromDetails() {
  const project = document.querySelector('[aria-label="Project"]');
  if (!project) throw new Error("Missing project selector");
  await key(project, "Enter");
  const target = [...document.querySelectorAll('[role="option"]')].find(
    (option) => option.textContent === "Target",
  );
  if (!target) throw new Error("Missing target option");
  await click(target);
}
async function setup() {
  const result = await frameCache();
  cache = result.cache;
  const target = await result.store.createProject("Target");
  await cache.refreshProjects();
  await cache.loadTasks(target);
  const parent = await cache.createTask(result.inbox, {
    title: "Parent",
    description: "Confirmed description",
  });
  if (!parent) throw new Error("Missing parent");
  route = { pathname: "/tasks/inbox", query: `task=${encodeRef(parent.url)}&keep=value` };
  return { ...result, target, parent };
}
beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(toast.info).mockClear();
  for (const name of [
    "HTMLFormElement",
    "HTMLTextAreaElement",
    "HTMLSelectElement",
    "HTMLButtonElement",
    "DocumentFragment",
    "ShadowRoot",
    "Document",
  ] as const)
    vi.stubGlobal(name, window[name]);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  router.replace.mockClear();
  replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("detail edits", () => {
  it("edits monthly ordinal weekdays and skips from the detail menu without creating history", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-19T12:00:00Z") });
    const { parent, store } = await setup();
    await cache.updateTask(parent, (task) => {
      task.allDay = "2026-11-20";
    });
    await mount(h(Detail, { url: parent.url }));
    const repeat = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Repeat",
    );
    if (!repeat) throw new Error("Missing Repeat");
    await click(repeat);
    const select = async (suffix: string, value: string) => {
      const field = document.querySelector<HTMLSelectElement>(`select[id$="-${suffix}"]`);
      if (!field) throw new Error(`Missing ${suffix}`);
      await act(() => {
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    };
    await select("frequency", "MONTHLY");
    await select("monthly", "weekday");
    await select("ordinal", "3");
    await select("weekday", "Friday");
    expect((await store.readTask(parent.url)).task.recurrence).toMatchObject({
      frequency: "MONTHLY",
      byDay: ["Friday"],
      bySetPos: 3,
    });
    expect(document.body.textContent).toContain("Every month on the 3rd Friday");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await key(document.querySelector('[role="dialog"]') as Element, "Escape");
    await key(document.querySelector('button[aria-label="Task actions"]') as Element, "ArrowDown");
    const skip = [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Skip this occurrence",
    );
    if (!skip) throw new Error("Missing skip action");
    await click(skip);
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(parent.url)).task.allDay).toBe("2026-12-18");
    expect(cache.getSnapshot().views).toHaveLength(1);
  });
  const openDue = async () => {
    const button = document.querySelector<HTMLButtonElement>('button[aria-label^="Due date, "]');
    if (!button) throw new Error("Missing Due date");
    await click(button);
    return input("Type a date");
  };
  const enter = (field: HTMLInputElement) =>
    act(() => field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  it("keeps what is typed as a due date during a refresh, and says when it is not a date", async () => {
    const { pod, parent, store, inbox } = await setup();
    await mount(h(Detail, { url: parent.url }));
    const field = await openDue();
    await type(field, "not a date");
    await store.updateTask(parent, (task) => {
      task.allDay = "2026-11-04";
    });
    await act(() => cache.loadTasks(inbox, true));
    expect(field.value).toBe("not a date");
    const before = pod.mutations().length;
    await enter(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Not a date");
    expect(pod.mutations()).toHaveLength(before);
    expect((await store.readTask(parent.url)).task.allDay).toBe("2026-11-04");
  });
  it("shows the due date in the row's words, sets one with its time and repeat, and clears it", async () => {
    const { parent, store } = await setup();
    await mount(h(Detail, { url: parent.url }));
    const label = () =>
      document.querySelector('button[aria-label^="Due date, "]')?.getAttribute("aria-label");
    expect(label()).toBe("Due date, No due date");
    let field = await openDue();
    await type(field, "every monday at 9am");
    await enter(field);
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const repeating = (await store.readTask(parent.url)).task;
    expect(repeating.recurrence).toMatchObject({ frequency: "WEEKLY", byDay: ["Monday"] });
    expect(repeating.dueDate?.getHours()).toBe(9);
    expect(label()).toContain("09:00");
    // A time alone used to move the task to today.
    const day = repeating.dueDate?.toDateString();
    field = await openDue();
    await type(field, "at 6pm");
    await enter(field);
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const later = (await store.readTask(parent.url)).task;
    expect(later.dueDate?.getHours()).toBe(18);
    expect(later.dueDate?.toDateString()).toBe(day);
    field = await openDue();
    const none = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "No due date",
    );
    if (!none) throw new Error("Missing No due date");
    await click(none);
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(parent.url)).task.recurrence).toBeUndefined();
    expect(label()).toBe("Due date, No due date");
  });
  it("puts a time typed alone on the day the task is due, or on today once that is past", () => {
    const at = new Date("2026-12-24T10:00:00");
    const read = (text: string, day: string) => {
      const due = parseTypedDue(text, at, day);
      return due && !due.allDay ? `${due.date.getDate()} ${due.date.getHours()}` : undefined;
    };
    for (const text of ["6pm", "18:00", "at 6pm", "at 18:00", "6.30pm"])
      expect([text, read(text, "2026-12-30")]).toEqual([text, "30 18"]);
    expect(read("noon", "2026-12-30")).toBe("30 12");
    expect(read("6pm", "2026-12-20")).toBe("24 18");
    expect(read("tomorrow 6pm", "2026-12-30")).toBe("25 18");
    // What can't be read is refused rather than moved to another day.
    for (const text of ["at 6", "from 6pm", "6 p.m.", "18:00:00", "midday", "5 o'clock"])
      expect([text, read(text, "2026-12-30") ?? "30"]).toEqual([
        text,
        expect.stringMatching(/^30/),
      ]);
  });
  it.each([
    "Task title",
    "Description",
  ])("synchronizes an untouched focused %s after a background update without writing on blur", async (label) => {
    const { pod, parent, store, inbox } = await setup();
    const original = await store.updateTask(parent, (task) => {
      task.allDay = "2026-11-03";
    });
    await cache.loadTasks(inbox, true);
    await mount(h(Detail, { url: parent.url }));
    const field = textarea(label);
    await act(() => field.focus());
    const before = field.value;
    await store.updateTask(original, (task) => {
      task.title = "Remote title";
      task.description = "Remote description";
      task.allDay = "2026-11-04";
    });
    await act(() => cache.loadTasks(inbox, true));
    expect(field.value).not.toBe(before);
    const mutations = pod.mutations().length;
    await act(() => field.blur());
    expect(pod.mutations()).toHaveLength(mutations);
    const saved = (await store.readTask(parent.url)).task;
    expect(saved.title).toBe("Remote title");
    expect(saved.description).toBe("Remote description");
    expect(saved.allDay).toBe("2026-11-04");
  });
  it.each([
    "Task title",
    "Description",
  ])("preserves and commits a user-edited %s across a background update", async (label) => {
    const { parent, store, inbox } = await setup();
    const original = await store.updateTask(parent, (task) => {
      task.allDay = "2026-11-03";
    });
    await cache.loadTasks(inbox, true);
    await mount(h(Detail, { url: parent.url }));
    const field = textarea(label);
    await act(() => field.focus());
    await type(field, "Local draft");
    const draft = field.value;
    await store.updateTask(original, (task) => {
      task.title = "Remote title";
      task.description = "Remote description";
      task.allDay = "2026-11-04";
    });
    await act(() => cache.loadTasks(inbox, true));
    expect(field.value).toBe(draft);
    await act(() => field.blur());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const saved = (await store.readTask(parent.url)).task;
    expect(saved.title).toBe(label === "Task title" ? "Local draft" : "Remote title");
    expect(saved.description).toBe(label === "Description" ? "Local draft" : "Remote description");
    expect(saved.allDay).toBe("2026-11-04");
  });
  it.each([
    "tracker",
    "task",
  ])("retries the complete label creation and assignment after a rejected %s PUT", async (resource) => {
    const { pod, parent, store, inbox, failures } = await setup();
    await mount(h(Detail, { url: parent.url }));
    const field = input("Labels");
    await type(field, "Bills");
    let failed = false;
    pod.intercept = (request) => {
      if (
        !failed &&
        request.method === "PUT" &&
        request.url === (resource === "tracker" ? inbox.url : parent.url)
      ) {
        failed = true;
        return new Response(null, { status: 503 });
      }
    };
    await key(field, "Enter");
    await act(() => vi.waitFor(() => expect(failures).toHaveBeenCalledOnce()));
    expect(field.value).toBe("Bills");
    expect(cache.getSnapshot().views.find((view) => view.url === parent.url)?.labelIds).toEqual([]);
    const retry = failures.mock.calls[0]?.[1] as () => void;
    await act(() => retry());
    await act(() => vi.waitFor(() => expect(field.value).toBe("")));
    const project = await store.readProject(inbox.url);
    expect(project.tracker.labels.map((label) => label.name)).toEqual(["Bills"]);
    const labelId = project.tracker.labels[0]?.id as string;
    expect((await store.readTask(parent.url)).task.types.has(labelId)).toBe(true);
    expect(cache.getSnapshot().views.find((view) => view.url === parent.url)?.labelIds).toEqual([
      labelId,
    ]);
    expect(failures).toHaveBeenCalledOnce();
  });
  it("retains autocomplete label assignment and colour when tracker creation is retried", async () => {
    const { pod, parent, store, target, inbox, failures } = await setup();
    await store.updateProject(target, (tracker) => {
      tracker.defineCategory("Label", "Bills", undefined, "var(--warning)");
    });
    await cache.refreshProjects();
    await mount(h(Detail, { url: parent.url }));
    let failed = false;
    pod.intercept = (request) => {
      if (!failed && request.method === "PUT" && request.url === inbox.url) {
        failed = true;
        return new Response(null, { status: 503 });
      }
    };
    const field = input("Labels");
    await act(() => field.focus());
    await key(field, "ArrowDown");
    await key(field, "Enter");
    await act(() => vi.waitFor(() => expect(failures).toHaveBeenCalledOnce()));
    const retry = failures.mock.calls[0]?.[1] as () => void;
    await act(() => retry());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const project = await store.readProject(inbox.url);
    expect(project.tracker.labels).toHaveLength(1);
    const label = project.tracker.labels[0];
    expect(label?.name).toBe("Bills");
    expect(label?.color).toBe("var(--warning)");
    expect((await store.readTask(parent.url)).task.types.has(label?.id as string)).toBe(true);
  });
  it("keeps a newer label-name draft when an earlier assignment succeeds", async () => {
    const { pod, parent } = await setup();
    await mount(h(Detail, { url: parent.url }));
    const field = input("Labels");
    const gate = deferred<Response | undefined>();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === parent.url ? gate.promise : undefined;
    await type(field, "Bills");
    await key(field, "Enter");
    await type(field, "Next label");
    await act(() => gate.resolve(undefined));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(field.value).toBe("Next label");
  });
  it("finds labels while typing, picks with the keyboard or pointer, and removes with Backspace", async () => {
    const { parent, store, target, inbox } = await setup();
    for (const name of ["Garden", "Big garden", "Bills"])
      await store.updateProject(
        (await store.readProject(target.url)) as StoredProject,
        (tracker) => {
          tracker.defineCategory("Label", name);
        },
      );
    await cache.refreshProjects();
    await mount(h(Detail, { url: parent.url }));
    const field = input("Labels");
    const options = () =>
      [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent);
    const active = () =>
      document.getElementById(field.getAttribute("aria-activedescendant") ?? "")?.textContent;
    const labels = async () => {
      await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
      const types = (await store.readTask(parent.url)).task.types;
      return (await store.readProject(inbox.url)).tracker.labels
        .filter((label) => types.has(label.id))
        .map((label) => label.name)
        .sort();
    };
    // Focus alone shows nothing; a click lists every label and marks none.
    await act(() => field.focus());
    expect(options()).toEqual([]);
    expect(field.placeholder).toBe("Add a label");
    await click(field);
    expect(options()).toEqual(["Big garden", "Bills", "Garden"]);
    expect(active()).toBeUndefined();
    await key(field, "ArrowUp");
    expect(active()).toBe("Garden");
    await key(field, "ArrowDown");
    expect(active()).toBe("Big garden");
    await key(field, "Escape");
    expect(options()).toEqual([]);
    // Enter in an empty, closed field adds nothing.
    await key(field, "Enter");
    expect(await labels()).toEqual([]);
    // Names that start with the text come first, and Enter takes the first.
    await type(field, "gar");
    expect(options()).toEqual(["Garden", "Big garden", "Create ‘gar’"]);
    expect(active()).toBe("Garden");
    await key(field, "Enter");
    expect(field.value).toBe("");
    expect(await labels()).toEqual(["Garden"]);
    expect(field.placeholder).toBe("Add another");
    // A chosen label is no longer offered, nor made twice.
    await type(field, "Garden");
    expect(options()).toEqual(["Big garden"]);
    await type(field, "bil");
    const bills = [...document.querySelectorAll('[role="option"]')][0] as HTMLElement;
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(() => bills.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
    await click(bills);
    expect(await labels()).toEqual(["Bills", "Garden"]);
    const remove = document.querySelector('button[aria-label="Remove Garden"]');
    if (!remove) throw new Error("Missing Remove Garden");
    await click(remove);
    expect(await labels()).toEqual(["Bills"]);
    await key(field, "Backspace");
    expect(await labels()).toEqual([]);
    await key(field, "Backspace");
    // Text being composed is left to the input method.
    await type(field, "gar");
    await act(() =>
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
      ),
    );
    expect(field.value).toBe("gar");
    await act(() => field.blur());
    expect(options()).toEqual([]);
    expect(await labels()).toEqual([]);
  });
  it("keeps the detail open when a Sheet captures the sub-task composer's Escape", async () => {
    await setup();
    const { host } = await mount(h(TasksApp, null, "List"));
    const trigger = [...host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Add sub-task",
    );
    if (!trigger) throw new Error("Missing Add sub-task");
    await click(trigger);
    const field = host.querySelector<HTMLTextAreaElement>(".tsk-composer textarea[placeholder]");
    if (!field) throw new Error("Missing Sub-task title");
    await act(() => field.focus());
    const captureEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissDetails?.();
    };
    document.addEventListener("keydown", captureEscape, true);
    try {
      await key(field, "Escape");
    } finally {
      document.removeEventListener("keydown", captureEscape, true);
    }
    expect(router.replace).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(host.querySelector(".tsk-composer")).toBeNull();
  });
  it("replaces open details with the access refusal and rechecks the project on Retry", async () => {
    const { pod, parent, inbox } = await setup();
    const { host } = await mount(h(TasksApp, null, "List"));
    expect(textarea("Task title").value).toBe("Parent");
    pod.intercept = (request) =>
      request.url === parent.url && request.method === "GET"
        ? new Response(null, { status: 403 })
        : undefined;
    await act(() => cache.loadTasks(inbox, true));
    const error = host.querySelector('.tsk-detail [data-category="forbidden"]');
    expect(error?.textContent).toContain("You don't have access");
    expect(host.querySelector('[aria-label="Task title"]')).toBeNull();
    expect(host.textContent).not.toContain("Confirmed description");
    const retry = [...(error?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Retry",
    );
    if (!retry) throw new Error("Missing Retry");
    pod.intercept = undefined;
    await click(retry);
    await vi.waitFor(() => expect(textarea("Task title").value).toBe("Parent"));
    expect(textarea("Description").value).toBe("Confirmed description");
  });
  it("does not blame an unknown task on a refusal in another project", async () => {
    const { pod, target, parent } = await setup();
    pod.intercept = (request) =>
      request.url === target.tracker.stateStore ? new Response(null, { status: 403 }) : undefined;
    await cache.loadTasks(target, true);
    expect(cache.getSnapshot().tasks[target.url]?.status).toBe("error");
    const missing = new URL("gone.ttl", parent.url).href;
    route.query = `task=${encodeRef(missing)}`;
    const { host } = await mount(h(TasksApp, null, "List"));
    expect(host.querySelector('.tsk-detail [data-category="not-found"]')).not.toBeNull();
    expect(host.querySelector('.tsk-detail [data-category="forbidden"]')).toBeNull();
  });
  it("closes the detail by dropping only the task param from the URL", async () => {
    await setup();
    await mount(h(TasksApp, null, "List"));
    await act(() => dismissDetails?.());
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/tasks/inbox?keep=value");
    expect(router.replace).not.toHaveBeenCalled();
  });
  it("names the breadcrumb after its visible project and section", async () => {
    await setup();
    const { host } = await mount(h(TasksApp, null, "List"));
    const breadcrumb = host.querySelector<HTMLButtonElement>(".tsk-detail-breadcrumb");
    const label = breadcrumb?.getAttribute("aria-label") ?? "";
    expect(label).toMatch(/, move task$/);
    expect(label.startsWith(breadcrumb?.textContent?.trim() ?? "missing")).toBe(true);
  });
  it("expands one sub-task row, adds on Enter, and collapses on Escape", async () => {
    const { parent, store, inbox } = await setup();
    const { host } = await mount(h(Detail, { url: parent.url }));
    const add = () =>
      [...host.querySelectorAll<HTMLButtonElement>("button.tsk-ghost")].find(
        (button) => button.textContent?.trim() === "Add sub-task",
      );
    expect(host.querySelector(".tsk-composer")).toBeNull();
    const trigger = add();
    if (!trigger) throw new Error("Missing Add sub-task");
    await click(trigger);
    const input = host.querySelector<HTMLTextAreaElement>(".tsk-composer textarea[placeholder]");
    if (!input) throw new Error("Missing Sub-task title");
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
    expect(add()).toBeUndefined();
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        "Buy soil tomorrow p1 #garden",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // jsdom does not synthesize a form's implicit Enter submission.
    await act(() =>
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(host.textContent).toContain("0/1");
    // Read as quick add reads it, except that a sub-task stays in its parent's project.
    const saved = (await store.listTasks(inbox.tracker.stateStore as string)).find((task) =>
      task.task.title?.startsWith("Buy soil"),
    )?.task;
    expect(saved?.title).toBe("Buy soil #garden");
    expect(saved?.parent).toBe(parent.task.id);
    expect(saved?.priority).toBe("high");
    expect(saved?.allDay).toBeDefined();
    expect(host.querySelector('[role="treeitem"] .tsk-due')?.textContent).toBe("Tomorrow");
    expect(cache.getSnapshot().projects.map((project) => project.tracker.title)).not.toContain(
      "garden",
    );
    await key(input, "Escape");
    expect(host.querySelector(".tsk-composer")).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(add()));
  });
  it("keeps the all-day calendar day when disabling All day in another timezone", async () => {
    const { parent, store } = await setup();
    const previous = process.env.TZ;
    try {
      process.env.TZ = "Asia/Tokyo";
      await cache.updateTask(parent, (task) => {
        task.allDay = "2026-11-03";
      });
      expect((await store.readTask(parent.url)).task.dueDate?.toISOString()).toBe(
        "2026-11-02T15:00:00.000Z",
      );
      process.env.TZ = "America/Los_Angeles";
      const { host } = await mount(h(Detail, { url: parent.url }));
      const toggle = host.querySelector('[role="switch"]');
      if (!toggle) throw new Error("Missing All day switch");
      await click(toggle);
      await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
      const task = (await store.readTask(parent.url)).task;
      expect(task.allDay).toBeUndefined();
      expect(task.dueDate).toEqual(new Date("2026-11-03T00:00:00-08:00"));
    } finally {
      process.env.TZ = previous;
    }
  });
  it("refreshes the clock for a custom reminder that stays focused across midnight", async () => {
    const label = "Custom reminder";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-01T10:00:00Z"));
    const { parent, store } = await setup();
    await cache.updateTask(parent, (task) => {
      task.dueDate = new Date("2026-11-10T17:00:00Z");
    });
    const { host } = await mount(h(Detail, { url: parent.url }));
    const add = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Add reminder",
    );
    if (!add) throw new Error("Missing Add reminder");
    await click(add);
    const custom = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Custom…",
    );
    if (!custom) throw new Error("Missing Custom reminder");
    await click(custom);
    const fieldLabel = [...document.querySelectorAll("label")].find(
      (element) => element.textContent === label,
    );
    const field = fieldLabel && document.getElementById(fieldLabel.htmlFor);
    if (!(field instanceof HTMLInputElement)) throw new Error(`Missing ${label}`);
    await act(() => field.focus());
    vi.setSystemTime(new Date("2026-11-02T10:00:00Z"));
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "tomorrow 9am",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(field.closest("form")?.textContent).toContain("3 November 2026");
    await act(() => field.blur());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const task = (await store.readTask(parent.url)).task;
    expect(task.reminders[0]?.time).toEqual(new Date(2026, 10, 3, 9));
  });
  it("offers notification permission after a reminder is saved", async () => {
    const { parent, store } = await setup();
    offerNotificationPermission.mockClear();
    await mount(h(Detail, { url: parent.url }));
    const addButton = () =>
      [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Add reminder",
      );
    // Without a due date there is nothing to save, so nothing is offered.
    expect(addButton()).toBeUndefined();
    await act(() =>
      cache.updateTask(parent, (task) => {
        task.dueDate = new Date("2026-11-10T17:00:00Z");
      }),
    );
    const add = addButton();
    if (!add) throw new Error("Missing Add reminder");
    await click(add);
    const hourBefore = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "1 hour before",
    );
    if (!hourBefore) throw new Error("Missing 1 hour before");
    let savingAtOffer: string[] | undefined;
    offerNotificationPermission.mockImplementationOnce(() => {
      savingAtOffer = [...cache.getSnapshot().saving];
    });
    await click(hourBefore);
    await act(() => vi.waitFor(() => expect(offerNotificationPermission).toHaveBeenCalledOnce()));
    // Offered only once the write settled.
    expect(savingAtOffer).toEqual([]);
    expect((await store.readTask(parent.url)).task.reminders).toMatchObject([{ offset: "-PT1H" }]);
  });
  it("interprets a relative due-date draft at commit time after midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-01T23:59:00Z"));
    const { parent, store } = await setup();
    await mount(h(Detail, { url: parent.url }));
    const field = await openDue();
    await type(field, "tomorrow");
    vi.setSystemTime(new Date("2026-11-02T00:01:00Z"));
    await enter(field);
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(parent.url)).task.allDay).toBe("2026-11-03");
  });
  it("saves yearly recurrence and humanises the date-only marker after a zone change", async () => {
    const { parent, store } = await setup();
    const previous = process.env.TZ;
    try {
      process.env.TZ = "Asia/Tokyo";
      await cache.updateTask(parent, (task) => {
        task.allDay = "2026-11-03";
      });
      process.env.TZ = "America/Los_Angeles";
      const { host } = await mount(h(Detail, { url: parent.url }));
      const repeat = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Repeat",
      );
      if (!repeat) throw new Error("Missing Repeat");
      await click(repeat);
      const frequency = document.querySelector<HTMLSelectElement>('select[id$="-frequency"]');
      if (!frequency) throw new Error("Missing frequency");
      await act(() => {
        frequency.value = "YEARLY";
        frequency.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
      expect((await store.readTask(parent.url)).task.recurrence?.frequency).toBe("YEARLY");
      expect(host.textContent).toContain("Every year on 3 Nov");
      expect(document.querySelector('[role="alert"]')).toBeNull();
    } finally {
      process.env.TZ = previous;
    }
  });
  it("completes and reopens a child that belongs to another project", async () => {
    const { parent, target, inbox, store } = await setup();
    const child = await cache.createTask(inbox, { title: "Child", parent: parent.task.id });
    if (!child) throw new Error("Missing child");
    const moved = await cache.moveTaskToProject(child, target);
    if (!moved) throw new Error("Missing moved child");
    const { host } = await mount(h(Detail, { url: parent.url }));
    expect(host.textContent).toContain("0/1");
    await click(host.querySelector("input[aria-label=\"Complete 'Child'\"]") as Element);
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(moved.url)).task.state).toBe("closed");
    expect(host.textContent).toContain("1/1");
    expect((await store.readTask(parent.url)).task.state).toBe("open");
    await click(host.querySelector("input[aria-label=\"Reopen 'Child'\"]") as Element);
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(moved.url)).task.state).toBe("open");
  });

  it.each([
    "Task title",
    "Description",
  ])("keeps a newer %s draft when an earlier save rolls back", async (label) => {
    const { pod, parent, failures, store } = await setup();
    const gate = deferred<Response>();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === parent.url ? gate.promise : undefined;
    await mount(h(Detail, { url: parent.url }));
    const field = textarea(label);
    await act(() => field.focus());
    await type(field, "First submission");
    await act(() => field.blur());
    await act(() => field.focus());
    await type(field, "Newer draft");
    await act(() => gate.resolve(new Response(null, { status: 503 })));
    await act(() => vi.waitFor(() => expect(failures).toHaveBeenCalledOnce()));
    expect(field.value).toBe("Newer draft");
    pod.intercept = undefined;
    await act(() => field.blur());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const task = (await store.readTask(parent.url)).task;
    expect(label === "Task title" ? task.title : task.description).toBe("Newer draft");
  });

  it.each([
    "Task title",
    "Description",
  ])("puts %s back in the field when its save fails, and Retry saves it", async (label) => {
    // The typed text used to survive only inside the message's Retry button.
    const { pod, store, parent, failures } = await setup();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === parent.url
        ? new Response(null, { status: 503 })
        : undefined;
    await mount(h(Detail, { url: parent.url }));
    const field = textarea(label);
    await act(() => field.focus());
    await type(field, "Failed text");
    await act(() => field.blur());
    await act(() => vi.waitFor(() => expect(failures).toHaveBeenCalledOnce()));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(field.value).toBe("Failed text");
    expect(leavingNeedsWarning()).toBe(true);
    expect(sessionStorage.length).toBe(1);
    pod.intercept = undefined;
    const retry = failures.mock.calls[0]?.[1] as () => void;
    await act(() => retry());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const { task } = await store.readTask(parent.url);
    expect(label === "Task title" ? task.title : task.description).toBe("Failed text");
    expect(leavingNeedsWarning()).toBe(false);
    expect(sessionStorage.length).toBe(0);
  });

  const offered = (call = -1) =>
    vi.mocked(toast.info).mock.calls.at(call)?.[1] as unknown as {
      id: string;
      action: { onClick: () => void };
      cancel: { onClick: () => void };
    };
  const idle = () => act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  const draftOf = (parent: StoredTask, label: string) =>
    `suite.tasks.draft.v1:${webId}:${parent.url} ${label === "Task title" ? "title" : "description"}`;

  // The typed text used to vanish from the field, and the next keystroke deleted its draft.
  it.each([
    "Task title",
    "Description",
  ])("offers the typed %s when its save meets someone else's change, and keeps it through more typing", async (label) => {
    const { store, parent, failures } = await setup();
    const read = async () => {
      const { task } = await store.readTask(parent.url);
      return label === "Task title" ? task.title : task.description;
    };
    const first = await mount(h(Detail, { url: parent.url }));
    const field = textarea(label);
    await act(() => field.focus());
    await type(field, "My long text");
    await store.updateTask(await store.readTask(parent.url), (task) => {
      if (label === "Task title") task.title = "Their text";
      else task.description = "Their text";
    });
    await act(() => field.blur());
    await act(() => vi.waitFor(() => expect(failures).toHaveBeenCalledOnce()));
    await idle();
    expect(field.value).toBe("Their text");
    expect(toast.info).toHaveBeenCalledOnce();
    await act(() => field.focus());
    await type(field, "Their text!");
    await act(() => field.blur());
    await idle();
    expect(await read()).toBe("Their text!");
    expect(sessionStorage.getItem(draftOf(parent, label))).toContain("My long text");
    // Switching account closes every message, which used to count as turning the text down.
    expect(offered()).not.toHaveProperty("onDismiss");
    // It is offered again the next time the task opens, a reload included.
    await first.unmount();
    vi.mocked(toast.info).mockClear();
    await mount(h(Detail, { url: parent.url }));
    expect(toast.info).toHaveBeenCalledOnce();
    vi.mocked(toast.dismiss).mockClear();
    await act(() => offered().action.onClick());
    await idle();
    expect(await read()).toBe("My long text");
    expect(textarea(label).value).toBe("My long text");
    expect(sessionStorage.length).toBe(0);
  });

  it("offers each text that lost to a change elsewhere by itself", async () => {
    const { store, parent } = await setup();
    await mount(h(Detail, { url: parent.url }));
    const field = textarea("Description");
    const lose = async (mine: string, theirs: string) => {
      await act(() => field.focus());
      await type(field, mine);
      await store.updateTask(await store.readTask(parent.url), (task) => {
        task.description = theirs;
      });
      await act(() => field.blur());
      await idle();
      expect(field.value).toBe(theirs);
      expect((await store.readTask(parent.url)).task.description).toBe(theirs);
    };
    await lose("Mine", "Theirs");
    await lose("Mine again", "Theirs again");
    // Turning one down leaves the other and new typing.
    expect(offered(-2).id).not.toBe(offered().id);
    await type(field, "Newest");
    await act(() => offered(-2).cancel.onClick());
    await act(() => offered(-2).cancel.onClick());
    const kept = sessionStorage.getItem(draftOf(parent, "Description")) ?? "";
    expect(kept).toContain("Newest");
    expect(kept).toContain("Mine again");
    expect(kept).not.toContain('Mine\\"');
  });

  it("withdraws the offer when Retry saves the same text", async () => {
    const { store, parent, failures } = await setup();
    await mount(h(Detail, { url: parent.url }));
    const field = textarea("Description");
    await act(() => field.focus());
    await type(field, "Mine");
    await store.updateTask(await store.readTask(parent.url), (task) => {
      task.description = "Theirs";
    });
    await act(() => field.blur());
    await act(() => vi.waitFor(() => expect(failures).toHaveBeenCalledOnce()));
    await idle();
    vi.mocked(toast.dismiss).mockClear();
    const retry = failures.mock.calls[0]?.[1] as () => void;
    await act(() => retry());
    await idle();
    expect((await store.readTask(parent.url)).task.description).toBe("Mine");
    expect(toast.dismiss).toHaveBeenCalledWith(offered().id);
    expect(sessionStorage.length).toBe(0);
  });

  it("puts the last of two failed saves back in the field without blaming anyone else", async () => {
    const { pod, parent, failures } = await setup();
    const gate = deferred<Response>();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === parent.url ? gate.promise : undefined;
    await mount(h(Detail, { url: parent.url }));
    const field = textarea("Description");
    for (const text of ["First", "Second"]) {
      await act(() => field.focus());
      await type(field, text);
      await act(() => field.blur());
    }
    await act(() => gate.resolve(new Response(null, { status: 503 })));
    await act(() => vi.waitFor(() => expect(failures).toHaveBeenCalledTimes(2)));
    await idle();
    expect(field.value).toBe("Second");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("keeps newer words in the field when the older ones are saved, and saves them next", async () => {
    const { pod, store, parent } = await setup();
    const gate = deferred<undefined>();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === parent.url ? gate.promise : undefined;
    await mount(h(Detail, { url: parent.url }));
    const field = textarea("Description");
    await act(() => field.focus());
    await type(field, "First");
    await act(() => field.blur());
    await act(() => field.focus());
    await type(field, "Second");
    await act(() => gate.resolve(undefined));
    await idle();
    expect(field.value).toBe("Second");
    expect(JSON.parse(sessionStorage.getItem(draftOf(parent, "Description")) ?? "{}")).toEqual({
      text: "Second",
      base: "First",
    });
    await act(() => field.blur());
    await idle();
    expect((await store.readTask(parent.url)).task.description).toBe("Second");
    expect(toast.info).not.toHaveBeenCalled();
    // Typing and undoing it leaves nothing to save.
    const writes = () => pod.requests.filter((request) => request.method === "PUT").length;
    const before = writes();
    await act(() => field.focus());
    await type(field, "Second thoughts");
    await type(field, "Second");
    await act(() => field.blur());
    expect(writes()).toBe(before);
    expect(sessionStorage.length).toBe(0);
  });

  it("waits for a save that is still running before it offers a leftover text", async () => {
    const { pod, parent } = await setup();
    sessionStorage.setItem(
      draftOf(parent, "Description"),
      JSON.stringify({ text: "Mine", base: "An older text" }),
    );
    const gate = deferred<undefined>();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === parent.url ? gate.promise : undefined;
    void cache.updateTask(parent, (task) => {
      task.allDay = "2026-11-04";
    });
    await mount(h(Detail, { url: parent.url }));
    expect(textarea("Description").value).toBe("Confirmed description");
    expect(toast.info).not.toHaveBeenCalled();
    await act(() => gate.resolve(undefined));
    await idle();
    expect(toast.info).toHaveBeenCalledOnce();
  });

  it("does not write typed text back to storage after signing out has cleared it", async () => {
    const { pod, parent } = await setup();
    const mounted = await mount(h(Detail, { url: parent.url }));
    await type(textarea("Description"), "Private words");
    expect(sessionStorage.length).toBe(1);
    // Sign-out clears drafts while Tasks is still open, and ends the session.
    sessionStorage.clear();
    pod.intercept = () => new Response(null, { status: 401 });
    await mounted.unmount();
    await idle();
    expect(sessionStorage.length).toBe(0);
  });

  it("does not let Retry put older words over newer ones", async () => {
    const { pod, store, parent, failures } = await setup();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === parent.url
        ? new Response(null, { status: 503 })
        : undefined;
    await mount(h(Detail, { url: parent.url }));
    const field = textarea("Description");
    await act(() => field.focus());
    await type(field, "Older");
    await act(() => field.blur());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    pod.intercept = undefined;
    await type(field, "Newer");
    const retry = failures.mock.calls[0]?.[1] as () => void;
    await act(() => retry());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(parent.url)).task.description).toBe("Newer");
    expect(sessionStorage.length).toBe(0);
  });
});

describe("detail layout and drafts", () => {
  it("puts the date, priority, project, labels and reminder above the description, comments last", async () => {
    const { parent } = await setup();
    const { host } = await mount(h(Detail, { url: parent.url }));
    const names = [...host.querySelectorAll(".tsk-detail-property > span")].map((label) =>
      label.textContent?.trim(),
    );
    expect(names).toEqual(["Due", "Priority", "Project", "Labels", "Reminder"]);
    const order = [
      ".tsk-detail-title",
      ".tsk-detail-properties",
      ".tsk-detail-description",
      ".tsk-detail-subtasks",
      ".tsk-attachments",
      ".tsk-comments",
    ].map((selector) => host.querySelector(selector) as Element);
    for (const [index, element] of order.slice(1).entries())
      expect(
        (order[index] as Element).compareDocumentPosition(element) &
          window.Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    // All day, Repeat and Add reminder need a date, so they wait for one.
    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(host.textContent).toContain("Set a due date to add reminders.");
  });

  it("shows the description as formatted text with working links and mentions until it is edited", async () => {
    const { parent } = await setup();
    const link = "https://alice.example/notes/plan.ttl";
    await cache.updateTask(parent, (task) => {
      task.description = `**Bold** and https://a.example/x\n\n- one\n- two\n\nAsk @[Plan](${link} "chip:note")`;
    });
    const { host } = await mount(h(Detail, { url: parent.url }));
    const text = host.querySelector(".tsk-detail-description-text") as Element;
    expect(text.querySelector("strong")?.textContent).toBe("Bold");
    expect(text.querySelectorAll("li")).toHaveLength(2);
    const address = text.querySelector<HTMLAnchorElement>('a[href="https://a.example/x"]');
    expect(address?.target).toBe("_blank");
    expect(address?.rel).toContain("noopener");
    expect(text.textContent).toContain("Plan");
    expect(text.textContent).not.toContain("chip:note");
    await click(
      [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Edit description",
      ) as Element,
    );
    await act(() => vi.waitFor(() => expect(document.activeElement).toBe(textarea("Description"))));
    expect(textarea("Description").value).toContain("**Bold**");
    expect(host.querySelector(".tsk-detail-description-text")).toBeNull();
  });

  it.each([
    ["the pane closing", "Task title"],
    ["the pane closing", "Description"],
    ["the page being left", "Description"],
  ])("saves what was typed on %s (%s), without a blur", async (how, label) => {
    const { parent, store } = await setup();
    const mounted = await mount(h(Detail, { url: parent.url }));
    await type(textarea(label), "Typed just now");
    if (how === "the pane closing") await mounted.unmount();
    else await act(() => void window.dispatchEvent(new Event("pagehide")));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const { task } = await store.readTask(parent.url);
    expect(label === "Task title" ? task.title : task.description).toBe("Typed just now");
    expect(sessionStorage.length).toBe(0);
  });

  it("recovers text left over from a reload, and saves it", async () => {
    const { parent, store } = await setup();
    sessionStorage.setItem(
      `suite.tasks.draft.v1:${webId}:${parent.url} description`,
      JSON.stringify({ text: "Before the reload" }),
    );
    await mount(h(Detail, { url: parent.url }));
    expect(textarea("Description").value).toBe("Before the reload");
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(parent.url)).task.description).toBe("Before the reload");
    expect(sessionStorage.length).toBe(0);
  });

  /** The page goes away with its save still being sent, and another load reads the pod afresh. */
  async function reloadWhileSaving(arrives: boolean) {
    const { parent, pod } = await setup();
    const first = await mount(h(Detail, { url: parent.url }));
    await type(textarea("Description"), "Typed before the reload");
    const sent: { keepalive?: boolean; body: string }[] = [];
    pod.intercept = (request) => {
      if (request.method !== "PUT" || request.url !== parent.url) return undefined;
      sent.push(request);
      if (arrives) pod.seed(request.url, request.body);
      return new Promise(() => {});
    };
    await act(() => void window.dispatchEvent(new Event("pagehide")));
    await act(() => vi.waitFor(() => expect(sent).toHaveLength(1)));
    // The pane's own clean-up never runs on a real reload; here it must not lose the draft either.
    await first.unmount();
    pod.intercept = undefined;
    const store = frameStore(pod);
    cache = new TasksCache(store, vi.fn(), webId);
    await cache.start();
    await cache.loadTasks(cache.getSnapshot().projects[0] as StoredProject);
    return { parent, pod, store, sent };
  }

  it("still has the text after a reload that cut its save off", async () => {
    // Leaving used to clear the draft before the save had been sent.
    const { parent, store, sent } = await reloadWhileSaving(false);
    expect(sent[0]?.keepalive).toBe(true);
    expect(sessionStorage.length).toBe(1);
    await mount(h(Detail, { url: parent.url }));
    expect(textarea("Description").value).toBe("Typed before the reload");
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(parent.url)).task.description).toBe("Typed before the reload");
    expect(sessionStorage.length).toBe(0);
  });

  it("drops the draft without another write when the save did arrive", async () => {
    const { parent, pod } = await reloadWhileSaving(true);
    const writes = () => pod.requests.filter((request) => request.method === "PUT").length;
    const before = writes();
    await mount(h(Detail, { url: parent.url }));
    expect(textarea("Description").value).toBe("Typed before the reload");
    expect(sessionStorage.length).toBe(0);
    expect(writes()).toBe(before);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it.each([
    "Use my text",
    "Discard",
  ])("offers a leftover draft when the pod's text changed meanwhile (%s)", async (choice) => {
    const { parent, store } = await setup();
    const key = `suite.tasks.draft.v1:${webId}:${parent.url} description`;
    sessionStorage.setItem(key, JSON.stringify({ text: "Mine", base: "An older text" }));
    await mount(h(Detail, { url: parent.url }));
    expect(textarea("Description").value).toBe("Confirmed description");
    expect(sessionStorage.length).toBe(1);
    expect(toast.info).toHaveBeenCalledOnce();
    const options = vi.mocked(toast.info).mock.calls[0]?.[1] as unknown as {
      action: { onClick: () => void };
      cancel: { onClick: () => void };
    };
    await act(() => (choice === "Discard" ? options.cancel.onClick() : options.action.onClick()));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect((await store.readTask(parent.url)).task.description).toBe(
      choice === "Discard" ? "Confirmed description" : "Mine",
    );
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps an unsent comment for the next time the task opens, and drops it once sent", async () => {
    const { parent } = await setup();
    const comment = () =>
      document.querySelector<HTMLTextAreaElement>(".tsk-comments textarea") as HTMLTextAreaElement;
    const ready = () => act(() => vi.waitFor(() => expect(comment()).toBeTruthy()));
    const first = await mount(h(Detail, { url: parent.url }));
    await ready();
    await type(comment(), "Half a comment");
    await first.unmount();
    await mount(h(Detail, { url: parent.url }));
    await ready();
    expect(comment().value).toBe("Half a comment");
    await act(() =>
      comment().form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await act(() => vi.waitFor(() => expect(comment().value).toBe("")));
    expect(sessionStorage.length).toBe(0);
  });

  it("does not raise a phone's keyboard when a task opens", async () => {
    const { parent } = await setup();
    const original = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      ...original(query),
      matches: query.includes("coarse"),
    }));
    const { host } = await mount(h(Detail, { url: parent.url }));
    expect(document.activeElement).toBe(host.querySelector(".tsk-detail"));
  });
});

describe("persistent detail route ownership", () => {
  it.each([
    "close",
    "other-task",
    "other-route",
    "unmount",
  ])("does not reopen a delayed move after %s", async (action) => {
    const { pod, parent, target, inbox } = await setup();
    const second = (await cache.createTask(inbox, { title: "Second" })) as StoredTask;
    const gate = deferred<Response | undefined>();
    pod.intercept = (request) =>
      request.method === "DELETE" && request.url === parent.url ? gate.promise : undefined;
    const moving = vi.spyOn(cache, "moveTaskToProject");
    const mounted = await mount(h(TasksApp, null, "List"));
    await moveFromDetails();
    expect(moving).toHaveBeenCalledOnce();
    expect(moving.mock.calls[0]?.map((item) => item.url)).toEqual([parent.url, target.url]);
    if (action === "close") await navigate("/tasks/inbox", "keep=value");
    else if (action === "other-task")
      await navigate("/tasks/inbox", `task=${encodeRef(second.url)}`);
    else if (action === "other-route") await navigate("/tasks/today");
    else await mounted.unmount();
    await act(async () => {
      gate.resolve(undefined);
      await moving.mock.results[0]?.value;
    });
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("opens a task that search or another app links to by its subject", async () => {
    const { parent } = await setup();
    // Those links end in "#it". The pane used to say that the item isn't here any more.
    route = { pathname: "/tasks/inbox", query: `task=${encodeRef(`${parent.url}#it`)}` };
    await mount(h(TasksApp, null, "List"));
    expect(document.querySelector(".tsk-detail")?.textContent).toContain("Confirmed description");
  });

  it.each([false, true])("updates the selected URL after a move (retry: %s)", async (retrying) => {
    const { pod, parent, target, failures, inbox } = await setup();
    await mount(h(TasksApp, null, "List"));
    if (retrying)
      pod.intercept = (request) =>
        request.method === "DELETE" && request.url === parent.url
          ? new Response(null, { status: 503 })
          : undefined;
    await moveFromDetails();
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    if (retrying) {
      expect(replaceState).not.toHaveBeenCalled();
      pod.intercept = undefined;
      const retry = failures.mock.calls[0]?.[1] as () => void;
      await act(() => retry());
      await act(() => vi.waitFor(() => expect(replaceState).toHaveBeenCalledOnce()));
    }
    expect(replaceState).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
    const href = replaceState.mock.calls[0]?.[2] as string;
    const next = new URL(href, "https://suite.example");
    const movedUrl = decodeRef(next.searchParams.get("task") as string);
    expect(next.pathname).toBe("/tasks/inbox");
    expect(next.searchParams.get("keep")).toBe("value");
    expect(cache.getSnapshot().tasks[target.url]?.items[0]?.url).toBe(movedUrl);
    expect(
      cache.getSnapshot().tasks[inbox.url]?.items.some((task) => task.url === parent.url),
    ).toBe(false);
    await navigate(next.pathname, next.search.slice(1));
    expect(textarea("Task title").value).toBe("Parent");
  });
});
