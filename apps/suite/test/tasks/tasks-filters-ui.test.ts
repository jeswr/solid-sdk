// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import type { ContextType } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { NS, node, Store, serialize } from "../../src/apps/tasks/lib/model/rdf";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { act, click, h, key, mount } from "../drive-ui-dom";
import { now, type Pod, storage, webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
let pod: Pod;
let path = "/tasks/inbox";
let active = true;
const push = vi.fn();
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (load) => ({
  ...(await load<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => path,
  useParams: () => ({ slug: "bills" }),
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/apps/tasks/state/clock", () => ({ useNow: () => now }));
vi.mock("../../src/apps/tasks/state/tasks-context", async () => ({
  ...(await import("./tasks-context-mock")).tasksContext(() => ({
    cache,
    webId,
    groupSession: { active: () => active },
    inboxUrl: cache.inboxUrl,
    renameProject: cache.renameProject,
    archiveProject: cache.archiveProject,
    deleteProject: cache.deleteProject.bind(cache),
  })),
}));

import { FilterRoute } from "../../src/apps/tasks/components/native-routes";
import { TasksSidebar } from "../../src/apps/tasks/components/sidebar";
import { FilterView } from "../../src/apps/tasks/components/views/filter-view";
import { parseQuery } from "../../src/apps/tasks/lib/views/query";
import { SessionContext } from "../../src/lib/session/shell-pod-session";
import { WebKeyboard } from "../../src/shell/phone/keyboard";

beforeEach(async () => {
  active = true;
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("FormData", window.FormData);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal("HTMLTextAreaElement", window.HTMLTextAreaElement);
  vi.stubGlobal("DocumentFragment", window.DocumentFragment);
  vi.stubGlobal("matchMedia", window.matchMedia);
  path = "/tasks/inbox";
  ({ cache, pod } = await frameCache());
});
const settle = async (check: () => void) =>
  act(async () => {
    await vi.waitFor(check);
  });
function button(text: string, root: ParentNode = document) {
  const result = [...root.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!result) throw new Error(`Missing button ${text}`);
  return result;
}
function field(name: string) {
  const result = document.querySelector<HTMLInputElement>(`[role="dialog"] [name="${name}"]`);
  if (!result) throw new Error(`Missing field ${name}`);
  return result;
}
async function type(name: string, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      field(name),
      value,
    );
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function save() {
  await act(() =>
    document
      .querySelector(".tsk-filter-form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
}
async function menu(name: string, item: string) {
  const trigger = document.querySelector<HTMLElement>(`[aria-label="Filter actions for ${name}"]`);
  if (!trigger) throw new Error("Missing filter menu");
  await act(() => trigger.focus());
  await key(trigger, "ArrowDown");
  await settle(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
  await key(button(item), "Enter");
}
const titles = (host: ParentNode) =>
  [...host.querySelectorAll(".tsk-task-title")].map((item) => item.textContent);

it("creates, opens, renames, edits and deletes a personal filter from the sidebar", async () => {
  const inbox = cache.getSnapshot().projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  await cache.ensureLabels(inbox, ["BILLS, rent"]);
  const mounted = await mount(h(TasksSidebar));
  const { host } = mounted;
  expect(host.querySelector('section[aria-label="Filters"]')).toBeNull();
  await click(button("New filter", host));
  const name = field("name");
  expect(name.labels?.[0]?.textContent).toContain("Filter name");
  expect(document.activeElement).toBe(name);
  await type("name", "Bills");
  await click(field("labels"));
  await click(field("assignedToMe"));
  await save();
  expect(push).toHaveBeenLastCalledWith("/tasks/filters/bills");
  const link = host.querySelector<HTMLAnchorElement>('a[href="/tasks/filters/bills"]');
  expect(link?.textContent).toBe("Bills");
  expect(cache.getSnapshot().projects[0]?.tracker.savedViews[0]?.payload).toContain(
    '"assignedToMe":true',
  );
  await menu("Bills", "Rename");
  await type("name", "My bills");
  await save();
  expect(host.querySelector('a[href="/tasks/filters/bills"]')?.textContent).toBe("My bills");
  await menu("My bills", "Edit filter");
  expect(field("labels").value).toBe("BILLS, rent");
  expect(field("labels").checked).toBe(true);
  expect(field("assignedToMe").checked).toBe(true);
  await type("text", "pay");
  await click(field("includeCompleted"));
  await save();
  expect(
    JSON.parse(cache.getSnapshot().projects[0]?.tracker.savedViews[0]?.payload ?? ""),
  ).toMatchObject({ text: "pay", includeCompleted: true, labels: ["BILLS, rent"] });
  path = "/tasks/filters/bills";
  await mounted.render(h(TasksSidebar));
  await menu("My bills", "Delete");
  await settle(() => expect(cache.getSnapshot().saving).toEqual([]));
  expect(host.querySelector('section[aria-label="Filters"]')).toBeNull();
  expect(push).toHaveBeenLastCalledWith("/tasks/inbox");
  expect((await cache.store.readProject(cache.inboxUrl)).tracker.savedViews).toEqual([]);
  const [message, options] = toast.success.mock.calls.at(-1) as unknown as [
    string,
    { action: { onClick: () => void } },
  ];
  expect(message).toBe("Deleted 'My bills'");
  await act(() => options.action.onClick());
  await settle(() => expect(cache.getSnapshot().saving).toEqual([]));
  expect((await cache.store.readProject(cache.inboxUrl)).tracker.savedViews).toMatchObject([
    { name: "My bills", iri: `${cache.inboxUrl}#view-bills` },
  ]);
});

it("cancels with Escape and returns focus without writing", async () => {
  const { host } = await mount(h(TasksSidebar));
  const trigger = button("New filter", host);
  await act(() => trigger.focus());
  await click(trigger);
  await type("name", "Unfinished");
  await key(field("name"), "Escape");
  await settle(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await settle(() => expect(document.activeElement).toBe(trigger));
  expect(cache.getSnapshot().projects[0]?.tracker.savedViews).toEqual([]);
});

it("brings the focused filter field back into view when the keyboard shrinks the dialog", async () => {
  const resize = new Map<Element, () => void>();
  const Previous = globalThis.ResizeObserver;
  vi.stubGlobal(
    "ResizeObserver",
    class extends Previous {
      constructor(private notify: ResizeObserverCallback) {
        super(notify);
      }
      override observe(target: Element) {
        resize.set(target, () => this.notify([], this));
      }
      override disconnect() {
        resize.clear();
      }
    },
  );
  try {
    const { host } = await mount(h(TasksSidebar));
    await click(button("New filter", host));
    await click(button("Write it as text, with and, or and not"));
    const input = field("query");
    const dialog = input.closest('[data-slot="dialog-content"]');
    if (!dialog) throw new Error("Missing dialog");
    expect(document.activeElement).toBe(input);
    input.scrollIntoView = vi.fn();
    resize.get(dialog)?.();
    expect(input.scrollIntoView).not.toHaveBeenCalled();
    document.documentElement.setAttribute("data-phone-keyboard", "");
    resize.get(dialog)?.();
    expect(input.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    await click(button("Cancel"));
    expect(resize.has(dialog)).toBe(false);
  } finally {
    document.documentElement.removeAttribute("data-phone-keyboard");
    vi.stubGlobal("ResizeObserver", Previous);
  }
});

it("renders matches across projects, includes completed on request, and isolates project failures", async () => {
  const inbox = cache.getSnapshot().projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  const home = await cache.createProject("Home");
  if (!home) throw new Error("Missing Home");
  await cache.loadTasks(home);
  await cache.createTask(inbox, { title: "Pay rent", state: "open" });
  await cache.createTask(home, { title: "Pay bill", state: "closed" });
  await cache.createTask(home, { title: "Do dishes", state: "open" });
  const saved = await cache.saveFilter("Bills", { v: 1, text: "Pay" });
  path = "/tasks/filters/bills";
  const mounted = await mount(h("main", null, h(TasksSidebar), h(FilterRoute)));
  expect(titles(mounted.host)).toEqual(["Pay rent"]);
  expect(
    mounted.host.querySelector('a[href="/tasks/filters/bills"]')?.getAttribute("aria-current"),
  ).toBe("page");
  expect(document.title).toBe("Bills · Tasks · Solid Suite");
  await act(() =>
    cache.saveFilter("Bills", { v: 1, text: "Pay", includeCompleted: true }, saved?.iri),
  );
  expect(titles(mounted.host)).toEqual(["Pay rent", "Pay bill"]);
  pod.intercept = (request) =>
    request.url === home.tracker.stateStore ? new Response(null, { status: 403 }) : undefined;
  await act(() => cache.loadTasks(home, true));
  expect(titles(mounted.host)).toEqual(["Pay rent"]);
  expect(mounted.host.textContent).toContain("Home");
  expect(mounted.host.querySelector(".tsk-project-error")).toBeTruthy();
  pod.intercept = undefined;
  await act(() => cache.loadTasks(home, true));
  await act(() => cache.saveFilter("Bills", { v: 1, text: "no match" }, saved?.iri));
  expect(mounted.host.textContent).toContain("No tasks match this filter");
});

it("skips invalid pod payloads and hostile links in both sidebar and route", async () => {
  const inbox = cache.getSnapshot().projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  const dataset = await pod.dataset(inbox.url);
  const owner = node(inbox.tracker.id, dataset);
  for (const [iri, payload] of [
    [`${inbox.url}#view-bad`, '{"v":2}'],
    [inbox.tracker.id, '{"v":1}'],
  ]) {
    owner.iris(`${NS.WF}savedView`).add(iri as string);
    node(iri as string, dataset).setText(`${NS.DCT}title`, "Hidden");
    node(iri as string, dataset).setText(`${NS.WF}viewQuery`, payload);
  }
  pod.seed(inbox.url, await serialize(dataset));
  await cache.refreshProjects();
  const { host } = await mount(h("main", null, h(TasksSidebar), h(FilterView, { slug: "bad" })));
  expect(host.querySelector('section[aria-label="Filters"]')).toBeNull();
  expect(host.querySelector(".tsk-content h1")?.textContent).toBe("Filters");
  expect(host.textContent).not.toContain("No tasks match this filter");
});

it("keeps drafts after a failed write, rolls back the sidebar and supports resubmission", async () => {
  const { host } = await mount(h(TasksSidebar));
  pod.intercept = (request) =>
    request.url === cache.inboxUrl && request.method === "PUT"
      ? new Response(null, { status: 412 })
      : undefined;
  await click(button("New filter", host));
  await type("name", "Retry");
  await act(() =>
    document
      .querySelector(".tsk-filter-form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't save your changes",
    ),
  );
  expect(host.querySelector('section[aria-label="Filters"]')).toBeNull();
  expect(field("name").value).toBe("Retry");
  pod.intercept = undefined;
  await save();
  expect(push).toHaveBeenLastCalledWith("/tasks/filters/retry");
});

it("does not open a private filter if the account changed while it was saving", async () => {
  const { host } = await mount(h(TasksSidebar));
  await click(button("New filter", host));
  await type("name", "Private plans");
  await type("text", "Letter");
  pod.intercept = ({ method, url }) => {
    if (method === "PUT" && url === cache.inboxUrl) active = false;
  };
  await click(button("Save"));
  await settle(() => expect(cache.getSnapshot().saving).toEqual([]));
  expect(active).toBe(false);
  expect(push).not.toHaveBeenCalled();
});

it("keeps both fields on a refused save and explains the access problem beside Save", async () => {
  const { host } = await mount(h(TasksSidebar));
  await click(button("New filter", host));
  await type("name", "   ");
  await click(button("Write it as text, with and, or and not"));
  await type("query", "##Inbox &");
  await click(button("no time"));
  expect(document.activeElement).toBe(field("query"));
  expect(field("query").value).toBe("##Inbox & no time");
  expect(field("query").selectionStart).toBe(field("query").value.length);
  await click(button("Save"));
  expect(document.activeElement).toBe(field("name"));
  const actions = button("Save").closest("[data-form-actions]");
  expect(actions?.textContent).toContain("Give your filter a name.");
  await type("name", "Unscheduled");
  pod.intercept = ({ method, url }) =>
    url === cache.inboxUrl && method === "PUT" ? new Response(null, { status: 403 }) : undefined;
  await click(button("Save"));
  await settle(() =>
    expect(actions?.querySelector('[role="alert"]')?.textContent).toBe("You don't have access."),
  );
  expect(field("name").value).toBe("Unscheduled");
  expect(field("query").value).toBe("##Inbox & no time");
  expect(push).not.toHaveBeenCalled();
  pod.intercept = undefined;
  await save();
  expect(push).toHaveBeenLastCalledWith("/tasks/filters/unscheduled");
});

it.each([
  false,
  true,
])("saves a written filter once after losing the answer, even with new edits (%s)", async (edit) => {
  const { host } = await mount(h(TasksSidebar));
  await click(button("New filter", host));
  await type("name", "Recent");
  await click(button("Write it as text, with and, or and not"));
  await type("query", "created: today");
  pod.intercept = ({ method, url, body }) => {
    if (url === cache.inboxUrl && method === "PUT") {
      pod.seed(url, body);
      throw new TypeError("Lost the reply");
    }
  };
  await click(button("Save"));
  await settle(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't save"),
  );
  expect(field("query").value).toBe("created: today");
  pod.intercept = undefined;
  const writes = pod.mutations().length;
  if (edit) await click(button("no time"));
  await save();
  expect(pod.mutations()).toHaveLength(writes + (edit ? 1 : 0));
  const saved = (await cache.store.readProject(cache.inboxUrl)).tracker.savedViews;
  expect(saved).toEqual([
    {
      iri: `${cache.inboxUrl}#view-recent`,
      name: "Recent",
      payload: JSON.stringify({ v: 2, text: edit ? "created: today & no time" : "created: today" }),
    },
  ]);
  expect(push).toHaveBeenCalledWith("/tasks/filters/recent");
});

it.each([
  "Rename",
  "Edit filter",
])("rejects a stale %s draft after the tracker refreshes while the editor is open", async (action) => {
  const original = await cache.saveFilter("Bills", { v: 1, text: "original" });
  if (!original) throw new Error("Missing filter");
  await mount(h(TasksSidebar));
  await menu("Bills", action);
  await type("name", "My bills");
  await cache.store.updateProject(await cache.store.readProject(cache.inboxUrl), (tracker) => {
    tracker.defineSavedView("Remote bills", '{"v":1,"text":"remote"}', original.iri);
  });
  await act(() => cache.refreshProjects());
  const writes = pod.mutations().length;
  await act(async () => {
    const finished = new Promise<void>((resolve) => {
      const unsubscribe = cache.subscribe(() => {
        if (!cache.getSnapshot().saving.length) {
          unsubscribe();
          resolve();
        }
      });
    });
    document
      .querySelector(".tsk-filter-form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await finished;
  });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn't save your changes",
  );
  expect(field("name").value).toBe("My bills");
  expect(pod.mutations()).toHaveLength(writes);
  expect((await cache.store.readProject(cache.inboxUrl)).tracker.savedViews).toEqual([
    { iri: original.iri, name: "Remote bills", payload: '{"v":1,"text":"remote"}' },
  ]);
});

it.each([
  "removed",
  "edited",
])("lets me save my draft separately after the filter was %s elsewhere", async (change) => {
  const original = await cache.saveFilter("Work", { v: 2, text: "#Work" });
  if (!original) throw new Error("Missing filter");
  await mount(h(TasksSidebar));
  await menu("Work", "Edit filter");
  await type("name", "Flexible work");
  await type("query", "##Work & no time");
  await cache.store.updateProject(await cache.store.readProject(cache.inboxUrl), (tracker) => {
    if (change === "removed") tracker.removeSavedView(original.iri);
    else tracker.defineSavedView("Remote", JSON.stringify({ v: 2, text: "p1" }), original.iri);
  });
  await act(() => cache.refreshProjects());
  expect(field("query").value).toBe("##Work & no time");
  const writes = pod.mutations().length;
  await click(button("Save"));
  await settle(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "This filter changed elsewhere.",
    ),
  );
  expect(field("name").value).toBe("Flexible work");
  expect(field("query").value).toBe("##Work & no time");
  expect(pod.mutations()).toHaveLength(writes);
  // The answer to Save as new can be lost too. A retry must not create a third filter.
  pod.intercept = ({ method, url, body }) => {
    if (url === cache.inboxUrl && method === "PUT") {
      pod.seed(url, body);
      throw new TypeError("Lost the reply");
    }
  };
  await click(button("Save as new"));
  await settle(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Try again."),
  );
  expect(field("query").value).toBe("##Work & no time");
  pod.intercept = undefined;
  await click(button("Save as new"));
  await settle(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(push).toHaveBeenCalledWith("/tasks/filters/flexible-work");
  expect(pod.mutations()).toHaveLength(writes + 1);
  const views = (await cache.store.readProject(cache.inboxUrl)).tracker.savedViews;
  expect(views.map(({ name }) => name).sort()).toEqual(
    change === "removed" ? ["Flexible work"] : ["Flexible work", "Remote"],
  );
  expect(views.find(({ name }) => name === "Flexible work")?.payload).toBe(
    JSON.stringify({ v: 2, text: "##Work & no time" }),
  );
  if (change === "edited")
    expect(views.find(({ iri }) => iri === original.iri)?.payload).toBe(
      JSON.stringify({ v: 2, text: "p1" }),
    );
});

it("updates the preview when a name arrives, then shows the same open tasks when saved", async () => {
  const inbox = cache.getSnapshot().projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  const mira = "https://people.example/mira/card#me";
  await cache.createTask(inbox, { title: "Order lunch", assignee: mira });
  await cache.createTask(inbox, { title: "Check dates", assignee: mira });
  await cache.createTask(inbox, {
    title: "Closed",
    state: "closed",
    assignee: "https://closed.example/#me",
  });
  await cache.createTask(inbox, { title: "Unassigned" });
  const { promise, resolve } = Promise.withResolvers<Response>();
  const publicFetch = vi.fn(() => promise);
  const session = {
    status: "ready",
    session: { webId, storageUrl: storage, mode: "solid", fetch: pod.fetch, publicFetch },
  } as unknown as ContextType<typeof SessionContext>;
  const ui = await mount(h(SessionContext.Provider, { value: session }, h(TasksSidebar)));
  await click(button("New filter", ui.host));
  await type("name", "Mira");
  await click(button("Write it as text, with and, or and not"));
  const count = () => document.querySelector('[role="dialog"] [role="status"]')?.textContent;
  await type("query", "assigned to: others");
  expect(count()).toBe("2 tasks match now");
  expect(publicFetch).not.toHaveBeenCalled();
  await type("query", "assigned to: Mira");
  expect(count()).toBe("0 tasks match now");
  const profile = new Store();
  node(mira, profile).setText(`${NS.VCARD}fn`, "Mira Patel");
  const body = await serialize(profile);
  await act(() => resolve(new Response(body, { headers: { "Content-Type": "text/turtle" } })));
  await settle(() => expect(count()).toBe("2 tasks match now"));
  expect(publicFetch).toHaveBeenCalledOnce();
  await save();
  await ui.render(h(SessionContext.Provider, { value: session }, h(FilterView, { slug: "mira" })));
  await settle(() => expect(titles(ui.host).sort()).toEqual(["Check dates", "Order lunch"]));
  expect(publicFetch).toHaveBeenCalledOnce();
});

it("turns the choices into text, says what is wrong with it, and saves and reopens it", async () => {
  const inbox = cache.getSnapshot().projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  await cache.createTask(inbox, { title: "Pay rent", priority: "high" });
  await cache.createTask(inbox, { title: "Water plants" });
  const mounted = await mount(h(TasksSidebar));
  await click(button("New filter", mounted.host));
  await type("name", "Urgent");
  await click(field("priorities"));
  await click(button("Write it as text, with and, or and not"));
  expect(field("query").value).toBe("p1");
  const status = () => document.querySelector('[role="dialog"] [role="status"]')?.textContent;
  expect(status()).toBe("1 task matches now");
  await type("query", "p1 &");
  expect(status()).toContain("missing at the end");
  expect(field("query").getAttribute("aria-invalid")).toBe("true");
  await click(button("Save"));
  expect(document.activeElement).toBe(field("query"));
  expect(cache.getSnapshot().projects[0]?.tracker.savedViews).toEqual([]);
  await type("query", "p1 | search: plants");
  expect(status()).toBe("2 tasks match now");
  await save();
  await menu("Urgent", "Edit filter");
  expect(field("query").value).toBe("p1 | search: plants");
  // An example used to replace what was being written.
  await click(button("#Work & no date"));
  expect(field("query").value).toBe("(p1 | search: plants) & #Work & no date");
  // The full list of words adds to the text in the same way.
  const list = document.querySelector('[role="dialog"] details');
  expect(list?.querySelector("summary")?.textContent).toBe("All the words you can use");
  for (const word of list?.querySelectorAll("button") ?? [])
    expect(parseQuery(word.textContent ?? "").error).toBeUndefined();
  await type("query", "p1");
  await click(button("created before: -30 days"));
  expect(field("query").value).toBe("p1 & created before: -30 days");
  await type("query", "");
  await click(button("#Work & no date"));
  expect(field("query").value).toBe("#Work & no date");
});

it("says what the text leaves out, and goes back to the lists with every choice kept", async () => {
  const mounted = await mount(h(TasksSidebar));
  await click(button("New filter", mounted.host));
  await click(field("priorities"));
  await click(field("includeCompleted"));
  await click(button("Write it as text, with and, or and not"));
  const note = () => document.querySelector('[role="dialog"] [role="note"]')?.textContent;
  expect(note()).toBe("Left out of the text: completed tasks.");
  await click(button("Back to the lists"));
  expect(field("priorities").checked).toBe(true);
  expect(field("includeCompleted").checked).toBe(true);
  await click(button("Write it as text, with and, or and not"));
  await type("query", "p1 & today");
  expect(() => button("Back to the lists")).toThrow();
});

it("tracks an on-screen web keyboard for the life of the filter dialog", async () => {
  const viewport = Object.assign(new window.EventTarget(), {
    height: window.innerHeight,
    offsetTop: 0,
    scale: 1,
  });
  const previous = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const root = document.documentElement;
  const query = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (media: string) => ({ ...query(media), matches: media === "(pointer: coarse)" }),
  });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  try {
    const listen = vi.spyOn(viewport, "addEventListener");
    const shell = await mount(h(WebKeyboard));
    const { host } = await mount(h(TasksSidebar));
    await click(button("New filter", host));
    expect(listen.mock.calls.filter(([type]) => type === "resize")).toHaveLength(1);
    await click(button("Write it as text, with and, or and not"));
    expect(document.activeElement).toBe(field("query"));
    viewport.height = window.innerHeight - 310;
    viewport.dispatchEvent(new window.Event("resize"));
    expect(root.hasAttribute("data-phone-keyboard")).toBe(true);
    expect(root.style.getPropertyValue("--keyboard-inset")).toBe("310px");
    expect(button("Save").closest("[data-form-actions]")).toBeTruthy();
    const press = () => new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    expect(button("Save").dispatchEvent(press())).toBe(false);
    expect(document.activeElement).toBe(field("query"));
    viewport.height = window.innerHeight;
    viewport.dispatchEvent(new window.Event("resize"));
    expect(root.hasAttribute("data-phone-keyboard")).toBe(false);
    expect(button("Save").dispatchEvent(press())).toBe(true);
    await click(button("Cancel"));
    expect(root.style.getPropertyValue("--keyboard-inset")).toBe("0px");
    await shell.unmount();
    expect(root.style.getPropertyValue("--keyboard-inset")).toBe("");
  } finally {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: query });
    if (previous) Object.defineProperty(window, "visualViewport", previous);
    else Reflect.deleteProperty(window, "visualViewport");
  }
});
