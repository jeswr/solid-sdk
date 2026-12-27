// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { expect, it, vi } from "vitest";
import { deleteTask, pendingDeletes } from "../../src/apps/tasks/state/actions";
import { closingDeleteKey } from "../../src/apps/tasks/state/offline-cache-key";
import {
  type TasksContextValue,
  TasksProvider,
  UNFINISHED_DELETE_NOTICE,
  useTasks,
} from "../../src/apps/tasks/state/tasks-context";
import type { PodSession } from "../../src/lib/session/pod-session";
import { leaveBy, leavingNeedsWarning } from "../../src/shell/lib/leave-warning";
import { act, h, mount } from "../drive-ui-dom";
import { Pod, storage, webId } from "./pod";

const notices = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn(), warning: notices.warning },
}));
const switching = vi.hoisted(() => ({
  handlers: new Set<(from: { webId: string; storageUrl: string }) => unknown>(),
  unfinished: [] as (() => void)[],
}));
vi.mock("../../src/shell/session/accounts-provider", () => ({
  onBeforeSwitch: (
    handler: (from: { webId: string; storageUrl: string }) => unknown,
    unfinished: () => void,
  ) => {
    switching.handlers.add(handler);
    switching.unfinished.push(unfinished);
    return () => switching.handlers.delete(handler);
  },
}));
vi.mock("../../src/apps/tasks/state/access", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  ensurePrivateTasksAccess: async () => true,
  ensurePrivateIndexAccess: async () => true,
}));

const closeWarns = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

async function openTasks(pod: Pod) {
  const session: PodSession = {
    mode: "demo",
    webId,
    displayName: "Alice",
    storageUrl: storage,
    fetch: pod.fetch,
    subscribe: () => () => {},
    reset: async () => {},
  };
  let tasks!: TasksContextValue;
  function Consumer() {
    tasks = useTasks();
    return null;
  }
  const view = await mount(h(TasksProvider, { session, children: h(Consumer) }));
  await act(async () => {
    await vi.waitFor(() => expect(tasks.status).toBe("ready"));
  });
  const inbox = tasks.projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  await act(async () => {
    await tasks.loadTasks(inbox);
    await tasks.createTask(inbox, { title: "Delete on navigation" });
  });
  const row = tasks.cache.getSnapshot().views.find(({ title }) => title === "Delete on navigation");
  if (!row) throw new Error("Missing task");
  return { ...view, row, tasks };
}

it.each([
  "undo",
  "writing",
])("waits for the entire move to Trash before opening Drive during %s", async (stage) => {
  const pod = new Pod();
  const { row, tasks, unmount } = await openTasks(pod);
  const copy = Promise.withResolvers<void>();
  const confirm = Promise.withResolvers<void>();
  let writes = 0;
  pod.intercept = async ({ method, url }) => {
    if (method === "PUT" && url.includes("/.trash/") && url.endsWith(".ttl"))
      await (++writes === 1 ? copy : confirm).promise;
    return undefined;
  };
  const drive = vi.fn();
  const load = vi.fn();
  expect(closeWarns()).toBe(false);
  await act(() => deleteTask(row, tasks));
  expect(closeWarns()).toBe(true);
  if (stage === "writing")
    await act(() => {
      void pendingDeletes(tasks.cache).finish(row.url);
    });
  expect(leavingNeedsWarning()).toBe(true);
  await act(() => leaveBy(drive, load));
  await act(async () => {
    await vi.waitFor(() => expect(writes).toBe(1));
  });
  expect(drive).not.toHaveBeenCalled();
  expect(pod.files.has(row.url)).toBe(true);
  expect(pod.requests.some(({ method }) => method === "DELETE")).toBe(false);
  await act(async () => {
    copy.resolve();
    await vi.waitFor(() => expect(writes).toBe(2));
  });
  expect(pod.files.has(row.url)).toBe(false);
  expect(closeWarns()).toBe(true);
  expect(drive).not.toHaveBeenCalled();
  await act(async () => {
    confirm.resolve();
    await vi.waitFor(() => expect(drive).toHaveBeenCalledOnce());
  });
  expect(load).not.toHaveBeenCalled();
  expect(closeWarns()).toBe(false);
  await unmount();
  const { items } = await tasks.cache.store.loadTrash();
  expect(items).toMatchObject([{ original: row.url, title: row.title }]);
  expect(items[0]?.phase).toBeUndefined();
  expect(pod.requests.filter(({ method }) => method === "DELETE")).toHaveLength(1);
});

it("Undo cancels the close warning as well as the deletion", async () => {
  const pod = new Pod();
  const { row, tasks } = await openTasks(pod);
  await act(() => deleteTask(row, tasks));
  await act(() => {
    expect(pendingDeletes(tasks.cache).undo(row.url)).toBe(true);
  });
  expect(closeWarns()).toBe(false);
  expect(leavingNeedsWarning()).toBe(false);
  await act(() => window.dispatchEvent(new Event("pagehide")));
  expect(localStorage.getItem(closingDeleteKey(webId, storage))).toBeNull();
  expect(pod.files.has(row.url)).toBe(true);
});

it("remembers an interrupted close privately and never replays a delete on that evidence", async () => {
  const pod = new Pod();
  const { row, tasks, unmount } = await openTasks(pod);
  const { toast } = await import("@jeswr/suite-ui");
  vi.mocked(toast.error).mockClear();
  pod.intercept = ({ method, url }) =>
    method === "PUT" && url.includes("/.trash/") ? new Response(null, { status: 403 }) : undefined;
  await act(() => deleteTask(row, tasks));
  const key = closingDeleteKey(webId, storage);
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(key)).toMatch(/^[a-f0-9-]{36}$/);
    expect(await pendingDeletes(tasks.cache).settle()).toBe(false);
  });
  expect(toast.error).toHaveBeenCalledWith("You don't have access", {
    action: { label: "Retry", onClick: expect.any(Function) },
  });
  await unmount();
  const other = closingDeleteKey(webId, "https://elsewhere.example/");
  localStorage.setItem(other, "different");
  notices.warning.mockClear();
  await openTasks(pod);
  expect(notices.warning).toHaveBeenCalledExactlyOnceWith(
    "A tab closed during a deletion. Check your tasks and Trash.",
    { duration: Number.POSITIVE_INFINITY, closeButton: true },
  );
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem(other)).toBe("different");
  localStorage.removeItem(other);
  expect(pod.files.has(row.url)).toBe(true);
  expect(pod.requests.some(({ method }) => method === "DELETE")).toBe(false);
  notices.warning.mockClear();
});

it("clears a pagehide reminder only when this tab finished its own move", async () => {
  const pod = new Pod();
  const { row, tasks } = await openTasks(pod);
  const key = closingDeleteKey(webId, storage);
  await act(() => deleteTask(row, tasks));
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(key)).toBeTruthy();
    expect(await pendingDeletes(tasks.cache).settle()).toBe(true);
  });
  expect(pod.files.has(row.url)).toBe(false);
  expect(localStorage.getItem(key)).toBeNull();
});

it("a late confirmation cannot clear a newer tab's reminder", async () => {
  const pod = new Pod();
  const { row, tasks } = await openTasks(pod);
  const key = closingDeleteKey(webId, storage);
  await act(() => deleteTask(row, tasks));
  try {
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      expect(localStorage.getItem(key)).toBeTruthy();
      localStorage.setItem(key, "later");
      expect(await pendingDeletes(tasks.cache).settle()).toBe(true);
    });
    expect(localStorage.getItem(key)).toBe("later");
  } finally {
    localStorage.removeItem(key);
  }
});

it("still warns and copies the task before deleting if the reminder cannot be stored", async () => {
  const pod = new Pod();
  const { row, tasks } = await openTasks(pod);
  const set = window.Storage.prototype.setItem;
  const key = closingDeleteKey(webId, storage);
  const blocked = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    name,
    value,
  ) {
    if (name === key) throw new Error("Storage blocked");
    set.call(this, name, value);
  });
  try {
    await act(() => deleteTask(row, tasks));
    expect(closeWarns()).toBe(true);
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      expect(await pendingDeletes(tasks.cache).settle()).toBe(true);
    });
    expect(blocked).toHaveBeenCalledWith(key, expect.any(String));
    expect(localStorage.getItem(key)).toBeNull();
    expect(closeWarns()).toBe(false);
    expect(pod.files.has(row.url)).toBe(false);
    expect((await tasks.cache.store.loadTrash()).items).toMatchObject([{ original: row.url }]);
  } finally {
    blocked.mockRestore();
  }
});

it("flushes a pending delete when navigating out of the provider, before actual document teardown", async () => {
  const pod = new Pod();
  const fetch = vi.fn(pod.fetch);
  const unsubscribe = vi.fn();
  const session: PodSession = {
    mode: "demo",
    webId,
    displayName: "Alice",
    storageUrl: storage,
    fetch,
    subscribe: () => unsubscribe,
    reset: async () => {},
  };
  let tasks: TasksContextValue | undefined;
  function Consumer() {
    tasks = useTasks();
    return null;
  }
  const { render, unmount } = await mount(h(TasksProvider, { session, children: h(Consumer) }));
  await act(async () => {
    await vi.waitFor(() => expect(tasks?.status).toBe("ready"));
  });
  const context = tasks as TasksContextValue | undefined;
  const inbox = context?.projects[0];
  if (!context || !inbox) throw new Error("Missing provider");
  await act(async () => {
    await context.loadTasks(inbox);
    await context.createTask(inbox, { title: "Delete before leaving Tasks" });
  });
  const view = context.cache.getSnapshot().views[0];
  if (!view) throw new Error("Missing task");
  await act(() => deleteTask(view, context));
  expect(pod.files.has(view.url)).toBe(true);
  expect(pod.requests.filter((request) => request.method === "DELETE")).toHaveLength(0);
  // A suite route transition removes Tasks without firing pagehide.
  await render(h("main", null, "Another suite app"));
  await act(async () => {
    await vi.waitFor(() => expect(pod.files.has(view.url)).toBe(false));
  });
  expect(unsubscribe).toHaveBeenCalledOnce();
  const { toast } = await import("@jeswr/suite-ui");
  expect(toast.dismiss).toHaveBeenCalledWith(vi.mocked(toast.success).mock.calls.at(-1)?.[1]?.id);
  await act(() => window.dispatchEvent(new Event("pagehide")));
  await unmount();
  expect(fetch.mock.calls.filter(([, init]) => init?.method === "DELETE")).toEqual([
    [view.url, expect.objectContaining({ method: "DELETE", keepalive: true })],
  ]);
});

it("commits a delete still inside its Undo window before an account switch, and waits for it", async () => {
  const pod = new Pod();
  const session: PodSession = {
    mode: "demo",
    webId,
    displayName: "Alice",
    storageUrl: storage,
    fetch: pod.fetch,
    subscribe: () => () => {},
    reset: async () => {},
  };
  let tasks: TasksContextValue | undefined;
  function Consumer() {
    tasks = useTasks();
    return null;
  }
  const { unmount } = await mount(h(TasksProvider, { session, children: h(Consumer) }));
  await act(async () => {
    await vi.waitFor(() => expect(tasks?.status).toBe("ready"));
  });
  const context = tasks as TasksContextValue;
  const inbox = context.projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  await act(async () => {
    await context.loadTasks(inbox);
    await context.createTask(inbox, { title: "Delete before switching" });
  });
  const view = context.cache.getSnapshot().views[0];
  if (!view) throw new Error("Missing task");
  await act(() => deleteTask(view, context));
  expect(switching.handlers.size).toBe(1);
  const [handler] = switching.handlers;
  // Another account's switch leaves this one's pending delete alone.
  expect(handler?.({ webId: "https://other.example/#me", storageUrl: storage })).toBeUndefined();
  expect(pod.files.has(view.url)).toBe(true);
  // Leaving this account: the switch waits until the DELETE has landed.
  let settled: unknown;
  await act(async () => {
    settled = await handler?.({ webId, storageUrl: storage });
  });
  expect(settled).toBe(true);
  expect(pod.files.has(view.url)).toBe(false);
  // A delete the switch could not wait for is reported under the next account, until closed.
  switching.unfinished.at(-1)?.();
  expect(notices.warning).toHaveBeenCalledExactlyOnceWith(UNFINISHED_DELETE_NOTICE, {
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
  });
  await unmount();
  expect(switching.handlers.size).toBe(0);
});

it("reports a delete that fails inside the switch bound as unfinished (sst-c3af)", async () => {
  const pod = new Pod();
  let failDeletes = false;
  const fetch: typeof globalThis.fetch = async (input, init) =>
    failDeletes && init?.method === "DELETE"
      ? new Response(null, { status: 500 })
      : pod.fetch(input, init);
  const session: PodSession = {
    mode: "demo",
    webId,
    displayName: "Alice",
    storageUrl: storage,
    fetch,
    subscribe: () => () => {},
    reset: async () => {},
  };
  let tasks: TasksContextValue | undefined;
  function Consumer() {
    tasks = useTasks();
    return null;
  }
  switching.handlers.clear();
  const { unmount } = await mount(h(TasksProvider, { session, children: h(Consumer) }));
  await act(async () => {
    await vi.waitFor(() => expect(tasks?.status).toBe("ready"));
  });
  const context = tasks as TasksContextValue;
  const inbox = context.projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  await act(async () => {
    await context.loadTasks(inbox);
    await context.createTask(inbox, { title: "Delete that fails" });
  });
  const view = context.cache.getSnapshot().views[0];
  if (!view) throw new Error("Missing task");
  await act(() => deleteTask(view, context));
  failDeletes = true;
  const [handler] = switching.handlers;
  let settled: unknown;
  await act(async () => {
    settled = await handler?.({ webId, storageUrl: storage });
  });
  // The switch shows the unfinished notice instead of treating the failure as done.
  expect(settled).toBe(false);
  expect(pod.files.has(view.url)).toBe(true);
  await unmount();
});
