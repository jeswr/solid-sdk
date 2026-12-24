// AUTHORED-BY Claude Opus 5.5
// 06-tasks §5.7 in the detail Assignee field: one notice per real change, and the
// "will see this when they open the project" hint returns when a notice cannot be delivered.
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { act, click, h, mount } from "../drive-ui-dom";
import { storage, webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

const bob = "https://bob.example/profile#me";
let cache: TasksCache;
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
const notify = vi.hoisted(() => vi.fn());
const createNotify = vi.hoisted(() => vi.fn(() => notify));
vi.mock("@jeswr/pod-access/notify", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  createNotify,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("@jeswr/suite-ui", async (original) => {
  const ui = await original<Record<string, unknown>>();
  const { createElement } = await import("react");
  return {
    ...ui,
    toast: { success: vi.fn(), error: vi.fn() },
    PeoplePicker: ({ onChange }: { onChange: (people: { webId: string }[]) => void }) =>
      createElement(
        "button",
        { type: "button", onClick: () => onChange([{ webId: bob }]) },
        "Pick Bob",
      ),
  };
});
const publicFetch = vi.fn() as unknown as typeof fetch;
const sharing = vi.hoisted(() => ({
  available: false,
  granted: vi.fn(async (): Promise<boolean | undefined> => true),
}));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    ...useSyncExternalStore(cache.subscribe, cache.getSnapshot),
    cache,
    webId,
    groupSession: {
      webId,
      storageUrl: storage,
      displayName: "Alice",
      mode: "solid",
      publicFetch,
      fetch: vi.fn(),
    },
    inboxUrl: cache.inboxUrl,
    sharingAvailable: sharing.available,
    shareAdapter: () => ({ granted: sharing.granted }),
    createTask: cache.createTask.bind(cache),
    updateTask: cache.updateTask.bind(cache),
    updateProject: cache.updateProject.bind(cache),
    deleteTask: cache.deleteTask.bind(cache),
  }),
}));

import { Composer } from "../../src/apps/tasks/components/composer/composer";
import { TaskDetail } from "../../src/apps/tasks/components/detail/task-detail";

let frame: Awaited<ReturnType<typeof frameCache>>;
beforeEach(async () => {
  frame = await frameCache();
  cache = frame.cache;
  await cache.syncProjectMember(frame.inbox, bob, true);
});
afterEach(() => {
  vi.clearAllMocks();
  sharing.available = false;
});

function Detail({ url }: { url: string }) {
  const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  const project = snapshot.projects[0];
  const stored = snapshot.tasks[frame.inbox.url]?.items.find((task) => task.url === url);
  return stored && project ? h(TaskDetail, { stored, project, onClose: vi.fn() }) : null;
}
async function pick() {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Pick Bob");
  await click(button as Element);
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}
const HINT = "bob.example will see this when they open the project";

it("announces a new assignee once, over the credential-free fetch", async () => {
  notify.mockResolvedValue({ delivered: true, inbox: "https://bob.example/inbox/" });
  const task = await cache.createTask(frame.inbox, { title: "Pay rent" });
  if (!task) throw new Error("Missing task");
  const { host } = await mount(h(Detail, { url: task.url }));
  await pick();
  expect(createNotify).toHaveBeenCalledWith({
    webId,
    fetch: publicFetch,
    ownStorageRoots: [storage],
  });
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(
    bob,
    expect.objectContaining({ summary: "Alice assigned you 'Pay rent'", actor: webId }),
  );
  expect(host.textContent).not.toContain(HINT);
  // Re-picking the same person is not a new assignment.
  await pick();
  expect(notify).toHaveBeenCalledTimes(1);
});

it("keeps the hint when the notice cannot be delivered", async () => {
  notify.mockResolvedValue({ delivered: false, inbox: null, reason: "no-inbox" });
  const task = await cache.createTask(frame.inbox, { title: "Pay rent" });
  if (!task) throw new Error("Missing task");
  const { host } = await mount(h(Detail, { url: task.url }));
  await pick();
  expect(notify).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain(HINT);
});

it("tells a manager's assignee only while the access rules grant them", async () => {
  notify.mockResolvedValue({ delivered: true, inbox: "https://bob.example/inbox/" });
  sharing.available = true;
  sharing.granted.mockResolvedValueOnce(false);
  const task = await cache.createTask(frame.inbox, { title: "Pay rent" });
  if (!task) throw new Error("Missing task");
  const { host } = await mount(h(Detail, { url: task.url }));
  await pick();
  expect(sharing.granted).toHaveBeenCalledWith(bob);
  expect(notify).not.toHaveBeenCalled();
  expect(host.textContent).toContain(HINT);
});

it("still tells the assignee when this account cannot read the access rules", async () => {
  notify.mockResolvedValue({ delivered: true, inbox: "https://bob.example/inbox/" });
  sharing.available = true;
  sharing.granted.mockResolvedValueOnce(undefined);
  const task = await cache.createTask(frame.inbox, { title: "Pay rent" });
  if (!task) throw new Error("Missing task");
  const { host } = await mount(h(Detail, { url: task.url }));
  await pick();
  expect(notify).toHaveBeenCalledTimes(1);
  expect(host.textContent).not.toContain(HINT);
});

it("tells someone about a task given to them while adding it", async () => {
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  const project = cache.getSnapshot().projects[0];
  if (!project) throw new Error("Missing project");
  await mount(h(Composer, { project, onClose: vi.fn() }));
  const field = document.querySelector<HTMLTextAreaElement>(".tsk-composer textarea[placeholder]");
  if (!field) throw new Error("Missing composer");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      "Mow lawn +bob.example",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(document.querySelector('[aria-label="Remove +bob.example"]')).toBeTruthy();
  await act(() =>
    field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  const added = () => cache.getSnapshot().views.find((task) => task.title === "Mow lawn");
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledOnce()));
  expect(added()?.assignee).toBe(bob);
});
