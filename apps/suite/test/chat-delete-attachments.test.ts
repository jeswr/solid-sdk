// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it, vi } from "vitest";
import { ChatClient, ownAttachment, type Room } from "../src/apps/chat/lib/client";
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
