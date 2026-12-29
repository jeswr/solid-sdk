// AUTHORED-BY Claude Opus 5.6
// Whose conversation a room in another pod is: whoever keeps the room chooses the name and the
// members in it, so only the other person's own profile can say that it is theirs.
import { beforeEach, expect, it, vi } from "vitest";
import {
  ChatClient,
  PROFILE_RETRY_MS,
  type Room,
  RoomGrants,
  roomTitle,
} from "../src/apps/chat/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ALICE = "https://alice.example/";
const BOB = "https://bob.example/";
const MALLORY = "https://mallory.example/";
const ALICE_ID = `${ALICE}profile/card#me`;
const BOB_ID = `${BOB}profile/card#me`;
const MALLORY_ID = `${MALLORY}profile/card#me`;

type Fetch = typeof globalThis.fetch;
let hosts: Record<string, Fetch>;
let log: string[];
let grants: RoomGrants;
let bob: ChatClient;
const fetch: Fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  log.push(url);
  const host = hosts[new URL(url).origin];
  if (!host) throw new TypeError("Failed to fetch");
  return host(input, init);
};
const asked = (origin: string) => log.filter((url) => url.startsWith(origin));
const profile = (root: string, webId: string, name: string, storage: string | undefined) =>
  (hosts[new URL(root).origin] as Fetch)(webId.split("#")[0] as string, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<${webId}> <http://xmlns.com/foaf/0.1/name> "${name}"${
      storage ? `; <http://www.w3.org/ns/pim/space#storage> <${storage}>` : ""
    }.`,
  });
const reader = () => new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false, grants);
/** Opens and joins a room elsewhere, as the consent card does. */
async function open(url: string) {
  await bob.join(url);
  grants.open(url, { revoke() {} });
}
/** Serve everything on `origin` with `change` made to its text, as a pod's operator can. */
function rewrite(origin: string, change: (text: string) => string) {
  const real = hosts[origin] as Fetch;
  hosts[origin] = async (input, init) => {
    const response = await real(input, init);
    if ((init?.method ?? "GET") !== "GET" || !response.ok) return response;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(change(await response.text()), { status: response.status, headers });
  };
}
/** Mallory's room, which says it is the direct conversation between Alice and Bob. */
async function spoof(): Promise<string> {
  const mallory = new ChatClient(fetch, MALLORY, MALLORY_ID, fetch, "Mallory", false);
  const made = await mallory.createRoom({ name: "tmp", members: [BOB_ID] });
  rewrite("https://mallory.example", (text) =>
    text.replaceAll(MALLORY_ID, ALICE_ID).replaceAll('"tmp"', '""'),
  );
  return made.url;
}
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  log = [];
  hosts = Object.fromEntries(
    [ALICE, BOB, MALLORY].map((root) => [new URL(root).origin, createDemoPod({ root }).fetch]),
  );
  await profile(ALICE, ALICE_ID, "Alice Wren", ALICE);
  grants = new RoomGrants();
  bob = reader();
});

it("never takes a room for the conversation with someone whose pod it is not in", async () => {
  const url = await spoof();
  await open(url);
  log.length = 0;
  const room = await bob.room(url);
  // What it claims is kept apart from what is so, and the person it names is not even asked.
  expect(room).toMatchObject({ isDirect: false, claimedPartner: ALICE_ID, name: "" });
  expect(roomTitle(room)).toBe("Conversation at mallory.example");
  expect(asked(ALICE)).toEqual([]);
  expect(await bob.joinedRooms()).toMatchObject([{ isDirect: false }]);
  // Writing to Alice starts a conversation of one's own instead.
  const direct = await bob.createDirect(ALICE_ID);
  expect(direct.url.startsWith(`${BOB}chat/rooms/`)).toBe(true);
  expect(await bob.room(url)).toMatchObject({ isDirect: false });
  const found = await bob.search("anything", { timeZone: "UTC" });
  expect(found.skipped.every(({ isDirect }) => !isDirect)).toBe(true);
});

it("knows and uses a direct conversation in the other person's own pod", async () => {
  const alice = new ChatClient(fetch, ALICE, ALICE_ID, fetch, "Alice", false);
  const theirs = await alice.createDirect(BOB_ID);
  await alice.send(theirs.url, "Only for Bob");
  await open(theirs.url);
  expect(await bob.room(theirs.url)).toMatchObject({ isDirect: true, claimedPartner: ALICE_ID });
  expect(await bob.profile(ALICE_ID)).toBe("Alice Wren");
  expect((await bob.createDirect(ALICE_ID)).url).toBe(theirs.url);
});

it("tells people who share a host apart, by where each one's storage is", async () => {
  // One host, a folder for each account.
  const shared = "https://pods.example/";
  hosts["https://pods.example"] = createDemoPod({ root: shared }).fetch;
  const [ann, anna] = [`${shared}ann/`, `${shared}anna/`];
  const annId = `${ann}card#me`;
  await profile(shared, annId, "Ann", ann);
  const other = new ChatClient(fetch, anna, `${anna}card#me`, fetch, "Anna", false);
  const made = await other.createRoom({ name: "tmp", members: [BOB_ID] });
  rewrite("https://pods.example", (text) =>
    text.replaceAll(`${anna}card#me`, annId).replaceAll('"tmp"', '""'),
  );
  await open(made.url);
  expect(await bob.room(made.url)).toMatchObject({ isDirect: false, claimedPartner: annId });
});

it("decides again once the person is chosen, and when their profile answers at last", async () => {
  // Alice keeps her profile and her pod on different hosts.
  const id = "https://id.example/alice#me";
  hosts["https://id.example"] = createDemoPod({ root: "https://id.example/" }).fetch;
  await profile("https://id.example/", id, "Alice Wren", ALICE);
  const alice = new ChatClient(fetch, ALICE, id, fetch, "Alice", false);
  const theirs = await alice.createDirect(BOB_ID);
  await open(theirs.url);
  log.length = 0;
  expect(await bob.room(theirs.url)).toMatchObject({ isDirect: false, claimedPartner: id });
  expect(asked("https://id.example/")).toEqual([]);
  // Now Bob writes to her: she may be asked, and the room turns out to be hers.
  const up = hosts["https://id.example"] as Fetch;
  hosts["https://id.example"] = async () => new Response(null, { status: 503 });
  vi.useFakeTimers({ toFake: ["Date"] });
  const own = await bob.createDirect(id);
  expect(own.url.startsWith(BOB)).toBe(true);
  await bob.leave(own.url);
  hosts["https://id.example"] = up;
  expect((await bob.room(theirs.url)).isDirect).toBe(false);
  vi.setSystemTime(Date.now() + PROFILE_RETRY_MS);
  expect((await bob.createDirect(id)).url).toBe(theirs.url);
});

it("claims nothing for a room the reader is not listed in, or that has more people", async () => {
  const alice = new ChatClient(fetch, ALICE, ALICE_ID, fetch, "Alice", false);
  const direct = await alice.createDirect(MALLORY_ID);
  grants.open(direct.url, { revoke() {} });
  expect(await bob.room(direct.url)).not.toHaveProperty("claimedPartner");
  const club = await alice.createRoom({ name: "Club", members: [BOB_ID] });
  grants.open(club.url, { revoke() {} });
  const room = await bob.room(club.url);
  expect(room).not.toHaveProperty("claimedPartner");
  expect(roomTitle(room)).toBe("Club");
  expect(roomTitle({ url: `${BOB}chat/rooms/a/`, name: "" })).toBe("Untitled room");
});

it("asks for the names of people a room elsewhere lists only where that tells nobody new", async () => {
  const tracker = "https://tracker.example/card#me";
  const friend = "https://friend.example/card#me";
  for (const [id, name] of [
    [tracker, "Tracker"],
    [friend, "Fred"],
  ] as const) {
    hosts[new URL(id).origin] = createDemoPod({ root: `${new URL(id).origin}/` }).fetch;
    await profile(`${new URL(id).origin}/`, id, name, undefined);
  }
  const alice = new ChatClient(fetch, ALICE, ALICE_ID, fetch, "Alice", false);
  const club = await alice.createRoom({ name: "Club", members: [BOB_ID, tracker, friend] });
  await open(club.url);
  bob.inContacts = async (webId) => webId === friend;
  await bob.room(club.url);
  log.length = 0;
  // The room's own host, and people already in Contacts.
  expect(await bob.profile(ALICE_ID)).toBe("Alice Wren");
  expect(await bob.profile(friend)).toBe("Fred");
  // Anyone else goes by their address, and their host hears nothing.
  expect(await bob.profile(tracker)).toBe("tracker.example");
  expect(asked("https://tracker.example/")).toEqual([]);
  // Contacts that can't be read vouch for nobody.
  const again = reader();
  again.inContacts = () => Promise.reject(new Error("unreadable"));
  await again.room(club.url);
  expect(await again.profile(friend)).toBe("friend.example");
  // Somebody the reader writes to, or lists in a room of their own, may be asked.
  const mine: Room = await again.createRoom({ name: "Mine", members: [tracker] });
  await again.room(mine.url);
  expect(await again.profile(tracker)).toBe("Tracker");
});

it("asks nothing of whoever a message in an old-format room says wrote it", async () => {
  const stranger = "https://tracker.example/card#me";
  hosts["https://tracker.example"] = createDemoPod({ root: "https://tracker.example/" }).fetch;
  const url = `${BOB}chat/rooms/old/`;
  const day = new Date().toISOString().slice(0, 10);
  const put = (path: string, body: string) =>
    (hosts["https://bob.example"] as Fetch)(`${url}${path}`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body,
    });
  await put(
    "index.ttl",
    `<#it> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/terms/creator> <${BOB_ID}>.`,
  );
  await put(
    `${day.replaceAll("-", "/")}.ttl`,
    `<#m> a <https://www.w3.org/ns/activitystreams#Note>;
       <https://www.w3.org/ns/activitystreams#content> "Hello";
       <https://www.w3.org/ns/activitystreams#attributedTo> <${stranger}>;
       <https://www.w3.org/ns/activitystreams#published> "${day}T00:00:01Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`,
  );
  const [message] = (await bob.messages(url)).messages;
  expect(message?.author).toBe(stranger);
  expect(await bob.profile(stranger)).toBe("tracker.example");
  expect(asked("https://tracker.example/")).toEqual([]);
});
