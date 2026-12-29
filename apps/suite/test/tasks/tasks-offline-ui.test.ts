// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { ConnectionContext } from "../../src/shell/sync/connection-state";
import { EditContext, type EditSession } from "../../src/shell/sync/edit-context";
import { act, click, h, mount } from "../drive-ui-dom";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
let connection: "online" | "offline" = "offline";
const choose = vi.fn().mockResolvedValue(undefined);
const shareAdapter = vi.fn();
const conflict = {
  id: "conflict",
  itemId: "edit",
  url: "https://pod.test/alice/tasks/projects/inbox/task.ttl",
};
let conflicts: (typeof conflict)[] = [];
let shellWebId = "https://pod.test/alice/profile/card#me";
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("../../src/shell/sync/outbox-session", () => ({
  useOutboxSession: () => ({
    account: { webId: shellWebId },
    outbox: {},
    adapter: { resolve: choose },
  }),
}));
vi.mock("@jeswr/suite-sdk/offline", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useOutbox: (outbox: unknown) =>
    !outbox
      ? { pending: [], conflicts: [] }
      : {
          pending: conflicts.length
            ? [{ id: "edit", guard: { tag: "tasks.intent.v1" }, label: "Local task", createdAt: 0 }]
            : [],
          conflicts,
        },
}));
vi.mock("../../src/apps/tasks/state/tasks-context", async () => ({
  ...(await import("./tasks-context-mock")).tasksContext(() => ({
    cache,
    inboxUrl: cache.inboxUrl,
    createTask: cache.createTask.bind(cache),
    updateTask: cache.updateTask.bind(cache),
    addSection: cache.addSection,
    shareAdapter,
  })),
}));

import { ShareProject } from "../../src/apps/tasks/components/share-project";
import { CrossProjectView } from "../../src/apps/tasks/components/views/cross-project-view";
import { ProjectView } from "../../src/apps/tasks/components/views/project-view";
import { TasksConflicts } from "../../src/apps/tasks/state/offline-session";

function Offline({ children }: { children: ReactNode }) {
  return h(
    ConnectionContext,
    { value: { subscribe: () => () => {}, getSnapshot: () => connection } },
    children,
  );
}
beforeEach(() => {
  localStorage.clear();
  conflicts = [];
  connection = "offline";
  choose.mockClear();
  shareAdapter.mockClear();
});

it("renders cached task rows offline and the not-available-offline state for an uncached project", async () => {
  const f = await frameCache();
  cache = f.cache;
  await cache.createTask(f.inbox, { title: "Cached row" });
  const view = await mount(h(Offline, null, h(ProjectView, { inbox: true })));
  expect(view.host.textContent).toContain("Cached row");
  expect(view.host.textContent).not.toContain("Not available offline");
  await view.unmount();
  const missing = await mount(
    h(
      Offline,
      null,
      h(ProjectView, { projectUrl: "https://pod.test/alice/tasks/projects/uncached.ttl" }),
    ),
  );
  expect(missing.host.textContent).toContain("Not available offline");
});

it("doesn't call the Inbox empty while the pod's own tasks have never been read", async () => {
  const f = await frameCache();
  cache = f.cache;
  const unread = vi.spyOn(cache.store, "unread", "get").mockReturnValue(true);
  const inbox = () => mount(h(Offline, null, h(ProjectView, { inbox: true })));
  const empty = await inbox();
  expect(empty.host.textContent).toContain("Can't reach your tasks");
  expect(empty.host.textContent).not.toContain("Your Inbox is empty");
  const buttons = [...empty.host.querySelectorAll("button")].map((item) => item.textContent);
  expect(buttons).toContain("Add task");
  expect(buttons).toContain("Retry");
  await empty.unmount();
  const today = await mount(
    h(
      Offline,
      null,
      h(CrossProjectView, { title: "Today", rows: [], emptyIcon: null, emptyTitle: "All done" }),
    ),
  );
  expect(today.host.textContent).toContain("Can't reach your tasks");
  expect(today.host.textContent).not.toContain("All done");
  await today.unmount();
  await cache.createTask(f.inbox, { title: "Added here" });
  const added = await inbox();
  expect(added.host.textContent).toContain("Added here");
  expect(added.host.querySelector(".tsk-unread")?.textContent).toContain("Can't reach your tasks");
  await added.unmount();
  unread.mockRestore();
  connection = "online";
  const back = await inbox();
  expect(back.host.textContent).not.toContain("Can't reach your tasks");
  await back.unmount();
});

it("explains why sharing is unavailable offline without opening a sharing adapter", async () => {
  const f = await frameCache();
  cache = f.cache;
  const view = await mount(
    h(Offline, null, h(ShareProject, { project: f.inbox, onClose: vi.fn() })),
  );
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe(
    "Sharing needs a connection",
  );
  expect(shareAdapter).not.toHaveBeenCalled();
});

it.each([
  ["Keep mine", "mine"],
  ["Keep theirs", "theirs"],
  ["Keep both", "both"],
])("opens ConflictDialog and dispatches %s to the shell", async (label, choice) => {
  cache = (await frameCache()).cache;
  conflicts = [conflict];
  await mount(h(TasksConflicts, { cache, webId: "https://pod.test/alice/profile/card#me" }));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Title, due date or completion changed elsewhere",
  );
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent === label,
  );
  if (!button) throw new Error(`Missing ${label}`);
  await act(async () => {
    click(button);
  });
  expect(choose).toHaveBeenCalledWith(conflict.id, choice);
});

it("shows no conflict dialog for another account's outbox", async () => {
  cache = (await frameCache()).cache;
  conflicts = [conflict];
  shellWebId = "https://pod.test/mallory/profile/card#me";
  try {
    await mount(h(TasksConflicts, { cache, webId: "https://pod.test/alice/profile/card#me" }));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    shellWebId = "https://pod.test/alice/profile/card#me";
  }
});

it("offers to keep the original when the last step of a task move conflicts", async () => {
  cache = (await frameCache()).cache;
  connection = "online";
  conflicts = [conflict];
  const move = {
    mine: "Keep the original",
    theirs: "Revised task",
    etag: '"2"',
    canCopy: false,
    move: true,
  };
  const edits = {
    account: { webId: shellWebId },
    outbox: { conflicts: () => conflicts },
    review: vi.fn().mockResolvedValue(move),
    choose,
  } as unknown as EditSession;
  const view = await mount(
    h(
      EditContext,
      { value: edits },
      h(Offline, null, h(TasksConflicts, { cache, webId: shellWebId })),
    ),
  );
  const labels = () =>
    [...document.querySelectorAll('[role="dialog"] button')].map((button) => button.textContent);
  expect(labels()).not.toContain("Keep mine");
  expect(labels()).not.toContain("Keep both");
  const keep = [...document.querySelectorAll('[role="dialog"] button')].find(
    (button) => button.textContent === "Keep original",
  );
  if (!keep) throw new Error("No safe option to keep the original");
  await click(keep);
  expect(choose).toHaveBeenCalledExactlyOnceWith(conflict.id, "theirs", move);
  await view.unmount();
});
