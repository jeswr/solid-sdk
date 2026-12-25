// AUTHORED-BY Claude Opus 5.6
import { Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import {
  ChatClient,
  MAX_SEEN_MEMBERS,
  type Message,
  Receipts,
  type Room,
  RoomGrants,
  receiptMembers,
} from "../src/apps/chat/lib/client";
import {
  buildSeen,
  changeReceipts,
  deleteSeen,
  loadChat,
  loadSeen,
  memberContainer,
  NS,
  parseChat,
  parseChatSettings,
  readSeen,
  SEEN_SKEW_MS,
  saveSeen,
  seenUrl,
  sharesReceipts,
} from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
const { ChatProvider, useChatActions, useMessages, useReadPreferences, useRoom, useRooms } =
  await import("../src/apps/chat/state/chat-context");
const { seenBy, useSeen } = await import("../src/apps/chat/state/seen");
const { MessageInfoDialog, MessageTicks, ReadReceiptsSwitch, SeenBy, seenLabel } = await import(
  "../src/apps/chat/components/seen"
);

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/profile#me";
const CAROL = "https://carol.example/profile#me";
type Fetch = typeof globalThis.fetch;
let pod: ReturnType<typeof createDemoPod>;
let log: string[];
let fault: ((url: string, method: string) => Response | undefined) | undefined;
let fetch: Fetch;
let me: ChatClient;
let bob: ChatClient;
let room: Room;
const minutes = (count: number) => new Date(Date.now() + count * 60_000);
const sharing = async (client: ChatClient) => {
  await client.preferences.read();
  return client;
};
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  localStorage.clear();
  pod = createDemoPod({ root: ROOT });
  log = [];
  fault = undefined;
  fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    log.push(`${method} ${url}`);
    return fault?.(url, method) ?? pod.fetch(input, init);
  };
  me = await sharing(new ChatClient(fetch, ROOT, ME, fetch, "Alice", false));
  bob = await sharing(new ChatClient(fetch, ROOT, BOB, fetch, "Bob", false));
  room = await me.createRoom({ name: "Garden", members: [BOB, CAROL] });
  await me.room(room.url);
  await bob.room(room.url);
  log.length = 0;
});
const folder = async (owner: string, url = room.url) => ({
  url: await memberContainer(url, owner),
  owner,
});
const receiptsLog = () => log.filter((entry) => entry.includes("seen.ttl"));

it("keeps one Read in the member's own folder, and refuses anybody else's", async () => {
  const at = new Date("2026-12-24T10:05:00Z");
  const upTo = new Date("2026-12-24T10:00:00Z");
  const own = await folder(BOB);
  const dataset = await buildSeen(room.url, own.url, BOB, { upTo, at });
  expect([...dataset].map(({ predicate, object }) => [predicate.value, object.value])).toEqual([
    [`${NS.RDF}type`, `${NS.AS}Read`],
    [`${NS.AS}actor`, BOB],
    [`${NS.AS}object`, `${room.url}index.ttl#it`],
    [`${NS.AS}updated`, upTo.toISOString()],
    [`${NS.AS}published`, at.toISOString()],
  ]);
  expect(readSeen(room.url, own, dataset, at)).toEqual({ upTo, at });
  await expect(buildSeen(room.url, own.url, CAROL, { upTo, at })).rejects.toMatchObject({
    code: "not-author",
  });
  // In somebody else's folder, for another room, or saying nothing usable, it counts for nothing.
  expect(readSeen(room.url, { ...own, owner: CAROL }, dataset, at)).toBeUndefined();
  expect(readSeen(`${ROOT}chat/rooms/other/`, own, dataset, at)).toBeUndefined();
  expect(readSeen(room.url, own, new Store(), at)).toBeUndefined();
  const loose = (more: string) =>
    parseChat(
      `<#it> a <${NS.AS}Read>; <${NS.AS}object> <${room.url}index.ttl#it>; ${more}.`,
      seenUrl(own.url),
    );
  const when = `<${NS.AS}updated> "2026-12-24T10:00:00Z"`;
  for (const more of [
    `<${NS.AS}actor> <${BOB}>`,
    when,
    `<${NS.AS}actor> <${BOB}>, <${CAROL}>; ${when}`,
    `<${NS.AS}actor> <${BOB}>; <${NS.AS}updated> "soon"`,
  ])
    expect(readSeen(room.url, own, await loose(more), at), more).toBeUndefined();
  const bare = await loose(`<${NS.AS}actor> <${BOB}>; ${when}`);
  expect(readSeen(room.url, own, bare, at)).toEqual({ upTo, at: undefined });
});

it("never says a message still to come was read", async () => {
  const own = await folder(BOB);
  const at = new Date("2026-12-24T10:00:00Z");
  const later = (ms: number) => new Date(at.getTime() + ms);
  // Somebody's clock may run a little ahead; a date next year is not a message read.
  const near = await buildSeen(room.url, own.url, BOB, { upTo: later(SEEN_SKEW_MS), at });
  const far = await buildSeen(room.url, own.url, BOB, { upTo: later(SEEN_SKEW_MS + 1), at });
  expect(readSeen(room.url, own, near, later(9e9))?.upTo).toEqual(later(SEEN_SKEW_MS));
  expect(readSeen(room.url, own, far, later(9e9))?.upTo).toEqual(at);
  // The reader's own clock has the last word.
  expect(readSeen(room.url, own, near, later(-1000))).toEqual({
    upTo: later(-1000),
    at: later(-1000),
  });
});

it("moves a receipt forward only, and settles with another device that wrote first", async () => {
  const own = await folder(BOB);
  const [first, second, third] = [minutes(-30), minutes(-20), minutes(-10)];
  expect(await saveSeen(fetch, room.url, own, second)).toEqual(second);
  log.length = 0;
  expect(await saveSeen(fetch, room.url, own, first)).toEqual(second);
  expect(log.filter((entry) => entry.startsWith("PUT"))).toEqual([]);
  let raced = false;
  fault = (_url, method) => {
    if (method !== "PUT" || raced) return undefined;
    raced = true;
    return new Response(null, { status: 412 });
  };
  expect(await saveSeen(fetch, room.url, own, third)).toEqual(third);
  fault = (_, method) => (method === "PUT" ? new Response(null, { status: 412 }) : undefined);
  await expect(saveSeen(fetch, room.url, own, minutes(-5))).rejects.toMatchObject({ status: 412 });
  fault = (_, method) => (method === "GET" ? new Response(null, { status: 500 }) : undefined);
  await expect(saveSeen(fetch, room.url, own, minutes(-5))).rejects.toMatchObject({ status: 500 });
});

it("reads a receipt again only when it changed, and tells no receipt from no answer", async () => {
  const own = await folder(BOB);
  expect(await loadSeen(fetch, room.url, own)).toEqual({ receipt: undefined, etag: null });
  await saveSeen(fetch, room.url, own, minutes(-1));
  const known = await loadSeen(fetch, room.url, own);
  expect(known.receipt?.upTo).toBeInstanceOf(Date);
  const asked: (string | null)[] = [];
  const unchanged: Fetch = async (_, init) => {
    asked.push(new Headers(init?.headers).get("if-none-match"));
    return new Response(null, { status: 304 });
  };
  expect(await loadSeen(unchanged, room.url, own, known)).toBe(known);
  expect(asked).toEqual([known.etag]);
  const none = { receipt: undefined, etag: null };
  for (const answer of [
    new Response(null, { status: 403 }),
    new Response("not turtle", { headers: { "content-type": "text/turtle" } }),
  ])
    expect(await loadSeen(async () => answer, room.url, own, known)).toEqual(none);
  for (const status of [401, 429, 503])
    await expect(
      loadSeen(async () => new Response(null, { status }), room.url, own, known),
    ).rejects.toMatchObject({ status });
  await expect(
    loadSeen(async () => Promise.reject(new TypeError("offline")), room.url, own, known),
  ).rejects.toThrow();
});

it("takes a receipt back, once more after another device moved it", async () => {
  const own = await folder(BOB);
  await deleteSeen(fetch, room.url, own);
  await saveSeen(fetch, room.url, own, minutes(-1));
  let raced = 0;
  fault = (_, method) =>
    method === "DELETE" && !raced++ ? new Response(null, { status: 412 }) : undefined;
  await deleteSeen(fetch, room.url, own);
  expect(pod.has(seenUrl(own.url))).toBe(false);
  await saveSeen(fetch, room.url, own, minutes(-1));
  fault = (_, method) => (method === "DELETE" ? new Response(null, { status: 412 }) : undefined);
  await expect(deleteSeen(fetch, room.url, own)).rejects.toMatchObject({ status: 412 });
});

it("stays out of messages, files, previews and search", async () => {
  await me.send(room.url, "The gate is open");
  await bob.messages(room.url);
  await bob.receipts.mark(room.url, new Date());
  expect(pod.has(seenUrl((await folder(BOB)).url))).toBe(true);
  const page = await me.messages(room.url);
  expect(page.messages.map(({ content }) => content)).toEqual(["The gate is open"]);
  expect(page.dropped).toBe(0);
  expect(await me.files(room.url)).toEqual([]);
  expect((await me.latestMessage(room.url))?.content).toBe("The gate is open");
  expect((await me.search("gate", { timeZone: "UTC" })).droppedRecords).toBe(0);
  expect((await me.dayBefore(room.url, new Date()))?.toISOString().slice(0, 10)).toBe(
    new Date().toISOString().slice(0, 10),
  );
  // Nor does it stand in the way of taking its writer out of the room.
  await me.removeMembers(room.url, [BOB]);
  expect((await me.messages(room.url)).messages).toHaveLength(1);
  expect(
    receiptMembers(await me.room(room.url), ME, () => false).map(({ owner }) => owner),
  ).toEqual([CAROL]);
});

it("writes how far one has read, not when nothing by anybody else was read since", async () => {
  await bob.receipts.mark(room.url, new Date());
  expect(receiptsLog()).toEqual([]);
  const first = await me.send(room.url, "One", { at: minutes(-10) });
  await me.send(room.url, "Two", { at: minutes(-2) });
  await bob.messages(room.url);
  // Only the first was on screen so far.
  await bob.receipts.mark(room.url, minutes(-5));
  const own = await folder(BOB);
  const at = async () => (await loadSeen(pod.fetch, room.url, own)).receipt?.upTo.toISOString();
  expect(await at()).toBe(first.published);
  log.length = 0;
  await bob.receipts.mark(room.url, minutes(-4));
  await bob.send(room.url, "Mine");
  await bob.messages(room.url);
  await bob.receipts.mark(room.url, minutes(-4));
  expect(receiptsLog()).toEqual([]);
  // Two at once are one write after the other, never a race.
  await Promise.all([
    bob.receipts.mark(room.url, minutes(-4)),
    bob.receipts.mark(room.url, new Date()),
    bob.receipts.mark(room.url, new Date()),
  ]);
  expect(receiptsLog().filter((entry) => entry.startsWith("PUT"))).toHaveLength(1);
});

it("writes the later of two positions when one more message is read during a write", async () => {
  await me.send(room.url, "One", { at: minutes(-3) });
  const last = await me.send(room.url, "Two", { at: minutes(-2) });
  await bob.messages(room.url);
  let later: Promise<void> | undefined;
  fault = (_url, method) => {
    if (method === "PUT") later ??= bob.receipts.mark(room.url, new Date());
    return undefined;
  };
  await bob.receipts.mark(room.url, minutes(-2.5));
  await later;
  const { receipt } = await loadSeen(pod.fetch, room.url, await folder(BOB));
  expect(receipt?.upTo.toISOString()).toBe(last.published);
  expect(receiptsLog().filter((entry) => entry.startsWith("PUT"))).toHaveLength(2);
});

it("tries again quietly after a failed write, and waits for the settings", async () => {
  await me.send(room.url, "Hello", { at: minutes(-1) });
  await bob.messages(room.url);
  fault = (url) => (url.endsWith("seen.ttl") ? new Response(null, { status: 503 }) : undefined);
  await bob.receipts.mark(room.url, new Date());
  fault = undefined;
  const file = seenUrl((await folder(BOB)).url);
  expect(pod.has(file)).toBe(false);
  await bob.receipts.refresh(room.url);
  await vi.waitFor(() => expect(pod.has(file)).toBe(true));
  // Nobody has said yet whether receipts are sent.
  const carol = new ChatClient(fetch, ROOT, CAROL, fetch, "Carol", false);
  await carol.room(room.url);
  await carol.messages(room.url);
  await carol.receipts.mark(room.url, new Date());
  const hers = seenUrl((await folder(CAROL)).url);
  expect(pod.has(hers)).toBe(false);
  await sharing(carol);
  await carol.receipts.mark(room.url, new Date());
  expect(pod.has(hers)).toBe(true);
});

it("says who has read how far, and asks no more once everybody has", async () => {
  const sent = await me.send(room.url, "Tea at four", { at: minutes(-3) });
  const newest = Date.parse(sent.published as string);
  const { receipts } = me;
  const heard = vi.fn();
  const stop = receipts.subscribe(heard);
  await receipts.refresh(room.url);
  expect(receiptsLog()).toEqual([]);
  receipts.want(room.url, newest);
  expect(receipts.pending(room.url).map(({ owner }) => owner)).toEqual([BOB, CAROL]);
  fault = () => new Response(null, { status: 503 });
  await receipts.refresh(room.url);
  fault = undefined;
  log.length = 0;
  await Promise.all([receipts.refresh(room.url), receipts.refresh(room.url)]);
  expect(receiptsLog()).toHaveLength(2);
  expect(heard).not.toHaveBeenCalled();
  for (const owner of [BOB, CAROL])
    await saveSeen(pod.fetch, room.url, await folder(owner), new Date(newest));
  await receipts.refresh(room.url);
  expect([...receipts.of(room.url).keys()]).toEqual([BOB, CAROL]);
  expect(heard).toHaveBeenCalledOnce();
  log.length = 0;
  await receipts.refresh(room.url);
  expect(log).toEqual([]);
  // A pod that stops answering, or a document taken backwards, takes nothing back.
  receipts.want(room.url, newest + 1);
  fault = () => new Response(null, { status: 503 });
  await receipts.refresh(room.url);
  expect(receipts.of(room.url).size).toBe(2);
  fault = undefined;
  await deleteSeen(pod.fetch, room.url, await folder(BOB));
  await saveSeen(pod.fetch, room.url, await folder(BOB), minutes(-60));
  await deleteSeen(pod.fetch, room.url, await folder(CAROL));
  await receipts.refresh(room.url);
  expect([...receipts.of(room.url)].map(([owner, { upTo }]) => [owner, upTo.getTime()])).toEqual([
    [BOB, newest],
  ]);
  receipts.want(room.url, undefined);
  expect(receipts.pending(room.url)).toEqual([]);
  stop();
});

it("sends nothing to somebody blocked, and never shows them as a reader", async () => {
  const direct = await me.createDirect(BOB);
  await me.room(direct.url);
  await bob.room(direct.url);
  await bob.send(direct.url, "Read this", { at: minutes(-1) });
  await bob.send(room.url, "And this", { at: minutes(-1) });
  await saveSeen(pod.fetch, room.url, await folder(BOB), new Date());
  // Blocked on another device: this one learns it from the pod before it writes anything.
  vi.spyOn(me, "blockedPeople")
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValue({ people: [{ webId: BOB, since: undefined }], former: false });
  await me.messages(direct.url);
  const mine = seenUrl((await folder(ME, direct.url)).url);
  await me.receipts.mark(direct.url, new Date());
  await me.receipts.mark(direct.url, new Date());
  expect(pod.has(mine)).toBe(false);
  me.setBlocked(new Set([BOB]));
  await me.receipts.mark(direct.url, new Date());
  expect(pod.has(mine)).toBe(false);
  me.receipts.want(room.url, Date.now());
  expect(me.receipts.pending(room.url).map(({ owner }) => owner)).toEqual([CAROL]);
  // What only somebody blocked wrote is not read out to the others in a room.
  await me.messages(room.url);
  await me.receipts.mark(room.url, new Date());
  expect(pod.has(seenUrl((await folder(ME)).url))).toBe(false);
  me.setBlocked(new Set());
  await me.messages(direct.url);
  await me.receipts.mark(direct.url, new Date());
  expect(pod.has(mine)).toBe(true);
});

it("takes everything back when switched off, and starts again when switched on", async () => {
  expect(parseChatSettings({})).toEqual({ alerts: false, rooms: [] });
  const off = changeReceipts({ alerts: true, rooms: [] }, false);
  expect(parseChatSettings(JSON.parse(JSON.stringify(off)))).toEqual(off);
  expect([sharesReceipts(off), sharesReceipts(changeReceipts(off, true))]).toEqual([false, true]);
  const other = await me.createRoom({ name: "Rota", members: [BOB] });
  await bob.room(other.url);
  for (const { url } of [room, other]) {
    await me.send(url, "Hello", { at: minutes(-1) });
    await bob.messages(url);
    await bob.receipts.mark(url, new Date());
  }
  const files = await Promise.all(
    [room, other].map(async ({ url }) => seenUrl((await folder(BOB, url)).url)),
  );
  expect(files.map(pod.has)).toEqual([true, true]);
  bob.receipts.want(room.url, Date.now());
  await saveSeen(pod.fetch, room.url, await folder(ME), new Date());
  await bob.receipts.refresh(room.url);
  expect(bob.receipts.of(room.url).size).toBe(1);
  // Bob and Alice share this test's settings file, as their rooms are in one pod.
  await bob.preferences.changeSettings((now) => changeReceipts(now, false));
  fault = (url, method) =>
    method === "DELETE" && url === files[1] ? new Response(null, { status: 503 }) : undefined;
  await bob.receipts.withdraw();
  expect(files.map(pod.has)).toEqual([false, true]);
  // The one that failed goes when that room is next open; nothing is read or written meanwhile.
  fault = undefined;
  await bob.receipts.refresh(other.url);
  expect(files.map(pod.has)).toEqual([false, false]);
  await bob.receipts.refresh(room.url);
  expect(bob.receipts.of(room.url).size).toBe(0);
  log.length = 0;
  await bob.receipts.mark(room.url, new Date());
  await bob.receipts.refresh(room.url);
  expect(log).toEqual([]);
  await bob.preferences.changeSettings((now) => changeReceipts(now, true));
  await bob.receipts.mark(room.url, new Date());
  expect(files.map(pod.has)).toEqual([true, false]);
});

it("does without in rooms that keep no member folders, and in very large ones", async () => {
  const old: Room = { ...room };
  delete old.memberContainers;
  expect(receiptMembers(old, ME, () => false)).toEqual([]);
  expect(receiptMembers(undefined, ME, () => false)).toEqual([]);
  const crowd = Array.from({ length: MAX_SEEN_MEMBERS + 1 }, (_, index) => ({
    url: `${room.url}members/${index}/`,
    owner: `https://p${index}.example/#me`,
  }));
  expect(receiptMembers({ ...room, memberContainers: crowd }, ME, () => false)).toEqual([]);
  expect(
    receiptMembers({ ...room, memberContainers: crowd.slice(1) }, ME, () => false),
  ).toHaveLength(MAX_SEEN_MEMBERS);
  // The room's document can't be read here, as before it was opened: nothing is written.
  const fresh = await sharing(new ChatClient(fetch, ROOT, BOB, fetch, "Bob", false));
  await me.send(room.url, "Hello");
  await fresh.messages(room.url);
  log.length = 0;
  await fresh.receipts.mark(room.url, new Date());
  fresh.receipts.want(room.url, Date.now());
  await fresh.receipts.refresh(room.url);
  expect(log).toEqual([]);
});

it("lets nothing that goes wrong underneath reach the conversation", async () => {
  const sent = await me.send(room.url, "Hello", { at: minutes(-1) });
  const newest = new Date(sent.published as string);
  const known = await bob.room(room.url);
  let on = true;
  const receipts = new Receipts({
    webId: BOB,
    rooms: () => [known],
    knownRoom: () => known,
    // As for a room in another pod, closed in the meantime.
    reach: () => {
      throw new Error("closed");
    },
    sharing: () => on,
    isBlocked: () => false,
    blockedPeople: async () => new Set(),
    newestRead: () => newest,
  });
  await receipts.mark(room.url, new Date());
  receipts.want(room.url, newest.getTime());
  await receipts.refresh(room.url);
  expect(receipts.of(room.url).size).toBe(0);
  on = false;
  await receipts.withdraw();
  // A pod that can't say, or answers a question nobody asked.
  const own = await folder(BOB);
  fault = () => new Response(null, { status: 500 });
  await expect(deleteSeen(fetch, room.url, own)).rejects.toMatchObject({ status: 500 });
  const odd: Fetch = async () => new Response(null, { status: 304 });
  await expect(loadSeen(odd, room.url, own)).rejects.toMatchObject({ status: 304 });
  // A folder that isn't in the room is never asked.
  const outside = { url: `${ROOT}elsewhere/`, owner: BOB };
  await expect(loadSeen(odd, room.url, outside)).rejects.toThrow("escapes");
});

it("works in a room in another person's pod, once it is open, and asks nothing before", async () => {
  const Bobs = "https://bob.example/";
  const theirs = createDemoPod({ root: Bobs });
  const net: string[] = [];
  const both: Fetch = async (input, init) => {
    net.push(`${init?.method ?? "GET"} ${String(input)}`);
    return (String(input).startsWith(Bobs) ? theirs : pod).fetch(input, init);
  };
  const grants = new RoomGrants();
  const away = await sharing(new ChatClient(both, Bobs, BOB, both, "Bob", false, grants));
  const sent = await me.send(room.url, "Come in", { at: minutes(-1) });
  net.length = 0;
  await away.receipts.mark(room.url, new Date());
  away.receipts.want(room.url, Date.now());
  await away.receipts.refresh(room.url);
  expect(net).toEqual([]);
  grants.open(room.url, { fetch: both, revoke: vi.fn() } as never);
  await away.room(room.url);
  await away.messages(room.url);
  await away.receipts.mark(room.url, new Date());
  me.receipts.want(room.url, Date.parse(sent.published as string));
  await me.receipts.refresh(room.url);
  expect(me.receipts.of(room.url).get(BOB)?.upTo.toISOString()).toBe(sent.published);
  // Switching receipts off takes it out of that pod too, as long as the room is open.
  const file = seenUrl((await folder(BOB)).url);
  expect(pod.has(file)).toBe(true);
  await away.preferences.changeSettings((now) => changeReceipts(now, false));
  await away.receipts.withdraw();
  expect(pod.has(file)).toBe(false);
});

const own = (id: string, published: string, extra: Partial<Message> = {}) =>
  ({ id, author: ME, published, deleted: false, content: id, ...extra }) as Message;
it("works out who has seen each message, and when that is known exactly", () => {
  const time = (minute: number) => `2026-12-24T10:0${minute}:00.000Z`;
  const receipts = new Map([
    [BOB, { upTo: new Date(time(4)), at: new Date(time(5)) }],
    [CAROL, { upTo: new Date(time(2)), at: undefined }],
  ]);
  const seen = seenBy(
    [
      own("one", time(1)),
      own("two", time(4)),
      own("three", time(6)),
      own("gone", time(1), { deleted: true }),
      own("theirs", time(1), { author: BOB }),
      own("undated", ""),
    ],
    ME,
    [BOB, CAROL],
    receipts,
  );
  expect([...seen.keys()]).toEqual(["one", "two", "three", "undated"]);
  expect(seen.get("one")).toEqual({
    status: "seen",
    seen: [
      { webId: BOB, at: new Date(time(5)), exact: false },
      { webId: CAROL, at: undefined, exact: false },
    ],
    waiting: [],
  });
  expect(seen.get("two")).toEqual({
    status: "sent",
    seen: [{ webId: BOB, at: new Date(time(5)), exact: true }],
    waiting: [CAROL],
  });
  expect(seen.get("three")).toEqual({ status: "sent", seen: [], waiting: [BOB, CAROL] });
  expect(seenBy([own("one", time(1))], ME, [], receipts).get("one")?.status).toBe("sent");
});

it("says it with the number of ticks and in words, and lists people in Message info", async () => {
  const session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
  } as unknown as ChatSession;
  const at = new Date("2026-12-24T10:05:00Z");
  const some = {
    status: "sent" as const,
    seen: [
      { webId: BOB, at, exact: true },
      { webId: `${ROOT}people/dana#me`, at, exact: false },
      { webId: `${ROOT}people/eve#me`, at: undefined, exact: false },
    ],
    waiting: [CAROL],
  };
  const all = { ...some, status: "seen" as const, waiting: [] };
  const none = { status: "sent" as const, seen: [], waiting: [] };
  expect([none, some, all].map(seenLabel)).toEqual(["Sent", "Sent, seen by 3 of 4", "Seen"]);
  const body = document.body;
  const button = document.createElement("button");
  body.append(button);
  const onClose = vi.fn();
  const view = (open: boolean) =>
    h(ChatProvider, {
      session,
      children: [
        h(MessageTicks, { key: "a", seen: all }),
        h(MessageTicks, { key: "b", seen: none }),
        h(MessageTicks, { key: "c", seen: undefined }),
        h(SeenBy, { key: "d", seen: none }),
        h(SeenBy, { key: "e", seen: { ...none, waiting: [BOB] } }),
        h(MessageInfoDialog, {
          key: "f",
          seen: open ? some : undefined,
          onClose,
          returnTo: () => button,
        }),
      ],
    });
  const { host, render } = await mount(view(true));
  const ticks = [...host.querySelectorAll(".chat-ticks")];
  expect(ticks.map((node) => node.textContent)).toEqual(["Seen", "Sent"]);
  // Two marks against one: the difference is not only a colour.
  expect(ticks.map((node) => node.querySelectorAll("svg path").length)).toEqual([2, 1]);
  expect(host.textContent).toContain("Who has seen it isn't shown here");
  expect(host.textContent).toContain("Nobody yet");
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  const rows = [...dialog.querySelectorAll("li")].map((row) => row.textContent);
  expect(rows).toHaveLength(4);
  expect(rows[0]).not.toContain("Before");
  expect(rows[1]).toContain("Before");
  expect(dialog.querySelectorAll("time")).toHaveLength(2);
  expect(dialog.textContent).toContain("turned read receipts off");
  // Focus is on the dialog, not its Close button, whose tooltip would take the first Escape.
  expect(document.activeElement).toBe(dialog);
  await key(dialog, "Escape");
  expect(onClose).toHaveBeenCalled();
  await render(view(false));
  await vi.waitFor(() => expect(document.activeElement).toBe(button));
  button.remove();
});

it("shows Sent, then Seen once the other has read it, and only Sent with receipts off", async () => {
  const direct = await me.createDirect(BOB);
  const sent = await me.send(direct.url, "Lunch?", { at: minutes(-1) });
  let actions!: ReturnType<typeof useChatActions>;
  function Probe() {
    useRooms();
    useReadPreferences();
    const messages = useMessages(direct.url);
    const seen = useSeen(useRoom(direct.url).data, messages.data?.messages);
    actions = useChatActions();
    return [
      h("p", { key: "ticks" }, h(MessageTicks, { seen: seen.get(sent.id) })),
      h(ReadReceiptsSwitch, { key: "switch" }),
    ];
  }
  const session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    subscribe: pod.subscribe,
  } as unknown as ChatSession;
  const { host } = await mount(h(ChatProvider, { session, children: h(Probe) }));
  const shown = () => host.querySelector("p .chat-ticks")?.textContent;
  await vi.waitFor(() => expect(shown()).toBe("Sent"));
  await bob.room(direct.url);
  await bob.messages(direct.url);
  await act(async () => {
    await bob.receipts.mark(direct.url, new Date());
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  await vi.waitFor(() => expect(shown()).toBe("Seen"));
  // Reading Bob's answer writes Alice's receipt with her place in the conversation.
  await act(async () => {
    await bob.send(direct.url, "Yes!");
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  const mine = seenUrl((await folder(ME, direct.url)).url);
  await act(() => actions.markRead(direct.url, minutes(1)));
  await vi.waitFor(() => expect(pod.has(mine)).toBe(true));
  const toggle = host.querySelector('[role="switch"]') as HTMLElement;
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(host.textContent).toContain("Read receipts");
  await click(toggle);
  await vi.waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  expect(shown()).toBe("Sent");
  expect(host.textContent).toContain("Nobody sees what you've read");
  await vi.waitFor(() => expect(pod.has(mine)).toBe(false));
  await click(toggle);
  await vi.waitFor(() => expect(shown()).toBe("Seen"));
  // A switch that could not be saved leaves things as they were.
  expect((await loadChat(pod.fetch, ROOT, `${direct.url}index.ttl`)).etag).not.toBeNull();
});
