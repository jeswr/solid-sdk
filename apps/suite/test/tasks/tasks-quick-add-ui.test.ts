// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import "./en-gb-reader";
import { act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Composer } from "../../src/apps/tasks/components/composer/composer";
import { duePresets } from "../../src/apps/tasks/components/due-presets";
import { TASKS_SHORTCUTS, TasksShortcutHelp } from "../../src/apps/tasks/components/shortcut-help";
import {
  parseTypedDue,
  ReschedulePopover,
} from "../../src/apps/tasks/components/views/reschedule-popover";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import type { TaskView } from "../../src/apps/tasks/lib/views/types";
import { isEditing } from "../../src/apps/tasks/state/add-focus";
import { TaskListFocus } from "../../src/apps/tasks/state/list-focus";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { clearTaskDue, rescheduleTasks, setTaskDue } from "../../src/apps/tasks/state/view-actions";
import { ShortcutsProvider, useRegisteredShortcuts } from "../../src/shell/shortcuts/provider";
import type { Pod } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
let pod: Pod;
let inbox: StoredProject;
let host: HTMLElement;
let root: Root;
let coarse = false;
const now = new Date("2026-11-02T10:00:00Z");
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({ cache, projects: cache.getSnapshot().projects, webId: "https://a.example/" }),
}));
vi.mock("../../src/apps/tasks/state/clock", () => ({ useNow: () => now }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "@jeswr/suite-ui";

const one = <T extends Element = HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing ${selector}`);
  return found;
};
const title = () => one<HTMLTextAreaElement>(".tsk-title-box textarea");
const options = () =>
  [...document.querySelectorAll('[role="option"]')].map((item) => item.textContent?.trim());
const press = (element: Element, key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  });
const click = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
const type = (element: HTMLTextAreaElement | HTMLInputElement, text: string, caret = text.length) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set?.call(
      element,
      text,
    );
    element.setSelectionRange(caret, caret);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const render = (node: ReactNode) => act(async () => root.render(node));
const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find((item) =>
    [item.getAttribute("aria-label"), item.textContent?.trim(), item.title].some(
      (text) => text === name || (text ?? "").startsWith(`${name}M`),
    ),
  );
  if (!found) throw new Error(`Missing button ${name}`);
  return found;
};
const view = (name: string) =>
  cache.getSnapshot().views.find((item) => item.title === name) as TaskView;

beforeEach(async () => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  coarse = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) =>
    Object.assign(new EventTarget(), { matches: query.includes("coarse") && coarse }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  ({ cache, inbox, pod } = await frameCache());
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("quick add", () => {
  const composer = (props: Partial<Parameters<typeof Composer>[0]> = {}) =>
    render(h(Composer, { project: inbox, onClose: vi.fn(), ...props }));

  it("marks the words it understood without changing the typed text", async () => {
    await composer();
    await type(title(), "Pay rent tomorrow #Inbox p1");
    expect(
      [...document.querySelectorAll("mark")].map((mark) => [mark.dataset.kind, mark.textContent]),
    ).toEqual([
      ["due", "tomorrow"],
      ["project", "#Inbox"],
      ["priority", "p1"],
    ]);
    expect(title().value).toBe("Pay rent tomorrow #Inbox p1");
  });

  it("completes projects, labels and priorities from the keyboard, and submits once none is open", async () => {
    await cache.createProject("Lisbon weekend");
    await cache.ensureLabels(inbox, ["bills"]);
    await composer({ project: cache.getSnapshot().projects[0] as StoredProject });
    await type(title(), "Pack #");
    expect(options()).toEqual(["Inbox", "Lisbon weekend"]);
    expect(one('[role="listbox"]').getAttribute("aria-label")).toBe("Projects");
    await press(title(), "ArrowUp");
    expect(one('[aria-selected="true"]').textContent).toContain("Lisbon weekend");
    expect(title().getAttribute("aria-activedescendant")).toBe(one('[aria-selected="true"]').id);
    await press(title(), "ArrowDown");
    await press(title(), "ArrowDown");
    await press(title(), "Tab");
    // A name with a space cannot be typed as one word, so the project is set beside the title.
    expect(title().value).toBe("Pack ");
    expect(one('[aria-label="Project"]').textContent).toContain("Lisbon weekend");
    await type(title(), "Pack @b");
    await act(async () => {
      one('[role="option"]').dispatchEvent(new Event("pointermove", { bubbles: true }));
      one('[role="option"]').dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
      );
    });
    await click(one('[role="option"]'));
    expect(title().value).toBe("Pack @bills ");
    await act(async () => {
      await vi.waitFor(() => expect(document.activeElement).toBe(title()));
    });
    await type(title(), "Pack @bills !");
    expect(options()[0]).toBe("Priority 1");
    expect(document.querySelector('[aria-selected="true"]')).toBeNull();
    await press(title(), "ArrowDown");
    await press(title(), "Enter");
    expect(title().value).toBe("Pack @bills p1 ");
    expect(cache.getSnapshot().views).toHaveLength(0);
    await press(title(), "Enter");
    await act(async () => {
      await vi.waitFor(() => expect(one(".tsk-composer-status").textContent).toBe("Added 'Pack'"));
    });
    expect(view("Pack")).toMatchObject({ priority: 1, projectTitle: "Lisbon weekend" });
  });

  it.each([
    "Fix bug #12",
    "Wow !",
  ])("Enter adds '%s' as typed, whatever is suggested", async (typed) => {
    // Enter used to take the first suggestion, so the title lost "#12" or gained a priority.
    await cache.createProject("Project 12 plan");
    await composer();
    await type(title(), typed);
    expect(options()).not.toEqual([]);
    await press(title(), "Enter");
    await act(async () => {
      await vi.waitFor(() => expect(cache.getSnapshot().views).toHaveLength(1));
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    });
    const [task] = cache.getSnapshot().views;
    expect(task).toMatchObject({ title: typed, projectTitle: "Inbox", priority: 4 });
  });

  it("sets a label whose name has a space beside the title", async () => {
    await cache.ensureLabels(inbox, ["on hold"]);
    await composer({ project: cache.getSnapshot().projects[0] as StoredProject });
    await type(title(), "Call @on");
    await press(title(), "Enter");
    expect(title().value).toBe("Call ");
    expect(one(".tsk-composer-chips").textContent).toContain("@on hold");
  });

  it("closes suggestions with Escape before the composer, and on blur or a selection", async () => {
    const onClose = vi.fn();
    await composer({ onClose });
    await type(title(), "Pay !");
    expect(options()).not.toEqual([]);
    await press(title(), "Escape");
    expect(options()).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    await click(title());
    expect(options()).not.toEqual([]);
    await act(async () => title().blur());
    expect(options()).toEqual([]);
    title().setSelectionRange(0, 3);
    await click(title());
    expect(options()).toEqual([]);
    await type(title(), "");
    await press(title(), "Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says how many suggestions there are", async () => {
    await composer();
    await type(title(), "Pay !hour");
    expect(document.body.textContent).toContain("1 suggestion, use the arrow keys");
    await type(title(), "Pay !p");
    expect(document.body.textContent).toContain("4 suggestions, use the arrow keys");
  });

  it.each([
    "is opened after the task is saved",
    "was opened before the task is saved",
  ])("comes back empty when the view changed during the save and it %s", async (when) => {
    // The draft used to come back, and Enter added the task a second time.
    const gate = Promise.withResolvers<Response | undefined>();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url.includes("/inbox/") ? gate.promise : undefined;
    await composer();
    await type(title(), "Pay rent");
    await press(title(), "Enter");
    await render(null);
    expect(sessionStorage.length).toBe(1);
    const early = when.startsWith("was");
    if (early) {
      await composer();
      expect(title().value).toBe("Pay rent");
    }
    await act(async () => {
      gate.resolve(undefined);
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    });
    if (!early) await composer();
    await act(async () => {
      await vi.waitFor(() => expect(title().value).toBe(""));
    });
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps words typed in that place after the view changed", async () => {
    const gate = Promise.withResolvers<Response | undefined>();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url.includes("/inbox/") ? gate.promise : undefined;
    await composer();
    await type(title(), "Pay rent");
    await press(title(), "Enter");
    await render(null);
    await composer();
    await type(title(), "Pay rent and bills");
    await act(async () => {
      gate.resolve(undefined);
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    });
    expect(title().value).toBe("Pay rent and bills");
    expect(sessionStorage.length).toBe(1);
  });

  it("saves the description, submits with Ctrl+Enter and keeps the view's label for the next task", async () => {
    await composer({ labels: ["bills"] });
    expect(one(".tsk-composer-chips").textContent).toContain("@bills");
    await type(title(), "Pay rent");
    const description = one<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    await type(description, "To [the agent](https://agent.example/)");
    await press(description, "Enter", { ctrlKey: true });
    await act(async () => {
      await vi.waitFor(() => expect(title().value).toBe(""));
    });
    expect(description.value).toBe("");
    expect(one(".tsk-composer-chips").textContent).toContain("@bills");
    const [item] = await cache.store.listTasks(inbox.tracker.stateStore as string);
    expect(item?.task.description).toBe("To [the agent](https://agent.example/)");
    const label = cache.getSnapshot().projects[0]?.tracker.labels[0];
    expect(label?.name).toBe("bills");
    expect(item?.task.types.has(label?.id as string)).toBe(true);
  });

  it("brings typed text back after a reload, and forgets it once discarded", async () => {
    const onClose = vi.fn();
    await composer({ onClose });
    await type(title(), "Half a thought");
    await type(one<HTMLTextAreaElement>('textarea[aria-label="Description"]'), "and why");
    // Unmounting without an answer is what a reload or a click on another view does.
    await render(null);
    await composer({ onClose });
    expect(title().value).toBe("Half a thought");
    expect(one<HTMLTextAreaElement>('textarea[aria-label="Description"]').value).toBe("and why");
    await press(one("fieldset button"), "Escape");
    await click(button("Discard"));
    expect(onClose).toHaveBeenCalledOnce();
    await render(null);
    await composer({ onClose });
    expect(title().value).toBe("");
  });
});

describe("due dates", () => {
  it("names the weekend and next Monday from any day", () => {
    const names = (day: string) =>
      duePresets(new Date(`${day}T10:00:00`)).map((item) => `${item.label} ${item.dayKey}`);
    expect(names("2026-11-02")).toEqual([
      "Today 2026-11-02",
      "Tomorrow 2026-11-03",
      "This weekend 2026-11-07",
      "Next week 2026-11-09",
    ]);
    expect(names("2026-11-06")).toEqual([
      "Today 2026-11-06",
      "Tomorrow 2026-11-07",
      "Next week 2026-11-09",
    ]);
    expect(names("2026-11-08")).toEqual([
      "Today 2026-11-08",
      "Tomorrow 2026-11-09",
      "Next weekend 2026-11-14",
    ]);
  });

  it("reads whole phrases only", () => {
    expect(parseTypedDue("tomorrow 5pm", now)?.date.getHours()).toBe(17);
    expect(parseTypedDue("every other Monday", now)?.recurrence).toMatchObject({ interval: 2 });
    expect(parseTypedDue("tomorrow maybe", now)).toBeUndefined();
    expect(parseTypedDue("this week next Monday", now)).toBeUndefined();
  });

  function popover(props: Partial<Parameters<typeof ReschedulePopover>[0]> = {}) {
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    const element = (open: boolean) =>
      h(
        ReschedulePopover,
        { open, onOpenChange, onSelect, ...props } as Parameters<typeof ReschedulePopover>[0],
        h("span", null, "anchor"),
      );
    return { onSelect, onOpenChange, element };
  }
  const submitDate = () =>
    act(async () => {
      one(".tsk-typed-date").dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });

  it("takes a typed date, says when it cannot read one, and starts empty next time", async () => {
    const onDue = vi.fn();
    const { onOpenChange, element } = popover({ onDue });
    await render(element(true));
    const field = one<HTMLInputElement>('[aria-label="Type a date"]');
    await submitDate();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await type(field, "whenever");
    await submitDate();
    expect(one('[role="alert"]').textContent).toContain("Not a date Tasks can read");
    expect(onDue).not.toHaveBeenCalled();
    await type(field, "every other Friday");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await submitDate();
    expect(onDue).toHaveBeenCalledWith(
      expect.objectContaining({ recurrence: expect.objectContaining({ interval: 2 }) }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await render(element(false));
    await render(element(true));
    expect(one<HTMLInputElement>('[aria-label="Type a date"]').value).toBe("");
  });

  it("falls back to the day when only a day can be used", async () => {
    const { onSelect, element } = popover();
    await render(element(true));
    await type(one<HTMLInputElement>('[aria-label="Type a date"]'), "30 Nov 2026 5pm");
    await submitDate();
    await type(one<HTMLInputElement>('[aria-label="Type a date"]'), "1 Dec 2026");
    await submitDate();
    expect(onSelect.mock.calls).toEqual([["2026-11-30"], ["2026-12-01"]]);
  });

  it("offers the presets first on a touch screen, and clearing only when there is a date", async () => {
    coarse = true;
    const onClear = vi.fn();
    const { onSelect, element } = popover({ onClear });
    await render(element(true));
    expect(document.activeElement?.textContent).toContain("Today");
    await click(button("No due date"));
    expect(onClear).toHaveBeenCalledOnce();
    await click(button("Today"));
    expect(onSelect).toHaveBeenCalledWith("2026-11-02");
  });
});

describe("changing a due date from the list", () => {
  const api = () => ({
    ...cache.getSnapshot(),
    cache,
    updateTask: cache.updateTask.bind(cache),
  });
  const undo = () =>
    act(async () => {
      const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1] as unknown as {
        action: { onClick: () => void };
      };
      options.action.onClick();
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    });
  const context = () => api() as never;

  it("moves, sets and clears a date, and Undo puts the old one back", async () => {
    await cache.createTask(inbox, {
      title: "Rent",
      allDay: "2026-11-02",
      recurrence: { frequency: "MONTHLY", interval: 1 } as never,
    });
    await rescheduleTasks([view("Rent")], "2026-11-05", context());
    expect(toast.success).toHaveBeenLastCalledWith("Moved to Thu 5 Nov", expect.anything());
    expect(view("Rent").allDay).toBe("2026-11-05");
    await undo();
    expect(view("Rent").allDay).toBe("2026-11-02");
    await setTaskDue(
      view("Rent"),
      {
        date: new Date("2026-11-06T17:00:00"),
        recurrence: { frequency: "DAILY", interval: 1 } as never,
      },
      context(),
    );
    expect(view("Rent").allDay).toBeUndefined();
    expect(view("Rent").due?.getHours()).toBe(17);
    await setTaskDue(
      view("Rent"),
      { date: new Date("2026-11-07T00:00:00"), allDay: "2026-11-07" },
      context(),
    );
    expect(view("Rent").recurring).toBe(true);
    await clearTaskDue(view("Rent"), context());
    expect(toast.success).toHaveBeenLastCalledWith("Due date removed", expect.anything());
    expect(view("Rent")).toMatchObject({ due: undefined, allDay: undefined, recurring: false });
    await undo();
    expect(view("Rent")).toMatchObject({ allDay: "2026-11-07", recurring: true });
  });

  it("puts a timed date back, and offers no Undo for a change that was not saved", async () => {
    await cache.createTask(inbox, { title: "Call", due: new Date("2026-11-02T17:00:00") });
    await cache.createTask(inbox, { title: "Post", due: new Date("2026-11-02T17:00:00") });
    await rescheduleTasks([view("Call")], "2026-11-05", context());
    await undo();
    expect(view("Call").due).toEqual(new Date("2026-11-02T17:00:00"));
    vi.mocked(toast.success).mockClear();
    const broken = { ...api(), updateTask: async () => undefined } as never;
    await setTaskDue(view("Call"), { date: now }, broken);
    await clearTaskDue(view("Call"), broken);
    await rescheduleTasks([view("Call"), view("Post")], "2026-11-05", broken);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Couldn't move 2 tasks");
  });
});

describe("keyboard", () => {
  it("defers shortcuts to an open sign-in dialog even before it gets focus", () => {
    expect(isEditing(document.body)).toBe(false);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "alertdialog");
    host.append(dialog);
    expect(isEditing(document.body)).toBe(true);
    dialog.remove();
    expect(isEditing(document.body)).toBe(false);
  });

  it("starts the arrows at the current row when nothing is focused", async () => {
    await render(
      h(TaskListFocus, null, h("button", { type: "button", "data-tsk-row": "a", tabIndex: 0 })),
    );
    await press(document.body, "ArrowDown", { shiftKey: true });
    await press(document.body, "x");
    expect(document.activeElement).toBe(document.body);
    localStorage.setItem("suite.settings.shortcuts", "off");
    await press(document.body, "j");
    expect(document.activeElement).toBe(document.body);
    await press(document.body, "ArrowDown");
    expect(document.activeElement).toBe(one("[data-tsk-row]"));
    await render(h(TaskListFocus, null, "empty"));
    await act(async () => (document.activeElement as HTMLElement).blur());
    await press(document.body, "ArrowUp");
    expect(document.activeElement).toBe(document.body);
  });

  it("lists the Tasks shortcuts for the ? sheet without handling the keys", async () => {
    let listed: readonly { keys: string; group: string; when?: () => boolean; run: () => void }[] =
      [];
    function Probe() {
      listed = useRegisteredShortcuts() as unknown as typeof listed;
      return null;
    }
    await render(h(ShortcutsProvider, null, h(TasksShortcutHelp), h(Probe)));
    const tasks = listed.filter((item) => item.group === "Tasks");
    expect(tasks.map((item) => item.keys)).toEqual(TASKS_SHORTCUTS.map(([keys]) => keys));
    expect(tasks.every((item) => item.when?.() === false)).toBe(true);
    expect(tasks[0]?.run()).toBeUndefined();
  });
});
