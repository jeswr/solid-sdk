// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { Toaster, toast } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  path: "/notes",
  query: "",
  replace: vi.fn(),
  context: {} as Record<string, unknown>,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  useSearchParams: () => new URLSearchParams(mocks.query),
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({
  useNotesContext: () => mocks.context,
  NotesBehind: ({ children }: { children: unknown }) => children,
  NotesProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.context.session }),
}));
vi.mock("../src/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../src/apps/notes/state/reminders", () => ({ useNoteReminders: () => {} }));
vi.mock("../src/apps/notes/components/sidebar", () => ({ NotesSidebar: () => null }));
vi.mock("../src/apps/notes/components/notes-grid", () => ({
  NotesGrid: ({
    view,
    label,
    filters,
  }: {
    view: string;
    label?: string;
    filters: { q: string; type?: string };
  }) =>
    h(
      "div",
      {
        "data-notes-list": true,
        "data-view": view,
        "data-label": label,
        "data-query": filters.q,
        "data-type": filters.type,
      },
      h("div", { className: "notes-capture" }, h("input", { "aria-label": "Take a note" })),
    ),
}));
vi.mock("../src/apps/notes/components/note-dialog", () => ({
  NoteDialog: ({ note }: { note: StoredNote }) => h("div", { role: "dialog" }, note.title),
}));
const { NotesApp } = await import("../src/apps/notes/components/notes-app");
const url = "https://alice.demo.pod/notes/idea.ttl";
const note = { url, title: "A saved idea" } as StoredNote;
const resource = { loading: false, data: [], error: undefined };

beforeEach(() => {
  mocks.replace.mockClear();
  mocks.query = "";
  mocks.path = `/notes/n/${encodeRef(url)}`;
  mocks.context = {
    offline: { queued: [], retry: vi.fn(), discard: vi.fn() },
    offlineChanges: { changes: [], retry: vi.fn(), discard: vi.fn(), queue: vi.fn() },
    notes: [],
    refresh: vi.fn(async () => {}),
    active: resource,
    archived: resource,
    trashed: resource,
    prefs: { view: "grid" },
    session: {
      webId: "https://alice.demo.pod/profile/card#me",
      storageUrl: "https://alice.demo.pod/",
    },
    store: {
      containers: { active: "https://alice.demo.pod/notes/" },
      purgeTrash: vi.fn(async () => ({ deleted: [], failed: [] })),
    },
  };
});

it("shows a missing note without redirecting away from its address", async () => {
  const ui = await mount(h(NotesApp, { children: null }));
  expect(ui.host.querySelector("h1")?.textContent).toBe("Note not found");
  expect(ui.host.querySelector("a")?.getAttribute("href")).toBe("/notes");
  expect(ui.host.querySelector("[data-notes-list]")).toBeNull();
  mocks.path = "/notes/n/invalid!";
  await ui.render(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[data-category="not-found"]')).toBeTruthy();
});

it("waits for every folder before declaring a note missing and preserves load errors", async () => {
  mocks.context.archived = { ...resource, loading: true, data: undefined };
  const ui = await mount(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[data-category="not-found"]')).toBeNull();
  expect(ui.host.querySelector('[aria-busy="true"]')).toBeTruthy();
  expect(ui.host.querySelector("[data-notes-list]")).toBeNull();
  mocks.context.archived = {
    ...resource,
    error: new RdfFetchError("Unavailable", { cause: new TypeError("Failed to fetch") }),
  };
  await ui.render(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[data-category="not-found"]')).toBeNull();
  expect(ui.host.querySelector('[data-category="unreachable"]')).toBeTruthy();
  await click(ui.host.querySelector('[data-category="unreachable"] button') as HTMLButtonElement);
  expect(mocks.context.refresh).toHaveBeenCalledOnce();
  mocks.context.archived = { ...resource, error: new RdfFetchError("Refused", { status: 403 }) };
  await ui.render(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[data-category="forbidden"]')).toBeTruthy();
  mocks.context.archived = resource;
  await ui.render(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[data-category="not-found"]')).toBeTruthy();
});

it("leaves expired notes alone until the connection returns", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  onTestFinished(() => online.mockRestore());
  const session = {
    ...(mocks.context.session as object),
    webId: "https://alice.demo.pod/travel#me",
  };
  mocks.context = { ...mocks.context, session };
  const { purgeTrash } = mocks.context.store as { purgeTrash: ReturnType<typeof vi.fn> };
  const ui = await mount(h(NotesApp, { children: null }));
  expect(purgeTrash).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  await ui.render(h(NotesApp, { children: null }));
  expect(purgeTrash).toHaveBeenCalledOnce();
});

it("clears expired notes on a later visit when the pod can't be reached, without a second message", async () => {
  const warned = vi.spyOn(toast, "error");
  const session = { ...(mocks.context.session as object), webId: "https://alice.demo.pod/away#me" };
  mocks.context = { ...mocks.context, session };
  const { purgeTrash } = mocks.context.store as { purgeTrash: ReturnType<typeof vi.fn> };
  purgeTrash.mockRejectedValueOnce(new Error("offline"));
  const first = await mount(h(NotesApp, { children: null }));
  expect(purgeTrash).toHaveBeenCalledOnce();
  expect(warned).not.toHaveBeenCalled();
  await first.render(null as never);
  await mount(h(NotesApp, { children: null }));
  expect(purgeTrash).toHaveBeenCalledTimes(2);
  warned.mockRestore();
});

it("keeps a moving note open until navigation completes, then forgets the old item", async () => {
  mocks.context.notes = [note];
  const ui = await mount(h(NotesApp, { children: null }));
  expect(document.querySelector('[role="dialog"]')?.textContent).toBe("A saved idea");
  mocks.context.notes = [];
  await ui.render(h(NotesApp, { children: null }));
  expect(document.querySelector('[role="dialog"]')?.textContent).toBe("A saved idea");
  mocks.path = "/notes";
  await ui.render(h(NotesApp, { children: null }));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  mocks.path = `/notes/n/${encodeRef(url)}`;
  await ui.render(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[data-category="not-found"]')).toBeTruthy();
});

it("follows a link to a note that has been archived since", async () => {
  const archived = url.replace("/notes/", "/notes/archive/");
  mocks.context.notes = [{ url: archived, title: "A saved idea" }];
  // Until every folder is read, the note may still turn up at the address itself.
  mocks.context.active = { ...resource, loading: true, data: undefined };
  const ui = await mount(h(NotesApp, { children: null }));
  expect(mocks.replace).not.toHaveBeenCalled();
  mocks.context.active = resource;
  await ui.render(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[data-category="not-found"]')).toBeNull();
  expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(`/notes/n/${encodeRef(archived)}`, {
    scroll: false,
  });
});

it("offers the possible notes instead of redirecting an ambiguous old link", async () => {
  const first = url.replace("/notes/", "/notes/archive/");
  const second = first.replace("idea.ttl", "idea-2.ttl");
  mocks.context.notes = [
    { url: first, title: "Last summer", location: "archived" },
    { url: second, title: "Travel", location: "archived" },
  ];
  const ui = await mount(h(NotesApp, { children: null }));
  expect(mocks.replace).not.toHaveBeenCalled();
  expect(ui.host.querySelector("h1")?.textContent).toBe("Which note did you mean?");
  const links = Array.from(ui.host.querySelectorAll("a"));
  for (const [label, address] of [
    ["Last summer", first],
    ["Travel", second],
  ] as const)
    expect(links.find((link) => link.textContent?.includes(label))?.getAttribute("href")).toBe(
      `/notes/n/${encodeRef(address)}`,
    );
});

it("puts the caret in the box when arriving to write a new note", async () => {
  mocks.path = "/notes";
  mocks.query = "create=note";
  const ui = await mount(h(NotesApp, { children: null }));
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Take a note");
  expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/notes");
  mocks.query = "";
  await ui.unmount();
});

it("leaves the shell's toast region the only one on /notes, so a toast outlives leaving Notes", async () => {
  mocks.path = "/notes";
  const regions = () => document.querySelectorAll('section[aria-label^="Notifications"]');
  // The shell's AppearanceEffect mounts the Toaster beside the route content on /notes.
  const ui = await mount(h("div", null, h(Toaster), h(NotesApp, { children: null })));
  expect(regions()).toHaveLength(1);
  await act(() => {
    toast("3 notes are still waiting on this device", { duration: Number.POSITIVE_INFINITY });
  });
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("3 notes are still waiting on this device"),
  );
  // Signing out replaces the route with /welcome: Notes unmounts, the shell region stays.
  await ui.render(h("div", null, h(Toaster)));
  expect(regions()).toHaveLength(1);
  expect(document.body.textContent).toContain("3 notes are still waiting on this device");
  await act(() => {
    toast.dismiss();
  });
});

it.each([
  ["/notes/archive", "", { view: "archived" }],
  [
    "/notes/search",
    "q=cat+nap&type=recordings",
    { view: "search", query: "cat nap", type: "recordings" },
  ],
  ["/notes/label/Ideas%20%26%20plans", "", { view: "label", label: "Ideas & plans" }],
  ["/notes/trash", "", { view: "trashed" }],
] as const)("keeps the same list and filters behind an open note from %s", async (path, query, expected) => {
  mocks.path = path;
  mocks.query = query;
  mocks.context.notes = [note];
  const ui = await mount(h(NotesApp, { children: null }));
  const list = () => ui.host.querySelector<HTMLElement>("[data-notes-list]");
  const original = list();
  expect(original?.dataset).toMatchObject(expected);
  mocks.path = `/notes/n/${encodeRef(url)}`;
  mocks.query = "";
  await ui.render(h(NotesApp, { children: null }));
  expect(ui.host.querySelector('[role="dialog"]')).toBeTruthy();
  expect(list()).toBe(original);
  expect(list()?.dataset).toMatchObject(expected);
  mocks.path = path;
  mocks.query = query;
  await ui.render(h(NotesApp, { children: null }));
  expect(list()).toBe(original);
  expect(list()?.dataset).toMatchObject(expected);
});
