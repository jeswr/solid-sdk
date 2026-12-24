// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all lint/style/noNonNullAssertion: DOM assertions establish the controls before use.
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MessageView, ThreadRow } from "../src/apps/mail/lib/client";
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
  actions: {
    markRead: vi.fn(),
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
    },
  }),
  useMailActions: () => mocks.actions,
  useThread: () => ready({ iri: "x", subject: "Subject", messages }),
  useFolders: () =>
    ready(["inbox", "drafts"].map((name) => ({ key: name, title: name, system: true }))),
  useThreads: () => ({
    ...ready({ items: rows, total: rows.length, next }),
    loadMore: mocks.loadMore,
  }),
}));
const client = {
  binaryFetch: mocks.binaryFetch,
  root: () => "https://mail.example/mail/imported/",
};
let theme = "light";
let rows: ThreadRow[];
let next: number | null = null;
let messages: MessageView[];
const ready = <T>(data: T) => ({ status: "ready", data, loadedVersion: 0, retry: vi.fn() });

import { eventTime, invitedEvent } from "../src/apps/mail/components/invitation";
import { foldQuotes, placeImages } from "../src/apps/mail/components/message-frame";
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
const focused = () => document.activeElement?.getAttribute("aria-label");
const openIri = () => decodeRef(mocks.params.get("t") as string);
type View = Awaited<ReturnType<typeof mount>>;
/** Follows the last navigation, as the router would. */
async function follow(view: View, go: ReturnType<typeof vi.fn>, node = page) {
  const url = new URL(go.mock.lastCall?.[0] as string, "https://suite.example");
  mocks.pathname = url.pathname;
  mocks.params = url.searchParams;
  await view.render(node());
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.params = new URLSearchParams();
  mocks.pathname = "/mail/inbox";
  theme = "light";
  next = null;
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
});
afterEach(() => vi.restoreAllMocks());

it("lets every key act on the open conversation, wherever the list's focus is", async () => {
  // Pressing j twice used to move only the list's focus, and # then deleted another conversation.
  mocks.params.set("t", encodeRef(thread("A")));
  const view = await mount(page());
  const row = (name: string) => view.host.querySelector<HTMLElement>(`tr[aria-label="${name}"]`)!;
  await act(() => row("A").focus());
  await key(document.activeElement!, "j");
  expect(mocks.router.replace).toHaveBeenCalledOnce();
  await follow(view, mocks.router.replace);
  expect(openIri()).toBe(thread("B"));
  expect(focused()).toBe("B");
  expect(row("B").getAttribute("aria-current")).toBe("true");
  await key(document.activeElement!, "j");
  await follow(view, mocks.router.replace);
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
  await follow(view, mocks.router.replace);
  expect(openIri()).toBe(thread("D"));
  expect(focused()).toBe("D");
  // The last one hands over to the one above it.
  await key(document.activeElement!, "e");
  rows = rows.filter((r) => r.iri !== thread("D"));
  await follow(view, mocks.router.replace);
  expect(openIri()).toBe(thread("B"));
  await key(document.activeElement!, "k");
  await follow(view, mocks.router.replace);
  expect(openIri()).toBe(thread("A"));
  await key(document.activeElement!, "Escape");
  expect(mocks.router.push).toHaveBeenLastCalledWith("/mail/inbox");
  await follow(view, mocks.router.push);
  expect(focused()).toBe("A");
});
it("opens the conversation after next when j is pressed twice quickly", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  const view = await mount(page());
  await key(document.body, "j");
  await key(document.body, "j");
  await follow(view, mocks.router.replace);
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
  const link = view.host.querySelector('tr[aria-label="D"] a')!;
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
  await click(view.host.querySelector('tr[aria-label="B"] a')!);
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
  expect(after.getAttribute("srcdoc")!.replace("img-src https:", "img-src 'none'")).toBe(source);
  expect(after.getAttribute("sandbox")).toBe(before.getAttribute("sandbox"));
  expect(after.getAttribute("sandbox")).not.toContain("allow-scripts");
  expect(after.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(after.hasAttribute("credentialless")).toBe(true);
  expect(view.host.textContent).not.toContain("Images from the web");
  // Asked again the next time the conversation is opened.
  mocks.params = new URLSearchParams({ t: encodeRef(thread("B")) });
  await view.render(page());
  expect(policy(view)).toBe("'none'");
});
it("reads a message's own images from its original, and says when it can't", async () => {
  mocks.params.set("t", encodeRef(thread("A")));
  const created = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:logo");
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
  expect(policy(view)).toBe("blob:");
  await vi.waitFor(() => expect(created).toHaveBeenCalledOnce());
  expect(mocks.binaryFetch).toHaveBeenCalledExactlyOnceWith(originalUrl);
  expect((created.mock.lastCall![0] as Blob).type).toBe("image/png");
  mocks.binaryFetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  mocks.params = new URLSearchParams({ t: encodeRef(thread("B")) });
  await view.render(page());
  await vi.waitFor(() =>
    expect(view.host.textContent).toContain(
      "Couldn't load the images that came with this message.",
    ),
  );
});
it("puts mail with its own colours on white paper in the dark theme", async () => {
  theme = "dark";
  mocks.params.set("t", encodeRef(thread("A")));
  messages = [message({ html: '<p style="padding:1px;color:#333">Hi</p>' })];
  const view = await mount(page());
  expect(frameOf(view).getAttribute("srcdoc")).toContain('name="color-scheme" content="light"');
  messages = [message({ html: "<p>Hi</p>" })];
  await view.render(page());
  expect(frameOf(view).getAttribute("srcdoc")).toContain('name="color-scheme" content="dark"');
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
  "<p>See:</p><div class=gmail_quote>---------- Forwarded message ---------<br>News</div>",
  "<p>Yes</p><blockquote>A poem</blockquote>",
])("leaves %s as it is", (html) => {
  const doc = parsed(html);
  const before = doc.body.innerHTML;
  foldQuotes(doc);
  expect(doc.body.innerHTML).toBe(before);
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
