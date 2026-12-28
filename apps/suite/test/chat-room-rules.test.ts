// AUTHORED-BY Claude Opus 5.6
// A room's rules are of the kind its pod follows: rooms made before that are put right, and pods
// that never needed it are asked nothing for it.
import { afterEach, expect, it, vi } from "vitest";
import { ChatClient, type MendingNotes } from "../src/apps/chat/lib/client";
import { roomContainer } from "../src/apps/chat/lib/model";
import type { Opening } from "../src/apps/chat/lib/model/room-access";
import { closableFolders, describeOpenings } from "../src/apps/chat/lib/text/openings";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { AddressSet } from "../src/lib/chat-blocked";
import {
  ACL,
  ACP,
  alice,
  bob,
  carol,
  giving,
  owns,
  pod,
  reads,
  room,
  rootAcr,
  storage,
  withOldRules,
} from "./chat-acp-pod";

afterEach(() => vi.restoreAllMocks());
type Pod = ReturnType<typeof pod>;
const wacRoot = `<#o> a <${ACL}Authorization>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>;
  <${ACL}agent> <${alice}>; <${ACL}accessTo> <./>; <${ACL}default> <./>.`;
const open = (p: Pod, mendingNotes?: MendingNotes) => {
  const client = new ChatClient(p.fetch, storage, alice);
  if (mendingNotes) client.mendingNotes = mendingNotes;
  return client;
};
function notes() {
  const done = new Set<string>();
  const unsure: string[] = [];
  const kept: MendingNotes = {
    done: (url) => done.has(url),
    finished: (url) => void done.add(url),
    unsure: (url) => void unsure.push(url),
  };
  return { kept, done, unsure };
}
async function withRooms(names: readonly string[]) {
  const p = pod(rootAcr());
  const client = open(p);
  const urls: string[] = [];
  for (const name of names) {
    const made = await client.createRoom({ name, members: [bob] });
    await withOldRules(p, made.url, [alice, bob]);
    urls.push(made.url);
  }
  return { p, urls };
}
const rulesAsked = (p: Pod) => p.asked.filter((asked) => /\.(acr|acl)$/.test(asked));

it("puts rooms with rules of another kind right once, one after another", async () => {
  const { p, urls } = await withRooms(["One", "Two"]);
  const { kept, done, unsure } = notes();
  const client = open(p, kept);
  for (const url of urls) await client.room(url);
  // Reading a room asks nothing more of the pod.
  p.asked.length = 0;
  await client.room(urls[0] as string);
  expect(p.asked).toEqual([`GET ${urls[0]}index.ttl`]);
  await client.mendRooms();
  for (const url of urls) expect(await p.access(url)).toEqual({ [alice]: owns, [bob]: reads });
  const order = rulesAsked(p)
    .map((asked) => urls.findIndex((url) => asked.includes(url)))
    .filter((index) => index >= 0);
  expect(order).toEqual([...order].sort());
  expect([...done]).toEqual(urls);
  expect(unsure).toEqual([]);
  // A later visit remembers, and reads no rules at all.
  const later = open(p, kept);
  for (const url of urls) await later.room(url);
  p.asked.length = 0;
  await later.mendRooms();
  expect(p.asked).toEqual([]);
});

it("stops looking when the page is left, and goes on with the rest afterwards", async () => {
  const { p, urls } = await withRooms(["One", "Two"]);
  const client = open(p);
  for (const url of urls) await client.room(url);
  const left = new AbortController();
  left.abort();
  p.asked.length = 0;
  await client.mendRooms(left.signal);
  expect(p.asked).toEqual([]);
  await client.mendRooms();
  for (const url of urls) expect(Object.keys(await p.access(url))).toContain(bob);
});

it("tries a room it couldn't put right again on the next visit, not in this one", async () => {
  const { p, urls } = await withRooms(["One"]);
  const [url] = urls as [string];
  const { kept, done } = notes();
  const client = open(p, kept);
  await client.room(url);
  p.failing.add(`${url}.acr`);
  await client.mendRooms();
  p.failing.clear();
  p.asked.length = 0;
  await client.room(url);
  await client.mendRooms();
  expect(rulesAsked(p)).toEqual([]);
  expect(done.size).toBe(0);
  const next = open(p, kept);
  await next.room(url);
  await next.mendRooms();
  expect([...done]).toEqual([url]);
});

it("notes a room that others could read, and leaves its rules alone", async () => {
  const { p, urls } = await withRooms(["One"]);
  const [url] = urls as [string];
  const chat = `${storage}chat/`;
  await p.add(chat, giving(chat, `${ACP}PublicAgent`));
  const { kept, done } = notes();
  const unsure = vi.spyOn(kept, "unsure");
  const client = open(p, kept);
  await client.room(url);
  await client.mendRooms();
  expect(unsure).toHaveBeenCalledExactlyOnceWith(url, true);
  expect(done.size).toBe(0);
  expect(Object.keys(await p.access(url))).not.toContain(bob);
});

it("leaves a room to its owner when its list and its old rules name different people", async () => {
  const { p, urls } = await withRooms(["One"]);
  const [url] = urls as [string];
  await withOldRules(p, url, [alice, bob], [alice, bob, carol]);
  const { kept, done, unsure } = notes();
  const client = open(p, kept);
  await client.room(url);
  await client.mendRooms();
  expect(unsure).toEqual([url]);
  expect(done.size).toBe(0);
  // Without anywhere to note it, nothing else happens.
  const plain = open(p);
  await plain.room(url);
  await plain.mendRooms();
});

it("has a direct chat in order before it is opened again", async () => {
  const p = pod(rootAcr());
  const direct = await open(p).createDirect(bob);
  await withOldRules(p, direct.url, [alice, bob]);
  const client = open(p);
  // The list and the person can ask at the same time: it is done once.
  await client.room(direct.url);
  const [again] = await Promise.all([client.createDirect(bob), client.mendRooms()]);
  expect(again.url).toBe(direct.url);
  expect(await p.access(direct.url)).toEqual({ [alice]: owns, [bob]: reads });
  const writes = p.asked.filter((asked) => asked === `PUT ${direct.url}.acr`);
  expect(writes).toHaveLength(2);
});

it("asks a WAC pod for no more than it did, whether a room is listed, opened or written to", async () => {
  const p = pod(wacRoot, ".acl");
  const first = open(p);
  const made = await first.createRoom({ name: "Team", members: [bob] });
  const direct = await first.createDirect(bob);
  const { kept, done } = notes();
  const client = open(p, kept);
  p.asked.length = 0;
  await client.room(made.url);
  await client.room(direct.url);
  await client.mendRooms();
  await client.createDirect(bob);
  expect(rulesAsked(p)).toEqual([]);
  expect(done.size).toBe(0);
});

it("puts right only rooms this account made", async () => {
  const { p, urls } = await withRooms(["One"]);
  const guest = new ChatClient(p.fetch, storage, bob);
  await guest.room(urls[0] as string);
  p.asked.length = 0;
  await guest.mendRooms();
  expect(p.asked).toEqual([]);
});

it("remembers on this device what still has to be settled about a room", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  const local = new ChatLocalState(alice);
  const other = () => new ChatLocalState(alice);
  expect(local.accessMark(room)).toBeUndefined();
  local.setAccessMark(room, "elsewhere");
  expect(other().accessMark(room)).toBe("elsewhere");
  expect(other().accessUnchecked(room)).toBe(false);
  local.setAccessUnchecked(room, true);
  expect(other().accessMark(room)).toBe("unchecked");
  local.setAccessUnchecked(room, false);
  expect(other().accessMark(room)).toBeUndefined();
  expect(local.roomMended(room)).toBe(false);
  local.setRoomMended(room);
  expect(other().roomMended(room)).toBe(true);
  expect(new ChatLocalState(bob).roomMended(room)).toBe(false);
  expect([...kept.keys()]).toEqual([`solid-suite:chat:v1:mended:${JSON.stringify([alice, room])}`]);
  vi.unstubAllGlobals();
});

it("finds an address however it is spelled", () => {
  const set = new AddressSet(["https://bob.example/%7Ebob#me"]);
  expect(set.has("https://bob.example/%7Ebob#me")).toBe(true);
  expect(set.has("https://BOB.example:443/%7ebob#me")).toBe(true);
  expect(set.has("https://bob.example/carol#me")).toBe(false);
  expect([...set]).toEqual(["https://bob.example/%7Ebob#me"]);
  expect(set.has("http://bob.example/~bob#me")).toBe(true);
  expect(set.has("https://bob.example./~bob#me")).toBe(true);
  expect(new AddressSet([]).has("https://bob.example/")).toBe(false);
});

const chat = `${roomContainer(storage)}chat/`;
const say = (...openings: Opening[]) =>
  describeOpenings(openings, storage, (webId) => new URL(webId).host.split(".")[0] as string);
it.each<[Opening[], string, string[]]>([
  [
    [{ folder: chat, to: "anyone", people: [] }],
    "anyone on the web can open your Chat folder",
    [chat],
  ],
  [
    [{ folder: `${chat}rooms/`, to: "signed-in", people: [] }],
    "anyone signed in to a Solid account can open the rooms folder in your Chat folder",
    [`${chat}rooms/`],
  ],
  [
    [
      { folder: chat, to: "people", people: [bob] },
      { folder: storage, to: "group", people: [] },
    ],
    "bob can open your Chat folder, and a group of people can open your whole pod",
    [],
  ],
  [
    [{ folder: room, to: "people", people: [alice, bob, carol] }],
    "alice, bob and carol can open this room's folder",
    [],
  ],
  [
    ["a", "b"].map((name) => ({
      folder: `${room}members/${name}/`,
      to: "people",
      people: [alice, bob, carol, "https://dave.example/"],
    })),
    "alice, bob, carol and 1 other person can open a folder in this room",
    [],
  ],
  [
    [
      {
        folder: chat,
        to: "people",
        people: [alice, bob, carol, "https://dave.example/", "https://erin.example/"],
      },
      { folder: chat, to: "unclear", people: [] },
    ],
    "alice, bob, carol and 2 other people can open your Chat folder, and Chat can't tell who can open your Chat folder",
    [chat],
  ],
])("says plainly who can open which folder (%#)", (openings, words, closable) => {
  expect(say(...openings)).toBe(words);
  expect(closableFolders(openings, storage)).toEqual(closable);
});
