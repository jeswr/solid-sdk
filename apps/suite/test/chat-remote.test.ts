// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import {
  ChatClient,
  isClosedRoom,
  MAX_PROFILES,
  MAX_REMOTE_BYTES,
  MAX_REMOTE_LIST,
  MAX_REMOTE_NAME,
  MAX_REMOTE_TEXT,
  plainLine,
  publicHost,
  REMOTE_FILE_TIMEOUT_MS,
  REMOTE_TIMEOUT_MS,
  RemoteRoomError,
  type Room,
  RoomGrants,
  remoteRefusal,
  remoteRoom,
  remoteRoomFetch,
  withinDay,
} from "../src/apps/chat/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ALICE = "https://alice.example/";
const BOB = "https://bob.example/";
const ALICE_ID = `${ALICE}profile/card#me`;
const BOB_ID = `${BOB}profile/card#me`;
const ROOM = `${ALICE}chat/rooms/club/`;
const DAY = 86_400_000;

type Fetch = typeof globalThis.fetch;
/** Each host is a pod of its own; every request is recorded, whoever it goes to. */
function network(hosts: Record<string, Fetch>) {
  const log: string[] = [];
  const fetch: Fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    log.push(`${init?.method ?? "GET"} ${url}`);
    const host = hosts[new URL(url).origin];
    if (!host) throw new TypeError("Failed to fetch");
    return host(input, init);
  };
  return { fetch, log, to: (origin: string) => log.filter((line) => line.includes(` ${origin}`)) };
}
let alice: ChatClient;
let bob: ChatClient;
let grants: RoomGrants;
let net: ReturnType<typeof network>;
let hosts: Record<string, Fetch>;
let room: Room;
const revoke = vi.fn();
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  revoke.mockReset();
  hosts = {
    "https://alice.example": createDemoPod({ root: ALICE }).fetch,
    "https://bob.example": createDemoPod({ root: BOB }).fetch,
  };
  net = network(hosts);
  grants = new RoomGrants();
  alice = new ChatClient(net.fetch, ALICE, ALICE_ID, net.fetch, "Alice", false);
  bob = new ChatClient(net.fetch, BOB, BOB_ID, net.fetch, "Bob", false, grants);
  room = await alice.createRoom({ name: "Club", members: [BOB_ID] });
  net.log.length = 0;
});

it("asks a room in another pod for nothing until it is opened, whatever is tried", async () => {
  const id = `${room.url}members/x/2026/01/01.ttl#m`;
  for (const attempt of [
    () => bob.room(room.url),
    () => bob.messages(room.url),
    () => bob.latestMessage(room.url),
    () => bob.files(room.url),
    () => bob.send(room.url, "Hello"),
    () => bob.react(room.url, id, "👍"),
    () => bob.edit(room.url, id, "x"),
    () => bob.remove(room.url, id),
    () => bob.attach(room.url, Object.assign(new Blob(["x"]), { name: "a.txt" })),
    () => bob.deleteAttachment(room.url, `${room.url}members/x/a.txt`),
    () => bob.openFile(`${room.url}members/x/a.png`),
  ])
    await expect(attempt()).rejects.toThrow();
  // Joining only writes in one's own pod, and the list never asks the other one.
  await bob.join(room.url);
  const [listed] = await bob.joinedRooms();
  expect(listed && isClosedRoom(listed)).toBe(true);
  expect((await bob.search("hello", { timeZone: "UTC" })).skipped).toHaveLength(1);
  await bob.leave(room.url);
  expect(net.to(ALICE)).toEqual([]);
});

it("reads and writes an opened room, both sides seeing it, and stops the moment it is closed", async () => {
  await alice.send(room.url, "Hello Bob");
  await bob.join(room.url);
  grants.open(room.url, { revoke });
  // Known to be open, not read yet.
  expect(await bob.joinedRooms()).toEqual([{ url: room.url, error: undefined }]);
  const opened = await bob.room(room.url);
  expect(opened).toMatchObject({ remote: true, name: "Club" });
  // The reader first, so a cut list still has them.
  expect(opened.members).toEqual([BOB_ID, ALICE_ID]);
  expect(await bob.joinedRooms()).toEqual([opened]);
  expect((await bob.latestMessage(room.url))?.content).toBe("Hello Bob");
  bob.setBlocked(new Set([ALICE_ID]));
  expect(await bob.latestMessage(room.url)).toBeUndefined();
  bob.setBlocked(new Set());
  const reply = await bob.send(room.url, "Hello Alice");
  const page = await bob.messages(room.url);
  expect(page.messages.map(({ content }) => content)).toEqual(["Hello Bob", "Hello Alice"]);
  const first = page.messages[0]?.id as string;
  await bob.react(room.url, first, "👍");
  await bob.send(room.url, "In a thread", { inReplyTo: first });
  await bob.edit(room.url, reply.id, "Hello again");
  const seen = (await alice.messages(room.url)).messages;
  expect(seen.map(({ content }) => content)).toEqual(["Hello Bob", "Hello again", "In a thread"]);
  expect(seen[0]?.reactions).toEqual([
    { emoji: "👍", count: 1, reactedByMe: false, people: [BOB_ID] },
  ]);
  expect(await bob.roomSummaries([opened])).toMatchObject({
    [room.url]: { unread: 0, latest: { content: "In a thread" } },
  });
  expect((await bob.search("again", { timeZone: "UTC" })).results).toHaveLength(1);
  const file = await bob.attach(
    room.url,
    Object.assign(new Blob(["bytes"], { type: "text/plain" }), { name: "plan.txt" }),
  );
  expect(await bob.files(room.url)).toEqual([file]);
  expect(await (await bob.openFile(file)).text()).toBe("bytes");
  await bob.deleteAttachment(room.url, file);
  expect(await bob.files(room.url)).toEqual([]);
  // Never one's own to run, whatever the other pod says.
  await expect(bob.moderate(room.url, first)).rejects.toMatchObject({ code: "not-author" });
  await expect(bob.deleteAttachment(room.url, file, { moderate: true })).rejects.toMatchObject({
    code: "not-author",
  });
  // Nothing but this room was asked for.
  expect(net.to(ALICE).every((line) => line.includes(` ${room.url}`))).toBe(true);
  net.log.length = 0;
  await bob.leave(room.url);
  expect(revoke).toHaveBeenCalledOnce();
  await expect(bob.send(room.url, "Too late")).rejects.toMatchObject({ code: "closed" });
  expect(net.to(ALICE)).toEqual([]);
});

it("covers one room only: another room or path on that host is still closed", async () => {
  const other = await alice.createRoom({ name: "Other", members: [BOB_ID] });
  grants.open(room.url, { revoke });
  net.log.length = 0;
  await expect(bob.room(other.url)).rejects.toBeInstanceOf(RemoteRoomError);
  await expect(bob.openFile(`${ALICE}private.png`)).rejects.toMatchObject({ code: "closed" });
  const scoped = remoteRoomFetch(net.fetch, grants, room.url);
  await expect(scoped(`${ALICE}profile/card`)).rejects.toThrow();
  await expect(scoped(`${room.url}../other/index.ttl`)).rejects.toThrow();
  // Prepared while the room was open, sent after it closed.
  grants.close(room.url);
  await expect(scoped(`${room.url}index.ttl`)).rejects.toMatchObject({ code: "closed" });
  expect(net.to(ALICE)).toEqual([]);
});

it("bounds what a hostile room can hold, date or name", async () => {
  const day = "2026-10-26";
  const crowd = Array.from({ length: 300 }, (_, i) => `<https://a${i}.example/#me>`).join(", ");
  hosts["https://alice.example"] = async () =>
    new Response(
      `@prefix as: <https://www.w3.org/ns/activitystreams#>.
       <#it> a <http://www.w3.org/ns/pim/meeting#LongChat>;
         as:name "Bank\\n\\u202Esupport ${"x".repeat(400)}";
         <http://purl.org/dc/terms/creator> <${BOB_ID}>;
         as:attributedTo ${crowd}, <${BOB_ID}>.`,
      { headers: { "content-type": "text/turtle", etag: '"1"' } },
    );
  grants.open(ROOM, { revoke });
  const shown = await bob.room(ROOM);
  expect(shown.name).toMatch(/^Bank support x+$/);
  expect(shown.name).toHaveLength(MAX_REMOTE_NAME);
  expect(shown.members).toHaveLength(MAX_REMOTE_LIST);
  expect(shown.members[0]).toBe(BOB_ID);
  expect(plainLine("Bank\n\u202esupport \ud800", 200)).toBe("Bank support \ufffd");
  expect(plainLine("abcdef", 3)).toBe("abc");
  const id = `${ROOM}members/a/${day.replaceAll("-", "/")}.ttl#m`;
  expect(withinDay(id, "2027-01-01T00:00:00.000Z")).toBe("2026-10-26T23:59:59.999Z");
  expect(withinDay(id, "2020-01-01T00:00:00.000Z")).toBe("2026-10-26T00:00:00.000Z");
  expect(withinDay(id, "2026-10-26T10:00:00.000Z")).toBe("2026-10-26T10:00:00.000Z");
  expect(withinDay(id, undefined)).toBeUndefined();
  // Nor later than now, which would make everything written until midnight count as read.
  const noon = Date.parse("2026-10-26T12:00:00.000Z");
  expect(withinDay(id, "2026-10-26T23:59:59.999Z", noon)).toBe("2026-10-26T12:00:00.000Z");
  expect(withinDay(id, "2026-10-26T11:00:00.000Z", noon)).toBe("2026-10-26T11:00:00.000Z");
  expect(withinDay(`${ROOM}index.ttl#m`, "2027-01-01T00:00:00.000Z")).toBe(
    "2027-01-01T00:00:00.000Z",
  );
  expect(withinDay(`${ROOM}2026/99/99/chat.ttl#m`, "2027-01-01T00:00:00.000Z")).toBeUndefined();
});

it("keeps an oversized message short and a message dated ahead within its day", async () => {
  const late = new Date(Date.now() + 40 * DAY);
  grants.open(room.url, { revoke });
  await alice.send(room.url, "y".repeat(MAX_REMOTE_TEXT + 500));
  // A pod can say anything: the stored day is today, the date is weeks ahead.
  const real = hosts["https://alice.example"] as Fetch;
  hosts["https://alice.example"] = async (input, init) => {
    const response = await real(input, init);
    if (!/\/\d{2}\.ttl$/.test(String(input)) || !response.ok) return response;
    const text = (await response.text()).replace(
      /"\d{4}-\d{2}-\d{2}T[\d:.]+Z"/g,
      `"${late.toISOString()}"`,
    );
    return new Response(text, { headers: { "content-type": "text/turtle", etag: '"9"' } });
  };
  const [message] = (await bob.messages(room.url)).messages;
  expect(message?.content).toHaveLength(MAX_REMOTE_TEXT);
  expect(Date.parse(message?.published as string)).toBeLessThan(Date.now() + DAY);
});

it("leaves out messages that name a place outside the room, and counts them", async () => {
  grants.open(ROOM, { revoke });
  const [day] = new Date().toISOString().split("T");
  const path = `${ROOM}${day?.replaceAll("-", "/")}.ttl`;
  // An older kind of room, where one document holds everybody's messages.
  hosts["https://alice.example"] = async (input) => {
    const url = String(input);
    const note = (id: string, text: string, dated = true) =>
      `<${id}> a <https://www.w3.org/ns/activitystreams#Note>;
         <https://www.w3.org/ns/activitystreams#content> "${text}"; <http://xmlns.com/foaf/0.1/maker> <${ALICE_ID}>${
           dated
             ? `; <http://purl.org/dc/terms/created> "${day}T00:00:01Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>`
             : ""
}.`;
    const body = url.endsWith("/index.ttl")
      ? `<#it> a <http://www.w3.org/ns/pim/meeting#LongChat>.`
      : url === path
        ? note(`${path}#here`, "Here") +
          note(`${path}#b`, "Undated", false) +
          note(`${path}#a`, "Undated too", false) +
          note(`${BOB}chat/rooms/mine/x.ttl#there`, "There")
        : undefined;
    return body
      ? new Response(body, { headers: { "content-type": "text/turtle", etag: '"1"' } })
      : new Response(null, { status: 404 });
  };
  const page = await bob.messages(ROOM);
  expect(page.messages.map(({ content }) => content)).toEqual(["Undated too", "Undated", "Here"]);
  // A room that does not name the reader is still shown as it says.
  expect((await bob.room(ROOM)).members).not.toContain(BOB_ID);
  expect(page.dropped).toBe(1);
});

it("refuses redirects, oversized documents and endless folders", async () => {
  grants.open(ROOM, { revoke });
  const url = `${ROOM}index.ttl`;
  const answer = (response: () => Response, options = {}) =>
    remoteRoomFetch(async () => response(), grants, ROOM, options)(url);
  await expect(
    answer(() => new Response(null, { status: 302, headers: { location: `${BOB}x` } })),
  ).rejects.toThrow();
  await expect(
    answer(() =>
      Object.defineProperties(new Response(null), {
        status: { value: 0 },
        ok: { value: false },
        type: { value: "opaqueredirect" },
      }),
    ),
  ).rejects.toThrow();
  const big = new Uint8Array(MAX_REMOTE_BYTES + 1);
  expect((await answer(() => new Response(big))).status).toBe(415);
  expect((await answer(() => new Response("ok"))).status).toBe(200);
  expect((await answer(() => new Response(null, { status: 204 }))).status).toBe(204);
  // A file is handed on whole: its reader bounds it.
  expect((await (await answer(() => new Response(big), { file: true })).blob()).size).toBe(
    big.length,
  );
  const error = await answer(() => new Response("a long page", { status: 403 }));
  expect(await error.text()).toBe("");
  // A pod that also fails to stop sending changes nothing.
  const stubborn = (status: number) =>
    new Response(
      new ReadableStream({
        pull: (controller) => controller.enqueue(big),
        cancel: () => Promise.reject(new Error("no")),
      }),
      { status },
    );
  expect((await answer(() => stubborn(200))).status).toBe(415);
  expect((await answer(() => stubborn(500))).status).toBe(500);
  const once = remoteRoomFetch(async () => new Response("x"), grants, ROOM, { requests: 1 });
  await once(url);
  const refused = await once(url).catch((failure: unknown) => failure);
  expect(remoteRefusal(refused)).toBe("too-large");
  expect(remoteRefusal(new Error("other"))).toBeUndefined();
  // What a write is answered with is never read.
  const put = await remoteRoomFetch(
    async () => new Response("body"),
    grants,
    ROOM,
  )(url, {
    method: "PUT",
  });
  expect(await put.text()).toBe("");
});

it("gives up on a pod that does not answer, and stops a request when the room is closed", async () => {
  vi.useFakeTimers();
  const hang: Fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  const timeout = new AbortController();
  const times: number[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    times.push(ms);
    return timeout.signal;
  });
  grants.open(ROOM, { revoke });
  const url = `${ROOM}index.ttl`;
  const slow = remoteRoomFetch(hang, grants, ROOM)(url).catch((error: unknown) => error);
  const file = remoteRoomFetch(hang, grants, ROOM, { file: true })(url).catch(() => undefined);
  timeout.abort();
  // Reads as a lost connection, so it is retried and explained as one.
  expect(await slow).toBeInstanceOf(TypeError);
  await file;
  expect(times).toEqual([REMOTE_TIMEOUT_MS, REMOTE_FILE_TIMEOUT_MS]);
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(new AbortController().signal);
  const closing = remoteRoomFetch(hang, grants, ROOM)(url).catch((error: unknown) => error);
  await Promise.resolve();
  grants.close(ROOM);
  expect(await closing).toMatchObject({ code: "closed" });
  grants.open(ROOM, { revoke });
  const caller = new AbortController();
  const left = remoteRoomFetch(
    hang,
    grants,
    ROOM,
  )(url, { signal: caller.signal }).catch((error: unknown) => error);
  caller.abort(new Error("left"));
  expect(await left).toMatchObject({ message: "left" });
});

it("keeps what is open in one place, and says when it changes", () => {
  const changed = vi.fn();
  const stop = grants.subscribe(changed);
  grants.close(ROOM);
  expect(changed).not.toHaveBeenCalled();
  expect(grants.lifetime(ROOM)).toBeUndefined();
  grants.open(ROOM, { revoke });
  const lifetime = grants.lifetime(ROOM);
  // Allowed again while open: the older permission is given back, what is running goes on.
  grants.open(ROOM, { revoke: () => {} });
  expect(revoke).toHaveBeenCalledOnce();
  expect(grants.lifetime(ROOM)).toBe(lifetime);
  expect(grants.holding(`${ROOM}index.ttl`)).toBe(ROOM);
  expect(grants.holding(`${ALICE}x`)).toBeUndefined();
  expect(grants.openRooms()).toEqual([ROOM]);
  grants.closeAll();
  expect(lifetime?.aborted).toBe(true);
  expect(grants.isOpen(ROOM)).toBe(false);
  expect(changed).toHaveBeenCalledTimes(3);
  expect(grants.snapshot()).toBe(3);
  stop();
  grants.open(ROOM, { revoke });
  expect(changed).toHaveBeenCalledTimes(3);
});

it("offers to open only a room folder in its one spelling, outside the own pod", () => {
  expect(remoteRoom(ROOM, BOB)).toBe(ROOM);
  // Other spellings come out as the one address that is asked about.
  expect(remoteRoom("HTTPS://ALICE.example:443/chat/rooms/club/", BOB)).toBe(ROOM);
  expect(remoteRoom(`${ROOM}index.ttl#it`, BOB)).toBe(ROOM);
  for (const address of [
    `${BOB}chat/rooms/mine/`,
    ALICE,
    `${ALICE}chat/rooms/`,
    `${ALICE}documents/`,
    `${ROOM}?as=me`,
    "https://user@alice.example/chat/rooms/club/",
    "javascript:alert(1)",
    "nonsense",
  ])
    expect(remoteRoom(address, BOB), address).toBeUndefined();
});

it("asks no private or local address for a person's name", async () => {
  for (const address of [
    "http://carol.example/#me",
    "https://localhost/#me",
    "https://printer.local/#me",
    "https://api.internal/#me",
    "https://192.168.0.1/#me",
    "https://[::1]/#me",
    "nonsense",
  ])
    expect(publicHost(address), address).toBe(false);
  expect(publicHost("https://carol.example/#me")).toBe(true);
  expect(await bob.profile("https://192.168.0.1/card#me")).toBe("192.168.0.1");
  expect(await bob.profile("nonsense")).toBe("Someone");
  expect(net.log).toEqual([]);
  // A pod on this machine, as in development, still names its own people.
  const local = new ChatClient(
    net.fetch,
    "http://localhost:3000/bob/",
    "http://localhost:3000/bob/card#me",
    net.fetch,
  );
  await local.profile("http://localhost:3000/alice/card#me");
  expect(net.log).toEqual(["GET http://localhost:3000/alice/card#me"]);
});

it("asks at most so many people for their name", async () => {
  await Promise.all(
    Array.from({ length: MAX_PROFILES + 5 }, (_, index) =>
      bob.profile(`https://p${index}.example/#me`),
    ),
  );
  expect(new Set(net.log).size).toBe(MAX_PROFILES);
  expect(await bob.profile("https://late.example/#me")).toBe("late.example");
});

it("says why it stayed away in words of its own", () => {
  expect(new RemoteRoomError("closed").message).toContain("has not been opened");
  expect(new RemoteRoomError("too-large").message).toContain("too large");
  expect(isClosedRoom({ url: ROOM, error: undefined })).toBe(false);
  expect(isClosedRoom(room)).toBe(false);
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("requires a LongChat descriptor in a registered folder outside Chat", async () => {
  const outside = `${ALICE}Orchard/`;
  await net.fetch(`${outside}index.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "<#it> a <https://jeswr.org/ns/pod-chat#ChatRoom>.",
  });
  grants.open(outside, { revoke });
  await expect(bob.room(outside)).rejects.toMatchObject({ code: "invalid-input" });
  expect(bob.knownRoom(outside)).toBeUndefined();
});

it("bounds SolidOS visitors from a shared room and never contacts a stranger it names", async () => {
  const outside = `${ALICE}Orchard/`;
  const entries = Array.from(
    { length: MAX_REMOTE_LIST + 1 },
    (_, n) =>
      `<#this> wf:participation <#id${n}>. <#id${n}> wf:participant <https://p${n}.example/#me>.`,
  );
  await net.fetch(`${outside}index.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
      <#this> a <http://www.w3.org/ns/pim/meeting#LongChat>. ${entries.join("\n")}`,
  });
  grants.open(outside, { revoke });
  const shared = await bob.room(outside);
  expect(shared.participants).toHaveLength(MAX_REMOTE_LIST);
  expect(shared.members).toEqual([]);
  net.log.length = 0;
  expect(await bob.profile("https://p0.example/#me")).toBe("p0.example");
  expect(net.log).toEqual([]);
});
