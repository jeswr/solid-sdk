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
  loadMessages,
  MAX_PEOPLE_PER_ADD,
  memberContainer,
  NS,
  parseChat,
  react,
  readableContainers,
  readRoom,
  readRoomLayout,
  removeMessage,
  removeRoomMembers,
  repairRoomAccess,
  roomIndex,
  saveMessageEdit,
  sendMessage,
  unlistMembers,
} from "../src/apps/chat/lib/model";
import { loadRoomFiles } from "../src/apps/chat/lib/model/extras";
import { createDemoPod } from "../src/lib/demo-pod/pod";

// Removing people from a room (ACCESS-CONTROL): adversarial cases against a WAC-enforcing pod.
const ROOT = "https://alice.example/";
const ALICE = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
const CAROL = "https://carol.example/#me";
const EVE = "https://eve.example/#me";
const ROOM = `${ROOT}chat/rooms/team/`;
const AT = new Date("2026-11-11T12:00:00Z");
const input = { name: "Team", creator: ALICE, created: AT, members: [BOB, CAROL] };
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
const granted = (pod: ReturnType<typeof wacPod>, containers: string[], person: string) =>
  containers.filter((url) => rules(pod, url).some((rule) => rule.agent.has(person)));
const layoutOf = async (pod: ReturnType<typeof wacPod>) =>
  readRoomLayout(ROOM, (await loadChat(pod.as(ALICE), ROOT, roomIndex(ROOM))).dataset);
const page = (pod: ReturnType<typeof wacPod>, reader: string) =>
  loadMessages(pod.as(reader), ROOM, AT, AT, 1, { reader });

async function setup() {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  await sendMessage(pod.as(BOB), ROOM, { id: "b1", author: BOB, content: "From Bob", at: AT });
  return pod;
}

it("revokes every grant of a removed member and keeps what they posted readable", async () => {
  const pod = await setup();
  const bob = await memberContainer(ROOM, BOB);
  const carol = await memberContainer(ROOM, CAROL);
  const alice = await memberContainer(ROOM, ALICE);
  await pod.as(BOB)(`${bob}notes.txt`, {
    method: "PUT",
    body: "x",
    headers: { "content-type": "text/plain" },
  });
  pod.calls.length = 0;
  const { document, removed } = await removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [
    BOB,
    BOB,
    EVE,
  ]);
  expect(removed).toEqual([BOB]);
  // The member list is written first, before any ACL.
  const puts = pod.calls.filter((call) => call.method === "PUT").map((call) => call.url);
  expect(puts[0]).toBe(roomIndex(ROOM));
  const layout = await readRoomLayout(ROOM, document.dataset);
  expect(layout?.members).toEqual([ALICE, CAROL].sort());
  expect(layout?.memberContainers?.map(({ owner }) => owner).sort()).toEqual([ALICE, CAROL].sort());
  expect(layout?.formerContainers).toEqual([{ url: bob, owner: BOB }]);
  expect(granted(pod, [ROOM, alice, bob, carol], BOB)).toEqual([]);
  // Bob can no longer read or post, nor write into his old folder.
  expect((await pod.as(BOB)(roomIndex(ROOM))).status).toBe(403);
  await expect(
    sendMessage(pod.as(BOB), ROOM, { id: "b2", author: BOB, content: "Again", at: AT }),
  ).rejects.toThrow();
  expect((await pod.as(BOB)(`${bob}y.txt`, { method: "PUT", body: "y" })).status).toBe(403);
  // Remaining members still read the whole history, Bob's message and file included.
  for (const reader of [ALICE, CAROL]) {
    const { messages } = await page(pod, reader);
    expect(messages.map((message) => message.content)).toEqual(["From Bob"]);
  }
  expect(granted(pod, [ROOM, alice, bob, carol], CAROL)).toEqual([ROOM, alice, bob, carol]);
  expect((await loadRoomFiles(pod.as(CAROL), ROOM, { reader: CAROL })).files).toEqual([
    `${bob}notes.txt`,
  ]);
  // Carol still posts.
  await sendMessage(pod.as(CAROL), ROOM, { id: "c1", author: CAROL, content: "Hi", at: AT });
});

it("lets the creator moderate a former member's message, and members react to it", async () => {
  const pod = await setup();
  await removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [BOB]);
  const bob = await memberContainer(ROOM, BOB);
  const [message] = (await page(pod, ALICE)).messages;
  const subject = message?.id as string;
  expect(subject.startsWith(bob)).toBe(true);
  await react(pod.as(CAROL), ROOM, {
    id: "r1",
    message: subject,
    actor: CAROL,
    emoji: "👍",
    at: AT,
  });
  // Bob is no longer a member: he cannot edit his message through the room.
  await expect(saveMessageEdit(pod.as(BOB), ROOM, subject, BOB, "Edited", AT)).rejects.toThrow();
  // Carol is not the creator; she cannot moderate it.
  await expect(removeMessage(pod.as(CAROL), ROOM, subject, CAROL, AT)).rejects.toBeInstanceOf(
    ChatModelError,
  );
});

it("lets only the creator remove, never themselves, nor from a direct message or v1 room", async () => {
  const pod = await setup();
  await expect(removeRoomMembers(pod.as(BOB), ROOT, ROOM, BOB, [CAROL])).rejects.toThrow();
  await expect(removeRoomMembers(pod.as(ALICE), ROOT, ROOM, BOB, [CAROL])).rejects.toMatchObject({
    code: "not-author",
  });
  await expect(removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [ALICE])).rejects.toMatchObject({
    code: "invalid-input",
  });
  await expect(
    removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, Array(MAX_PEOPLE_PER_ADD + 1).fill(BOB)),
  ).rejects.toMatchObject({ code: "too-many" });
  await expect(removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, ["nope"])).rejects.toThrow();
  await expect(
    removeRoomMembers(pod.as(ALICE), ROOT, "https://evil.example/chat/rooms/x/", ALICE, [BOB]),
  ).rejects.toThrow();
  await createRoom(pod.as(ALICE), ROOT, "dm", { ...input, name: "", members: [BOB] });
  await expect(
    removeRoomMembers(pod.as(ALICE), ROOT, `${ROOT}chat/rooms/dm/`, ALICE, [BOB]),
  ).rejects.toMatchObject({ code: "invalid-input" });
  // A v1 room (no member folders).
  const v1 = `${ROOT}chat/rooms/old/`;
  const plain = createDemoPod({ root: ROOT });
  const dataset = readRoomFixture(v1);
  await plain.fetch(roomIndex(v1), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: dataset,
  });
  await expect(removeRoomMembers(plain.fetch, ROOT, v1, ALICE, [BOB])).rejects.toMatchObject({
    code: "invalid-input",
  });
  // Nothing changed for Bob or Carol.
  expect((await layoutOf(pod))?.members).toEqual([ALICE, BOB, CAROL].sort());
});

/** A v1 room descriptor, with no member folders. */
function readRoomFixture(room: string) {
  return `<${roomIndex(room)}#it> a <${NS.MEETING}LongChat>; <${NS.DCT}creator> <${ALICE}>; <${NS.VCARD}hasMember> <${BOB}>.`;
}

it("does nothing for people who are not members", async () => {
  const pod = await setup();
  pod.calls.length = 0;
  const { removed } = await removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [EVE]);
  expect(removed).toEqual([]);
  expect(pod.calls.filter((call) => call.method !== "GET" && call.method !== "HEAD")).toEqual([]);
});

it("retries the member list on a concurrent change and gives up after three conflicts", async () => {
  const pod = await setup();
  let conflicts = 1;
  pod.fail((url, method) =>
    method === "PUT" && url === roomIndex(ROOM) && conflicts-- > 0
      ? new Response(null, { status: 412 })
      : undefined,
  );
  expect((await removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [BOB])).removed).toEqual([BOB]);
  expect((await pod.as(BOB)(roomIndex(ROOM))).status).toBe(403);
  pod.fail((url, method) =>
    method === "PUT" && url === roomIndex(ROOM) ? new Response(null, { status: 412 }) : undefined,
  );
  await expect(removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    status: 412,
  });
  pod.fail(undefined);
  // The list was never changed, and the recheck left Carol's access in place.
  expect((await layoutOf(pod))?.members).toContain(CAROL);
  expect((await pod.as(CAROL)(roomIndex(ROOM))).status).toBe(200);
});

it("reports access as unconfirmed when an ACL can't be rewritten, and the recheck repairs it", async () => {
  const pod = await setup();
  let listed = false;
  pod.fail((url, method) => {
    if (method === "PUT" && url === roomIndex(ROOM)) listed = true;
    return listed && method === "PUT" && url === `${ROOM}.acl`
      ? new Response(null, { status: 500 })
      : undefined;
  });
  await expect(removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [BOB])).rejects.toMatchObject({
    code: "access-unverified",
  });
  // Unlisted, but the room's ACL still names Bob until the recheck runs.
  expect((await layoutOf(pod))?.members).not.toContain(BOB);
  expect(rules(pod, ROOM).some((rule) => rule.agent.has(BOB))).toBe(true);
  pod.fail(undefined);
  await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  expect((await pod.as(BOB)(roomIndex(ROOM))).status).toBe(403);
});

it("rechecks access when the member-list write fails with an unknown outcome", async () => {
  // The write lands but the answer is lost: the recheck follows the list as it now is.
  const pod = await setup();
  const alice = pod.as(ALICE);
  const lossy: typeof fetch = async (target, init) => {
    const response = await alice(target, init);
    return init?.method === "PUT" && String(target) === roomIndex(ROOM)
      ? new Response(null, { status: 502 })
      : response;
  };
  // The list no longer names Bob, so the removal is reported as done.
  expect((await removeRoomMembers(lossy, ROOT, ROOM, ALICE, [BOB])).removed).toEqual([BOB]);
  expect((await pod.as(BOB)(roomIndex(ROOM))).status).toBe(403);
  // A write that did not land still fails, and Carol keeps her access.
  pod.fail((url, method) =>
    method === "PUT" && url === roomIndex(ROOM) ? new Response(null, { status: 502 }) : undefined,
  );
  await expect(removeRoomMembers(alice, ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    status: 502,
  });
  expect((await pod.as(CAROL)(roomIndex(ROOM))).status).toBe(200);
  pod.fail(undefined);
  // When the list can't be read again after the recheck, nobody knows which it was: the room
  // has to be checked, so that a second try can't pass for a removal that was never looked at.
  for (const reread of [
    () => new Response(null, { status: 500 }),
    () =>
      new Response("<#x> a <https://example.org/Other>.", {
        headers: { "content-type": "text/turtle" },
      }),
  ]) {
    let indexReads = -1;
    const unread: typeof fetch = async (target, init) => {
      const url = String(target);
      if (url === roomIndex(ROOM) && init?.method === "PUT") {
        indexReads = 0;
        return new Response(null, { status: 502 });
      }
      // The recheck reads the list twice; the third read is the one after it.
      if (url === roomIndex(ROOM) && (init?.method ?? "GET") === "GET" && indexReads >= 0)
        if (++indexReads === 3) return reread();
      return alice(target, init);
    };
    await expect(removeRoomMembers(unread, ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
      code: "access-unverified",
      cause: { status: 502 },
    });
  }
  // When that recheck fails too, the outcome is reported as unconfirmed, with the cause.
  const pod2 = await setup();
  pod2.fail((url, method) =>
    method === "PUT" && url === roomIndex(ROOM)
      ? new Response(null, { status: 502 })
      : method === "HEAD"
        ? new Response(null, { status: 503 })
        : undefined,
  );
  const failure = await removeRoomMembers(pod2.as(ALICE), ROOT, ROOM, ALICE, [BOB]).catch(
    (error: unknown) => error,
  );
  expect(failure).toMatchObject({ code: "access-unverified", cause: { status: 502 } });
});

it("keeps rules the owner added, and adding a removed person back restores their access", async () => {
  const pod = await setup();
  const bob = await memberContainer(ROOM, BOB);
  const acl = `${ROOM}.acl`;
  const current = await (await pod.as(ALICE)(acl)).text();
  await pod.as(ALICE)(acl, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${current}\n<#shared> a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#agent> <${EVE}>; <http://www.w3.org/ns/auth/acl#accessTo> <${ROOM}>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.`,
  });
  await removeRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [BOB]);
  expect(rules(pod, ROOM).some((rule) => rule.agent.has(EVE))).toBe(true);
  expect((await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [BOB])).added).toEqual([BOB]);
  const layout = await layoutOf(pod);
  expect(layout?.formerContainers).toBeUndefined();
  expect(layout?.memberContainers?.some(({ owner }) => owner === BOB)).toBe(true);
  expect(rules(pod, bob).some((rule) => rule.agent.has(BOB) && rule.canWrite)).toBe(true);
  await sendMessage(pod.as(BOB), ROOM, { id: "b3", author: BOB, content: "Back", at: AT });
});

it("never lets an add started from the pre-removal list grant a removed person again (L3)", async () => {
  const Dave = "https://dave.example/#me";
  // Tab B read the member list (Bob still on it) and pauses before a write; tab A removes Bob
  // completely in between. "guard": before tab B's first ACL sync. "in-flight": while its first
  // ACL write is already on its way.
  for (const pause of ["guard", "in-flight"] as const) {
    const pod = await setup();
    const alice = pod.as(ALICE);
    let removedAt = -1;
    const stale: string[] = [];
    const tabB: typeof fetch = async (target, init) => {
      const url = String(target);
      const method = init?.method ?? "GET";
      const hit =
        pause === "guard"
          ? method === "PUT" && !url.endsWith(".acl")
          : method === "PUT" && url.endsWith(".acl");
      if (removedAt < 0 && hit) {
        await removeRoomMembers(alice, ROOT, ROOM, ALICE, [BOB]);
        removedAt = pod.calls.length;
      }
      const response = await alice(target, init);
      if (removedAt >= 0 && method === "PUT" && url.endsWith(".acl")) {
        const governed = url.slice(0, -4);
        if (rules(pod, governed).some((rule) => rule.agent.has(BOB))) stale.push(governed);
      }
      return response;
    };
    const { added } = await addRoomMembers(tabB, ROOT, ROOM, ALICE, [Dave]);
    expect(removedAt).toBeGreaterThan(0);
    expect(added).toEqual([Dave]);
    // Before the fix every remaining ACL of the stale attempt re-granted Bob. The write already
    // in flight is conditional on the ACL it read, which the removal's recheck rewrote: it fails.
    expect(stale).toEqual([]);
    const layout = await layoutOf(pod);
    expect(layout?.members).toEqual([ALICE, CAROL, Dave].sort());
    const folders = [
      ROOM,
      ...(layout?.memberContainers ?? []).map(({ url }) => url),
      await memberContainer(ROOM, BOB),
    ];
    expect(granted(pod, folders, BOB)).toEqual([]);
    expect((await pod.as(BOB)(roomIndex(ROOM))).status).toBe(403);
    await sendMessage(pod.as(Dave), ROOM, { id: "d1", author: Dave, content: "Hi", at: AT });
  }
});

it("aborts an add whose member list changed before an ACL write, without writing it", async () => {
  const Dave = "https://dave.example/#me";
  const pod = await setup();
  const alice = pod.as(ALICE);
  // Every attempt finds the list changed just before its first ACL write: no ACL is written
  // from a list that is no longer current, and the add gives up as a conflict.
  let bump = 0;
  const changing: typeof fetch = async (target, init) => {
    const method = init?.method ?? "GET";
    if (method === "PUT" && !String(target).endsWith(".acl")) {
      const index = await loadChat(alice, ROOT, roomIndex(ROOM));
      await alice(roomIndex(ROOM), {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-match": index.etag ?? "" },
        body: `${await (await alice(roomIndex(ROOM))).text()}\n# ${bump++}`,
      });
    }
    return alice(target, init);
  };
  pod.calls.length = 0;
  await expect(addRoomMembers(changing, ROOT, ROOM, ALICE, [Dave])).rejects.toMatchObject({
    status: 412,
  });
  expect(bump).toBe(3);
  // Only the recheck after the failed add wrote ACLs, from the list as it was then.
  const folders = [
    ROOM,
    ...(await Promise.all(
      [ALICE, CAROL, BOB, Dave].map((person) => memberContainer(ROOM, person)),
    )),
  ];
  expect(granted(pod, folders, Dave)).toEqual([]);
  expect(pod.calls.some((call) => call.method === "PUT" && call.url === roomIndex(ROOM))).toBe(
    true,
  );
});

it("removes people through the client", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ALICE);
  const room = await client.createRoom({ name: "Garden", members: [BOB, CAROL] });
  expect((await client.removeMembers(room.url, [BOB])).members).toEqual([ALICE, CAROL].sort());
});

it("unlists every member predicate, and readable containers include former members", async () => {
  const room = `${ROOT}chat/rooms/x/`;
  const id = `${roomIndex(room)}#it`;
  const dataset = await parseChat(
    `<${id}> a <${NS.POD_CHAT}ChatRoom>; <${NS.DCT}creator> <${ALICE}>;
      <${NS.VCARD}hasMember> <${BOB}>, <${CAROL}>;
      <${NS.AS}attributedTo> <${BOB}>.`,
    roomIndex(room),
  );
  unlistMembers(dataset, room, [BOB]);
  expect(readRoom(room, dataset)?.members).toEqual([CAROL]);
  expect(
    readableContainers({ id, name: "", creator: undefined, created: undefined, members: [] }),
  ).toBeUndefined();
  expect(
    readableContainers({
      id,
      name: "",
      creator: undefined,
      created: undefined,
      members: [],
      memberContainers: [{ url: "a", owner: ALICE }],
    }),
  ).toEqual([{ url: "a", owner: ALICE }]);
});
