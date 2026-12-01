// AUTHORED-BY Claude Fable 5.2
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import type { Notify } from "../notify.js";
import type { GrantSnapshot, ResourceKind, Role, RoleGrant } from "./index.js";
import {
  decide,
  grantsWithRoles,
  isRoleError,
  modesToRole,
  readGrants,
  rolesToModes,
  setGrants,
} from "./index.js";

const ROOT = "https://storage.example/root/";
const ID = "https://storage.example/";
const OWNER = "https://id.example/owner";
const BOB = "https://id.example/bob";
const CAROL = "https://id.example/carol";
const PURPOSE = "https://purpose.example/collaboration";
const CONTEXT = "https://www.w3.org/ns/lws/v1";
const LWS = "https://www.w3.org/ns/lws#";
const MEDIA = "application/lws+json";
const EXPIRES = new Date("2030-06-09T10:00:00.000Z");

async function setup() {
  const memory = createMemoryStorage({ protocol: "lws", root: ROOT, pageSize: 2 });
  const grants = (await memory.create(ROOT, null, { kind: "container" })).url;
  const requests = (await memory.create(ROOT, null, { kind: "container" })).url;
  const target = (await memory.create(ROOT, "note", { contentType: "text/plain" })).url;
  const other = (await memory.create(ROOT, "other", { contentType: "text/plain" })).url;
  const comments = (await memory.create(ROOT, null, { kind: "container" })).url;
  memory.features.accessControl = {
    state: "available",
    evidence: "fixture",
    detail: { model: "odrl-grants" },
  };
  for (const [key, endpoint] of [
    ["accessGrants", grants],
    ["accessRequests", requests],
  ] as const)
    memory.features[key] = {
      state: "available",
      evidence: "fixture",
      detail: { endpoint, profiles: [`${LWS}AccessProfile`] },
    };
  const storage = {
    ...memory,
    create: vi.fn(memory.create),
    read: vi.fn(memory.read),
    delete: vi.fn(memory.delete),
    listAll: vi.fn(memory.listAll),
  };
  const options = { storage, storageId: ID };
  const policy = (
    agent: string,
    action: string[],
    value: string[] = [target],
    constraint?: unknown[],
  ) => ({
    type: ["AccessPolicy"],
    action,
    assignee: agent,
    target: { type: "StorageResource", value },
    ...(constraint && { constraint }),
  });
  const seed = async (access: unknown[], type = "AccessGrant", extra: object = {}) =>
    (
      await memory.create(
        type === "AccessGrant" ? grants : requests,
        JSON.stringify({ "@context": [CONTEXT], type: [type], storage: ID, access, ...extra }),
        { contentType: MEDIA },
      )
    ).url;
  const writes = () => storage.create.mock.calls.length + storage.delete.mock.calls.length;
  return { memory, storage, options, target, other, comments, policy, seed, writes, requests };
}
const row = (
  role: Role,
  agent: RoleGrant["agent"] = { type: "webid", id: BOB },
  extra: Partial<RoleGrant> = {},
): RoleGrant => ({ agent, role, inherited: false, source: "", ...extra });
const roles = (grants: RoleGrant[]) =>
  grants
    .map(({ source: _source, ...rest }) => rest)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

describe("LWS ODRL role mapping", () => {
  const kinds: ResourceKind[] = ["resource", "folder", "document", "chatroom"];
  it.each(
    kinds.flatMap((kind) =>
      (["viewer", "commenter", "editor"] as const).map((role) => [kind, role]),
    ),
  )("round trips %s %s without Control", (kind, role) => {
    const ctx = { model: "odrl-grants", commentsContainer: `${ROOT}comments/` } as const;
    const modes = rolesToModes(role as Role, kind as ResourceKind, ctx);
    expect(modes.acr).toEqual([]);
    expect(modes.resource).not.toContain("control");
    expect(modesToRole(modes, kind as ResourceKind, ctx)).toBe(role);
  });
  it.each(kinds)("refuses manager on %s as unsupported", (kind) => {
    let caught: unknown;
    try {
      rolesToModes("manager", kind, { model: "odrl-grants" });
    } catch (error) {
      caught = error;
    }
    expect(isRoleError(caught)).toBe(true);
    expect(caught).toMatchObject({ code: "unsupported", feature: "accessControl" });
  });
  it("never projects Control or ACR modes to an LWS role", () => {
    const ctx = { model: "odrl-grants" } as const;
    expect(modesToRole(["read", "write", "control"], "resource", ctx)).toBeUndefined();
    expect(
      modesToRole({ resource: ["read", "write"], comments: [], acr: ["read"] }, "resource", ctx),
    ).toBeUndefined();
    expect(modesToRole(["read", "write"], "resource", ctx)).toBe("editor");
    expect(modesToRole(["read", "append"], "chatroom", ctx)).toBe("editor");
  });
});

describe("LWS ODRL role client", () => {
  it.each([
    ["viewer", "resource", ["read"]],
    ["editor", "resource", ["read", "modify", "create"]],
    ["editor", "folder", ["read", "modify", "create"]],
    ["editor", "document", ["read", "modify", "create"]],
    ["editor", "chatroom", ["read", "create"]],
  ] as const)("writes %s on a %s as one grant and reads it back", async (role, kind, actions) => {
    const { options, target, storage, writes } = await setup();
    const opts = { ...options, kind };
    const result = await setGrants([target, target], [row(role)], opts);
    expect(result).toEqual({
      applied: [target],
      failed: [],
      notification: { requested: false, delivered: false, deliveries: [] },
    });
    expect(JSON.parse(storage.create.mock.calls[0]?.[1] as string).access).toEqual([
      {
        type: ["AccessPolicy"],
        action: actions,
        assignee: BOB,
        target: { type: "StorageResource", value: [target] },
      },
    ]);
    const read = await grantsWithRoles(target, opts);
    const record = await storage.create.mock.results[0]?.value;
    expect(read).toEqual([row(role, undefined, { source: record?.url })]);
    // Reapplying what was read is a no-op.
    const before = writes();
    expect((await setGrants([target], read, opts)).applied).toEqual([target]);
    expect(writes()).toBe(before);
  });

  it("supports expiresAt and purpose, keeps differently constrained grants apart, and the public", async () => {
    const { options, target, storage, writes } = await setup();
    const selection = [
      row("viewer", undefined, { purpose: PURPOSE, expiresAt: EXPIRES }),
      row("editor"),
      row("viewer", { type: "public" }),
    ];
    expect((await setGrants([target], selection, options)).failed).toEqual([]);
    const bodies = storage.create.mock.calls.map(
      ([, body]) => JSON.parse(body as string).access[0],
    );
    expect(bodies[0].constraint).toEqual([
      { leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE },
      { leftOperand: "dateTime", operator: "lteq", rightOperand: EXPIRES.toISOString() },
    ]);
    expect(bodies[2].assignee).toBe("http://xmlns.com/foaf/0.1/Agent");
    const read = await grantsWithRoles(target, options);
    expect(roles(read)).toEqual(roles(selection));
    const before = writes();
    await setGrants([target], read, options);
    expect(writes()).toBe(before);
    // Removing only the constrained grant revokes exactly its record.
    const kept = read.filter((grant) => grant.purpose === undefined);
    expect((await setGrants([target], kept, options)).applied).toEqual([target]);
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(roles(await grantsWithRoles(target, options))).toEqual(roles(kept));
  });

  it("replaces a changed role by revoking its records before sharing, and removes the rest", async () => {
    const { options, target, storage, seed, policy } = await setup();
    const read = await seed([policy(BOB, ["read"])]);
    const write = await seed([policy(BOB, ["modify", "create"])]);
    const carol = await seed([policy(CAROL, ["read"])]);
    const snapshot = await readGrants(target, options);
    expect(roles(snapshot.grants)).toEqual(
      roles([row("editor"), row("viewer", { type: "webid", id: CAROL })]),
    );
    // Several records of one group report the first record as their source.
    expect(snapshot.grants.find((grant) => grant.role === "editor")?.source).toBe(
      [read, write].sort()[0],
    );
    const result = await setGrants([target], [row("viewer")], { ...options, expected: snapshot });
    expect(result.failed).toEqual([]);
    expect(await grantsWithRoles(target, options)).toEqual([
      expect.objectContaining({ role: "viewer", agent: { type: "webid", id: BOB } }),
    ]);
    const deleted = storage.delete.mock.calls.map(([url]) => url);
    expect(deleted).toEqual(expect.arrayContaining([read, write, carol]));
    // The pure removal (Carol) is applied before Bob's replacement.
    expect(deleted[0]).toBe(carol);
  });

  it("checks an expected snapshot or version map and refuses stale or missing tokens", async () => {
    const { options, target, other, seed, policy, writes } = await setup();
    const snapshot = await readGrants(target, options);
    const json = JSON.parse(JSON.stringify(snapshot)) as GrantSnapshot;
    await seed([policy(CAROL, ["read"])]);
    const stale = await setGrants([target], [row("viewer")], { ...options, expected: json });
    expect(stale.applied).toEqual([]);
    expect(stale.failed[0]?.error).toMatchObject({ code: "conflict" });
    const fresh = await readGrants(target, options);
    const missing = await setGrants([target, other], [], {
      ...options,
      expected: { [target]: fresh.version },
    });
    expect(missing.applied).toEqual([target]);
    expect(missing.failed).toEqual([
      { url: other, error: expect.objectContaining({ code: "conflict" }) },
    ]);
    const wrongUrl = await setGrants([other], [], { ...options, expected: fresh });
    expect(wrongUrl.failed[0]?.error).toMatchObject({ code: "conflict" });
    expect(writes()).toBe(1);
  });

  it("validates the whole selection before any request", async () => {
    const { options, target, storage } = await setup();
    const refused = async (grants: RoleGrant[], match: object | RegExp) => {
      const attempt = setGrants([target], grants, options);
      if (match instanceof RegExp) await expect(attempt).rejects.toThrow(match);
      else await expect(attempt).rejects.toMatchObject(match);
    };
    await refused([row("manager")], { code: "unsupported", feature: "accessControl" });
    await refused([row("viewer", { type: "authenticated" })], { code: "unsupported" });
    await refused([row("viewer", { type: "group", id: "https://id.example/group" })], {
      code: "unsupported",
    });
    await refused([row("viewer", { type: "app", id: "https://app.example/" })], {
      code: "unsupported",
    });
    await refused([row("viewer", undefined, { inherited: true })], { code: "inherited-grant" });
    await refused([row("viewer"), row("editor")], { code: "invalid-response" });
    await refused([row("viewer", { type: "webid", id: "not a url" })], /HTTP\(S\) identifier/);
    await refused([row("viewer", undefined, { purpose: "marketing" })], /HTTP\(S\) identifier/);
    await refused([row("viewer", undefined, { expiresAt: new Date(Number.NaN) })], /valid Date/);
    await refused(
      [row("viewer", undefined, { expiresAt: "2030-01-01" as unknown as Date })],
      /valid Date/,
    );
    await expect(
      setGrants([target], [row("commenter")], { ...options, kind: "document" }),
    ).rejects.toMatchObject({ code: "comments-container-required" });
    expect(storage.listAll).not.toHaveBeenCalled();
    expect(storage.create).not.toHaveBeenCalled();
  });

  it("omits Delete and partial grants from roles and refuses to edit them away", async () => {
    const { options, target, seed, policy, writes } = await setup();
    await seed([policy(BOB, ["read", "delete"])]);
    await seed([policy(CAROL, ["create"])]);
    expect(await grantsWithRoles(target, options)).toEqual([]);
    const before = writes();
    for (const selection of [[], [row("editor")]]) {
      const result = await setGrants([target], selection, options);
      expect(result.applied).toEqual([]);
      expect(result.failed[0]?.error).toMatchObject({ code: "unsupported" });
    }
    expect(writes()).toBe(before);
  });

  it("keeps an unchanged selection's exact records, including chatroom Write", async () => {
    const { options, target, seed, policy, writes } = await setup();
    await seed([policy(BOB, ["read", "modify"])]);
    const before = writes();
    const chat = { ...options, kind: "chatroom" as const };
    expect(await grantsWithRoles(target, chat)).toEqual([
      expect.objectContaining({ role: "editor" }),
    ]);
    expect((await setGrants([target], [row("editor")], chat)).applied).toEqual([target]);
    // A commenter without a comments container has a viewer's modes.
    await seed([policy(CAROL, ["read"])]);
    const carol = { type: "webid", id: CAROL } as const;
    const kept = await setGrants([target], [row("editor"), row("commenter", carol)], chat);
    expect(kept.applied).toEqual([target]);
    expect(writes()).toBe(before);
  });

  it("refuses to split a record that holds several grants", async () => {
    const { options, target, comments, seed, policy, writes } = await setup();
    await seed([policy(BOB, ["read"]), policy(CAROL, ["read"])]);
    const before = writes();
    const result = await setGrants([target], [row("viewer")], options);
    expect(result.failed[0]?.error).toMatchObject({ code: "unsupported" });
    // The same holds for a shared comments record.
    await seed([policy(BOB, ["create"], [comments]), policy(CAROL, ["create"], [comments])]);
    const both = [row("commenter"), row("commenter", { type: "webid", id: CAROL })];
    const withComments = { ...options, commentsContainer: comments };
    expect(roles(await grantsWithRoles(target, withComments))).toEqual(roles(both));
    const split = await setGrants(
      [target],
      [both[0] as RoleGrant, row("viewer", { type: "webid", id: CAROL })],
      withComments,
    );
    expect(split.failed[0]?.error).toMatchObject({ code: "unsupported", url: comments });
    expect(writes()).toBe(before);
  });

  it("grants and withdraws comment access with the commenter role", async () => {
    const { options, target, comments, storage, seed, policy, writes } = await setup();
    const opts = { ...options, kind: "document" as const, commentsContainer: comments };
    const carol = { type: "webid", id: CAROL } as const;
    expect((await setGrants([target], [row("commenter")], opts)).failed).toEqual([]);
    const created = storage.create.mock.calls.map(
      ([, body]) => JSON.parse(body as string).access[0],
    );
    expect(created.map((access) => [access.action, access.target.value])).toEqual([
      [["read"], [target]],
      [["create"], [comments]],
    ]);
    expect(await grantsWithRoles(target, opts)).toEqual([
      expect.objectContaining({ role: "commenter" }),
    ]);
    let before = writes();
    await setGrants([target], [row("commenter")], opts);
    expect(writes()).toBe(before);
    // A viewer becomes a commenter with one comments grant; existing comment Write also counts.
    await seed([policy(CAROL, ["read"])]);
    await seed([policy(CAROL, ["modify"], [comments])]);
    before = writes();
    expect(roles(await grantsWithRoles(target, opts))).toEqual(
      roles([row("commenter"), row("commenter", carol)]),
    );
    await setGrants([target], [row("commenter"), row("commenter", carol)], opts);
    expect(writes()).toBe(before);
    // Comment Write cannot be reduced to remove commenting.
    const refused = await setGrants([target], [row("commenter"), row("viewer", carol)], opts);
    expect(refused.failed[0]?.error).toMatchObject({ code: "unsupported", url: comments });
    // Commenter to editor withdraws Bob's comment grant; an agent without access is ignored.
    const dave = await seed([policy("https://id.example/dave", ["create"], [comments])]);
    const promoted = await setGrants([target], [row("editor"), row("commenter", carol)], opts);
    expect(promoted.failed).toEqual([]);
    expect(roles(await grantsWithRoles(target, opts))).toEqual(
      roles([row("editor"), row("commenter", carol)]),
    );
    expect(storage.delete.mock.calls.map(([url]) => url)).not.toContain(dave);
  });

  it("keeps the other comment modes when a commenter is removed, and adds Append beside Read", async () => {
    const { options, target, comments, seed, policy, memory } = await setup();
    const opts = { ...options, commentsContainer: comments };
    await seed([policy(BOB, ["read"])]);
    await seed([policy(BOB, ["read", "create"], [comments])]);
    await seed([policy(CAROL, ["read"])]);
    await seed([policy(CAROL, ["read"], [comments])]);
    const carol = { type: "webid", id: CAROL } as const;
    const result = await setGrants([target], [row("viewer"), row("commenter", carol)], opts);
    expect(result.failed).toEqual([]);
    const client = (await import("../index.js")).createAccessClient({
      storage: memory,
      storageId: ID,
    });
    const listed = await client.grants(comments);
    expect(listed.map((grant) => [grant.agent, [...grant.modes].sort()]).sort()).toEqual(
      [
        [BOB, ["read"]],
        [CAROL, ["read"]],
        [CAROL, ["append"]],
      ].sort(),
    );
  });

  it("reports per-resource failures, re-reads before applying and is not atomic", async () => {
    const { options, target, other, comments, storage, memory } = await setup();
    const outside = "https://elsewhere.example/doc";
    const scoped = await setGrants([outside, target], [row("viewer")], options);
    expect(scoped.applied).toEqual([target]);
    expect(scoped.failed).toEqual([{ url: outside, error: expect.any(StorageError) }]);
    // Two resources sharing one comments container: the second plan is stale once the first applied.
    const opts = { ...options, commentsContainer: comments };
    const shared = await setGrants([target, other], [row("commenter")], opts);
    expect(shared.applied).toEqual([target]);
    expect(shared.failed).toEqual([
      { url: other, error: expect.objectContaining({ code: "conflict" }) },
    ]);
    expect((await setGrants([other], [row("commenter")], opts)).applied).toEqual([other]);
    // A failed share is reported for its resource only.
    storage.create.mockRejectedValueOnce(
      new StorageError("forbidden", { url: target, status: 403 }),
    );
    const failed = await setGrants(
      [target],
      [row("commenter"), row("viewer", { type: "public" })],
      opts,
    );
    expect(failed.applied).toEqual([]);
    expect(failed.failed).toEqual([{ url: target, error: expect.any(StorageError) }]);
    // A Solid storage is refused by the grant service check for every resource.
    const solid = createMemoryStorage({ protocol: "solid", root: ROOT });
    const wrong = await setGrants([target], [], { storage: solid, storageId: ID });
    expect(wrong.failed[0]?.error).toMatchObject({ code: "unsupported" });
    await expect(grantsWithRoles(target, { storage: solid, storageId: ID })).rejects.toMatchObject({
      code: "unsupported",
    });
    void memory;
  });

  it("announces new and changed LWS roles through the supplied notifier only", async () => {
    const { options, target, comments } = await setup();
    const notifier = vi.fn<Notify>(async () => ({
      delivered: true,
      inbox: "https://id.example/inbox/",
    }));
    const opts = {
      ...options,
      commentsContainer: comments,
      notify: true,
      webId: OWNER,
      notifier,
      message: "Hi",
    };
    const first = await setGrants(
      [target],
      [row("viewer"), row("viewer", { type: "public" })],
      opts,
    );
    expect(first.notification).toEqual({
      requested: true,
      message: "Hi",
      delivered: true,
      deliveries: [
        {
          url: target,
          agent: BOB,
          role: "viewer",
          delivered: true,
          inbox: "https://id.example/inbox/",
        },
      ],
    });
    expect(notifier).toHaveBeenCalledExactlyOnceWith(BOB, {
      type: "Announce",
      object: target,
      summary: "Shared with you as viewer",
      actor: OWNER,
      content: "Hi",
    });
    // Unchanged: silent. Viewer to commenter (comments only) and to editor: announced once each.
    expect(
      (await setGrants([target], [row("viewer"), row("viewer", { type: "public" })], opts))
        .notification.deliveries,
    ).toEqual([]);
    const commenter = await setGrants([target], [row("commenter")], opts);
    expect(commenter.notification.deliveries.map((d) => d.role)).toEqual(["commenter"]);
    const editor = await setGrants([target], [row("editor")], opts);
    expect(editor.notification.deliveries.map((d) => d.role)).toEqual(["editor"]);
    // A new commenter is planned on the resource and on the comments container: told once.
    const dave = { type: "webid", id: "https://id.example/dave" } as const;
    const added = await setGrants([target], [row("editor"), row("commenter", dave)], opts);
    expect(added.notification.deliveries.map((d) => [d.agent, d.role])).toEqual([
      [dave.id, "commenter"],
    ]);
    // The caller's own access is never announced to them.
    const self = await setGrants(
      [target],
      [row("editor"), row("commenter", dave), row("viewer", { type: "webid", id: OWNER })],
      opts,
    );
    expect(self.applied).toEqual([target]);
    expect(self.notification.deliveries).toEqual([]);
    await setGrants([target], [row("editor")], options);
    // Without a notifier or sender the attempt is reported as unavailable.
    for (const partial of [{ webId: OWNER }, { notifier }, {}]) {
      const result = await setGrants([target], [row("viewer", { type: "webid", id: CAROL })], {
        ...options,
        notify: true,
        ...partial,
      });
      expect(result.notification).toMatchObject({
        delivered: false,
        deliveries: [{ agent: CAROL, delivered: false, inbox: null, reason: "unavailable" }],
      });
      await setGrants([target], [], options);
    }
  });
});

describe("LWS decide", () => {
  const request = (agent: string, action: string[], constraint?: unknown[]) =>
    ({ agent, action, constraint }) as const;
  async function pending(
    spec: ReturnType<typeof request> = request(BOB, ["read", "modify"]),
    targets?: (target: string, other: string) => string[],
  ) {
    const ctx = await setup();
    const value = targets?.(ctx.target, ctx.other) ?? [ctx.target];
    const id = await ctx.seed(
      [ctx.policy(spec.agent, spec.action, value, spec.constraint)],
      "AccessRequest",
    );
    return { ...ctx, id };
  }

  it("approves with one grant per requested resource, never beyond the request, and replays idempotently", async () => {
    const constraint = [
      { leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE },
      { leftOperand: "dateTime", operator: "lteq", rightOperand: EXPIRES.toISOString() },
    ];
    const ctx = await pending(request(BOB, ["read", "modify", "delete"], constraint), (a, b) => [
      a,
      b,
    ]);
    const result = await decide({ id: ctx.id }, { approve: true }, ctx.options);
    expect(result).toEqual({
      status: "approved",
      dismissed: false,
      grants: [
        { target: ctx.target, url: expect.any(String), role: "editor" },
        { target: ctx.other, url: expect.any(String), role: "editor" },
      ],
    });
    const body = JSON.parse(ctx.storage.create.mock.calls[0]?.[1] as string);
    expect(body.type).toEqual(["AccessGrant"]);
    // Only requested modes that the role covers: no create, no delete.
    expect(body.access[0]).toEqual({
      type: ["AccessPolicy"],
      action: ["read", "modify"],
      assignee: BOB,
      target: { type: "StorageResource", value: [ctx.target] },
      constraint,
    });
    expect(await grantsWithRoles(ctx.target, ctx.options)).toEqual([
      row("editor", undefined, {
        purpose: PURPOSE,
        expiresAt: EXPIRES,
        source: result.grants[0]?.url,
      }),
    ]);
    const before = ctx.writes();
    expect(await decide({ id: ctx.id }, { approve: true }, ctx.options)).toEqual(result);
    expect(ctx.writes()).toBe(before);
  });

  it("narrows to viewer, applies the owner's expiry and refuses a wider role", async () => {
    const ctx = await pending();
    const expiresAt = new Date("2031-01-01T00:00:00.000Z");
    const decision = { approve: true, role: "viewer" as const, expiresAt };
    const result = await decide({ id: ctx.id }, decision, ctx.options);
    expect(result).toMatchObject({ status: "approved", expiresAt });
    expect(result.expiresAt).not.toBe(expiresAt);
    expect(await grantsWithRoles(ctx.target, ctx.options)).toEqual([
      expect.objectContaining({ role: "viewer", expiresAt }),
    ]);
    const viewer = await pending(request(BOB, ["read"]));
    await expect(
      decide({ id: viewer.id }, { approve: true, role: "editor" }, viewer.options),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(viewer.writes()).toBe(0);
    // A chatroom request for Read and Create is an editor request there.
    const chat = await pending(request(BOB, ["read", "create"]));
    const approved = await decide(
      { id: chat.id },
      { approve: true },
      { ...chat.options, kind: "chatroom" },
    );
    expect(approved.grants[0]?.role).toBe("editor");
  });

  it("refuses public, role-less, vanished and malformed decisions before writing", async () => {
    const open = await pending(request("http://xmlns.com/foaf/0.1/Agent", ["read"]));
    await expect(decide({ id: open.id }, { approve: true }, open.options)).rejects.toMatchObject({
      code: "unsupported",
    });
    const odd = await pending(request(BOB, ["create"]));
    await expect(decide({ id: odd.id }, { approve: true }, odd.options)).rejects.toMatchObject({
      code: "unsupported",
    });
    const ctx = await pending();
    await expect(
      decide({ id: `${ROOT}missing` }, { approve: true }, ctx.options),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(decide({ id: "nope" }, { approve: true }, ctx.options)).rejects.toThrow(TypeError);
    for (const decision of [
      { approve: "yes" },
      { approve: true, role: "manager" },
      { approve: true, expiresAt: new Date(Number.NaN) },
      { approve: true, expiresAt: 5 },
    ])
      await expect(decide({ id: ctx.id }, decision as never, ctx.options)).rejects.toThrow(
        TypeError,
      );
    expect(open.writes() + odd.writes() + ctx.writes()).toBe(0);
  });

  it("denies by deleting the listed request with its ETag, idempotently", async () => {
    const ctx = await pending();
    const etag = (await ctx.memory.read(ctx.id)).etag;
    expect(await decide({ id: ctx.id }, { approve: false }, ctx.options)).toEqual({
      status: "denied",
      grants: [],
      dismissed: true,
    });
    expect(ctx.storage.delete).toHaveBeenCalledExactlyOnceWith(ctx.id, { ifMatch: etag });
    expect(await decide({ id: ctx.id }, { approve: false }, ctx.options)).toMatchObject({
      dismissed: false,
    });
    expect(ctx.storage.create).not.toHaveBeenCalled();
    // An arbitrary in-storage URL is never deleted, and an outside one is refused.
    expect(await decide({ id: ctx.target }, { approve: false }, ctx.options)).toMatchObject({
      dismissed: false,
    });
    await expect(
      decide({ id: "https://elsewhere.example/r" }, { approve: false }, ctx.options),
    ).rejects.toBeInstanceOf(StorageError);
    expect(ctx.storage.delete).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    "",
    " ",
    "*",
  ])("refuses to delete a request without a usable validator (%j)", async (etag) => {
    const ctx = await pending();
    const read = await ctx.memory.read(ctx.id);
    ctx.storage.read.mockResolvedValue({ ...read, etag });
    await expect(decide({ id: ctx.id }, { approve: false }, ctx.options)).rejects.toMatchObject({
      code: "precondition-required",
    });
    expect(ctx.storage.delete).not.toHaveBeenCalled();
  });
});
