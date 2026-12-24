// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const routing = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  params: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => routing,
  useSearchParams: () => routing.params,
}));

import { toast } from "@jeswr/suite-ui";
import { copyMessageLink, messageLink } from "../src/apps/chat/components/message-link";
import { GoToDate, PastBar } from "../src/apps/chat/components/past-messages";
import { ChatSearchRoute, roomSearchHref } from "../src/apps/chat/components/search";
import { Timeline } from "../src/apps/chat/components/timeline";
import { ChatClient } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import {
  type PastTarget,
  readPast,
  readPastDay,
  roomDateHref,
  usePastMessages,
} from "../src/apps/chat/state/past-messages";
import { formatDay } from "../src/lib/dates";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeIdentifierRef, encodeRef } from "../src/lib/refs";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
const NOW = new Date("2026-12-24T12:00:00Z");
let pod: ReturnType<typeof createDemoPod>;
let session: ChatSession;
let client: ChatClient;
let room: string;
let created: string;
const ids: Record<string, string> = {};
const say = async (text: string, at: string, inReplyTo?: string) => {
  const sent = await client.send(room, text, { at: new Date(at), ...(inReplyTo && { inReplyTo }) });
  ids[text] = sent.id;
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-01-01T09:00:00Z"));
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
  routing.push.mockClear();
  client = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice", false, undefined, "demo");
  const made = await client.createRoom({ name: "Garden", members: [BOB] });
  room = made.url;
  created = made.created as string;
  await say("First", "2025-01-02T09:00:00Z");
  await say("Spring", "2025-04-10T09:00:00Z");
  await say("Reply", "2025-04-10T10:00:00Z", ids.Spring);
  await say("Later that week", "2025-04-12T09:00:00Z");
  await say("Late reply", "2025-08-01T09:00:00Z", ids.Spring);
  await say("Autumn", "2025-10-01T09:00:00Z");
  await say("Now", "2026-12-23T09:00:00Z");
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const read = async (target: PastTarget, options: Parameters<typeof readPast>[3] = {}) => {
  const page = await readPast(client, room, target, { since: new Date(created), ...options });
  return { ...page, texts: page.messages.map(({ content }) => content) };
};

const day = (value: string) => formatDay(new Date(`${value}T12:00:00`));

it("lands on a day's first message without reading the months since", async () => {
  const messages = vi.spyOn(client, "messages");
  const page = await read({ day: "2025-04-10" });
  expect(page).toMatchObject({
    texts: ["Spring", "Reply", "Later that week"],
    landed: ids.Spring,
    notice: "",
    newer: true,
    reply: false,
  });
  expect(page.next?.toISOString().slice(0, 10)).toBe("2025-04-09");
  expect(messages).toHaveBeenCalledTimes(1);
});

it("goes on to the next day with messages, and says so", async () => {
  const soon = await read({ day: "2025-04-11" });
  expect(soon.landed).toBe(ids["Later that week"]);
  expect(soon.notice).toBe(
    `No messages on ${day("2025-04-11")}. These are the next ones, from ${day("2025-04-12")}.`,
  );
  const later = await read({ day: "2025-05-01" });
  // A day with only a reply in a thread shows nothing in the conversation itself.
  expect(later).toMatchObject({ landed: ids.Autumn, texts: ["Late reply", "Autumn"] });
  expect(later.notice).toContain(`from ${day("2025-10-01")}.`);
});

it("starts at the beginning of the conversation without a remark", async () => {
  expect(await read({ day: "start" })).toMatchObject({
    texts: ["First"],
    landed: ids.First,
    notice: "",
    next: null,
  });
});

it("shows the latest messages when nothing was said since", async () => {
  const page = await read({ day: "2026-12-24" });
  expect(page).toMatchObject({ texts: ["Now"], landed: ids.Now, newer: false });
  expect(page.notice).toBe(`No messages since ${day("2026-12-24")}. These are the latest.`);
});

it("reads on in both directions, over quiet months, until there is no more", async () => {
  const on = await read({ day: "2025-04-10" }, { forward: 1 });
  expect(on).toMatchObject({ newer: true });
  const further = await read({ day: "2025-04-10" }, { forward: 2 });
  // The reader goes on from the first of the new messages.
  expect(further.landed).toBe(ids.Autumn);
  const all = await read({ day: "2025-04-10" }, { forward: 9, back: 9 });
  expect(all).toMatchObject({ newer: false, next: null, landed: ids.Now });
  expect(all.texts).toEqual([
    "First",
    "Spring",
    "Reply",
    "Later that week",
    "Late reply",
    "Autumn",
    "Now",
  ]);
});

it("finds an old message a link names, says whether it is a reply, and says when it is gone", async () => {
  expect(await read({ message: ids.Spring })).toMatchObject({ landed: ids.Spring, reply: false });
  expect(await read({ message: ids.Reply })).toMatchObject({ landed: ids.Reply, reply: true });
  expect(await read({ message: `${ids.Spring}x` })).toMatchObject({
    landed: undefined,
    texts: ["Spring", "Reply", "Later that week"],
    notice: "This message couldn't be found. These are the messages from around that time.",
  });
  expect(await read({ message: `${room}index.ttl#it` })).toMatchObject({
    texts: [],
    newer: false,
    notice: "This message couldn't be found.",
  });
});

it("copes with an empty conversation, and one with too many members to look through", async () => {
  const empty = await client.createRoom({ name: "Empty", members: [] });
  expect(await readPast(client, empty.url, { day: "2025-05-01" })).toMatchObject({
    messages: [],
    next: null,
    newer: false,
    notice: "No messages in this conversation yet.",
  });
  // Its folders are not searched: the day itself is all there is to go by.
  vi.spyOn(client, "dayAfter").mockResolvedValue(undefined);
  expect(await read({ day: "2025-04-08" })).toMatchObject({ landed: ids.Spring });
});

it.each([
  ["2025-04-10", "2025-04-10"],
  ["start", "start"],
  ["2025-02-31", undefined],
  ["yesterday", undefined],
  ["", undefined],
  [null, undefined],
])("reads the day in an address: %s", (value, day) => {
  expect(readPastDay(value)).toBe(day);
});

const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll("button")].find((node) => node.textContent === name) as Element;
async function type(field: Element, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = () =>
  act(() => {
    document
      .querySelector('[role="dialog"] form')
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

it("asks for a date, and opens the conversation there", async () => {
  const onClose = vi.fn();
  await mount(h(GoToDate, { room: { url: room, created }, onClose }));
  const field = document.querySelector('input[type="date"]') as HTMLInputElement;
  expect([field.min, field.max]).toEqual(["2025-01-01", "2026-12-24"]);
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Choose a date.");
  await type(field, "2027-01-01");
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Choose a date that isn't in the future.",
  );
  expect(onClose).not.toHaveBeenCalled();
  await type(field, "2025-04-10");
  await submit();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(routing.push).toHaveBeenCalledWith(`/chat/r/${encodeRef(room)}?on=2025-04-10`);
  await click(button("A month ago"));
  expect(routing.push).toHaveBeenLastCalledWith(roomDateHref(room, "2026-11-24"));
  await click(button("Start of the conversation"));
  expect(routing.push).toHaveBeenLastCalledWith(roomDateHref(room, "start"));
});

it("offers no day from before the conversation", async () => {
  await mount(
    h(GoToDate, { room: { url: room, created: "2026-12-20T09:00:00Z" }, onClose: vi.fn() }),
  );
  expect(button("Yesterday")).toBeDefined();
  expect(button("A week ago")).toBeUndefined();
});

it("offers a date and the starred messages where one conversation is searched", async () => {
  routing.params = new URLSearchParams(roomSearchHref(room).split("?")[1]);
  await mount(h(ChatProvider, { session, children: h(ChatSearchRoute) }));
  await vi.waitFor(() => expect(button("Go to a date")).toBeDefined());
  routing.params = new URLSearchParams();
  expect(document.querySelector('a[href^="/chat/starred?in="]')?.textContent).toBe(
    "Starred messages",
  );
  await click(button("Go to a date"));
  expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("Go to a date");
  await click(button("Cancel"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("shows a day in the timeline, and reads on from there", async () => {
  const onLatest = vi.fn();
  const noop = () => {};
  function View({ day }: { day?: string }) {
    const past = usePastMessages(room, { day }, created);
    if (!past) return h("p", null, "Latest");
    return [
      h(Timeline, {
        key: "past",
        url: room,
        messages: past.data?.messages ?? [],
        messageId: past.data?.landed,
        outgoing: [],
        loading: false,
        hasOlder: !!past.data?.next,
        loadOlder: past.loadOlder,
        onEdit: noop,
        onDelete: noop,
        onTask: noop,
        retry: noop,
        discard: noop,
        canRewrite: false,
      }),
      h(PastBar, { key: "bar", past, onLatest }),
    ];
  }
  const tree = (day?: string) =>
    h(ChatProvider, { session, children: h(View, day ? { day } : {}) });
  const view = await mount(tree("2025-04-10"));
  const lit = () => view.host.querySelector<HTMLElement>("[data-highlighted]")?.dataset.messageId;
  await vi.waitFor(() => expect(lit()).toBe(ids.Spring));
  expect(view.host.querySelector(".chat-past")?.textContent).toContain(
    "You're reading older messages.",
  );
  await click(button("Show later messages"));
  await click(button("Show later messages"));
  await vi.waitFor(() => expect(lit()).toBe(ids.Autumn));
  await click(button("Load earlier messages"));
  await vi.waitFor(() => expect(view.host.querySelectorAll("article").length).toBe(4));
  await click(button("Go to latest"));
  expect(onLatest).toHaveBeenCalledTimes(1);
  await view.render(tree());
  expect(view.host.textContent).toBe("Latest");
});

it("copies a link that opens the message, or the reply in its thread", async () => {
  const plain = { id: ids.Spring as string, inReplyTo: undefined };
  expect(messageLink(room, plain, "https://suite.example")).toBe(
    `https://suite.example/chat/r/${encodeRef(room)}?message=${encodeIdentifierRef(plain.id)}`,
  );
  const reply = { id: ids.Reply as string, inReplyTo: ids.Spring };
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.stubGlobal("location", window.location);
  const success = vi.spyOn(toast, "success");
  const error = vi.spyOn(toast, "error");
  copyMessageLink(room, reply);
  await vi.waitFor(() => expect(success).toHaveBeenCalledWith("Link copied"));
  expect(writeText).toHaveBeenCalledWith(
    `https://suite.example/chat/r/${encodeRef(room)}/t/${encodeIdentifierRef(reply.id)}`,
  );
  writeText.mockRejectedValue(new Error("denied"));
  copyMessageLink(room, plain);
  await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Couldn't copy the link"));
});
