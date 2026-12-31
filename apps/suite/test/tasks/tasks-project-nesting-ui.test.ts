// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
// The page has to exist before the menus load: they look for one as they do.
import "../drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { serialize } from "../../src/apps/tasks/lib/model/rdf";
import type { StoredProject, TaskStore } from "../../src/apps/tasks/lib/model/store";
import { setPreferencesIdentity } from "../../src/apps/tasks/state/preferences";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { act, click, h, key, mount } from "../drive-ui-dom";
import { type Pod, webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
let work: StoredProject;
let clients: StoredProject;
let acme: StoredProject;
let pod: Pod;
let store: TaskStore;
const dropElements = new Map<string, HTMLElement>();
const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useRouter: () => ({ push }),
}));
vi.mock("../../src/apps/tasks/components/dnd/use-task-drag", () => ({
  useDropTarget: (_id: string, data: { projectUrl: string }) => ({
    ref: (element: HTMLElement | null) => {
      if (element) dropElements.set(data.projectUrl, element);
    },
    over: false,
  }),
}));
vi.mock("../../src/apps/tasks/state/tasks-context", async () =>
  (await import("./tasks-context-mock")).tasksContext(() => ({
    cache,
    webId,
    inboxUrl: cache.inboxUrl,
    archiveProject: cache.archiveProject,
    deleteProject: cache.deleteProject.bind(cache),
    moveProject: cache.moveProject.bind(cache),
  })),
);

import { ProjectBreadcrumb } from "../../src/apps/tasks/components/project-nesting";
import { TasksSidebar } from "../../src/apps/tasks/components/sidebar";

beforeEach(async () => {
  setPreferencesIdentity(undefined);
  localStorage.clear();
  setPreferencesIdentity(webId);
  dropElements.clear();
  ({ cache, pod, store } = await frameCache());
  const projects = await Promise.all(
    ["Work", "Clients", "Acme"].map((name) => cache.createProject(name)),
  );
  if (!projects[0] || !projects[1] || !projects[2]) throw new Error("Missing projects");
  [work, clients, acme] = [projects[0], projects[1], projects[2]];
  await cache.setProjectParent(clients, work.url);
  await cache.setProjectParent(acme, clients.url);
});
afterEach(() => act(() => setPreferencesIdentity(undefined)));

const button = (name: string, root: ParentNode = document) => {
  const item = [...root.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find(
    (item) => item.textContent?.trim() === name || item.getAttribute("aria-label") === name,
  );
  if (!item) throw new Error(`Missing ${name}`);
  return item;
};
async function choose(name: string, action: string, root: ParentNode = document) {
  await key(button(`Project actions for ${name}`, root), "ArrowDown");
  await act(async () => {
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
  });
  await key(button(action), "Enter");
}
const linkNames = (host: ParentNode) =>
  [...host.querySelectorAll(".tsk-projects li > a, .tsk-projects li > .tsk-project-row > a")].map(
    (link) => link.querySelector("span")?.textContent,
  );

function nameField() {
  const input = document.querySelector<HTMLInputElement>(
    ".tsk-inline-edit input, .tsk-new-project input",
  );
  if (!input) throw new Error("Missing project name field");
  return input;
}
it("keeps a refused project name and the same reservation after the drawer closes", async () => {
  const first = await mount(h(TasksSidebar));
  const prepare = vi.spyOn(cache, "prepareProjectCreate");
  const create = vi.spyOn(store, "createProject");
  const url = `${store.projects}garden.ttl`;
  await click(button("New project"));
  await typeName("Garden");
  pod.intercept = (request) =>
    request.method === "PUT" && request.url === url
      ? new Response(null, { status: 403 })
      : undefined;
  await click(button("Create"));
  await act(() =>
    vi.waitFor(() =>
      expect(first.host.querySelector('.tsk-new-project [role="alert"]')?.textContent).toBe(
        "You don't have access",
      ),
    ),
  );
  expect(nameField().value).toBe("Garden");
  expect(pod.files.has(url)).toBe(false);
  await first.unmount();
  pod.intercept = undefined;
  const next = await mount(h(TasksSidebar));
  await click(button("New project"));
  expect(nameField().value).toBe("Garden");
  await click(button("Create"));
  await act(() => vi.waitFor(() => expect(next.host.querySelector(".tsk-new-project")).toBeNull()));
  expect(prepare).toHaveBeenCalledExactlyOnceWith("Garden", undefined, expect.any(Function));
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1]?.[2]).toBe(create.mock.calls[0]?.[2]);
  expect(
    (await store.listProjects()).filter(({ tracker }) => tracker.title === "Garden"),
  ).toHaveLength(1);
  expect(linkNames(next.host)).toContain("Garden");
  expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/tasks\/p\//));
  await click(button("New project"));
  expect(nameField().value).toBe("");
});

it("keeps the new project name until the connection returns", async () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  try {
    const { host } = await mount(h(TasksSidebar));
    await click(button("New project"));
    expect(host.textContent).toContain("Reconnect to create a project.");
    await typeName("At home");
    expect(button("Create")).toHaveProperty("disabled", true);
    online.mockReturnValue(true);
    await act(() => window.dispatchEvent(new Event("online")));
    expect(button("Create")).toHaveProperty("disabled", false);
    expect(nameField().value).toBe("At home");
    await click(button("Create"));
    await act(() => vi.waitFor(() => expect(host.querySelector(".tsk-new-project")).toBeNull()));
    expect(linkNames(host)).toContain("At home");
  } finally {
    online.mockRestore();
  }
});
async function typeName(value: string) {
  await act(() => {
    const field = nameField();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
it("saves a sidebar rename from its button, keeping the name through a refusal and reopening", async () => {
  const first = await mount(h(TasksSidebar));
  await choose("Work", "Rename");
  await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
  await typeName("  ");
  expect(button("Save")).toHaveProperty("disabled", true);
  await typeName("Office");
  pod.intercept = (request) =>
    request.method === "PUT" && request.url === work.url
      ? new Response(null, { status: 403 })
      : undefined;
  await click(button("Save"));
  await act(() =>
    vi.waitFor(() =>
      expect(first.host.querySelector('.tsk-inline-edit [role="alert"]')?.textContent).toBe(
        "You don't have access",
      ),
    ),
  );
  expect(nameField().value).toBe("Office");
  expect((await store.readProject(work.url)).tracker.title).toBe("Work");
  await first.unmount();
  pod.intercept = undefined;
  const next = await mount(h(TasksSidebar));
  await choose("Work", "Rename");
  expect(nameField().value).toBe("Office");
  await click(button("Save"));
  await act(() =>
    vi.waitFor(() => expect(linkNames(next.host)).toEqual(["Office", "Clients", "Acme"])),
  );
  expect((await store.readProject(work.url)).tracker.title).toBe("Office");
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Project actions for Office")));
  await choose("Office", "Rename");
  expect(nameField().value).toBe("Office");
  await typeName("A different name");
  await click(button("Discard"));
  expect(linkNames(next.host)).toEqual(["Office", "Clients", "Acme"]);
  await choose("Office", "Rename");
  expect(nameField().value).toBe("Office");
});

it("keeps a name in this account while tab storage is blocked and the drawer closes", async () => {
  const first = await mount(h(TasksSidebar));
  await choose("Work", "Rename");
  const blocked = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage blocked", "SecurityError");
  });
  try {
    await typeName("First name");
    await typeName("Local name");
    expect(first.host.querySelector(".tsk-inline-edit")?.textContent).toContain("before leaving");
    await first.unmount();
    const next = await mount(h(TasksSidebar));
    await choose("Work", "Rename");
    expect(nameField().value).toBe("Local name");
    expect(next.host.querySelector(".tsk-inline-edit")?.textContent).toContain("before leaving");
    await click(button("Discard"));
    await choose("Work", "Rename");
    expect(nameField().value).toBe("Work");
  } finally {
    blocked.mockRestore();
  }
});

it("keeps the typed name and shows a concurrent rename before replacing it", async () => {
  const { host } = await mount(h(TasksSidebar));
  await choose("Work", "Rename");
  await typeName("My name");
  await store.updateProject(await store.readProject(work.url), (tracker) => {
    tracker.title = "Team name";
  });
  await click(button("Save"));
  await act(() =>
    vi.waitFor(() =>
      expect(host.querySelector(".tsk-inline-edit")?.textContent).toContain("Team name"),
    ),
  );
  expect(nameField().value).toBe("My name");
  expect((await store.readProject(work.url)).tracker.title).toBe("Team name");
  await click(button("Save"));
  await act(() => vi.waitFor(() => expect(linkNames(host)).toContain("My name")));
  expect((await store.readProject(work.url)).tracker.title).toBe("My name");
});

it("uses tabbable disclosure buttons in tree order and persists collapse across remounts", async () => {
  const first = await mount(h(TasksSidebar));
  expect(linkNames(first.host)).toEqual(["Work", "Clients", "Acme"]);
  const toggle = button("Sub-projects of Work", first.host);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(toggle.tabIndex).toBe(0);
  const workRow = toggle.closest("li");
  const childList = workRow?.querySelector(":scope > ul");
  expect(childList).toBeTruthy();
  expect(dropElements.get(work.url)?.contains(childList ?? null)).toBe(false);
  expect(dropElements.get(work.url)?.querySelector("a")?.textContent).toContain("Work");
  expect(toggle.getAttribute("aria-controls")).toBe(childList?.id);
  expect(childList?.querySelector(":scope > li > .tsk-project-row > a")?.textContent).toContain(
    "Clients",
  );
  expect(
    childList?.querySelector(":scope > li > ul > li > .tsk-project-row > a")?.textContent,
  ).toContain("Acme");
  expect(toggle.parentElement?.nextElementSibling?.classList.contains("tsk-project-dot")).toBe(
    true,
  );
  expect(first.host.querySelector('[data-project-depth="3"] a')?.textContent).toContain("Acme");
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(childList?.hasAttribute("hidden")).toBe(true);
  expect(linkNames(first.host)).toEqual(["Work"]);
  expect(JSON.parse(localStorage.getItem("suite.tasks.prefs") ?? "{}").collapsedProjects).toContain(
    work.url,
  );
  await first.unmount();
  const second = await mount(h(TasksSidebar));
  expect(linkNames(second.host)).toEqual(["Work"]);
  await click(button("Sub-projects of Work", second.host));
  expect(linkNames(second.host)).toEqual(["Work", "Clients", "Acme"]);
});

it("keeps nested favourites visible when their parent is collapsed", async () => {
  const { host } = await mount(h(TasksSidebar));
  await choose("Acme", "Add to favourites");
  await click(button("Sub-projects of Work", host));
  expect(host.querySelector('[aria-label="Favourites"] a')?.textContent).toContain("Acme");
  expect(
    host.querySelector('[aria-label="Favourites"] [aria-label="Project actions for Acme"]'),
  ).toBeTruthy();
});

it("offers only parents that accommodate the entire subtree and moves back to top level", async () => {
  const other = await cache.createProject("Other");
  if (!other) throw new Error("Missing project");
  const { host } = await mount(h(TasksSidebar));
  await choose("Clients", "Move under…");
  const select = document.querySelector<HTMLSelectElement>('[role="dialog"] select');
  if (!select) throw new Error("Missing parent selector");
  expect([...select.options].map((option) => option.textContent)).toEqual([
    "Choose a project",
    "Work",
    "Other",
  ]);
  await act(() => {
    select.value = other.url;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click(button("Move"));
  await act(async () => {
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  });
  expect(cache.projectTree.find((node) => node.project.url === clients.url)?.parentUrl).toBe(
    other.url,
  );
  await choose("Clients", "Move to top level", host);
  await act(async () => {
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  });
  expect(cache.projectTree.find((node) => node.project.url === clients.url)?.depth).toBe(1);
});

it("renders the nested project breadcrumb as navigable links", async () => {
  const { host } = await mount(h(ProjectBreadcrumb, { project: acme }));
  const nav = host.querySelector('[aria-label="Project breadcrumb"]');
  if (!nav) throw new Error("Missing breadcrumb");
  expect([...nav.querySelectorAll("a")].map((link) => link.textContent)).toEqual([
    "Work",
    "Clients",
    "Acme",
  ]);
  expect(nav.querySelector('a[aria-current="page"]')?.textContent).toBe("Acme");
  for (const link of nav.querySelectorAll("a"))
    expect(link.getAttribute("href")).toMatch(/^\/tasks\/p\//);
});

it.each([
  "Archive",
  "Delete",
])("asks about children before %s and honours promotion", async (action) => {
  await mount(h(TasksSidebar));
  await choose("Work", action);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    action === "Delete"
      ? "The project and its tasks go to Trash, where you can restore them for 30 days."
      : "Choose what to do with its sub-projects.",
  );
  const choices = document.querySelectorAll<HTMLInputElement>(
    '[role="alertdialog"] input[type="radio"]',
  );
  expect(choices).toHaveLength(2);
  expect(choices[0]?.checked).toBe(true);
  expect(choices[0]?.parentElement?.textContent).toBe("Move sub-projects to top level");
  expect(choices[1]?.parentElement?.textContent).toBe(`Also ${action.toLowerCase()} sub-projects`);
  await click(button(action, document.querySelector('[role="alertdialog"]') ?? document));
  await act(async () => {
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  });
  expect(cache.projectTree.find((node) => node.project.url === clients.url)?.depth).toBe(1);
  expect(cache.projectTree.find((node) => node.project.url === acme.url)?.depth).toBe(2);
});

it.each(["Archive", "Delete"])("honours the 'Also %s sub-projects' radio", async (action) => {
  await mount(h(TasksSidebar));
  await choose("Work", action);
  const radio = document.querySelectorAll<HTMLInputElement>(
    '[role="alertdialog"] input[type="radio"]',
  )[1];
  if (!radio) throw new Error("Missing cascade choice");
  await click(radio);
  await click(button(action, document.querySelector('[role="alertdialog"]') ?? document));
  await act(async () => {
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  });
  expect(cache.projectTree).toEqual([]);
});

it.each([
  "Cancel",
  "Delete",
])("reopens changed cascade confirmation with fresh counts and names, then honours %s", async (action) => {
  const other = await cache.createProject("Other");
  const task = await cache.createTask(acme, { title: "Keep with Clients" });
  if (!other || !task) throw new Error("Missing fixture");
  await mount(h(TasksSidebar));
  await choose("Work", "Delete");
  const radio = document.querySelectorAll<HTMLInputElement>(
    '[role="alertdialog"] input[type="radio"]',
  )[1];
  if (!radio) throw new Error("Missing cascade choice");
  await click(radio);
  let conflicted = false;
  pod.intercept = async (request) => {
    if (conflicted || request.url !== acme.url || request.method !== "PUT") return;
    conflicted = true;
    const moved = await store.readProject(clients.url);
    moved.tracker.parent = undefined;
    pod.seed(clients.url, await serialize(moved.dataset));
    const added = await store.readProject(other.url);
    added.tracker.parent = work.tracker.id;
    pod.seed(other.url, await serialize(added.dataset));
    return new Response(null, { status: 412 });
  };
  await click(button("Delete", document.querySelector('[role="alertdialog"]') ?? document));
  await act(async () => {
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  });
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain(
    "They go to Trash with their tasks, where you can restore them for 30 days.",
  );
  expect(dialog?.textContent).toContain("2 projects: Work, Other");
  expect(dialog?.textContent).not.toContain("Clients");
  expect(pod.files.has(work.url)).toBe(true);
  expect(pod.files.has(other.url)).toBe(true);
  pod.intercept = undefined;
  await click(button(action, dialog ?? document));
  await act(async () => {
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  });
  expect(pod.files.has(work.url)).toBe(action === "Cancel");
  expect(pod.files.has(other.url)).toBe(action === "Cancel");
  expect(pod.files.has(clients.url)).toBe(true);
  expect(pod.files.has(acme.url)).toBe(true);
  expect(pod.files.has(task.url)).toBe(true);
});
