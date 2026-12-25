// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ChatClient,
  type Message,
  type Room,
  TYPING_AGAIN_MS,
  TYPING_LOOK_MS,
  TYPING_QUIET_MS,
  Typing,
} from "../src/apps/chat/lib/client";
import {
  buildTyping,
  changeTyping,
  deleteTyping,
  loadTyping,
  memberContainer,
  NS,
  nextTyping,
  parseChat,
  parseChatSettings,
  readTyping,
  saveTyping,
  sharesTyping,
  TYPING_FOR_MS,
  typingUrl,
} from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, mount } from "./drive-ui-dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "loading" }),
}));
const { Composer } = await import("../src/apps/chat/components/composer");
const { ChatProvider, useChat, useReadPreferences } = await import(
  "../src/apps/chat/state/chat-context"
);
const { useTyping } = await import("../src/apps/chat/state/typing");
const { TypingNow, TypingSwitch } = await import("../src/apps/chat/components/typing");

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/profile#me";
const CAROL = "https://carol.example/profile#me";
type Fetch = typeof globalThis.fetch;
let pod: ReturnType<typeof createDemoPod>;
let log: string[];
let fault: ((url: string, method: string) => Response | Promise<Response> | undefined) | undefined;
let fetch: Fetch;
let me: ChatClient;
let bob: ChatClient;
let room: Room;
beforeEach(async () => {
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  localStorage.clear();
  pod = createDemoPod({ root: ROOT });
  log = [];
  fault = undefined;
  fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    if (String(input).endsWith("typing.ttl")) log.push(method);
    return (await fault?.(String(input), method)) ?? pod.fetch(input, init);
  };
  me = new ChatClient(fetch, ROOT, ME, fetch, "Alice", false);
  bob = new ChatClient(fetch, ROOT, BOB, fetch, "Bob", false);
  for (const client of [me, bob]) await client.preferences.read();
  room = await me.createRoom({ name: "Garden", members: [BOB, CAROL] });
  await me.room(room.url);
  await bob.room(room.url);
});
afterEach(() => {
  for (const client of [me, bob]) client.typing.withdraw();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const folder = async (owner: string) => ({ url: await memberContainer(room.url, owner), owner });
/** Lets requests end while the clock stands still. */
const rest = () => vi.advanceTimersByTimeAsync(0);
const settled = async () => {
  for (let turn = 0; turn < 40; turn++) await rest();
};

it("keeps one activity in the writer's own folder, and believes nobody else's", async () => {
  const own = await folder(BOB);
  const since = new Date("2026-12-24T10:00:00Z");
  const now = new Date("2026-12-24T10:00:08Z");
  const dataset = await buildTyping(room.url, own.url, BOB, since, now);
  const end = now.getTime() + TYPING_FOR_MS;
  expect([...dataset].map(({ predicate, object }) => [predicate.value, object.value])).toEqual([
    [`${NS.RDF}type`, `${NS.AS}Create`],
    [`${NS.AS}actor`, BOB],
    [`${NS.AS}target`, `${room.url}index.ttl#it`],
    [`${NS.AS}startTime`, since.toISOString()],
    [`${NS.AS}endTime`, new Date(end).toISOString()],
  ]);
  expect(readTyping(room.url, own, dataset)).toBe(end);
  expect(readTyping(room.url, { ...own, owner: CAROL }, dataset)).toBeUndefined();
  expect(readTyping(`${ROOT}chat/rooms/other/`, own, dataset)).toBeUndefined();
  const loose = await parseChat(
    `<#it> a <${NS.AS}Create>; <${NS.AS}actor> <${BOB}>; <${NS.AS}target> <${room.url}index.ttl#it>.`,
    typingUrl(own.url),
  );
  expect(readTyping(room.url, own, loose)).toBeUndefined();
  await expect(buildTyping(room.url, own.url, CAROL, since, now)).rejects.toMatchObject({
    code: "not-author",
  });
});

it("counts a changed note from now, whatever the writer's clock says", () => {
  const now = 1_000_000;
  // Left there long ago, or for much later: the first look believes neither.
  expect(nextTyping(undefined, now - 1, now).until).toBe(0);
  expect(nextTyping(undefined, now + 3_600_000, now).until).toBe(0);
  expect(nextTyping(undefined, now + 5000, now).until).toBe(now + 5000);
  expect(nextTyping(undefined, now + 50_000, now).until).toBe(now + TYPING_FOR_MS);
  const none = nextTyping(undefined, undefined, now);
  expect(none).toEqual({ end: undefined, until: 0 });
  // An hour behind, and writing all the same.
  const slow = nextTyping(none, now - 3_600_000, now);
  expect(slow.until).toBe(now + TYPING_FOR_MS);
  expect(nextTyping(slow, now - 3_600_000, now + 9000)).toBe(slow);
});

it("tells no note from no answer", async () => {
  const own = await folder(BOB);
  expect(await loadTyping(fetch, room.url, own)).toBeUndefined();
  await saveTyping(fetch, room.url, own, new Date());
  await saveTyping(fetch, room.url, own, new Date());
  expect(await loadTyping(fetch, room.url, own)).toBeGreaterThan(Date.now());
  await deleteTyping(fetch, room.url, own);
  await deleteTyping(fetch, room.url, own);
  expect(pod.has(typingUrl(own.url))).toBe(false);
  const answers = (answer: () => Response | Promise<Response>) =>
    loadTyping(async () => answer(), room.url, own);
  expect(await answers(() => new Response(null, { status: 403 }))).toBeUndefined();
  expect(
    await answers(() => new Response("no", { headers: { "content-type": "text/turtle" } })),
  ).toBeUndefined();
  await expect(answers(() => new Response(null, { status: 503 }))).rejects.toThrow();
  await expect(answers(() => Promise.reject(new TypeError("offline")))).rejects.toThrow();
});

it("says so while somebody writes, and takes it back when they stop, send or leave", async () => {
  vi.useFakeTimers();
  const file = typingUrl((await folder(BOB)).url);
  bob.typing.typed(room.url);
  bob.typing.typed(room.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  expect(log).toEqual(["PUT"]);
  // One more every eight seconds, however many keys.
  for (let second = 0; second < 17; second++) {
    await vi.advanceTimersByTimeAsync(1000);
    bob.typing.typed(room.url);
  }
  await settled();
  expect(log).toEqual(["PUT", "PUT", "PUT"]);
  expect(TYPING_AGAIN_MS + TYPING_LOOK_MS).toBeLessThan(TYPING_FOR_MS);
  await vi.advanceTimersByTimeAsync(TYPING_QUIET_MS);
  await settled();
  expect(pod.has(file)).toBe(false);
  expect(log.at(-1)).toBe("DELETE");
  log.length = 0;
  bob.typing.stopped(room.url);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(log).toEqual([]);
});

it("deletes the note after the write under way, and writes none that is no longer true", async () => {
  vi.useFakeTimers();
  const file = typingUrl((await folder(BOB)).url);
  let go = () => {};
  fault = (_, method) =>
    method === "PUT"
      ? new Promise<undefined>((resolve) => {
          go = () => resolve(undefined);
        }).then(() => pod.fetch(file, { method: "HEAD" }))
      : undefined;
  bob.typing.typed(room.url);
  await vi.waitFor(() => expect(log).toEqual(["PUT"]));
  bob.typing.stopped(room.url);
  bob.typing.typed(room.url);
  bob.typing.stopped(room.url);
  await settled();
  expect(log).toEqual(["PUT"]);
  fault = undefined;
  go();
  await vi.waitFor(() => expect(log).toEqual(["PUT", "DELETE"]));
  log.length = 0;
  // Sent before anything was said: nothing to say.
  bob.typing.typed(room.url);
  bob.typing.stopped(room.url);
  await settled();
  expect(log.filter((method) => method === "PUT")).toEqual([]);
});

it("does not ask a pod again that refuses, but does after one that failed", async () => {
  vi.useFakeTimers();
  let status = 503;
  fault = (url, method) =>
    url.endsWith("typing.ttl") && method === "PUT" ? new Response(null, { status }) : undefined;
  const key = async () => {
    bob.typing.typed(room.url);
    await settled();
    bob.typing.stopped(room.url);
    await settled();
  };
  await key();
  status = 403;
  log.length = 0;
  await key();
  await key();
  expect(log.filter((method) => method === "PUT")).toHaveLength(1);
});

it("shows who writes, until they stop, their message is there, or they fall silent", async () => {
  vi.useFakeTimers();
  const { typing } = me;
  const heard = vi.fn();
  const stop = typing.subscribe(heard);
  const look = (people = [BOB, CAROL], now = true) => typing.refresh(room.url, people, now);
  expect(await look()).toBe(false);
  expect(typing.of(room.url)).toEqual([]);
  expect(heard).not.toHaveBeenCalled();
  const writes = async (owner: string) => {
    await vi.advanceTimersByTimeAsync(5);
    await saveTyping(pod.fetch, room.url, await folder(owner), new Date());
  };
  await writes(BOB);
  // Looked at a moment ago: that will do, unless the pod has just said something.
  log.length = 0;
  expect(await look([BOB], false)).toBe(false);
  expect(log).toEqual([]);
  // Only those asked about, and one look at a time.
  expect(await Promise.all([look([BOB]), look([BOB])])).toEqual([true, false]);
  expect(log).toEqual(["GET"]);
  expect(typing.of(room.url)).toEqual([BOB]);
  await writes(CAROL);
  await look();
  expect(typing.of(room.url)).toEqual([BOB, CAROL]);
  typing.heard(room.url, BOB);
  expect(typing.of(room.url)).toEqual([CAROL]);
  const calls = heard.mock.calls.length;
  typing.heard(room.url, BOB);
  typing.heard(room.url, ME);
  typing.heard(`${ROOT}chat/rooms/other/`, BOB);
  expect(heard).toHaveBeenCalledTimes(calls);
  // A pod that does not answer changes nothing; the note lapses by itself.
  fault = () => new Response(null, { status: 503 });
  await vi.advanceTimersByTimeAsync(TYPING_LOOK_MS);
  expect(await look(undefined, false)).toBe(true);
  fault = undefined;
  await vi.advanceTimersByTimeAsync(TYPING_FOR_MS);
  expect(typing.of(room.url)).toEqual([]);
  // The same note again is no news.
  expect(await look()).toBe(false);
  await writes(CAROL);
  expect(await look()).toBe(true);
  await deleteTyping(pod.fetch, room.url, await folder(CAROL));
  expect(await look()).toBe(false);
  // Nobody to ask about, somebody blocked, or a room that can't be reached.
  log.length = 0;
  expect(await look([])).toBe(false);
  me.setBlocked(new Set([BOB]));
  expect(await look([BOB])).toBe(false);
  expect(log).toEqual([]);
  stop();
});

it("keeps to the person's setting, both ways, and tells a blocked person nothing", async () => {
  vi.useFakeTimers();
  const settings = parseChatSettings({ alerts: true, typing: false, rooms: [] });
  expect(settings).toEqual({ alerts: true, typing: false, rooms: [] });
  expect([sharesTyping(settings), sharesTyping(changeTyping(settings, true))]).toEqual([
    false,
    true,
  ]);
  expect(changeTyping(changeTyping(settings, true), false)).toEqual(settings);
  let on: boolean | undefined = true;
  let blocked = false;
  let closed = false;
  let during = () => {};
  let known: Room | undefined = await me.room(room.url);
  const typing = new Typing({
    webId: ME,
    knownRoom: () => known,
    reach: () => {
      if (closed) throw new Error("closed");
      return { fetch, map: (items, work) => Promise.all([...items].map(work)) };
    },
    sharing: () => on,
    isBlocked: () => false,
    withBlocked: async () => {
      during();
      return blocked;
    },
  });
  const file = typingUrl((await folder(ME)).url);
  await saveTyping(pod.fetch, room.url, await folder(BOB), new Date());
  expect(await typing.refresh(room.url, [BOB])).toBe(true);
  closed = true;
  expect(await typing.refresh(room.url, [BOB], true)).toBe(true);
  closed = false;
  typing.typed(room.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  on = false;
  typing.withdraw();
  expect(typing.of(room.url)).toEqual([]);
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
  log.length = 0;
  typing.typed(room.url);
  expect(await typing.refresh(room.url, [BOB])).toBe(false);
  await settled();
  expect(log).toEqual([]);
  // Switched off while a look was under way, or on another device.
  on = true;
  fault = () => {
    on = false;
    return undefined;
  };
  expect(await typing.refresh(room.url, [BOB], true)).toBe(false);
  fault = undefined;
  on = true;
  expect(await typing.refresh(room.url, [BOB], true)).toBe(true);
  on = false;
  expect(await typing.refresh(room.url, [BOB], true)).toBe(false);
  expect(typing.of(room.url)).toEqual([]);
  on = true;
  log.length = 0;
  blocked = true;
  typing.typed(room.url);
  await settled();
  typing.stopped(room.url);
  // Stopped while the list of blocked people was read.
  blocked = false;
  during = () => typing.stopped(room.url);
  typing.typed(room.url);
  await settled();
  during = () => {};
  // A room that is no longer known, or one too large for it.
  typing.typed(room.url);
  known = undefined;
  await settled();
  typing.stopped(room.url);
  known = {
    ...room,
    memberContainers: Array.from({ length: 34 }, (_, index) => ({
      url: `${room.url}members/${index}/`,
      owner: index ? `https://p${index}.example/#me` : ME,
    })),
  };
  log.length = 0;
  typing.typed(room.url);
  await settled();
  expect(log).toEqual([]);
});

it("does nothing in a demo pod", async () => {
  const demo = new ChatClient(fetch, ROOT, ME, fetch, "Alice", false, undefined, "demo");
  await demo.preferences.read();
  await demo.room(room.url);
  log.length = 0;
  demo.typing.typed(room.url);
  expect(await demo.typing.refresh(room.url, [BOB])).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(log).toEqual([]);
});

it("shows it above the message field, by name, and lets the person switch it off", async () => {
  const session = {
    mode: "solid",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch,
  } as unknown as ChatSession;
  let client = me;
  let messages: Message[] | undefined;
  let say: (writing: boolean) => void = () => {};
  function View() {
    useReadPreferences();
    ({ client } = useChat());
    const { people, onTyping } = useTyping(room.url, messages);
    say = onTyping;
    return h("div", {}, h(TypingNow, { people }), h(TypingSwitch));
  }
  const tree = () => h(ChatProvider, { session, children: h(View) });
  const view = await mount(tree());
  const { host } = view;
  const toggle = () => host.querySelector('[role="switch"]') as HTMLElement;
  await vi.waitFor(() => expect(toggle()?.getAttribute("aria-checked")).toBe("true"));
  await client.room(room.url);
  const line = () => host.querySelector(".chat-typing-who")?.textContent;
  expect(line()).toBeUndefined();
  const writes = async (...owners: string[]) => {
    await new Promise((resolve) => setTimeout(resolve, 3));
    for (const owner of owners)
      await saveTyping(pod.fetch, room.url, await folder(owner), new Date());
    await act(async () => void (await client.typing.refresh(room.url, [BOB, CAROL], true)));
  };
  await writes(BOB);
  expect(line()).toMatch(/ is typing…$/);
  await writes(CAROL);
  expect(line()).toMatch(/ and .* are typing…$/);
  const message = (author: string | undefined, id: string) => ({ author, id }) as Message;
  messages = [message(undefined, "0"), message(BOB, "1")];
  await view.render(tree());
  expect(line()).toMatch(/ are typing…$/);
  messages = [...messages, message(BOB, "2")];
  await view.render(tree());
  expect(line()).toMatch(/ is typing…$/);
  const file = typingUrl((await folder(ME)).url);
  await act(() => say(true));
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  await act(() => void window.dispatchEvent(new Event("pagehide")));
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
  await act(() => say(true));
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  await act(() => say(false));
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
  expect(host.textContent).toContain("People see when you're writing to them");
  await click(toggle());
  await vi.waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("false"));
  expect(host.textContent).toContain("Nobody sees when you're writing");
  expect(line()).toBeUndefined();
  // Not saved: it stays as it was.
  fault = (_, method) => (method === "GET" ? undefined : new Response(null, { status: 500 }));
  await click(toggle());
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(toggle().getAttribute("aria-checked")).toBe("false");
});

it("names no more than two", async () => {
  const session = { mode: "demo", webId: ME, storageUrl: ROOT, fetch, reset: async () => {} };
  const { host } = await mount(
    h(ChatProvider, {
      session: session as unknown as ChatSession,
      children: h(TypingNow, { people: [BOB, CAROL, "https://dan.example/#me"] }),
    }),
  );
  expect(host.textContent).toBe("Several people are typing…");
});

it("hears from the message field: words, none any more, and sent; an edit is no new message", async () => {
  const session = { mode: "demo", webId: ME, storageUrl: ROOT, fetch, reset: async () => {} };
  const onTyping = vi.fn();
  const send = vi.fn();
  const tree = (editing?: Message) =>
    h(ChatProvider, {
      session: session as unknown as ChatSession,
      children: h(Composer, {
        url: room.url,
        send,
        editing,
        onEdit: () => {},
        lastOwn: undefined,
        onTyping,
      }),
    });
  const view = await mount(tree());
  const field = view.host.querySelector("textarea") as HTMLTextAreaElement;
  const write = (text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(
        field,
        text,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await write("He");
  await write("  ");
  await write("Hello");
  await click(view.host.querySelector('[aria-label="Send message"]') as HTMLElement);
  expect(send).toHaveBeenCalledWith("Hello");
  expect(onTyping.mock.calls).toEqual([[true], [false], [true], [false]]);
  await view.render(tree({ id: `${room.url}m#1`, content: "Hello" } as Message));
  await write("Hello again");
  expect(onTyping).toHaveBeenCalledTimes(4);
});
