// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it, vi } from "vitest";
import {
  ChatClient,
  formerAttachment,
  ownAttachment,
  type Room,
} from "../src/apps/chat/lib/client";
import {
  ChatIoError,
  createRoom,
  deleteAttachment,
  memberContainer,
  NS,
  roomIndex,
  uploadAttachment,
} from "../src/apps/chat/lib/model";
import { loadRoomFiles } from "../src/apps/chat/lib/model/extras";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.example/";
const ALICE = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
const ROOM = `${ROOT}chat/rooms/team/`;
const AT = new Date("2026-11-11T12:00:00Z");
afterEach(() => vi.restoreAllMocks());
const file = (name: string) => Object.assign(new Blob(["x"], { type: "text/plain" }), { name });

it("deletes a file the actor attached, and only from their own member folder", async () => {
  const pod = createDemoPod({ root: ROOT });
  await createRoom(pod.fetch, ROOT, "team", {
    name: "Team",
    creator: ALICE,
    created: AT,
    members: [BOB],
  });
  const mine = await uploadAttachment(pod.fetch, ROOM, ALICE, file("plan.pdf"));
  const theirs = await uploadAttachment(pod.fetch, ROOM, BOB, file("notes.txt"));
  // Alice may not delete Bob's file through Chat, even though her pod would let her.
  await expect(deleteAttachment(pod.fetch, ROOM, ALICE, theirs)).rejects.toMatchObject({
    code: "invalid-input",
  });
  await deleteAttachment(pod.fetch, ROOM, ALICE, mine);
  expect((await loadRoomFiles(pod.fetch, ROOM, { reader: ALICE })).files).toEqual([theirs]);
  // Already gone counts as deleted.
  await deleteAttachment(pod.fetch, ROOM, ALICE, mine);
  // Someone who is not a member has no folder to delete from.
  await expect(
    deleteAttachment(pod.fetch, ROOM, "https://eve.example/#me", theirs),
  ).rejects.toMatchObject({ code: "not-author" });
});

it("refuses anything but a file Chat named, directly in the actor's folder", async () => {
  const pod = createDemoPod({ root: ROOT });
  await createRoom(pod.fetch, ROOT, "team", {
    name: "Team",
    creator: ALICE,
    created: AT,
    members: [],
  });
  const own = await memberContainer(ROOM, ALICE);
  const fetch = vi.fn(pod.fetch);
  for (const url of [
    own,
    `${own}2026/11/11.ttl`,
    `${own}2026/`,
    `${own}.acl`,
    `${own}a.ttl`,
    `${own}a%2Fb.pdf`,
    `${own}a.pdf?x=1`,
    `${own}a.pdf#x`,
    `${own}../x.pdf`,
    `${ROOM}x.pdf`,
    `${roomIndex(ROOM)}`,
    `${ROOT}elsewhere.pdf`,
  ])
    await expect(deleteAttachment(fetch, ROOM, ALICE, url), url).rejects.toMatchObject({
      code: "invalid-input",
    });
  expect(fetch.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
});

it("refuses v1 rooms and reports a failed delete", async () => {
  const pod = createDemoPod({ root: ROOT });
  const v1 = `${ROOT}chat/rooms/old/`;
  await pod.fetch(roomIndex(v1), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<${roomIndex(v1)}#it> a <${NS.MEETING}LongChat>; <${NS.DCT}creator> <${ALICE}>.`,
  });
  await expect(deleteAttachment(pod.fetch, v1, ALICE, `${v1}ab-x.pdf`)).rejects.toMatchObject({
    code: "invalid-input",
  });
  await createRoom(pod.fetch, ROOT, "team", {
    name: "Team",
    creator: ALICE,
    created: AT,
    members: [],
  });
  const mine = await uploadAttachment(pod.fetch, ROOM, ALICE, file("plan.pdf"));
  const failing: typeof fetch = async (target, init) =>
    init?.method === "DELETE" ? new Response(null, { status: 500 }) : pod.fetch(target, init);
  await expect(deleteAttachment(failing, ROOM, ALICE, mine)).rejects.toBeInstanceOf(ChatIoError);
});

it("deletes through the client, and knows which files are the reader's own", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ALICE);
  const room = await client.createRoom({ name: "Team", members: [BOB] });
  const mine = await client.attach(room.url, file("plan.pdf"));
  const own = await memberContainer(room.url, ALICE);
  const theirs = `${await memberContainer(room.url, BOB)}ab-x.pdf`;
  expect(ownAttachment(room, ALICE, mine)).toBe(true);
  expect(ownAttachment(room, ALICE, theirs)).toBe(false);
  expect(ownAttachment(room, ALICE, `${own}2026/11/x.pdf`)).toBe(false);
  expect(ownAttachment(room, BOB, mine)).toBe(false);
  const { memberContainers: _, ...v1 } = room;
  expect(ownAttachment(v1 as Room, ALICE, mine)).toBe(false);
  await client.deleteAttachment(room.url, mine);
  expect(await client.files(room.url)).toEqual([]);
  await expect(
    client.deleteAttachment("https://evil.example/chat/rooms/x/", mine),
  ).rejects.toThrow();
});

// Review L2: the creator may delete files a former member attached; nothing else changes.
it("lets only the creator delete a former member's files, and only those", async () => {
  const Carol = "https://carol.example/#me";
  const pod = createDemoPod({ root: ROOT });
  await createRoom(pod.fetch, ROOT, "team", {
    name: "Team",
    creator: ALICE,
    created: AT,
    members: [BOB, Carol],
  });
  const bobs = await uploadAttachment(pod.fetch, ROOM, BOB, file("notes.txt"));
  const carols = await uploadAttachment(pod.fetch, ROOM, Carol, file("plan.pdf"));
  const bob = await memberContainer(ROOM, BOB);
  // While Bob is a member his files are his own, also for the creator's moderation.
  await expect(
    deleteAttachment(pod.fetch, ROOM, ALICE, bobs, { moderate: true }),
  ).rejects.toMatchObject({ code: "invalid-input" });
  await new ChatClient(pod.fetch, ROOT, ALICE).removeMembers(ROOM, [BOB]);
  const room = await new ChatClient(pod.fetch, ROOT, ALICE).room(ROOM);
  expect(room.formerContainers).toEqual([{ url: bob, owner: BOB }]);
  // A current member's file, a non-creator moderating, and the plain path all refuse.
  await expect(
    deleteAttachment(pod.fetch, ROOM, ALICE, carols, { moderate: true }),
  ).rejects.toMatchObject({ code: "invalid-input" });
  await expect(
    deleteAttachment(pod.fetch, ROOM, Carol, bobs, { moderate: true }),
  ).rejects.toMatchObject({ code: "not-author" });
  await expect(deleteAttachment(pod.fetch, ROOM, ALICE, bobs)).rejects.toMatchObject({
    code: "invalid-input",
  });
  // Only a Chat-named file directly in the former member's folder: never chat data, an ACL,
  // the folder itself, a nested path, a query or fragment, or a look-alike folder name.
  const fetch = vi.fn(pod.fetch);
  for (const url of [
    bob,
    `${bob}2026/11/11.ttl`,
    `${bob}.acl`,
    `${bob}.meta`,
    `${bob}sub/notes.txt`,
    `${bob}notes.txt?x=1`,
    `${bob}notes.txt#x`,
    `${bob}%2E%2E/notes.txt`,
    `${bob.slice(0, -1)}x/notes.txt`,
    `${ROOM}index.ttl`,
  ])
    await expect(
      deleteAttachment(fetch, ROOM, ALICE, url, { moderate: true }),
    ).rejects.toMatchObject({ code: "invalid-input" });
  expect(fetch.mock.calls.filter(([, init]) => init?.method === "DELETE")).toEqual([]);
  await deleteAttachment(pod.fetch, ROOM, ALICE, bobs, { moderate: true });
  expect((await loadRoomFiles(pod.fetch, ROOM, { reader: ALICE })).files).toEqual([carols]);
});

it("offers moderation only to the creator, for files directly in a former member's folder", () => {
  const former = { url: `${ROOM}members/${"b".repeat(32)}/`, owner: BOB };
  const room: Room = {
    url: ROOM,
    name: "Team",
    members: [ALICE],
    creator: ALICE,
    created: undefined,
    memberContainers: [],
    formerContainers: [former],
    isDirect: false,
  };
  expect(formerAttachment(room, ALICE, `${former.url}notes.txt`)).toBe(true);
  expect(formerAttachment(room, BOB, `${former.url}notes.txt`)).toBe(false);
  expect(formerAttachment(room, ALICE, `${former.url}x/notes.txt`)).toBe(false);
  expect(formerAttachment(room, ALICE, `${ROOM}notes.txt`)).toBe(false);
  const { formerContainers: _, ...current } = room;
  expect(formerAttachment(current, ALICE, `${former.url}notes.txt`)).toBe(false);
});
