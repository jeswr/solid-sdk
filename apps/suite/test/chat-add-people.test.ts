// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { AclResource } from "@solid/object";
import { DataFactory, type Store } from "n3";
import { afterEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  addRoomMembers,
  ChatModelError,
  createRoom,
  loadChat,
  MAX_PEOPLE_PER_ADD,
  memberContainer,
  parseChat,
  readRoomLayout,
  repairRoomAccess,
  roomIndex,
  saveChat,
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
  // The access recheck returns the room as the pod lists it.
  expect((await client.repairAccess(room.url)).members).toEqual([ALICE, BOB, CAROL].sort());
  const aborted = new AbortController();
  aborted.abort();
  await expect(client.addMembers(room.url, [EVE], { signal: aborted.signal })).rejects.toThrow();
});

/** Every container an add touches, with a check that nobody but the listed people can read it. */
async function accessFor(pod: ReturnType<typeof wacPod>, people: string[]) {
  const alice = await memberContainer(ROOM, ALICE);
  const bob = await memberContainer(ROOM, BOB);
  const read = async (agent: string) => (await pod.as(agent)(roomIndex(ROOM))).status;
  return { alice, bob, read, people };
}

it("rolls a failed add back, so nobody can read or post who is not listed", async () => {
  for (const target of ["room-acl", "descriptor"] as const) {
    const pod = wacPod();
    await createRoom(pod.as(ALICE), ROOT, "team", input);
    const { alice, bob, read } = await accessFor(pod, []);
    const carol = await memberContainer(ROOM, CAROL);
    let failed = false;
    pod.fail((url, method) => {
      const hit = target === "room-acl" ? `${ROOM}.acl` : roomIndex(ROOM);
      if (failed || method !== "PUT" || url !== hit) return undefined;
      failed = true;
      return new Response(null, { status: 500 });
    });
    await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
      status: 500,
    });
    expect(await read(CAROL)).toBe(403);
    for (const container of [ROOM, alice, bob, carol])
      expect(rules(pod, container).some((rule) => rule.agent.has(CAROL))).toBe(false);
    expect((await pod.as(CAROL)(`${carol}x.txt`, { method: "PUT", body: "x" })).status).toBe(403);
    // Listed members keep their access.
    expect(await read(BOB)).toBe(200);
    expect(rules(pod, bob).some((rule) => rule.agent.has(BOB) && rule.canWrite)).toBe(true);
    const index = await loadChat(pod.as(ALICE), ROOT, roomIndex(ROOM));
    expect((await readRoomLayout(ROOM, index.dataset))?.members).not.toContain(CAROL);
  }
});

it("rolls back after repeated conflicts, and skips the rollback when the room can't be read", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const bob = await memberContainer(ROOM, BOB);
  pod.calls.length = 0;
  pod.fail((url, method) =>
    method === "PUT" && url === roomIndex(ROOM) ? new Response(null, { status: 412 }) : undefined,
  );
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    status: 412,
  });
  expect(
    pod.calls.filter((call) => call.method === "PUT" && call.url === roomIndex(ROOM)),
  ).toHaveLength(3);
  expect(rules(pod, bob).some((rule) => rule.agent.has(CAROL))).toBe(false);
  // The descriptor read fails during rollback: grants stay rather than guessing the list.
  let roomAclFailed = false;
  pod.fail((url, method) => {
    if (method === "PUT" && url === `${ROOM}.acl`) {
      roomAclFailed = true;
      return new Response(null, { status: 500 });
    }
    if (method === "GET" && url === roomIndex(ROOM) && roomAclFailed)
      return new Response(null, { status: 503 });
    return undefined;
  });
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    code: "access-unverified",
    cause: { status: 500 },
  });
  expect(rules(pod, bob).some((rule) => rule.agent.has(CAROL))).toBe(true);
  // Nor when the descriptor no longer describes a room.
  const third = wacPod();
  await createRoom(third.as(ALICE), ROOT, "team", input);
  let thirdFailed = false;
  third.fail((url, method) => {
    if (method === "PUT" && url === `${ROOM}.acl`) {
      thirdFailed = true;
      return new Response(null, { status: 500 });
    }
    if (method === "GET" && url === roomIndex(ROOM) && thirdFailed)
      return new Response("<#a> <#b> <#c>.", { headers: { "content-type": "text/turtle" } });
    return undefined;
  });
  await expect(addRoomMembers(third.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    code: "access-unverified",
  });
  expect(rules(third, bob).some((rule) => rule.agent.has(CAROL))).toBe(true);
  // A rollback write that fails does not stop the others.
  const second = wacPod();
  await createRoom(second.as(ALICE), ROOT, "team", input);
  const secondBob = await memberContainer(ROOM, BOB);
  let failures = 0;
  second.fail((url, method) => {
    if (method === "PUT" && url === `${ROOM}.acl`) return new Response(null, { status: 500 });
    if (method === "PUT" && url === `${secondBob}.acl` && failures++ > 0)
      return new Response(null, { status: 500 });
    return undefined;
  });
  await expect(addRoomMembers(second.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    code: "access-unverified",
    cause: { status: 500 },
  });
  const carol = await memberContainer(ROOM, CAROL);
  expect(rules(second, carol).some((rule) => rule.agent.has(CAROL))).toBe(false);
});

it("refuses before any write when the descriptor has no strong ETag", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const alice = pod.as(ALICE);
  const weak: typeof fetch = async (target, init) => {
    const response = await alice(target, init);
    if (String(target) !== roomIndex(ROOM) || (init?.method ?? "GET") !== "GET") return response;
    const headers = new Headers(response.headers);
    headers.set("etag", 'W/"weak"');
    return new Response(await response.text(), { status: response.status, headers });
  };
  pod.calls.length = 0;
  await expect(addRoomMembers(weak, ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    code: "missing-etag",
  });
  expect(pod.calls.filter((call) => call.method !== "GET" && call.method !== "HEAD")).toEqual([]);
});

it("keeps every listed member's access when two adds interleave", async () => {
  const Dave = "https://dave.example/#me";
  for (const pause of ["room-acl", "descriptor"] as const) {
    const pod = wacPod();
    await createRoom(pod.as(ALICE), ROOT, "team", input);
    const alice = pod.as(ALICE);
    let interleaved = false;
    // Tab B pauses before one of its writes while tab A adds Carol completely.
    const tabB: typeof fetch = async (target, init) => {
      const hit = pause === "room-acl" ? `${ROOM}.acl` : roomIndex(ROOM);
      if (!interleaved && init?.method === "PUT" && String(target) === hit) {
        interleaved = true;
        await addRoomMembers(alice, ROOT, ROOM, ALICE, [CAROL]);
      }
      return alice(target, init);
    };
    const { added } = await addRoomMembers(tabB, ROOT, ROOM, ALICE, [Dave]);
    expect(interleaved).toBe(true);
    expect(added).toEqual([Dave]);
    const index = await loadChat(alice, ROOT, roomIndex(ROOM));
    const layout = await readRoomLayout(ROOM, index.dataset);
    expect(layout?.members).toEqual([ALICE, BOB, CAROL, Dave].sort());
    for (const { url } of layout?.memberContainers ?? [])
      for (const person of [BOB, CAROL, Dave])
        expect(rules(pod, url).some((rule) => rule.agent.has(person) && rule.canRead)).toBe(true);
    for (const person of [BOB, CAROL, Dave])
      expect(rules(pod, ROOM).some((rule) => rule.agent.has(person) && rule.canRead)).toBe(true);
  }
});

it("caps the people one call may add", async () => {
  const fetch = vi.fn();
  const many = Array.from(
    { length: MAX_PEOPLE_PER_ADD + 1 },
    (_, index) => `https://p${index}.example/#me`,
  );
  await expect(addRoomMembers(fetch, ROOT, ROOM, ALICE, many)).rejects.toMatchObject({
    code: "too-many",
  });
  expect(fetch).not.toHaveBeenCalled();
});

/** Whether a person has any grant on the room or a member container. */
function granted(pod: ReturnType<typeof wacPod>, containers: string[], person: string) {
  return containers.filter((url) => rules(pod, url).some((rule) => rule.agent.has(person)));
}

it("reconciles grants from every attempt when a retry fails early", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const alice = await memberContainer(ROOM, ALICE);
  const bob = await memberContainer(ROOM, BOB);
  const carol = await memberContainer(ROOM, CAROL);
  let lost = 0;
  // Attempt 1 rewrites every ACL and loses the descriptor write; attempt 2 cannot even read it.
  pod.fail((url, method) => {
    if (url !== roomIndex(ROOM)) return undefined;
    if (method === "PUT") {
      lost++;
      return new Response(null, { status: 412 });
    }
    if (method === "GET" && lost === 1) {
      lost++;
      return new Response(null, { status: 503 });
    }
    return undefined;
  });
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    status: 503,
  });
  expect(granted(pod, [ROOM, alice, bob, carol], CAROL)).toEqual([]);
  expect(rules(pod, bob).some((rule) => rule.agent.has(BOB) && rule.canWrite)).toBe(true);
});

it("repairs ACLs written from a stale list when a retry finds nobody left to add", async () => {
  const X = CAROL;
  const Z = "https://zed.example/#me";
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const alice = pod.as(ALICE);
  let interleaved = false;
  // Tab A adds X; tab B adds X and Z completely just before A's first ACL write.
  const tabA: typeof fetch = async (target, init) => {
    if (!interleaved && init?.method === "PUT" && String(target).endsWith(".acl")) {
      interleaved = true;
      await addRoomMembers(alice, ROOT, ROOM, ALICE, [X, Z]);
    }
    return alice(target, init);
  };
  const { added } = await addRoomMembers(tabA, ROOT, ROOM, ALICE, [X]);
  expect(interleaved).toBe(true);
  expect(added).toEqual([]);
  const layout = await readRoomLayout(ROOM, (await loadChat(alice, ROOT, roomIndex(ROOM))).dataset);
  expect(layout?.members).toEqual([ALICE, BOB, X, Z].sort());
  const containers = [ROOM, ...(layout?.memberContainers ?? []).map(({ url }) => url)];
  for (const person of [BOB, X, Z]) expect(granted(pod, containers, person)).toEqual(containers);
  const own = await memberContainer(ROOM, Z);
  expect(rules(pod, own).some((rule) => rule.agent.has(Z) && rule.canWrite)).toBe(true);
});

it("reconciles again when another add lands during the rollback", async () => {
  const Z = "https://zed.example/#me";
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const alice = pod.as(ALICE);
  let failedIndex = false;
  let interleaved = false;
  // Tab A's descriptor write fails; during its rollback, tab B adds Z completely.
  const tabA: typeof fetch = async (target, init) => {
    const url = String(target);
    if (init?.method === "PUT" && url === roomIndex(ROOM)) {
      failedIndex = true;
      return new Response(null, { status: 500 });
    }
    if (failedIndex && !interleaved && init?.method === "PUT" && url.endsWith(".acl")) {
      interleaved = true;
      await addRoomMembers(alice, ROOT, ROOM, ALICE, [Z]);
    }
    return alice(target, init);
  };
  await expect(addRoomMembers(tabA, ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    status: 500,
  });
  expect(interleaved).toBe(true);
  const layout = await readRoomLayout(ROOM, (await loadChat(alice, ROOT, roomIndex(ROOM))).dataset);
  expect(layout?.members).toEqual([ALICE, BOB, Z].sort());
  const containers = [ROOM, ...(layout?.memberContainers ?? []).map(({ url }) => url)];
  for (const person of [BOB, Z]) expect(granted(pod, containers, person)).toEqual(containers);
  const carol = await memberContainer(ROOM, CAROL);
  expect(granted(pod, [...containers, carol], CAROL)).toEqual([]);
});

/** Somebody the owner gave the room by other means. */
const ZED = "https://zed.example/#me";
const turtle = { "content-type": "text/turtle" };

/** Add a rule of the owner's own to an ACL, the way Drive sharing would. */
async function addOwnerRule(
  pod: ReturnType<typeof wacPod>,
  container: string,
  who = `<http://www.w3.org/ns/auth/acl#agent> <${ZED}>`,
) {
  const acl = `${container}.acl`;
  const current = await (await pod.as(ALICE)(acl)).text();
  const response = await pod.as(ALICE)(acl, {
    method: "PUT",
    headers: turtle,
    body: `${current}\n<#shared> a <http://www.w3.org/ns/auth/acl#Authorization>; ${who}; <http://www.w3.org/ns/auth/acl#accessTo> <${container}>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.`,
  });
  expect(response.ok).toBe(true);
}
const shared = (pod: ReturnType<typeof wacPod>, container: string) =>
  rules(pod, container).filter((rule) => rule.agent.has(ZED) && rule.canRead).length;

it("adds nobody to a room that anyone can read, and says which folders are open", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const bob = await memberContainer(ROOM, BOB);
  for (const container of [ROOM, bob])
    await addOwnerRule(
      pod,
      container,
      `<http://www.w3.org/ns/auth/acl#agentClass> <http://xmlns.com/foaf/0.1/Agent>`,
    );
  pod.calls.length = 0;
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    code: "folder-shared",
    openings: [ROOM, bob].map((folder) => ({ folder, to: "anyone" })),
  });
  expect(pod.calls.filter(({ method }) => method !== "GET" && method !== "HEAD")).toEqual([]);
});

it("changes only the rules Chat owns, keeping rules the owner added to an ACL", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const bob = await memberContainer(ROOM, BOB);
  await addOwnerRule(pod, ROOM);
  await addOwnerRule(pod, bob);
  await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL]);
  for (const container of [ROOM, bob]) {
    expect(shared(pod, container)).toBe(1);
    expect(rules(pod, container).some((rule) => rule.agent.has(CAROL) && rule.canRead)).toBe(true);
    expect(rules(pod, container)).toHaveLength(container === ROOM ? 3 : 4);
  }
  // A failed add's cleanup keeps them too, and still removes the people who were not listed.
  let failed = false;
  pod.fail((url, method) => {
    if (failed || method !== "PUT" || url !== roomIndex(ROOM)) return undefined;
    failed = true;
    return new Response(null, { status: 500 });
  });
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [EVE])).rejects.toMatchObject({
    status: 500,
  });
  for (const container of [ROOM, bob]) {
    expect(shared(pod, container)).toBe(1);
    expect(rules(pod, container).some((rule) => rule.agent.has(EVE))).toBe(false);
    expect(rules(pod, container).some((rule) => rule.agent.has(CAROL) && rule.canRead)).toBe(true);
  }
});

it("rechecks access after the listing, so another add's cleanup cannot strand a listed member", async () => {
  const Z = "https://zed.example/#me";
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const alice = pod.as(ALICE);
  let interleaved = false;
  // Tab A has granted Z and is about to list them. Tab B's add of Carol fails at its own listing
  // and cleans up from the descriptor it reads then, which does not list Z yet.
  const tabB: typeof fetch = async (target, init) =>
    init?.method === "PUT" && String(target) === roomIndex(ROOM)
      ? new Response(null, { status: 500 })
      : alice(target, init);
  const tabA: typeof fetch = async (target, init) => {
    if (!interleaved && init?.method === "PUT" && String(target) === roomIndex(ROOM)) {
      interleaved = true;
      await expect(addRoomMembers(tabB, ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
        status: 500,
      });
      const own = await memberContainer(ROOM, Z);
      expect(granted(pod, [ROOM, own], Z)).toEqual([]);
    }
    return alice(target, init);
  };
  const { added } = await addRoomMembers(tabA, ROOT, ROOM, ALICE, [Z]);
  expect(interleaved).toBe(true);
  expect(added).toEqual([Z]);
  const layout = await readRoomLayout(ROOM, (await loadChat(alice, ROOT, roomIndex(ROOM))).dataset);
  expect(layout?.members).toEqual([ALICE, BOB, Z].sort());
  const containers = [ROOM, ...(layout?.memberContainers ?? []).map(({ url }) => url)];
  for (const person of [BOB, Z]) expect(granted(pod, containers, person)).toEqual(containers);
  const own = await memberContainer(ROOM, Z);
  expect(rules(pod, own).some((rule) => rule.agent.has(Z) && rule.canWrite)).toBe(true);
  await sendMessage(pod.as(Z), ROOM, { id: "z1", author: Z, content: "Hi", at: AT });
  expect(granted(pod, containers, CAROL)).toEqual([]);
});

it("reports an add as unconfirmed when the recheck after the listing fails, and repairs it later", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  let listed = false;
  pod.fail((url, method) => {
    if (method === "PUT" && url === roomIndex(ROOM)) listed = true;
    return listed && method === "HEAD" ? new Response(null, { status: 503 }) : undefined;
  });
  const failure = await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL]).catch(
    (error: unknown) => error,
  );
  expect(failure).toMatchObject({ code: "access-unverified" });
  expect((failure as Error).cause).toBeUndefined();
  pod.fail(undefined);
  const document = await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  expect((await readRoomLayout(ROOM, document.dataset))?.members).toContain(CAROL);
});

it("repairs access left by a failed cleanup, including a folder nobody is listed for", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const alice = await memberContainer(ROOM, ALICE);
  const bob = await memberContainer(ROOM, BOB);
  const carol = await memberContainer(ROOM, CAROL);
  // The listing fails, and so does every cleanup write: Carol keeps access but is not listed.
  let failing = false;
  pod.fail((url, method) => {
    if (method === "PUT" && url === roomIndex(ROOM)) failing = true;
    return failing && method === "PUT" ? new Response(null, { status: 500 }) : undefined;
  });
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
    code: "access-unverified",
    cause: { status: 500 },
  });
  expect(granted(pod, [ROOM, alice, bob, carol], CAROL)).toEqual([ROOM, alice, bob, carol]);
  pod.fail(undefined);
  // Only the creator may run the repair, and only on a member-container room in their storage.
  await expect(repairRoomAccess(pod.as(ALICE), ROOT, ROOM, BOB)).rejects.toMatchObject({
    code: "not-author",
  });
  await expect(
    repairRoomAccess(pod.as(ALICE), ROOT, "https://evil.example/chat/rooms/x/", ALICE),
  ).rejects.toThrow();
  await pod.as(ALICE)(`${ROOT}chat/rooms/old/`, {
    method: "PUT",
    headers: { ...turtle, link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
  });
  await pod.as(ALICE)(`${ROOT}chat/rooms/old/index.ttl`, {
    method: "PUT",
    headers: turtle,
    body: "<#a> <#b> <#c>.",
  });
  await expect(
    repairRoomAccess(pod.as(ALICE), ROOT, `${ROOT}chat/rooms/old/`, ALICE),
  ).rejects.toMatchObject({ code: "invalid-input" });
  // A repair that cannot list the member folders does not claim success.
  pod.fail((url, method) =>
    method === "GET" && url === `${ROOM}members/` ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE)).rejects.toMatchObject({
    code: "access-unverified",
  });
  // The room and listed members' ACLs were repaired; Carol's own folder was not found.
  expect(granted(pod, [ROOM, alice, bob, carol], CAROL)).toEqual([carol]);
  pod.fail(undefined);
  pod.calls.length = 0;
  await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  expect(granted(pod, [ROOM, alice, bob, carol], CAROL)).toEqual([]);
  expect(rules(pod, bob).some((rule) => rule.agent.has(BOB) && rule.canWrite)).toBe(true);
  // Only the ACL that differed was written, and a second repair writes nothing.
  expect(pod.calls.filter((call) => call.method !== "GET" && call.method !== "HEAD")).toEqual([
    { actor: ALICE, url: `${carol}.acl`, method: "PUT" },
  ]);
  pod.calls.length = 0;
  await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  expect(pod.calls.filter((call) => call.method !== "GET" && call.method !== "HEAD")).toEqual([]);
  expect((await pod.as(CAROL)(`${carol}x.txt`, { method: "PUT", body: "x" })).status).toBe(403);
});

it("keeps Write for a listed owner of a folder the descriptor does not name, and remakes a missing one", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL]);
  const bob = await memberContainer(ROOM, BOB);
  const carol = await memberContainer(ROOM, CAROL);
  const eve = await memberContainer(ROOM, EVE);
  const extra = async (url: string, body?: string) => {
    await pod.as(ALICE)(url, {
      method: "PUT",
      headers: { ...turtle, link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
    });
    if (body) await pod.as(ALICE)(`${url}.acl`, { method: "PUT", headers: turtle, body });
    return url;
  };
  const writer = (agents: string[]) =>
    `<#owner> a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#agent> <${ALICE}>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>, <http://www.w3.org/ns/auth/acl#Write>, <http://www.w3.org/ns/auth/acl#Control>.
<#writer> a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#agent> ${agents.map((agent) => `<${agent}>`).join(", ")}; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Write>.`;
  // Carol's folder was deleted (as another tab's cleanup can do just before she is listed).
  expect((await pod.as(ALICE)(carol, { method: "DELETE" })).ok).toBe(true);
  expect(pod.has(carol)).toBe(false);
  await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  expect(pod.has(carol)).toBe(true);
  expect(rules(pod, carol).some((rule) => rule.agent.has(CAROL) && rule.canWrite)).toBe(true);
  // The descriptor still lists Carol but no longer names her folder, and the folder's `#writer`
  // rule names her and someone who is not listed.
  const index = await loadChat(pod.as(ALICE), ROOT, roomIndex(ROOM));
  for (const quad of [...index.dataset])
    if (quad.subject.value === carol || quad.object.value === carol) index.dataset.delete(quad);
  await saveChat(pod.as(ALICE), ROOT, index.url, index.dataset, { ifMatch: index.etag as string });
  const layout = await readRoomLayout(
    ROOM,
    (await loadChat(pod.as(ALICE), ROOT, index.url)).dataset,
  );
  expect(layout?.members).toContain(CAROL);
  expect(layout?.memberContainers?.map(({ url }) => url)).not.toContain(carol);
  await pod.as(ALICE)(`${carol}.acl`, {
    method: "PUT",
    headers: turtle,
    body: writer([EVE, CAROL]),
  });
  // Folders nobody is listed for: one whose rule names a listed member it does not belong to,
  // one whose rule names two such agents, and one with no ACL at all.
  const other = await extra(eve, writer([BOB]));
  const two = await extra(`${ROOM}members/${"0".repeat(32)}/`, writer([BOB, EVE]));
  const bare = await extra(`${ROOM}members/${"f".repeat(32)}/`);
  // A folder under `members/` that Chat did not name is the owner's own: it is left alone.
  const foreign = await extra(`${ROOM}members/notes/`, writer([EVE]));
  const nested = await extra(`${ROOM}members/${"a".repeat(31)}/`, writer([EVE]));
  pod.calls.length = 0;
  await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  // Carol keeps Write on her own folder; the agent who is not listed is dropped from it.
  expect(rules(pod, carol).some((rule) => rule.agent.has(CAROL) && rule.canWrite)).toBe(true);
  expect(granted(pod, [carol], EVE)).toEqual([]);
  for (const url of [other, two, bare]) {
    expect(rules(pod, url).some((rule) => rule.agent.has(EVE))).toBe(false);
    expect(rules(pod, url).some((rule) => rule.agent.has(BOB) && rule.canWrite)).toBe(false);
    expect(rules(pod, url).some((rule) => rule.agent.has(BOB) && rule.canRead)).toBe(true);
  }
  expect(rules(pod, bob).some((rule) => rule.agent.has(BOB) && rule.canWrite)).toBe(true);
  for (const url of [foreign, nested]) {
    expect(granted(pod, [url], EVE)).toEqual([url]);
    expect(pod.calls.some((call) => call.url.startsWith(url))).toBe(false);
  }
  // A folder nobody is listed for that has gone since it was listed grants nothing: confirmed.
  pod.fail((url, method) =>
    method === "HEAD" && url === bare ? new Response(null, { status: 404 }) : undefined,
  );
  await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  pod.fail(undefined);
  // When a listed member's missing folder cannot be remade, the repair does not claim success.
  expect((await pod.as(ALICE)(bob, { method: "DELETE" })).ok).toBe(true);
  pod.fail((url, method) =>
    method === "PUT" && url === bob ? new Response(null, { status: 500 }) : undefined,
  );
  await expect(repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE)).rejects.toMatchObject({
    code: "access-unverified",
  });
  // Nor when the room's own ACL cannot be found.
  pod.fail((url, method) =>
    method === "HEAD" && url === ROOM ? new Response(null, { status: 404 }) : undefined,
  );
  await expect(repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE)).rejects.toMatchObject({
    code: "access-unverified",
  });
});

it("writes rules only to an ACL inside the room or member folder it governs", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const bob = await memberContainer(ROOM, BOB);
  const elsewhere = `${ROOT}chat/rooms/other/.acl`;
  const advertise = (container: string, acl: string) =>
    pod.fail((url, method) =>
      method === "HEAD" && url === container
        ? new Response(null, { status: 200, headers: { link: `<${acl}>; rel="acl"` } })
        : undefined,
    );
  const writes = () =>
    pod.calls.filter((call) => call.method !== "GET" && call.method !== "HEAD").map((c) => c.url);
  // The room advertises an ACL elsewhere in the pod: nothing is written there, nothing confirmed.
  advertise(ROOM, elsewhere);
  pod.calls.length = 0;
  await expect(repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE)).rejects.toMatchObject({
    code: "access-unverified",
  });
  expect(writes()).toEqual([]);
  expect(pod.has(elsewhere)).toBe(false);
  // A member folder advertises the room's ACL (inside the room, outside the folder): the same.
  advertise(bob, `${ROOM}.acl`);
  const before = await (await pod.as(ALICE)(`${ROOM}.acl`)).text();
  pod.calls.length = 0;
  await expect(addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL])).rejects.toThrow(
    "escapes pod path",
  );
  expect(writes()).toEqual([]);
  expect(await (await pod.as(ALICE)(`${ROOM}.acl`)).text()).toBe(before);
  expect(granted(pod, [ROOM, bob], CAROL)).toEqual([]);
  // With the addresses as the server gives them, the recheck confirms and Carol is not listed.
  pod.fail(undefined);
  await repairRoomAccess(pod.as(ALICE), ROOT, ROOM, ALICE);
  expect(granted(pod, [ROOM, bob], CAROL)).toEqual([]);
});

it("does not confirm access while the member list keeps changing", async () => {
  const pod = wacPod();
  await createRoom(pod.as(ALICE), ROOT, "team", input);
  const alice = pod.as(ALICE);
  let reads = 0;
  // Every read of the descriptor is followed by another tab's completed add.
  const busy: typeof fetch = async (target, init) => {
    const response = await alice(target, init);
    if (String(target) === roomIndex(ROOM) && (init?.method ?? "GET") === "GET" && reads < 5)
      await addRoomMembers(alice, ROOT, ROOM, ALICE, [`https://p${reads++}.example/#me`]);
    return response;
  };
  await expect(repairRoomAccess(busy, ROOT, ROOM, ALICE)).rejects.toMatchObject({
    code: "access-unverified",
  });
});

it("removes the empty folder a failed add made, unless it is in use", async () => {
  const carolFolder = await memberContainer(ROOM, CAROL);
  const run = async (
    before?: (pod: ReturnType<typeof wacPod>, url: string, method: string) => Promise<void>,
    fault?: (url: string, method: string) => Response | undefined,
  ) => {
    const pod = wacPod();
    await createRoom(pod.as(ALICE), ROOT, "team", input);
    const alice = pod.as(ALICE);
    let failed = false;
    let hooked = false;
    const tab: typeof fetch = async (target, init) => {
      const url = String(target);
      const method = init?.method ?? "GET";
      if (method === "PUT" && url === roomIndex(ROOM) && !failed) {
        failed = true;
        return new Response(null, { status: 500 });
      }
      if (failed && !hooked && before) {
        hooked = true;
        await before(pod, url, method);
        hooked = false;
      }
      return (failed && fault?.(url, method)) || alice(target, init);
    };
    await expect(addRoomMembers(tab, ROOT, ROOM, ALICE, [CAROL])).rejects.toMatchObject({
      status: 500,
    });
    return pod;
  };
  // Nothing in it and nobody may write to it: the folder goes, with its ACL.
  const plain = await run();
  expect(plain.has(carolFolder)).toBe(false);
  expect(plain.has(`${carolFolder}.acl`)).toBe(false);
  expect(plain.has(await memberContainer(ROOM, BOB))).toBe(true);
  // Something was stored in it: it stays, readable by members and writable by nobody but Alice.
  let stored = false;
  const used = await run(async (pod, url, method) => {
    if (stored || method !== "GET" || url !== carolFolder) return;
    stored = true;
    await pod.as(ALICE)(`${carolFolder}note.txt`, { method: "PUT", body: "x" });
  });
  expect(stored).toBe(true);
  expect(used.has(carolFolder)).toBe(true);
  expect(granted(used, [carolFolder], CAROL)).toEqual([]);
  // Another tab added Carol after the cleanup's last look at the member list: her folder stays.
  let gets = 0;
  let adopted = false;
  const taken = await run(async (pod, url, method) => {
    if (adopted || method !== "GET" || url !== `${carolFolder}.acl` || ++gets < 2) return;
    adopted = true;
    await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL]);
  });
  expect(adopted).toBe(true);
  expect(taken.has(carolFolder)).toBe(true);
  expect(rules(taken, carolFolder).some((rule) => rule.agent.has(CAROL) && rule.canWrite)).toBe(
    true,
  );
  // Another tab added Carol between the cleanup's look at her folder's ACL and its delete (a folder's
  // ETag does not move with its ACL, so the delete goes through): her folder is made again.
  let late = false;
  const raced = await run(async (pod, url, method) => {
    if (late || method !== "GET" || url !== carolFolder) return;
    late = true;
    await addRoomMembers(pod.as(ALICE), ROOT, ROOM, ALICE, [CAROL]);
  });
  expect(late).toBe(true);
  expect(raced.has(carolFolder)).toBe(true);
  expect(rules(raced, carolFolder).some((rule) => rule.agent.has(CAROL) && rule.canWrite)).toBe(
    true,
  );
  expect(granted(raced, [ROOM], CAROL)).not.toEqual([]);
  // A delete that loses its condition (the folder changed since it was listed) leaves it.
  const weak = await run(undefined, (url, method) =>
    method === "DELETE" && url === carolFolder ? new Response(null, { status: 412 }) : undefined,
  );
  expect(weak.has(carolFolder)).toBe(true);
  expect(granted(weak, [carolFolder], CAROL)).toEqual([]);
});
