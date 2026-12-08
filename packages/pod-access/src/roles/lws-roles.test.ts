// AUTHORED-BY Claude Opus 5.5
// SDK-APP-04 LWS ODRL role path: readLwsGrants / setLwsGrants over the memory LWS backend.
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, test, vi } from "vitest";
import { lwsSetup } from "../../test/lws-roles-helpers.js";
import { type LwsSetGrantsOptions, type RoleGrant, readLwsGrants, setLwsGrants } from "./index.js";
import { lwsModes, lwsRole } from "./lws.js";

const ID = "https://storage.example/";
const OWNER = "https://id.example/owner";
const BOB = "https://id.example/bob";
const CAROL = "https://id.example/carol";
const PURPOSE = "https://purpose.example/collaboration";
const PUBLIC = "http://xmlns.com/foaf/0.1/Agent";
const CONTEXT = "https://www.w3.org/ns/lws/v1";

const row = (role: RoleGrant["role"], agent: string | null = BOB, extra = {}): RoleGrant => ({
  agent: agent === null ? { type: "public" } : { type: "webid", id: agent },
  role,
  inherited: false,
  source: "",
  ...extra,
});
const writes = (s: Awaited<ReturnType<typeof lwsSetup>>["storage"]) =>
  s.create.mock.calls.length + s.delete.mock.calls.length;

describe("LWS role mapping", () => {
  test.each([
    ["viewer", "resource", ["read"], []],
    ["editor", "resource", ["read", "write", "append"], []],
    ["editor", "chatroom", ["read", "append"], []],
    ["commenter", "document", ["read"], ["append"]],
  ] as const)("%s on a %s", (role, kind, resource, comments) => {
    expect(lwsModes(role, kind, "https://storage.example/root/c/")).toEqual({
      resource,
      comments,
    });
  });
  test("refuses manager and projects only exact roles", () => {
    expect(() => lwsModes("manager", "resource")).toThrow(
      expect.objectContaining({ code: "unsupported" }),
    );
    expect(() => lwsModes("commenter", "document")).toThrow(
      expect.objectContaining({ code: "comments-container-required" }),
    );
    const s = (...m: string[]) => new Set(m) as Set<never>;
    expect(lwsRole(s("read"), "resource", false)).toBe("viewer");
    expect(lwsRole(s("read"), "document", true)).toBe("commenter");
    expect(lwsRole(s("read", "write", "append"), "resource", false)).toBe("editor");
    expect(lwsRole(s("read", "append"), "chatroom", false)).toBe("editor");
    expect(lwsRole(s("read", "write"), "resource", false)).toBeUndefined();
    expect(lwsRole(s("read", "append"), "resource", false)).toBeUndefined();
    expect(lwsRole(s("read", "delete"), "resource", false)).toBeUndefined();
    expect(lwsRole(s("read", "control"), "resource", false)).toBeUndefined();
    expect(lwsRole(s("append"), "resource", false)).toBeUndefined();
  });
});

describe("readLwsGrants / setLwsGrants", () => {
  test.each([
    ["viewer", "resource", ["read"]],
    ["editor", "resource", ["read", "modify", "create"]],
    ["editor", "chatroom", ["read", "create"]],
  ] as const)("writes %s on a %s and round-trips idempotently", async (role, kind, actions) => {
    const s = await lwsSetup();
    const options = { ...s.options, kind };
    const result = await setLwsGrants([s.target], [row(role)], options);
    expect(result).toEqual({
      applied: [s.target],
      failed: [],
      notification: { requested: false, delivered: false },
      kept: [],
    });
    const [record] = await s.bodies();
    expect(record?.body).toEqual({
      "@context": [CONTEXT],
      type: ["AccessGrant"],
      storage: ID,
      access: [
        {
          type: ["AccessPolicy"],
          action: actions,
          assignee: BOB,
          target: { type: "StorageResource", value: [s.target] },
        },
      ],
    });
    const snapshot = await readLwsGrants(s.target, options);
    expect(snapshot.grants).toEqual([{ ...row(role), source: record?.id }]);
    const before = writes(s.storage);
    expect(
      (await setLwsGrants([s.target], snapshot.grants, { ...options, expected: snapshot })).applied,
    ).toEqual([s.target]);
    expect(writes(s.storage)).toBe(before);
  });

  test("commenter writes Create on the comments container and removing the agent revokes both", async () => {
    const s = await lwsSetup();
    const options = { ...s.options, kind: "document" as const, commentsContainer: s.comments };
    await setLwsGrants([s.target], [row("commenter")], options);
    const records = await s.bodies();
    expect(records.map((r) => (r.body.access as { action: string[] }[])[0]?.action)).toEqual(
      expect.arrayContaining([["read"], ["create"]]),
    );
    const snapshot = await readLwsGrants(s.target, options);
    expect(snapshot.grants.map((g) => g.role)).toEqual(["commenter"]);
    const before = writes(s.storage);
    await setLwsGrants([s.target], snapshot.grants, options);
    expect(writes(s.storage)).toBe(before);
    // Commenter -> viewer drops the comments grant (L4) and writes a viewer grant.
    await setLwsGrants([s.target], [row("viewer")], options);
    expect(
      (await s.bodies()).map((r) => (r.body.access as { action: string[] }[])[0]?.action),
    ).toEqual([["read"]]);
    await setLwsGrants([s.target], [], options);
    expect(await s.bodies()).toEqual([]);
  });

  test("an agent leaving the selection loses a comments grant written outside this layer (L4)", async () => {
    const s = await lwsSetup();
    await s.seed(s.doc([s.policy(BOB, [s.target], ["read", "modify", "create"])]));
    await s.seed(s.doc([s.policy(BOB, [s.comments], ["create"])]));
    const options = { ...s.options, kind: "document" as const, commentsContainer: s.comments };
    expect((await readLwsGrants(s.target, options)).grants.map((g) => g.role)).toEqual(["editor"]);
    expect((await setLwsGrants([s.target], [], options)).applied).toEqual([s.target]);
    expect(await s.bodies()).toEqual([]);
    // Comments-only access (no role on the document) is left alone and reported (review L1).
    const id = await s.seed(s.doc([s.policy(CAROL, [s.comments], ["create"])]));
    const kept = await setLwsGrants([s.target], [], options);
    expect(kept.kept).toEqual([
      { url: s.target, agent: { type: "webid", id: CAROL }, reason: "comments-only" },
    ]);
    expect((await s.bodies()).map((r) => r.id)).toEqual([id]);
  });

  test("refuses to discard comments access beyond Append", async () => {
    const s = await lwsSetup();
    await s.seed(s.doc([s.policy(BOB, [s.target])]));
    await s.seed(s.doc([s.policy(BOB, [s.comments], ["create", "modify"])]));
    const options = { ...s.options, kind: "document" as const, commentsContainer: s.comments };
    const result = await setLwsGrants([s.target], [], options);
    expect(result.failed[0]?.error).toMatchObject({ code: "unsupported" });
    expect(s.storage.delete).not.toHaveBeenCalled();
  });

  test("role changes revoke before sharing, keep purpose and expiry, and announce", async () => {
    const s = await lwsSetup();
    const expiresAt = new Date("2030-01-01T00:00:00.000Z");
    await setLwsGrants([s.target], [row("viewer")], s.options);
    const notifier = vi.fn(async () => ({ delivered: true, inbox: "https://id.example/inbox/" }));
    const order: string[] = [];
    s.storage.delete.mockImplementation(async (...args) => {
      order.push("delete");
      return s.memory.delete(...args);
    });
    s.storage.create.mockImplementation(async (...args) => {
      order.push("create");
      return s.memory.create(...args);
    });
    const result = await setLwsGrants(
      [s.target],
      [
        row("editor", BOB, { purpose: PURPOSE, expiresAt }),
        row("viewer", null),
        row("viewer", OWNER),
      ],
      { ...s.options, webId: OWNER, notify: true, message: "Hi", notifier },
    );
    expect(order[0]).toBe("delete");
    expect(result.notification).toEqual({
      requested: true,
      message: "Hi",
      delivered: true,
      deliveries: [
        {
          url: s.target,
          agent: BOB,
          role: "editor",
          result: { delivered: true, inbox: "https://id.example/inbox/" },
        },
      ],
    });
    const rows = (await readLwsGrants(s.target, s.options)).grants;
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ agent: { type: "public" }, role: "viewer" }),
        expect.objectContaining({ role: "editor", purpose: PURPOSE, expiresAt }),
      ]),
    );
    // Changing only the constraints rewrites the grant without a new announcement.
    notifier.mockClear();
    const changed = await setLwsGrants(
      [s.target],
      [row("editor"), row("viewer", null), row("viewer", OWNER)],
      { ...s.options, webId: OWNER, notify: true, notifier },
    );
    expect(changed.notification).toEqual({ requested: true, delivered: false, deliveries: [] });
    expect(notifier).not.toHaveBeenCalled();
    expect((await readLwsGrants(s.target, s.options)).grants).toContainEqual(
      expect.objectContaining({ agent: { type: "webid", id: BOB }, role: "editor" }),
    );
  });

  test("a notifier that throws is recorded as a network failure after the writes", async () => {
    const s = await lwsSetup();
    const notifier = vi.fn(async () => {
      throw new Error("boom");
    });
    const result = await setLwsGrants([s.target, s.other], [row("viewer")], {
      ...s.options,
      webId: OWNER,
      notify: true,
      notifier,
    });
    expect(result.applied).toEqual([s.target, s.other]);
    expect(result.notification.delivered).toBe(false);
    expect(result.notification.deliveries?.map((d) => d.result)).toEqual([
      { delivered: false, inbox: null, reason: "network" },
      { delivered: false, inbox: null, reason: "network" },
    ]);
  });

  test("validates the whole selection before any I/O", async () => {
    const s = await lwsSetup();
    const cases: [RoleGrant[], Partial<LwsSetGrantsOptions>, unknown][] = [
      [[row("manager")], {}, { code: "unsupported" }],
      [[{ ...row("viewer"), agent: { type: "authenticated" } }], {}, { code: "unsupported" }],
      [[{ ...row("viewer"), agent: { type: "group", id: BOB } }], {}, { code: "unsupported" }],
      [[{ ...row("viewer"), agent: { type: "app", id: BOB } }], {}, { code: "unsupported" }],
      [[row("viewer", PUBLIC)], {}, { code: "unsupported" }],
      [[{ ...row("viewer"), inherited: true }], {}, { code: "inherited-grant" }],
      [[row("commenter")], { kind: "document" }, { code: "comments-container-required" }],
      [[row("viewer"), row("editor")], {}, { code: "unsupported" }],
      [[row("viewer"), row("viewer", BOB, { purpose: PURPOSE })], {}, { code: "unsupported" }],
      [[row("viewer", "not a url")], {}, TypeError],
      [[row("viewer", BOB, { purpose: "nope" })], {}, TypeError],
      [[row("viewer", BOB, { expiresAt: new Date("x") })], {}, TypeError],
      [[row("viewer", BOB, { expiresAt: "2030" })], {}, TypeError],
      [[row("viewer")], { notify: true }, TypeError],
      [[row("viewer")], { notify: true, notifier: vi.fn() }, TypeError],
    ];
    for (const [grants, extra, error] of cases) {
      const thrown = await setLwsGrants([s.target], grants, { ...s.options, ...extra }).catch(
        (e: unknown) => e,
      );
      if (error === TypeError) expect(thrown).toBeInstanceOf(TypeError);
      else expect(thrown).toMatchObject(error as object);
    }
    await expect(
      setLwsGrants(["https://elsewhere.example/x"], [row("viewer")], s.options),
    ).rejects.toMatchObject({ code: "scope" });
    await expect(
      setLwsGrants([s.target], [row("viewer")], {
        ...s.options,
        commentsContainer: "https://elsewhere.example/c/",
      }),
    ).rejects.toMatchObject({ code: "scope" });
    expect(s.storage.listAll).not.toHaveBeenCalled();
    // Identical repeated rows (one per contributing record) are accepted.
    expect(
      (await setLwsGrants([s.target], [row("viewer"), row("viewer")], s.options)).applied,
    ).toEqual([s.target]);
  });

  test("Solid storage and missing services are unsupported", async () => {
    const memory = createMemoryStorage();
    await expect(
      readLwsGrants(memory.root, { storage: memory, storageId: memory.root }),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      setLwsGrants([memory.root], [], { storage: memory, storageId: memory.root }),
    ).rejects.toMatchObject({ code: "unsupported" });
  });

  test("partial and Delete grants are never rounded up or silently removed", async () => {
    const s = await lwsSetup();
    const id = await s.seed(s.doc([s.policy(CAROL, [s.target], ["read", "delete"])]));
    expect((await readLwsGrants(s.target, s.options)).grants).toEqual([]);
    // Carol is not shown, so an empty selection leaves her grant alone.
    expect((await setLwsGrants([s.target], [], s.options)).applied).toEqual([s.target]);
    expect((await s.bodies()).map((r) => r.id)).toEqual([id]);
    // Selecting her would replace access that no role expresses.
    const selected = await setLwsGrants([s.target], [row("viewer", CAROL)], s.options);
    expect(selected.failed[0]?.error).toMatchObject({ code: "unsupported" });
    // Mixed: a shown viewer row plus an unprojected grant cannot be removed as a role.
    await s.seed(
      s.doc([
        s.policy(
          CAROL,
          [s.target],
          ["read"],
          [{ leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE }],
        ),
      ]),
    );
    expect((await readLwsGrants(s.target, s.options)).grants).toHaveLength(1);
    const mixed = await setLwsGrants([s.target], [], s.options);
    expect(mixed.failed[0]?.error).toMatchObject({ code: "unsupported" });
    expect(s.storage.delete).not.toHaveBeenCalled();
  });

  test("several policies and records combine per agent and constraints", async () => {
    const s = await lwsSetup();
    const purpose = [{ leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE }];
    const one = await s.seed(
      s.doc([s.policy(BOB, [s.target], ["read"]), s.policy(BOB, [s.target], ["modify", "create"])]),
    );
    const two = await s.seed(s.doc([s.policy(BOB, [s.target], ["read", "modify", "create"])]));
    const rows = (await readLwsGrants(s.target, s.options)).grants;
    expect(rows).toEqual([one, two].sort().map((source) => ({ ...row("editor"), source })));
    // Rows read back (one per record) re-apply as a no-op.
    expect((await setLwsGrants([s.target], rows, s.options)).applied).toEqual([s.target]);
    expect(s.storage.delete).not.toHaveBeenCalled();
    // One record whose policies fall in two constraint groups is deleted once.
    await setLwsGrants([s.target], [], s.options);
    const mixed = await s.seed(
      s.doc([
        s.policy(CAROL, [s.target], ["read"]),
        s.policy(CAROL, [s.target], ["read"], purpose),
      ]),
    );
    expect((await readLwsGrants(s.target, s.options)).grants.map((g) => g.source)).toEqual([
      mixed,
      mixed,
    ]);
    s.storage.delete.mockClear();
    expect((await setLwsGrants([s.target], [], s.options)).applied).toEqual([s.target]);
    expect(s.storage.delete).toHaveBeenCalledTimes(1);
  });

  test("records shared with another resource or agent cannot change here", async () => {
    const s = await lwsSetup();
    await s.seed(s.doc([s.policy(BOB, [s.target, s.other])]));
    const result = await setLwsGrants([s.target], [], s.options);
    expect(result.failed[0]?.error).toMatchObject({ code: "unsupported" });
    await s.seed(s.doc([s.policy(CAROL), s.policy(BOB, [s.other])]));
    expect((await setLwsGrants([s.other], [row("editor")], s.options)).failed).toHaveLength(1);
    expect(s.storage.delete).not.toHaveBeenCalled();
  });

  test("version tokens refuse stale snapshots and map per URL", async () => {
    const s = await lwsSetup();
    const first = await readLwsGrants(s.target, s.options);
    await setLwsGrants([s.target], [row("viewer")], s.options);
    const stale = await setLwsGrants([s.target], [row("editor")], {
      ...s.options,
      expected: first,
    });
    expect(stale.failed[0]?.error).toMatchObject({ code: "conflict", url: s.target });
    const current = await readLwsGrants(s.target, s.options);
    const other = await readLwsGrants(s.other, s.options);
    const ok = await setLwsGrants([s.target, s.other], [row("editor")], {
      ...s.options,
      expected: { [s.target]: current.version, [s.other]: other.version },
    });
    expect(ok).toMatchObject({ applied: [s.target, s.other], failed: [] });
    const uncovered = await setLwsGrants([s.target], [row("viewer")], {
      ...s.options,
      expected: { [s.other]: other.version },
    });
    expect(uncovered.failed[0]?.error).toMatchObject({ code: "conflict" });
  });

  test("a record without a usable ETag is never deleted", async () => {
    const s = await lwsSetup();
    await s.seed();
    for (const etag of [null, "*", " "]) {
      s.storage.read.mockImplementation(async (...args) => ({
        ...(await s.memory.read(...args)),
        etag,
      }));
      const result = await setLwsGrants([s.target], [], s.options);
      expect(result.failed[0]?.error).toBeInstanceOf(StorageError);
      expect(result.failed[0]?.error).toMatchObject({ code: "precondition-required" });
    }
    expect(s.storage.delete).not.toHaveBeenCalled();
  });

  test("a failed write is reported per URL", async () => {
    const s = await lwsSetup();
    const error = new StorageError("forbidden", { url: s.grants, method: "POST", status: 403 });
    s.storage.create.mockRejectedValueOnce(error);
    const result = await setLwsGrants([s.target, s.other], [row("viewer")], s.options);
    expect(result).toMatchObject({ applied: [s.other], failed: [{ url: s.target, error }] });
  });
});

describe("readLwsGrants unshown access (sst-hgjz)", () => {
  const purpose = (value: string) => [
    { leftOperand: "purpose", operator: "eq", rightOperand: value },
  ];
  const carol = { type: "webid", id: CAROL } as const;
  const entry = (url: string, reason: "comments-only" | "unprojected", agent: object = carol) => ({
    url,
    agent,
    reason,
  });
  async function setup() {
    const s = await lwsSetup();
    const options = { ...s.options, kind: "document" as const, commentsContainer: s.comments };
    return { ...s, options, storageOptions: s.options };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;
  /** `[name, seeded policies (one record each), roles shown, reason reported for Carol]`. */
  const cases: [
    string,
    (s: Setup) => unknown[],
    string[],
    "comments-only" | "unprojected" | null,
  ][] = [
    ["nothing", () => [], [], null],
    ["a viewer", (s) => [s.policy(CAROL, [s.target], ["read"])], ["viewer"], null],
    [
      "a commenter",
      (s) => [s.policy(CAROL, [s.target], ["read"]), s.policy(CAROL, [s.comments], ["create"])],
      ["commenter"],
      null,
    ],
    [
      "a commenter under one purpose",
      (s) => [
        s.policy(CAROL, [s.target], ["read"], purpose(PURPOSE)),
        s.policy(CAROL, [s.comments], ["create"], purpose(PURPOSE)),
      ],
      ["commenter"],
      null,
    ],
    [
      "Append on the comments container only",
      (s) => [s.policy(CAROL, [s.comments], ["create"])],
      [],
      "comments-only",
    ],
    [
      "Read on the comments container only",
      (s) => [s.policy(CAROL, [s.comments], ["read"])],
      [],
      "comments-only",
    ],
    [
      "a viewer who also reads the comments container",
      (s) => [s.policy(CAROL, [s.target], ["read"]), s.policy(CAROL, [s.comments], ["read"])],
      ["viewer"],
      "comments-only",
    ],
    [
      "a viewer with comments Append under another purpose",
      (s) => [
        s.policy(CAROL, [s.target], ["read"]),
        s.policy(CAROL, [s.comments], ["create"], purpose(PURPOSE)),
      ],
      ["viewer"],
      "comments-only",
    ],
    [
      "a viewer with Read and Append on the comments container",
      (s) => [
        s.policy(CAROL, [s.target], ["read"]),
        s.policy(CAROL, [s.comments], ["create"]),
        s.policy(CAROL, [s.comments], ["read"]),
      ],
      ["viewer"],
      "comments-only",
    ],
    [
      "a commenter with more comments access under another purpose",
      (s) => [
        s.policy(CAROL, [s.target], ["read"]),
        s.policy(CAROL, [s.comments], ["create"]),
        s.policy(CAROL, [s.comments], ["read"], purpose(PURPOSE)),
      ],
      ["commenter"],
      "comments-only",
    ],
    [
      "an editor with comments Append",
      (s) => [
        s.policy(CAROL, [s.target], ["read", "modify", "create"]),
        s.policy(CAROL, [s.comments], ["create"]),
      ],
      ["editor"],
      "comments-only",
    ],
    [
      "Read and Delete on the resource",
      (s) => [s.policy(CAROL, [s.target], ["read", "delete"])],
      [],
      "unprojected",
    ],
    [
      "Create alone on the resource",
      (s) => [s.policy(CAROL, [s.target], ["create"])],
      [],
      "unprojected",
    ],
    [
      "unprojected resource access and comments access",
      (s) => [
        s.policy(CAROL, [s.target], ["read", "delete"]),
        s.policy(CAROL, [s.comments], ["read"]),
      ],
      [],
      "unprojected",
    ],
  ];

  test.each(cases)("%s", async (_name, seeded, roles, reason) => {
    const s = await setup();
    await s.seed(s.doc([s.policy(BOB, [s.target], ["read"])]));
    for (const policy of seeded(s)) await s.seed(s.doc([policy]));
    const before = writes(s.storage);
    const snapshot = await readLwsGrants(s.target, s.options);
    expect(writes(s.storage)).toBe(before);
    const shown = snapshot.grants.filter((g) => g.agent.type === "webid" && g.agent.id === CAROL);
    expect([...new Set(shown.map((g) => g.role))]).toEqual(roles);
    expect(snapshot.unshown).toEqual(reason === null ? [] : [entry(s.target, reason)]);
    // Sending the rows back unchanged writes nothing and keeps exactly what the read reported.
    const result = await setLwsGrants([s.target], snapshot.grants, {
      ...s.options,
      expected: snapshot,
    });
    expect(result.failed).toEqual([]);
    expect(result.kept).toEqual(snapshot.unshown);
    expect(writes(s.storage)).toBe(before);
    // Reporting is a read: the rows and the version are what they were.
    const again = await readLwsGrants(s.target, s.options);
    expect(again).toEqual(snapshot);
  });

  test("an agent with a shown role and unprojected access is reported once", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read"])]));
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read", "delete"], purpose(PURPOSE))]));
    await s.seed(s.doc([s.policy(CAROL, [s.comments], ["read"])]));
    const snapshot = await readLwsGrants(s.target, s.options);
    expect(snapshot.grants.map((g) => g.role)).toEqual(["viewer"]);
    expect(snapshot.unshown).toEqual([entry(s.target, "unprojected")]);
    // The write path still refuses this agent; the read now explains why.
    const result = await setLwsGrants([s.target], snapshot.grants, {
      ...s.options,
      expected: snapshot,
    });
    expect(result.failed[0]?.error).toMatchObject({ code: "unsupported" });
    expect(writes(s.storage)).toBe(0);
  });

  test("reports the public and each agent separately, in record order", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(PUBLIC, [s.comments], ["read"])]));
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read", "delete"])]));
    await s.seed(
      s.doc([s.policy(BOB, [s.comments], ["create"]), s.policy(BOB, [s.comments], ["read"])]),
    );
    const snapshot = await readLwsGrants(s.target, s.options);
    expect(snapshot.grants).toEqual([]);
    expect(snapshot.unshown).toEqual(
      expect.arrayContaining([
        entry(s.target, "comments-only", { type: "public" }),
        entry(s.target, "unprojected"),
        entry(s.target, "comments-only", { type: "webid", id: BOB }),
      ]),
    );
    expect(snapshot.unshown).toHaveLength(3);
  });

  test("covers only the resource read and the comments container named", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(CAROL, [s.other], ["read", "delete"])]));
    await s.seed(s.doc([s.policy(CAROL, [s.comments], ["read"])]));
    // Without a comments container the comments grant is out of scope, as it is for the rows.
    expect((await readLwsGrants(s.target, s.storageOptions)).unshown).toEqual([]);
    expect((await readLwsGrants(s.target, s.options)).unshown).toEqual([
      entry(s.target, "comments-only"),
    ]);
    expect(
      (await readLwsGrants(s.other, { ...s.storageOptions, kind: "document" })).unshown,
    ).toEqual([entry(s.other, "unprojected")]);
  });

  test("a hand-built baseline without unshown is still accepted", async () => {
    const s = await setup();
    const { url, grants, version } = await readLwsGrants(s.target, s.options);
    const result = await setLwsGrants([s.target], [row("viewer")], {
      ...s.options,
      expected: { url, grants, version },
    });
    expect(result.applied).toEqual([s.target]);
  });
});
