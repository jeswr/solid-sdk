// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type { ReplayDelegate } from "@jeswr/suite-sdk/offline";
import { Fragment, useSyncExternalStore } from "react";
import { expect, it, vi } from "vitest";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import * as access from "../../src/apps/tasks/state/access";
import type { TasksOffline } from "../../src/apps/tasks/state/offline";
import type { PodSession } from "../../src/lib/session/types";
import { act, click, h, mount } from "../drive-ui-dom";
import { now, storage, webId } from "./pod";
import { setupOffline } from "./tasks-offline-fixtures";

let connection = "online";
let shell: {
  account: { webId: string };
  storage: unknown;
  outbox: Awaited<ReturnType<typeof setupOffline>>["outbox"];
  adapter: Awaited<ReturnType<typeof setupOffline>>["adapter"];
  registerReplayDelegate(
    tag: string,
    factory: (session: { fetch: typeof fetch }) => ReplayDelegate,
  ): () => void;
};
vi.mock("../../src/shell/sync/connection-state", () => ({
  useConnectionState: () => connection,
}));
vi.mock("../../src/shell/sync/outbox-session", () => ({
  useOutboxSession: () => shell,
}));

import { OfflinePill } from "@jeswr/suite-ui/sync";
import { TasksConflicts, useTasksOffline } from "../../src/apps/tasks/state/offline-session";

function connectShell(f: Awaited<ReturnType<typeof setupOffline>>) {
  shell = {
    account: { webId },
    storage: f.raw,
    outbox: f.outbox,
    adapter: f.adapter,
    registerReplayDelegate: (tag, factory) =>
      f.outbox.registerDelegate(tag, factory({ fetch: f.offlineOptions.fetch })),
  };
}

it.each([
  true,
  false,
])("shows the refused Trash copy only to the account that queued it (active: %s)", async (stillActive) => {
  const f = await setupOffline(false);
  const task = await f.cache.createTask(f.inbox, { title: "Private letter" });
  if (!task) throw new Error("Missing task");
  f.connect(false);
  await f.cache.deleteTask(task, { trash: true });
  connectShell(f);
  let active = true;
  const session: PodSession = {
    mode: "solid",
    webId,
    storageUrl: storage,
    displayName: "Alice",
    fetch: f.offlineOptions.fetch,
    publicFetch: f.pod.fetch,
    subscribe: () => () => {},
    active: () => active,
  };
  const { toast } = await import("@jeswr/suite-ui");
  const warning = vi.spyOn(toast, "warning").mockReturnValue("test");
  const verify = vi.spyOn(access, "ensurePrivateTasksAccess").mockImplementation(async () => {
    active = stillActive;
    return false;
  });
  function Probe() {
    useTasksOffline(session);
    return null;
  }
  connection = "offline";
  const view = await mount(h(Probe));
  try {
    f.connect(true);
    await f.adapter.reconnected();
    expect(verify).toHaveBeenCalled();
    if (stillActive)
      expect(warning).toHaveBeenCalledWith(
        "You don't have access. 'Private letter' hasn't been deleted.",
      );
    else expect(warning).not.toHaveBeenCalled();
    expect(f.pod.files.has(task.url)).toBe(true);
  } finally {
    connection = "online";
    await view.unmount();
  }
});

it("drains an online enqueue after the active replay finishes without another reconnect", async () => {
  const f = await setupOffline(false);
  const task = await f.cache.createTask(f.inbox, { title: "Original" });
  if (!task) throw new Error("Missing task");
  const drain = vi.spyOn(f.adapter, "reconnected");
  connectShell(f);
  const session: PodSession = {
    mode: "solid",
    webId,
    storageUrl: storage,
    displayName: "Alice",
    fetch: f.offlineOptions.fetch,
    publicFetch: f.pod.fetch,
    subscribe: () => () => {},
  };
  let offline!: TasksOffline;
  function Probe() {
    offline = useTasksOffline(session);
    return null;
  }
  const view = await mount(h(Probe));
  const store = new TaskStore({ ...f.storeOptions, fetch: offline.fetch });
  await store.readTask(task.url);
  connection = "offline";
  f.connect(false);
  await view.render(h(Probe));
  const first = await store.updateTask(task, (value) => {
    value.title = "First queued edit";
  });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<undefined>();
  let puts = 0;
  f.pod.intercept = (request) => {
    if (request.url === task.url && request.method === "PUT" && ++puts === 1) {
      started.resolve();
      return release.promise;
    }
    return undefined;
  };
  connection = "online";
  f.connect(true);
  await view.render(h(Probe));
  await started.promise;
  const drains = drain.mock.calls.length;
  const enqueue = vi.spyOn(f.outbox, "enqueue");
  const editing = store.updateTask(first, (value) => {
    value.title = "Queued during replay";
  });
  await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce());
  release.resolve(undefined);
  await editing;
  await vi.waitFor(() => expect(f.outbox.pending()).toEqual([]));
  expect(drain.mock.calls.length).toBeGreaterThan(drains);
  expect((await f.remote.readTask(task.url)).task.title).toBe("Queued during replay");
  await view.unmount();
});

it("scenario 11: keeps the remote rename and the offline completion when the user chooses Keep both", async () => {
  const f = await setupOffline();
  connectShell(f);
  const home = await f.cache.createProject("Home");
  if (!home) throw new Error("Missing Home");
  await f.cache.loadTasks(home);
  const original = await f.cache.createTask(home, { title: "Pick up parcel" });
  if (!original) throw new Error("Missing original task");
  function Sync() {
    const snapshot = useSyncExternalStore(f.adapter.subscribe, f.adapter.getSnapshot);
    return h(
      Fragment,
      null,
      h(OfflinePill, {
        snapshot: { ...snapshot, online: f.offline.online(), reconnecting: false },
        onOpen: () => {},
      }),
      h(TasksConflicts, { webId, cache: f.cache, offline: f.offline }),
    );
  }
  const view = await mount(h(Sync));
  f.connect(false);
  await act(async () => {
    await f.cache.createTask(home, { title: "Buy stamps" });
    await f.cache.completeTask(original, now);
  });
  expect(view.host.querySelector("[data-sync-kind]")?.getAttribute("aria-label")).toContain(
    "2 changes waiting",
  );
  await f.remote.updateTask(original, (item) => {
    item.title = "Pick up letter";
  });
  f.connect(true);
  await act(() => f.adapter.reconnected());
  expect(f.outbox.conflicts().map(({ url }) => url)).toEqual([original.url]);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Title changed elsewhere",
    );
  });
  const keepBoth = [...document.querySelectorAll('[role="dialog"] button')].find(
    (button) => button.textContent === "Keep both",
  );
  if (!keepBoth) throw new Error("Missing Keep both button");
  await click(keepBoth);
  await act(async () => {
    await vi.waitFor(() => expect(f.outbox.pending()).toHaveLength(0));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(view.host.querySelector("[data-sync-kind]")).toBeNull();
  expect((await f.remote.readTask(original.url)).task).toMatchObject({
    title: "Pick up letter",
    state: "open",
  });
  const items = await f.remote.listTasks(home.tracker.stateStore as string);
  expect(items.map(({ task }) => [task.title, task.state]).sort()).toEqual([
    ["Buy stamps", "open"],
    ["Pick up letter", "open"],
    ["Pick up parcel (copy)", "closed"],
  ]);
  await view.unmount();
});
