// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { DataFactory } from "n3";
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
  ChatNode,
  changeTyping,
  deleteChat,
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
  WHATEVER_IS_THERE,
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
let fault:
  | ((url: string, method: string) => Response | Promise<Response | undefined> | undefined)
  | undefined;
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
  const recent = { ...none, readAt: now };
  expect(nextTyping(recent, now - 1, now + TYPING_FOR_MS - 1).until).toBe(
    now + 2 * TYPING_FOR_MS - 1,
  );
  expect(nextTyping(recent, now - 1, now + TYPING_FOR_MS).until).toBe(0);
  const expires = now + TYPING_FOR_MS + 1_000;
  expect(nextTyping(recent, expires, now + TYPING_FOR_MS).until).toBe(expires);
  const heard = { end: expires, until: 0, readAt: now };
  expect(nextTyping(heard, expires, now + TYPING_FOR_MS)).toBe(heard);
});

it("tells no note from no answer", async () => {
  const own = await folder(BOB);
  expect(await loadTyping(fetch, room.url, own)).toBeUndefined();
  await saveTyping(fetch, room.url, own, new Date());
  const tag = await saveTyping(fetch, room.url, own, new Date());
  expect(tag).toMatch(/^"demo-/);
  expect(await loadTyping(fetch, room.url, own)).toBeGreaterThan(Date.now());
  await deleteTyping(fetch, room.url, own, tag);
  await deleteTyping(fetch, room.url, own);
  expect(pod.has(typingUrl(own.url))).toBe(false);
  await expect(deleteTyping(fetch, room.url, own, tag)).rejects.toMatchObject({ status: 412 });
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

it("shows only the member whose note was renewed after the first 14 seconds", async () => {
  vi.useFakeTimers();
  // Carol's pod keeps the initial note but receives no renewals. Bob keeps typing.
  await saveTyping(pod.fetch, room.url, await folder(CAROL), new Date());
  bob.typing.typed(room.url);
  await settled();
  const read = async () => {
    await me.typing.refresh(room.url, [BOB, CAROL], true);
    return me.typing.of(room.url);
  };
  expect(await read()).toEqual([BOB, CAROL]);
  for (let second = 1; second <= 16; second++) {
    await vi.advanceTimersByTimeAsync(1_000);
    bob.typing.typed(room.url);
    if (second % 3 === 0) await read();
    if (second === 8) expect(me.typing.of(room.url)).toEqual([BOB, CAROL]);
  }
  expect(await read()).toEqual([BOB]);
  bob.typing.stopped(room.url);
  await settled();
  expect(await read()).toEqual([]);
});

it("deletes the note after the write under way, and writes none that is no longer true", async () => {
  vi.useFakeTimers();
  const file = typingUrl((await folder(BOB)).url);
  let go = () => {};
  fault = (_, method) =>
    method === "PUT"
      ? new Promise<undefined>((resolve) => {
          go = () => resolve(undefined);
        })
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
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
  log.length = 0;
  // Sent before anything was said: nothing to say.
  bob.typing.typed(room.url);
  bob.typing.stopped(room.url);
  await settled();
  expect(log.filter((method) => method === "PUT")).toEqual([]);
});

it.each([
  "failed",
  "offline",
  "missing",
  "weak",
])("leaves a second tab's typing note alone when the PUT is unconfirmed (%s)", async (problem) => {
  vi.useFakeTimers();
  const own = await folder(BOB);
  await saveTyping(pod.fetch, room.url, own, new Date());
  fault = (_, method) => {
    if (method !== "PUT") return;
    if (problem === "failed") return new Response(null, { status: 503 });
    if (problem === "offline") throw new TypeError("offline");
    return new Response(null, {
      status: 204,
      headers: problem === "weak" ? { etag: 'W/"1"' } : {},
    });
  };
  bob.typing.typed(room.url);
  await settled();
  bob.typing.stopped(room.url);
  await settled();
  expect(log).toEqual(["PUT"]);
  expect(pod.has(typingUrl(own.url))).toBe(true);
});

it("never sends an unconditional typing deletion, even when called directly", async () => {
  const own = await folder(BOB);
  await saveTyping(pod.fetch, room.url, own, new Date());
  // The condition used to replace our typing note is never permission to delete one.
  await expect(
    deleteChat(fetch, room.url, { url: typingUrl(own.url), etag: WHATEVER_IS_THERE }),
  ).rejects.toMatchObject({ code: "missing-etag" });
  for (const tag of [undefined, null, "*", 'W/"weak"', "invalid"])
    await deleteTyping(fetch, room.url, own, tag);
  expect(log).toEqual([]);
  expect(pod.has(typingUrl(own.url))).toBe(true);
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

it("checks expiry again after an hour without reading this person's note", async () => {
  vi.useFakeTimers();
  const look = () => me.typing.refresh(room.url, [BOB], true);
  expect(await look()).toBe(false);
  await saveTyping(pod.fetch, room.url, await folder(BOB), new Date());
  await vi.advanceTimersByTimeAsync(3_600_000);
  // Neither another member's successful read nor a failed look at Bob refreshes his note.
  await me.typing.refresh(room.url, [CAROL], true);
  fault = () => new Response(null, { status: 503 });
  expect(await look()).toBe(false);
  fault = undefined;
  expect(await look()).toBe(false);
  expect(me.typing.of(room.url)).toEqual([]);
  await saveTyping(pod.fetch, room.url, await folder(BOB), new Date());
  expect(await look()).toBe(true);
  expect(me.typing.of(room.url)).toEqual([BOB]);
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
    return saveTyping(pod.fetch, room.url, await folder(owner), new Date());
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
  const tag = await writes(CAROL);
  expect(await look()).toBe(true);
  await deleteTyping(pod.fetch, room.url, await folder(CAROL), tag);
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

it("rejects ambiguous, wrongly targeted and ill-timed notes and never accesses a substitute folder", async () => {
  const own = await folder(BOB);
  const wrong = { ...own, owner: CAROL };
  const now = new Date();
  const future = new Date(+now + 60_000);
  const record = `${typingUrl(own.url)}#it`;
  for (const change of [
    (note: ChatNode) => note.types.add(`${NS.AS}Like`),
    (note: ChatNode) => note.refs(`${NS.AS}actor`).add(CAROL),
    (note: ChatNode) => note.refs(`${NS.AS}target`).add(CAROL),
    (note: ChatNode) => note.setIri(`${NS.AS}attributedTo`, CAROL),
    (note: ChatNode) => note.setIri(`${NS.FOAF}maker`, CAROL),
    (note: ChatNode) => note.setText(`${NS.AS}startTime`, undefined),
    (note: ChatNode) => note.setText(`${NS.AS}endTime`, undefined),
    (note: ChatNode) => note.setDate(`${NS.AS}startTime`, future),
    (note: ChatNode) => note.refs(`${NS.AS}endTime`).add(ME),
  ]) {
    const dataset = await buildTyping(room.url, own.url, BOB, now, now);
    change(new ChatNode(record, dataset, DataFactory));
    expect(readTyping(room.url, own, dataset)).toBeUndefined();
  }
  await expect(buildTyping(room.url, own.url, BOB, future, now)).rejects.toThrow("invalid-input");
  expect(await loadTyping(fetch, room.url, wrong)).toBeUndefined();
  await expect(deleteTyping(fetch, room.url, wrong)).rejects.toThrow("not-author");
  await expect(saveTyping(fetch, room.url, wrong, now)).rejects.toThrow("not-author");
  expect(log).toEqual([]);
});

it("a stranger cannot announce or read typing even on a permissive pod", async () => {
  const requests = vi.fn(fetch);
  const stranger = new ChatClient(requests, ROOT, "https://unknown.example/#me");
  await stranger.preferences.read();
  const redacted = await stranger.room(room.url);
  expect(redacted).toMatchObject({
    name: "You don't have access",
    members: [],
    memberContainers: [],
  });
  requests.mockClear();
  await saveTyping(pod.fetch, room.url, await folder(BOB), new Date());
  expect(stranger.typing.canRead(room.url, BOB)).toBe(false);
  stranger.typing.typed(room.url);
  expect(await stranger.typing.refresh(room.url, [BOB])).toBe(false);
  expect(stranger.typing.of(room.url)).toEqual([]);
  expect(await stranger.news(room.url, { days: [new Date()] })).toBe(false);
  // Even with the descriptor to hand, neither the open room nor its list may poll anyone.
  vi.spyOn(stranger, "knownRoom").mockReturnValue(room);
  expect(await stranger.news(room.url, { days: [new Date()] })).toBe(false);
  expect(await stranger.newsElsewhere([room.url], 10)).toBe(false);
  expect(await stranger.typing.refresh(room.url, [BOB], true)).toBe(false);
  expect(requests).not.toHaveBeenCalled();
  expect(log).toEqual([]);
});

it("keeps an older tab's deletion from wiping a newer typing note and carries it over pagehide", async () => {
  const file = typingUrl((await folder(BOB)).url);
  const requests = vi.fn(fetch);
  const other = new ChatClient(requests, ROOT, BOB, requests, "Bob", false);
  await other.preferences.read();
  await other.room(room.url);
  other.typing.typed(room.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  bob.typing.typed(room.url);
  await vi.waitFor(() => expect(log).toEqual(["PUT", "PUT"]));
  other.typing.stopped(room.url);
  await vi.waitFor(() => expect(log.at(-1)).toBe("DELETE"));
  const deletion = requests.mock.calls.find(([, init]) => init?.method === "DELETE")?.[1];
  expect(new Headers(deletion?.headers).get("if-match")).toMatch(/^"demo-/);
  expect(deletion?.keepalive).toBe(true);
  expect(pod.has(file)).toBe(true);
  bob.typing.stopped(room.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
  other.typing.typed(room.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  other.typing.withdraw();
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
});

it("bounds repeated starts, cancels a delayed start, and stops after a refusal without timers or deletes", async () => {
  vi.useFakeTimers();
  for (let turn = 0; turn < 12; turn++) {
    bob.typing.typed(room.url);
    await rest();
    bob.typing.stopped(room.url);
    await rest();
  }
  await settled();
  expect(log).toEqual(["PUT", "DELETE", "PUT", "DELETE"]);
  await vi.advanceTimersByTimeAsync(TYPING_LOOK_MS);
  expect(log).toHaveLength(4);
  // The budget recovers, but a key after a burst has to wait.
  bob.typing.typed(room.url);
  await settled();
  bob.typing.stopped(room.url);
  await settled();
  bob.typing.typed(room.url);
  await settled();
  expect(log).toHaveLength(6);
  await vi.advanceTimersByTimeAsync(TYPING_LOOK_MS);
  await settled();
  expect(log.at(-1)).toBe("PUT");
  bob.typing.stopped(room.url);
  await settled();
  log.length = 0;
  fault = (url) => (url.endsWith("/typing.ttl") ? new Response(null, { status: 403 }) : undefined);
  me.typing.typed(room.url);
  await settled();
  for (let turn = 0; turn < 30; turn++) {
    me.typing.typed(room.url);
    await vi.advanceTimersByTimeAsync(1_000);
  }
  me.typing.stopped(room.url);
  await settled();
  expect(log).toEqual(["PUT"]);
});

it("drops an outstanding read on withdrawal and removes a blocked person's mark immediately", async () => {
  const own = await folder(BOB);
  const note = typingUrl(own.url);
  await saveTyping(pod.fetch, room.url, own, new Date());
  let finish = () => {};
  fault = (url) =>
    url === note
      ? new Promise<Response>((resolve) => {
          finish = () => resolve(pod.fetch(note));
        })
      : undefined;
  const late = me.typing.refresh(room.url, [BOB]);
  await vi.waitFor(() => expect(log).toEqual(["GET"]));
  me.typing.withdraw();
  finish();
  expect(await late).toBe(false);
  expect(me.typing.of(room.url)).toEqual([]);
  fault = undefined;
  expect(await me.typing.refresh(room.url, [BOB])).toBe(true);
  expect(me.typing.canRead(room.url, BOB)).toBe(true);
  me.typing.typed(room.url);
  me.setBlocked(new Set([BOB]));
  expect(me.typing.of(room.url)).toEqual([]);
  expect(me.typing.canRead(room.url, BOB)).toBe(false);
  me.typing.stopped(room.url);
});

it("takes back a direct conversation's note as soon as that person is blocked", async () => {
  const direct = await me.createDirect(BOB);
  await me.room(direct.url);
  const file = typingUrl(await memberContainer(direct.url, ME));
  me.typing.typed(direct.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  me.setBlocked(new Set([BOB]));
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
});

it("does not show a stale typing response after the author's message has already arrived", async () => {
  const note = await folder(BOB);
  await saveTyping(pod.fetch, room.url, note, new Date());
  await saveTyping(pod.fetch, room.url, await folder(CAROL), new Date());
  expect(me.typing.canRead(room.url, ME)).toBe(false);
  expect(me.typing.canRead(room.url, "https://stranger.example/#me")).toBe(false);
  fault = (url) => {
    if (url === typingUrl(note.url)) me.typing.heard(room.url, BOB);
    return undefined;
  };
  expect(await me.typing.refresh(room.url, [BOB, CAROL])).toBe(true);
  expect(me.typing.of(room.url)).toEqual([CAROL]);
  fault = undefined;
  await me.typing.refresh(room.url, [BOB, CAROL], true);
  expect(me.typing.of(room.url)).toEqual([CAROL]);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 1000);
  await saveTyping(pod.fetch, room.url, note, new Date());
  await me.typing.refresh(room.url, [BOB, CAROL], true);
  expect(me.typing.of(room.url)).toContain(BOB);
  fault = () => new Response(null, { status: 403 });
  await expect(me.room(room.url)).rejects.toMatchObject({ status: 403 });
  expect(me.typing.of(room.url)).toEqual([]);
  expect(me.typing.canRead(room.url, BOB)).toBe(false);
});

it("forgets the previous membership if the room description has disappeared", async () => {
  await saveTyping(pod.fetch, room.url, await folder(BOB), new Date());
  expect(await me.typing.refresh(room.url, [BOB])).toBe(true);
  fault = (url) =>
    url.endsWith("/index.ttl")
      ? new Response("", { headers: { "Content-Type": "text/turtle" } })
      : undefined;
  await expect(me.room(room.url)).rejects.toMatchObject({ code: "invalid-input" });
  expect(me.knownRoom(room.url)).toBeUndefined();
  expect(me.typing.of(room.url)).toEqual([]);
  log.length = 0;
  me.typing.typed(room.url);
  expect(await me.typing.refresh(room.url, [BOB], true)).toBe(false);
  expect(log).toEqual([]);
});

it("publishes no typing note while alone, including after the last other member leaves", async () => {
  vi.useFakeTimers();
  const solo = await me.createRoom({ name: "Just me", members: [] });
  await me.room(solo.url);
  const writeAlone = async (url: string) => {
    log.length = 0;
    me.typing.typed(url);
    await settled();
    await vi.advanceTimersByTimeAsync(TYPING_QUIET_MS);
    me.typing.stopped(url);
    await settled();
    expect(log).toEqual([]);
  };
  await writeAlone(solo.url);
  me.typing.typed(room.url);
  await settled();
  expect(log).toEqual(["PUT"]);
  await me.removeMembers(room.url, [BOB, CAROL]);
  await writeAlone(room.url);
});

it("clears a former member's note at removal, even when nobody else is left", async () => {
  for (const person of [BOB, CAROL])
    await saveTyping(pod.fetch, room.url, await folder(person), new Date());
  expect(await me.typing.refresh(room.url, [BOB, CAROL])).toBe(true);
  expect(me.typing.of(room.url)).toEqual([BOB, CAROL]);
  await me.removeMembers(room.url, [BOB]);
  expect(me.typing.of(room.url)).toEqual([CAROL]);
  expect(me.typing.canRead(room.url, BOB)).toBe(false);
  await me.removeMembers(room.url, [CAROL]);
  expect(me.typing.of(room.url)).toEqual([]);
  log.length = 0;
  expect(await me.typing.refresh(room.url, [BOB, CAROL], true)).toBe(false);
  expect(log).toEqual([]);
});

it("drops removed members even when a previous read finishes after membership changes", async () => {
  const own = await folder(BOB);
  await saveTyping(pod.fetch, room.url, own, new Date());
  const membership = vi.spyOn(me, "knownRoom").mockReturnValue(room);
  expect(await me.typing.refresh(room.url, [BOB])).toBe(true);
  fault = (url, method) => {
    if (url === typingUrl(own.url) && method === "GET")
      membership.mockReturnValue({
        ...room,
        memberContainers: room.memberContainers?.filter(({ owner }) => owner !== BOB) ?? [],
      });
    return undefined;
  };
  expect(await me.typing.refresh(room.url, [BOB, CAROL], true)).toBe(false);
  expect(me.typing.of(room.url)).toEqual([]);
  const file = typingUrl((await folder(ME)).url);
  me.typing.typed(room.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  membership.mockReturnValue(undefined);
  me.typing.stopped(room.url);
  expect(me.typing.canRead(room.url, BOB)).toBe(false);
  expect(await me.typing.refresh(room.url, [BOB])).toBe(false);
  expect(log.at(-1)).toBe("PUT");
});

it("does not send a follow-up deletion if a pending write was refused after the tab closed", async () => {
  vi.useFakeTimers();
  let refuse = () => {};
  fault = (_, method) =>
    method === "PUT"
      ? new Promise<Response>((resolve) => {
          refuse = () => resolve(new Response(null, { status: 403 }));
        })
      : undefined;
  bob.typing.typed(room.url);
  await vi.waitFor(() => expect(log).toEqual(["PUT"]));
  bob.typing.stopped(room.url);
  refuse();
  await settled();
  expect(log).toEqual(["PUT"]);
});

it("stops on a hidden page, an offline event and leaving the conversation", async () => {
  const session = {
    mode: "solid",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch,
  } as unknown as ChatSession;
  let client = me;
  let say: (writing: boolean) => void = () => {};
  function View() {
    useReadPreferences();
    ({ client } = useChat());
    say = useTyping(room.url, undefined).onTyping;
    return null;
  }
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const view = await mount(h(ChatProvider, { session, children: h(View) }));
  await vi.waitFor(() => expect(client.preferences.snapshot()).toBeDefined());
  await client.room(room.url);
  const file = typingUrl((await folder(ME)).url);
  const start = async () => {
    await act(() => say(true));
    await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  };
  await start();
  document.dispatchEvent(new Event("visibilitychange"));
  expect(pod.has(file)).toBe(true);
  visible.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
  log.length = 0;
  await act(() => say(true));
  expect(log).toEqual([]);
  visible.mockReturnValue("visible");
  const connected = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(() => say(true));
  expect(log).toEqual([]);
  connected.mockReturnValue(true);
  await start();
  window.dispatchEvent(new Event("offline"));
  await vi.waitFor(() => expect(pod.has(file)).toBe(false));
  // A second room can be left straight away without waiting for the first room's rate limit.
  const next = await me.createRoom({ name: "Another garden", members: [BOB] });
  room = next;
  await view.render(h(ChatProvider, { session, children: h(View) }));
  await client.room(room.url);
  const another = typingUrl((await folder(ME)).url);
  await act(() => say(true));
  await vi.waitFor(() => expect(pod.has(another)).toBe(true));
  await view.unmount();
  await vi.waitFor(() => expect(pod.has(another)).toBe(false));
});
