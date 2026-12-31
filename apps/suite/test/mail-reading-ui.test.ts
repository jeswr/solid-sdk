// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// biome-ignore-all lint/style/noNonNullAssertion: DOM assertions establish the controls before use.
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { suggestedText } from "../src/apps/calendar/state/new-event";
import type { MessageView, ThreadRow } from "../src/apps/mail/lib/client";
import { givenTask } from "../src/apps/tasks/lib/compose/given";
import { mailDraftLink, readMailDraft } from "../src/lib/mail-draft";
import { decodeRef, encodeRef } from "../src/lib/refs";
import {
  type RegisteredShortcut,
  ShortcutsProvider,
  useRegisteredShortcuts,
} from "../src/shell/shortcuts/provider";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
  params: new URLSearchParams(),
  pathname: "/mail/inbox",
  binaryFetch: vi.fn(),
  loadMore: vi.fn(),
  loadAll: vi.fn(),
  actions: {
    snooze: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
    star: vi.fn(),
    forRows: vi.fn(),
    move: vi.fn(),
    deleteForever: vi.fn(),
    empty: vi.fn(),
    label: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => mocks.pathname,
  useSearchParams: () => mocks.params,
}));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: theme }) }));
vi.mock("../src/apps/mail/components/attachment", () => ({ MailAttachment: () => null }));
vi.mock("../src/apps/mail/state/mail-context", () => ({
  useMail: () => ({
    client,
    account: "imported",
    session: {
      mode: "demo",
      webId: "https://mail.example/me",
      storageUrl: "https://mail.example/",
      subscribe: () => () => undefined,
    },
  }),
  useMailActions: () => mocks.actions,
  useThread: (iri: string) =>
    ready({
      iri,
      subject: "Subject",
      messages,
      inboxMessages: readerInbox,
      ownAddresses: new Set(["me@example.org"]),
    }),
  useFolders: () =>
    ready(
      ["inbox", "drafts", "trash"].map((name) => ({
        key: name,
        title: name[0]!.toUpperCase() + name.slice(1),
        system: true,
        unread: rows.filter((row) => row.unread).length,
      })),
    ),
  useThreads: () => ({
    ...ready({ items: rows, total: total ?? rows.length, next }),
    loadMore: mocks.loadMore,
    loadAll: mocks.loadAll,
  }),
}));
const client = {
  binaryFetch: mocks.binaryFetch,
  root: () => "https://mail.example/mail/imported/",
};
let theme = "light";
let rows: ThreadRow[];
let next: number | null = null;
let total: number | undefined;
let messages: MessageView[];
let readerInbox: string[] | undefined;
const ready = <T>(data: T) => ({ status: "ready", data, loadedVersion: 0, retry: vi.fn() });

import { eventTime, invitedEvent } from "../src/apps/mail/components/invitation";
import { foldQuotes, placeImages, showLinkHosts } from "../src/apps/mail/components/message-frame";
import { fitFrameToPaper, printWhenReady } from "../src/apps/mail/components/print";
import { ThreadList } from "../src/apps/mail/components/thread-list";
import { ComposeKey } from "../src/apps/mail/components/thread-shortcuts";
import { FolderPage, ThreadPage } from "../src/apps/mail/components/views";
import { readMessageHtml, sanitizeMessageHtml } from "../src/apps/mail/lib/mime";
import { splitQuotedText } from "../src/apps/mail/lib/quotes";

const thread = (name: string) => `https://mail.example/mail/imported/threads/${name}.ttl#it`;
const message = (over: Partial<MessageView> = {}): MessageView => {
  const text = over.text ?? "Hello";
  return {
    iri: "https://mail.example/mail/imported/messages/1.ttl#it",
    from: "Noel Hart <noel@example.org>",
    fromMe: false,
    to: ["me <mira@example.org>"],
    cc: [],
    date: new Date("2026-03-22T08:45:00Z"),
    subject: "Subject",
    text,
    quoted: splitQuotedText(text),
    read: true,
    starred: false,
    draft: false,
    demoSent: false,
    labels: ["https://mail.example/mail/imported/folders/system%3Ainbox.ttl#it"],
    attachments: [],
    ...over,
  };
};
let registered: readonly RegisteredShortcut[] = [];
function Probe() {
  registered = useRegisteredShortcuts();
  return null;
}
const inShell = (node: ReturnType<typeof h>) =>
  h(ShortcutsProvider, null, h(Probe), h(ComposeKey), node);
const page = () => inShell(h(FolderPage, { folderKey: "inbox" }));
/** The subject of the row that has the focus. */
const focused = () => document.activeElement?.querySelector(".mail-row-subject")?.textContent;
const openIri = () => decodeRef(mocks.params.get("t") as string);
type View = Awaited<ReturnType<typeof mount>>;
/** Next refreshes the search parameters after a history change or a route change. */
async function follow(view: View, go?: ReturnType<typeof vi.fn>, node = page) {
  const url = go
    ? new URL(go.mock.lastCall?.[0] as string, "https://suite.example")
    : new URL(window.location.href);
  mocks.pathname = url.pathname;
  mocks.params = url.searchParams;
  await view.render(node());
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.params = new URLSearchParams();
  mocks.pathname = "/mail/inbox";
  window.history.replaceState(null, "", mocks.pathname);
  theme = "light";
  next = null;
  total = undefined;
  rows = ["A", "B", "C", "D"].map((name) => ({
    iri: thread(name),
    subject: name,
    participants: ["Noel Hart"],
    snippet: "Hello",
    latest: new Date("2026-03-22T08:45:00Z"),
    count: 1,
    unread: false,
    starred: false,
    hasAttachment: false,
  }));
  messages = [message()];
  readerInbox = undefined;
});
afterEach(() => vi.restoreAllMocks());

it("opens and closes a reading pane in history, keeping filters, ticks and the same list", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: query === "(min-width: 1024px)" }) as MediaQueryList,
  );
  mocks.params.set("q", "café + garden & tools");
  mocks.params.append("filter", "one");
  mocks.params.append("filter", "two");
  const list = `${mocks.pathname}?${mocks.params}`;
  window.history.replaceState(null, "", list);
  const push = vi.spyOn(window.history, "pushState");
  const replace = vi.spyOn(window.history, "replaceState");
  const view = await mount(page());
  const row = view.host.querySelector<HTMLElement>("tr[data-thread]")!;
  const tick = row.querySelector<HTMLInputElement>("input")!;
  await click(tick);
  const link = row.querySelector<HTMLAnchorElement>("a")!;
  expect(new URL(link.href).pathname).toBe(`/mail/t/${encodeRef(thread("A"))}`);
  expect(new URL(link.href).searchParams.get("back")).toBe(list);
  const followLink = async (link: HTMLAnchorElement, ctrlKey = false) => {
    let handled = false;
    document.addEventListener(
      "click",
      (event) => {
        handled = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    await act(() =>
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey })),
    );
    expect(handled).toBe(!ctrlKey);
  };
  await followLink(link, true);
  expect(push).not.toHaveBeenCalled();
  await followLink(link);
  expect(push).toHaveBeenCalledExactlyOnceWith(null, "", `${list}&t=${encodeRef(thread("A"))}`);
  await follow(view);
  expect(openIri()).toBe(thread("A"));
  await key(row, "Enter");
  expect(push).toHaveBeenCalledOnce();
  await key(row, "j");
  expect(replace).toHaveBeenCalledExactlyOnceWith(null, "", `${list}&t=${encodeRef(thread("B"))}`);
  await follow(view);
  expect(openIri()).toBe(thread("B"));
  const back = view.host.querySelector<HTMLAnchorElement>("a.mail-back")!;
  expect(back.getAttribute("href")).toBe(list);
  await followLink(back, true);
  expect(push).toHaveBeenCalledOnce();
  await followLink(back);
  expect(push).toHaveBeenLastCalledWith(null, "", list);
  await follow(view);
  expect(view.host.querySelector(".mail-thread")).toBeNull();
  expect(view.host.querySelector("tr[data-thread]")).toBe(row);
  expect(tick.checked).toBe(true);
  await key(row, "Enter");
  expect(push).toHaveBeenCalledTimes(3);
  expect(push).toHaveBeenLastCalledWith(null, "", `${list}&t=${encodeRef(thread("A"))}`);
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(mocks.router.replace).not.toHaveBeenCalled();
});

it("opens, steps through and closes the reading pane without reloading the folder", async () => {
  const original = window.location.href;
  const media = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...media(query),
    matches: query === "(min-width: 1024px)",
  }));
  window.history.replaceState(null, "", "/mail/inbox?account=imported");
  mocks.params = new URLSearchParams(window.location.search);
  const view = await mount(page());
  const read = async () => {
    expect(window.location.pathname).toBe("/mail/inbox");
    mocks.params = new URLSearchParams(window.location.search);
    expect(mocks.params.get("account")).toBe("imported");
    await view.render(page());
  };
  try {
    const before = window.history.length;
    await click(view.host.querySelector(`tr[data-thread="${thread("B")}"] a`)!);
    expect(window.history.length).toBe(before + 1);
    await read();
    expect(openIri()).toBe(thread("B"));
    await key(document.activeElement!, "j");
    await read();
    expect(openIri()).toBe(thread("C"));
    expect(window.history.length).toBe(before + 1);
    await key(document.activeElement!, "Escape");
    await read();
    expect(mocks.params.has("t")).toBe(false);
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    window.history.replaceState(null, "", original);
  }
});
it("opens, steps through and closes the reading pane without fetching the list again", async () => {
  const initial = window.location.href;
  const media = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ ...media(query), matches: query.includes("min-width") }),
  });
  try {
    window.history.replaceState(null, "", mocks.pathname);
    const view = await mount(page());
    const update = async () => {
      mocks.params = new URLSearchParams(window.location.search);
      await view.render(page());
    };
    const length = window.history.length;
    await key(view.host.querySelector("tr[data-thread]")!, "Enter");
    await update();
    expect(window.history.length).toBe(length + 1);
    expect(openIri()).toBe(thread("A"));
    await key(document.body, "j");
    await update();
    expect(openIri()).toBe(thread("B"));
    expect(window.history.length).toBe(length + 1);
    await key(document.body, "Escape");
    expect(window.location.pathname + window.location.search).toBe("/mail/inbox");
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  } finally {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: media });
    window.history.replaceState(null, "", initial);
  }
});

it("lets every key act on the open conversation, wherever the list's focus is", async () => {
  // Pressing j twice used to move only the list's focus, and # then deleted another conversation.
  mocks.params.set("t", encodeRef(thread("A")));
  const replace = vi.spyOn(window.history, "replaceState");
  const push = vi.spyOn(window.history, "pushState");
  const view = await mount(page());
  const row = (name: string) =>
    view.host.querySelector<HTMLElement>(`tr[data-thread="${thread(name)}"]`)!;
  await act(() => row("A").focus());
  await key(document.activeElement!, "j");
  expect(replace).toHaveBeenCalledOnce();
  await follow(view);
  expect(openIri()).toBe(thread("B"));
  expect(focused()).toBe("B");
  expect(row("B").getAttribute("aria-current")).toBe("true");
  await key(document.activeElement!, "j");
  await follow(view);
  expect(openIri()).toBe(thread("C"));
  // The arrows look through the list; the open conversation is still the one that keys act on.
  await key(document.activeElement!, "ArrowUp");
  expect(focused()).toBe("B");
  await key(document.activeElement!, "#");
  expect(mocks.actions.move).toHaveBeenCalledExactlyOnceWith(
    [expect.objectContaining({ iri: thread("C") })],
    "trash",
    "inbox",
  );
  // Another press before the next conversation is on screen does nothing.
  await key(document.activeElement!, "#");
  expect(mocks.actions.move).toHaveBeenCalledOnce();
  rows = rows.filter((r) => r.iri !== thread("C"));
  await follow(view);
  expect(openIri()).toBe(thread("D"));
  expect(focused()).toBe("D");
  // The last one hands over to the one above it.
  await key(document.activeElement!, "e");
  rows = rows.filter((r) => r.iri !== thread("D"));
  await follow(view);
  expect(openIri()).toBe(thread("B"));
  await key(document.activeElement!, "k");
  await follow(view);
  expect(openIri()).toBe(thread("A"));
  await key(document.activeElement!, "Escape");
  expect(push).toHaveBeenCalledExactlyOnceWith(null, "", "/mail/inbox");
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(mocks.router.replace).not.toHaveBeenCalled();
  await follow(view);
  expect(focused()).toBe("A");
});
it("takes the reading pane and its keys along when the open row is archived", async () => {
  mocks.params = new URLSearchParams({ t: encodeRef(thread("B")), filter: "garden" });
  const view = await mount(page());
  const archive = view.host.querySelector<HTMLButtonElement>('[aria-label="Archive: B"]')!;
  await click(archive);
  expect(focused()).toBe("C");
  // The reader from before the history change must already have lost the Delete key.
  await key(document.activeElement!, "Delete");
  expect(mocks.actions.move).toHaveBeenCalledExactlyOnceWith([rows[1]], "archive", "inbox");
  rows = rows.filter((item) => item.subject !== "B");
  await follow(view);
  expect(openIri()).toBe(thread("C"));
  expect(mocks.params.get("filter")).toBe("garden");
  expect(view.host.querySelector('tr[aria-current="true"]')?.getAttribute("data-thread")).toBe(
    thread("C"),
  );
  await key(document.activeElement!, "j");
  await follow(view);
  expect(openIri()).toBe(thread("D"));
  await key(document.activeElement!, "Delete");
  expect(mocks.actions.move).toHaveBeenLastCalledWith(
    [expect.objectContaining({ iri: thread("D") })],
    "trash",
    "inbox",
  );
  await view.unmount();
});

it("skips all filed rows, leaves an unrelated pane alone and closes the last one", async () => {
  mocks.params.set("t", encodeRef(thread("C")));
  window.history.replaceState(null, "", `/mail/inbox?${mocks.params}`);
  const view = await mount(page());
  const press = (name: string) => click(view.host.querySelector(`[aria-label="${name}"]`)!);
  await press("Delete: A");
  rows = rows.slice(1);
  await follow(view);
  expect(openIri()).toBe(thread("C"));
  await press("Select C");
  await press("Select D");
  await press("Archive");
  rows = rows.slice(0, 1);
  await follow(view);
  expect(openIri()).toBe(thread("B"));
  expect(focused()).toBe("B");
  await press("Delete: B");
  rows = [];
  await follow(view);
  expect(mocks.params.has("t")).toBe(false);
  expect(view.host.querySelector(".mail-thread")).toBeNull();
  expect(document.activeElement).toBe(view.host.querySelector("h1"));
  await view.unmount();
});

it("opens the conversation after next when j is pressed twice quickly", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  const view = await mount(page());
  await key(document.body, "j");
  await key(document.body, "j");
  await follow(view);
  expect(openIri()).toBe(thread("C"));
});
it("takes the keys on a freshly loaded inbox, and lists them all", async () => {
  await mount(page());
  expect(document.activeElement).toBe(document.body);
  await key(document.body, "j");
  expect(focused()).toBe("A");
  await key(document.activeElement!, "j");
  expect(focused()).toBe("B");
  // `g` starts one of the suite's own shortcuts.
  await key(document.activeElement!, "g");
  await key(document.activeElement!, "s");
  expect(mocks.actions.forRows).not.toHaveBeenCalled();
  await key(document.activeElement!, "c");
  expect(mocks.router.push).toHaveBeenLastCalledWith("/mail/compose");
  expect(registered.map(({ keys }) => keys)).toEqual(
    expect.arrayContaining(["c", "j", "k", "o", "x", "s", "e", "#", "shift+!", "shift+u"]),
  );
  expect(new Set(registered.map(({ keys }) => keys)).size).toBe(registered.length);
});
it("acts on the ticked rows when the focus is outside the list", async () => {
  const view = await mount(page());
  await click(view.host.querySelectorAll(".mail-row-check input")[1]!);
  await act(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const [pressed, shift] of [
    ["e", false],
    ["I", true],
  ] as const)
    await key(document.body, pressed, shift);
  expect(mocks.actions.move).toHaveBeenCalledExactlyOnceWith([rows[1]], "archive", "inbox");
});
it("ticks every row up to a Shift-click", async () => {
  const view = await mount(h(ThreadList, { rows, title: "Inbox", refresh: vi.fn() }));
  const boxes = () => [...view.host.querySelectorAll<HTMLInputElement>(".mail-row-check input")];
  const shiftClick = (index: number) =>
    act(() => {
      boxes()[index]!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    });
  await click(boxes()[0]!);
  await shiftClick(2);
  expect(boxes().map((box) => box.checked)).toEqual([true, true, true, false]);
  await shiftClick(1);
  expect(boxes().map((box) => box.checked)).toEqual([true, false, false, false]);
});
it("puts a phone's list back where it was, loading as far as it had been", async () => {
  const main = document.createElement("div");
  main.className = "suite-main";
  document.body.append(main);
  const view = await mount(page());
  main.scrollTop = 900;
  const link = view.host.querySelector(`tr[data-thread="${thread("D")}"] a`)!;
  await click(link);
  mocks.pathname = "/mail/t/x";
  mocks.params = new URLSearchParams({ back: "/mail/inbox" });
  await view.render(inShell(h(ThreadPage, { reference: encodeRef(thread("D")) })));
  main.scrollTop = 0;
  // Back on the first page of the list, which doesn't reach that far yet.
  const all = rows;
  rows = all.slice(0, 2);
  next = 2;
  mocks.pathname = "/mail/inbox";
  mocks.params = new URLSearchParams();
  await view.render(page());
  expect(mocks.loadMore).toHaveBeenCalledOnce();
  rows = all;
  next = null;
  await view.render(page());
  expect(main.scrollTop).toBe(900);
  expect(focused()).toBe("D");
  main.remove();
});
it("moves on and back by key on a phone's page for one conversation", async () => {
  const view = await mount(page());
  await click(view.host.querySelector(`tr[data-thread="${thread("B")}"] a`)!);
  mocks.pathname = "/mail/t/x";
  mocks.params = new URLSearchParams({ back: "/mail/inbox" });
  await view.render(inShell(h(ThreadPage, { reference: encodeRef(thread("B")) })));
  await key(document.body, "j");
  expect(mocks.router.replace).toHaveBeenLastCalledWith(
    `/mail/t/${encodeRef(thread("C"))}?back=${encodeURIComponent("/mail/inbox")}`,
    { scroll: true },
  );
  await view.render(inShell(h(ThreadPage, { reference: encodeRef(thread("C")) })));
  await key(document.body, "e");
  expect(mocks.router.push).toHaveBeenLastCalledWith("/mail/inbox");
  rows = rows.filter((row) => row.iri !== thread("C"));
  await follow(view, mocks.router.push);
  expect(focused()).toBe("D");
});
it("opens a long conversation at the first unread message, with the read ones folded", async () => {
  const scrolled: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.textContent ?? "");
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 5000 } as DOMRect);
  const iri = (n: number) => `https://mail.example/mail/imported/messages/${n}.ttl#it`;
  messages = [0, 1, 2, 3].map((n) => message({ iri: iri(n), text: `Body ${n}`, read: n !== 2 }));
  const view = await mount(page());
  mocks.params = new URLSearchParams({ t: encodeRef(thread("A")) });
  await view.render(page());
  const open = () =>
    [...view.host.querySelectorAll(".mail-message-header")].map((node) =>
      node.getAttribute("aria-expanded"),
    );
  expect(open()).toEqual(["false", "false", "true", "true"]);
  expect(scrolled).toHaveLength(1);
  expect(scrolled[0]).toContain("Body 2");
  messages = messages.map((m) => ({ ...m, read: true }));
  mocks.params = new URLSearchParams({ t: encodeRef(thread("B")) });
  await view.render(page());
  expect(open()).toEqual(["false", "false", "false", "true"]);
  expect(scrolled[1]).toContain("Body 3");
});
it("marks mail opened without a connection as read once there is one", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [message({ read: false })];
  await mount(page());
  expect(mocks.actions.markRead).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  await act(() => window.dispatchEvent(new Event("online")));
  expect(mocks.actions.markRead).toHaveBeenCalledOnce();
  online.mockRestore();
});
it("goes straight to writing from Drafts", async () => {
  messages = [message(), message({ draft: true, iri: `${thread("draft")}` })];
  mocks.params = new URLSearchParams({ t: encodeRef(thread("A")) });
  const view = await mount(inShell(h(FolderPage, { folderKey: "drafts" })));
  expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith(
    `/mail/compose?draft=${encodeRef(thread("draft"))}`,
  );
  expect(mocks.actions.markRead).not.toHaveBeenCalled();
  await view.unmount();
});

it("offers editing without filing the original message when a conversation has two drafts", async () => {
  messages = [
    message({ read: false }),
    message({ iri: thread("first-draft"), draft: true }),
    message({ iri: thread("second-draft"), draft: true }),
  ];
  mocks.params.set("back", "/mail/drafts");
  const view = await mount(inShell(h(ThreadPage, { reference: encodeRef(thread("A")) })));
  expect(view.host.textContent).toContain("Edit draft");
  expect(
    view.host.querySelector(
      '[aria-label="Delete"], [aria-label="Archive"], [aria-label="Star thread"]',
    ),
  ).toBeNull();
  for (const command of ["Delete", "#", "!", "e", "s"]) await key(document.body, command);
  expect(mocks.actions.move).not.toHaveBeenCalled();
  expect(mocks.actions.star).not.toHaveBeenCalled();
  expect(mocks.actions.markRead).not.toHaveBeenCalled();
  await view.unmount();
});
it("knows the reader by a flag, and shows the address of anyone else", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [
    message({
      from: "me <stranger@example.net>",
      to: ["me <mira@example.org>", "Lila Vale <lila@example.net>"],
    }),
  ];
  const view = await mount(page());
  expect(view.host.querySelector(".mail-sender-address")?.textContent).toBe(
    "<stranger@example.net>",
  );
  expect(view.host.querySelector(".mail-message-to")?.textContent).toBe(
    "to me, Lila Vale <lila@example.net>",
  );
  messages = [message({ from: "me <mira@example.org>", fromMe: true })];
  await view.render(page());
  expect(view.host.querySelector(".mail-sender-address")).toBeNull();
});
const reader = {
  mode: "demo",
  webId: "https://mail.example/me",
  storageUrl: "https://mail.example/",
} as const;
function mailEventFields(params: URLSearchParams, session: Parameters<typeof readMailDraft>[0]) {
  return readMailDraft(session, "event", params)?.fields ?? params;
}
async function startFromMail(action = "Create event") {
  const view = await mount(inShell(h(ThreadPage, { reference: encodeRef(thread("A")) })));
  const go = mocks.router.push;
  const count = go.mock.calls.length;
  await key(view.host.querySelector('[aria-label="More about this message"]')!, "Enter");
  expect(go).toHaveBeenCalledTimes(count);
  expect(view.host.querySelector('a[href*="/calendar/e/new"]')).toBeNull();
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (node) => node.textContent === action,
  );
  await click(item!);
  expect(go).toHaveBeenCalledTimes(count + 1);
  await view.unmount();
  return new URL(go.mock.lastCall?.[0] as string, window.location.origin);
}
it("leaves the sender and the opening words out of browser history and keeps the return link", async () => {
  messages = [message({ text: "Private plans", from: "Noel Hart <noel@example.org>" })];
  const { searchParams } = await startFromMail();
  expect([...searchParams.keys()]).toEqual(["fromMail"]);
  expect(mailEventFields(searchParams, reader).get("description")).toBe(
    `Private plans\n\nOpen the email: ${window.location.origin}/mail/t/${encodeRef(thread("A"))}`,
  );
  expect([...searchParams.values()].join(" ")).not.toMatch(
    /Private plans|noel@example.org|Subject|mail\/t/,
  );
  expect(searchParams.has("people")).toBe(false);
  expect(searchParams.has("text")).toBe(false);
});

it("forgets an event suggestion after another handover or five minutes", () => {
  vi.useFakeTimers();
  try {
    const fromMail = (words: string) =>
      new URL(
        mailDraftLink(reader, {
          name: "Plans",
          description: `${words}\n\nOpen the email`,
          people: "noel@example.org",
        }),
        window.location.origin,
      ).searchParams;
    const first = fromMail("Thursday");
    const second = fromMail("Friday");
    expect(mailEventFields(first, reader)).toBe(first);
    expect(suggestedText(mailEventFields(second, reader)).description).toBe(
      "Friday\n\nOpen the email",
    );
    vi.advanceTimersByTime(5 * 60_000);
    expect(mailEventFields(second, reader)).toBe(second);
    expect(second.has("description")).toBe(false);
    expect(second.has("people")).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("offers Calendar only the sender, the subject, their own words and a link back", async () => {
  const subject = "Re: RE:  Fish & chips? #1";
  messages = [
    message({
      subject,
      from: "Noel Hart <noel+garden@example.org>",
      cc: ["alex@example.org"],
      bcc: ["private@example.org"],
      text: "Hi Mira,\n\nMeet at\nthe café & bring the tickets.\n\n-- \nSecret signature\n\nOn Thursday Alex wrote:\n> Earlier plans",
      html: "<p>Don't send the HTML.</p>",
    }),
  ];
  const url = await startFromMail();
  const back = new URL(`/mail/t/${encodeRef(thread("A"))}`, window.location.origin).href;
  expect(url.pathname).toBe("/calendar/e/new");
  const { searchParams } = url;
  expect([...searchParams.keys()]).toEqual(["fromMail"]);
  expect(suggestedText(searchParams)).toEqual({ name: "" });
  const details = mailEventFields(searchParams, reader);
  expect(suggestedText(details)).toEqual({
    name: "Fish & chips? #1",
    description: `Hi Mira,\n\nMeet at\nthe café & bring the tickets.\n\nOpen the email: ${back}`,
  });
  expect(details.getAll("people")).toEqual(["noel+garden@example.org"]);
  expect([...url.searchParams.values()].join(" ")).not.toMatch(
    /noel|example.org|Hi Mira|tickets|signature|Fish|chips|mail\/t/i,
  );
  for (const owner of [
    { ...reader, webId: "https://another.example/me" },
    { ...reader, storageUrl: "https://another.example/" },
    { ...reader, active: () => false },
  ])
    expect(mailEventFields(searchParams, owner)).toBe(searchParams);
  const changed = new URLSearchParams(searchParams);
  changed.set("description", "A different appointment");
  expect(mailEventFields(changed, reader)).toBe(changed);
  expect(mocks.binaryFetch).not.toHaveBeenCalled();
  const task = await startFromMail("Add to Tasks");
  expect(task.pathname).toBe("/tasks/inbox");
  expect([...task.searchParams.keys()]).toEqual(["create", "fromMail"]);
  expect(task.searchParams.get("create")).toBe("task");
  expect([...task.searchParams.values()].join(" ")).not.toMatch(
    /noel|example.org|Hi Mira|tickets|signature|Fish|chips|mail\/t/i,
  );
  const draft = readMailDraft(reader, "task", task.searchParams);
  if (!draft) throw new Error("Missing task suggestion");
  expect(draft.fields.get("title")).toBe(subject);
  expect(givenTask(draft.fields)).toEqual({
    title: "Re: RE: Fish & chips? #1",
    description: `From this email: ${back}`,
  });
  expect(mailEventFields(searchParams, reader)).toBe(searchParams);
});
it("keeps Calendar suggestions within bounds without splitting characters or suggesting extra guests", async () => {
  const people = "https://noel.example/profile/card#me";
  messages = [
    message({ from: people, subject: `Re: ${"🍎".repeat(510)}`, text: "🥕".repeat(12_000) }),
  ];
  const url = await startFromMail();
  const details = mailEventFields(url.searchParams, reader);
  expect(details.getAll("people")).toEqual([people]);
  expect(url.searchParams.has("people")).toBe(false);
  expect(url.searchParams.has("name")).toBe(false);
  expect(details.get("name")).toBe("🍎".repeat(500));
  // The link back keeps its place at the end, whatever the length of the email.
  const [words, , back] = suggestedText(details).description?.split("\n") ?? [];
  expect(words).toMatch(/^(?:🥕)+…$/u);
  expect(back).toBe(`Open the email: ${window.location.origin}/mail/t/${encodeRef(thread("A"))}`);
  expect(Array.from(suggestedText(details).description ?? "")).toHaveLength(10_000);
  for (const [from, fromMe] of [
    ["me <mira@example.org>", true],
    ["Unknown sender", false],
    ["a@example.org,b@example.org", false],
    ["https://a.example/me;other@example.org", false],
    ["https://user@a.example/me", false],
  ] as const) {
    messages = [message({ from, fromMe, subject: "(No subject)", text: "> All history" })];
    const { searchParams } = await startFromMail();
    expect(searchParams.has("people")).toBe(false);
    const safe = mailEventFields(searchParams, reader);
    expect(searchParams.has("name")).toBe(false);
    expect(safe.get("name")).toBe("");
    expect(safe.has("people")).toBe(false);
    expect(suggestedText(safe).description).toBe(
      `Open the email: ${window.location.origin}/mail/t/${encodeRef(thread("A"))}`,
    );
  }
});
it("links the addresses in plain text and opens a new message for an email address", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [
    message({
      text: "See https://shop.example/a.\n\nOn 1 May Sam wrote:\n> Ask help@shop.example\n",
    }),
  ];
  const view = await mount(page());
  const [web, mail] = [
    ...view.host.querySelectorAll<HTMLAnchorElement>(".mail-message-content a[title]"),
  ];
  expect(web!.outerHTML).toBe(
    '<a href="https://shop.example/a" title="https://shop.example/a" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">https://shop.example/a</a>',
  );
  expect(mail!.closest("details")).not.toBeNull();
  await click(mail!);
  expect(mocks.router.push).toHaveBeenLastCalledWith("/mail/compose?to=help%40shop.example");
});

const frameOf = (view: View) => view.host.querySelector("iframe")!;
const policy = (view: View) => /img-src ([^;]*);/.exec(frameOf(view).getAttribute("srcdoc")!)?.[1];
it("asks before images from the web, and then changes only where images may come from", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [message(readMessageHtml('<p>Hi<img src="https://shop.example/a.png"></p>'))];
  const view = await mount(page());
  const before = frameOf(view);
  const source = before.getAttribute("srcdoc")!;
  expect(policy(view)).toBe("'none'");
  expect(source).not.toContain("shop.example");
  expect(view.host.textContent).toContain("Images from the web aren't shown.");
  await click(
    [...view.host.querySelectorAll("button")].find((b) => b.textContent === "Show images")!,
  );
  const after = frameOf(view);
  expect(policy(view)).toBe("https:");
  // The pressed button is gone; the reading goes on in the message.
  await act(() => {
    after.dispatchEvent(new Event("load"));
  });
  expect(document.activeElement).toBe(after);
  expect(after.getAttribute("srcdoc")!.replace("img-src https:", "img-src 'none'")).toBe(source);
  expect(after.getAttribute("sandbox")).toBe(before.getAttribute("sandbox"));
  expect(after.getAttribute("sandbox")).not.toContain("allow-scripts");
  expect(after.getAttribute("referrerpolicy")).toBe("no-referrer");
  // The React in Next takes an empty string for "no".
  expect(after.getAttribute("credentialless")).toBe("true");
  expect(view.host.textContent).not.toContain("Images from the web");
  // Asked again the next time the conversation is opened.
  mocks.params = new URLSearchParams({ t: encodeRef(thread("B")) });
  await view.render(page());
  expect(policy(view)).toBe("'none'");
});
it("reads a message's own images from its original, and says when it can't", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  const written = vi.spyOn(globalThis, "btoa");
  const eml = [
    'Content-Type: multipart/related; boundary="b"',
    "",
    "--b",
    "Content-Type: text/html",
    "",
    "x",
    "--b",
    "Content-Type: image/png",
    "Content-ID: <logo>",
    "",
    "png",
    "--b--",
    "",
  ].join("\r\n");
  mocks.binaryFetch.mockResolvedValueOnce(new Response(eml));
  const originalUrl = "https://mail.example/mail/imported/messages/1.eml";
  messages = [message({ html: sanitizeMessageHtml('<img src="cid:logo">'), originalUrl })];
  const view = await mount(page());
  expect(policy(view)).toBe("data:");
  await vi.waitFor(() => expect(written).toHaveBeenCalledWith("png"));
  expect(mocks.binaryFetch).toHaveBeenCalledExactlyOnceWith(originalUrl);
  mocks.binaryFetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  mocks.params = new URLSearchParams({ t: encodeRef(thread("B")) });
  await view.render(page());
  await vi.waitFor(() =>
    expect(view.host.textContent).toContain(
      "Couldn't load the images that came with this message.",
    ),
  );
  mocks.binaryFetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  mocks.params = new URLSearchParams({ t: encodeRef(thread("C")) });
  await view.render(page());
  await vi.waitFor(() =>
    expect(view.host.textContent).toContain("You don't have access to these images."),
  );
});
it("puts mail with its own colours on white paper in the dark theme", async () => {
  theme = "dark";
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [message({ html: '<p style="padding:1px;color:#333">Hi</p>' })];
  const view = await mount(page());
  expect(frameOf(view).getAttribute("srcdoc")).toContain('name="color-scheme" content="light"');
  expect(frameOf(view).getAttribute("srcdoc")).toContain("body{background:#fff;padding:12px}");
  messages = [
    message({
      html: sanitizeMessageHtml(
        '<table><tr bgcolor="#222"><td style="color:white">Sale</td></tr></table>',
      ),
    }),
  ];
  await view.render(page());
  expect(frameOf(view).style.colorScheme).toBe("light");
  messages = [message({ html: "<p>Hi</p>" })];
  await view.render(page());
  expect(frameOf(view).getAttribute("srcdoc")).toContain('name="color-scheme" content="dark"');
  expect(frameOf(view).style.colorScheme).toBe("dark");
  expect(frameOf(view).getAttribute("srcdoc")).not.toContain("body{background:#fff;padding:12px}");
});

const parsed = (html: string) => {
  const doc = document.implementation.createHTMLDocument("");
  doc.body.innerHTML = sanitizeMessageHtml(html);
  return doc;
};
it.each([
  ["<p>Yes</p><div class=gmail_quote>On 1 May Sam wrote:<blockquote>Old</blockquote></div>", "Yes"],
  ["Yes<div class=moz-cite-prefix>Sam wrote:</div><blockquote type=cite>Old</blockquote>\n", "Yes"],
  ["<div><p>Yes</p><div id=divRplyFwdMsg>From: Sam</div><div>Old</div></div>", "Yes"],
])("folds the history at the end of %s", (html, said) => {
  const doc = parsed(html);
  const text = doc.body.textContent;
  foldQuotes(doc);
  const details = doc.querySelector("details")!;
  expect(details.open).toBe(false);
  expect(details.firstElementChild?.textContent).toBe("Show quoted text");
  expect(details.textContent).toContain("Old");
  expect(doc.body.textContent.replace("Show quoted text", "")).toBe(text);
  details.remove();
  expect(doc.body.textContent.trim()).toBe(said);
});
it.each([
  "<div class=gmail_quote>Only this</div>",
  "<blockquote type=cite>Old</blockquote><p>Answer below</p>",
  "<p>Below</p><div class=moz-cite-prefix>Rae wrote:</div><blockquote type=cite>When?</blockquote>At seven<blockquote type=cite>Bring?</blockquote>The deeds",
  "<p>Below</p><div class=gmail_quote>Rae wrote:<blockquote>When?</blockquote>At seven<blockquote>Bring?</blockquote>The deeds</div>",
  "<p>See:</p><div class=gmail_quote>---------- Forwarded message ---------<br>News</div>",
  "<p>Yes</p><blockquote>A poem</blockquote>",
])("leaves %s as it is", (html) => {
  const doc = parsed(html);
  const before = doc.body.innerHTML;
  foldQuotes(doc);
  expect(doc.body.innerHTML).toBe(before);
});
it("folds the history of a message full of empty quotes in one reading", () => {
  const doc = document.implementation.createHTMLDocument("");
  const empty = '<blockquote data-quoted="own"></blockquote>'.repeat(3000);
  doc.body.innerHTML = `${empty}Yes<blockquote data-quoted="own">Old</blockquote>${empty}`;
  const ranges = vi.spyOn(doc, "createRange");
  foldQuotes(doc);
  expect(doc.querySelector("details")?.textContent).toBe("Show quoted textOld");
  // Only the move itself takes a copy of anything.
  expect(ranges).toHaveBeenCalledTimes(1);
});
it("says where a link goes when its words name another place", () => {
  const link = (words: string, to = "https://www.shop.example/a") =>
    `<p><a href="${to}">${words}</a></p>`;
  const doc = parsed(
    [
      link("https://bank.example/login"),
      link("www.bank.example"),
      link("shop.example/sale"),
      link("Our sale"),
      link("v2.10"),
      link("me@bank.example"),
      link("bank.example", "mailto:me@shop.example"),
      link("\u200bhttps://bank.exam\u00adple"),
      link("Sign in at (bank.example), today"),
      link("Go:https://bank.example/a"),
      link("https://bank.example/login?next=https://shop.example/"),
      link("https://bank.example/?u=://"),
    ].join(""),
  );
  showLinkHosts(doc);
  expect([...doc.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
    "https://bank.example/login (opens shop.example)",
    "www.bank.example (opens shop.example)",
    "shop.example/sale",
    "Our sale",
    "v2.10",
    "me@bank.example",
    "bank.example",
    "\u200bhttps://bank.exam\u00adple (opens shop.example)",
    "Sign in at (bank.example), today (opens shop.example)",
    "Go:https://bank.example/a (opens shop.example)",
    "https://bank.example/login?next=https://shop.example/ (opens shop.example)",
    "https://bank.example/?u=:// (opens shop.example)",
  ]);
  // The sender's styles for a link don't reach what Mail says about it.
  expect(doc.querySelector("a [data-goes-to]")).toBeNull();
});
it("fills in images that may be shown and describes the others", () => {
  const doc = parsed(
    '<img src="cid:logo" alt="Logo"><img src="https://shop.example/a.png" alt="Sale">',
  );
  const [own, web] = [...doc.querySelectorAll("img")];
  placeImages(doc, new Map(), []);
  placeImages(doc, new Map(), []);
  expect(doc.body.textContent).toBe("LogoSale");
  expect(own!.hasAttribute("src") || web!.hasAttribute("src")).toBe(false);
  placeImages(doc, new Map([["logo", "blob:logo"]]), []);
  expect(own!.getAttribute("src")).toBe("blob:logo");
  expect(web!.hasAttribute("src")).toBe(false);
  placeImages(doc, new Map([["logo", "blob:logo"]]), ["https://shop.example/a.png"]);
  expect(web!.getAttribute("src")).toBe("https://shop.example/a.png");
  expect(web!.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(doc.body.textContent).toBe("");
});

const ics = (lines: string[], method = "REQUEST") =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    "UID:visit@example.org",
    "SUMMARY:Site visit",
    ...lines,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
it("shows an invitation with its time, its place and a way into Calendar", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  mocks.binaryFetch.mockResolvedValueOnce(
    new Response(ics(["DTSTART:20270110T100000Z", "DTEND:20270110T110000Z", "LOCATION:East gate"])),
  );
  messages = [
    message({
      attachments: [
        {
          name: "invite.ics",
          contentType: "text/calendar",
          size: 200,
          url: "https://mail.example/i",
        },
      ],
    }),
  ];
  const view = await mount(page());
  await vi.waitFor(
    async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      const card = view.host.querySelector('[aria-label="Invitation"]');
      expect(card?.textContent).toContain("Site visit");
      expect(card?.textContent).toContain("East gate");
      expect(card?.querySelector("button")?.textContent).toBe("Add to Calendar");
    },
    { timeout: 10_000 },
  );
}, 20_000);
it("reads only invitations, and names days by the last one", () => {
  expect(invitedEvent(ics(["DTSTART:20270110T100000Z"], "REPLY"))).toBeUndefined();
  expect(invitedEvent("nonsense")).toBeUndefined();
  const days = invitedEvent(ics(["DTSTART;VALUE=DATE:20270110", "DTEND;VALUE=DATE:20270112"]))!;
  expect(eventTime(days)).toMatch(/10.*11/);
  const day = invitedEvent(ics(["DTSTART;VALUE=DATE:20270110", "DTEND;VALUE=DATE:20270111"]))!;
  expect(eventTime(day)).not.toMatch(/11/);
});

const pressable = (host: ParentNode, text: string) =>
  [...host.querySelectorAll("button")].find((node) => node.textContent?.trim() === text);
it("says that mail has no date, in the list, the message and its details", async () => {
  // It used to read 1 January 1970.
  rows = [{ ...rows[0]!, latest: new Date(0), undated: true }, rows[1]!];
  messages = [message({ date: new Date(0), undated: true })];
  mocks.params.set("t", encodeRef(thread("A")));
  const view = await mount(page());
  const [undated, dated] = [...view.host.querySelectorAll("tr .mail-row-meta, .mail-row-meta")];
  expect(undated?.textContent).toBe("No date");
  expect(undated?.querySelector("time")).toBeNull();
  expect(dated?.querySelector("time")).not.toBeNull();
  const open = view.host.querySelector(".mail-thread")!;
  expect(open.textContent).toContain("No date");
  await key(open.querySelector('[aria-label="More about this message"]')!, "Enter");
  const details = [...document.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "Show details",
  );
  await click(details!);
  expect(open.textContent).toMatch(/Date\s*No date/);
  expect(view.host.textContent).not.toContain("1970");
  await view.unmount();
});
it("selects a whole folder, not only the rows on screen", async () => {
  next = 4;
  total = 6;
  const all = [...rows, { ...rows[0]!, iri: thread("E") }, { ...rows[0]!, iri: thread("F") }];
  mocks.loadAll.mockResolvedValue(all);
  const view = await mount(page());
  expect(view.host.querySelector(".mail-toolbar")?.textContent).toContain("4 of 6 conversations");
  const every = () =>
    view.host.querySelector<HTMLInputElement>('[aria-label="Select all conversations"]')!;
  await click(every());
  const notice = () => view.host.querySelector(".mail-select-all")?.textContent;
  expect(notice()).toContain("The 4 conversations shown here are selected.");
  expect(mocks.loadAll).not.toHaveBeenCalled();
  await click(pressable(view.host, "Select all 6 in Inbox")!);
  expect(notice()).toContain("6 conversations in Inbox are selected.");
  // One can still be left out.
  await click(view.host.querySelector(".mail-row-check input")!);
  expect(every().indeterminate).toBe(true);
  await click(view.host.querySelector('[aria-label="Archive"]')!);
  expect(mocks.actions.move).toHaveBeenCalledExactlyOnceWith(all.slice(1), "archive", "inbox");
  await click(every());
  expect(notice()).toContain("The 4 conversations shown here are selected.");
  await click(pressable(view.host, "Select all 6 in Inbox")!);
  await click(pressable(view.host, "Clear selection")!);
  expect(notice()).toBeUndefined();
  expect(view.host.querySelectorAll("tr input:checked")).toHaveLength(0);
  await view.unmount();
});
it("goes on to the folder's other mail when all that was shown is moved away", async () => {
  // It used to say that there was no mail, and offered to import some.
  rows = [];
  total = 7;
  next = 50;
  const view = await mount(page());
  expect(mocks.loadMore).toHaveBeenCalledOnce();
  expect(view.host.textContent).not.toContain("No mail yet");
  next = null;
  total = 0;
  await view.render(page());
  expect(view.host.textContent).toContain("No mail yet");
  // With nothing to choose from there is no invitation to choose.
  expect(view.host.textContent).not.toContain("Choose a conversation");
  await view.unmount();
});
it("names a row by all that shows in it, and its star by the conversation", async () => {
  // A row was called by its subject alone, so nothing said which conversations were unread.
  rows = [
    { ...rows[0]!, unread: true, count: 3, hasAttachment: true },
    { ...rows[1]!, recipients: ["Ada Fern"], undated: true, starred: true },
  ];
  const view = await mount(page());
  const names = [...view.host.querySelectorAll("tr")].map((row) => row.getAttribute("aria-label"));
  expect(names[0]).toMatch(/^Unread, Noel Hart, A, 3 messages, .*(?:22|2026).*, has attachment$/);
  expect(names[1]).toBe("To: Ada Fern, B, No date");
  const stars = [...view.host.querySelectorAll(".mail-row-star button")];
  expect(stars.map((star) => star.getAttribute("aria-label"))).toEqual(["Star A", "Unstar B"]);
  await view.unmount();
});
it("says how many are selected, what was marked, and which conversation opened", async () => {
  const view = await mount(page());
  const said = () => view.host.querySelector(".mail-toolbar [role=status]")!.textContent;
  expect(said()).toBe("");
  const boxes = view.host.querySelectorAll(".mail-row-check input");
  await click(boxes[0]!);
  await click(boxes[1]!);
  expect(said()).toBe("2 selected");
  await click(view.host.querySelector('[aria-label="Mark unread"]')!);
  expect(said()).toBe("2 conversations marked as unread");
  await click(boxes[1]!);
  expect(said()).toBe("1 selected");
  mocks.params = new URLSearchParams({ t: encodeRef(thread("A")) });
  await view.render(page());
  expect(view.host.querySelector(".mail-thread > [role=status]")?.textContent).toBe(
    "Opened: Subject",
  );
  await view.unmount();
});
it("takes the list's keys on the checkbox that selects all", async () => {
  // The shortcuts leave inputs alone, so after "Select all" none of the keys did anything.
  const view = await mount(page());
  const every = view.host.querySelector<HTMLInputElement>(
    '[aria-label="Select all conversations"]',
  )!;
  await click(every);
  await act(() => every.focus());
  await key(every, "e");
  expect(mocks.actions.move).toHaveBeenCalledExactlyOnceWith(rows, "archive", "inbox");
  await act(() => every.focus());
  await key(every, "j");
  expect(focused()).toBe("A");
  await view.unmount();
  const trash = await mount(inShell(h(FolderPage, { folderKey: "trash" })));
  const all = trash.host.querySelector<HTMLInputElement>(
    '[aria-label="Select all conversations"]',
  )!;
  await click(all);
  await act(() => all.focus());
  await key(all, "e");
  expect(mocks.actions.move).toHaveBeenCalledOnce();
  await trash.unmount();
});
it("folds the history out of the line that stands for a closed message", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [
    message({
      text: "Agreed.\n\nOn Tue, 3 Mar 2026, Mira Vale <mira@example.org> wrote:\n> Shall we?",
    }),
    message({ iri: thread("last") }),
  ];
  const view = await mount(page());
  expect(view.host.querySelector(".mail-message-to")?.textContent).toBe("Agreed.");
  await view.unmount();
});
it("marks a whole folder as read, and only offers it when something is unread", async () => {
  const view = await mount(page());
  expect(pressable(view.host, "Mark all as read")).toBeUndefined();
  rows = rows.map((row, index) => ({ ...row, unread: index === 1 }));
  await view.render(page());
  const button = pressable(view.host, "Mark all as read")!;
  button.focus();
  await click(button);
  expect(mocks.actions.markAllRead).toHaveBeenCalledExactlyOnceWith(mocks.loadAll);
  // The button goes, and the keys go on working from the list.
  expect(focused()).toBe("A");
  await view.unmount();
});
it("says how much goes when Trash is emptied", async () => {
  total = 212;
  next = 4;
  const view = await mount(inShell(h(FolderPage, { folderKey: "trash" })));
  await click(pressable(view.host, "Empty Trash")!);
  const question = () => document.querySelector('[role="alertdialog"]')!;
  expect(question().textContent).toContain(
    "All 212 conversations in Trash will be deleted from your pod for good, with their files. This can't be undone.",
  );
  await click(pressable(question(), "Cancel")!);
  expect(mocks.actions.empty).not.toHaveBeenCalled();
  await view.unmount();
});

it("prints a whole conversation: every message opens before the print dialog does", async () => {
  messages = [
    message({ iri: "https://mail.example/mail/imported/messages/1.ttl#it", text: "First words" }),
    message({ iri: "https://mail.example/mail/imported/messages/2.ttl#it", text: "Last words" }),
  ];
  const view = await mount(inShell(h(ThreadPage, { reference: encodeRef(thread("a")) })));
  const open = () => view.host.querySelectorAll(".mail-message-content").length;
  expect(open()).toBe(1);
  const printed: number[] = [];
  Object.defineProperty(window, "print", { configurable: true, value: () => printed.push(open()) });
  await key(view.host.querySelector('[aria-label="More about this message"]')!, "Enter");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (node) => node.textContent === "Print conversation",
  );
  await click(item!);
  await act(() => vi.waitFor(() => expect(printed).toEqual([2])));
  await act(() => window.dispatchEvent(new Event("afterprint")));
  expect(open()).toBe(1);
  expect(view.host.querySelector(".mail-message-content")?.textContent).toContain("Last words");
  // A conversation that was left meanwhile isn't printed.
  await view.unmount();
  await printWhenReady(view.host);
  expect(printed).toHaveLength(1);
});

it.each([
  false,
  true,
])("keeps an unsent draft out of print and restores its open state (%s)", async (open) => {
  messages = [
    message({
      draft: true,
      fromMe: true,
      read: !open,
      text: "Draft only",
      bcc: ["private@example.org"],
    }),
    message({ iri: "https://mail.example/mail/imported/messages/2.ttl#it", text: "Received" }),
  ];
  const view = await mount(inShell(h(ThreadPage, { reference: encodeRef(thread("a")) })));
  const draftOpen = () =>
    view.host.querySelector(".mail-message-header")?.getAttribute("aria-expanded");
  expect(draftOpen()).toBe(String(open));
  const printed: string[] = [];
  Object.defineProperty(window, "print", {
    configurable: true,
    value: () => printed.push(view.host.textContent ?? ""),
  });
  await key(view.host.querySelector('[aria-label="More about this message"]')!, "Enter");
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.textContent === "Print conversation",
    )!,
  );
  await act(() => vi.waitFor(() => expect(printed).toHaveLength(1)));
  expect(printed[0]).toContain("Received");
  expect(printed[0]).not.toMatch(/Draft only|private@example.org|Edit draft/);
  await act(() => window.dispatchEvent(new Event("afterprint")));
  expect(draftOpen()).toBe(String(open));
  expect(view.host.textContent).toContain("Draft only");
  await view.unmount();
});

it("gives a formatted message its full height on white paper, and puts it back after", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  Object.assign(frame.style, { height: "20px", colorScheme: "dark" });
  const doc = frame.contentDocument!;
  doc.head.innerHTML = '<meta name="color-scheme" content="dark">';
  Object.defineProperty(doc.documentElement, "offsetHeight", { value: 30_000 });
  const scheme = () => doc.querySelector("meta")?.content;
  const stop = fitFrameToPaper(() => frame);
  window.dispatchEvent(new Event("beforeprint"));
  expect([frame.style.height, frame.style.width, scheme()]).toEqual(["30004px", "680px", "light"]);
  window.dispatchEvent(new Event("afterprint"));
  expect([frame.style.height, frame.style.width, scheme()]).toEqual(["20px", "", "dark"]);
  window.dispatchEvent(new Event("beforeprint"));
  window.dispatchEvent(new Event("beforeprint"));
  stop();
  expect([frame.style.height, frame.style.width, scheme()]).toEqual(["20px", "", "dark"]);
  window.dispatchEvent(new Event("beforeprint"));
  expect(frame.style.height).toBe("20px");
  frame.remove();
});

it("shows a different Reply-To from a connector's own saved file, never its display name", async () => {
  const originalUrl = "https://mail.example/mail/imported/messages/1.eml";
  messages = [message({ originalUrl, replyTo: [] })];
  mocks.params.set("t", encodeRef(thread("A")));
  mocks.binaryFetch.mockResolvedValueOnce(
    new Response("Reply-To: Noel Hart <desk@example.org>\r\n\r\nReply-To: wrong@example.org"),
  );
  const view = await mount(page());
  await vi.waitFor(() =>
    expect(view.host.querySelector(".mail-reply-destination")?.textContent).toBe(
      "Reply to: desk@example.org",
    ),
  );
  expect(mocks.binaryFetch).toHaveBeenCalledExactlyOnceWith(originalUrl);
  expect(view.host.querySelector(".mail-message-header")?.textContent).toContain("Noel Hart");
});
it("shows a reply destination that differs from the sender and does not warn on the same address", async () => {
  messages = [message({ replyTo: ["noel@example.org"] })];
  mocks.params.set("t", encodeRef(thread("A")));
  const view = await mount(page());
  expect(view.host.querySelector(".mail-reply-destination")).toBeNull();
  messages = [message({ replyTo: ["noel@example.org", "elsewhere@example.org"] })];
  await view.render(page());
  expect(view.host.querySelector(".mail-reply-destination")?.textContent).toBe(
    "Reply to: noel@example.org, elsewhere@example.org",
  );
  expect(mocks.binaryFetch).not.toHaveBeenCalled();
});
it("lets the reader retry a failed legacy reply check and drops it on a new version", async () => {
  const originalUrl = "https://mail.example/mail/imported/messages/1.eml";
  const current = (etag: string) => message({ originalUrl, replyTo: [], etag });
  messages = [current('"before"')];
  mocks.params.set("t", encodeRef(thread("A")));
  mocks.binaryFetch
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(new Response("Reply-To: desk@example.org\r\n\r\n"))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const view = await mount(page());
  const alert = () => view.host.querySelector('.mail-message [role="alert"]');
  await vi.waitFor(() =>
    expect(alert()?.textContent).toContain("Couldn't check the reply address"),
  );
  expect(alert()?.querySelector("button")?.textContent).toBe("Retry");
  await click(alert()!.querySelector("button")!);
  await vi.waitFor(() =>
    expect(view.host.querySelector(".mail-reply-destination")?.textContent).toBe(
      "Reply to: desk@example.org",
    ),
  );
  expect(alert()).toBeNull();
  messages = [current('"after"')];
  await view.render(page());
  expect(view.host.textContent).not.toContain("desk@example.org");
  await vi.waitFor(() => expect(alert()?.textContent).toContain("You don't have access"));
  expect(mocks.binaryFetch).toHaveBeenCalledTimes(3);
});
it("asks for a recipient when there is no usable sender and Reply-To is only me", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [message({ from: "Unknown sender", senderEmail: null, replyTo: ["me@example.org"] })];
  const view = await mount(page());
  expect(view.host.querySelector(".mail-reply-destination")?.textContent).toContain(
    "Choose an address when you reply.",
  );
});
it("keeps the full header in details and shows the effective reply address above the message", async () => {
  messages = [message({ replyTo: ["me@example.org", "rota@example.org"] })];
  mocks.params.set("t", encodeRef(thread("A")));
  const view = await mount(page());
  const notice = () => view.host.querySelector(".mail-reply-destination bdi")?.textContent;
  expect(notice()).toBe("rota@example.org");
  await key(view.host.querySelector('[aria-label="More about this message"]')!, "Enter");
  const details = [...document.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "Show details",
  );
  await click(details!);
  expect(view.host.querySelector(".mail-details")?.textContent).toContain(
    "me@example.org, rota@example.org",
  );
  messages = [message({ replyTo: ["me@example.org"] })];
  await view.render(page());
  expect(notice()).toBe("noel@example.org");
});
it("keeps the reader's original Inbox members when a reply arrives in the snooze dialog", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  const first = messages[0]!.iri;
  readerInbox = [first];
  const view = await mount(page());
  await key(document.body, "b");
  const reply = message({ iri: first.replace("1.ttl", "2.ttl") });
  messages = [...messages, reply];
  readerInbox = [first, reply.iri];
  await view.render(page());
  const tomorrow = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
    b.textContent?.startsWith("Tomorrow"),
  );
  await click(tomorrow!);
  expect(mocks.actions.snooze).toHaveBeenCalledExactlyOnceWith(
    [{ iri: thread("A"), subject: "Subject", inboxMessages: [first] }],
    expect.any(Date),
  );
});
it("lists the b shortcut in the reader and closes to the list without reading a neighbour", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  const view = await mount(page());
  expect(registered).toContainEqual(expect.objectContaining({ keys: "b", label: "Snooze" }));
  await key(document.body, "b");
  const tomorrow = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
    b.textContent?.startsWith("Tomorrow"),
  );
  expect(tomorrow).toBeDefined();
  await click(tomorrow!);
  expect(mocks.actions.snooze).toHaveBeenCalledExactlyOnceWith(
    [{ iri: thread("A"), subject: "Subject" }],
    expect.any(Date),
  );
  expect(mocks.actions.markRead).not.toHaveBeenCalled();
  expect(view.host.querySelector(".mail-list")).toBeTruthy();
});
