// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { verifyCompact } from "../src/mechanisms/jws.js";
import { solidOdrlEngine } from "../src/mechanisms/policy-engine.js";
import { auditReleases } from "../src/mechanisms/record-audit.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { operationKey } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { FileLedger, MemoryLedger, verifyLedger, verifyLedgerAtHead } from "../src/store/ledger.js";
import { controlsFixture, operation, required, sender } from "./helpers/runtime-controls.js";

it("signs one statement in force and updates it when a handler is installed", async () => {
  const f = await controlsFixture();
  const effect = { id: "urn:test:effect", execute: vi.fn(), reconcile: vi.fn() };
  const runtime = await f.make({ effects: [effect] });
  const initial = required(
    f.ledger.entries().find(({ record }) => record.type === "implementation-statement"),
  );
  const checked = await verifyCompact(String(initial.record.jws), {
    typ: TYP.implementation,
    allowedAlgs: ["EdDSA"],
    limits: DEFAULT_LIMITS,
    resolve: (kid) =>
      kid === f.receiver.actorKey.kid
        ? { ...f.receiver.actorKey, subject: f.receiver.identity.actor }
        : undefined,
  });
  expect(checked.outcome).toBe("valid");
  if (checked.outcome !== "valid") throw Error("Expected a verified statement");
  expect(checked.payload).toMatchObject({
    id: initial.record.id,
    issuer: f.receiver.identity.actor,
    core: { kind: "scripted" },
    tools: { operations: [operationKey(operation)], effects: [effect.id] },
    description: runtime.description(),
  });
  const initialDigest = digestOf(checked.payload);
  expect(initial.statement).toBe(initialDigest);
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  const before = f.ledger.entries().length;
  const additional = { ...f.handler, description: { ...f.handler.description, version: "0.2" } };
  await runtime.installHandler(additional);
  const updated = required(f.ledger.entries()[before]);
  expect(updated.record.type).toBe("implementation-statement");
  expect(updated.record.digest).not.toBe(initialDigest);
  expect(runtime.description().operations).toContainEqual(additional.description);
  const wire = f.message(1);
  wire.body.operation = { ...operation, version: "0.2" };
  const { craftSigned } = await import("../src/scenarios/common.js");
  expect((await runtime.receive(await craftSigned(f.peer, wire))).outbound).toHaveLength(1);
  expect(f.onInvoke).toHaveBeenCalledOnce();
  expect(
    f.ledger
      .entries()
      .slice(0, before)
      .every((entry) => entry.statement === initialDigest),
  ).toBe(true);
  expect(
    f.ledger
      .entries()
      .slice(before)
      .every((entry) => entry.statement === updated.record.digest),
  ).toBe(true);
  expect(verifyLedger(f.ledger.entries()).ok).toBe(true);
});

it("stops an unlisted operation and an unlisted effect before consulting mandate rules", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const mandate = vi.spyOn(runtime as unknown as { mandateDecision(): void }, "mandateDecision");
  expect(
    await runtime.startInvocation({
      peer: sender,
      operation: { ...operation, version: "0.2" },
      input: {},
      basis: { kind: "public" },
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
    }),
  ).toMatchObject({ reason: "unsupported-operation", outbound: [] });
  const taskId = "urn:test:task";
  const result = await runtime.runTask({
    taskId,
    kind: "example",
    plan: {
      adapter: "urn:test:unknown-effect",
      key: "urn:test:effect",
      params: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: taskId,
        parameters: {},
      },
      activityType: "example",
    },
  });
  expect(result.decisions).toContainEqual(
    expect.objectContaining({ outcome: "deny", reason: "unsupported-operation" }),
  );
  expect(mandate).not.toHaveBeenCalled();
  expect(
    f.ledger
      .entries()
      .filter(
        ({ record }) =>
          record.type === "gate-decision" && record.reason === "unsupported-operation",
      ),
  ).toHaveLength(2);
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});

it("reports live policy availability without rewriting the signed statement", async () => {
  const f = await controlsFixture();
  let available = true;
  const runtime = await f.make({
    policyEngine: {
      ...solidOdrlEngine,
      availability: () =>
        available ? { status: "ready" } : { status: "unavailable", reason: "fixture unavailable" },
    },
  });
  const digest = runtime.implementationStatementDigest;
  expect(runtime.description().policyModule?.status).toBe("ready");
  available = false;
  expect(runtime.description().policyModule).toMatchObject({ status: "unavailable" });
  expect(runtime.description().policyModule).not.toHaveProperty("reason");
  expect(runtime.implementationStatementDigest).toBe(digest);
});

it("keeps the operation and version boundaries distinct in tool identifiers", () => {
  const original = { id: "urn:test:tool@label", version: "0.1" };
  const other = { id: "urn:test:tool", version: "label@0.1" };
  expect(operationKey(original)).not.toBe(operationKey(other));
  expect(operationKey(other)).not.toBe(operationKey({ ...other, version: "label%400.1" }));
});

it.each([
  false,
  true,
])("reopens and extends a pre-statement file ledger (range commitments %s)", async (committed) => {
  const dir = mkdtempSync(join(tmpdir(), "awp-statement-"));
  try {
    const path = join(dir, "record");
    const old = new FileLedger(path);
    if (committed) old.enableRangeCommitments();
    const f = await controlsFixture();
    const at = f.now().toISOString();
    const oldEntry = old.append({ type: "legacy" }, at);
    const payload = committed
      ? { recordDigest: digestOf(oldEntry.record) }
      : { record: oldEntry.record };
    expect(oldEntry.hash).toBe(
      digestOf({ seq: oldEntry.seq, at, prev: oldEntry.prev, ...payload }),
    );
    const snapshot = f.store.load();
    snapshot.ledgerAuditHead = old.head();
    snapshot.domain._principal = {
      actor: f.receiver.identity.actor,
      party: f.receiver.identity.party,
    };
    f.store.save(snapshot);
    const ledger = new FileLedger(path);
    expect(verifyLedger(ledger.entries()).ok).toBe(true);
    await f.make({ ledger });
    const entries = new FileLedger(path).entries();
    expect(entries[0]).toEqual(oldEntry);
    const entry = required(entries[1]);
    expect(entry).toMatchObject({ sealVersion: 2, statement: entry.record.digest });
    expect(verifyLedger(entries).ok).toBe(true);
    const reopened = new FileLedger(path);
    expect(reopened.append({ type: "host-note" }, at).statement).toBe(entry.statement);
    expect(verifyLedger(reopened.entries()).ok).toBe(true);
    expect(
      verifyLedger([oldEntry, { ...entry, statement: digestOf("other") }, ...entries.slice(2)]).ok,
    ).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["memory", "file"])("upgrades a %s ledger with a legacy reading", async (backend) => {
  const dir = mkdtempSync(join(tmpdir(), "awp-legacy-reading-"));
  try {
    const f = await controlsFixture();
    const at = f.now().toISOString();
    const path = join(dir, "ledger.jsonl");
    const old = backend === "memory" ? new MemoryLedger() : new FileLedger(path);
    old.append({ type: "mandate-loaded" }, at);
    const implementation = {
      id: "urn:test:legacy-reading-implementation",
      issuer: f.receiver.identity.actor,
      core: { id: "urn:test:legacy-reader", version: "1", kind: "model" },
      description: { describes: f.receiver.identity.actor },
    };
    const implementationDigest = digestOf(implementation);
    old.append(
      {
        type: "implementation-statement",
        id: implementation.id,
        digest: implementationDigest,
        jws: await signStatement(f.receiver.actorKey, TYP.implementation, implementation),
        at,
      },
      at,
    );
    const reading = {
      id: "urn:test:legacy-reading",
      issuer: f.receiver.identity.actor,
      subject: "urn:test:document",
      claimType: "test-summary",
      value: "Fictional summary",
      method: "model-output",
      asOf: at,
      originalDigest: digestOf("fictional document"),
      implementation: implementation.id,
      implementationDigest,
    };
    old.append({ type: "reading", statement: reading, digest: digestOf(reading), at }, at);
    const reopen = (ledger: MemoryLedger | FileLedger) =>
      backend === "memory"
        ? MemoryLedger.from(ledger.entries(), { expectedHead: ledger.head() })
        : new FileLedger(path);
    const legacyEntries = old.entries();
    const legacyHead = old.head();
    expect(legacyEntries.map(({ sealVersion }) => sealVersion)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect.soft(verifyLedger(legacyEntries)).toMatchObject({ ok: true });
    expect
      .soft(await auditReleases(legacyEntries, () => undefined, { head: legacyHead }))
      .toMatchObject({
        chain: "intact",
      });
    const snapshot = f.store.load();
    snapshot.domain._principal = {
      actor: f.receiver.identity.actor,
      party: f.receiver.identity.party,
    };
    f.store.save({ ...snapshot, ledgerAuditHead: legacyHead });
    const ledger = reopen(old);
    const runtime = await f.make({ ledger });
    expect((await runtime.receive(await f.signed(1))).disposition).toBe("accepted");
    expect(f.onInvoke).toHaveBeenCalledOnce();
    expect(await runtime.auditRecord()).toMatchObject({ ok: true, judged: 1, inside: 1 });
    const head = runtime.recordHead();
    await runtime.close();
    const entries = reopen(ledger).entries();
    expect(entries.slice(0, legacyEntries.length)).toEqual(legacyEntries);
    expect(entries[legacyEntries.length]).toMatchObject({
      sealVersion: 2,
      statement: runtime.implementationStatementDigest,
      record: { type: "implementation-statement" },
    });
    expect(entries.at(-1)).toMatchObject({ record: { type: "record-audit" } });
    expect(verifyLedgerAtHead(entries, head)).toMatchObject({ ok: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("signs an explicit undeclared core when the host supplies no core", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ core: undefined });
  const activation = required(f.ledger.entries()[0]);
  const key = f.receiver.actorKey;
  expect(
    await verifyCompact(String(activation.record.jws), {
      typ: TYP.implementation,
      allowedAlgs: [key.alg],
      limits: DEFAULT_LIMITS,
      resolve: (kid) => (kid === key.kid ? key : undefined),
    }),
  ).toMatchObject({
    outcome: "valid",
    payload: { core: { kind: "undeclared" } },
  });
  expect(activation.statement).toBe(runtime.implementationStatementDigest);
});

it("refuses a core recording an implementation activation", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({
    handlers: [
      {
        ...f.handler,
        onInvoke(ctx) {
          expect(() => ctx.record({ type: "implementation-statement" })).toThrow("gate-owned");
          return f.onInvoke(ctx);
        },
      },
    ],
  });
  expect((await runtime.receive(await f.signed(1))).outbound).toHaveLength(1);
  expect(f.onInvoke).toHaveBeenCalledOnce();
  expect(
    f.ledger.entries().filter(({ record }) => record.type === "implementation-statement"),
  ).toHaveLength(1);
});

it("refuses both preflight and transmission of a queued reply after its handler is removed", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const reply = required((await runtime.receive(await f.signed(1))).outbound[0]);
  const request = {
    messageId: reply.id,
    binding: "fictional-provider",
    externalId: "fictional-id",
    wireDigest: wireDigest(reply.wire),
  };
  await runtime.close();
  const narrowed = await f.make({ handlers: [] });
  expect(narrowed.implementationStatementDigest).not.toBe(runtime.implementationStatementDigest);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "fictional-ref" }));
  const refusal = { status: "refused", reason: "unsupported-operation" };
  expect.soft(await narrowed.checkTransmission(request)).toMatchObject(refusal);
  expect.soft(await narrowed.transmit(request, { send })).toMatchObject(refusal);
  expect(send).not.toHaveBeenCalled();
});

it("refuses a parked invocation after its handler is removed", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const pending = required((await f.start(runtime)).pendingApproval);
  await runtime.close();
  const narrowed = await f.make({ handlers: [] });
  const approval = await f.cast.approval(
    "receiver",
    pending.actionDigest,
    pending.intent.conversation,
  );
  expect(await narrowed.submitApproval(approval)).toMatchObject({
    disposition: "rejected",
    reason: "unsupported-operation",
    outbound: [],
  });
});

it("records a refusal when reconciling an effect whose adapter was removed", async () => {
  const f = await controlsFixture();
  const id = "urn:test:uncertain-effect";
  const taskId = "urn:test:task";
  const execute = vi.fn(async () => ({
    conclusion: "uncertain" as const,
    reason: "fixture timeout",
  }));
  const reconcile = vi.fn(async () => ({
    conclusion: "not-executed" as const,
    reason: "fixture absent",
  }));
  const runtime = await f.make({ effects: [{ id, execute, reconcile }] });
  const result = await runtime.runTask({
    taskId,
    kind: "example",
    plan: {
      adapter: id,
      key: id,
      activityType: "example",
      params: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: taskId,
        parameters: {},
      },
    },
  });
  expect(result.effect?.status).toBe("attempting");
  await runtime.close();
  const narrowed = await f.make({ effects: [] });
  expect((await narrowed.reconcile()).decisions).toContainEqual(
    expect.objectContaining({ outcome: "deny", reason: "unsupported-operation" }),
  );
  expect(execute).toHaveBeenCalledOnce();
  expect(reconcile).not.toHaveBeenCalled();
  // sst-ans.98: the effect is concluded once, as uncertain, because it cannot be reconciled.
  expect(f.store.load().effects[id]).toMatchObject({
    status: "concluded",
    conclusion: "uncertain",
  });
  expect(f.store.load().tasks[taskId]).toMatchObject({
    status: "concluded",
    conclusion: "uncertain",
  });
  const outcomes = f.ledger
    .entries()
    .filter(({ record }) => record.type === "outcome" && record.conclusion === "uncertain");
  expect(outcomes.at(-1)?.record).toMatchObject({
    method: "reconciliation",
    reason: "result-uncertain",
    detail: expect.stringMatching(/^adapter-removed/),
  });
  const recorded = f.ledger.entries().length;
  expect((await narrowed.reconcile()).decisions).toEqual([]);
  expect(f.ledger.entries()).toHaveLength(recorded);
  expect(f.store.load().effects[id]?.status).toBe("concluded");
});

it("concludes an unreconcilable conversation effect under a stop and sends its receipt after resume", async () => {
  const f = await controlsFixture();
  const id = "urn:test:conversation-effect";
  const taskId = "urn:test:conversation-task";
  const execute = vi.fn(async () => ({ conclusion: "uncertain" as const, reason: "fixture" }));
  const runtime = await f.make({ effects: [{ id, execute, reconcile: vi.fn() }] });
  const conversation = required((await f.start(runtime)).outbound[0]).conversation;
  const result = await runtime.runTask({
    taskId,
    kind: "example",
    plan: {
      adapter: id,
      key: id,
      activityType: "example",
      params: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: taskId,
        parameters: {},
      },
    },
  });
  expect(result.effect?.status).toBe("attempting");
  await runtime.close();
  // The effect belongs to an agreed conversation that still owes the peer its receipt.
  const state = f.store.load();
  state.effects[id] = { ...required(state.effects[id]), conversation, receiptSent: false };
  state.conversations[conversation] = {
    ...required(state.conversations[conversation]),
    phase: "agreed",
  };
  f.store.save(state);
  const narrowed = await f.make({ effects: [] });
  await narrowed.stop(await f.instruction("stop", 1));
  // sst-ans.98 review: the stop refuses the receipt, but the local conclusion is saved.
  expect(await narrowed.reconcile()).toMatchObject({ disposition: "local", outbound: [] });
  expect(f.store.load().effects[id]).toMatchObject({
    status: "concluded",
    conclusion: "uncertain",
    receiptSent: false,
  });
  const recorded = f.ledger.entries().length;
  expect(await narrowed.reconcile()).toMatchObject({ disposition: "local", outbound: [] });
  expect(f.ledger.entries()).toHaveLength(recorded);
  await narrowed.resume(await f.instruction("resume", 2));
  const resumed = await narrowed.reconcile();
  expect(resumed.outbound).toHaveLength(1);
  expect(resumed.outbound[0]).toMatchObject({ kind: "receipt", conversation });
  expect(f.store.load().effects[id]).toMatchObject({ status: "concluded", receiptSent: true });
  expect((await narrowed.reconcile()).outbound).toEqual([]);
  expect(execute).toHaveBeenCalledOnce();
});

/**
 * An effect left `attempting` on an agreed conversation that still owes the peer a final
 * receipt (re-review 2: an owed receipt must always end in a defined state).
 */
async function owedReceipt(
  f: Awaited<ReturnType<typeof controlsFixture>>,
  id: string,
  extra: Parameters<Awaited<ReturnType<typeof controlsFixture>>["make"]>[0] = {},
) {
  const taskId = `${id}:task`;
  const execute = vi.fn(async () => ({ conclusion: "uncertain" as const, reason: "fixture" }));
  const runtime = await f.make({ effects: [{ id, execute, reconcile: vi.fn() }], ...extra });
  const conversation = required((await f.start(runtime)).outbound[0]).conversation;
  const result = await runtime.runTask({
    taskId,
    kind: "example",
    plan: {
      adapter: id,
      key: id,
      activityType: "example",
      params: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: taskId,
        parameters: {},
      },
    },
  });
  expect(result.effect?.status).toBe("attempting");
  await runtime.close();
  const state = f.store.load();
  state.effects[id] = {
    ...required(state.effects[id]),
    conversation,
    receiptSent: false,
    attempts: 3,
  };
  state.conversations[conversation] = {
    ...required(state.conversations[conversation]),
    phase: "agreed",
    requiredOutcomes: ["self"],
  };
  f.store.save(state);
  return conversation;
}

const undeliverable = (f: Awaited<ReturnType<typeof controlsFixture>>) =>
  f.ledger.entries().filter(({ record }) => record.type === "receipt-undeliverable");

it("records once an owed receipt whose failed release closed its conversation", async () => {
  const f = await controlsFixture();
  const id = "urn:test:flush-failure-effect";
  const conversation = await owedReceipt(f, id);
  const reconcile = vi.fn(async () => ({ conclusion: "not-executed" as const, reason: "fixture" }));
  const runtime = await f.make({ effects: [{ id, execute: vi.fn(), reconcile }] });
  // The second record-mirror flush of the receipt fails, after the final not-executed receipt
  // has moved the conversation to `failed` (re-review 2, High).
  const outbound = (
    runtime as unknown as { outbound: { ensureRecord(key: string): Promise<boolean> } }
  ).outbound;
  const ensureRecord = outbound.ensureRecord.bind(outbound);
  const flushes = new Map<string, number>();
  const flush = vi.spyOn(outbound, "ensureRecord").mockImplementation(async (key) => {
    const n = (flushes.get(key) ?? 0) + 1;
    flushes.set(key, n);
    return n === 2 ? false : ensureRecord(key);
  });
  expect(await runtime.reconcile()).toMatchObject({
    disposition: "rejected",
    reason: "record-unavailable",
    outbound: [],
  });
  flush.mockRestore();
  const saved = f.store.load();
  expect(saved.conversations[conversation]?.phase).toBe("failed");
  expect(saved.effects[id]).toMatchObject({
    status: "concluded",
    conclusion: "not-executed",
    receiptSent: false,
  });
  // The receipt can no longer be sent; recovery records that instead of dropping it.
  expect((await runtime.reconcile()).outbound).toEqual([]);
  expect(undeliverable(f)).toHaveLength(1);
  expect(required(undeliverable(f)[0]).record).toMatchObject({
    effect: id,
    conversation,
    phase: "failed",
    outcome: "not-executed",
  });
  expect(f.store.load().effects[id]).toMatchObject({
    receiptSent: false,
    receiptDisposition: "conversation-closed",
  });
  const recorded = f.ledger.entries().length;
  expect((await runtime.reconcile()).outbound).toEqual([]);
  expect(f.ledger.entries()).toHaveLength(recorded);
  expect(reconcile).toHaveBeenCalledOnce();
});

it("records once an owed receipt whose conversation expired idle before recovery", async () => {
  const f = await controlsFixture();
  const id = "urn:test:idle-expiry-effect";
  const limits = { conversationTtlMs: 60_000 };
  const conversation = await owedReceipt(f, id, { limits });
  const runtime = await f.make({ effects: [], limits });
  // Under a stop the conclusion is saved and the receipt stays owed.
  await runtime.stop(await f.instruction("stop", 1));
  expect(await runtime.reconcile()).toMatchObject({ disposition: "local", outbound: [] });
  expect(f.store.load().effects[id]).toMatchObject({
    status: "concluded",
    conclusion: "uncertain",
    receiptSent: false,
  });
  f.advance(120_000);
  await runtime.resume(await f.instruction("resume", 2));
  // Opening new work expires the idle conversation before recovery runs.
  await f.start(runtime);
  expect(f.store.load().conversations[conversation]?.phase).toBe("expired");
  const recovered = await runtime.reconcile();
  expect(recovered.outbound.filter((m) => m.conversation === conversation)).toEqual([]);
  expect(undeliverable(f)).toHaveLength(1);
  expect(required(undeliverable(f)[0]).record).toMatchObject({
    effect: id,
    conversation,
    phase: "expired",
    outcome: "uncertain",
  });
  expect(f.store.load().effects[id]).toMatchObject({
    receiptSent: false,
    receiptDisposition: "conversation-closed",
  });
  const recorded = f.ledger.entries().length;
  expect((await runtime.reconcile()).outbound).toEqual([]);
  expect(f.ledger.entries()).toHaveLength(recorded);
});

it("settles in one recovery pass the receipt of a planned effect whose conversation expired", async () => {
  const f = await controlsFixture();
  const id = "urn:test:planned-expired-effect";
  const conversation = await owedReceipt(f, id);
  // A crash left the effect planned, and its conversation expired before recovery.
  const state = f.store.load();
  state.effects[id] = { ...required(state.effects[id]), status: "planned", attempts: 0 };
  state.conversations[conversation] = {
    ...required(state.conversations[conversation]),
    phase: "expired",
  };
  f.store.save(state);
  const execute = vi.fn();
  const runtime = await f.make({ effects: [{ id, execute, reconcile: vi.fn() }] });
  expect((await runtime.reconcile()).outbound).toEqual([]);
  expect(f.store.load().effects[id]).toMatchObject({
    status: "concluded",
    conclusion: "not-executed",
    receiptSent: false,
    receiptDisposition: "conversation-closed",
  });
  expect(undeliverable(f)).toHaveLength(1);
  expect(required(undeliverable(f)[0]).record).toMatchObject({
    effect: id,
    conversation,
    phase: "expired",
    outcome: "not-executed",
  });
  const recorded = f.ledger.entries().length;
  expect((await runtime.reconcile()).outbound).toEqual([]);
  expect(f.ledger.entries()).toHaveLength(recorded);
  expect(execute).not.toHaveBeenCalled();
});

it("records an undeliverable receipt once when the state save after it fails", async () => {
  const f = await controlsFixture();
  const id = "urn:test:unsaved-disposition-effect";
  const conversation = await owedReceipt(f, id);
  const state = f.store.load();
  state.effects[id] = {
    ...required(state.effects[id]),
    status: "concluded",
    conclusion: "uncertain",
  };
  state.conversations[conversation] = {
    ...required(state.conversations[conversation]),
    phase: "expired",
  };
  f.store.save(state);
  const failing = await f.make({ effects: [] });
  const save = f.store.save.bind(f.store);
  const error = new Error("save failed");
  const fault = vi.spyOn(f.store, "save").mockImplementation((next) => {
    if (undeliverable(f).length) throw error;
    save(next);
  });
  await expect(failing.reconcile()).rejects.toBe(error);
  fault.mockRestore();
  expect(undeliverable(f)).toHaveLength(1);
  expect(f.store.load().effects[id]).not.toHaveProperty("receiptDisposition");

  // The same live ledger, with the snapshot saved before its last row.
  const restarted = await f.make({ effects: [] });
  await restarted.reconcile();
  expect(undeliverable(f)).toHaveLength(1);
  expect(f.store.load().effects[id]).toMatchObject({ receiptDisposition: "conversation-closed" });
});

it("refuses re-sealed entries that downgrade or name a statement outside its activation interval", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const first = required(f.ledger.entries()[0]);
  const { seq, at, hash: prev } = first;
  const header = { seq: seq + 1, at, prev };
  const record = { type: "event" };
  const legacy = { ...header, record, hash: digestOf({ ...header, record }) };
  expect.soft(verifyLedger([first, legacy])).toMatchObject({ ok: false, firstBadSeq: legacy.seq });
  const fork = {
    ...header,
    sealVersion: 2 as const,
    statement: digestOf("unknown"),
    record,
  };
  expect.soft(verifyLedger([first, { ...fork, hash: digestOf(fork) }])).toMatchObject({
    ok: false,
    firstBadSeq: fork.seq,
  });

  await runtime.installHandler({
    ...f.handler,
    description: { ...f.handler.description, version: "2" },
  });
  const old = f.ledger.append(record, at, first.statement);
  expect(verifyLedger(f.ledger.entries())).toMatchObject({ ok: false, firstBadSeq: old.seq });
});

it("preserves the activation before each retained statement interval through repeated pruning", async () => {
  const dir = mkdtempSync(join(tmpdir(), "awp-statement-prune-"));
  try {
    const path = join(dir, "record");
    const ledger = new FileLedger(path, { segmentMaxEntries: 2, maxSegments: 1 });
    ledger.deferPruning();
    const f = await controlsFixture();
    const runtime = await f.make();
    const at = f.now().toISOString();
    const first = required(f.ledger.entries()[0]);
    ledger.append(first.record, at, first.statement);
    ledger.append({ type: "old" }, at);
    const retained = ledger.append({ type: "retained" }, at);
    await runtime.installHandler({
      ...f.handler,
      description: { ...f.handler.description, version: "2" },
    });
    const next = required(
      f.ledger.entries().findLast(({ record }) => record.type === "implementation-statement"),
    );
    const second = ledger.append(next.record, at, next.statement);
    ledger.append({ type: "new" }, at);
    expect(() => ledger.preparePruning(at, first.statement)).toThrow(
      "outside its activation interval",
    );
    const prune = required(ledger.preparePruning(at));
    expect(verifyLedgerAtHead(ledger.entries(), ledger.head()).ok).toBe(true);
    prune();
    let rows = new FileLedger(path).entries();
    expect(rows[0]).toEqual(retained);
    expect(rows).toContainEqual(second);
    expect(rows).toContainEqual(
      expect.objectContaining({
        record: expect.objectContaining({ type: "ledger-checkpoint", implementation: first }),
      }),
    );
    expect(verifyLedgerAtHead(rows, ledger.head())).toMatchObject({
      ok: true,
      prunedThroughSeq: 2,
    });

    for (const type of ["newer", "newest"]) {
      ledger.append({ type }, at);
      required(ledger.preparePruning(at))();
      rows = new FileLedger(path).entries();
      expect(rows.at(-1)).toMatchObject({
        record: { type: "ledger-checkpoint", implementation: second },
      });
      expect(verifyLedgerAtHead(rows, ledger.head()).ok).toBe(true);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("withholds a receipt when the stop arrives while the adapter is answering (sst-ans.59)", async () => {
  const f = await controlsFixture();
  const id = "urn:test:slow-adapter-effect";
  const conversation = await owedReceipt(f, id);
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let asked = () => {};
  const started = new Promise<void>((resolve) => {
    asked = resolve;
  });
  const reconcile = vi.fn(async () => {
    asked();
    await answered;
    return { conclusion: "not-executed" as const, reason: "fixture" };
  });
  const runtime = await f.make({ effects: [{ id, execute: vi.fn(), reconcile }] });
  const step = runtime.reconcile();
  await started;
  const stopped = runtime.stop(await f.instruction("stop", 1));
  await new Promise((resolve) => setTimeout(resolve, 50));
  answer();
  expect((await step).outbound).toEqual([]);
  expect(await stopped).toMatchObject({ disposition: "local" });
  // The outcome is recorded; only the receipt waits for the principal.
  expect(f.store.load().effects[id]).toMatchObject({
    conclusion: "not-executed",
    receiptSent: false,
  });
  await runtime.resume(await f.instruction("resume", 2));
  expect((await runtime.reconcile()).outbound).toMatchObject([{ kind: "receipt", conversation }]);
});
