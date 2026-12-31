// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Message } from "../src/apps/chat/lib/client";
import { PreferencesStore } from "../src/apps/chat/lib/client/preferences-store";
import { ChatModelError } from "../src/apps/chat/lib/model";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeIdentifierRef, encodeRef } from "../src/lib/refs";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("../src/apps/chat/components/chat-app", () => ({
  useProfile: (id: string) => ({
    displayName: id.includes("bob") ? "Bob" : "Alice",
    loading: false,
  }),
  PersonName: ({ webId }: { webId: string }) => webId,
  RoomName: ({ room }: { room: { name: string } }) => room.name,
  ChatFailure: () => h("p", { role: "alert" }, "Can't open this room"),
}));
const routing = vi.hoisted(() => ({
  replace: vi.fn(),
  params: new URLSearchParams(),
  route: {} as Record<string, string>,
  pathname: "/chat",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => routing,
  useSearchParams: () => routing.params,
  useParams: () => routing.route,
  usePathname: () => routing.pathname,
  notFound: () => {
    throw new Error("not found");
  },
}));

import {
  RoomPageRoute,
  RoomRoute,
  RoomView,
  roomHref,
  threadGap,
} from "../src/apps/chat/components/room";
import { Timeline } from "../src/apps/chat/components/timeline";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/profile#me";
const ROOM = `${ROOT}chat/rooms/test/`;
const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const axe = requireUi("axe-core") as {
  run: (node: Element, options: object) => Promise<{ violations: unknown[] }>;
};
async function accessible(host: Element) {
  expect(
    (
      await axe.run(host, {
        rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
      })
    ).violations,
  ).toEqual([]);
}
function session(pod: ReturnType<typeof createDemoPod>): ChatSession {
  return {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
}
function message(id: string, minute: number, extra: Partial<Message> = {}): Message {
  return {
    id: `${ROOM}2026/11/01.ttl#${id}`,
    content: id,
    author: ME,
    published: `2026-11-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
    mediaType: "text/plain",
    updated: undefined,
    tombstone: false,
    deleted: false,
    edited: false,
    reactions: [],
    ...extra,
  };
}
const noop = () => {};
const timelineProps = {
  canRewrite: true,
  url: ROOM,
  outgoing: [],
  loading: false,
  hasOlder: false,
  loadOlder: noop,
  onEdit: noop,
  onDelete: noop,
  onTask: noop,
  retry: noop,
  discard: noop,
};
const articles = (host: Element) =>
  [...host.querySelectorAll<HTMLElement>("article")].map((node) => node.dataset.messageId);
async function setup() {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Threads", members: [] });
  const parent = await client.send(room.url, "Lunch on Friday?");
  const reply = await client.send(room.url, "Yes please", { inReplyTo: parent.id });
  return { pod, client, room, parent, reply };
}
async function settle() {
  for (let index = 0; index < 5; index++)
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}
// Moving between conversations and threads changes the address without asking for a page.
const push = vi.spyOn(window.history, "pushState");
const replace = vi.spyOn(window.history, "replaceState");
beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  routing.params = new URLSearchParams();
  routing.route = {};
  routing.pathname = "/chat";
  localStorage.clear();
});

it("folds replies under their first message in the main timeline and opens threads", async () => {
  const onThread = vi.fn();
  const root = message("root", 0);
  const replyA = message("a", 1, { inReplyTo: root.id, author: BOB });
  const replyB = message("b", 2, { inReplyTo: replyA.id });
  const orphan = message("orphan", 3, { inReplyTo: `${ROOM}2026/10/01.ttl#gone` });
  const lone = message("lone", 4);
  const view = await mount(
    h(ChatProvider, {
      session: session(createDemoPod({ root: ROOT })),
      children: h(Timeline, {
        ...timelineProps,
        messages: [root, replyA, replyB, orphan, lone],
        onThread,
      }),
    }),
  );
  expect(articles(view.host)).toEqual([root.id, orphan.id, lone.id]);
  const summary = view.host.querySelector(".chat-thread-summary") as HTMLButtonElement;
  expect(summary.textContent).toMatch(/^2 replies · last reply /);
  await click(summary);
  expect(onThread).toHaveBeenLastCalledWith(root.id);
  const view2 = [...view.host.querySelectorAll(".chat-thread-summary")][1] as HTMLElement;
  expect(view2.textContent).toBe("Replied in a thread · View thread");
  await click(view2);
  expect(onThread).toHaveBeenLastCalledWith(orphan.inReplyTo);
  // The message menu offers a reply for every message; a reply opens its own parent's thread.
  for (const [index, target] of [
    [2, lone.id],
    [1, orphan.inReplyTo],
  ] as const) {
    const article = view.host.querySelectorAll("article")[index] as HTMLElement;
    await key(article, "Enter");
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.textContent === "Reply in thread",
    ) as HTMLElement;
    await click(item);
    expect(onThread).toHaveBeenLastCalledWith(target);
  }
  // One reply reads in the singular; a summary without times leaves the time out.
  const { published: _published, ...timelessReply } = replyA;
  await view.render(
    h(ChatProvider, {
      session: session(createDemoPod({ root: ROOT })),
      children: h(Timeline, {
        ...timelineProps,
        messages: [root, timelessReply],
        onThread,
      }),
    }),
  );
  expect(view.host.querySelector(".chat-thread-summary")?.textContent).toBe("1 reply");
  // Without a thread handler (inside a thread) no thread controls show.
  await view.render(
    h(ChatProvider, {
      session: session(createDemoPod({ root: ROOT })),
      children: h(Timeline, { ...timelineProps, messages: [root, replyA, orphan] }),
    }),
  );
  expect(view.host.querySelector(".chat-thread-summary")).toBeNull();
});

it("shows a thread beside the room, sends replies into it and closes with the button or Escape", async () => {
  const { pod, client, room, parent, reply } = await setup();
  const view = await mount(
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread: parent.id }),
    }),
  );
  await settle();
  const pane = view.host.querySelector("aside.chat-thread") as HTMLElement;
  expect(pane.querySelector("h2")?.textContent).toBe("Thread");
  expect(articles(pane)).toEqual([parent.id, reply.id]);
  // The main timeline folds the reply under its parent.
  const main = view.host.querySelector(".chat-room") as HTMLElement;
  expect(articles(main)).toEqual([parent.id]);
  expect(main.querySelector(".chat-thread-summary")?.textContent).toMatch(/^1 reply/);
  const field = pane.querySelector("textarea") as HTMLTextAreaElement;
  expect(document.activeElement).toBe(field);
  expect(field.placeholder).toBe("Reply…");
  expect(pane.querySelector("label")?.textContent).toBe("Reply");
  await accessible(view.host);
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      "See you there",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // The thread's draft is its own: the room composer stays empty.
  expect((main.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  await key(field, "Enter");
  await settle();
  const { messages } = await client.messages(room.url);
  const sent = messages.find((message) => message.content === "See you there");
  expect(sent?.inReplyTo).toBe(parent.id);
  await key(field, "Escape");
  expect(push).toHaveBeenLastCalledWith(null, "", roomHref(room.url));
  push.mockClear();
  await click(pane.querySelector('button[aria-label="Close thread"]') as HTMLElement);
  expect(push).toHaveBeenCalledWith(null, "", roomHref(room.url));
  // Opening a thread from the main timeline navigates to its route.
  await click(main.querySelector(".chat-thread-summary") as HTMLElement);
  expect(push).toHaveBeenLastCalledWith(null, "", roomHref(room.url, parent.id));
  expect(roomHref(room.url, parent.id)).toBe(
    `/chat/r/${encodeRef(room.url)}/t/${encodeIdentifierRef(parent.id)}`,
  );
});

it("edits own replies inside the thread and leaves Escape to the edit", async () => {
  const { pod, room, parent, reply } = await setup();
  const view = await mount(
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread: reply.id }),
    }),
  );
  await settle();
  // A link to a reply opens its parent's thread.
  const pane = view.host.querySelector("aside.chat-thread") as HTMLElement;
  expect(articles(pane)).toEqual([parent.id, reply.id]);
  const field = pane.querySelector("textarea") as HTMLTextAreaElement;
  await key(field, "ArrowUp");
  expect(field.value).toBe("Yes please");
  expect(pane.textContent).toContain("Editing message");
  await key(field, "Escape");
  expect(push).not.toHaveBeenCalled();
  expect(pane.textContent).not.toContain("Editing message");
  // Escape inside an open message menu closes the menu, not the thread.
  await key(pane.querySelector("article") as HTMLElement, "Enter");
  const menu = document.querySelector('[role="menu"]') as HTMLElement;
  expect(
    [...menu.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent),
  ).not.toContain("Reply in thread");
  await key(menu, "Escape");
  expect(push).not.toHaveBeenCalled();
});

it("says when a thread link is not valid or its message cannot be found", async () => {
  const { pod, room } = await setup();
  const view = await mount(
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread: null }),
    }),
  );
  await settle();
  expect(view.host.querySelector("aside")?.textContent).toContain("This thread link isn't valid.");
  await view.render(
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread: `${room.url}2026/01/01.ttl#gone` }),
    }),
  );
  await settle();
  expect(view.host.querySelector("aside")?.textContent).toContain(
    "This thread couldn't be found in the loaded history.",
  );
  // The room's own notice is for ?message= links only.
  expect(view.host.querySelector(".chat-message-notice")?.textContent).toBe("");
});

it("opens the thread when a message link names a reply", async () => {
  const { pod, room, parent, reply } = await setup();
  replace.mockClear();
  const tree = (messageId: string, thread?: string) =>
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, messageId, thread }),
    });
  // A link to a first message stays in the room.
  const view = await mount(tree(parent.id));
  await settle();
  expect(replace).not.toHaveBeenCalled();
  await view.render(tree(reply.id));
  await settle();
  expect(replace).toHaveBeenCalledWith(null, "", roomHref(room.url, reply.id));
  // An open thread is left alone.
  replace.mockClear();
  await view.render(tree(reply.id, parent.id));
  await settle();
  expect(replace).not.toHaveBeenCalled();
});

it("loads the week a thread started in when it is older than the loaded history", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Old thread", members: [] });
  const old = (id: string, day: string, extra: Partial<Message> = {}): Message => ({
    ...message(id, 0),
    id: `${room.url}2025/03/${day}.ttl#${id}`,
    published: `2025-03-${day}T10:00:00.000Z`,
    ...extra,
  });
  const root = old("root", "04");
  const reply = old("reply", "06", { inReplyTo: root.id });
  const recent = { ...message("recent", 0), id: `${room.url}2026/11/01.ttl#recent` };
  let fail = false;
  const loads = vi
    .spyOn(ChatClient.prototype, "messages")
    .mockImplementation(async (_url, options) => {
      const since = options?.since?.toISOString();
      if (since === "2025-03-06T00:00:00.000Z") return { messages: [reply], next: null };
      if (since === "2025-03-04T00:00:00.000Z") {
        if (fail) throw new Error("offline");
        return { messages: [root, reply], next: null };
      }
      return {
        messages: [recent],
        next: new Date((options?.before?.getTime() ?? Date.now()) - 7 * 86400000),
      };
    });
  const tree = (thread: string) =>
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread }),
    });
  // Opened from the reply: its week is read, then the week of the message it answers, and the
  // pane shows the first message and the reply.
  const view = await mount(tree(reply.id));
  for (let page = 0; page < 6; page++) await settle();
  const window = loads.mock.calls
    .map(([, options]) => options)
    .find((options) => options?.since?.toISOString() === "2025-03-04T00:00:00.000Z");
  expect(window?.before?.toISOString()).toBe("2025-03-10T00:00:00.000Z");
  expect(window?.days).toBe(7);
  const pane = view.host.querySelector("aside") as HTMLElement;
  expect(articles(pane)).toEqual([root.id, reply.id]);
  // The room's own timeline keeps only its continuous history.
  expect(articles(view.host.querySelector(".chat-room") as HTMLElement)).toEqual([recent.id]);
  await view.unmount();
  // When that week cannot be read, or the link has no day in it, the thread is reported missing.
  fail = true;
  for (const thread of [root.id, `${room.url}2025/03/04.ttl#absent`, `${room.url}x#y`]) {
    const failed = await mount(tree(thread));
    for (let page = 0; page < 6; page++) await settle();
    expect(failed.host.querySelector("aside")?.textContent).toContain(
      "This thread couldn't be found in the loaded history.",
    );
    await failed.unmount();
    fail = false;
  }
  loads.mockRestore();
});

it("loads an old thread's first week when a link names a recent reply to it", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Late reply", members: [] });
  const root: Message = {
    ...message("root", 0),
    id: `${room.url}2025/03/04.ttl#root`,
    published: "2025-03-04T10:00:00.000Z",
  };
  // The reply is in the loaded history; the message it answers is not.
  const late: Message = {
    ...message("late", 0),
    id: `${room.url}2026/11/01.ttl#late`,
    published: "2026-11-01T10:00:00.000Z",
    inReplyTo: root.id,
  };
  const loads = vi
    .spyOn(ChatClient.prototype, "messages")
    .mockImplementation(async (_url, options) =>
      options?.since?.toISOString() === "2025-03-04T00:00:00.000Z"
        ? { messages: [root], next: null }
        : { messages: [late], next: null },
    );
  const view = await mount(
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread: late.id }),
    }),
  );
  for (let page = 0; page < 6; page++) await settle();
  const pane = view.host.querySelector("aside") as HTMLElement;
  expect(pane.textContent).not.toContain("couldn't be found");
  expect(articles(pane)).toEqual([root.id, late.id]);
  await view.unmount();
  loads.mockRestore();
});

it("tells a non-member they must join to reply", async () => {
  const pod = createDemoPod({ root: ROOT });
  const owner = new ChatClient(pod.fetch, ROOT, "https://bob.example/#me");
  const room = await owner.createRoom({ name: "Members only", members: [] });
  const parent = await owner.send(room.url, "Hello");
  await owner.leave(room.url);
  const view = await mount(
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread: parent.id }),
    }),
  );
  await settle();
  const pane = view.host.querySelector("aside") as HTMLElement;
  expect(pane.textContent).toContain("Join this room to reply.");
  expect((pane.querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(true);
  expect(pane.textContent).toContain("No replies yet.");
  expect(view.host.textContent).not.toContain("Hello");
  expect(view.host.textContent).not.toContain("Members only");
  expect(articles(view.host)).toEqual([]);
});

it("decodes thread routes, refusing messages outside the room", async () => {
  const { pod, room, parent, reply } = await setup();
  const mountRoute = (thread: string) =>
    mount(
      h(ChatProvider, {
        session: session(pod),
        children: h(RoomRoute, { reference: encodeRef(room.url), thread }),
      }),
    );
  let view = await mountRoute(encodeIdentifierRef(parent.id));
  await settle();
  expect(articles(view.host.querySelector("aside") as HTMLElement)).toEqual([parent.id, reply.id]);
  await view.unmount();
  for (const bad of ["%%%", encodeIdentifierRef("https://evil.example/x.ttl#y")]) {
    view = await mountRoute(bad);
    await settle();
    expect(view.host.querySelector("aside")?.textContent).toContain(
      "This thread link isn't valid.",
    );
    await view.unmount();
  }
});

it("reads room and thread refs from the route", async () => {
  const { pod, room, parent } = await setup();
  const tree = () => h(ChatProvider, { session: session(pod), children: h(RoomPageRoute) });
  routing.route = { ref: encodeRef(room.url), msgRef: encodeIdentifierRef(parent.id) };
  routing.pathname = roomHref(room.url, parent.id);
  const view = await mount(tree());
  await settle();
  expect(view.host.querySelector("aside")).not.toBeNull();
  routing.route = { ref: encodeRef(room.url) };
  routing.pathname = roomHref(room.url);
  await view.render(tree());
  await settle();
  expect(view.host.querySelector("aside")).toBeNull();
  expect(view.host.querySelector("h1")?.textContent).toBe("Threads");
});

it("marks the first unread message from someone else with a New messages line", async () => {
  const mine = message("mine", 5);
  const old = message("old", 1, { author: BOB });
  const pending = { ...message("pending", 6, { author: BOB }), status: "sending" as const };
  const gone = message("gone", 7, { author: BOB, deleted: true });
  const fresh = message("fresh", 8, { author: BOB });
  const lineBefore = (host: Element) =>
    host
      .querySelector(".chat-unread-line")
      ?.parentElement?.querySelector("article")
      ?.getAttribute("data-message-id");
  const tree = (lastRead: number | null | undefined, messages = [old, mine, gone, fresh]) =>
    h(ChatProvider, {
      session: session(createDemoPod({ root: ROOT })),
      children: h(Timeline, {
        ...timelineProps,
        messages,
        outgoing: [pending as never],
        lastRead,
      }),
    });
  const view = await mount(tree(Date.parse(old.published as string)));
  expect(view.host.querySelector(".chat-unread-line")?.textContent).toBe("New messages");
  expect(lineBefore(view.host)).toBe(fresh.id);
  await view.render(tree(null, [old, gone, fresh]));
  expect(lineBefore(view.host)).toBe(old.id);
  // Having written there means having read what came before.
  await view.render(tree(null));
  expect(lineBefore(view.host)).toBe(fresh.id);
  await view.render(tree(undefined));
  expect(view.host.querySelector(".chat-unread-line")).toBeNull();
  await view.render(tree(Date.parse(fresh.published as string)));
  expect(view.host.querySelector(".chat-unread-line")).toBeNull();
});

it("keeps the New messages line from when the room opened after marking it read", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Unread", members: [BOB] });
  await client.send(room.url, "Before");
  await client.preferences.markRead(room.url, new Date());
  const bob = new ChatClient(pod.fetch, ROOT, BOB);
  const later = await bob.send(room.url, "After", { at: new Date(Date.now() + 1000) });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const markRead = vi.spyOn(PreferencesStore.prototype, "markRead");
  const view = await mount(
    h(ChatProvider, { session: session(pod), children: h(RoomView, { url: room.url }) }),
  );
  await settle();
  const line = view.host.querySelector(".chat-unread-line") as HTMLElement;
  expect(line.parentElement?.querySelector("article")?.getAttribute("data-message-id")).toBe(
    later.id,
  );
  expect(markRead).toHaveBeenCalled();
  await settle();
  expect(view.host.querySelector(".chat-unread-line")).not.toBeNull();
});

async function fill(field: HTMLInputElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("lets the room's creator add people from the header, and nobody else", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Garden", members: [] });
  const view = await mount(
    h(ChatProvider, { session: session(pod), children: h(RoomView, { url: room.url }) }),
  );
  await settle();
  await click(view.host.querySelector('button[aria-label="Add people"]') as HTMLElement);
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog.textContent).toContain("Add people");
  await accessible(dialog);
  const submit = () => dialog.querySelector('button[type="submit"]') as HTMLButtonElement;
  expect(submit().disabled).toBe(true);
  const input = dialog.querySelector('[role="combobox"]') as HTMLInputElement;
  // Typed but not added: the picker must be used first.
  await fill(input, BOB);
  const form = dialog.querySelector("form") as HTMLFormElement;
  await act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(
    "Choose “Add person” for the account you typed, or clear it.",
  );
  // Pressing Add person keeps focus in the field: a blur would recentre the dialog at phone
  // width before pointerup and the click would miss the button (sst-ig5t).
  const add = dialog.querySelector(".su-picker-input button") as HTMLButtonElement;
  await act(() => input.focus());
  const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
  await act(() => add.dispatchEvent(down));
  expect(down.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(input);
  await click(add);
  expect(submit().disabled).toBe(false);
  const added = vi.spyOn(ChatClient.prototype, "addMembers");
  await click(submit());
  await settle();
  expect(added).toHaveBeenCalledWith(room.url, [BOB]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect((await client.room(room.url)).members).toContain(BOB);
  // Adding someone already in the room has nothing to do.
  await click(view.host.querySelector('button[aria-label="Add people"]') as HTMLElement);
  const again = document.querySelector('[role="dialog"]') as HTMLElement;
  await fill(again.querySelector('[role="combobox"]') as HTMLInputElement, BOB);
  await click(again.querySelector(".su-picker-input button") as HTMLElement);
  expect(again.textContent).toContain("Everyone you chose is already in this room.");
  // A failure keeps the dialog open with a plain message; Cancel closes it.
  added.mockRejectedValueOnce(new Error("offline"));
  await fill(
    again.querySelector('[role="combobox"]') as HTMLInputElement,
    "https://carol.example/#me",
  );
  await click(again.querySelector(".su-picker-input button") as HTMLElement);
  await click(again.querySelector('button[type="submit"]') as HTMLElement);
  await settle();
  expect(again.querySelector('[role="alert"]')?.textContent).toBe(
    "Couldn't add these people. Try again.",
  );
  // Too many people at once gets its own plain message.
  added.mockRejectedValueOnce(new ChatModelError("too-many"));
  await click(again.querySelector('button[type="submit"]') as HTMLElement);
  await settle();
  expect(again.querySelector('[role="alert"]')?.textContent).toBe(
    "Add at most 50 people at a time.",
  );
  // Access that could not be confirmed is never reported as either outcome: the dialog offers
  // the recheck, and closes once access matches the member list.
  added.mockRejectedValueOnce(new ChatModelError("access-unverified"));
  await click(again.querySelector('button[type="submit"]') as HTMLElement);
  await settle();
  const unverified =
    "Couldn't confirm who has access to this room. Check access to match it to the member list.";
  expect(again.querySelector('[role="alert"]')?.textContent).toBe(unverified);
  expect(again.querySelector('button[type="submit"]')?.textContent).toBe("Check access");
  // Nothing can be chosen during the check, so nothing chosen is dropped (C8).
  expect(again.querySelector("fieldset")?.disabled).toBe(true);
  const repaired = vi.spyOn(ChatClient.prototype, "repairAccess");
  repaired.mockRejectedValueOnce(new ChatModelError("access-unverified"));
  await click(again.querySelector('button[type="submit"]') as HTMLElement);
  await settle();
  expect(again.querySelector('[role="alert"]')?.textContent).toBe(unverified);
  expect(added).toHaveBeenCalledTimes(4);
  await click(again.querySelector('button[type="submit"]') as HTMLElement);
  await settle();
  expect(repaired).toHaveBeenCalledTimes(2);
  expect(repaired).toHaveBeenLastCalledWith(room.url);
  // The check confirmed: the people chosen before it are still there, ready to be added.
  expect(document.querySelector('[role="dialog"]')).toBe(again);
  expect(again.querySelector("fieldset")?.disabled).toBe(false);
  expect(again.textContent).toContain("https://carol.example/#me");
  expect(again.querySelector('[role="alert"]')).toBeNull();
  const resubmit = again.querySelector('button[type="submit"]') as HTMLButtonElement;
  expect(resubmit.textContent).toBe("Add people");
  expect(resubmit.disabled).toBe(false);
  const cancel = [...document.querySelectorAll('[role="dialog"] button')].find(
    (node) => node.textContent === "Cancel",
  ) as HTMLElement;
  await click(cancel);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await view.unmount();
  // A member who did not create the room sees no Add people button.
  const owner = new ChatClient(pod.fetch, ROOT, BOB);
  const theirs = await owner.createRoom({ name: "Theirs", members: [ME] });
  const other = await mount(
    h(ChatProvider, { session: session(pod), children: h(RoomView, { url: theirs.url }) }),
  );
  await settle();
  expect(other.host.querySelector('button[aria-label="Add people"]')).toBeNull();
});

it("keeps a Check access prompt in the room until a recheck confirms, across reloads", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Garden", members: [] });
  const tree = () =>
    h(ChatProvider, { session: session(pod), children: h(RoomView, { url: room.url }) });
  const prompt = (host: Element) => host.querySelector(".chat-access-check");
  const view = await mount(tree());
  await settle();
  expect(prompt(view.host)).toBeNull();
  await click(view.host.querySelector('button[aria-label="Add people"]') as HTMLElement);
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  await fill(dialog.querySelector('[role="combobox"]') as HTMLInputElement, BOB);
  await click(dialog.querySelector(".su-picker-input button") as HTMLElement);
  // The room is marked before the add's first write, so a tab that closes part-way leaves it.
  let fail: (error: unknown) => void = () => {};
  const added = vi.spyOn(ChatClient.prototype, "addMembers").mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  await click(dialog.querySelector('button[type="submit"]') as HTMLElement);
  expect(dialog.querySelector('button[type="submit"]')?.textContent).toBe("Adding…");
  expect(new ChatLocalState(ME).accessUnchecked(room.url)).toBe(true);
  expect(new ChatLocalState(BOB).accessUnchecked(room.url)).toBe(false);
  // The add ends unconfirmed and the creator cancels the dialog: the room keeps a prompt.
  await act(() => fail(new ChatModelError("access-unverified")));
  await settle();
  await click(
    [...dialog.querySelectorAll("button")].find(
      (node) => node.textContent === "Cancel",
    ) as HTMLElement,
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(prompt(view.host)?.textContent).toContain("Couldn't confirm who has access to this room.");
  await accessible(view.host);
  await view.unmount();
  // After a reload the prompt is still there, and the dialog offers only the check.
  const again = await mount(tree());
  await settle();
  expect(prompt(again.host)).not.toBeNull();
  await click(again.host.querySelector('button[aria-label="Add people"]') as HTMLElement);
  const reopened = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(reopened.querySelector('button[type="submit"]')?.textContent).toBe("Check access");
  expect(reopened.querySelector("fieldset")?.disabled).toBe(true);
  expect(reopened.textContent).toContain("Couldn't confirm who has access to this room.");
  await click(
    [...reopened.querySelectorAll("button")].find(
      (node) => node.textContent === "Cancel",
    ) as HTMLElement,
  );
  // A recheck that cannot confirm keeps the prompt; one that confirms removes it for good.
  const repaired = vi.spyOn(ChatClient.prototype, "repairAccess");
  repaired.mockClear();
  repaired.mockRejectedValueOnce(new ChatModelError("access-unverified"));
  await click(prompt(again.host)?.querySelector("button") as HTMLElement);
  await settle();
  expect(prompt(again.host)).not.toBeNull();
  await click(prompt(again.host)?.querySelector("button") as HTMLElement);
  await settle();
  expect(repaired).toHaveBeenCalledTimes(2);
  expect(repaired).toHaveBeenLastCalledWith(room.url);
  expect(prompt(again.host)).toBeNull();
  expect(new ChatLocalState(ME).accessUnchecked(room.url)).toBe(false);
  // With nobody chosen, a check from the dialog closes it once it confirms.
  new ChatLocalState(ME).setAccessUnchecked(room.url, true);
  await again.unmount();
  const third = await mount(tree());
  await settle();
  await click(third.host.querySelector('button[aria-label="Add people"]') as HTMLElement);
  await click(document.querySelector('[role="dialog"] button[type="submit"]') as HTMLElement);
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(prompt(third.host)).toBeNull();
  // An add that fails before anything was confirmed wrong leaves no prompt behind.
  await click(third.host.querySelector('button[aria-label="Add people"]') as HTMLElement);
  const last = document.querySelector('[role="dialog"]') as HTMLElement;
  await fill(last.querySelector('[role="combobox"]') as HTMLInputElement, BOB);
  await click(last.querySelector(".su-picker-input button") as HTMLElement);
  added.mockRejectedValueOnce(new Error("offline"));
  await click(last.querySelector('button[type="submit"]') as HTMLElement);
  await settle();
  expect(new ChatLocalState(ME).accessUnchecked(room.url)).toBe(false);
  await third.unmount();
  added.mockRestore();
  repaired.mockRestore();
});

it("says when replies between an old thread's first week and the loaded history may be missing", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Old thread", members: [] });
  const root: Message = {
    ...message("root", 0),
    id: `${room.url}2025/03/04.ttl#root`,
    published: "2025-03-04T10:00:00.000Z",
  };
  const recent = { ...message("recent", 0), id: `${room.url}2026/11/01.ttl#recent` };
  const opened = Date.now();
  let weekReads = 0;
  let found = true;
  let offline = false;
  const loads = vi
    .spyOn(ChatClient.prototype, "messages")
    .mockImplementation(async (_url, options) => {
      if (options?.since?.toISOString() === "2025-03-04T00:00:00.000Z") {
        weekReads++;
        if (offline) throw new Error("offline");
        return { messages: found ? [root] : [], next: null };
      }
      const before = options?.before?.getTime() ?? opened;
      // The sixth page reaches the room's first day.
      return {
        messages: [recent],
        next: before < opened - 34 * 86400000 ? null : new Date(before - 7 * 86400000),
      };
    });
  const tree = () =>
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomView, { url: room.url, thread: root.id }),
    });
  const refresh = async () => {
    await act(() => window.dispatchEvent(new Event("online")));
    for (let page = 0; page < 3; page++) await settle();
  };
  const view = await mount(tree());
  for (let page = 0; page < 6; page++) await settle();
  const pane = view.host.querySelector("aside") as HTMLElement;
  expect(articles(pane)).toEqual([root.id]);
  const note = () => pane.querySelector(".chat-thread-partial");
  expect(note()?.textContent).toContain(
    "Some replies between the start of this thread and recent messages may be missing.",
  );
  await accessible(pane);
  // A timeline refresh does not read the thread's week again.
  expect(weekReads).toBe(1);
  await refresh();
  await refresh();
  expect(weekReads).toBe(1);
  expect(articles(pane)).toEqual([root.id]);
  // Loading the room's older history until it meets the thread's week removes the note.
  await click(note()?.querySelector("button") as HTMLElement);
  for (let page = 0; page < 3; page++) await settle();
  expect(note()).toBeNull();
  expect(weekReads).toBe(1);
  // Once the read is over a minute old, a refresh reads the week again, so a change to an old
  // message shows without reopening the thread.
  const clock = vi.spyOn(Date, "now").mockReturnValue(opened + 61_000);
  await refresh();
  clock.mockRestore();
  expect(weekReads).toBe(2);
  expect(articles(pane)).toEqual([root.id]);
  await view.unmount();
  // A read that failed is tried again by the next refresh.
  offline = true;
  weekReads = 0;
  const failed = await mount(tree());
  for (let page = 0; page < 6; page++) await settle();
  const missing = failed.host.querySelector("aside") as HTMLElement;
  expect(missing.textContent).toContain("This thread couldn't be found in the loaded history.");
  const tries = weekReads;
  offline = false;
  await refresh();
  expect(weekReads).toBe(tries + 1);
  expect(articles(missing)).toEqual([root.id]);
  await failed.unmount();
  // A thread that was read but not found offers one explicit retry at a time.
  found = false;
  weekReads = 0;
  const absent = await mount(tree());
  for (let page = 0; page < 6; page++) await settle();
  const again = absent.host.querySelector("aside") as HTMLElement;
  expect(weekReads).toBe(1);
  await refresh();
  expect(weekReads).toBe(1);
  found = true;
  await click(
    [...again.querySelectorAll("button")].find(
      (node) => node.textContent === "Try again",
    ) as HTMLElement,
  );
  for (let page = 0; page < 3; page++) await settle();
  expect(weekReads).toBe(2);
  expect(articles(again)).toEqual([root.id]);
  await absent.unmount();
  loads.mockRestore();
});

it("finds days left unread between a thread's weeks and the loaded history", () => {
  const day = (n: number) => Date.UTC(2025, 2, n);
  // Read back to the room's first day, or nothing read for the thread: nothing can be missing.
  expect(threadGap([[day(1), day(8)]], null)).toBe(false);
  expect(threadGap([], new Date(day(20)))).toBe(false);
  // The cursor names the newest day not loaded: inside the week it joins up, at its end it doesn't.
  expect(threadGap([[day(1), day(8)]], new Date(day(7)))).toBe(false);
  expect(threadGap([[day(1), day(8)]], new Date(day(8)))).toBe(true);
  // Two weeks read for one thread can leave days between them, in either order.
  expect(
    threadGap(
      [
        [day(15), day(22)],
        [day(1), day(8)],
      ],
      new Date(day(20)),
    ),
  ).toBe(true);
  expect(
    threadGap(
      [
        [day(6), day(13)],
        [day(1), day(8)],
      ],
      new Date(day(12)),
    ),
  ).toBe(false);
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("opens an old SolidOS thread from a recent reply and posts from the thread pane", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Orchard", members: [], solidOs: true });
  const parent = await client.send(room.url, "An old tree", { at: new Date("2024-03-02") });
  const reply = await client.send(room.url, "Blossom", { inReplyTo: parent.id });
  const tree = (id: string) =>
    h(ChatProvider, {
      session: session(pod),
      children: h(RoomRoute, { reference: encodeRef(room.url), thread: encodeIdentifierRef(id) }),
    });
  const view = await mount(tree(reply.id));
  await settle();
  const pane = view.host.querySelector("aside.chat-thread") as HTMLElement;
  expect(articles(pane)).toEqual([parent.id, reply.id]);
  const field = pane.querySelector("textarea") as HTMLTextAreaElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      "Pears",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key(field, "Enter");
  await settle();
  const { messages } = await client.messages(room.url);
  expect(messages.find((message) => message.content === "Pears")?.inReplyTo).toBe(parent.id);
  await view.render(tree(parent.id.replace(room.url, ROOM)));
  await settle();
  expect(view.host.querySelector("aside")?.textContent).toContain("This thread link isn't valid.");
});
