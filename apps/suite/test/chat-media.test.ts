// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Message } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { MAX_INLINE_IMAGE_BYTES } from "../src/apps/chat/components/attachments";
import { Composer } from "../src/apps/chat/components/composer";
import { MessageText } from "../src/apps/chat/components/message-text";
import { Timeline } from "../src/apps/chat/components/timeline";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const ROOM = `${ROOT}chat/rooms/garden/`;
const file = (name: string) => `${ROOM}members/abc/0a1b2c3d-${name}`;
let pod: ReturnType<typeof createDemoPod>;
let session: ChatSession;
const revoked: string[] = [];
beforeEach(() => {
  pod = createDemoPod({ root: ROOT });
  session = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  localStorage.clear();
  let count = 0;
  revoked.length = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:image-${++count}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
});
afterEach(() => vi.restoreAllMocks());
const put = (name: string, type: string, body: BodyInit = "x") =>
  pod.fetch(file(name), { method: "PUT", headers: { "content-type": type }, body });
const show = (text: string) =>
  mount(h(ChatProvider, { session, children: h(MessageText, { text, room: ROOM }) }));

it("shows an image as a thumbnail that opens larger, below the message's words", async () => {
  await put("beds.png", "image/png");
  const view = await show(`Look at *this*\n${file("beds.png")}`);
  expect(view.host.querySelector(".chat-message-text")?.textContent).toBe("Look at this");
  const button = () => view.host.querySelector(".chat-image") as HTMLElement;
  await vi.waitFor(() => expect(button().getAttribute("aria-label")).toBe("Open image beds.png"));
  expect(button().querySelector("img")?.getAttribute("src")).toBe("blob:image-1");
  await click(button());
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog.querySelector("img")?.getAttribute("alt")).toBe("beds.png");
  expect(dialog.querySelector("a[download]")?.getAttribute("download")).toBe("beds.png");
  // Focus is on the dialog, not its Close button, whose tooltip would take the first Escape.
  expect(document.activeElement).toBe(dialog);
  await key(dialog, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(button()));
  await view.unmount();
  expect(revoked).toEqual(["blob:image-1"]);
});

it.each([
  ["an SVG", "a.png", "image/svg+xml", "x"],
  ["a page", "a.png", "text/html", "<script>1</script>"],
  ["an image over the limit", "a.png", "image/png", new Uint8Array(MAX_INLINE_IMAGE_BYTES + 1)],
])("never draws %s served behind an image's name", async (_, name, type, body) => {
  await put(name, type, body);
  const view = await show(file(name));
  await vi.waitFor(() => expect(view.host.querySelector("a.chat-file")).not.toBeNull());
  expect(view.host.querySelector("img")).toBeNull();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("shows other files as a row that opens in Drive, and says when an image is gone", async () => {
  const fetch = vi.spyOn(session, "fetch");
  const view = await show(`${file("Plan.pdf")}\n${file("logo.svg")}\n${file("gone.png")}`);
  await vi.waitFor(() => expect(view.host.textContent).toContain("No longer available"));
  expect(
    [...view.host.querySelectorAll("a.chat-file .chat-file-name")].map((node) => node.textContent),
  ).toEqual(["Plan.pdf", "logo.svg"]);
  expect(view.host.querySelector("a.chat-file")?.getAttribute("href")).toMatch(/^\/drive\/p\//);
  // Only the raster image is read.
  expect(
    fetch.mock.calls.map(([url]) => String(url)).filter((url) => !url.includes("/settings/")),
  ).toEqual([file("gone.png")]);
});

const composer = (props: object) =>
  h(ChatProvider, {
    session,
    children: h(
      "section",
      { className: "chat-room" },
      h(Composer, {
        url: ROOM,
        send: vi.fn(),
        editing: undefined,
        onEdit: vi.fn(),
        lastOwn: undefined,
        ...props,
      }),
    ),
  });
const attached = (host: Element) =>
  [...host.querySelectorAll('[aria-label="Attached files"] .chat-file-name')].map(
    (node) => node.textContent,
  );
async function type(host: Element, value: string) {
  const field = host.querySelector("textarea") as HTMLTextAreaElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return field;
}
const transfer = (files: File[], types = ["Files"]) => ({ files, types });
async function fire(target: Element, name: string, data: object) {
  const event = new Event(name, { bubbles: true, cancelable: true });
  for (const [property, value] of Object.entries(data))
    Object.defineProperty(event, property, { value });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}
const upload = () => vi.fn(async (item: File) => file(item.name));

it("attaches several pasted files, and sends the words with their addresses", async () => {
  const send = vi.fn();
  const attach = upload();
  const view = await mount(composer({ attach, send }));
  const field = await type(view.host, "Two files");
  const paste = await fire(field, "paste", {
    clipboardData: transfer([new File(["a"], "a.png"), new File(["b"], "b.pdf")]),
  });
  expect(paste.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(attached(view.host)).toEqual(["a.png", "b.pdf"]));
  expect(field.value).toBe("Two files");
  // Text copied together with a picture of itself is pasted as text.
  const text = await fire(field, "paste", {
    clipboardData: transfer([new File(["c"], "c.png")], ["text/plain", "Files"]),
  });
  expect(text.defaultPrevented).toBe(false);
  expect(attach).toHaveBeenCalledTimes(2);
  await key(field, "Enter");
  expect(send).toHaveBeenCalledWith(`Two files\n${file("a.png")}\n${file("b.pdf")}`);
});

it("attaches files dropped anywhere on the conversation, and shows where they will go", async () => {
  const view = await mount(composer({ attach: upload() }));
  const room = view.host.querySelector(".chat-room") as HTMLElement;
  await fire(room, "dragover", { dataTransfer: transfer([], ["text/plain"]) });
  expect(view.host.querySelector(".chat-drop")).toBeNull();
  await fire(room, "dragover", { dataTransfer: transfer([]) });
  expect(view.host.querySelector(".chat-drop")?.textContent).toBe("Drop to attach");
  await fire(room, "dragleave", { relatedTarget: null });
  expect(view.host.querySelector(".chat-drop")).toBeNull();
  const drop = await fire(room, "drop", { dataTransfer: transfer([new File(["a"], "a.png")]) });
  expect(drop.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(attached(view.host)).toEqual(["a.png"]));
});

it("deletes an upload removed before it is sent, and never a file it did not upload", async () => {
  const detach = vi.fn(async () => {});
  const view = await mount(composer({ attach: upload(), detach }));
  const field = await type(view.host, `Hello\n${file("old.pdf")}`);
  await fire(field, "paste", { clipboardData: transfer([new File(["a"], "a.png")]) });
  await vi.waitFor(() => expect(attached(view.host)).toEqual(["old.pdf", "a.png"]));
  await click(view.host.querySelector('[aria-label="Remove old.pdf"]') as Element);
  expect(detach).not.toHaveBeenCalled();
  await click(view.host.querySelector('[aria-label="Remove a.png"]') as Element);
  expect(detach).toHaveBeenCalledExactlyOnceWith(file("a.png"));
  expect(attached(view.host)).toEqual([]);
  expect(field.value).toBe("Hello");
});

it("inserts an emoji at the cursor and returns to the message", async () => {
  const view = await mount(composer({}));
  const field = await type(view.host, "Hello there");
  await act(() => {
    field.focus();
    field.setSelectionRange(5, 5);
  });
  await click(view.host.querySelector('[aria-label="Insert emoji"]') as Element);
  const search = () => document.querySelector<HTMLInputElement>('[aria-label="Search emoji"]');
  await vi.waitFor(() => expect(document.activeElement).toBe(search()));
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      search(),
      "party popper",
    );
    search()?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key(search() as Element, "Enter");
  expect(field.value).toBe("Hello🎉 there");
  await vi.waitFor(() => expect(document.activeElement).toBe(field));
  expect(field.selectionStart).toBe("Hello🎉".length);
});

it("keeps Enter for a new line on a touch keyboard", async () => {
  const original = window.matchMedia;
  const media = (query: string) =>
    ({ ...original(query), matches: query.includes("coarse") }) as MediaQueryList;
  vi.spyOn(window, "matchMedia").mockImplementation(media);
  vi.stubGlobal("matchMedia", media);
  try {
    const send = vi.fn();
    const view = await mount(composer({ send }));
    await key(await type(view.host, "One"), "Enter");
    expect(send).not.toHaveBeenCalled();
  } finally {
    vi.stubGlobal("matchMedia", original);
  }
});

it("keeps a sent picture's element when the message reaches the pod", async () => {
  await put("beds.png", "image/png");
  const item: Message = {
    id: `${ROOM}2026/11/01.ttl#picture`,
    content: file("beds.png"),
    author: ME,
    published: new Date().toISOString(),
    mediaType: "text/plain",
    updated: undefined,
    tombstone: false,
    deleted: false,
    edited: false,
    reactions: [],
  };
  const noop = () => {};
  const timeline = (messages: Message[], outgoing: object[]) =>
    h(ChatProvider, {
      session,
      children: h(Timeline, {
        canRewrite: true,
        url: ROOM,
        messages,
        outgoing: outgoing as never,
        loading: false,
        hasOlder: false,
        loadOlder: noop,
        onEdit: noop,
        onDelete: noop,
        onTask: noop,
        retry: noop,
        discard: noop,
      }),
    });
  const view = await mount(
    timeline([], [{ ...item, localId: "abc", room: ROOM, draft: "", status: "sending" }]),
  );
  const image = () => view.host.querySelector(".chat-image img");
  await vi.waitFor(() => expect(image()).not.toBeNull());
  const sent = image();
  const landed = { ...item, id: `${ROOM}members/abc/2026/11/01.ttl#picture` };
  await view.render(timeline([landed], []));
  expect(image()).toBe(sent);
  // The same author and fragment twice (two days of a room) still shows both messages.
  await view.render(timeline([landed, { ...item, id: `${ROOM}2026/10/01.ttl#picture` }], []));
  expect(view.host.querySelectorAll("article")).toHaveLength(2);
});

it("counts messages that arrive while reading further up, and jumps to them", async () => {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const message = (id: string, author: string, minutes: number): Message => ({
    id: `${ROOM}2026/11/01.ttl#${id}`,
    content: id,
    author,
    published: at(minutes),
    mediaType: "text/plain",
    updated: undefined,
    tombstone: false,
    deleted: false,
    edited: false,
    reactions: [],
  });
  const noop = () => {};
  const timeline = (messages: Message[]) =>
    h(ChatProvider, {
      session,
      children: h(Timeline, {
        canRewrite: true,
        url: ROOM,
        messages,
        outgoing: [],
        loading: false,
        hasOlder: false,
        loadOlder: noop,
        onEdit: noop,
        onDelete: noop,
        onTask: noop,
        retry: noop,
        discard: noop,
      }),
    });
  const first = [message("one", BOB, 60), message("two", BOB, 58), message("three", BOB, 30)];
  const view = await mount(timeline(first));
  const jump = () => view.host.querySelector(".chat-jump");
  expect(jump()).toBeNull();
  // Two messages a couple of minutes apart belong together; the third starts anew.
  expect(
    [...view.host.querySelectorAll("article")].map((row) => row.hasAttribute("data-grouped")),
  ).toEqual([false, true, false]);
  const log = view.host.querySelector('[role="log"]') as HTMLElement;
  Object.defineProperty(log, "scrollHeight", { configurable: true, value: 2000 });
  Object.defineProperty(log, "clientHeight", { configurable: true, value: 400 });
  await act(() => {
    log.scrollTop = 100;
    log.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  expect(jump()?.textContent).toBe("Jump to latest");
  await view.render(timeline([...first, message("four", BOB, 0)]));
  expect(jump()?.textContent).toBe("1 new message");
  await view.render(
    timeline([...first, message("four", BOB, 0), message("mine", ME, 0), message("five", BOB, 0)]),
  );
  expect(jump()?.textContent).toBe("2 new messages");
  await click(jump() as Element);
  expect(log.scrollTop).toBe(2000);
  expect(jump()).toBeNull();
  expect(document.activeElement).toBe(log);
});

it("reads an image only inside this pod", async () => {
  expect(new ChatClient(pod.fetch, ROOT, ME).canOpen(file("a.png"))).toBe(true);
  const view = await show("https://elsewhere.example/a.png");
  expect(view.host.querySelector(".chat-image")).toBeNull();
  expect(view.host.querySelector("a")?.getAttribute("href")).toBe(
    "https://elsewhere.example/a.png",
  );
});
