// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { toast } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { TaskCheck } from "../../src/apps/tasks/components/task-check";
import { ModelError } from "../../src/apps/tasks/lib/model/errors";
import { serialize } from "../../src/apps/tasks/lib/model/rdf";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { createTracker } from "../../src/apps/tasks/lib/model/tracker";
import {
  removeSharedProjectForAccount,
  useTasksPreferences,
} from "../../src/apps/tasks/state/preferences";
import {
  type TasksContextValue,
  TasksProvider,
  useTasks,
} from "../../src/apps/tasks/state/tasks-context";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, h, mount } from "../drive-ui-dom";
import { now, Pod, storage, webId } from "./pod";

const { mentionSaved } = vi.hoisted(() => ({ mentionSaved: vi.fn(async () => {}) }));
vi.mock("@jeswr/suite-sdk/chips", () => ({ notifySavedText: mentionSaved }));
vi.mock("@jeswr/suite-ui", () => ({
  defaultRailPins: [],
  suiteApps: [],
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("../../src/apps/tasks/state/access", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  ensurePrivateTasksAccess: async () => true,
  ensurePrivateIndexAccess: async () => true,
}));

async function provider(render?: (tasks: TasksContextValue) => ReactNode) {
  const pod = new Pod();
  let changed: ((url: string) => void) | undefined;
  const session: PodSession = {
    mode: "demo",
    webId,
    displayName: "Alice",
    storageUrl: storage,
    fetch: async (input, init) => {
      if (init?.method !== "HEAD") return pod.fetch(input, init);
      const response = await pod.fetch(input);
      return new Response(null, {
        status: response.status,
        headers: { Link: `<${String(input)}.acl>; rel="acl"` },
      });
    },
    subscribe: (listener) => {
      changed = listener;
      return () => {};
    },
    reset: async () => {},
  };
  let current: TasksContextValue | undefined;
  function Consumer() {
    current = useTasks();
    return render?.(current) ?? null;
  }
  const view = await mount(h(TasksProvider, { session, children: h(Consumer) }));
  await act(async () => {
    await vi.waitFor(() => expect(current?.status).toBe("ready"));
  });
  const context = current as TasksContextValue | undefined;
  if (!context) throw new Error("Missing Tasks provider");
  return { ...view, pod, context, changed: (url: string) => changed?.(url) };
}

it("routes sharing feedback through the dialog, with silent cache repair on repeated loads", async () => {
  const { context, pod, changed } = await provider();
  const inbox = context.projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  const bob = "https://bob.example/profile#me";
  expect(context.cache.sharedProjectUrls()).toEqual([]);
  const adapter = context.shareAdapter(inbox);
  expect(context.shareAdapter(inbox)).toBe(adapter);
  const sync = vi.spyOn(context.cache, "syncProjectMember");
  await act(async () => {
    await adapter.setPerson(inbox.url, bob, "editor");
  });
  expect(sync).toHaveBeenCalledWith(inbox, bob, true, { silent: true });
  expect(context.cache.sharedProjectUrls()).toEqual([inbox.url]);
  let task: Awaited<ReturnType<typeof context.createTask>>;
  await act(async () => {
    task = await context.createTask(inbox, { title: "Assigned", assignee: bob });
  });
  if (!task) throw new Error("Missing task");
  const assigned = task;
  const writes = vi
    .spyOn(context.cache.store, "updateTask")
    .mockRejectedValue(new ModelError(412, task.url));
  await act(async () => {
    await expect(adapter.setPerson(inbox.url, bob, null)).rejects.toMatchObject({
      code: "members-sync",
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(adapter.load(inbox.url, new AbortController().signal)).resolves.toMatchObject({
        canManage: true,
        warning: "members-sync",
      });
    }
  });
  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.info).not.toHaveBeenCalled();
  writes.mockRestore();
  await act(async () => {
    expect((await adapter.load(inbox.url, new AbortController().signal)).warning).toBeUndefined();
  });
  expect((await context.cache.store.readTask(task.url)).task.assignee).toBeUndefined();
  expect(context.cache.sharedProjectUrls()).toEqual([]);

  const externalUrl = "https://bob.example/projects/shared.ttl";
  const external = createTracker(
    externalUrl,
    "Shared",
    externalUrl.replace(/\.ttl$/, "/"),
    [bob, webId],
    now,
  );
  pod.seed(externalUrl, await serialize(external.dataset));
  const shared = await context.cache.store.readProject(externalUrl);
  expect(context.shareAdapter(shared)).toBeDefined();
  const invalidate = vi.spyOn(context.cache, "invalidate");
  await act(async () => {
    changed(inbox.url);
    changed(assigned.url);
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith([inbox.url, assigned.url]));
  });
  expect(invalidate).toHaveBeenCalledTimes(1);
  await act(() => window.dispatchEvent(new Event("pagehide")));
});

it("updates the task checkbox after another writer completes it, without reloading the page", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  try {
    const { context, pod, changed, host, unmount } = await provider(({ views }) =>
      views.map((task) => h(TaskCheck, { key: task.url, task, completing: false, pending: false })),
    );
    const cache = context.cache;
    const bobRoot = "https://bob.example/";
    const bob = `${bobRoot}profile#me`;
    await pod.emptyContainer(bobRoot);
    const other = new TaskStore({
      storage: bobRoot,
      webId: bob,
      fetch: pod.fetch,
      typeIndex: false,
      ensurePrivateTasksAccess: async (_url, owner) => owner === bob,
    });
    const home = await other.createProject("Home");
    const task = await other.createTask(home, { title: "Shared chore", state: "open" });
    await act(() => cache.setSharedProjects([{ title: "Home", url: home.url }]));
    await act(() => cache.loadTasks(home));
    const current = () => cache.getSnapshot().views.find((item) => item.url === task.url);
    const checkbox = host.querySelector<HTMLInputElement>("input[type=checkbox]");
    expect(checkbox?.checked).toBe(false);
    const completed = await other.updateTask(task, (item) => {
      item.state = "closed";
    });
    expect(current()?.state).toBe("open");

    const reads = vi.spyOn(cache.store, "listTasks");
    hidden.mockReturnValue(true);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(reads).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    online.mockReturnValue(false);
    await act(() => window.dispatchEvent(new Event("offline")));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(reads).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    await act(() => window.dispatchEvent(new Event("online")));
    // A failed tracker read runs discovery; a failed discovery is silent and backs off.
    vi.spyOn(cache.store, "readProject").mockRejectedValueOnce(new TypeError("Connection lost"));
    const discovery = vi.spyOn(cache.store, "listProjects");
    discovery.mockRejectedValueOnce(new TypeError("Connection lost"));
    vi.mocked(toast.error).mockClear();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(discovery).toHaveBeenCalledTimes(1);
    expect(current()?.state).toBe("open");
    expect(toast.error).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(discovery).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() => expect(current()?.state).toBe("closed"));
    });
    expect(checkbox?.checked).toBe(true);
    expect(reads.mock.calls.map(([folder]) => folder)).toEqual([home.tracker.stateStore]);
    // An unchanged tracker reloads only its tasks.
    expect(discovery).toHaveBeenCalledTimes(1);

    const renamed = await other.updateTask(completed, (item) => {
      item.title = "Renamed by Bob";
    });
    await act(async () => {
      changed(storage);
      await vi.waitFor(() => expect(current()?.title).toBe("Renamed by Bob"));
    });
    expect(checkbox?.getAttribute("aria-label")).toBe("Reopen 'Renamed by Bob'");
    await other.updateTask(renamed, (item) => {
      item.state = "open";
    });
    await act(async () => {
      changed(task.url);
      await vi.waitFor(() => expect(current()?.state).toBe("open"));
    });
    expect(checkbox?.checked).toBe(false);
    // A revoked share must also clear the last readable rows.
    pod.intercept = (req) =>
      req.url === home.url ? new Response(null, { status: 403 }) : undefined;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() => expect(cache.getSnapshot().tasks[home.url]?.status).toBe("error"));
    });
    expect(current()).toBeUndefined();
    expect(host.contains(checkbox)).toBe(false);
    pod.intercept = undefined;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(current()).toBeUndefined();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() => expect(current()?.title).toBe("Renamed by Bob"));
    });
    await unmount();
    reads.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(reads).not.toHaveBeenCalled();
  } finally {
    online.mockRestore();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});

it("keeps direct mutation feedback and Retry available outside sharing reconciliation", async () => {
  const { context } = await provider();
  const inbox = context.projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  const update = vi.spyOn(context.cache.store, "updateProject");
  for (const [error, message] of [
    [new ModelError(412, inbox.url), "Changed elsewhere — refreshed"],
    [new Error("Storage unavailable"), "Storage unavailable"],
    [{ code: "network" }, "Couldn't save your changes"],
  ] as const) {
    update.mockRejectedValueOnce(error);
    await act(async () => {
      await context.renameProject(inbox, "Renamed");
    });
    expect(toast.error).toHaveBeenLastCalledWith(message, {
      action: { label: "Retry", onClick: expect.any(Function) },
    });
  }
  const retry = vi.mocked(toast.error).mock.calls.at(-1)?.[1]?.action;
  if (!retry || typeof retry !== "object" || !("onClick" in retry))
    throw new Error("Missing Retry");
  await act(async () => {
    retry.onClick(new MouseEvent("click") as never);
    await vi.waitFor(() =>
      expect(context.cache.getSnapshot().projects[0]?.tracker.title).toBe("Renamed"),
    );
    const bob = "https://bob.example/profile#me";
    await context.cache.syncProjectMember(inbox, bob, true);
    await context.createTask(inbox, { title: "Direct cleanup", assignee: bob });
    await context.cache.syncProjectMember(inbox, bob, false);
  });
  expect(toast.info).toHaveBeenCalledWith("Unassigned 1 tasks");
});

it("requires the Tasks provider for consumers", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  function Consumer() {
    useTasks();
    return null;
  }
  await expect(mount(h(Consumer))).rejects.toThrow("useTasks must be used within TasksProvider");
  log.mockRestore();
});

it("passes unchanged descriptions for unrelated task edits and prior text for new mentions", async () => {
  const { context } = await provider();
  const inbox = context.projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  let task: Awaited<ReturnType<typeof context.createTask>>;
  await act(async () => {
    task = await context.createTask(inbox, { title: "Title", description: "Private description" });
  });
  if (!task) throw new Error("Missing task");
  const created = task;
  mentionSaved.mockClear();
  let saved: typeof task | undefined;
  await act(async () => {
    saved = await context.updateTask(created, (item) => {
      item.title = "New title";
    });
  });
  expect(mentionSaved).toHaveBeenLastCalledWith(
    expect.anything(),
    task.url,
    "Private description",
    "Private description",
    "New title",
  );
  if (!saved) throw new Error("Missing saved task");
  const previous = saved;
  await act(async () => {
    await context.updateTask(previous, (item) => {
      item.description = "New private description";
    });
  });
  expect(mentionSaved).toHaveBeenLastCalledWith(
    expect.anything(),
    task.url,
    "Private description",
    "New private description",
    "New title",
  );
});

it("diffs mentions against the cached revision a change applied to, not the captured item", async () => {
  const { context } = await provider();
  const inbox = context.projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  let task: Awaited<ReturnType<typeof context.createTask>>;
  await act(async () => {
    task = await context.createTask(inbox, { title: "Title", description: "Before" });
  });
  if (!task) throw new Error("Missing task");
  const captured = task;
  const mentioned = 'Before @[Bob](https://bob.example/profile#me "chip:person")';
  // Another client adds a mention; the refresh lands after the UI captured `task`.
  await context.cache.store.updateTask(captured, (item) => {
    item.description = mentioned;
  });
  await act(async () => {
    await context.cache.invalidate(captured.url);
  });
  mentionSaved.mockClear();
  let saved: typeof task | undefined;
  await act(async () => {
    saved = await context.updateTask(captured, (item) => {
      item.title = "Renamed";
    });
  });
  expect(saved?.task.description).toBe(mentioned);
  expect(mentionSaved).toHaveBeenCalledTimes(1);
  expect(mentionSaved).toHaveBeenLastCalledWith(
    expect.anything(),
    captured.url,
    mentioned,
    mentioned,
    "Renamed",
  );
});

it("forgets a shared project in the live Tasks cache when /shared removes it", async () => {
  localStorage.clear();
  const { context, pod } = await provider();
  const url = "https://bob.example/team.ttl";
  const tracker = createTracker(url, "Team", url.replace(/\.ttl$/, "/"), [webId], now);
  pod.seed(url, await serialize(tracker.dataset));
  let prefs!: ReturnType<typeof useTasksPreferences>;
  function Probe() {
    prefs = useTasksPreferences();
    return null;
  }
  const view = await mount(h(Probe));
  await act(async () => prefs.dispatch({ type: "sharedProject", url, title: "Team" }));
  expect(context.cache.hasSharedProject(url)).toBe(true);
  const forget = vi.spyOn(context.cache, "forgetSharedProject");
  await act(async () => removeSharedProjectForAccount(webId, url));
  expect(forget).toHaveBeenCalledWith(url);
  expect(context.cache.hasSharedProject(url)).toBe(false);
  expect(prefs.preferences.sharedProjects).toEqual([]);
  await view.unmount();
});

it("doubles the shared-project poll wait after each failure, up to 5 minutes, and resets on success", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  try {
    const { context, unmount } = await provider();
    const results = [false, false, false, false, false, false, true];
    const poll = vi
      .spyOn(context.cache, "pollShared")
      .mockImplementation(async () => results.shift() ?? true);
    const waits: number[] = [];
    for (let step = 0; step < 8; ++step) {
      const before = poll.mock.calls.length;
      let waited = 0;
      while (poll.mock.calls.length === before) {
        await act(() => vi.advanceTimersByTimeAsync(10_000));
        waited += 10_000;
      }
      waits.push(waited);
    }
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000, 30_000]);
    // A rejected poll counts as a failure too.
    poll.mockRejectedValueOnce(new Error("Unexpected"));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    const calls = poll.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(poll.mock.calls.length).toBe(calls);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(poll.mock.calls.length).toBe(calls + 1);
    await unmount();
    await act(() => vi.advanceTimersByTimeAsync(300_000));
    expect(poll.mock.calls.length).toBe(calls + 1);
  } finally {
    online.mockRestore();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
