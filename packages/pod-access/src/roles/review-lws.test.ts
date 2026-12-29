// AUTHORED-BY Claude Opus 5.5
// Regression tests for the review of 56c4a28a9 (probes P1-P7 inverted): reserved service targets,
// agent classes, containers and floods in the request service, comments-container scoping,
// comments-only access, per-target kinds.
import { describe, expect, test } from "vitest";
import { lwsSetup } from "../../test/lws-roles-helpers.js";
import {
  decideLwsRequest,
  dismissLwsRequest,
  type LwsRequestEntry,
  listLwsRequests,
  MAX_LWS_REQUESTS,
  type RoleGrant,
  readLwsGrants,
  setLwsGrants,
} from "./index.js";

const BOB = "https://id.example/bob";
const CAROL = "https://id.example/carol";
const NOW = new Date("2026-12-01T00:00:00.000Z");
const CLASSES = [
  "http://www.w3.org/ns/solid/acp#PublicAgent",
  "http://www.w3.org/ns/solid/acp#AuthenticatedAgent",
  "http://www.w3.org/ns/auth/acl#AuthenticatedAgent",
];
const row = (role: RoleGrant["role"], id = BOB): RoleGrant => ({
  agent: { type: "webid", id },
  role,
  inherited: false,
  source: "",
});

async function setup() {
  const s = await lwsSetup();
  const ask = (access: unknown[]) => s.seed(s.doc(access, "AccessRequest"), s.requests);
  const options = { ...s.options, now: () => NOW };
  const find = async (id: string) =>
    (await listLwsRequests(options)).requests.find((e) => e.id === id) as LwsRequestEntry;
  return { ...s, ask, options, find };
}

describe("reserved service targets (M1, probes P1/P1b)", () => {
  test("requests for the access services are unreadable and never approved", async () => {
    const s = await setup();
    const child = `${s.grants}x`;
    for (const target of [s.grants, s.requests, child]) {
      const id = await s.ask([s.policy(BOB, [target], ["read", "modify", "create"])]);
      const entry = await s.find(id);
      expect(entry).toMatchObject({ status: "unreadable", reason: "reserved-target" });
      await expect(decideLwsRequest(entry, { approve: true }, s.options)).rejects.toMatchObject({
        code: "unsupported",
      });
      expect(await decideLwsRequest(entry, { approve: false }, s.options)).toMatchObject({
        status: "denied",
      });
    }
    expect(await s.bodies()).toEqual([]);
  });

  test("setLwsGrants refuses the services as targets or comments container before I/O", async () => {
    const s = await setup();
    for (const [urls, extra] of [
      [[s.grants], {}],
      [[`${s.requests}r`], {}],
      [[s.target], { commentsContainer: s.requests }],
    ] as const)
      await expect(
        setLwsGrants([...urls], [row("viewer")], { ...s.options, ...extra }),
      ).rejects.toMatchObject({ code: "unsupported" });
    expect(s.storage.listAll).not.toHaveBeenCalled();
    // A slashless endpoint reserves itself and its children only.
    s.memory.features.accessGrants.detail.endpoint = s.grants.slice(0, -1);
    await expect(
      setLwsGrants([`${s.grants.slice(0, -1)}/x`], [row("viewer")], s.options),
    ).rejects.toMatchObject({ code: "unsupported" });
  });
});

test("grant roles work without an advertised request service", async () => {
  const s = await setup();
  s.memory.features.accessRequests.detail.endpoint = undefined;
  expect((await setLwsGrants([s.target], [row("viewer")], s.options)).applied).toEqual([s.target]);
  s.memory.features.accessRequests = {
    ...s.memory.features.accessRequests,
    state: "unsupported",
  } as never;
  expect((await setLwsGrants([s.target], [row("editor")], s.options)).applied).toEqual([s.target]);
});

describe("agent classes (M2, probe P7)", () => {
  test.each(CLASSES)("a request for %s is unreadable and refused", async (agent) => {
    const s = await setup();
    const entry = await s.find(await s.ask([s.policy(agent, [s.target], ["read"])]));
    expect(entry).toMatchObject({ status: "unreadable", reason: "agent-class" });
    await expect(decideLwsRequest(entry, { approve: true }, s.options)).rejects.toMatchObject({
      code: "unsupported",
    });
    await expect(setLwsGrants([s.target], [row("viewer", agent)], s.options)).rejects.toMatchObject(
      { code: "unsupported" },
    );
    expect(s.storage.create).not.toHaveBeenCalled();
  });
});

describe("request-service robustness (M3, probe P4)", () => {
  test("a container in the request service is an unreadable entry, not a failed listing", async () => {
    const s = await setup();
    const good = await s.ask([s.policy(BOB, [s.target], ["read"])]);
    const box = (await s.memory.create(s.requests, null, { kind: "container" })).url;
    const listing = await listLwsRequests(s.options);
    expect(listing.truncated).toBe(false);
    expect(listing.requests.find((e) => e.id === box)).toMatchObject({
      status: "unreadable",
      reason: "container",
    });
    expect((await decideLwsRequest(await s.find(good), { approve: true }, s.options)).status).toBe(
      "approved",
    );
    // HEAD supplies the container's validator; without one it cannot be dismissed.
    s.storage.head = async () => {
      throw new Error("offline");
    };
    await expect(dismissLwsRequest(box, s.options)).rejects.toMatchObject({
      code: "precondition-required",
    });
    s.storage.head = s.memory.head;
    expect(await dismissLwsRequest(box, s.options)).toBe(true);
  });

  test("listings are capped and decisions read only their own record", async () => {
    const s = await setup();
    const ids: string[] = [];
    for (let i = 0; i <= MAX_LWS_REQUESTS; i++)
      ids.push(await s.ask([s.policy(BOB, [s.target], ["read"])]));
    const listing = await listLwsRequests(s.options);
    expect(listing.truncated).toBe(true);
    expect(listing.requests).toHaveLength(MAX_LWS_REQUESTS);
    const entry = listing.requests[0] as LwsRequestEntry;
    s.storage.read.mockClear();
    await decideLwsRequest(entry, { approve: false }, s.options);
    expect(s.storage.read.mock.calls.map(([url]) => url)).toEqual([entry.id]);
    s.storage.read.mockClear();
    // Any other record (listing order is the server's, so the denied one may be the last posted).
    const other = ids.find((id) => id !== entry.id) as string;
    expect(await dismissLwsRequest(other, s.options)).toBe(true);
    expect(s.storage.read).toHaveBeenCalledTimes(1);
  });

  test("duplicate members and the endpoint itself are skipped, never decided", async () => {
    const s = await setup();
    const id = await s.ask([s.policy()]);
    const real = s.memory.listAll;
    s.storage.listAll.mockImplementation(async function* (url: string) {
      for await (const entry of real(url)) {
        yield entry;
        yield entry;
      }
      yield { url, kind: "container" } as never;
    });
    expect((await listLwsRequests(s.options)).requests.map((e) => e.id)).toEqual([id]);
    expect(await dismissLwsRequest(s.requests, s.options)).toBe(false);
  });
});

describe("comments container scoping (M4/L1, probes P2/P3)", () => {
  const doc = (s: Awaited<ReturnType<typeof setup>>) => ({
    ...s.options,
    kind: "document" as const,
    commentsContainer: s.comments,
  });

  test("another agent's Read on the comments container does not block unrelated edits", async () => {
    const s = await setup();
    const carol = await s.seed(s.doc([s.policy(CAROL, [s.comments], ["read"])]));
    const options = doc(s);
    const before = await readLwsGrants(s.target, options);
    const result = await setLwsGrants([s.target], [row("viewer")], {
      ...options,
      expected: before,
    });
    expect(result).toMatchObject({
      applied: [s.target],
      failed: [],
      kept: [{ url: s.target, agent: { type: "webid", id: CAROL }, reason: "comments-only" }],
    });
    expect((await s.bodies()).map((r) => r.id)).toContain(carol);
  });

  test("a comments-only Append grant survives a snapshot round-trip and is reported", async () => {
    const s = await setup();
    const carol = await s.seed(s.doc([s.policy(CAROL, [s.comments], ["create"])]));
    const options = doc(s);
    const before = await readLwsGrants(s.target, options);
    expect(before.grants).toEqual([]);
    const result = await setLwsGrants([s.target], [...before.grants, row("viewer")], {
      ...options,
      expected: before,
    });
    expect(result.kept).toEqual([
      { url: s.target, agent: { type: "webid", id: CAROL }, reason: "comments-only" },
    ]);
    expect((await s.bodies()).map((r) => r.id)).toContain(carol);
  });

  test("unprojected access is reported as kept", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read", "delete"])]));
    expect((await setLwsGrants([s.target], [], s.options)).kept).toEqual([
      { url: s.target, agent: { type: "webid", id: CAROL }, reason: "unprojected" },
    ]);
  });
});

describe("per-target kinds (L4, probe P6)", () => {
  test("kind applies only to a single-target request; containers are folders", async () => {
    const s = await setup();
    const one = await s.find(await s.ask([s.policy(BOB, [s.target], ["read", "create"])]));
    const chat = await decideLwsRequest(one, { approve: true }, { ...s.options, kind: "chatroom" });
    expect(chat.grants.map((g) => [g.role, g.modes])).toEqual([["editor", ["read", "append"]]]);
    const both = await s.find(
      await s.ask([
        s.policy(BOB, [s.other], ["read", "create"]),
        s.policy(BOB, [s.comments], ["read", "modify", "create"]),
      ]),
    );
    await expect(
      decideLwsRequest(both, { approve: true }, { ...s.options, kind: "chatroom" }),
    ).rejects.toBeInstanceOf(TypeError);
    const mixed = await decideLwsRequest(both, { approve: true }, s.options);
    expect(Object.fromEntries(mixed.grants.map((g) => [g.target, [g.role, g.modes]]))).toEqual({
      [s.other]: ["viewer", ["read"]],
      [s.comments]: ["editor", ["read", "write", "append"]],
    });
    const mapped = await s.find(
      await s.ask([
        s.policy(BOB, [s.other], ["read", "create"]),
        s.policy(BOB, [s.target], ["read"]),
      ]),
    );
    const byMap = await decideLwsRequest(
      mapped,
      { approve: true },
      { ...s.options, kinds: { [s.other]: "chatroom" } },
    );
    expect(byMap.grants.find((g) => g.target === s.other)?.modes).toEqual(["read", "append"]);
  });
});
