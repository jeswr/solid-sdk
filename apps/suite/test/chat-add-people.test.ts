// AUTHORED-BY Claude Opus 5.5
import { AclResource } from "@solid/object";
import { DataFactory, type Store } from "n3";
import { afterEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  addRoomMembers,
  ChatModelError,
  createRoom,
  loadChat,
  memberContainer,
  parseChat,
  readRoomLayout,
  roomIndex,
  sendMessage,
} from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.example/";
const ALICE = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
const CAROL = "https://carol.example/#me";
const EVE = "https://eve.example/#me";
const ROOM = `${ROOT}chat/rooms/team/`;
const AT = new Date("2026-11-11T12:00:00Z");
const input = { name: "Team", creator: ALICE, created: AT, members: [BOB] };
afterEach(() => vi.restoreAllMocks());

/** Apply the nearest WAC ACL, including inherited defaults, before the demo transport. */
function wacPod() {
  const pod = createDemoPod({ root: ROOT });
  const acls = new Map<string, Store>();
  const existing = new Set<string>();
  const calls: { actor: string; url: string; method: string }[] = [];
  let fault: ((url: string, method: string) => Response | undefined) | undefined;
  const as =
    (actor: string): typeof fetch =>
    async (target, init = {}) => {
      const url = String(target);
      const method = init.method ?? "GET";
      calls.push({ actor, url, method });
      const failed = fault?.(url, method);
      if (failed) return failed;
      const control = url.endsWith(".acl");
      const resource = control ? url.slice(0, -4) : url;
      const entry = [...acls.entries()]
        .filter(
          ([container]) =>
            resource === container ||
            resource.startsWith(container.endsWith("/") ? container : `${container}/`),
        )
        .sort(([a], [b]) => b.length - a.length)[0];
      let allowed = actor === ALICE;
      if (entry) {
        allowed = [...new AclResource(entry[1], DataFactory).authorizations].some(
          (rule) =>
            rule.agent.has(actor) &&
            (control
              ? rule.canReadWriteAcl
              : method === "GET" || method === "HEAD"
                ? rule.canRead
                : rule.canWrite ||
                  (rule.canAppend &&
                    ((method === "PUT" && !existing.has(url)) ||
                      (method === "PATCH" && /^INSERT DATA/.test(String(init.body)))))),
        );
      }
      if (!allowed) return new Response(null, { status: 403 });
      const response = await pod.fetch(target, init);
      if (response.ok && method === "PUT") existing.add(url);
      if (response.ok && method === "DELETE") existing.delete(url);
      if (response.ok && method === "PUT" && control)
        acls.set(resource, await parseChat(String(init.body), url));
      return response;
    };
  return {
    ...pod,
    as,
    acls,
    calls,
    fail(value: typeof fault) {
      fault = value;
    },
  };
}

const rules = (pod: ReturnType<typeof wacPod>, container: string) => [
  ...new AclResource(pod.acls.get(container) as Store, DataFactory).authorizations,
];

it("grants a new member access everywhere before listing them, so they can read and post", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  await sendMessage(pod.as(BOB), ROOM, { id: "b1", author: BOB, content: "Hi", at: AT });
  expect((await pod.as(CAROL)(roomIndex(ROOM))).status).toBe(403);
  pod.calls.length = 0;
  const { document, added } = await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [
    CAROL,
    CAROL,
    BOB,
  ]);
  expect(added).toEqual([CAROL]);
  const carol = await memberContainer(ROOM, CAROL);
  const bob = await memberContainer(ROOM, BOB);
  const alice = await memberContainer(ROOM, ALICE);
  const puts = pod.calls.filter((call) => call.method === "PUT").map((call) => call.url);
  // Access first (the new container, each member container, the room), the listing last.
  expect(puts.slice(0, 2)).toEqual([carol, `${carol}.acl`]);
  expect(new Set(puts.slice(2, 4))).toEqual(new Set([`${alice}.acl`, `${bob}.acl`]));
  expect(puts.slice(4)).toEqual([`${ROOM}.acl`, roomIndex(ROOM)]);
  for (const container of [ROOM, alice, bob, carol])
    expect(rules(pod, container).some((rule) => rule.agent.has(CAROL) && rule.canRead)).toBe(true);
  expect(rules(pod, carol).some((rule) => rule.agent.has(CAROL) && rule.canWrite)).toBe(true);
  expect(rules(pod, bob).some((rule) => rule.agent.has(CAROL) && rule.canWrite)).toBe(false);
  expect(rules(pod, bob).some((rule) => rule.agent.has(BOB) && rule.canWrite)).toBe(true);
  expect(rules(pod, ROOM).some((rule) => rule.agent.has(CAROL) && rule.canWrite)).toBe(false);
  const layout = await readRoomLayout(ROOM, document.dataset);
  expect(layout?.members).toEqual([ALICE, BOB, CAROL].sort());
  expect(layout?.memberContainers).toContainEqual({ url: carol, owner: CAROL });
  // The new member reads history and posts in their own container.
  expect((await pod.as(CAROL)(`${bob}2026/11/11.ttl`)).status).toBe(200);
  await sendMessage(pod.as(CAROL), ROOM, { id: "c1", author: CAROL, content: "Hello", at: AT });
  expect((await pod.as(EVE)(roomIndex(ROOM))).status).toBe(403);
  // Nobody new: nothing is written.
  pod.calls.length = 0;
  expect((await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [BOB])).added).toEqual([]);
  expect(pod.calls.filter((call) => call.method === "PUT")).toEqual([]);
});

it("lets only the creator add people, and never to a direct message or a v1 room", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, BOB, [CAROL])).rejects.toMatchObject({
    code: "not-author",
  });
  await createRoom(pod.as(ALICE), ROOT, "dm", { ...input, name: "" });
  await expect(
    addRoomMembers(pod.as(ALICE), ROOT, `${ROOT}chat/rooms/dm/`, ALICE, [CAROL]),
  ).rejects.toBeInstanceOf(ChatModelError);
  await expect(
    addRoomMembers(pod.as(ALICE), ROOT, "https://evil.example/chat/rooms/x/", ALICE, [CAROL]),
  ).rejects.toThrow();
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, ["not a url"])).rejects.toThrow();
  // A container with no advertised ACL fails closed before the room is changed.
  pod.fail((_url, method) => (method === "HEAD" ? new Response(null, { status: 200 }) : undefined));
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    code: "invalid-input",
  });
  pod.fail(undefined);
  const index = await loadChat(pod.as(ALICE), ROOT, roomIndex(ROOM));
  expect((await readRoomLayout(ROOM, index.dataset))?.members).not.toContain(CAROL);
  // Rerunning after the failure completes the change.
  expect((await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).added).toEqual([CAROL]);
});

it("adds members through the client and invites only the people who were added", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ALICE);
  const room = await client.createRoom({ name: "Garden", members: [BOB] });
  const updated = await client.addMembers(room.url, [CAROL, BOB]);
  expect(updated.members).toEqual([ALICE, BOB, CAROL].sort());
  expect(updated.invitations.map((item) => item.webId)).toEqual([CAROL]);
  expect((await client.addMembers(room.url, [BOB])).invitations).toEqual([]);
  const aborted = new AbortController();
  aborted.abort();
  await expect(client.addMembers(room.url, [EVE], { signal: aborted.signal })).rejects.toThrow();
});
