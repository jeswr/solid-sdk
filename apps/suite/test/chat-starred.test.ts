// AUTHORED-BY Claude Opus 5.6
import { Store } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  addStar,
  ChatIoError,
  loadStarred,
  messageDay,
  type NewStar,
  parseChat,
  readStarred,
  removeStar,
  type StarChange,
  saveStarred,
  serializeChat,
  starredFolder,
  starredUrl,
} from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { PrivateContainerError } from "../src/lib/private-container";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const ROOM = `${ROOT}chat/rooms/garden/`;
const LIST = starredUrl(ROOT);
const AT = new Date("2026-12-24T10:00:00.000Z");
const star = (name: string, more: Partial<NewStar> = {}): NewStar => ({
  id: `${ROOM}2026/12/01.ttl#${name}`,
  room: ROOM,
  author: BOB,
  published: "2026-12-01T09:00:00.000Z",
  inReplyTo: undefined,
  preview: `About ${name}`,
  ...more,
});
let pod: ReturnType<typeof createDemoPod>;
const secure = vi.fn(async (_folder: string, _created: boolean) => {});
const save = (change: Partial<StarChange>, fetch: typeof globalThis.fetch = pod.fetch) =>
  saveStarred(fetch, ROOT, ME, { at: AT, secure, ...change });
beforeEach(() => {
  secure.mockReset().mockResolvedValue(undefined);
  pod = createDemoPod({ root: ROOT });
});
afterEach(() => vi.restoreAllMocks());

it("keeps stars in an owner-only folder, the newest message first, for every device to read", async () => {
  expect(LIST).toBe(`${ROOT}settings/chat-starred/messages.ttl`);
  expect(await loadStarred(pod.fetch, ROOT, ME)).toEqual([]);
  const reply = star("reply", {
    inReplyTo: `${ROOM}2026/12/01.ttl#beans`,
    published: "2026-12-02T09:00:00.000Z",
  });
  expect(await save({ star: star("beans") })).toEqual([
    { ...star("beans"), starred: AT.toISOString() },
  ]);
  // Sealed when made, checked afterwards: each time before anything is written in it.
  expect(secure.mock.calls).toEqual([[starredFolder(ROOT), true]]);
  await save({ star: reply });
  expect(secure.mock.calls[1]).toEqual([starredFolder(ROOT), false]);
  const both = [reply, star("beans")].map((one) => ({ ...one, starred: AT.toISOString() }));
  expect(await loadStarred(pod.fetch, ROOT, ME)).toEqual(both);
  // Twice is once, and nothing is written for it.
  const fetch = vi.fn(pod.fetch);
  expect(await save({ star: reply, at: new Date() }, fetch)).toEqual(both);
  expect(fetch.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  // Taking one away needs no private folder, and leaves nothing about the message behind.
  secure.mockRejectedValue(new PrivateContainerError("Chat"));
  expect((await save({ unstar: reply.id })).map(({ id }) => id)).toEqual([star("beans").id]);
  expect(await (await pod.fetch(LIST)).text()).not.toContain("reply");
  expect(await save({ unstar: reply.id })).toHaveLength(1);
});

it("uses schema.org and ActivityStreams terms only", async () => {
  await save({ star: star("beans") });
  const text = await (await pod.fetch(LIST)).text();
  const terms = new Set([...(await parseChat(text, LIST))].map((q) => q.predicate.value));
  expect([...terms].sort()).toEqual([
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
    "https://schema.org/agent",
    "https://schema.org/object",
    "https://www.w3.org/ns/activitystreams#attributedTo",
    "https://www.w3.org/ns/activitystreams#context",
    "https://www.w3.org/ns/activitystreams#items",
    "https://www.w3.org/ns/activitystreams#published",
    "https://www.w3.org/ns/activitystreams#summary",
  ]);
});

it("writes nothing when the folder can't be kept private", async () => {
  secure.mockRejectedValue(new PrivateContainerError("Chat"));
  await expect(save({ star: star("beans") })).rejects.toBeInstanceOf(PrivateContainerError);
  expect((await pod.fetch(LIST)).status).toBe(404);
});

it("makes a change again on what won a race, once", async () => {
  let races = 1;
  const racing: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input) === LIST && races-- > 0)
      await save({ star: star("other") });
    return pod.fetch(input, init);
  };
  expect((await save({ star: star("beans") }, racing)).map(({ preview }) => preview)).toEqual([
    "About beans",
    "About other",
  ]);
  const lost: typeof globalThis.fetch = async (input, init) =>
    init?.method === "PUT" ? new Response(null, { status: 412 }) : pod.fetch(input, init);
  await expect(save({ star: star("third") }, lost)).rejects.toBeInstanceOf(ChatIoError);
  const down: typeof globalThis.fetch = async () => new Response(null, { status: 503 });
  await expect(loadStarred(down, ROOT, ME)).rejects.toMatchObject({ status: 503 });
});

it("reads only the owner's own, whole records, and copies before it changes", async () => {
  const empty = new Store();
  const list = addStar(
    LIST,
    empty,
    ME,
    star("beans", { author: undefined, published: undefined }),
    AT,
  );
  expect(empty.size).toBe(0);
  expect(readStarred(LIST, list, ME)).toMatchObject([{ author: undefined, published: undefined }]);
  expect(readStarred(LIST, list, BOB)).toEqual([]);
  const text = await serializeChat(list);
  // One that names no message, or whose room is missing, is no star.
  for (const missing of [
    "https://schema.org/object",
    "https://www.w3.org/ns/activitystreams#context",
  ]) {
    const broken = new Store(
      [...(await parseChat(text, LIST))].filter(
        ({ predicate }) => predicate.value !== missing,
      ) as never,
    );
    expect(readStarred(LIST, broken, ME)).toEqual([]);
  }
  // Two devices may have starred it at once: it shows once, and goes at once.
  const twice = new Store([...list, ...addStar(LIST, new Store(), ME, star("beans"), AT)]);
  expect(readStarred(LIST, twice, ME)).toHaveLength(1);
  expect(readStarred(LIST, removeStar(LIST, twice, star("beans").id), ME)).toEqual([]);
  expect(twice.size).toBeGreaterThan(0);
  expect(() => addStar(LIST, empty, ME, star("x", { room: "javascript:1" }), AT)).toThrow();
});

it("is asked for and saved through the client, for the account alone", async () => {
  const client = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice", false, undefined, "demo");
  expect(await client.starredMessages()).toEqual([]);
  expect(await client.saveStar({ star: star("beans") })).toHaveLength(1);
  expect(await client.starredMessages()).toMatchObject([{ preview: "About beans" }]);
  expect(await client.saveStar({ unstar: star("beans").id })).toEqual([]);
});

it.each([
  [`${ROOM}2026/12/01.ttl#a`, "2026-12-01"],
  [`${ROOM}members/abc/2026/02/28.ttl#a`, "2026-02-28"],
  ["https://alice.example/chat/2025/07/09/chat.ttl#Msg1", "2025-07-09"],
  [`${ROOM}2026/13/01.ttl#a`, undefined],
  [`${ROOM}index.ttl#it`, undefined],
])("tells the day of %s", (id, day) => {
  expect(messageDay(id)?.toISOString().slice(0, 10)).toBe(day);
});

it("lists messages without a time last, and those of one moment in a fixed order", async () => {
  await save({ star: star("undated", { published: undefined }) });
  await save({ star: star("b") });
  await save({ star: star("a") });
  await save({ star: star("also-undated", { published: undefined }) });
  const names = (await loadStarred(pod.fetch, ROOT, ME)).map(({ id }) => id.split("#")[1]);
  expect(names).toEqual(["a", "b", "also-undated", "undated"]);
});

it("reads a star whose record has lost its text", () => {
  const added = addStar(LIST, new Store(), ME, star("beans"), AT);
  const summary = "https://www.w3.org/ns/activitystreams#summary";
  const bare = new Store([...added].filter(({ predicate }) => predicate.value !== summary));
  expect(readStarred(LIST, bare, ME)).toMatchObject([{ id: star("beans").id, preview: "" }]);
});
