// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  loadLatestMessage,
  MAX_LATEST_FOLDERS,
  memberContainer,
  roomIndex,
} from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.demo.pod/";
const ME = `${ROOT}profile/card#me`;
const BOB = "https://bob.example.org/profile/card#me";
const NOW = new Date("2026-11-20T12:00:00Z");
const turtle = { "content-type": "text/turtle" };
let pod: ReturnType<typeof createDemoPod>;
let client: ChatClient;
let bob: ChatClient;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-01T09:00:00Z"));
  pod = createDemoPod({ root: ROOT });
  client = new ChatClient(pod.fetch, ROOT, ME);
  bob = new ChatClient(pod.fetch, ROOT, BOB);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const at = (value: string) => ({ at: new Date(value) });

it("summarises a room from one read of its last week: unread, newest message and older days", async () => {
  const room = await client.createRoom({ name: "Garden", members: [BOB] });
  await client.send(room.url, "Long ago", at("2026-08-02T09:00:00Z"));
  vi.setSystemTime(NOW);
  await client.send(room.url, "Lovely", at("2026-11-19T08:00:00Z"));
  const beans = await bob.send(room.url, "Beans are up", at("2026-11-19T09:00:00Z"));
  const gone = await bob.send(room.url, "Oops", at("2026-11-19T11:00:00Z"));
  await bob.remove(room.url, gone.id);
  const read = vi.spyOn(client, "messages");
  const summaries = await client.roomSummaries([room]);
  expect(summaries).toEqual({ [room.url]: { unread: 1, latest: beans, older: true } });
  // The same read the unread count has always used: nothing extra per room.
  expect(read).toHaveBeenCalledTimes(1);
  // A room made this week has no older days to look through.
  const fresh = await client.createRoom({ name: "Fresh", members: [] });
  expect((await client.roomSummaries([fresh]))[fresh.url]).toEqual({ unread: 0, older: false });
});

it("counts what came before one's own message in the room as read, whoever kept a read position", async () => {
  vi.setSystemTime(NOW);
  const room = await client.createRoom({ name: "Garden", members: [BOB] });
  const beans = await bob.send(room.url, "Beans are up", at("2026-11-20T09:00:00Z"));
  const unread = async () => (await client.roomSummaries([room]))[room.url]?.unread;
  // A reply in a thread says nothing about the rest of the room.
  await client.send(room.url, "Which beans?", {
    ...at("2026-11-20T09:30:00Z"),
    inReplyTo: beans.id,
  });
  expect(await unread()).toBe(1);
  await client.send(room.url, "Lovely", at("2026-11-20T10:00:00Z"));
  expect(await unread()).toBe(0);
  await bob.send(room.url, "Come and see", at("2026-11-20T11:00:00Z"));
  expect(await unread()).toBe(1);
});

it("finds a quiet room's latest message through its newest folders, once", async () => {
  const room = await client.createRoom({ name: "Quiet", members: [BOB] });
  await client.send(room.url, "First", at("2026-08-02T09:00:00Z"));
  await bob.send(room.url, "Second", at("2026-08-03T09:00:00Z"));
  // Sent in the same instant: the address decides, the same way everywhere.
  await client.send(room.url, "Third too", { ...at("2026-08-03T10:00:00Z"), id: "a" });
  const last = await client.send(room.url, "Third", { ...at("2026-08-03T10:00:00Z"), id: "b" });
  vi.setSystemTime(NOW);
  expect((await client.roomSummaries([room]))[room.url]).toEqual({ unread: 0, older: true });
  const fetch = vi.fn(pod.fetch);
  client = new ChatClient(fetch, ROOT, ME);
  expect(await client.latestMessage(room.url)).toMatchObject({ id: last.id, content: "Third" });
  // The index, then a container per level and one day for each of the two members.
  expect(fetch.mock.calls.length).toBeLessThanOrEqual(9);
  const reads = fetch.mock.calls.length;
  await client.latestMessage(room.url);
  expect(fetch).toHaveBeenCalledTimes(reads);
  // Editing or deleting it asks again.
  await client.messages(room.url, { before: new Date("2026-08-04T00:00:00Z") });
  await client.edit(room.url, last.id, "Third, edited");
  expect((await client.latestMessage(room.url))?.content).toBe("Third, edited");
  await client.remove(room.url, last.id);
  expect((await client.latestMessage(room.url))?.content).toBe("Third too");
});

it("asks again after a failed lookup, and finds nothing in an empty room", async () => {
  const room = await client.createRoom({ name: "Empty", members: [] });
  expect(await client.latestMessage(room.url)).toBeUndefined();
  let down = true;
  client = new ChatClient(
    async (...args) => (down ? new Response(null, { status: 503 }) : pod.fetch(...args)),
    ROOT,
    ME,
  );
  await expect(client.latestMessage(room.url)).rejects.toMatchObject({ status: 503 });
  down = false;
  await client.send(room.url, "Hello");
  expect((await client.latestMessage(room.url))?.content).toBe("Hello");
});

it("ignores a message another member put in someone's name", async () => {
  const room = await client.createRoom({ name: "Forged", members: [BOB] });
  await client.send(room.url, "Real", at("2026-08-02T09:00:00Z"));
  const container = await memberContainer(room.url, BOB);
  await pod.fetch(`${container}2026/08/05.ttl`, {
    method: "PUT",
    headers: turtle,
    body: `@prefix as: <https://www.w3.org/ns/activitystreams#>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<#x> a as:Note; as:attributedTo <${ME}>; as:content "Forged"; as:published "2026-08-05T09:00:00Z"^^xsd:dateTime.`,
  });
  expect((await client.latestMessage(room.url))?.content).toBe("Real");
});

it("reads the older single-folder layout and a SolidOS chat, and leaves a very large room alone", async () => {
  const put = (url: string, body: string) =>
    pod.fetch(url, { method: "PUT", headers: turtle, body });
  const solid = `${ROOT}public/chat/`;
  await put(
    roomIndex(solid),
    `<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/elements/1.1/title> "Old".`,
  );
  await put(
    `${solid}2026/07/09/chat.ttl`,
    `@prefix sioc: <http://rdfs.org/sioc/ns#>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<../../../index.ttl#this> <http://www.w3.org/2005/01/wf/flow#message> <#m>.
<#m> sioc:content "From SolidOS"; dct:created "2026-07-09T09:00:00Z"^^xsd:dateTime; foaf:maker <${BOB}>.`,
  );
  expect((await client.latestMessage(solid))?.content).toBe("From SolidOS");
  expect(await client.dayBefore(solid, NOW)).toEqual(new Date("2026-07-09T00:00:00Z"));
  const everyone = Array.from(
    { length: MAX_LATEST_FOLDERS },
    (_, index) => `https://p${index}.example/#me`,
  );
  const room = await client.createRoom({ name: "Town", members: everyone });
  await client.send(room.url, "Hello all");
  const fetch = vi.fn(pod.fetch);
  expect(await loadLatestMessage(fetch, room.url, { reader: ME })).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await client.dayBefore(room.url, NOW)).toBeUndefined();
});

it("finds the newest day up to a date, over a quiet month, year or none at all", async () => {
  vi.setSystemTime(new Date("2025-01-01T09:00:00Z"));
  const room = await client.createRoom({ name: "Quiet", members: [BOB] });
  const before = async (day: string) =>
    (await client.dayBefore(room.url, new Date(`${day}T00:00:00Z`)))?.toISOString().slice(0, 10);
  expect(await client.dayBefore(room.url, NOW)).toBeNull();
  await client.send(room.url, "First", at("2025-03-31T09:00:00Z"));
  await bob.send(room.url, "Second", at("2025-11-20T09:00:00Z"));
  await client.send(room.url, "Third", at("2026-08-03T09:00:00Z"));
  vi.setSystemTime(NOW);
  expect(await before("2026-11-20")).toBe("2026-08-03");
  expect(await before("2026-08-03")).toBe("2026-08-03");
  expect(await before("2026-08-02")).toBe("2025-11-20");
  expect(await before("2025-11-19")).toBe("2025-03-31");
  expect(await client.dayBefore(room.url, new Date("2025-03-30T00:00:00Z"))).toBeNull();
});

it("finds the oldest day from a date on, in the same way", async () => {
  vi.setSystemTime(new Date("2025-01-01T09:00:00Z"));
  const room = await client.createRoom({ name: "Quiet", members: [BOB] });
  const after = async (day: string) =>
    (await client.dayAfter(room.url, new Date(`${day}T00:00:00Z`)))?.toISOString().slice(0, 10);
  expect(await client.dayAfter(room.url, new Date())).toBeNull();
  await client.send(room.url, "First", at("2025-03-31T09:00:00Z"));
  await bob.send(room.url, "Second", at("2025-11-20T09:00:00Z"));
  await client.send(room.url, "Third", at("2026-08-03T09:00:00Z"));
  vi.setSystemTime(NOW);
  expect(await after("2020-01-01")).toBe("2025-03-31");
  expect(await after("2025-03-31")).toBe("2025-03-31");
  // Nothing more in that month, nor in that writer's year: on to the other member's folder.
  expect(await after("2025-04-01")).toBe("2025-11-20");
  expect(await after("2025-12-31")).toBe("2026-08-03");
  expect(await client.dayAfter(room.url, new Date("2026-08-04T00:00:00Z"))).toBeNull();
});

it("matches what a reader sees: chip titles and file names, never the addresses behind them", async () => {
  vi.setSystemTime(NOW);
  const room = await client.createRoom({ name: "Search", members: [] });
  await client.send(
    room.url,
    'See @[Sowing dates](https://alice.demo.pod/tasks/orchard.ttl#it "chip:task")',
  );
  const search = async (query: string) => (await client.search(query, { timeZone: "UTC" })).results;
  const [hit] = await search("sowing");
  expect(hit?.snippet).toEqual({ text: "See Sowing dates", ranges: [[4, 10]] });
  expect(await search("orchard")).toEqual([]);
  // It still counts as a message with a link.
  expect(await search("has:link sowing")).toHaveLength(1);
});

it("knows a name once it has been read, and one's own from the start", async () => {
  client = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice");
  expect(client.knownName(ME)).toBe("Alice");
  expect(client.knownName(BOB)).toBeUndefined();
  const name = await client.profile(BOB);
  expect(client.knownName(BOB)).toBe(name);
});

it("keeps a deleted reply in its thread", async () => {
  vi.setSystemTime(NOW);
  const room = await client.createRoom({ name: "Garden", members: [] });
  const root = await client.send(room.url, "Beans are up", at("2026-11-20T09:00:00Z"));
  const reply = await client.send(room.url, "Lovely", {
    ...at("2026-11-20T10:00:00Z"),
    inReplyTo: root.id,
  });
  await client.remove(room.url, reply.id);
  const { messages } = await client.messages(room.url);
  expect(messages.find(({ id }) => id === reply.id)).toMatchObject({
    deleted: true,
    inReplyTo: root.id,
  });
});
