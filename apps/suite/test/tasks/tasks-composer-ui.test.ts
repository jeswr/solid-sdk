// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import {
  addReturned,
  draftKey,
  readDraft,
  writeDraft,
} from "../../src/apps/tasks/state/session-draft";
import "./en-gb-reader";
import { BackLayerProvider, toast } from "@jeswr/suite-ui";
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddTaskRow } from "../../src/apps/tasks/components/add-task-row";
import { Composer, TASK_PLACEHOLDER } from "../../src/apps/tasks/components/composer/composer";
import {
  dictationSupported,
  type LocalRecognizer,
  localDictation,
} from "../../src/apps/tasks/lib/compose/dictation";
import { type StoredProject, TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { openSharedLayer, watchLayers } from "../../src/shell/lib/back-layer";
import { now, Pod, storage, webId } from "./pod";

let cache: TasksCache;
let inbox: StoredProject;
let host: HTMLElement;
let root: Root;
let mobile = false;
let active = true;
let pod: Pod;
let failures: ReturnType<typeof vi.fn<(error: unknown, retry: () => void) => void>>;
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    cache,
    projects: cache.getSnapshot().projects,
    groupSession: { active: () => active },
  }),
}));
function query<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing ${selector}`);
  return found;
}
function input() {
  return query<HTMLTextAreaElement>(`textarea[placeholder="${TASK_PLACEHOLDER}"]`);
}
function pastedLines() {
  return query<HTMLTextAreaElement>('textarea[aria-label="Pasted tasks"]');
}
async function type(text: string, field = input()) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function key(key: string) {
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}
/** What a screen reader hears: text marked as decoration does not count. */
function spokenText(element: Element) {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll("[aria-hidden]")) hidden.remove();
  return copy.textContent?.trim();
}
async function clickText(text: string) {
  const scope = document.querySelector('[role="alertdialog"]') ?? document;
  const button = [...scope.querySelectorAll("button")].find(
    (button) => spokenText(button) === text,
  );
  if (!button) throw new Error(`Missing button ${text}`);
  await act(async () => {
    button.click();
  });
}
async function submit(projectUrl = inbox.url, count = 1) {
  await act(async () => {
    query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => {
      expect(cache.getSnapshot().tasks[projectUrl]?.items.filter((item) => item.etag)).toHaveLength(
        count,
      );
    });
  });
}
async function paste(text: string) {
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
    input().dispatchEvent(event);
  });
}
beforeEach(async () => {
  active = true;
  sessionStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(0), 0),
  );
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: mobile }));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-01T10:00:00Z"));
  pod = new Pod();
  failures = vi.fn();
  cache = new TasksCache(
    new TaskStore({
      storage,
      webId,
      fetch: pod.fetch,
      now: () => now,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
      ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
    }),
    failures,
    webId,
  );
  await cache.start();
  const first = cache.getSnapshot().projects[0];
  if (!first) throw new Error("Expected Inbox");
  inbox = first;
  await cache.loadTasks(inbox);
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  mobile = false;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("composer component with the real cache and model", () => {
  it("keeps a suggestion's save result in the session that added it", async () => {
    const added = vi.spyOn(toast, "success").mockReturnValue("test");
    const project = await cache.createProject("Home");
    if (!project) throw new Error("Missing project");
    await cache.loadTasks(project);
    await act(async () =>
      root.render(
        createElement(Composer, {
          project: inbox,
          modal: true,
          onClose: vi.fn(),
          given: { title: "Letter", description: "From this email" },
        }),
      ),
    );
    await type("Private letter #Home");
    pod.intercept = ({ method, url }) => {
      if (method === "PUT" && url.startsWith(project.tracker.stateStore as string)) active = false;
    };
    await submit(project.url);
    expect(active).toBe(false);
    expect(added).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("Added 'Private letter'");
  });
  it("creates parsed projects and labels, then restores the row context for the next task", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    expect(query<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
    await type("Pay rent tomorrow 5pm #Home @bills p2");
    const chips = query("form.tsk-composer").textContent;
    for (const label of ["Due Tomorrow 17:00", "Create project 'Home'", "@bills", "P2"])
      expect(chips).toContain(label);
    const homeUrl = `${cache.store.projects}home.ttl`;
    await submit(homeUrl);
    expect(input().value).toBe("");
    const home = cache.getSnapshot().projects.find((project) => project.url === homeUrl);
    const task = cache.getSnapshot().tasks[homeUrl]?.items[0]?.task;
    expect(home?.tracker.labels.map((label) => label.name)).toEqual(["bills"]);
    expect(task?.title).toBe("Pay rent");
    expect(task?.priority).toBe("medium");
    expect(task?.types.has(`${homeUrl}#label-bills`)).toBe(true);
    expect(cache.getSnapshot().tasks[inbox.url]?.items).toEqual([]);
    await type("Buy milk today p1");
    await submit();
    expect(cache.getSnapshot().tasks[homeUrl]?.items).toHaveLength(1);
    expect(cache.getSnapshot().views.find((task) => task.title === "Buy milk")).toMatchObject({
      projectUrl: inbox.url,
      allDay: "2026-11-01",
      priority: 1,
      labelIds: [],
      recurring: false,
      hasReminders: false,
    });
  });
  it.each(["add", "toast"])("shares a lost response recovery with %s first", async (first) => {
    const creates = vi.spyOn(cache.store, "createTask");
    let lost = false;
    pod.intercept = (request) => {
      if (!lost && request.method === "PUT" && request.headers.get("If-None-Match") === "*") {
        lost = true;
        pod.seed(request.url, request.body);
        throw new TypeError("Response lost");
      }
      return undefined;
    };
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await type("Call tomorrow @bills p2");
    await act(async () => {
      query<HTMLButtonElement>('button[type="submit"]').click();
      await vi.waitFor(() => expect(failures).toHaveBeenCalledOnce());
    });
    expect(input().value).toBe("Call tomorrow @bills p2");
    const retry = failures.mock.calls[0]?.[1];
    if (!retry) throw new Error("Missing toast retry");
    vi.setSystemTime(new Date("2026-11-03T12:00:00Z"));
    if (first === "add") await submit();
    else await act(async () => retry());
    await vi.waitFor(() => expect(input().value).toBe(""));
    await type("New draft");
    await act(async () => retry());
    expect(input().value).toBe("New draft");
    expect(creates).toHaveBeenCalledOnce();
    const tasks = await cache.store.listTasks(inbox.tracker.stateStore as string);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.task.title).toBe("Call");
    expect(tasks[0]?.task.allDay).toBe("2026-11-02");
  });
  it.each(
    (["draft", "paste"] as const).flatMap((submission) =>
      (["label", "project"] as const).flatMap((prerequisite) =>
        (["rejected", "lost"] as const).map((outcome) => ({ submission, prerequisite, outcome })),
      ),
    ),
  )("resumes a captured $submission after a $outcome $prerequisite write, retaining the task reservation", async ({
    submission,
    prerequisite,
    outcome,
  }) => {
    const targetUrl = prerequisite === "project" ? `${cache.store.projects}home.ttl` : inbox.url;
    const creates = vi.spyOn(cache.store, "createTask");
    let prerequisiteFailed = false;
    let taskFailed = false;
    pod.intercept = (request) => {
      if (request.method !== "PUT") return undefined;
      if (!prerequisiteFailed && request.url === targetUrl) {
        prerequisiteFailed = true;
        if (outcome === "rejected") return new Response(null, { status: 403 });
        pod.seed(request.url, request.body);
        throw new TypeError("Prerequisite response lost");
      }
      if (
        prerequisiteFailed &&
        !taskFailed &&
        request.headers.get("If-None-Match") === "*" &&
        creates.mock.calls.at(-1)?.[1].title === "Call"
      ) {
        taskFailed = true;
        pod.seed(request.url, request.body);
        throw new TypeError("Task response lost");
      }
    };
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    const text = `Call tomorrow @bills${prerequisite === "project" ? " #Home" : ""}`;
    if (submission === "paste") await paste(`Earlier\n${text}\n  Child\nLast`);
    else {
      await type(text);
      await act(async () => query<HTMLButtonElement>('button[type="submit"]').click());
    }
    await vi.waitFor(() => expect(failures).toHaveBeenCalledOnce());
    const retry = failures.mock.calls[0]?.[1];
    if (!retry) throw new Error("Missing prerequisite retry");
    vi.setSystemTime(new Date("2026-11-03T12:00:00Z"));
    await act(async () => {
      retry();
      await vi.waitFor(() => expect(failures).toHaveBeenCalledTimes(2));
    });
    await act(async () => retry());
    await vi.waitFor(() => {
      if (submission === "paste")
        expect(document.body.textContent).not.toContain("Retry remaining tasks");
      else expect(input().value).toBe("");
    });
    // Both prerequisite and task toast actions reuse the same completed submission.
    await type("New draft");
    await act(async () => {
      retry();
      failures.mock.calls[1]?.[1]();
    });
    expect(input().value).toBe("New draft");
    const projects = cache.getSnapshot().projects;
    const allTasks = (
      await Promise.all(
        projects.map((project) => cache.store.listTasks(project.tracker.stateStore as string)),
      )
    ).flat();
    expect(allTasks.map((item) => item.task.title).sort()).toEqual(
      submission === "paste" ? ["Call", "Child", "Earlier", "Last"] : ["Call"],
    );
    const task = allTasks.find((item) => item.task.title === "Call");
    expect(task?.task.allDay).toBe("2026-11-02");
    expect(task?.task.types.has(`${targetUrl}#label-bills`)).toBe(true);
    if (submission === "paste")
      expect(allTasks.find((item) => item.task.title === "Child")?.task.parent).toBe(task?.task.id);
    expect(creates.mock.calls.filter(([, data]) => data.title === "Call")).toHaveLength(1);
    expect(projects.filter((item) => item.tracker.title === "Home")).toHaveLength(
      prerequisite === "project" ? 1 : 0,
    );
    expect(failures).toHaveBeenCalledTimes(2);
  });
  it("keeps removed chip text literal through edits and guards Escape with a discard dialog", async () => {
    const close = vi.fn();
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose: close })));
    await type("Call tomorrow p1");
    await act(async () =>
      query<HTMLButtonElement>('button[aria-label="Remove Due Tomorrow"]').click(),
    );
    expect(input().value).toBe("Call tomorrow p1");
    await type("Call tomorrow p1 again");
    expect(document.querySelector('button[aria-label="Remove Due Tomorrow"]')).toBeNull();
    await submit();
    const task = cache.getSnapshot().tasks[inbox.url]?.items[0]?.task;
    expect(task?.title).toBe("Call tomorrow again");
    expect(task?.dueDate).toBeUndefined();
    await type("Unsaved");
    await key("Escape");
    expect(query('[role="alertdialog"]').textContent).toContain("Discard task?");
    await clickText("Cancel");
    expect(input().value).toBe("Unsaved");
    await vi.waitFor(() => expect(document.activeElement).toBe(input()));
    expect(close).not.toHaveBeenCalled();
    await key("Escape");
    await clickText("Discard");
    expect(close).toHaveBeenCalledOnce();
  });
  it("retains rejected parser input, reports validation and recovers after editing", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await type("Call tomorrow p1");
    await act(async () => query<HTMLButtonElement>('button[aria-label="Remove P1"]').click());
    await type("Call this week next Monday p1");
    expect(input().value).toBe("Call this week next Monday p1");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(query('[role="alert"]').textContent).toContain("Edit the text and try again");
    expect(query<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
    await type("Call today");
    expect(input().getAttribute("aria-invalid")).not.toBe("true");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await submit();
    expect(cache.getSnapshot().views[0]).toMatchObject({ title: "Call", allDay: "2026-11-01" });
  });
  it("keeps a rejected paste editable without creating a partial batch", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await paste("First\nCall this week next Monday\nLast");
    expect(input().value).toContain("Call this week next Monday");
    expect(query('[role="alert"]').textContent).toContain("Edit the text and try again");
    expect(cache.getSnapshot().views).toHaveLength(0);
    await type("Call today");
    await submit();
    expect(cache.getSnapshot().views).toHaveLength(1);
  });
  it("keeps an invalid list beside the draft through a reload and adds only the corrected lines", async () => {
    const open = () =>
      act(async () => root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })));
    const description = () => query<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    await open();
    await type("Study tomorrow p1");
    await type("With Jo", description());
    const lines = "Pack\n  Call this week next Monday\nLeave";
    await paste(lines);
    expect(input().value).toBe("Study tomorrow p1");
    expect(pastedLines().value).toBe(lines);
    expect(query('[role="alert"]').textContent).toContain("Edit the text and try again");
    await act(async () => root.render(null));
    await open();
    expect(input().value).toBe("Study tomorrow p1");
    expect(description().value).toBe("With Jo");
    expect(pastedLines().value).toBe(lines);
    await type("Pack\n  tomorrow\nLeave", pastedLines());
    await clickText("Add pasted tasks");
    expect(query('[role="alert"]').textContent).toContain("Every task needs a title");
    expect(pastedLines().value).toBe("Pack\n  tomorrow\nLeave");
    expect(cache.getSnapshot().views).toHaveLength(0);
    await type("Pack\n  Call Monday\nLeave", pastedLines());
    await clickText("Add pasted tasks");
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().views).toHaveLength(3)));
    expect(document.querySelector('[aria-label="Pasted tasks"]')).toBeNull();
    expect(input().value).toBe("Study tomorrow p1");
    await submit(inbox.url, 4);
    const tasks = cache.getSnapshot().tasks[inbox.url]?.items.map(({ task }) => task) ?? [];
    const parent = tasks.find(({ title }) => title === "Pack");
    expect(parent?.id).toBeTruthy();
    expect(tasks.find(({ title }) => title === "Call")?.parent).toBe(parent?.id);
    expect(tasks.find(({ title }) => title === "Study")).toMatchObject({
      allDay: "2026-11-02",
      description: "With Jo",
      priority: "high",
    });
    await act(async () => root.render(null));
    await open();
    expect(document.querySelector('[aria-label="Pasted tasks"]')).toBeNull();
  });
  it("keeps both the task and the list through a remount with tab storage full", async () => {
    const open = () =>
      act(async () => root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })));
    const blocks = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    try {
      await open();
      await type("Write to Ben");
      await type("Thank him", query<HTMLTextAreaElement>('textarea[aria-label="Description"]'));
      await paste("Pack\n  tomorrow\nLeave");
      expect(document.body.textContent).toContain("Copy them before leaving");
      await act(async () => root.render(null));
      await open();
      expect(input().value).toBe("Write to Ben");
      expect(query<HTMLTextAreaElement>('textarea[aria-label="Description"]').value).toBe(
        "Thank him",
      );
      expect(pastedLines().value).toBe("Pack\n  tomorrow\nLeave");
      expect(document.body.textContent).toContain("Copy them before leaving");
      await clickText("Discard pasted tasks");
      await clickText("Discard");
      expect(input().value).toBe("Write to Ben");
    } finally {
      blocks.mockRestore();
    }
    await type("Write to Ben today");
    await act(async () => root.render(null));
    await open();
    expect(input().value).toBe("Write to Ben today");
    expect(document.querySelector('[aria-label="Pasted tasks"]')).toBeNull();
    expect(document.body.textContent).not.toContain("before leaving");
    await submit();
  });
  it("keeps more lines while a save is busy and only submits them on request", async () => {
    const wait = Promise.withResolvers<void>();
    const create = cache.store.createTask.bind(cache.store);
    vi.spyOn(cache.store, "createTask").mockImplementationOnce(async (...args) => {
      await wait.promise;
      return create(...args);
    });
    const close = vi.fn();
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose: close })));
    await paste("One\nTwo");
    await paste("Three\nFour");
    await paste("Five\n  Six");
    expect(pastedLines().value).toBe("Three\nFour\nFive\n  Six");
    await act(async () => {
      wait.resolve();
      await vi.waitFor(() => expect(cache.getSnapshot().views).toHaveLength(2));
    });
    await key("Escape");
    expect(query('[role="alertdialog"]').textContent).toContain("pasted");
    await clickText("Cancel");
    expect(close).not.toHaveBeenCalled();
    await act(async () => {
      pastedLines().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().views).toHaveLength(6)));
    expect(document.querySelector('[aria-label="Pasted tasks"]')).toBeNull();
  });
  it("discards the remaining lines without cancelling the task already being saved", async () => {
    const wait = Promise.withResolvers<void>();
    const create = cache.store.createTask.bind(cache.store);
    const writes = vi.spyOn(cache.store, "createTask").mockImplementationOnce(async (...args) => {
      await wait.promise;
      return create(...args);
    });
    const close = vi.fn();
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose: close })));
    await paste("One\nTwo\nThree");
    await vi.waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
    await key("Escape");
    expect(query('[role="alertdialog"]').textContent).toContain("task being saved");
    await clickText("Discard");
    expect(close).toHaveBeenCalledOnce();
    await act(async () => {
      root.render(null);
      wait.resolve();
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(cache.getSnapshot().views.map(({ title }) => title)).toEqual(["One"]);
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose: close })));
    expect(document.querySelector('[aria-label="Pasted tasks"]')).toBeNull();
  });
  it("does not restart a discarded batch from a previous Retry message", async () => {
    const close = vi.fn();
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose: close })));
    pod.intercept = (request) =>
      request.method === "PUT" ? new Response(null, { status: 507 }) : undefined;
    await paste("One\nTwo");
    expect(document.body.textContent).toContain("Added 0 of 2 tasks.");
    const retry = failures.mock.calls[0]?.[1];
    if (!retry) throw new Error("Missing toast retry");
    await key("Escape");
    await clickText("Discard");
    await act(async () => root.render(null));
    pod.intercept = undefined;
    const writes = vi.spyOn(cache.store, "createTask");
    await act(async () => retry());
    expect(writes).not.toHaveBeenCalled();
    expect(cache.getSnapshot().views).toHaveLength(0);
    expect(await cache.store.listTasks(inbox.tracker.stateStore as string)).toEqual([]);
  });
  it("keeps the lines on cancelling a long paste and can discard them alone", async () => {
    const close = vi.fn();
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose: close })));
    await type("Call Mum");
    const lines = "One\nTwo\nThree\nFour\nFive\nSix";
    await paste(lines);
    await clickText("Cancel");
    expect(pastedLines().value).toBe(lines);
    await clickText("Discard pasted tasks");
    await clickText("Discard");
    expect(document.querySelector('[aria-label="Pasted tasks"]')).toBeNull();
    expect(input().value).toBe("Call Mum");
    expect(close).not.toHaveBeenCalled();
    expect(cache.getSnapshot().views).toHaveLength(0);
  });
  it("releases removed due tokens when their text changes", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await type("Call tomorrow");
    await act(async () =>
      query<HTMLButtonElement>('button[aria-label="Remove Due Tomorrow"]').click(),
    );
    await type("Call tomorrow again");
    expect(document.querySelector('button[aria-label="Remove Due Tomorrow"]')).toBeNull();
    await type("Call today");
    expect(query(".tsk-composer-chips").textContent).toContain("Due Today");
    await submit();
    expect(cache.getSnapshot().views[0]).toMatchObject({ title: "Call", allDay: "2026-11-01" });
  });
  it("retains property edits made while an older draft is saving", async () => {
    const create = cache.store.createTask.bind(cache.store);
    let release: () => void = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const creates = vi.spyOn(cache.store, "createTask").mockImplementationOnce(async (...args) => {
      await waiting;
      return create(...args);
    });
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await type("Call");
    await act(async () => {
      query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => expect(creates).toHaveBeenCalledOnce());
    });
    await act(async () => {
      const trigger = [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Priority P4",
      );
      trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await act(async () => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
        (item) => item.textContent === "P2",
      );
      if (!option) throw new Error("Missing priority option");
      option.click();
    });
    await act(async () => {
      release();
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    });
    expect(cache.getSnapshot().views[0]?.priority).toBe(4);
    expect(input().value).toBe("Call");
    expect(query(".tsk-composer-chips").textContent).toContain("Priority P2");
    await submit(inbox.url, 2);
    expect(cache.getSnapshot().views.map((task) => task.priority)).toEqual([4, 2]);
    expect(input().value).toBe("");
  });
  // The first task's words used to stay in front of the next one's: "MilkEggs", never cleared.
  // Enter then Escape asked "Discard task?" about a task that was already on its way.
  it("closes at once while the entered task is being saved, and asks about words typed since", async () => {
    const create = cache.store.createTask.bind(cache.store);
    const releases: (() => void)[] = [];
    vi.spyOn(cache.store, "createTask").mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => releases.push(resolve));
      return create(...args);
    });
    const close = vi.fn();
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose: close })));
    await type("Milk");
    await act(async () => {
      query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(1)));
    await key("Escape");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    await type("Eggs");
    await key("Escape");
    expect(query('[role="alertdialog"]').textContent).toContain("Discard task?");
    expect(close).toHaveBeenCalledOnce();
    await act(async () => releases[0]?.());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(cache.getSnapshot().views.map((task) => task.title)).toEqual(["Milk"]);
  });
  it("takes the next task while the last is still being saved", async () => {
    const create = cache.store.createTask.bind(cache.store);
    const releases: (() => void)[] = [];
    vi.spyOn(cache.store, "createTask").mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => releases.push(resolve));
      return create(...args);
    });
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    const enter = () =>
      act(async () => {
        query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    input().focus();
    await type("Milk");
    await enter();
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(1)));
    // Selected, so what a person types next takes its place.
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 4]);
    // Entered twice by a nervous thumb: still one task.
    await enter();
    await type("Eggs");
    await enter();
    await act(async () => releases[0]?.());
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(2)));
    await act(async () => releases[1]?.());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(
      cache
        .getSnapshot()
        .views.map((task) => task.title)
        .sort(),
    ).toEqual(["Eggs", "Milk"]);
    await act(() => vi.waitFor(() => expect(input().value).toBe("")));
    // A tap on Add leaves the keyboard up.
    await type("Bread");
    const add = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Add task",
    );
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    add?.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });
  it("interprets new input and later drafts using the current clock", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    vi.setSystemTime(new Date("2026-11-01T10:30:00Z"));
    await type("Call in 1 hour");
    await submit();
    expect(cache.getSnapshot().views[0]?.due).toEqual(new Date("2026-11-01T11:30:00Z"));
    vi.setSystemTime(new Date("2026-11-02T00:30:00Z"));
    await type("Walk tomorrow");
    expect(query(".tsk-composer-chips").textContent).toContain("Due Tomorrow");
    await submit(inbox.url, 2);
    expect(cache.getSnapshot().views[1]?.allDay).toBe("2026-11-03");
  });
  it("interprets a relative draft at submission after a focused midnight rollover", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await type("Call tomorrow");
    expect(document.activeElement).toBe(input());
    vi.setSystemTime(new Date("2026-11-02T00:30:00Z"));
    await submit();
    expect(cache.getSnapshot().views[0]?.allDay).toBe("2026-11-03");
  });
  // The next task, typed over the words being saved, took their description, date and choices.
  it("starts the next task with nothing of the one being saved, and keeps that one if it fails", async () => {
    const create = cache.store.createTask.bind(cache.store);
    const releases: ((fail: boolean) => void)[] = [];
    vi.spyOn(cache.store, "createTask").mockImplementation(async (...args) => {
      if (await new Promise<boolean>((resolve) => releases.push(resolve)))
        throw new Error("Write failed");
      return create(...args);
    });
    const open = (key: string) =>
      act(async () =>
        root.render(createElement(Composer, { key, project: inbox, onClose: vi.fn() })),
      );
    const enter = () =>
      act(async () => {
        query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    const describe = () => query<HTMLTextAreaElement>('[aria-label="Description"]');
    await open("first");
    await type("Milk");
    await type("Two pints", describe());
    await clickText("Due");
    await clickText("Today");
    await enter();
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(1)));
    await type("Eggs");
    expect(describe().value).toBe("");
    await enter();
    await act(async () => releases[0]?.(false));
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(2)));
    await act(async () => releases[1]?.(false));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const saved = cache.getSnapshot().views;
    expect(saved.find(({ title }) => title === "Milk")?.allDay).toBe("2026-11-01");
    expect(saved.find(({ title }) => title === "Eggs")?.allDay).toBeUndefined();
    expect(saved.find(({ title }) => title === "Eggs")?.description).toBeUndefined();

    // A date chosen for the next task before its title keeps the date, not the last description.
    await type("Tea");
    await type("Green", describe());
    await enter();
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(3)));
    await clickText("Due");
    await clickText("Today");
    await type("Rice");
    expect(describe().value).toBe("");
    expect(query("form.tsk-composer").textContent).toContain("Today");
    await act(async () => releases.pop()?.(false));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    await type("");
    await open("again");

    await type("Jam");
    await type("Plum", describe());
    await enter();
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(3)));
    await type("Bread");
    await enter();
    await act(async () => releases[2]?.(true));
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(4)));
    await type("B");
    // Writing goes on where it was: the cursor used to jump to the title.
    describe().focus();
    await act(async () => releases[3]?.(true));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
    expect(document.activeElement).toBe(describe());
    expect([input().value, describe().value]).toEqual(["B", ""]);
    await type("");
    // Both failed tasks come back, one for each form: the second used to replace the first.
    await open("second");
    expect([input().value, describe().value]).toEqual(["Jam", "Plum"]);
    await type("");
    await type("", describe());
    await open("third");
    expect(input().value).toBe("Bread");
  });
  it("leaves the next task alone while an earlier one is tried again, and gives its words back once", async () => {
    // Esc during the retry used to drop the task in the form without asking, a changed title cleared
    // its description, and a second failure offered the earlier words a second time.
    const releases: (() => void)[] = [];
    vi.spyOn(cache.store, "createTask").mockImplementation(async () => {
      await new Promise<void>((resolve) => releases.push(resolve));
      throw new Error("Write failed");
    });
    const onClose = vi.fn();
    const open = (key: string) =>
      act(async () => root.render(createElement(Composer, { key, project: inbox, onClose })));
    const enter = () =>
      act(async () => {
        query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    const settle = () =>
      act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    const describe = () => query<HTMLTextAreaElement>('[aria-label="Description"]');
    await open("first");
    await type("Milk");
    await enter();
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(1)));
    await type("Eggs");
    await type("Free range", describe());
    await enter();
    await act(async () => releases[0]?.());
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(2)));
    await act(async () => releases[1]?.());
    await settle();
    const retry = failures.mock.calls[0]?.[1];
    if (!retry) throw new Error("Missing retry");
    await act(async () => retry());
    await act(() => vi.waitFor(() => expect(releases).toHaveLength(3)));
    await key("Escape");
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await clickText("Cancel");
    await type("Eggs and ham");
    expect(describe().value).toBe("Free range");
    await act(async () => releases[2]?.());
    await settle();
    await type("");
    await type("", describe());
    await open("second");
    expect(input().value).toBe("Milk");
    await type("");
    await open("third");
    expect(input().value).toBe("");
  });
  it("finds words typed while its project was new, before the project had an address", async () => {
    const early = `${inbox.url}-new`;
    vi.spyOn(cache, "firstAddressOf").mockReturnValue(early);
    writeDraft(draftKey(undefined, early), { title: "Buy paint" });
    addReturned(`${draftKey(undefined, early)} unsaved`, { title: "Buy brushes" });
    const open = (key: string) =>
      act(async () =>
        root.render(createElement(Composer, { key, project: inbox, onClose: vi.fn() })),
      );
    await open("first");
    expect(input().value).toBe("Buy paint");
    await type("");
    await open("second");
    expect(input().value).toBe("Buy brushes");
    expect(readDraft(draftKey(undefined, early))).toEqual({});
  });
  it.each([
    "leave",
    "discard",
    "save",
  ])("keeps edits to the first Mail task when storage is full and I %s the next", async (action) => {
    const open = (key: string, title?: string) =>
      act(async () =>
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(Composer, {
              key,
              project: inbox,
              modal: true,
              given: title ? { title, description: "From this email" } : undefined,
              onClose: vi.fn(),
            }),
          ),
        ),
      );
    const description = () => query<HTMLTextAreaElement>('[aria-label="Description"]');
    await open("first", "Boiler tomorrow p1");
    await type("Call Anna first", description());
    await clickText("Due");
    await clickText("Today");
    const place = draftKey(undefined, "quick-add");
    const first = readDraft(`${place} given`);
    expect(first.choices).toBeTruthy();
    const write = window.Storage.prototype.setItem;
    const quota = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (this === sessionStorage) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    });
    await open("second", "Next email");
    expect(input().value).toBe("Next email");
    if (action === "discard") {
      await key("Escape");
      await clickText("Discard");
    } else if (action === "save") await submit();
    await open("ordinary");
    expect(input().value).toBe("Boiler tomorrow p1");
    expect(description().value).toBe("Call Anna first");
    expect(query("form.tsk-composer").textContent).toContain("Due Today");
    expect(readDraft(`${place} given`)).toEqual(first);
    quota.mockRestore();
    await submit(inbox.url, action === "save" ? 2 : 1);
    await open("again");
    expect(input().value).toBe("");
    expect(description().value).toBe("");
  });
  it("keeps different quick-add drafts separately when tab storage never opens", async () => {
    const open = (key: string, title?: string) =>
      act(async () =>
        root.render(
          createElement(Composer, {
            key,
            project: inbox,
            modal: true,
            onClose: vi.fn(),
            given: title ? { title, description: "" } : undefined,
          }),
        ),
      );
    const blocked = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    try {
      await open("first", "Call Jo");
      await type("Call Jo back");
      await open("second", "Order plants");
      await type("Order three plants");
      await open("check first");
      expect(input().value).toBe("Call Jo back");
      await submit();
      await open("check second");
      expect(input().value).toBe("Order three plants");
      await submit(inbox.url, 2);
      await open("finished");
      expect(input().value).toBe("");
    } finally {
      blocked.mockRestore();
    }
  });
  it("keeps words from an earlier failed save behind the next task with tab storage full", async () => {
    const wait = Promise.withResolvers<void>();
    const create = vi.spyOn(cache.store, "createTask").mockImplementationOnce(async () => {
      await wait.promise;
      throw new Error("Write failed");
    });
    const open = (key: string) =>
      act(async () =>
        root.render(createElement(Composer, { key, project: inbox, onClose: vi.fn() })),
      );
    const full = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    try {
      await open("start");
      await type("First task");
      await act(async () => query<HTMLFormElement>("form.tsk-composer").requestSubmit());
      await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      await type("Next task");
      await act(async () => {
        wait.resolve();
        await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
      });
      await open("check next");
      expect(input().value).toBe("Next task");
      await submit();
      await open("check first");
      expect(input().value).toBe("First task");
      await type("First task amended");
      await submit(inbox.url, 2);
      await open("finished");
      expect(input().value).toBe("");
    } finally {
      full.mockRestore();
    }
  });
  it("recovers each edited suggestion once even if the next one is edited after storage recovers", async () => {
    const open = (key: string, title?: string) =>
      act(async () =>
        root.render(
          createElement(Composer, {
            key,
            project: inbox,
            modal: true,
            onClose: vi.fn(),
            given: title ? { title, description: "" } : undefined,
          }),
        ),
      );
    await open("one", "First");
    await type("First edit");
    const quota = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    await open("two", "Second");
    await type("Second edit");
    expect(host.ownerDocument.body.textContent).toContain("Add the task before leaving");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    quota.mockRestore();
    await type("Second edit saved");
    expect(host.ownerDocument.body.textContent).not.toContain("Add the task before leaving");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    for (const title of ["First edit", "Second edit saved", ""]) {
      await open(`recover ${title}`);
      expect(input().value).toBe(title);
      await type("");
    }
  });
  it("keeps words that wait from a failed save when a filled-in form opens, and that form's own", async () => {
    const place = draftKey(undefined, "quick-add");
    addReturned(`${place} unsaved`, { title: "Buy milk" });
    const open = (key: string, given?: { title: string; description: string }) =>
      act(async () =>
        root.render(
          createElement(Composer, { key, project: inbox, modal: true, given, onClose: vi.fn() }),
        ),
      );
    await open("filled", { title: "Boiler quote", description: "" });
    expect(input().value).toBe("Boiler quote");
    await type("Boiler quote, Ann");
    // Left without closing, as when the page changes.
    await open("next");
    expect(input().value).toBe("Buy milk");
    await type("");
    await open("last");
    expect(input().value).toBe("Boiler quote, Ann");
  });
  it("does not offer a filled-in form's words again once they are saved", async () => {
    const release = Promise.withResolvers<void>();
    const create = cache.store.createTask.bind(cache.store);
    const creating = vi.spyOn(cache.store, "createTask").mockImplementation(async (...args) => {
      await release.promise;
      return create(...args);
    });
    const open = (key: string, given?: { title: string; description: string }) =>
      act(async () =>
        root.render(
          createElement(Composer, { key, project: inbox, modal: true, given, onClose: vi.fn() }),
        ),
      );
    await open("filled", { title: "Boiler quote", description: "" });
    await type("Boiler quote, Ann");
    await act(async () => {
      query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await act(() => vi.waitFor(() => expect(creating).toHaveBeenCalledOnce()));
    // Left with the browser's Back, and quick add opened, both before the answer.
    await open("next");
    expect(input().value).toBe("Boiler quote, Ann");
    await act(async () => release.resolve());
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(input().value).toBe("");
  });
  it("uses the current day for date presets after an idle midnight", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await type("Call");
    vi.setSystemTime(new Date("2026-11-02T00:30:00Z"));
    await clickText("Due");
    await clickText("Today");
    await submit();
    expect(cache.getSnapshot().views[0]?.allDay).toBe("2026-11-02");
  });
  it("starts empty when reopened during a save, and gives the words and choices back if it fails", async () => {
    // Reopening used to bring back the words being saved: Enter again made a second task.
    const create = cache.store.createTask.bind(cache.store);
    const releases: ((fail: boolean) => void)[] = [];
    vi.spyOn(cache.store, "createTask").mockImplementation(async (...args) => {
      if (await new Promise<boolean>((resolve) => releases.push(resolve)))
        throw new Error("Write failed");
      return create(...args);
    });
    const onClose = vi.fn();
    const open = () =>
      act(async () =>
        root.render(createElement(Composer, { key: "form", project: inbox, onClose })),
      );
    const shut = () => act(async () => root.render(null));
    const enterAndClose = async (text: string) => {
      await open();
      await type(text);
      await act(async () => {
        query<HTMLFormElement>("form.tsk-composer").dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
      await key("Escape");
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      await shut();
    };
    await enterAndClose("Buy milk tomorrow");
    await open();
    expect(input().value).toBe("");
    // The same words again are a second task, not the first one's leftovers.
    await type("Buy milk tomorrow");
    await act(async () => releases[0]?.(false));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(input().value).toBe("Buy milk tomorrow");
    await type("");
    await shut();

    // The form is open again, with the next task half typed, when the save fails.
    await enterAndClose("Bread");
    await open();
    await type("Jam");
    await act(async () => releases[1]?.(true));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    expect(input().value).toBe("Jam");
    await type("");
    await shut();
    await open();
    expect(input().value).toBe("Bread");
    await type("");
    await shut();

    await open();
    await type("Eggs");
    const flag = [...document.querySelectorAll<HTMLElement>("button.tsk-chip-button")].find(
      (button) => spokenText(button) === "Priority P4",
    );
    await act(async () => {
      flag?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await act(async () => {
      [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
        .find((item) => item.textContent === "P2")
        ?.click();
    });
    expect(query("form.tsk-composer").textContent).toContain("P2");
    await shut();
    await enterAndClose("Eggs");
    await act(async () => releases[2]?.(true));
    await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
    await open();
    await act(() => vi.waitFor(() => expect(input().value).toBe("Eggs")));
    expect(query("form.tsk-composer").textContent).toContain("P2");
  });

  it("reads a section in the project chosen beside the title", async () => {
    // The app suggested the section, then saved "/Backlog" in the title.
    const big = await cache.prepareProjectCreate("Big house")();
    if (!big) throw new Error("Expected project");
    await cache.addSection(big, "Backlog");
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await type("Buy #Big");
    await key("Enter");
    expect(query(".tsk-composer-project").textContent).toContain("Big house");
    await type("Buy /Backlog");
    expect(query(".tsk-composer-chips").textContent).toContain("/Backlog");
    await submit(big.url);
    const task = cache.getSnapshot().views.find((view) => view.title === "Buy");
    expect(task?.sectionId).toContain("#");
  });

  it("keeps # and / in a sub-task's title, typed or pasted, and says sub-task throughout", async () => {
    await cache.addSection(inbox, "Next");
    await cache.addSection(cache.getSnapshot().projects[0] as StoredProject, "Errands");
    const project = cache.getSnapshot().projects[0] as StoredProject;
    const sectionId = project.tracker.sections[0]?.id;
    const parent = await cache.createTask(project, { title: "Garden", sectionId });
    if (!parent) throw new Error("Expected parent");
    await act(async () =>
      root.render(createElement(Composer, { project, parent, sectionId, onClose: vi.fn() })),
    );
    const field = () => query<HTMLTextAreaElement>(".tsk-title-box textarea");
    const send = async (event: Event) => act(async () => void field().dispatchEvent(event));
    const pasted = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasted, "clipboardData", {
      value: { getData: () => "#Inbox zero\nAsk about /errands" },
    });
    await send(pasted);
    const titles = () => cache.getSnapshot().views.filter((view) => view.parentId);
    await act(() => vi.waitFor(() => expect(titles()).toHaveLength(2)));
    expect(titles().map((view) => view.title)).toEqual(["#Inbox zero", "Ask about /errands"]);
    expect(titles().every((view) => view.sectionId === sectionId)).toBe(true);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      field(),
      "Soil",
    );
    await send(new Event("input", { bubbles: true }));
    await send(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(query('[role="alertdialog"]').textContent).toContain("Discard sub-task?");
  });

  it("confirms the total paste count and persists children after their parent", async () => {
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await paste("Parent tomorrow\n  Child one p1\n\tChild two @bills\nFour\nFive\nSix\nSeven");
    expect(query('[role="alertdialog"]').textContent).toContain("Add 7 tasks?");
    expect(cache.getSnapshot().tasks[inbox.url]?.items).toHaveLength(0);
    await clickText("Add tasks");
    await act(async () => {
      await vi.waitFor(() =>
        expect(
          cache.getSnapshot().tasks[inbox.url]?.items.filter((item) => item.etag),
        ).toHaveLength(7),
      );
    });
    const tasks = cache.getSnapshot().tasks[inbox.url]?.items.map((item) => item.task) ?? [];
    const parent = tasks.find((task) => task.title === "Parent");
    expect(tasks.filter((task) => task.parent === parent?.id).map((task) => task.title)).toEqual([
      "Child one",
      "Child two",
    ]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(query<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  });
  it("retries a partially saved paste without duplicating parents or earlier children", async () => {
    const create = cache.store.createTask.bind(cache.store);
    let failed = false;
    vi.spyOn(cache.store, "createTask").mockImplementation(async (project, details, id) => {
      if (details.title === "Child two" && !failed) {
        failed = true;
        throw new Error("Write failed");
      }
      return create(project, details, id);
    });
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await paste("Parent\n  Child one\n  Child two\nFour\nFive\nSix\nSeven");
    await clickText("Add tasks");
    await act(async () => {
      await vi.waitFor(() => expect(failed).toBe(true));
    });
    expect(document.body.textContent).toContain("Added 2 of 7 tasks.");
    await clickText("Retry remaining tasks");
    await act(async () => {
      await vi.waitFor(() =>
        expect(
          cache.getSnapshot().tasks[inbox.url]?.items.filter((item) => item.etag),
        ).toHaveLength(7),
      );
    });
    const tasks = cache.getSnapshot().tasks[inbox.url]?.items.map((item) => item.task) ?? [];
    expect(tasks.filter((task) => task.title === "Parent")).toHaveLength(1);
    const parent = tasks.find((task) => task.title === "Parent");
    expect(tasks.filter((task) => task.parent === parent?.id)).toHaveLength(2);
  });
  it.each([
    ["committed", "toast"],
    ["uncommitted", "toast"],
    ["committed", "inline"],
    ["uncommitted", "inline"],
  ])("shares %s paste recovery between %s and the other retry control", async (outcome, first) => {
    const failedUrls: string[] = [];
    const creates = vi.spyOn(cache.store, "createTask");
    pod.intercept = (request) => {
      if (request.method !== "PUT" || request.headers.get("If-None-Match") !== "*")
        return undefined;
      const title = creates.mock.calls.at(-1)?.[1].title;
      if ((title === "Child one" || title === "Child two") && !failedUrls.includes(request.url)) {
        failedUrls.push(request.url);
        if (outcome === "committed") pod.seed(request.url, request.body);
        throw new TypeError("Response lost");
      }
      return undefined;
    };
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await paste("Parent\n  Child one tomorrow\n  Child two");
    expect(document.body.textContent).toContain("Added 1 of 3 tasks.");
    const toastRetry = failures.mock.calls[0]?.[1];
    if (!toastRetry) throw new Error("Missing toast retry");
    if (first === "toast") await act(async () => toastRetry());
    else await clickText("Retry remaining tasks");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Added 2 of 3 tasks."));
    vi.setSystemTime(new Date("2026-11-03T12:00:00Z"));
    if (first === "toast") await clickText("Retry remaining tasks");
    else await act(async () => toastRetry());
    await act(async () => {
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    });
    // Old toast actions must remain harmless even after the whole batch has completed.
    await act(async () => {
      toastRetry();
      failures.mock.calls[1]?.[1]();
    });
    const tasks = await cache.store.listTasks(inbox.tracker.stateStore as string);
    expect(tasks.map((task) => task.task.title).sort()).toEqual([
      "Child one",
      "Child two",
      "Parent",
    ]);
    const parent = tasks.find((task) => task.task.title === "Parent");
    expect(tasks.filter((task) => task.task.parent === parent?.task.id)).toHaveLength(2);
    expect(tasks.find((task) => task.task.title === "Child one")?.task.allDay).toBe("2026-11-02");
    expect(document.body.textContent).not.toContain("Retry remaining tasks");
    for (const url of failedUrls) {
      const requests = pod.requests.filter((request) => request.url === url);
      expect(requests[0]?.method).toBe("PUT");
      expect(requests[1]?.method).toBe("GET");
    }
    expect(pod.requests.some((request) => request.method === "DELETE")).toBe(false);
  });
  it.each([
    true,
    false,
  ])("closing quick add respects the next task focused before the next frame (moved %s)", async (moved) => {
    await act(async () => root.render(createElement(AddTaskRow, { project: inbox })));
    await act(async () => {
      query("[data-tsk-add]").dispatchEvent(new Event("tasks:add"));
    });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    await key("Escape");
    const task = document.createElement("button");
    host.append(task);
    if (moved) task.focus();
    await act(async () => {
      for (const frame of frames.slice()) frame(0);
    });
    expect(document.activeElement).toBe(moved ? task : query(".tsk-ghost"));
  });

  it("opens a section ghost row as a mobile sheet and keeps the section after submit", async () => {
    mobile = true;
    await cache.addSection(inbox, "Doing");
    const project = cache.getSnapshot().projects[0];
    const section = project?.tracker.sections[0];
    if (!project || !section) throw new Error("Expected section");
    await act(async () =>
      root.render(createElement(AddTaskRow, { project, sectionId: section.id })),
    );
    await act(async () => {
      query("[data-tsk-add]").dispatchEvent(new Event("tasks:add"));
    });
    expect(query('[data-slot="sheet-content"]').getAttribute("role")).toBe("dialog");
    expect(query(".tsk-composer-chips").textContent).toContain("Doing");
    await type("Section task");
    await submit();
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.types.has(section.id)).toBe(true);
    expect(query(".tsk-composer-chips").textContent).toContain("Doing");
    await key("Escape");
    expect(document.querySelector("textarea[placeholder]")).toBeNull();
    expect(query(".tsk-ghost").textContent).toContain("Add task");
  });

  it("closes the phone sheet on Back, after its question about the typed task", async () => {
    mobile = true;
    const onClose = vi.fn();
    const back = async () => {
      await act(async () => {
        history.back();
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
    };
    const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)));
    // As in the app: its provider, and the press that opened the sheet.
    watchLayers();
    document.body.click();
    await act(async () =>
      root.render(
        createElement(
          BackLayerProvider,
          { value: openSharedLayer },
          createElement(Composer, { project: inbox, onClose }),
        ),
      ),
    );
    await settle();
    await type("Half a task");
    await back();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await back();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(input().value).toBe("Half a task");
    await type("");
    await back();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

class LocalRecognition implements LocalRecognizer {
  static available = vi.fn(async () => "available");
  lang = "";
  private local = false;
  get processLocally() {
    return this.local;
  }
  set processLocally(value: boolean) {
    this.local = value;
  }
  onresult: LocalRecognizer["onresult"] = null;
  onerror: LocalRecognizer["onerror"] = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
}

describe("on-device quick add", () => {
  async function openVoice(prepare?: (recognition: LocalRecognition) => void) {
    let current!: LocalRecognition;
    class BrowserRecognition extends LocalRecognition {
      constructor() {
        super();
        current = this;
        prepare?.(this);
      }
    }
    vi.stubGlobal("SpeechRecognition", BrowserRecognition);
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await clickText("Dictate task");
    return () => current;
  }
  const spoken = (transcript: string, isFinal = true) => ({
    results: [{ isFinal, 0: { transcript } }],
  });

  it("appends one final utterance to the current draft and persists its parsed fields on Add", async () => {
    const current = await openVoice();
    const speech = current();
    expect(speech.start).toHaveBeenCalledOnce();
    await type("Call");
    await act(async () => speech.onresult?.(spoken("wrong", false)));
    expect(input().value).toBe("Call");
    await clickText("Finish dictation");
    expect(speech.stop).toHaveBeenCalledOnce();
    await act(async () => speech.onresult?.(spoken(" Mia tomorrow p2 ")));
    await act(async () => speech.onresult?.(spoken("duplicate")));
    await act(async () => {
      speech.onerror?.({ error: "aborted" });
      speech.onend?.();
    });
    expect(input().value).toBe("Call Mia tomorrow p2");
    expect(host.textContent).not.toContain("No speech captured");
    expect(query(".tsk-composer-chips").textContent).toContain("Due Tomorrow");
    expect(cache.getSnapshot().tasks[inbox.url]?.items).toHaveLength(0);
    await submit();
    const item = cache.getSnapshot().tasks[inbox.url]?.items[0];
    if (!item) throw new Error("Missing dictated task");
    const saved = await cache.store.readTask(item.url);
    expect(saved.task.title).toBe("Call Mia");
    expect(saved.task.priority).toBe("medium");
    expect(saved.task.allDay).toBe("2026-11-02");
    expect(input().value).toBe("");
  });

  it("recovers from a microphone startup failure and drops late speech after saving", async () => {
    let fail = true;
    const current = await openVoice((recognition) => {
      if (fail) {
        fail = false;
        recognition.start.mockImplementationOnce(() => {
          throw new Error("Microphone is busy");
        });
      }
    });
    expect(host.textContent).toContain("Dictation is unavailable");
    const failed = current();
    await type("Keep this title");
    await clickText("Dictate task");
    const retry = current();
    await submit();
    expect(retry.abort).toHaveBeenCalledOnce();
    await act(async () => {
      retry.onresult?.(spoken("too late"));
      failed.onerror?.({ error: "audio-capture" });
    });
    expect(input().value).toBe("");
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.title).toBe("Keep this title");
    await clickText("Dictate task");
    const active = current();
    await act(async () => root.render(null));
    expect(active.abort).toHaveBeenCalledOnce();
  });

  it("preserves typed text on permission failure, empty speech, and dismissal", async () => {
    const current = await openVoice();
    const speech = current();
    await type("Typed task");
    await act(async () => speech.onerror?.({ error: "not-allowed" }));
    expect(host.textContent).toContain("Microphone access was denied");
    expect(input().value).toBe("Typed task");
    await clickText("Dictate task");
    const empty = current();
    await act(async () => empty.onend?.());
    expect(host.textContent).toContain("No speech captured");
    await clickText("Dictate task");
    const discarded = current();
    await key("Escape");
    expect(discarded.abort).toHaveBeenCalledOnce();
    expect(query('[role="alertdialog"]').textContent).toContain("Discard task?");
    await act(async () => discarded.onresult?.(spoken("late words")));
    expect(input().value).toBe("Typed task");
  });

  it("checks the installed language before starting either browser API", async () => {
    for (const api of ["SpeechRecognition", "webkitSpeechRecognition"]) {
      const create = await localDictation({ [api]: LocalRecognition }, "en-AU");
      expect(LocalRecognition.available).toHaveBeenCalledWith({
        langs: ["en-AU"],
        processLocally: true,
      });
      const recognition = create?.();
      expect(recognition).toMatchObject({ lang: "en-AU", processLocally: true });
      expect(recognition?.start).not.toHaveBeenCalled();
    }
  });
  it("does not offer remote recognition or install a missing language pack", async () => {
    class RemoteOnly extends LocalRecognition {}
    Object.setPrototypeOf(RemoteOnly.prototype, {});
    expect(await localDictation({}, "en")).toBeUndefined();
    expect(await localDictation({ SpeechRecognition: RemoteOnly }, "en")).toBeUndefined();
    for (const state of ["downloadable", "downloading", "unavailable"]) {
      LocalRecognition.available.mockResolvedValueOnce(state);
      expect(await localDictation({ SpeechRecognition: LocalRecognition }, "en")).toBeUndefined();
    }
    LocalRecognition.available.mockRejectedValueOnce(new Error("Blocked by browser policy"));
    expect(await localDictation({ SpeechRecognition: LocalRecognition }, "en")).toBeUndefined();
  });

  it("probes the language only when dictation starts, and says when it is unavailable (sst-2a99)", async () => {
    class BrowserRecognition extends LocalRecognition {}
    vi.stubGlobal("SpeechRecognition", BrowserRecognition);
    LocalRecognition.available.mockClear();
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    expect(LocalRecognition.available).not.toHaveBeenCalled();
    LocalRecognition.available.mockResolvedValueOnce("downloadable");
    await clickText("Dictate task");
    expect(LocalRecognition.available).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("Dictation isn't available for your language");
    expect(host.textContent).not.toContain("Dictate task");
  });
  it("starts nothing when the composer is dismissed while the language probe runs", async () => {
    let started = 0;
    class BrowserRecognition extends LocalRecognition {
      override start = vi.fn(() => {
        started++;
      });
    }
    vi.stubGlobal("SpeechRecognition", BrowserRecognition);
    let resolve!: (state: string) => void;
    LocalRecognition.available.mockClear();
    LocalRecognition.available.mockImplementationOnce(
      () => new Promise<string>((done) => (resolve = done)),
    );
    await act(async () =>
      root.render(createElement(Composer, { project: inbox, onClose: vi.fn() })),
    );
    await clickText("Dictate task");
    // A second press while probing is ignored.
    await clickText("Dictate task");
    await act(async () => root.render(null));
    await act(async () => resolve("available"));
    expect(started).toBe(0);
    expect(LocalRecognition.available).toHaveBeenCalledOnce();
  });
  it("starts nothing when Escape cancels during the language probe, and probes again next time (dec16 L7)", async () => {
    let started = 0;
    class BrowserRecognition extends LocalRecognition {
      override start = vi.fn(() => {
        started++;
      });
    }
    vi.stubGlobal("SpeechRecognition", BrowserRecognition);
    let resolve!: (state: string) => void;
    LocalRecognition.available.mockClear();
    LocalRecognition.available.mockImplementationOnce(
      () => new Promise<string>((done) => (resolve = done)),
    );
    const onClose = vi.fn();
    await act(async () => root.render(createElement(Composer, { project: inbox, onClose })));
    await clickText("Dictate task");
    await key("Escape");
    await act(async () => resolve("available"));
    expect(started).toBe(0);
    expect(host.textContent).not.toContain("Finish dictation");
    // The cancelled probe cached nothing: the next press probes again and starts.
    await clickText("Dictate task");
    expect(LocalRecognition.available).toHaveBeenCalledTimes(2);
    expect(started).toBe(1);
  });
  it("says dictation is unavailable when finishing it throws (dec16 L7)", async () => {
    const current = await openVoice((recognition) => {
      recognition.stop.mockImplementationOnce(() => {
        throw new Error("Recogniser gone");
      });
    });
    const speech = current();
    await clickText("Finish dictation");
    expect(speech.abort).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("Dictation is unavailable");
    expect(host.textContent).toContain("Dictate task");
  });
  it("checks for an on-device recogniser without probing it", () => {
    class RemoteOnly extends LocalRecognition {}
    Object.setPrototypeOf(RemoteOnly.prototype, {});
    expect(dictationSupported({})).toBe(false);
    expect(dictationSupported({ SpeechRecognition: RemoteOnly })).toBe(false);
    expect(dictationSupported({ webkitSpeechRecognition: LocalRecognition })).toBe(true);
  });
});
