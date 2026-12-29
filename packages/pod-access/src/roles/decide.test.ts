// AUTHORED-BY Claude Opus 5.5
// SDK-APP-04 LWS decide(): review binding (H1), poisoned inboxes (M1), partial approvals (M2),
// expiry (L1) and agents on results (L2).
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, test } from "vitest";
import { lwsSetup } from "../../test/lws-roles-helpers.js";
import {
  decideLwsRequest as decide,
  dismissLwsRequest,
  type LwsRequestEntry,
  listLwsRequests,
  readLwsGrants,
} from "./index.js";

const BOB = "https://id.example/bob";
const MALLORY = "https://id.example/mallory";
const PURPOSE = "https://purpose.example/collaboration";
const PUBLIC = "http://xmlns.com/foaf/0.1/Agent";
const NOW = new Date("2026-12-01T00:00:00.000Z");
const until = (iso: string) => [{ leftOperand: "dateTime", operator: "lteq", rightOperand: iso }];

async function setup() {
  const s = await lwsSetup();
  const ask = (access: unknown[], extra: Record<string, unknown> = {}) =>
    s.seed({ ...s.doc(access, "AccessRequest"), ...extra }, s.requests);
  const options = { ...s.options, now: () => NOW };
  const pending = async (id: string) => {
    const entry = (await listLwsRequests(options)).requests.find((e) => e.id === id);
    if (entry?.status !== "pending") throw new Error("not pending");
    return entry;
  };
  return { ...s, ask, options, pending };
}

describe("listLwsRequests", () => {
  test("lists pending requests and surfaces poisoned records as unreadable (M1)", async () => {
    const s = await setup();
    const good = await s.ask([s.policy(BOB, [s.target], ["read"])], {
      inbox: "https://id.example/bob/inbox/",
    });
    const malformed = await s.seed({ ...s.doc([], "AccessRequest"), unknown: 1 }, s.requests);
    const json = (await s.memory.create(s.requests, "{", { contentType: "application/lws+json" }))
      .url;
    const many = await s.ask([s.policy(BOB), s.policy(MALLORY)]);
    const pub = await s.ask([s.policy(PUBLIC)]);
    const conflicting = await s.ask([
      s.policy(BOB, [s.target], ["read"]),
      s.policy(BOB, [s.target], ["modify"], until("2030-01-01T00:00:00Z")),
    ]);
    const merged = await s.ask([
      s.policy(BOB, [s.target], ["read"]),
      s.policy(BOB, [s.target, s.other], ["modify"]),
    ]);
    const list = (await listLwsRequests(s.options)).requests;
    const byId = new Map(list.map((e) => [e.id, e]));
    expect(byId.get(good)).toMatchObject({
      status: "pending",
      agent: BOB,
      inbox: "https://id.example/bob/inbox/",
      targets: [{ target: s.target, modes: ["read"] }],
    });
    expect(byId.get(malformed)).toMatchObject({ status: "unreadable", reason: "malformed" });
    expect(byId.get(json)).toMatchObject({ status: "unreadable", reason: "malformed" });
    expect(byId.get(many)).toMatchObject({ status: "unreadable", reason: "multiple-agents" });
    expect(byId.get(pub)).toMatchObject({ status: "unreadable", reason: "public" });
    expect(byId.get(conflicting)).toMatchObject({
      status: "unreadable",
      reason: "conflicting-constraints",
    });
    expect(byId.get(merged)).toMatchObject({ status: "pending" });
    expect((byId.get(merged) as { targets: unknown[] }).targets).toEqual(
      expect.arrayContaining([
        { target: s.target, modes: ["read", "write"] },
        { target: s.other, modes: ["write"] },
      ]),
    );
    // The poisoned records block neither approving nor denying the good one.
    const result = await decide(byId.get(good) as LwsRequestEntry, { approve: true }, s.options);
    expect(result.status).toBe("approved");
    // An unreadable record can be denied, never approved, and dismissed by URL.
    await expect(
      decide(byId.get(malformed) as LwsRequestEntry, { approve: true }, s.options),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(
      await decide(byId.get(malformed) as LwsRequestEntry, { approve: false }, s.options),
    ).toEqual({ id: malformed, status: "denied", grants: [], requestRemoved: true });
    expect(await dismissLwsRequest(json, s.options)).toBe(true);
    expect(await dismissLwsRequest(json, s.options)).toBe(false);
    expect(await dismissLwsRequest(s.target, s.options)).toBe(false);
  });

  test("a record that cannot be read is unreadable and needs an ETag to be dismissed", async () => {
    const s = await setup();
    const id = await s.ask([s.policy()]);
    s.storage.read.mockRejectedValueOnce(new Error("network"));
    expect((await listLwsRequests(s.options)).requests).toEqual([
      expect.objectContaining({ id, status: "unreadable", reason: "malformed" }),
    ]);
    s.storage.read.mockRejectedValueOnce(new Error("network"));
    await expect(dismissLwsRequest(id, s.options)).rejects.toMatchObject({
      code: "precondition-required",
    });
    expect(s.storage.delete).not.toHaveBeenCalled();
  });
});

describe("decide (LWS)", () => {
  test("approval binds to the reviewed record: a rewrite is refused with conflict (H1)", async () => {
    const s = await setup();
    const id = await s.ask([s.policy(BOB, [s.target], ["read"])]);
    const reviewed = await s.pending(id);
    // The record is rewritten in place to ask for more, for someone else, elsewhere.
    await s.memory.write(
      id,
      JSON.stringify(
        s.doc([s.policy(MALLORY, [s.other], ["read", "modify", "create"])], "AccessRequest"),
      ),
      { contentType: "application/lws+json", ifMatch: (await s.memory.read(id)).etag as string },
    );
    await expect(decide(reviewed, { approve: true }, s.options)).rejects.toMatchObject({
      code: "conflict",
      url: id,
    });
    await expect(decide(reviewed, { approve: false }, s.options)).rejects.toMatchObject({
      code: "conflict",
    });
    expect(s.storage.create).toHaveBeenCalledTimes(0);
    expect(await s.bodies()).toEqual([]);
    // A forged or missing version is refused before any I/O.
    await expect(
      decide({ ...reviewed, version: undefined } as never, { approve: true }, s.options),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(decide(null as never, { approve: true }, s.options)).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(
      decide({ ...reviewed, version: "x" }, { approve: true }, s.options),
    ).rejects.toMatchObject({ code: "conflict" });
    // After a decision removes the request it is no longer listed.
    const fresh = await s.pending(id);
    await decide(fresh, { approve: false }, s.options);
    await expect(decide(fresh, { approve: false }, s.options)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  test("approves the highest fully requested role, names the agent and returns the expiry", async () => {
    const s = await setup();
    const id = await s.ask([
      s.policy(
        BOB,
        [s.target],
        ["read", "modify", "create", "delete"],
        [
          { leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE },
          ...until("2027-06-01T00:00:00Z"),
        ],
      ),
      s.policy(BOB, [s.other], ["read", "modify"]),
    ]);
    const result = await decide(await s.pending(id), { approve: true }, s.options);
    expect(result).toMatchObject({ id, status: "approved", requestRemoved: true });
    expect(result.grants).toHaveLength(2);
    expect(result.grants).toEqual(
      expect.arrayContaining([
        {
          target: s.target,
          url: expect.any(String),
          agent: BOB,
          role: "editor",
          modes: ["read", "write", "append"],
          expiresAt: new Date("2027-06-01T00:00:00Z"),
          purpose: PURPOSE,
          reused: false,
        },
        {
          target: s.other,
          url: expect.any(String),
          agent: BOB,
          role: "viewer",
          modes: ["read"],
          expiresAt: null,
          reused: false,
        },
      ]),
    );
    expect((await listLwsRequests(s.options)).requests).toEqual([]);
    expect((await readLwsGrants(s.target, s.options)).grants).toEqual([
      expect.objectContaining({
        role: "editor",
        purpose: PURPOSE,
        expiresAt: new Date("2027-06-01T00:00:00Z"),
      }),
    ]);
  });

  test("a chosen role is never wider than the request; manager/commenter are refused", async () => {
    const s = await setup();
    const id = await s.ask([s.policy(BOB, [s.target], ["read", "modify"])]);
    const entry = await s.pending(id);
    for (const role of ["editor", "commenter", "manager"] as const)
      await expect(decide(entry, { approve: true, role }, s.options)).rejects.toMatchObject({
        code: "unsupported",
      });
    const appendOnly = await s.pending(await s.ask([s.policy(BOB, [s.target], ["create"])]));
    await expect(decide(appendOnly, { approve: true }, s.options)).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(s.storage.create).not.toHaveBeenCalled();
    const viewer = await decide(entry, { approve: true, role: "viewer" }, s.options);
    expect(viewer.grants.map((g) => [g.role, g.modes])).toEqual([["viewer", ["read"]]]);
    const chat = await s.pending(await s.ask([s.policy(BOB, [s.other], ["read", "create"])]));
    const chatroom = await decide(
      chat,
      { approve: true, role: "editor" },
      { ...s.options, kind: "chatroom" },
    );
    expect(chatroom.grants[0]?.modes).toEqual(["read", "append"]);
  });

  test("expiry: never later than requested, never already past, always reported (L1)", async () => {
    const s = await setup();
    const limited = await s.pending(
      await s.ask([s.policy(BOB, [s.target], ["read"], until("2027-01-01T00:00:00Z"))]),
    );
    await expect(
      decide(limited, { approve: true, expiresAt: new Date("2099-01-01T00:00:00Z") }, s.options),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      decide(limited, { approve: true, expiresAt: new Date("2026-01-01T00:00:00Z") }, s.options),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      decide(limited, { approve: true, expiresAt: new Date("nope") }, s.options),
    ).rejects.toBeInstanceOf(TypeError);
    const shorter = await decide(
      limited,
      { approve: true, expiresAt: new Date("2026-12-31T00:00:00Z") },
      s.options,
    );
    expect(shorter.grants[0]?.expiresAt).toEqual(new Date("2026-12-31T00:00:00Z"));
    const stale = await s.pending(
      await s.ask([s.policy(BOB, [s.other], ["read"], until("2026-06-01T00:00:00Z"))]),
    );
    await expect(decide(stale, { approve: true }, s.options)).rejects.toBeInstanceOf(RangeError);
    const open = await s.pending(await s.ask([s.policy(BOB, [s.other], ["read"])]));
    const chosen = await decide(
      open,
      { approve: true, expiresAt: new Date("2028-01-01T00:00:00Z") },
      { ...s.options, now: undefined },
    );
    expect(chosen.grants[0]?.expiresAt).toEqual(new Date("2028-01-01T00:00:00Z"));
  });

  test("a retried approval reuses identical grants instead of writing new ones", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(BOB, [s.target], ["read"])]));
    await s.seed(s.doc([s.policy(BOB, [s.target], ["read"], until("2029-01-01T00:00:00Z"))]));
    const entry = await s.pending(await s.ask([s.policy(BOB, [s.target], ["read"])]));
    const result = await decide(entry, { approve: true }, s.options);
    expect(result.grants[0]?.reused).toBe(true);
    expect(s.storage.create.mock.calls.filter(([c]) => c === s.grants)).toHaveLength(0);
  });

  test("a failure part-way reports the grants already written (M2)", async () => {
    const s = await setup();
    const entry = await s.pending(
      await s.ask([s.policy(BOB, [s.target], ["read"]), s.policy(BOB, [s.other], ["read"])]),
    );
    const error = new StorageError("forbidden", { url: s.grants, method: "POST", status: 403 });
    const real = s.storage.create.getMockImplementation() as typeof s.memory.create;
    let calls = 0;
    s.storage.create.mockImplementation(async (...args) => {
      if (args[0] === s.grants && ++calls === 2) throw error;
      return real(...args);
    });
    const thrown = await decide(entry, { approve: true }, s.options).catch((e: unknown) => e);
    expect(thrown).toMatchObject({
      code: "partial-approval",
      url: entry.id,
      cause: error,
      grants: [expect.objectContaining({ agent: BOB, role: "viewer", reused: false })],
    });
    // The request stays listed; a retry reuses the first grant and finishes.
    const retry = await decide(await s.pending(entry.id), { approve: true }, s.options);
    expect(retry.grants.map((g) => g.reused).sort()).toEqual([false, true]);
    // A failure on the first target is rethrown unchanged.
    const next = await s.pending(
      await s.ask([s.policy(BOB, [s.target], ["read", "modify", "create"])]),
    );
    s.storage.create.mockRejectedValueOnce(error);
    await expect(decide(next, { approve: true }, s.options)).rejects.toBe(error);
  });

  test("approval stands when the request cannot be removed", async () => {
    const s = await setup();
    const entry = await s.pending(await s.ask([s.policy()]));
    s.storage.delete.mockRejectedValueOnce(new Error("denied"));
    const result = await decide(entry, { approve: true }, s.options);
    expect(result).toMatchObject({ status: "approved", requestRemoved: false });
    expect((await listLwsRequests(s.options)).requests).toHaveLength(1);
  });
});
