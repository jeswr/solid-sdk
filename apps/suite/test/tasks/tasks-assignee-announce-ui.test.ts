// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
// 06-tasks §5.7 in the detail Assignee field: one notice per real change, and the
// "will see this when they open the project" hint returns when a notice cannot be delivered.
import { type ContextType, useSyncExternalStore } from "react";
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
  active: true,
  granted: vi.fn(async (): Promise<boolean | undefined> => true),
}));
vi.mock("../../src/apps/tasks/state/tasks-context", async () => ({
  ...(await import("./tasks-context-mock")).tasksContext(() => ({
    cache,
    webId,
    groupSession: {
      webId,
      storageUrl: storage,
      displayName: "Alice",
      mode: "solid",
      active: () => sharing.active,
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
  })),
}));

import { toast } from "@jeswr/suite-ui";
import { SessionContext } from "@/lib/session/shell-pod-session";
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
  sharing.active = true;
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
function titleField() {
  const field = document.querySelector<HTMLTextAreaElement>(".tsk-composer textarea[placeholder]");
  if (!field) throw new Error("Missing composer");
  return field;
}
const typeTitle = (text: string) =>
  act(() => {
    const field = titleField();
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      text,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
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
  await typeTitle("Mow lawn +bob.example");
  expect(document.querySelector('[aria-label="Remove +bob.example"]')).toBeTruthy();
  await act(() =>
    titleField().form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  const added = () => cache.getSnapshot().views.find((task) => task.title === "Mow lawn");
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledOnce()));
  expect(added()?.assignee).toBe(bob);
});

it("says so when the person given a new task can't be told", async () => {
  notify.mockResolvedValue({ delivered: false, inbox: null, reason: "no-inbox" });
  const project = cache.getSnapshot().projects[0];
  if (!project) throw new Error("Missing project");
  await mount(h(Composer, { project, onClose: vi.fn() }));
  await typeTitle("Rake leaves +bob.example");
  await act(() => titleField().form?.requestSubmit());
  await act(() =>
    vi.waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("bob.example will see this when they open Inbox"),
    ),
  );
});

/** Bob's profile answers only when told to; the form is in a session that can read it. */
async function mountWithProfiles() {
  notify.mockResolvedValue({ delivered: true, inbox: "https://bob.example/inbox/" });
  let answer = (_: Response) => {};
  const readProfile = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  );
  const session = {
    status: "ready",
    session: {
      webId,
      storageUrl: storage,
      displayName: "Alice",
      mode: "solid",
      publicFetch: readProfile,
      fetch: vi.fn(),
    },
  } as unknown as ContextType<typeof SessionContext>;
  const project = cache.getSnapshot().projects[0];
  if (!project) throw new Error("Missing project");
  const onClose = vi.fn();
  await mount(h(SessionContext.Provider, { value: session }, h(Composer, { project, onClose })));
  return {
    readProfile,
    onClose,
    arrive: async () => {
      await act(async () => {
        answer(
          new Response(`<${bob}> <http://xmlns.com/foaf/0.1/name> "Robert Hall" .`, {
            headers: { "content-type": "text/turtle" },
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    },
  };
}
const status = () => document.querySelector(".tsk-composer-status")?.textContent;
const enter = () => act(() => titleField().form?.requestSubmit());
const saved = () => cache.getSnapshot().views.map(({ title, assignee }) => ({ title, assignee }));
async function pasteLines(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  await act(() => titleField().dispatchEvent(event));
}

it("reports a pasted list once, even if a save is retried and delivery finishes out of order", async () => {
  const project = cache.getSnapshot().projects[0];
  if (!project) throw new Error("Missing project");
  const delayed = Promise.withResolvers<{ delivered: boolean }>();
  notify.mockResolvedValue({ delivered: false }).mockReturnValueOnce(delayed.promise);
  let puts = 0;
  frame.pod.intercept = ({ method, url }) => {
    if (method === "PUT" && url.startsWith(project.tracker.stateStore as string) && ++puts === 2)
      return new Response(null, { status: 503 });
  };
  await mount(h(Composer, { project, onClose: vi.fn() }));
  await pasteLines("Dig +bob.example\nPlant +bob.example\nWater +bob.example");
  await act(() => vi.waitFor(() => expect(frame.failures).toHaveBeenCalledOnce()));
  await act(() => frame.failures.mock.calls[0]?.[1]());
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(3)));
  expect(
    saved()
      .map(({ title }) => title)
      .sort(),
  ).toEqual(["Dig", "Plant", "Water"]);
  expect(saved().every(({ assignee }) => assignee === bob)).toBe(true);
  await act(() => delayed.resolve({ delivered: false }));
  expect(toast.success).toHaveBeenCalledExactlyOnceWith(
    "bob.example will see these tasks when they open Inbox",
  );
  await pasteLines("Mow +bob.example\nTrim +bob.example");
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(5)));
  expect(toast.success).toHaveBeenCalledTimes(2);
});

it("combines missed assignments across people and projects, without waiting to save the list", async () => {
  const work = await cache.prepareProjectCreate("Work")();
  if (!work) throw new Error("Missing project");
  await cache.syncProjectMember(work, "https://cy.example/#id", true);
  const project = cache.getSnapshot().projects[0];
  if (!project) throw new Error("Missing inbox");
  const delayed = Promise.withResolvers<{ delivered: boolean }>();
  notify.mockResolvedValue({ delivered: false }).mockReturnValueOnce(delayed.promise);
  await mount(h(Composer, { project, onClose: vi.fn() }));
  await pasteLines("Dig +bob.example\nEmail #Work +cy.example\nWater +bob.example");
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(3)));
  expect(saved()).toHaveLength(3);
  await act(() => delayed.resolve({ delivered: true }));
  expect(toast.success).toHaveBeenCalledExactlyOnceWith("Tasks saved. Not everyone was notified.");
});

it.each([
  true,
  false,
])("keeps a successful or signed-out paste quiet (still here %s)", async (stillHere) => {
  const project = cache.getSnapshot().projects[0];
  if (!project) throw new Error("Missing project");
  const delayed = Promise.withResolvers<{ delivered: boolean }>();
  notify.mockReturnValue(delayed.promise);
  await mount(h(Composer, { project, onClose: vi.fn() }));
  await pasteLines("Dig +bob.example\nWater +bob.example");
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2)));
  sharing.active = stillHere;
  await act(() => delayed.resolve({ delivered: stillHere }));
  expect(toast.success).not.toHaveBeenCalled();
});

it("reads people's names only once one is being typed, and Enter waits for them", async () => {
  // Opening the form used to ask every member of every shared project for their profile.
  const { readProfile, arrive } = await mountWithProfiles();
  await typeTitle("Ring +44 20 about 1 + 2");
  expect(readProfile).not.toHaveBeenCalled();
  await typeTitle("Sweep the path +robert");
  expect(readProfile).toHaveBeenCalledOnce();
  await enter();
  expect(status()).toBe("Reading names…");
  expect(saved()).toEqual([]);
  await arrive();
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledOnce()));
  expect(saved()).toEqual([{ title: "Sweep the path", assignee: bob }]);
});

it("takes Enter back when more is typed before the names arrive", async () => {
  // Whatever was in the field at that moment used to be saved.
  const { arrive } = await mountWithProfiles();
  await typeTitle("Buy milk +robert");
  await enter();
  await typeTitle("Buy milk +robert and br");
  expect(status()).toBe("");
  await arrive();
  expect(saved()).toEqual([]);
  expect(titleField().value).toBe("Buy milk +robert and br");
  // A name alone is no title: nothing is saved, and nothing waits for ever.
  await typeTitle("+robert");
  await enter();
  expect(status()).toBe("");
});

it("keeps the person picked before their name arrives", async () => {
  const { arrive } = await mountWithProfiles();
  await typeTitle("Rake +bob");
  const option = [...document.querySelectorAll('[role="option"]')].find((item) =>
    item.textContent?.includes("bob.example"),
  );
  await click(option as Element);
  await arrive();
  await typeTitle("Rake leaves");
  await enter();
  await act(() => vi.waitFor(() => expect(notify).toHaveBeenCalledOnce()));
  expect(saved()).toEqual([{ title: "Rake leaves", assignee: bob }]);
});

it("holds pasted lines that name someone until the name is read, and never loses them", async () => {
  const { arrive, onClose } = await mountWithProfiles();
  await pasteLines("Dig +robert\nPlant");
  expect(status()).toBe("Reading names…");
  // Closing asks first, and the lines wait for the answer.
  await act(() =>
    titleField().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    ),
  );
  expect(onClose).not.toHaveBeenCalled();
  await arrive();
  expect(saved()).toEqual([]);
  const cancel = [...document.querySelectorAll('[role="alertdialog"] button')].find(
    (button) => button.textContent === "Cancel",
  );
  await click(cancel as Element);
  await act(() => vi.waitFor(() => expect(saved()).toHaveLength(2)));
  expect(saved()).toEqual([
    { title: "Dig", assignee: bob },
    { title: "Plant", assignee: undefined },
  ]);
});

it("reads the names of the project a pasted line goes to, and still takes the typed task", async () => {
  const work = await cache.prepareProjectCreate("Work")();
  if (!work) throw new Error("Missing project");
  await cache.syncProjectMember(work, bob, true);
  await cache.syncProjectMember(cache.getSnapshot().projects[0] as never, bob, false);
  const { arrive } = await mountWithProfiles();
  await typeTitle("Water");
  await pasteLines("Fix #Work +robert\nPlant");
  await enter();
  await arrive();
  await act(() => vi.waitFor(() => expect(saved()).toHaveLength(3)));
  expect(saved()).toContainEqual({ title: "Fix", assignee: bob });
  expect(saved()).toContainEqual({ title: "Water", assignee: undefined });
});
