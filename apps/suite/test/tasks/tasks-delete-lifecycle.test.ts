// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { expect, it, vi } from "vitest";
import { deleteTask } from "../../src/apps/tasks/state/actions";
import {
  type TasksContextValue,
  TasksProvider,
  UNFINISHED_DELETE_NOTICE,
  useTasks,
} from "../../src/apps/tasks/state/tasks-context";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, h, mount } from "../drive-ui-dom";
import { Pod, storage, webId } from "./pod";

const notices = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({
  defaultRailPins: [],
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
