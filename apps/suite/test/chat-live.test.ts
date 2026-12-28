// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Message, type Room } from "../src/apps/chat/lib/client";
import { DocumentMarks, TELL_AGAIN_MS } from "../src/apps/chat/lib/client/marks";
import { dayUrl, NS, roomIndex, seenUrl, solidOsDay, typingUrl } from "../src/apps/chat/lib/model";
import {
  LIST_LOOK_DOCUMENTS,
  LIST_LOOK_MS,
  podFeed,
  QUICK_LOOK_MS,
  ROOM_POLL_MS,
  type RoomWatch,
  watchList,
  watchRoom,
} from "../src/apps/chat/state/live";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import "./drive-ui-dom";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/profile#me";
const CAROL = "https://carol.example/profile#me";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
type Fetch = typeof globalThis.fetch;
let visibility: DocumentVisibilityState;
let online: boolean;
const stops: (() => void)[] = [];
beforeEach(() => {
  visibility = "visible";
  online = true;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("asks with the version it has, and tells of each change once", async () => {
  const marks = new DocumentMarks();
  const url = `${ROOT}day.ttl`;
  const asked: (string | null)[] = [];
  let answer = () => new Response(null, { status: 304 });
  const fetch: Fetch = async (_, init) => {
    asked.push(new Headers(init?.headers).get("if-none-match"));
    return answer();
  };
  const changed = () => marks.changed(fetch, url);
  marks.note(url, '"1"', false);
  expect(await changed()).toBe(false);
  // A server that ignores the condition but sends the same version.
  answer = () => new Response("x", { headers: { etag: '"1"' } });
  expect(await changed()).toBe(false);
  answer = () => new Response("y", { headers: { etag: '"2"' } });
  vi.useFakeTimers({ toFake: ["Date"] });
  expect([await changed(), await changed()]).toEqual([true, false]);
  // Reading it may have failed: said again after a while, until the view has it.
  vi.setSystemTime(Date.now() + TELL_AGAIN_MS);
  expect(await changed()).toBe(true);
  marks.note(url, '"2"', false);
  expect(await changed()).toBe(false);
  expect(asked).toEqual(['"1"', '"1"', '"1"', '"1"', '"1"', '"2"']);
  // Gone is a change; nothing there before and now is none.
  answer = () => new Response(null, { status: 404 });
  expect(await changed()).toBe(true);
  marks.note(url, null, true);
  expect(await changed()).toBe(false);
  answer = () => new Response(null, { status: 503 });
  await expect(changed()).rejects.toThrow();
  // Without versions, what it says is compared.
  marks.note(url, null, false);
  answer = () => new Response("one");
  expect([await changed(), await changed()]).toEqual([true, false]);
  vi.setSystemTime(Date.now() + TELL_AGAIN_MS);
  expect(await changed()).toBe(false);
  answer = () => new Response("two");
  expect(await changed()).toBe(true);
});

it("remembers no more documents than it has room for", async () => {
  const marks = new DocumentMarks();
  for (let index = 0; index <= 4096; index++) marks.note(`${ROOT}${index}`, '"1"', false);
  const asked: (string | null)[] = [];
  const fetch: Fetch = async (_, init) => {
    asked.push(new Headers(init?.headers).get("if-none-match"));
    return new Response(null, { status: 304 });
  };
  await marks.changed(fetch, `${ROOT}0`);
  await marks.changed(fetch, `${ROOT}1`, new AbortController().signal);
  expect(asked).toEqual([null, '"1"']);
});

it("finds a new message with one light request a person, and looks no further for others", async () => {
  const pod = createDemoPod({ root: ROOT });
  const log: string[] = [];
  const fetch: Fetch = (input, init) => {
    log.push(String(input));
    return pod.fetch(input, init);
  };
  const me = new ChatClient(fetch, ROOT, ME, fetch, "Alice", false);
  const bob = new ChatClient(pod.fetch, ROOT, BOB, pod.fetch, "Bob", false);
  const room = await me.createRoom({ name: "Garden", members: [BOB, CAROL] });
  const today = [new Date()];
  // Nothing is known of a room that was not read.
  const fresh = new ChatClient(fetch, ROOT, ME, fetch, "Alice", false);
  expect(await fresh.news(room.url, { days: today })).toBe(false);
  await me.room(room.url);
  await me.messages(room.url);
  log.length = 0;
  expect(await me.news(room.url, { days: today })).toBe(false);
  expect(log).toHaveLength(3);
  await bob.room(room.url);
  const { id } = await bob.send(room.url, "The gate is open");
  expect(await me.news(room.url, { days: today, people: [CAROL] })).toBe(false);
  expect(await me.news(room.url, { days: today, people: [BOB] })).toBe(true);
  await me.messages(room.url);
  expect(await me.news(room.url, { days: today })).toBe(false);
  // A receipt is not a message.
  await bob.preferences.read();
  await me.send(room.url, "Thanks");
  await me.messages(room.url);
  await bob.messages(room.url);
  await bob.receipts.mark(room.url, new Date());
  const folder = (await me.room(room.url)).memberContainers?.find(({ owner }) => owner === BOB);
  expect(pod.has(seenUrl(folder?.url as string))).toBe(true);
  expect(await me.news(room.url, { days: today })).toBe(false);
  // A change to an earlier message is news too.
  await bob.edit(room.url, id, "The gate is shut");
  expect(await me.news(room.url, { days: today })).toBe(true);
});

it("finds what is new in a SolidOS chat and in a room from before member folders", async () => {
  const pod = createDemoPod({ root: ROOT });
  const log: string[] = [];
  const fetch: Fetch = (input, init) => {
    log.push(String(input));
    return pod.fetch(input, init);
  };
  const today = new Date();
  const put = (url: string, body: string) =>
    pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  const me = new ChatClient(fetch, ROOT, ME, fetch, "Alice", false);
  for (const [room, it, day] of [
    [`${ROOT}chat/rooms/old/`, "it", (url: string) => url],
    [`${ROOT}chat/rooms/solidos/`, "this", solidOsDay],
  ] as const) {
    await put(roomIndex(room), `<#${it}> a <${NS.MEETING}LongChat>; <${NS.DCT}creator> <${ME}>.`);
    await me.room(room);
    await me.messages(room);
    log.length = 0;
    expect(await me.news(room, { days: [today] })).toBe(false);
    const document = day(dayUrl(room, today));
    expect(log).toEqual([document]);
    await put(
      document,
      `<#m> a <${NS.SIOC}Note>; <${NS.SIOC}content> "Hello"; <${NS.FOAF}maker> <${BOB}>.`,
    );
    expect(await me.news(room, { days: [today] })).toBe(true);
    // Neither keeps receipts, and nothing is written there about reading.
    await me.preferences.read();
    await me.messages(room);
    log.length = 0;
    await me.receipts.mark(room, new Date());
    me.receipts.want(room, 0);
    await me.receipts.refresh(room);
    expect(log).toEqual([]);
  }
});

it("looks at the busiest other conversations within a fixed number of requests", async () => {
  const pod = createDemoPod({ root: ROOT });
  const log: string[] = [];
  let down = "";
  const fetch: Fetch = async (input, init) => {
    log.push(String(input));
    if (down && String(input).startsWith(down)) throw new TypeError("Failed to fetch");
    return pod.fetch(input, init);
  };
  const me = new ChatClient(fetch, ROOT, ME, fetch, "Alice", false);
  const bob = new ChatClient(pod.fetch, ROOT, BOB, pod.fetch, "Bob", false);
  const quiet = await me.createRoom({ name: "Quiet", members: [BOB] });
  const busy = await me.createRoom({ name: "Busy", members: [BOB] });
  const crowd = await me.createRoom({
    name: "Crowd",
    members: Array.from({ length: 5 }, (_, index) => `https://p${index}.example/#me`),
  });
  for (const { url } of [quiet, busy, crowd]) await me.room(url);
  await bob.send(busy.url, "Hello");
  const rooms = await me.joinedRooms();
  await me.roomSummaries(
    rooms.filter((room): room is Room => !("error" in room)),
    {} as never,
  );
  const urls = [quiet.url, crowd.url, busy.url, `${ROOT}chat/rooms/unknown/`];
  log.length = 0;
  expect(await me.newsElsewhere(urls, 2)).toBe(false);
  // The crowd does not fit, and does not keep the smaller ones out.
  expect(log.map((url) => url.replace(/members\/.*/, ""))).toEqual([busy.url, quiet.url]);
  await bob.send(quiet.url, "Hi");
  down = busy.url;
  expect(await me.newsElsewhere(urls, 12)).toBe(true);
  down = "";
});

/** A client as `watchRoom` sees it, which counts what each look costs. */
function watched(people: string[], { wrote = [] as string[], at = Date.now(), old = false } = {}) {
  const url = `${ROOT}chat/rooms/garden/`;
  const looks: { at: number; people: readonly string[] | undefined; days: readonly Date[] }[] = [];
  let receipts = 0;
  let requests = 0;
  const typing: { at: number; people: readonly string[]; now: boolean }[] = [];
  const state = {
    news: false as boolean | Error,
    pending: 0,
    typing: false,
    messages: wrote.map((author, index) => ({
      author,
      published: new Date(at + index).toISOString(),
    })) as Message[] | undefined,
  };
  const start = Date.now();
  const client = {
    webId: ME,
    knownRoom: () =>
      ({
        ...(old
          ? {}
          : {
              memberContainers: [ME, ...people].map((owner, index) => ({
                url: `${url}members/${index}/`,
                owner,
              })),
            }),
      }) as Room,
    news: async (_: string, look: { days: readonly Date[]; people?: readonly string[] }) => {
      looks.push({ at: Date.now() - start, people: look.people, days: look.days });
      requests += (old ? 1 : (look.people ?? [ME, ...people]).length) * look.days.length;
      if (state.news instanceof Error) throw state.news;
      return state.news;
    },
    receipts: {
      pending: () => Array.from({ length: state.pending }),
      refresh: async () => {
        receipts++;
        requests += state.pending;
      },
    },
    typing: {
      refresh: async (_: string, asked: readonly string[], now: boolean) => {
        typing.push({ at: Date.now() - start, people: asked, now });
        return state.typing;
      },
    },
  } as unknown as ChatClient;
  const changed = vi.fn();
  const begin = (
    feed?: Parameters<typeof watchRoom>[0]["feed"],
    canReadTyping?: (owner: string) => boolean,
  ): RoomWatch => {
    const watch = watchRoom({
      client,
      url,
      shown: () => state.messages,
      changed,
      feed,
      ...(canReadTyping && { canReadTyping }),
    });
    stops.push(watch.stop);
    return watch;
  };
  const spent = async (ms: number) => {
    const before = requests;
    await vi.advanceTimersByTimeAsync(ms);
    return requests - before;
  };
  return { url, looks, state, changed, begin, spent, typing, receipts: () => receipts };
}
/** The time between looks, over the next `count` of them. */
const gaps = (looks: { at: number }[]) =>
  looks.slice(1).map((look, index) => look.at - (looks[index]?.at ?? 0));

it("looks quickly while people talk, less often once quiet, and quickly again at once", async () => {
  vi.useFakeTimers();
  const room = watched([BOB], { wrote: [BOB] });
  const watch = room.begin();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(new Set(gaps(room.looks))).toEqual(new Set([QUICK_LOOK_MS]));
  // Most looks ask only for those who wrote last; one in five asks for everybody.
  expect(room.looks.filter(({ people }) => people === undefined)).toHaveLength(6);
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  room.looks.length = 0;
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(new Set(gaps(room.looks))).toEqual(new Set([5000]));
  await vi.advanceTimersByTimeAsync(8 * MINUTE);
  room.looks.length = 0;
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(new Set(gaps(room.looks))).toEqual(new Set([ROOM_POLL_MS]));
  room.looks.length = 0;
  watch.stir();
  await vi.advanceTimersByTimeAsync(QUICK_LOOK_MS);
  expect(room.looks).toHaveLength(1);
  expect(room.changed).not.toHaveBeenCalled();
  room.state.news = true;
  await vi.advanceTimersByTimeAsync(QUICK_LOOK_MS);
  expect(room.changed).toHaveBeenCalledOnce();
  watch.stop();
  room.looks.length = 0;
  await vi.advanceTimersByTimeAsync(MINUTE);
  window.dispatchEvent(new Event("focus"));
  expect(room.looks).toEqual([]);
});

it("keeps to its request budget, in a direct conversation and in a large room", async () => {
  vi.useFakeTimers();
  // Just after midnight UTC the day before is looked at too, which is more than usual.
  vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
  const direct = watched([BOB], { wrote: [ME] });
  direct.state.pending = 1;
  direct.begin();
  const talking = await direct.spent(MINUTE);
  expect(talking).toBeGreaterThan(50);
  expect(talking).toBeLessThanOrEqual(72);
  direct.state.pending = 0;
  await direct.spent(12 * MINUTE);
  expect(await direct.spent(MINUTE)).toBeLessThanOrEqual(18);
  for (const stop of stops.splice(0)) stop();
  const everyone = Array.from({ length: 40 }, (_, index) => `https://p${index}.example/#me`);
  const large = watched(everyone, { wrote: everyone.slice(0, 5), at: Date.now() - DAY });
  large.begin();
  // Two days for all 41, three people in between: averaged over several rounds.
  expect((await large.spent(10 * MINUTE)) / 10).toBeLessThanOrEqual(120 + 60);
  const between = large.looks.find(({ people }) => people);
  expect(between?.people).toEqual([everyone[4], everyone[3], everyone[2]]);
  expect(large.looks.find(({ people }) => !people)?.days).toHaveLength(2);
});

it("looks at the one document of an old room, and waits until the messages were read", async () => {
  vi.useFakeTimers();
  const room = watched([BOB], { old: true, at: Date.now() - 400 * DAY, wrote: [BOB] });
  const { messages } = room.state;
  room.state.messages = undefined;
  room.begin();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(room.looks).toEqual([]);
  room.state.messages = messages;
  expect(await room.spent(MINUTE)).toBe(30);
  // A room last written in over a year ago is not asked for that day.
  expect(room.looks.every(({ days }) => days.length === 1)).toBe(true);
});

it("asks nothing while hidden or offline, looks at once on return, and backs off from failures", async () => {
  vi.useFakeTimers();
  const room = watched([BOB], { wrote: [BOB] });
  room.begin();
  await vi.advanceTimersByTimeAsync(MINUTE);
  for (const [away, back, event, target] of [
    [() => (visibility = "hidden"), () => (visibility = "visible"), "visibilitychange", document],
    [() => (online = false), () => (online = true), "online", window],
  ] as const) {
    away();
    room.looks.length = 0;
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    target.dispatchEvent(new Event(event));
    expect(room.looks).toEqual([]);
    back();
    target.dispatchEvent(new Event(event));
    expect(room.looks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(QUICK_LOOK_MS);
    expect(room.looks).toHaveLength(2);
  }
  room.state.news = new TypeError("Failed to fetch");
  await vi.advanceTimersByTimeAsync(QUICK_LOOK_MS);
  room.looks.length = 0;
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(gaps(room.looks).slice(0, 5)).toEqual([40_000, 80_000, 120_000, 120_000, 120_000]);
  room.state.news = false;
  room.looks.length = 0;
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(QUICK_LOOK_MS);
  expect(room.looks).toHaveLength(2);
});

it("asks for receipts beside the messages, less often the more people it waits for", async () => {
  vi.useFakeTimers();
  const room = watched([BOB, CAROL], { wrote: [ME] });
  room.state.pending = 5;
  room.begin();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(room.receipts()).toBeGreaterThanOrEqual(5);
  expect(room.receipts()).toBeLessThanOrEqual(7);
});

it("asks whether the last to write are typing, and looks quickly while one is", async () => {
  vi.useFakeTimers();
  const room = watched([BOB, CAROL], { wrote: [CAROL, BOB] });
  room.begin();
  await vi.advanceTimersByTimeAsync(20 * MINUTE);
  expect(room.typing).toHaveLength(room.looks.length);
  expect(room.typing[0]).toMatchObject({ people: [BOB, CAROL], now: false });
  // Quiet for long: the next look finds it, and then they come as in a conversation.
  room.state.typing = true;
  await vi.advanceTimersByTimeAsync(ROOM_POLL_MS + QUICK_LOOK_MS);
  room.looks.length = 0;
  await vi.advanceTimersByTimeAsync(10 * QUICK_LOOK_MS);
  expect(room.looks.length).toBeGreaterThanOrEqual(9);
});

it("subscribes to those who wrote last, and looks as soon as the pod says something", async () => {
  vi.useFakeTimers();
  const room = watched([BOB, CAROL], { wrote: [CAROL, BOB] });
  const ends: string[][] = [];
  let tell = () => {};
  const feed = vi.fn((documents: readonly string[], changed: () => void) => {
    tell = changed;
    return () => ends.push([...documents]);
  });
  const watch = room.begin(feed);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(feed).toHaveBeenCalledOnce();
  const today = new Date();
  expect(feed.mock.calls[0]?.[0]).toEqual(
    [1, 2]
      .map((index) => `${room.url}members/${index}/`)
      .flatMap((folder) => [dayUrl(folder, today), seenUrl(folder), typingUrl(folder)])
      .sort(),
  );
  room.looks.length = 0;
  tell();
  // Told twice during one look: one more look after it, not two.
  tell();
  tell();
  await vi.advanceTimersByTimeAsync(0);
  expect(room.looks).toHaveLength(2);
  // It may be somebody's typing, so that is looked at whenever it was last.
  expect(room.typing.at(-1)?.now).toBe(true);
  // Tomorrow's messages are in other documents.
  await vi.advanceTimersByTimeAsync(DAY);
  expect(feed).toHaveBeenCalledTimes(2);
  expect(ends).toHaveLength(1);
  watch.stop();
  expect(ends).toHaveLength(2);
  tell();
  room.looks.length = 0;
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(room.looks).toEqual([]);
});

it("looks at the rest of the list every quarter of a minute, while the page is on screen", async () => {
  vi.useFakeTimers();
  let found = false;
  const newsElsewhere = vi.fn(async () => found);
  const changed = vi.fn();
  const rooms = [`${ROOT}chat/rooms/a/`];
  const stop = watchList({ newsElsewhere }, () => rooms, changed);
  stops.push(stop);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(newsElsewhere).toHaveBeenCalledTimes(MINUTE / LIST_LOOK_MS);
  expect(newsElsewhere).toHaveBeenLastCalledWith(
    rooms,
    LIST_LOOK_DOCUMENTS,
    expect.any(AbortSignal),
  );
  expect(changed).not.toHaveBeenCalled();
  visibility = "hidden";
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(newsElsewhere).toHaveBeenCalledTimes(4);
  visibility = "visible";
  found = true;
  window.dispatchEvent(new Event("focus"));
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(newsElsewhere).toHaveBeenCalledTimes(5);
  expect(changed).toHaveBeenCalledOnce();
  stop();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(newsElsewhere).toHaveBeenCalledTimes(5);
});

it("uses the pod's own notifications inside the pod only, and stops asking one that has none", async () => {
  vi.useFakeTimers();
  type Options = Parameters<typeof import("@jeswr/pod-notifications").watchInvalidations>[0];
  const watches: Options[] = [];
  const load = vi.fn(async () => ({
    watchInvalidations: (options: Options) => {
      watches.push(options);
      return { ready: Promise.resolve() } as never;
    },
  }));
  const status = { value: 200 };
  const session = () => ({
    storageUrl: ROOT,
    fetch: vi.fn(async () => new Response(null, { status: status.value })) as unknown as Fetch,
  });
  const documents = [`${ROOT}chat/rooms/a/members/1/seen.ttl`];
  const good = session();
  const changed = vi.fn();
  const end = podFeed(good, load)(documents, changed);
  await vi.advanceTimersByTimeAsync(0);
  const [options] = watches as [Options];
  expect(options).toMatchObject({ storage: ROOT, topics: documents, pollIntervalMs: 0 });
  // The account goes nowhere but its own pod.
  expect(options.scope(`${ROOT}.notifications/`)).toBe(true);
  expect(options.scope("https://bob.example/.notifications/")).toBe(false);
  expect(options.scope("https://alice.example.evil.example/")).toBe(false);
  options.onInvalidate({ type: "Update", object: documents[0] as string });
  expect(changed).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(options.signal?.aborted).toBe(false);
  end();
  expect(options.signal?.aborted).toBe(true);
  // Refused, or silent for too long: asked once, for every room of this session.
  const refused = session();
  podFeed(refused, load)(documents, changed);
  await vi.advanceTimersByTimeAsync(0);
  const second = watches[1] as Options;
  await second.fetch?.(`${ROOT}profile`, { method: "GET" });
  expect(second.signal?.aborted).toBe(false);
  status.value = 403;
  await second.fetch?.(`${ROOT}.notifications/`, { method: "POST" });
  expect(second.signal?.aborted).toBe(true);
  podFeed(refused, load)(documents, changed)();
  await vi.advanceTimersByTimeAsync(0);
  expect(watches).toHaveLength(2);
  const slow = session();
  podFeed(slow, load)(documents, changed);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(watches[2]?.signal?.aborted).toBe(true);
  const broken = session();
  const failing = vi.fn(async () => Promise.reject(new Error("offline")));
  podFeed(broken, failing)(documents, changed);
  await vi.advanceTimersByTimeAsync(0);
  podFeed(broken, failing)(documents, changed);
  expect(failing).toHaveBeenCalledOnce();
  // Closed before the code for it had arrived.
  podFeed(session(), load)(documents, changed)();
  await vi.advanceTimersByTimeAsync(0);
  expect(watches).toHaveLength(3);
});

it("coalesces real pod notices and never refreshes the conversation on typing alone", async () => {
  vi.useFakeTimers();
  const room = watched([BOB, CAROL], { wrote: [BOB] });
  let tell = (_document: string) => {};
  let topics: readonly string[] = [];
  let sharing = true;
  const watch = room.begin(
    (documents, onChange) => {
      topics = documents;
      tell = onChange;
      return () => {};
    },
    (person) => sharing && person === BOB,
  );
  await vi.advanceTimersByTimeAsync(QUICK_LOOK_MS);
  const note = typingUrl(`${room.url}members/1/`);
  const today = dayUrl(`${room.url}members/1/`, new Date());
  expect(topics).toContain(note);
  expect(topics).not.toContain(typingUrl(`${room.url}members/2/`));
  const receipts = room.receipts();
  room.typing.length = 0;
  room.looks.length = 0;
  for (let i = 0; i < 100; i++) {
    tell(note);
    tell(`${ROOT}somewhere-else`);
  }
  await vi.advanceTimersByTimeAsync(0);
  expect(room.typing).toHaveLength(1);
  expect(room.typing[0]).toMatchObject({ people: [BOB], now: false });
  expect(room.looks).toEqual([]);
  expect(room.changed).not.toHaveBeenCalled();
  expect(room.receipts()).toBe(receipts);
  for (let i = 0; i < 100; i++) tell(today);
  await vi.advanceTimersByTimeAsync(0);
  expect(room.looks).toHaveLength(1);
  sharing = false;
  await vi.advanceTimersByTimeAsync(QUICK_LOOK_MS);
  expect(topics).not.toContain(note);
  expect(room.typing.at(-1)?.people).toEqual([]);
  const before = room.looks.length;
  visibility = "hidden";
  tell(today);
  watch.stop();
  visibility = "visible";
  tell(today);
  expect(room.looks).toHaveLength(before);
});
