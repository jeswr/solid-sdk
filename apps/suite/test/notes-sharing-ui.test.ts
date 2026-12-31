// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra

import { ResourceGrantError } from "@jeswr/pod-auth";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { serializeTurtle } from "../src/apps/docs/lib/model/rdf-io";
import { buildNote } from "../src/apps/notes/lib/model/note";
import { createNotesStore, type StoredNote } from "../src/apps/notes/lib/model/store";
import { NoteSharingAdapter } from "../src/apps/notes/lib/sharing";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const mock = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  pathname: "/notes",
  session: {} as PodSession,
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mock.context }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => mock.pathname,
}));
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mock.session }),
}));
vi.mock("../src/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../src/shell/share/verified-wac-adapter", async () => {
  const { MemorySharingAdapter } = await import("../src/shell/share/memory-adapter");
  return {
    VerifiedWacSharingAdapter: class extends MemorySharingAdapter {
      constructor() {
        super(
          {
            people: [{ webId: "https://pod.example/alice/#me", role: "owner" }],
            canManage: true,
            general: { mode: "restricted" },
          },
          0,
        );
      }
    },
    wacOnlyFetch: (fetch: typeof globalThis.fetch) => fetch,
  };
});
const { NoteCard } = await import("../src/apps/notes/components/note-card");
const { NoteDialog } = await import("../src/apps/notes/components/note-dialog");
const { ShareNote } = await import("../src/apps/notes/components/share-note");
const { SharedNote } = await import("../src/apps/notes/components/shared-note");
const { NotesApp } = await import("../src/apps/notes/components/notes-app");
const note: StoredNote = {
  url: "https://pod.example/alice/notes/ui.ttl",
  title: "Shared",
  body: "<p>Content</p>",
  labels: [],
  revisions: [],
  format: "text/html",
  location: "active",
  etag: '"one"',
};
const session = {
  mode: "demo",
  storageUrl: "https://pod.example/alice/",
  webId: "https://pod.example/alice/#me",
  fetch: vi.fn(),
} as unknown as PodSession;
const memory = () =>
  new MemorySharingAdapter(
    {
      people: [{ webId: session.webId, role: "owner" }],
      general: { mode: "restricted" },
      canManage: true,
    },
    0,
  );
function button(text: string) {
  const element = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === text || item.getAttribute("aria-label") === text,
  );
  expect(element, text).toBeTruthy();
  return element as HTMLButtonElement;
}
beforeEach(() => {
  localStorage.clear();
  mock.pathname = "/notes";
  mock.session = session;
  for (const name of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "HTMLButtonElement",
    "SVGElement",
    "DocumentFragment",
  ] as const)
    vi.stubGlobal(name, window[name]);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  const save = vi.fn(async (note, input) => ({ ...note, ...input, etag: '"two"' }));
  mock.context = {
    session,
    store: {
      save,
      read: vi.fn(async () => note),
    },
    attempt: (work: () => Promise<unknown>) => void work(),
    refresh: vi.fn(async () => {}),
    commit: vi.fn(),
    updatePrefs: vi.fn(),
    refreshSharing: vi.fn(),
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
    labels: [],
    opener: { current: null },
  };
});
async function loaded() {
  await vi.waitFor(() => expect(document.body.textContent).toContain("People with access"));
}
it("uses the shell dialog with a memory adapter, WebID grants and an explicit image notice", async () => {
  const adapter = memory();
  const close = vi.fn();
  await mount(h(ShareNote, { note, session, adapter, onClose: close }));
  await loaded();
  expect(document.body.textContent).toContain("earlier versions, including words deleted since");
  expect(document.body.textContent).not.toContain("shared along with it");
  const input = document.querySelector<HTMLInputElement>(
    'input[role="combobox"]',
  ) as HTMLInputElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "https://pod.example/bob/#me",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() =>
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  await click(button("Share"));
  await vi.waitFor(async () =>
    expect((await adapter.load(note.url, new AbortController().signal)).people).toContainEqual({
      webId: "https://pod.example/bob/#me",
      role: "viewer",
    }),
  );
  await vi.waitFor(() => expect(button("Done").disabled).toBe(false));
  await click(button("Done"));
  expect(close).toHaveBeenCalledOnce();
});
it("opens sharing from the card menu and refreshes known grants on close", async () => {
  await mount(h(NoteCard, { note }));
  await click(button("More note actions"));
  await click(button("Share"));
  await loaded();
  await click(button("Done"));
  expect(mock.context.refreshSharing).toHaveBeenCalledOnce();
  expect(mock.context.refresh).not.toHaveBeenCalled();
});
it("flushes the editor before opening sharing without rewriting note metadata", async () => {
  const editing = { ...note, url: `${session.storageUrl}notes/editor-share.ttl` };
  await mount(h(NoteDialog, { note: editing }));
  const title = document.querySelector<HTMLInputElement>('[aria-label="Note title"]');
  expect(title).toBeTruthy();
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      title,
      "Latest title",
    );
    title?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(button("Share note"));
  await loaded();
  expect((mock.context.store as { save: ReturnType<typeof vi.fn> }).save).toHaveBeenCalledOnce();
  await click(button("Done"));
  expect(mock.context.refreshSharing).toHaveBeenCalledOnce();
});
// The list's copy of the note doesn't have a picture added on another device since it was read, so
// removing somebody from the card left the picture open to them, and said nothing.
it.each([
  "card",
  "editor",
])("opens sharing from the %s with the note as it is in the pod now", async (from) => {
  const picture = `${session.storageUrl}notes/media/phone.png`;
  const read = vi.fn(async () => ({ ...note, body: `<img src="${picture}">`, etag: '"two"' }));
  mock.context.store = { ...(mock.context.store as object), read };
  await mount(h(from === "card" ? NoteCard : NoteDialog, { note }));
  if (from === "card") {
    await click(button("More note actions"));
    await click(button("Share"));
  } else await click(button("Share note"));
  await loaded();
  expect(read).toHaveBeenCalledWith(note.url);
  expect(document.body.textContent).toContain("The picture in this note is shared along with it");
});

it("supports untitled notes", async () => {
  const adapter = memory();
  const ui = await mount(
    h(ShareNote, { note: { ...note, title: "" }, session, adapter, onClose: vi.fn() }),
  );
  await loaded();
  expect(document.body.textContent).toContain("Untitled note");
  await ui.unmount();
  await mount(
    h(ShareNote, {
      note,
      session,
      adapter,
      onClose: vi.fn(),
    }),
  );
  await loaded();
});
it("lists only the owner's Notes images and shares them only after the owner's explicit action", async () => {
  const adapter = memory();
  const bob = "https://pod.example/bob/#me";
  const image = `${session.storageUrl}notes/media/listed.png`;
  const docs = `${session.storageUrl}docs/document/assets/other.png`;
  const outside = "https://pod.example/bob/notes/media/private.png";
  await adapter.setPerson(note.url, bob, "editor");
  const change = vi.spyOn(adapter, "setPerson");
  await mount(
    h(ShareNote, {
      note: {
        ...note,
        body: `<img src="${image}"><img src="${image}"><img src="${docs}"><img src="${outside}">`,
      },
      session,
      adapter,
      onClose: vi.fn(),
    }),
  );
  await loaded();
  expect(document.body.textContent).toContain("The picture in this note is shared along with it");
  expect(document.body.textContent).toContain("1 picture belongs to a document in Docs and isn't");
  expect(document.body.textContent).toContain(
    "A picture you add to this note later is shared with",
  );
  expect(change).not.toHaveBeenCalled();
  await click(button("Share pictures"));
  await vi.waitFor(async () =>
    expect((await adapter.load(image, new AbortController().signal)).people).toContainEqual({
      webId: bob,
      role: "viewer",
    }),
  );
  expect(change).toHaveBeenCalledExactlyOnceWith(image, bob, "viewer", {
    signal: expect.any(AbortSignal),
  });
  expect((await adapter.load(docs, new AbortController().signal)).people).not.toContainEqual(
    expect.objectContaining({ webId: bob }),
  );
});
it("opens with grants disabled after an image read failure and still saves revocations", async () => {
  const adapter = memory();
  const bob = "https://pod.example/bob/#me";
  const image = `${session.storageUrl}notes/media/unreadable.png`;
  await adapter.setPerson(note.url, bob, "editor");
  await adapter.setGeneral(note.url, { mode: "link", role: "editor" });
  const original = adapter.load.bind(adapter);
  vi.spyOn(adapter, "load").mockImplementation(async (url, signal) => {
    if (url === image) throw new Error("Image policy unavailable");
    return original(url, signal);
  });
  const changes = vi.spyOn(adapter, "setPerson");
  await mount(
    h(ShareNote, {
      note: { ...note, body: `<img src="${image}">` },
      session,
      adapter,
      onClose: vi.fn(),
    }),
  );
  await loaded();
  expect(document.body.textContent).toContain("Image access couldn't be checked");
  expect(
    document.querySelector<HTMLFieldSetElement>('section[aria-label="Add people"] fieldset')
      ?.disabled,
  ).toBe(true);
  expect(
    [
      ...document.querySelectorAll<HTMLInputElement>('section[aria-label="Add people"] input'),
    ].every((input) => input.matches(":disabled")),
  ).toBe(true);
  expect(
    [...document.querySelectorAll("button")].map(({ textContent }) => textContent),
  ).not.toContain("Share");
  expect(button("Share pictures").disabled).toBe(true);
  expect(button("Copy link").disabled).toBe(false);
  expect(changes).not.toHaveBeenCalled();
  async function open(label: string) {
    const element = [...document.querySelectorAll("label")].find(
      (item) => item.textContent === label,
    );
    const control = document.getElementById(element?.htmlFor ?? "") as HTMLButtonElement;
    expect(control.disabled).toBe(false);
    await act(() =>
      control.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })),
    );
  }
  function option(label: string) {
    const item = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.getAttribute("aria-label") === label || item.textContent === label,
    );
    expect(item, label).toBeTruthy();
    return item as HTMLElement;
  }
  await open(`Role for ${bob}`);
  expect(option("Viewer").getAttribute("aria-disabled")).not.toBe("true");
  await click(option("Viewer"));
  await vi.waitFor(async () =>
    expect((await original(note.url, new AbortController().signal)).people).toContainEqual({
      webId: bob,
      role: "viewer",
    }),
  );
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(image),
  );
  await open(`Role for ${bob}`);
  expect(option("Editor").getAttribute("aria-disabled")).toBe("true");
  await click(option("Remove access"));
  await vi.waitFor(() => expect(document.querySelector(`li[aria-label="${bob}"]`)).toBeNull());
  expect(document.body.textContent).not.toContain("Undo");
  await open("General access role");
  await click(option("Viewer"));
  await vi.waitFor(async () =>
    expect((await original(note.url, new AbortController().signal)).general).toEqual({
      mode: "link",
      role: "viewer",
    }),
  );
  await vi.waitFor(() =>
    expect(
      document.querySelector('section[aria-label="General access"]')?.textContent,
    ).not.toContain("Saving"),
  );
  await open("General access role");
  expect(option("Editor").getAttribute("aria-disabled")).toBe("true");
  await act(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await open("General access");
  await click(option("Restricted"));
  await vi.waitFor(async () =>
    expect((await original(note.url, new AbortController().signal)).general.mode).toBe(
      "restricted",
    ),
  );
  await vi.waitFor(() =>
    expect(
      document.querySelector('section[aria-label="General access"]')?.textContent,
    ).not.toContain("Saving"),
  );
  await open("General access");
  expect(option("Anyone with the link").getAttribute("aria-disabled")).toBe("true");
});
it("renders public shared notes through the anonymous read path without an editor writer", async () => {
  const url = "https://pod.example/bob/notes/shared.ttl";
  const media = "https://pod.example/bob/notes/media/image.png";
  const body = await serializeTurtle(
    buildNote(url, { title: "From Bob", body: `<p>Hello</p><img src="${media}" alt="A view">` }),
  );
  const fetch = vi.fn(async (input) =>
    String(input) === url
      ? new Response(body, { headers: { "content-type": "text/turtle" } })
      : new Response(new Blob(["image"]), { headers: { "content-type": "image/png" } }),
  );
  vi.stubGlobal("fetch", fetch);
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("From Bob"));
  await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(1));
  expect(document.querySelector('[aria-label="Note body"]')?.getAttribute("contenteditable")).toBe(
    "false",
  );
  expect(document.body.textContent).toContain("View only");
  expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: "omit" }));
  expect((mock.context.store as { save: ReturnType<typeof vi.fn> }).save).not.toHaveBeenCalled();
});
it("keeps shared link errors clear and fences a replaced or unmounted read", async () => {
  const first = deferred<Response>();
  const url = "https://pod.example/bob/notes/one.ttl";
  const second = "https://pod.example/bob/notes/two.ttl";
  const body = await serializeTurtle(buildNote(url, { title: "Old", body: "<p>Old</p>" }));
  const fetch = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  const ui = await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  expect(document.body.textContent).toContain("Opening shared note");
  await ui.render(h(SharedNote, { reference: encodeRef(second), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("This note is private"));
  expect(document.body.textContent).not.toContain("Open with your account");
  expect(document.body.textContent).toContain("You don't have access");
  await act(() =>
    first.resolve(new Response(body, { headers: { "content-type": "text/turtle" } })),
  );
  expect(document.body.textContent).not.toContain("Old");
  await ui.unmount();
});

it("opens a private shared note with the account only after the consent click", async () => {
  const url = "https://pod.example/bob/notes/private.ttl";
  const body = await serializeTurtle(buildNote(url, { title: "Secret", body: "<p>Hi</p>" }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  const accountFetch = vi.fn(
    async () =>
      new Response(body, {
        headers: { "content-type": "text/turtle", "wac-allow": 'user="read",public=""' },
      }),
  );
  const revoke = vi.fn();
  const grant = vi
    .fn<(url: string) => Promise<{ revoke(): void }>>()
    .mockRejectedValueOnce(new Error("no"))
    .mockRejectedValueOnce(new ResourceGrantError("no-user-activation"))
    .mockResolvedValue({ revoke });
  const ui = await mount(
    h(SharedNote, {
      reference: encodeRef(url),
      podRoot: session.storageUrl,
      account: { id: "alice", fetch: accountFetch, grant, session },
    }),
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("This note is private"));
  expect(document.body.textContent).toContain("pod.example/bob/notes/private.ttl");
  expect(accountFetch).not.toHaveBeenCalled();
  const button = () =>
    [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Open with your account"),
    ) as HTMLButtonElement;
  await click(button());
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Couldn't open this note with your account."),
  );
  expect(accountFetch).not.toHaveBeenCalled();
  await click(button());
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Click the button again to open it"),
  );
  await click(button());
  await vi.waitFor(() => expect(document.body.textContent).toContain("Secret"));
  // The pictures are files of their own, in the folder that the consent names too.
  expect(document.body.textContent).toContain("Secret");
  expect(grant.mock.calls.slice(-2)).toEqual([[url], ["https://pod.example/bob/notes/media/"]]);
  expect(accountFetch).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: "manual" }));
  expect(document.body.textContent).toContain("View only");
  expect(revoke).not.toHaveBeenCalled();
  const nextFetch = vi.fn(async () => new Response(null, { status: 403 }));
  const nextGrant = vi.fn(async () => ({ revoke: vi.fn() }));
  await ui.render(
    h(SharedNote, {
      reference: encodeRef(url),
      podRoot: session.storageUrl,
      account: { id: "carol", fetch: nextFetch, grant: nextGrant, session },
    }),
  );
  expect(nextFetch).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("Secret");
  await click(button());
  expect(nextGrant.mock.calls).toEqual([[url], ["https://pod.example/bob/notes/media/"]]);
});

it("offers to change a public note only to someone with an account to ask with", async () => {
  const url = "https://pod.example/bob/notes/public.ttl";
  const body = await serializeTurtle(buildNote(url, { title: "Open", body: "<p>Hi</p>" }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { headers: { "content-type": "text/turtle" } })),
  );
  const props = { reference: encodeRef(url), podRoot: session.storageUrl };
  const ui = await mount(h(SharedNote, props));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Open"));
  expect(document.querySelector("details")).toBeNull();
  const account = { id: "alice", fetch: vi.fn(), grant: vi.fn(), session };
  await ui.render(h(SharedNote, { ...props, account }));
  expect(document.querySelector("details")?.textContent).toContain("asked to change this note");
});

it("tells a granted reader without access to ask the owner", async () => {
  const url = "https://pod.example/bob/notes/denied.ttl";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 403 })),
  );
  const accountFetch = vi.fn(async () => new Response(null, { status: 403 }));
  const revoke = vi.fn();
  const grant = vi.fn(async () => ({ revoke }));
  await mount(
    h(SharedNote, {
      reference: encodeRef(url),
      podRoot: session.storageUrl,
      account: { id: "alice", fetch: accountFetch, grant, session },
    }),
  );
  await vi.waitFor(() => expect(document.querySelectorAll("button")).toHaveLength(1));
  await click(document.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Ask its owner"));
  expect(document.body.textContent).toContain("You don't have access to this note");
  expect(document.querySelectorAll("button")).toHaveLength(0);
  expect(revoke).toHaveBeenCalledTimes(2);
});

it.each([
  ["missing", () => new Response(null, { status: 404 })],
  ["gone", () => new Response(null, { status: 410 })],
  [
    "unreachable",
    () => {
      throw new TypeError("Failed to fetch");
    },
  ],
])("revokes the account grant when a %s note's account read fails (sst-1863)", async (_, reply) => {
  const url = "https://pod.example/bob/notes/failed.ttl";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  const accountFetch = vi.fn(async () => reply());
  const revoke = vi.fn();
  const grant = vi.fn(async () => ({ revoke }));
  await mount(
    h(SharedNote, {
      reference: encodeRef(url),
      podRoot: session.storageUrl,
      account: { id: "alice", fetch: accountFetch, grant, session },
    }),
  );
  await click(button("Open with your account"));
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledTimes(2));
  expect(accountFetch).toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).toBeTruthy();
});

it("asks again when the shell replaces a signed-in session for the same account ID", async () => {
  const url = "https://pod.example/bob/notes/session.ttl";
  const props = { reference: encodeRef(url), podRoot: session.storageUrl };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  const body = await serializeTurtle(
    buildNote(url, { title: "Private session", body: "<p>Hi</p>" }),
  );
  const account = {
    id: "alice",
    session,
    grant: vi.fn(async () => ({ revoke: vi.fn() })),
    fetch: vi.fn(async () => new Response(body, { headers: { "content-type": "text/turtle" } })),
  };
  const ui = await mount(h(SharedNote, { ...props, account }));
  await click(button("Open with your account"));
  expect(ui.host.textContent).toContain("Private session");
  const nextFetch = vi.fn(async () => new Response(null, { status: 403 }));
  await ui.render(h(SharedNote, { ...props, account: { ...account, fetch: nextFetch } }));
  expect(nextFetch).not.toHaveBeenCalled();
  expect(ui.host.textContent).toContain("Open with your account");
  expect(ui.host.textContent).not.toContain("Private session");
});
it("renders an untitled shared note and ignores a failed read after unmount", async () => {
  const url = "https://pod.example/bob/notes/untitled.ttl";
  const response = await serializeTurtle(
    buildNote(url, { title: "", body: "<p>Untitled body</p>" }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(response, { headers: { "content-type": "text/turtle" } })),
  );
  const ui = await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Untitled note"));
  await ui.unmount();
  const failure = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => failure.promise),
  );
  const pending = await mount(
    h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }),
  );
  await pending.unmount();
  await act(() => failure.reject(new Error("Offline")));
});

it("routes foreign note links to view only without mounting the owner's lists or registry", async () => {
  const url = "https://pod.example/bob/notes/routed.ttl";
  mock.pathname = `/notes/n/${encodeRef(url)}`;
  const body = await serializeTurtle(
    buildNote(url, { title: "Routed", body: "<p>Shared view</p>" }),
  );
  const fetch = vi.fn(
    async () => new Response(body, { headers: { "content-type": "text/turtle" } }),
  );
  vi.stubGlobal("fetch", fetch);
  await mount(h(NotesApp, { children: null }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Routed"));
  expect(document.body.textContent).toContain("View only");
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    url,
    expect.objectContaining({ credentials: "omit" }),
  );
});

it("shows an unsupported link state before any insecure fetch", async () => {
  mock.pathname = `/notes/n/${encodeRef("http://elsewhere.example/notes/no.ttl")}`;
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await mount(h(NotesApp, { children: null }));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "This note link isn't supported",
  );
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ["view", 'user="read",public=""'],
  ["edit", 'user="read write",public=""'],
])("shows the pictures of a note shared to %s with the account it was opened with", async (_, allow) => {
  const url = "https://pod.example/bob/notes/pictures.ttl";
  const picture = "https://pod.example/bob/notes/media/a.png";
  const other = "https://pod.example/bob/docs/x/assets/b.png";
  const body = await serializeTurtle(
    buildNote(url, { title: "Pictures", body: `<img src="${picture}"><img src="${other}">` }),
  );
  const stranger = vi.fn(async (_input: unknown) => new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", stranger);
  const accountFetch = vi.fn(async (input: unknown) =>
    String(input) === url
      ? new Response(body, { headers: { "content-type": "text/turtle", "wac-allow": allow } })
      : new Response("pixels", { headers: { "content-type": "image/png" } }),
  );
  const revoke = vi.fn();
  // Opening goes on when the pictures' folder can't be opened, too.
  const grant = vi.fn(async (address: string) => {
    if (address.endsWith("/") && allow.includes("write")) throw new Error("no");
    return { revoke };
  });
  await mount(
    h(SharedNote, {
      reference: encodeRef(url),
      podRoot: session.storageUrl,
      account: { id: "alice", fetch: accountFetch as typeof fetch, grant, session },
    }),
  );
  await click(button("Open with your account"));
  const asked = (mock: typeof stranger) => mock.mock.calls.map(([input]) => String(input));
  await vi.waitFor(() => expect(asked(accountFetch)).toContain(picture));
  await vi.waitFor(() => expect(asked(stranger)).toContain(other));
  expect(asked(stranger)).not.toContain(picture);
  expect(asked(accountFetch)).not.toContain(other);
});

it("counts the pictures that are shared with a note, and those that are not", async () => {
  const media = `${session.storageUrl}notes/media/`;
  const assets = `${session.storageUrl}docs/document/assets/`;
  const body = [`${media}a.png`, `${media}b.png`, `${assets}c.png`, `${assets}d.png`]
    .map((src) => `<img src="${src}">`)
    .join("");
  await mount(
    h(ShareNote, { note: { ...note, body }, session, adapter: memory(), onClose: vi.fn() }),
  );
  await loaded();
  expect(document.body.textContent).toContain("The 2 pictures in this note are shared along");
  expect(document.body.textContent).toContain("2 pictures belong to a document in Docs and aren't");
});

/** Somebody else's note, whose answers the test changes while it is open. */
async function followed(access = 'user="read",public="read"') {
  const url = "https://pod.example/bob/notes/followed.ttl";
  const at = { title: "Trip", lines: ["Tent", "Boat"], etag: '"1"', status: 200, access, by: "" };
  const answer = vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (at.status !== 200) return new Response(null, { status: at.status });
    const body = await serializeTurtle(
      buildNote(url, {
        title: at.title,
        body: at.lines.map((line) => `<p>${line}</p>`).join(""),
        ...(at.by
          ? {
              editor: at.by,
              priorRevisions: [
                {
                  id: `${url}#rev-0`,
                  body: "<p>Before</p>",
                  format: "text/html",
                  generatedAt: new Date(0).toISOString(),
                },
              ],
            }
          : {}),
      } as Parameters<typeof buildNote>[1]),
    );
    return new Response(init?.method === "HEAD" ? null : body, {
      headers: {
        "content-type": "text/turtle",
        ...(at.etag ? { etag: at.etag } : {}),
        "wac-allow": at.access,
      },
    });
  });
  const look = () => act(async () => void window.dispatchEvent(new Event("focus")));
  const text = () => document.querySelector(".notes-shared-view .ProseMirror")?.textContent;
  const reads = () => answer.mock.calls.filter(([, init]) => init?.method !== "HEAD").length;
  return { url, at, answer, look, text, reads };
}

it("shows a public note's changes to someone reading it, and says that they came in", async () => {
  const { url, at, answer, look, text, reads } = await followed();
  vi.stubGlobal("fetch", answer);
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(text()).toBe("TentBoat"));
  const body = document.querySelector(".ProseMirror");
  const first = reads();
  await look();
  await vi.waitFor(() => expect(answer.mock.calls.at(-1)?.[1]?.method).toBe("HEAD"));
  // The note is not read again while it is the same one.
  expect(reads()).toBe(first);
  expect(document.querySelector(".notes-news")?.textContent).toBe("");
  Object.assign(at, { lines: ["Tent", "Boat", "Rope"], etag: '"2"' });
  await look();
  await vi.waitFor(() => expect(text()).toBe("TentBoatRope"));
  expect(document.querySelector(".ProseMirror")).toBe(body);
  expect(document.querySelector(".notes-news")?.textContent).toBe("New changes came in");
  expect(document.querySelector(".notes-news")?.getAttribute("aria-live")).toBe("polite");
  // Everything goes without a sign-in, to this note's server alone.
  for (const [target, init] of answer.mock.calls) {
    expect(String(target)).toContain("https://pod.example/bob/");
    expect(init).toMatchObject({ credentials: "omit" });
  }
});

it("reads a note again where the server gives no versions, and shows only real changes", async () => {
  const { url, at, answer, look, text, reads } = await followed();
  at.etag = "";
  vi.stubGlobal("fetch", answer);
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(text()).toBe("TentBoat"));
  const first = reads();
  await look();
  await vi.waitFor(() => expect(reads()).toBe(first + 1));
  expect(document.querySelector(".notes-news")?.textContent).toBe("");
  Object.assign(at, { etag: '"3"', access: 'user="read"' });
  await look();
  await vi.waitFor(() => expect(reads()).toBe(first + 2));
  expect(document.querySelector(".notes-news")?.textContent).toBe("");
});

// Neither answer names a version, which used to count as the same version.
it("shows a change to someone reading where the server never names a version", async () => {
  const { url, at, answer, look, text, reads } = await followed();
  at.etag = "";
  vi.stubGlobal("fetch", answer);
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(text()).toBe("TentBoat"));
  const first = reads();
  at.lines = ["Tent", "Boat", "Rope"];
  await look();
  await vi.waitFor(() => expect(reads()).toBe(first + 1));
  await vi.waitFor(() => expect(text()).toBe("TentBoatRope"));
});

it.each([
  [401, "This note is private"],
  [403, "This note is private"],
  [404, "Its owner moved or deleted this note."],
])("closes an open note that answers %i, and says why", async (status, words) => {
  const { url, at, answer, look, text } = await followed();
  vi.stubGlobal("fetch", answer);
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(text()).toBe("TentBoat"));
  at.status = status;
  await look();
  await vi.waitFor(() => expect(document.body.textContent).toContain(words));
  expect(text()).toBeUndefined();
});

it("follows a private note with the account, up to becoming its editor and losing it", async () => {
  const { url, at, answer, look, text } = await followed('user="read",public=""');
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  const revoke = vi.fn();
  const account = {
    id: "alice",
    session: { ...session, mode: "solid", fetch: answer } as unknown as PodSession,
    grant: vi.fn(async () => ({ revoke })),
    fetch: answer as typeof fetch,
  };
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl, account }));
  await click(button("Open with your account"));
  await vi.waitFor(() => expect(text()).toBe("TentBoat"));
  expect(document.body.textContent).toContain("View only");
  at.access = 'user="read write",public=""';
  await look();
  await vi.waitFor(() =>
    expect(document.querySelector('.ProseMirror[contenteditable="true"]')).toBeTruthy(),
  );
  expect(document.querySelector("textarea")?.value).toBe("Trip");
  at.status = 403;
  await look();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Ask its owner"));
  expect(revoke).toHaveBeenCalledTimes(2);
});

/** Words this person typed in somebody else's note, kept by a tab that was closed since. */
function keptWords(url: string, status: string, title = "Trip") {
  localStorage.setItem(
    `suite.notes.pending-drafts.${session.webId}:${url}:closed-tab`,
    JSON.stringify({
      version: 3,
      webId: session.webId,
      tabId: "closed-tab",
      updatedAt: 1,
      revision: "one",
      snapshot: {
        note: { ...note, url, title: "Trip", body: "<p>Tent</p>" },
        draft: { title, body: "<p>Tent and rope</p>", labels: [] },
        status,
      },
    }),
  );
}
const keptText = "Your last changes can't be saved in this note";
const keptKeys = () => Object.keys(localStorage).filter((key) => key.includes("closed-tab"));
/** Opens the note with the account; the answers to that account and to a stranger may differ. */
async function reopened(at: Awaited<ReturnType<typeof followed>>, stranger = 401) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) =>
      stranger === 200 ? at.answer(input, init) : new Response(null, { status: stranger }),
    ),
  );
  const home = createDemoPod({ root: session.storageUrl });
  const account = {
    id: "alice",
    session: { ...session, fetch: home.fetch } as unknown as PodSession,
    grant: vi.fn(async () => ({ revoke: vi.fn() })),
    fetch: at.answer as typeof fetch,
  };
  const { unmount } = await mount(
    h(SharedNote, { reference: encodeRef(at.url), podRoot: session.storageUrl, account }),
  );
  await vi.waitFor(() => expect(document.body.textContent).toMatch(/your account/i));
  const store = createNotesStore({
    fetch: home.fetch,
    podRoot: session.storageUrl,
    webId: session.webId,
  });
  return { unmount, own: () => store.list("active") };
}

// The two choices were only in the editor, which isn't shown once the access is gone.
it.each([
  ["may not open", { status: 403 }],
  ["finds missing", { status: 404 }],
  ["may only look at", {}],
])("offers the words waiting for a note that this account %s", async (_, answer) => {
  const at = await followed('user="read",public=""');
  Object.assign(at.at, answer);
  keptWords(at.url, "failed");
  const { own } = await reopened(at);
  // It may still open with the account, and then they can go into the note.
  expect(document.body.textContent).not.toContain(keptText);
  await click(button("Open with your account"));
  await vi.waitFor(() => expect(document.body.textContent).toContain(keptText));
  await click(button("Save as my own note"));
  await vi.waitFor(async () =>
    expect(await own()).toMatchObject([{ title: "Trip", body: "<p>Tent and rope</p>" }]),
  );
  await vi.waitFor(() => expect(document.body.textContent).not.toContain(keptText));
  expect(keptKeys()).toEqual([]);
});

it("rescues a long title when the original note can no longer be opened", async () => {
  const at = await followed();
  const title = "🎒".repeat(105);
  keptWords(at.url, "read-only", `${title} <packing>`);
  const { own, unmount } = await reopened(at);
  await vi.waitFor(() => expect(document.body.textContent).toContain(keptText));
  await click(button("Save as my own note"));
  await vi.waitFor(async () =>
    expect(await own()).toMatchObject([
      {
        title: `${"🎒".repeat(99)}…`,
        body: `<p>${title} &lt;packing&gt;</p><p>Tent and rope</p>`,
      },
    ]),
  );
  expect(keptKeys()).toEqual([]);
  await unmount();
});

it("offers refused words before the account is asked, and discards them when told to", async () => {
  for (const stranger of [401, 200]) {
    const at = await followed();
    keptWords(at.url, "read-only");
    const { own, unmount } = await reopened(at, stranger);
    await vi.waitFor(() => expect(document.body.textContent).toContain(keptText));
    await click(button("Discard"));
    await vi.waitFor(() => expect(document.body.textContent).not.toContain(keptText));
    expect(keptKeys()).toEqual([]);
    expect(await own()).toEqual([]);
    await unmount();
  }
});

it("names the person whose change came in, where the note says who", async () => {
  const { url, at, answer, look, text } = await followed();
  vi.stubGlobal("fetch", answer);
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl }));
  await vi.waitFor(() => expect(text()).toBe("TentBoat"));
  Object.assign(at, { lines: ["Tent"], etag: '"2"', by: "https://carol.example/#me" });
  await look();
  await vi.waitFor(() => expect(text()).toBe("Tent"));
  expect(document.querySelector(".notes-news")?.textContent).toMatch(/carol.* changed this note$/i);
});

it("lets a look that answers late change nothing once the account has opened the note", async () => {
  const { url, answer, look } = await followed('user="read write",public="read"');
  const late = deferred<Response>();
  const outside = vi.fn(async (target: unknown, init?: RequestInit) =>
    init?.method === "HEAD" ? late.promise : answer(target, init),
  );
  vi.stubGlobal("fetch", outside);
  const revoke = vi.fn();
  const account = {
    id: "alice",
    session: { ...session, mode: "solid", fetch: answer } as unknown as PodSession,
    grant: vi.fn(async () => ({ revoke })),
    fetch: answer as typeof fetch,
  };
  await mount(h(SharedNote, { reference: encodeRef(url), podRoot: session.storageUrl, account }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Boat"));
  await look();
  await click(button("Open with your account"));
  await vi.waitFor(() => expect(document.querySelector("textarea")?.value).toBe("Trip"));
  await act(async () => late.resolve(new Response(null, { status: 404 })));
  expect(document.querySelector("textarea")?.value).toBe("Trip");
  expect(revoke).not.toHaveBeenCalled();
});

/** Takes somebody off the note in the open Share dialog. */
async function chooseRemove(webId: string) {
  const label = [...document.querySelectorAll("label")].find(
    (item) => item.textContent === `Role for ${webId}`,
  );
  await act(() =>
    document
      .getElementById(label?.htmlFor ?? "")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })),
  );
  await click(
    [...document.querySelectorAll('[role="option"]')].find(
      (item) => item.textContent === "Remove access",
    ) as Element,
  );
}

it("counts the pictures that wait for Share pictures", async () => {
  const adapter = memory();
  await adapter.setPerson(note.url, "https://pod.example/bob/#me", "viewer");
  const src = (name: string) => `${session.storageUrl}notes/media/${name}.png`;
  await mount(
    h(ShareNote, {
      note: { ...note, body: `<img src="${src("a")}"><img src="${src("b")}">` },
      session,
      adapter,
      onClose: vi.fn(),
    }),
  );
  await loaded();
  expect(document.body.textContent).toContain("2 pictures can't be seen by everyone here yet");
});

it("names the notes through which someone removed can still open a picture", async () => {
  const kept = vi.spyOn(NoteSharingAdapter.prototype, "kept", "get");
  const show = async (webId: string | undefined, ...titles: string[]) => {
    kept.mockReturnValue({ webId, notes: titles.map((title) => ({ ...note, title })) });
    const ui = await mount(h(ShareNote, { note, session, adapter: memory(), onClose: vi.fn() }));
    await loaded();
    const said = [...document.querySelectorAll('p[role="status"]')].map((p) => p.textContent);
    await ui.unmount();
    return said.join();
  };
  expect(await show("https://bob.example/#me", "Shopping")).toMatch(
    /bob.* can still open a picture of this note, because “Shopping” shows it too/i,
  );
  expect(await show(undefined, "A", "")).toContain(
    "Anyone with a link can still open a picture of this note, because “A”, “Untitled note” show it",
  );
  kept.mockRestore();
});

it("takes back a picture that left the note, when closing it had failed", async () => {
  const adapter = memory();
  const bob = "https://pod.example/bob/#me";
  const image = `${session.storageUrl}notes/media/left.png`;
  for (const url of [note.url, image]) await adapter.setPerson(url, bob, "viewer");
  localStorage.setItem(
    `suite.notes.picture-access.v1:${session.webId}`,
    JSON.stringify([{ note: note.url, picture: image, want: "close", at: 1 }]),
  );
  const take = vi.spyOn(NoteSharingAdapter.prototype, "setPerson");
  await mount(h(ShareNote, { note, session, adapter, onClose: vi.fn() }));
  await loaded();
  await chooseRemove(bob);
  await vi.waitFor(() => expect(take).toHaveBeenCalled());
  await vi.waitFor(async () => {
    const { people } = await adapter.load(image, new AbortController().signal);
    expect(people.map((person) => person.webId)).not.toContain(bob);
  });
  take.mockRestore();
});

it("asks the other notes with the same picture before taking it away from someone", async () => {
  const adapter = memory();
  const bob = "https://pod.example/bob/#me";
  const image = `${session.storageUrl}notes/media/both.png`;
  const body = `<img src="${image}">`;
  const other = { ...note, url: "https://pod.example/alice/notes/other.ttl", body };
  mock.context.notes = [other];
  for (const url of [note.url, other.url, image]) await adapter.setPerson(url, bob, "viewer");
  const acl = vi.fn(async () => new Response(null, { status: 404 }));
  await mount(
    h(ShareNote, {
      note: { ...note, body },
      session: { ...session, fetch: acl } as unknown as PodSession,
      adapter,
      onClose: vi.fn(),
    }),
  );
  await loaded();
  // Everyone here sees the picture, so there is nothing to share.
  expect(document.body.textContent).not.toContain("Share pictures to change that");
  expect([...document.querySelectorAll("button")].map((b) => b.textContent)).not.toContain(
    "Share pictures",
  );
  await chooseRemove(bob);
  await vi.waitFor(() => expect(document.querySelector(`li[aria-label="${bob}"]`)).toBeNull());
  // The other note's rules were asked for. They were none, so the picture goes too.
  await vi.waitFor(() => expect(acl).toHaveBeenCalledWith(`${other.url}.acl`, expect.anything()));
  const { people } = await adapter.load(image, new AbortController().signal);
  expect(people.map((person) => person.webId)).not.toContain(bob);
});

// A note that couldn't be read was taken for one that doesn't exist, and its people lost the picture.
it("leaves a picture alone, and says so, while some other note can't be read", async () => {
  const adapter = memory();
  const bob = "https://pod.example/bob/#me";
  const image = `${session.storageUrl}notes/media/unknown.png`;
  mock.context.allRead = false;
  for (const url of [note.url, image]) await adapter.setPerson(url, bob, "viewer");
  await mount(
    h(ShareNote, {
      note: { ...note, body: `<img src="${image}">` },
      session,
      adapter,
      onClose: vi.fn(),
    }),
  );
  await loaded();
  await chooseRemove(bob);
  await vi.waitFor(() => expect(document.querySelector(`li[aria-label="${bob}"]`)).toBeNull());
  await vi.waitFor(() =>
    expect(document.body.textContent).toMatch(/image.*(couldn't|could not|can't)/i),
  );
  const { people } = await adapter.load(image, new AbortController().signal);
  expect(people.map((person) => person.webId)).toContain(bob);
});

it.each([
  ["recording", ["voice.webm"], "The recording in this note is shared"],
  ["file", ["voice.m4a", "map.png"], "The 2 files in this note are shared"],
] as const)("explains %s access and gives an editor read-only access to the recording on request", async (noun, names, notice) => {
  const adapter = memory();
  const friend = "https://pod.example/bob/#me";
  const media = names.map((name) => `${session.storageUrl}notes/media/${name}`);
  const other = "https://pod.example/bob/notes/media/private.webm";
  const body = [...media, other].map((src) => `<img src="${src}">`).join("");
  await adapter.setPerson(note.url, friend, "editor");
  const change = vi.spyOn(adapter, "setPerson");
  await mount(h(ShareNote, { note: { ...note, body }, session, adapter, onClose: vi.fn() }));
  await loaded();
  expect(document.body.textContent).toContain(notice);
  expect(change).not.toHaveBeenCalled();
  await click(button(`Share ${noun}s`));
  await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(media.length));
  for (const file of media) {
    expect(change).toHaveBeenCalledWith(file, friend, "viewer", {
      signal: expect.any(AbortSignal),
    });
  }
  expect(change.mock.calls.map(([url]) => url)).not.toContain(other);
});
