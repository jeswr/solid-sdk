// AUTHORED-BY Codex GPT-6.1-Sol
import { type ReactNode, StrictMode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { draftKey, readDraft } from "../../src/apps/tasks/state/session-draft";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { mailDraftLink, readMailDraft } from "../../src/lib/mail-draft";
import { act, h, key, mount } from "../drive-ui-dom";
import { storage, webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let pathname = "/tasks/inbox";
let search = "";
let params: Record<string, string> = {};
let session: object = { status: "ready", session: { webId } };
let frameDetails: ReactNode;
const replace = vi.fn();
let cache: TasksCache;
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
  useParams: () => params,
  useRouter: () => ({ replace, push: vi.fn() }),
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => session,
}));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ actions, children, details }: Record<string, ReactNode>) => {
    frameDetails = details;
    return h("div", null, h("header", null, actions), h("main", null, children));
  },
}));
vi.mock("../../src/apps/tasks/components/sidebar", () => ({ TasksSidebar: () => null }));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  TasksProvider: ({ children }: { children: ReactNode }) => children,
  useTasks: () => ({ ...cache.getSnapshot(), cache, webId, inboxUrl: cache.inboxUrl }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Toaster: () => null,
}));

import { TasksApp } from "../../src/apps/tasks/components/tasks-app";
import { ViewToolsSlot } from "../../src/apps/tasks/components/view-tools";
import { encodeRef } from "../../src/lib/refs";
import * as frame from "../../src/shell/app-frame";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  for (const name of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
    "DocumentFragment",
    "FormData",
  ] as const)
    vi.stubGlobal(name, window[name]);
  search = "";
  params = {};
  session = { status: "ready", session: { webId } };
  replace.mockReset().mockImplementation((href: string) => {
    search = href.split("?")[1] ?? "";
  });
  localStorage.clear();
  cache = (await frameCache()).cache;
});

it.each([
  "/tasks/completed",
  "/tasks/today",
  "/tasks/upcoming",
  "/tasks/l/bills",
])("shows view options on %s", async (path) => {
  pathname = path;
  const { host } = await mount(h(TasksApp, null, h(ViewToolsSlot)));
  expect(host.querySelector("main .tsk-sort")).not.toBeNull();
  // The top bar stays the shell's own, so phones do not give it a second row.
  expect(host.querySelector("header")?.textContent).toBe("");
});

it.each([
  "/tasks/inbox",
  "/tasks/p/aHR0cHM6Ly9hbGljZS5leGFtcGxlL2hvbWUudHRs",
])("keeps the saved sort control on %s", async (path) => {
  pathname = path;
  localStorage.setItem("suite.tasks.prefs", JSON.stringify({ sort: { [path]: "priority" } }));
  const { host } = await mount(h(TasksApp, null, h(ViewToolsSlot)));
  expect(host.querySelector(".tsk-sort")?.textContent).toBe("Sort: Priority");
});

it("opens the composer for the launcher's New task and drops the request (sst-239c)", async () => {
  pathname = "/tasks/inbox";
  search = "create=task";
  const opened = vi.fn();
  addEventListener("tasks:quick-add", opened);
  try {
    await mount(h(TasksApp, null, "View content"));
    expect(opened).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledWith("/tasks/inbox");
  } finally {
    removeEventListener("tasks:quick-add", opened);
  }
});

it("opens Mail's task in a fresh app session and removes the one-use request", async () => {
  sessionStorage.clear();
  const owner = { mode: "demo", webId, storageUrl: storage } as const;
  const description = "From this email: https://suite.example/mail/t/abc";
  const link = mailDraftLink(owner, { title: "Boiler tomorrow p1", description });
  const url = new URL(link, window.location.origin);
  pathname = url.pathname;
  search = url.search.slice(1);
  session = { status: "ready", session: { ...owner } };
  await mount(h(StrictMode, null, h(TasksApp, null, "View content")));
  expect(replace).toHaveBeenCalledExactlyOnceWith("/tasks/inbox");
  const dialog = document.querySelector('[role="dialog"]');
  const [title, body] = dialog?.querySelectorAll("textarea") ?? [];
  expect(title?.value).toBe("Boiler tomorrow p1");
  expect(body?.value).toBe(description);
  expect(dialog?.textContent).not.toContain("Remove Tomorrow");
  expect(dialog?.textContent).toContain("P4");
  expect(readMailDraft(owner, "task", url.searchParams)).toBeUndefined();
  expect(Object.values(sessionStorage).join(" ")).not.toMatch(/Boiler tomorrow|mail\/t\/abc/);
  if (!body) throw new Error("Missing task description");
  const amended = `${description}\nCall Anna first.`;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      body,
      amended,
    );
    body.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(readDraft(`${draftKey(webId, "quick-add")} given`)).toMatchObject({
    title: "Boiler tomorrow p1",
    description: amended,
  });
  sessionStorage.clear();
});

it("fills the form with the words another app sends, saves nothing and clears the address", async () => {
  pathname = "/tasks/inbox";
  const link = "See https://suite.example/mail/t/abc";
  search = `create=task&title=Boiler+tomorrow+p1&description=${encodeURIComponent(link)}&sort=due`;
  await mount(h(TasksApp, null, "View content"));
  expect(replace).toHaveBeenCalledWith("/tasks/inbox?sort=due");
  const dialog = document.querySelector('[role="dialog"]');
  const [title, description] = dialog?.querySelectorAll("textarea") ?? [];
  expect(title?.value).toBe("Boiler tomorrow p1");
  expect(description?.value).toBe(link);
  // Its date and priority stay words until the person types their own.
  expect(dialog?.textContent).not.toContain("Remove Tomorrow");
  expect(dialog?.textContent).toContain("P4");
});

// The phone drawer closes when its "Add task" is pressed, so the button that opened the composer
// is no longer there to take focus back.
it("moves focus to the add button when what opened the composer has gone", async () => {
  pathname = "/tasks/inbox";
  await mount(h(TasksApp, null, "View content"));
  const opener = document.body.appendChild(document.createElement("button"));
  opener.focus();
  await act(() => window.dispatchEvent(new Event("tasks:quick-add")));
  opener.remove();
  const title = document.querySelector<HTMLElement>('[role="dialog"] textarea');
  if (!title) throw new Error("Missing composer");
  await key(title, "Escape");
  await act(() => vi.waitFor(() => expect(document.activeElement?.className).toContain("tsk-fab")));
});

it("says how to sign in when signed out, and offers a retry when the pod cannot be opened", async () => {
  session = { status: "signed-out" };
  const shell = vi.spyOn(frame, "useAppShell").mockReturnValue({} as never);
  const { host, render } = await mount(h(TasksApp, null, "View content"));
  expect(host.querySelector("h1")?.textContent).toBe("Sign in to open your Tasks");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/signin");
  shell.mockRestore();
  session = { status: "error", error: new Error("No storage"), mode: "demo" };
  await render(h(TasksApp, null, "View content"));
  expect(host.querySelector('[role="alert"] button')?.textContent).toBe("Retry");
});

// The panel used to say "This item isn't here any more" while its address was still there (T4).
it("closes the open task as it is deleted, without calling it missing", async () => {
  const inbox = cache.getSnapshot().projects[0];
  const task = inbox && (await cache.createTask(inbox, { title: "Old plan" }));
  if (!task) throw new Error("Missing task");
  pathname = "/tasks/inbox";
  search = `task=${encodeRef(task.url)}`;
  const replaced = vi.spyOn(window.history, "replaceState");
  const { host, render } = await mount(h(TasksApp, null, "View content"));
  expect(frameDetails).toBeTruthy();
  cache.hideTask(task.url, true);
  await render(h(TasksApp, null, "View content"));
  expect(frameDetails).toBeUndefined();
  expect(host.textContent).not.toContain("isn't here");
  expect(replaced).toHaveBeenCalledWith(null, "", "/tasks/inbox");
  replaced.mockRestore();
});

// A list read again while a new project was being saved took it off its page for a moment, and the
// form with the words being typed went with it.
it("shows a new project at every moment of its save, whatever is read meanwhile", async () => {
  const placing = Promise.withResolvers<void>();
  const place = Promise.withResolvers<void>();
  const update = cache.store.updateProject.bind(cache.store);
  vi.spyOn(cache.store, "updateProject").mockImplementation(async (...args) => {
    placing.resolve();
    await place.promise;
    return update(...args);
  });
  const creating = cache.createProject("Garden");
  const first = cache.getSnapshot().projects.find(({ tracker }) => tracker.title === "Garden");
  if (!first) throw new Error("Missing project");
  const seen: unknown[] = [];
  const stop = cache.subscribe(() => {
    const { projects, tasks } = cache.getSnapshot();
    const gardens = projects.filter(({ tracker }) => tracker.title === "Garden");
    const address = cache.addressOf(first.url);
    seen.push([gardens.map(({ url }) => url === address), tasks[address]?.status]);
  });
  await placing.promise;
  await cache.refreshProjects();
  const listed = cache.getSnapshot().projects.length;
  await cache.loadEveryProject();
  place.resolve();
  const saved = await creating;
  if (!saved) throw new Error("Not saved");
  await cache.settleTasks(saved, true);
  stop();
  expect(cache.getSnapshot().projects).toHaveLength(listed);
  expect(cache.addressOf(first.url)).toBe(saved.url);
  expect(new Set(seen.map((moment) => JSON.stringify(moment)))).toEqual(
    new Set([JSON.stringify([[true], "ready"])]),
  );
});

// The form closed, with what had been typed, when a new project got its own address (sst-7863).
it.each([
  "",
  "/board",
])("keeps the open form and its words when a new project's address changes%s", async (view) => {
  const release = Promise.withResolvers<void>();
  const create = cache.store.createProject.bind(cache.store);
  vi.spyOn(cache.store, "createProject").mockImplementation(async (...args) => {
    await release.promise;
    return create(...args);
  });
  const creating = cache.createProject("Garden");
  const pending = cache.getSnapshot().projects.find(({ tracker }) => tracker.title === "Garden");
  if (!pending) throw new Error("Missing project");
  params = { ref: encodeRef(pending.url) };
  pathname = `/tasks/p/${params.ref}${view}`;
  const replaced = vi.spyOn(window.history, "replaceState").mockImplementation((_s, _t, url) => {
    pathname = String(url);
  });
  const { render } = await mount(h(TasksApp, null, "View content"));
  await act(() => window.dispatchEvent(new Event("tasks:quick-add")));
  const title = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
  await act(() => {
    const field = title() as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      "Buy seeds",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  release.resolve();
  const saved = await creating;
  if (!saved) throw new Error("Not saved");
  expect(saved.url).not.toBe(pending.url);
  await render(h(TasksApp, null, "View content"));
  await render(h(TasksApp, null, "View content"));
  expect(pathname).toBe(`/tasks/p/${encodeRef(saved.url)}${view}`);
  expect(title()?.value).toBe("Buy seeds");
  await key(title() as HTMLElement, "Enter");
  await act(() =>
    vi.waitFor(() =>
      expect(cache.getSnapshot().tasks[saved.url]?.items.map(({ task }) => task.title)).toEqual([
        "Buy seeds",
      ]),
    ),
  );
  replaced.mockRestore();
  // Going anywhere else still closes it.
  await act(() => window.dispatchEvent(new Event("tasks:quick-add")));
  expect(title()).not.toBeNull();
  params = {};
  pathname = "/tasks/today";
  await render(h(TasksApp, null, "View content"));
  expect(title()).toBeNull();
});
