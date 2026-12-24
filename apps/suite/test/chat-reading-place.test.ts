// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession, type Outgoing } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { layOutMessages, ROW } from "./chat-list-layout";
import { act, click, h, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { Timeline } from "../src/apps/chat/components/timeline";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const ROOM = `${ROOT}chat/rooms/garden/`;
const START = Date.UTC(2026, 10, 1, 9);
const pod = createDemoPod({ root: ROOT });
const session: ChatSession = {
  mode: "demo",
  webId: ME,
  storageUrl: ROOT,
  displayName: "Alice",
  fetch: pod.fetch,
  subscribe: pod.subscribe,
  reset: async () => {},
};
/** Message `n` of the room, a minute after the one before. */
const message = (n: number, author = BOB): Message => ({
  id: `${ROOM}members/${author === ME ? "me" : "bob"}/2026/11/01.ttl#m${n}`,
  content: `msg ${n}`,
  author,
  published: new Date(START + n * 60_000).toISOString(),
  mediaType: "text/plain",
  updated: undefined,
  tombstone: false,
  deleted: false,
  edited: false,
  reactions: [],
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => message(from + index));
/** One's own message `n` on its way, as this tab wrote it or as the shared queue tells of it. */
const outgoing = (n: number, queueId?: string): Outgoing => ({
  ...message(n, ME),
  id: `${ROOM}2026/11/01.ttl#m${n}`,
  localId: `m${n}`,
  at: new Date(START + n * 60_000),
  room: ROOM,
  draft: `msg ${n}`,
  status: "sending",
  queueId,
});
const noop = () => {};
const none: Outgoing[] = [];
const list = (props: Partial<Parameters<typeof Timeline>[0]> & { messages: Message[] }) =>
  h(ChatProvider, {
    session,
    children: h(Timeline, {
      canRewrite: true,
      url: ROOM,
      outgoing: none,
      loading: false,
      hasOlder: true,
      loadOlder: noop,
      onEdit: noop,
      onDelete: noop,
      onTask: noop,
      retry: noop,
      discard: noop,
      ...props,
    }),
  });
let page: ReturnType<typeof layOutMessages>;
beforeEach(() => {
  localStorage.clear();
  page = layOutMessages();
});
afterEach(() => {
  page.restore();
  vi.restoreAllMocks();
});
const jump = () => document.querySelector(".chat-jump");

it.each([
  ["a short list", 100, 150],
  ["a list longer than is drawn at once", 100, 310],
])(
  "keeps the reader's place in %s when older messages arrive",
  async (_name, from, to) => {
    const loadOlder = vi.fn();
    const recent = range(from, to);
    const view = await mount(list({ messages: recent, loadOlder }));
    expect(page.atEnd()).toBe(true);
    for (let top = (to - from) * ROW; top > 0; top -= 2500) await page.scrollTo(top);
    await page.scrollTo(0);
    expect(loadOlder).toHaveBeenCalled();
    expect(page.reading()).toEqual([`msg ${from}`, 0]);
    // Drawn again meanwhile, for some other reason, before and while the page is read.
    await view.render(list({ messages: recent, loadOlder, outgoing: [] }));
    await view.render(list({ messages: recent, loadOlder, loading: true, outgoing: [] }));
    await view.render(list({ messages: [...range(20, from), ...recent], loadOlder }));
    expect(page.reading()).toEqual([`msg ${from}`, 0]);
    await page.scrollTo((from - 20) * ROW - 170);
    const place = page.reading();
    await view.render(list({ messages: [...range(0, from), ...recent], loadOlder }));
    expect(page.reading()).toEqual(place);
  },
  90_000,
);

it("goes on loading at the top when a page held nothing to show, but not after a failure", async () => {
  const loadOlder = vi.fn();
  const recent = range(100, 130);
  const view = await mount(list({ messages: recent, loadOlder }));
  await page.scrollTo(0);
  loadOlder.mockClear();
  // The page only held replies, which show in their thread.
  await view.render(list({ messages: recent, loadOlder, loading: true }));
  const reply = { ...message(50), inReplyTo: message(100).id };
  await view.render(list({ messages: [reply, ...recent], loadOlder }));
  expect(loadOlder).toHaveBeenCalledTimes(1);
  // A failed read leaves the messages as they were.
  const same = [reply, ...recent];
  await view.render(list({ messages: same, loadOlder, loading: true }));
  loadOlder.mockClear();
  await page.wheelUp();
  expect(loadOlder).not.toHaveBeenCalled();
  await view.render(list({ messages: same, loadOlder }));
  await page.wheelUp();
  loadOlder.mockClear();
  await view.render(list({ messages: same, loadOlder, loading: true }));
  await view.render(list({ messages: same, loadOlder }));
  expect(loadOlder).not.toHaveBeenCalled();
  // The reader can still ask: there is no more list to scroll, only the wheel.
  await page.wheelUp();
  expect(loadOlder).toHaveBeenCalledTimes(1);
  await view.render(list({ messages: same, loadOlder, hasOlder: false }));
  await page.wheelUp();
  expect(loadOlder).toHaveBeenCalledTimes(1);
});

it("leaves the reader where they are when queued messages are delivered or another tab sends", async () => {
  const messages = range(0, 60);
  const queued = [outgoing(61), outgoing(62)];
  const view = await mount(list({ messages }));
  await page.scrollTo(500);
  // Their own message, written here: shown.
  await view.render(list({ messages, outgoing: queued }));
  expect(page.atEnd()).toBe(true);
  await page.scrollTo(500);
  const place = page.reading();
  const delivered = queued.map((item) => ({
    ...item,
    id: item.id.replace(ROOM, `${ROOM}members/me/`),
    status: undefined,
    queueId: "q",
  }));
  await view.render(list({ messages, outgoing: delivered }));
  expect(page.reading()).toEqual(place);
  await view.render(list({ messages, outgoing: [...delivered, outgoing(63, "other-tab")] }));
  expect(page.reading()).toEqual(place);
  // The next one written here is shown again.
  await view.render(list({ messages, outgoing: [...delivered, outgoing(64)] }));
  expect(page.atEnd()).toBe(true);
});

it("keeps the place at one's own message when it is filed under its new address", async () => {
  const messages = range(0, 40);
  const mine = outgoing(20, "q");
  const rest = messages.filter(({ content }) => content !== "msg 20");
  const view = await mount(list({ messages: rest, outgoing: [mine] }));
  await page.scrollTo(20 * ROW + 10);
  expect(page.reading()).toEqual(["msg 20", -10]);
  await view.render(list({ messages: [...range(-5, 0), ...rest, message(20, ME)] }));
  expect(page.reading()).toEqual(["msg 20", -10]);
});

it("does not undo a scroll the page has yet to hear of", async () => {
  const messages = range(0, 60);
  const view = await mount(list({ messages }));
  await page.scrollTo(1000);
  await page.scrollTo(700, false);
  await view.render(list({ messages: [...range(-10, 0), ...messages] }));
  expect(page.reading()).toEqual(["msg 14", 0]);
});

it("opens at the New messages line when what is new does not fit, and says how much there is", async () => {
  const messages = range(0, 60);
  const seen = vi.fn();
  const at = (n: number) => START + n * 60_000;
  const view = await mount(list({ messages, onRendered: seen }));
  // Where the reader had got to is known a moment later.
  await view.render(list({ messages, onRendered: seen, lastRead: at(29) }));
  expect(document.querySelector(".chat-unread-line")?.getBoundingClientRect().top).toBe(0);
  expect(page.reading()[0]).toBe("msg 30");
  expect(jump()?.textContent).toMatch(/^2\d new messages$/);
  // Only what has come into view counts as read.
  expect(seen).toHaveBeenLastCalledWith(at(37));
  await page.scrollTo(40 * ROW);
  expect(seen).toHaveBeenLastCalledWith(at(47));
  expect(jump()?.textContent).toBe("12 new messages");
  await click(jump() as Element);
  await act(() => {});
  expect(page.atEnd()).toBe(true);
  expect(jump()).toBeNull();
  await page.scrollTo(100_000);
  expect(seen).toHaveBeenLastCalledWith(at(59));
});

it("starts the New messages line after what the reader wrote themselves", async () => {
  // Written on another device: nothing here says how far the reader had got.
  const messages = [...range(0, 20), message(20, ME), ...range(21, 60)];
  await mount(list({ messages, lastRead: null }));
  expect(page.reading()[0]).toBe("msg 21");
  expect(document.querySelector(".chat-unread-line")).not.toBeNull();
});

it("opens a long history at its New messages line too", async () => {
  await mount(list({ messages: range(0, 320), lastRead: START + 99 * 60_000 }));
  expect(page.reading()[0]).toBe("msg 100");
});

it("opens at the latest message when everything new fits, or nothing is new", async () => {
  const messages = range(0, 60);
  const fits = await mount(list({ messages, lastRead: START + 56 * 60_000 }));
  expect(page.atEnd()).toBe(true);
  expect(document.querySelector(".chat-unread-line")).not.toBeNull();
  expect(jump()).toBeNull();
  await fits.unmount();
  const view = await mount(list({ messages, lastRead: START + 59 * 60_000 }));
  expect(page.atEnd()).toBe(true);
  // What arrives while following the conversation is followed too.
  await view.render(list({ messages: range(0, 90), lastRead: START + 59 * 60_000 }));
  expect(page.atEnd()).toBe(true);
});

it("counts replies in a thread as read once the latest message is in view", async () => {
  const messages = range(0, 60);
  const reply = { ...message(70), inReplyTo: message(59).id };
  const seen = vi.fn();
  await mount(list({ messages: [...messages, reply], onRendered: seen }));
  expect(seen).toHaveBeenLastCalledWith(START + 70 * 60_000);
});

it("fills the screen when a room opens with little to show, and reads ahead of the reader", async () => {
  const loadOlder = vi.fn();
  // Fewer messages than fit: earlier ones follow without being asked for.
  const view = await mount(list({ messages: range(100, 103), loadOlder }));
  expect(loadOlder).toHaveBeenCalledTimes(1);
  await view.render(list({ messages: range(100, 103), loadOlder, loading: true }));
  await view.render(list({ messages: range(60, 103), loadOlder }));
  expect(loadOlder).toHaveBeenCalledTimes(1);
  // The latest message stays in view.
  expect(page.atEnd()).toBe(true);
  // Within a screen of the top, before the reader has to stop there.
  await page.scrollTo(25 * ROW);
  expect(loadOlder).toHaveBeenCalledTimes(1);
  await page.scrollTo(4 * ROW);
  expect(loadOlder).toHaveBeenCalledTimes(2);
});

it("stops filling after a few pages, and when a page can't be read", async () => {
  const loadOlder = vi.fn();
  const view = await mount(list({ messages: range(50, 51), loadOlder }));
  for (let page = 1; page < 9; page += 1) {
    await view.render(list({ messages: range(50 - page, 51), loadOlder, loading: true }));
    await view.render(list({ messages: range(50 - page, 51), loadOlder }));
  }
  expect(loadOlder).toHaveBeenCalledTimes(4);
  await view.unmount();
  loadOlder.mockClear();
  const same = range(50, 51);
  const other = await mount(list({ messages: same, loadOlder }));
  await other.render(list({ messages: same, loadOlder, loading: true }));
  await other.render(list({ messages: same, loadOlder }));
  await other.render(list({ messages: same, loadOlder, outgoing: [] }));
  expect(loadOlder).toHaveBeenCalledTimes(1);
});

it("doesn't call an empty page the beginning while there is more to read", async () => {
  const view = await mount(list({ messages: [] }));
  expect(view.host.textContent).not.toContain("This is the beginning");
  await view.render(list({ messages: [], hasOlder: false }));
  expect(view.host.textContent).toContain("This is the beginning of your conversation");
});
