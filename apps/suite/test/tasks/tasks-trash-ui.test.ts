// AUTHORED-BY Claude Opus 5.6
import "../helpers/british-dates";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DeletedItem } from "../../src/apps/tasks/lib/model/trash";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { encodeRef } from "../../src/lib/refs";
import { act, click, h, mount } from "../drive-ui-dom";
import { now } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

const mocks = vi.hoisted(() => ({
  path: "/tasks/trash",
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  useParams: () => ({}),
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("../../src/apps/tasks/state/clock", () => ({ useNow: () => now }));
vi.mock("../../src/apps/tasks/components/dnd/use-task-drag", () => ({
  useDropTarget: () => ({ ref: () => {}, over: false }),
}));
let cache: TasksCache;
vi.mock("../../src/apps/tasks/state/tasks-context", async () =>
  (await import("./tasks-context-mock")).tasksContext(() => ({ cache })),
);

import { TasksSidebar } from "../../src/apps/tasks/components/sidebar";
import { TrashView } from "../../src/apps/tasks/components/views/trash-view";

let frame: Awaited<ReturnType<typeof frameCache>>;
let bin: DeletedItem[];
let trash: {
  loadTrash: ReturnType<typeof vi.fn<TasksCache["loadTrash"]>>;
  restoreFromTrash: ReturnType<typeof vi.fn<TasksCache["restoreFromTrash"]>>;
  deleteForever: ReturnType<typeof vi.fn<TasksCache["deleteForever"]>>;
  trashAudience: ReturnType<typeof vi.fn<TasksCache["trashAudience"]>>;
};
const deleted = (title: string, fields: Partial<DeletedItem> = {}): DeletedItem => ({
  url: `${frame.store.projects}.trash/${encodeURIComponent(title)}.ttl`,
  kind: "task",
  title,
  original: `${frame.inbox.url}/${encodeURIComponent(title)}`,
  projectUrl: frame.inbox.url,
  projectTitle: "Inbox",
  deletedAt: new Date("2026-10-24T12:00:00Z"),
  tasks: 0,
  comments: 0,
  ...fields,
});
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  frame = await frameCache();
  cache = frame.cache;
  bin = [];
  const drop = (items: DeletedItem[]) => {
    bin = bin.filter(({ url }) => !items.some((item) => item.url === url));
  };
  trash = {
    loadTrash: vi.fn(async () => ({ items: bin, incomplete: false })),
    restoreFromTrash: vi.fn(async (item, target) => {
      drop([item]);
      return target ?? frame.inbox;
    }),
    deleteForever: vi.fn(async (items) => {
      drop(items);
      return 0;
    }),
    trashAudience: vi.fn(async () => "owner" as const),
  };
  Object.assign(cache, trash);
});
afterEach(() => vi.restoreAllMocks());

const text = () => document.body.textContent ?? "";
const find = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")]
    .filter(({ textContent }) => textContent === name)
    .at(-1);
const until = (check: () => void) => act(() => vi.waitFor(check));
const press = async (name: string) => {
  await until(() => expect(find(name)?.disabled).toBe(false));
  await click(find(name) as HTMLButtonElement);
};
const failure = (status: number) => Object.assign(new Error("Refused"), { status });

it("lists what was deleted and gives a task back to the project it was in", async () => {
  bin = [
    deleted("Pay rent", { comments: 2 }),
    deleted("Kitchen", {
      kind: "project",
      projectUrl: `${frame.store.projects}kitchen/`,
      tasks: 3,
    }),
    deleted("Empty", { kind: "project", projectUrl: `${frame.store.projects}empty/`, comments: 1 }),
  ];
  await mount(h(TrashView));
  await until(() =>
    expect(text()).toContain(
      "Tasks and projects you delete stay here for 30 days, where only you can see them.",
    ),
  );
  expect(document.title).toBe("Trash · Tasks · Solid Suite");
  const rows = [...document.querySelectorAll(".tsk-trash li")].map((row) => row.textContent);
  expect(rows[0]).toContain("Task in Inbox · 2 comments");
  expect(rows[0]).toContain("Deleted 24 Oct 2026");
  expect(rows[1]).toContain("Project with 3 tasks");
  expect(rows[2]).toContain("Project with no tasks · 1 comment");
  await press("Restore Pay rent");
  await until(() => expect(document.querySelectorAll(".tsk-trash li")).toHaveLength(2));
  expect(trash.restoreFromTrash.mock.calls[0]?.[0].title).toBe("Pay rent");
  expect(trash.restoreFromTrash.mock.calls[0]?.[1]).toBeUndefined();
  // The keyboard goes on to the item that took its place.
  await until(() => expect(document.activeElement).toBe(find("Restore Kitchen")));
  const [said, options] = mocks.toast.success.mock.calls[0] ?? [];
  expect(said).toBe("Restored 'Pay rent' to Inbox");
  options.action.onClick();
  expect(mocks.push).toHaveBeenCalledWith("/tasks/inbox");
});

it("says that a restored project is private, and opens it", async () => {
  const home = await cache.createProject("Home");
  if (!home) throw new Error("Missing project");
  bin = [deleted("Home", { kind: "project", projectUrl: home.url, tasks: 1 })];
  trash.restoreFromTrash.mockImplementation(async () => {
    bin = [];
    return home;
  });
  await mount(h(TrashView));
  await press("Restore Home");
  await until(() => expect(text()).toContain("Trash is empty"));
  const [said, options] = mocks.toast.success.mock.calls[0] ?? [];
  expect(said).toBe("Restored 'Home'");
  expect(options.description).toBe("Only you can see it now. Share it again if others should.");
  options.action.onClick();
  expect(mocks.push).toHaveBeenCalledWith(`/tasks/p/${encodeRef(home.url)}`);
  await until(() => expect(document.activeElement?.textContent).toBe("Trash"));
});

it("asks for a project when the task's own is gone or archived", async () => {
  const home = await cache.createProject("Home");
  const old = await cache.createProject("Old");
  const theirs = await cache.createProject("Theirs");
  if (!home || !old || !theirs) throw new Error("Missing project");
  await act(() => cache.archiveProject(old));
  const own = cache.isOwnProject.bind(cache);
  vi.spyOn(cache, "isOwnProject").mockImplementation((url) => url !== theirs.url && own(url));
  bin = [
    deleted("Pay rent", { projectUrl: `${frame.store.projects}gone/`, projectTitle: "Flat" }),
    deleted("Mend gate", { projectUrl: old.url, projectTitle: "Old" }),
  ];
  await mount(h(TrashView));
  await until(() => expect(text()).toContain("Task in Flat, which is no longer there"));
  expect(text()).toContain("Task in Old, which is archived");
  await press("Restore Mend gate");
  expect(text()).toContain("The project it was in is archived.");
  await press("Cancel");
  await until(() => expect(document.activeElement).toBe(find("Restore Mend gate")));
  expect(trash.restoreFromTrash).not.toHaveBeenCalled();
  await press("Restore Pay rent");
  expect(text()).toContain("The project it was in is no longer there.");
  const select = document.querySelector("select") as HTMLSelectElement;
  expect(select.value).toBe(frame.inbox.url);
  expect([...select.options].map(({ text }) => text).sort()).toEqual(["Home", "Inbox"]);
  await act(() => {
    select.value = home.url;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await press("Restore");
  await until(() =>
    expect(mocks.toast.success.mock.calls[0]?.[0]).toBe("Restored 'Pay rent' to Home"),
  );
  expect(trash.restoreFromTrash.mock.calls[0]?.[1]?.url).toBe(home.url);
});

it("says why something couldn't be restored, and keeps it", async () => {
  bin = [
    deleted("Pay rent"),
    deleted("Home", { kind: "project", projectUrl: `${frame.store.projects}home/` }),
  ];
  await mount(h(TrashView));
  for (const [name, error, said] of [
    ["Pay rent", failure(404), "'Pay rent' is no longer in Trash."],
    ["Pay rent", failure(503), "Couldn't restore 'Pay rent'. It is still in Trash."],
    [
      "Home",
      failure(409),
      "Couldn't restore 'Home', because another project now has its address. It is still in Trash.",
    ],
  ] as const) {
    trash.restoreFromTrash.mockRejectedValueOnce(error);
    await press(`Restore ${name}`);
    await until(() => expect(mocks.toast.error).toHaveBeenLastCalledWith(said));
  }
  expect(document.querySelectorAll(".tsk-trash li")).toHaveLength(2);
  expect(mocks.toast.success).not.toHaveBeenCalled();
});

it("asks before deleting one for good, and before emptying Trash", async () => {
  bin = [
    deleted("Pay rent"),
    deleted("Call mum"),
    deleted("Home", { kind: "project", projectUrl: `${frame.store.projects}home/`, tasks: 2 }),
  ];
  await mount(h(TrashView));
  await press("Delete forever Pay rent");
  expect(text()).toContain("Delete 'Pay rent' forever?");
  await press("Cancel");
  expect(trash.deleteForever).not.toHaveBeenCalled();
  await press("Delete forever Pay rent");
  await press("Delete forever");
  await until(() => expect(document.querySelectorAll(".tsk-trash li")).toHaveLength(2));
  await press("Delete forever Home");
  expect(text()).toContain("Its 2 tasks will be deleted too. This can't be undone.");
  await press("Cancel");
  await press("Empty trash");
  expect(text()).toContain("1 task and 1 project will be deleted forever. This can't be undone.");
  trash.deleteForever.mockImplementationOnce(async () => {
    bin = bin.slice(1);
    return 1;
  });
  await press("Empty trash");
  await until(() =>
    expect(mocks.toast.error).toHaveBeenLastCalledWith(
      "1 item couldn't be deleted. Check your connection and try again.",
    ),
  );
  await until(() => expect(document.querySelectorAll(".tsk-trash li")).toHaveLength(1));
  trash.deleteForever.mockRejectedValueOnce(failure(500));
  await press("Empty trash");
  await press("Empty trash");
  await until(() =>
    expect(mocks.toast.error).toHaveBeenLastCalledWith(
      "Couldn't delete from Trash. Check your connection and try again.",
    ),
  );
});

it("shows a failure, never an empty Trash, when it can't all be read", async () => {
  trash.loadTrash.mockRejectedValueOnce(failure(503));
  trash.loadTrash.mockResolvedValueOnce({ items: [], incomplete: true });
  await mount(h(TrashView));
  await until(() => expect(document.querySelector(".tsk-trash button")).not.toBeNull());
  expect(text()).not.toContain("Trash is empty");
  await press("Retry");
  await until(() => expect(text()).toContain("Some deleted items couldn't be read."));
  expect(text()).not.toContain("Trash is empty");
  await press("Retry");
  await until(() => expect(text()).toContain("Trash is empty"));
});

it.each([
  ["others", "Other people can see them too, because the folder they are in is shared."],
  ["unknown", "Your pod couldn't confirm that only you can see them."],
] as const)("says so when Trash may be seen by more people: %s", async (audience, said) => {
  bin = [deleted("Pay rent")];
  trash.trashAudience.mockResolvedValue(audience);
  await mount(h(TrashView));
  await until(() => expect(text()).toContain(said));
  expect(text()).not.toContain("where only you can see them");
});

it("reads Trash again once a deletion made elsewhere is saved", async () => {
  const task = await cache.createTask(frame.inbox, { title: "Pay rent" });
  if (!task) throw new Error("Missing task");
  await mount(h(TrashView));
  await until(() => expect(text()).toContain("Trash is empty"));
  bin = [deleted("Pay rent")];
  await act(() =>
    cache.updateTask(task, (item) => {
      item.title = "Pay the rent";
    }),
  );
  await until(() => expect(find("Restore Pay rent")).toBeDefined());
});

it("is linked from the sidebar, with nothing archived", async () => {
  const { host } = await mount(h(TasksSidebar));
  const link = host.querySelector('a[href="/tasks/trash"]');
  expect(link?.textContent).toBe("Trash");
  expect(link?.getAttribute("aria-current")).toBe("page");
});
