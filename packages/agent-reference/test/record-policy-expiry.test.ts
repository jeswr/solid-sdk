// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { buildRecordPolicy, recordPeriods } from "../src/mechanisms/record-policy.js";
import type { RecordWork } from "../src/runtime/agent.js";
import { craftSigned } from "../src/scenarios/common.js";
import { FileLedger, MemoryLedger } from "../src/store/ledger.js";
import { statusFixture } from "./helpers/mandate-status.js";
import { paymentFixture } from "./helpers/payment.js";
import { controlsFixture, required, sender } from "./helpers/runtime-controls.js";

const day = 86_400_000;
const recordPolicy = { period: "P30D" };
const at = (days: number) => new Date(Date.UTC(2026, 10, 13) + days * day).toISOString();

it("bounds a recorded trust deadline even without runtime state", () => {
  const ledger = new MemoryLedger();
  ledger.append(
    {
      type: "trust-requested",
      digest: "request",
      conversation: "urn:conversation:one",
      expiresAt: at(36500),
    },
    at(0),
  );
  expect(recordPeriods(ledger.entries(), buildRecordPolicy(recordPolicy))[0]?.ends).toBe(
    Date.parse(at(60)),
  );
});

it.each([
  "message-out",
  "message-release-aborted",
  "closed-locally",
])("ends a release at %s without requiring a conversation on a message end", (type) => {
  const ledger = new MemoryLedger();
  const conversation = "urn:conversation:one";
  const id = "urn:message:one";
  ledger.append({ type: "message-release-intended", conversation, id }, at(0));
  ledger.append({ type, ...(type === "closed-locally" ? { conversation } : { id }) }, at(29));
  expect(recordPeriods(ledger.entries(), buildRecordPolicy(recordPolicy))[0]?.ends).toBe(
    Date.parse(at(59)),
  );
});

it.each([
  false,
  true,
])("a failed pre-policy mirror write with a wait of %s leaves no permanent hold", async (wait) => {
  const f = await controlsFixture();
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  let calls = 0;
  const old = await f.make({
    ledger,
    gates: {
      recordMirror: {
        ...(wait ? { maxWaitMs: 60_000 } : {}),
        flush: async () => ++calls !== 2,
        recover: async () => {},
      },
    },
  });
  await old.receive(await f.signed(2));
  const intended = required(
    ledger.entries().find(({ record }) => record.type === "message-release-intended"),
  );
  const aborted = ledger.entries().find(({ record }) => record.type === "message-release-aborted");
  expect(aborted?.record).toMatchObject({ id: intended.record.id });
  expect(aborted?.record.conversation).toBeUndefined();
  f.advance(1000);
  const runtime = await f.make({ ledger, recordPolicy, earlierClaims: [] });
  await runtime.receive(await f.signed(3));
  await runtime.recover();
  f.advance(40 * day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).not.toContainEqual(intended);
});

it.each([
  "memory",
  "file",
])("a crash after the intended row leaves no work on reopening a %s ledger", async (kind) => {
  const dir = mkdtempSync(join(tmpdir(), "release-"));
  const open = () => new FileLedger(join(dir, "ledger"), { segmentMaxEntries: 1 });
  const ledger = kind === "file" ? open() : new MemoryLedger({ segmentMaxEntries: 1 });
  const f = await controlsFixture();
  const runtime = await f.make({ ledger, gates: { recordMirror: { flush: async () => true } } });
  await runtime.receive(await f.signed(1));
  await runtime.checkpoint();
  let failed = false;
  const append = ledger.append.bind(ledger);
  const save = f.store.save.bind(f.store);
  const writes = vi.spyOn(ledger, "append").mockImplementation((record, ...args) => {
    if (failed) throw new Error("power loss");
    const entry = append(record, ...args);
    if (record.type === "message-release-intended") failed = true;
    return entry;
  });
  const saves = vi.spyOn(f.store, "save").mockImplementation((state) => {
    if (failed) throw new Error("power loss");
    return save(state);
  });
  try {
    await runtime.receive(await f.signed(2)).catch(() => undefined);
    expect(failed).toBe(true);
    writes.mockRestore();
    saves.mockRestore();
    const reopened = kind === "file" ? open() : ledger;
    const next = await f.make({ ledger: reopened, recordPolicy, earlierClaims: [] });
    await next.recover();
    await next.receive(await f.signed(3));
    f.advance(31 * day);
    await next.removeExpiredRecord();
    expect(
      reopened.entries().filter(({ record }) => record.type === "message-release-intended"),
    ).toEqual([]);
  } finally {
    writes.mockRestore();
    saves.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function question(policy = true) {
  const f = await controlsFixture(true, false);
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const runtime = await f.make({ ledger, ...(policy ? { recordPolicy } : {}) });
  const held = await runtime.receive(await f.signed(1));
  const digest = required(held.pendingApproval).actionDigest;
  const conversation = required(held.conversation);
  const answer = () => f.cast.approval("receiver", digest, conversation);
  return { f, runtime, ledger, digest, conversation, answer };
}

it.each([
  "removal",
  "answer",
])("an undated question expires at the policy boundary on %s", async (trigger) => {
  const { f, runtime, ledger, digest, conversation, answer } = await question();
  const since = f.now().toISOString();
  f.advance(30 * day - 1);
  expect(runtime.workHoldingRecord()).toEqual([
    {
      kind: "question",
      conversation,
      since,
      end: new Date(Date.parse(since) + 30 * day).toISOString(),
    },
  ]);
  f.advance(1);
  expect(runtime.workHoldingRecord()).toEqual([]);
  if (trigger === "removal") await runtime.removeExpiredRecord();
  else
    expect(await runtime.submitApproval(await answer())).toMatchObject({
      disposition: "rejected",
      outbound: [],
    });
  expect(f.store.load().pending[digest]).toBeUndefined();
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).toEqual([]);
  expect(ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "question-dropped",
      conversation,
      actionDigest: digest,
      reason: "expired",
    }),
  );
  expect(ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "approval", decision: "timeout", actionDigest: digest }),
  );
  expect(await runtime.submitApproval(await answer())).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
});

it.each(["close", "expire", "stop"])("ends a named role question on %s", async (how) => {
  const f = await controlsFixture();
  const runtime = await f.make({
    recordPolicy,
    gates: {
      sink: f.trace.sink("receiver"),
      federation: { policy: { subject: "urn:party:other" }, resolveBlock: () => undefined },
    } as never,
  });
  vi.spyOn(runtime["handlers"], "get").mockImplementation(
    () =>
      ({
        ...f.handler,
        requiresRepresentation: true,
        description: { ...f.handler.description, access: "authenticated" },
      }) as never,
  );
  vi.spyOn(runtime["inbound"], "checkRepresentation").mockResolvedValue({
    type: "representation-assessment",
    outcome: "refused",
    reason: "approval-required",
    deciderRole: "urn:role:registrar",
    party: sender.party,
    actor: sender.actor,
  } as never);
  const message = f.message(1, true, "represented");
  expect(await runtime.receive(await craftSigned(f.peer, message))).toMatchObject({
    disposition: "pending-approval",
  });
  expect(runtime.workHoldingRecord()).toEqual([
    expect.objectContaining({ kind: "question", conversation: message.conversation }),
  ]);
  if (how === "close") await runtime.closeConversation(message.conversation, "over");
  if (how === "stop") {
    f.advance(1000);
    await runtime.stop(await f.instruction("stop", 1));
  }
  if (how === "expire") {
    f.advance(30 * day);
    await runtime.removeExpiredRecord();
  }
  await runtime.removeExpiredRecord();
  expect(runtime.workHoldingRecord()).toEqual([]);
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter((r) => r.type === "approval").map((r) => r.decision)).toEqual(
    how === "stop" ? [] : [how === "expire" ? "timeout" : "deny"],
  );
  expect(rows.filter((r) => r.type === "gate-decision" && r.outcome === "refuse")).toEqual([
    expect.objectContaining({
      reason: how === "stop" ? "stopped-by-principal" : "approval-denied",
      checks: [],
    }),
  ]);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("stops an approved hold after a crash at the expiry boundary", async () => {
  const { f, runtime, ledger, answer } = await question();
  const append = ledger.append.bind(ledger);
  let failed = false;
  const writes = vi.spyOn(ledger, "append").mockImplementation((row, ...args) => {
    if (failed) throw new Error("disk");
    const entry = append(row, ...args);
    if (row.type === "approval") failed = true;
    return entry;
  });
  const saves = vi.spyOn(f.store, "save").mockImplementation(() => {
    throw new Error("disk");
  });
  try {
    await expect(runtime.submitApproval(await answer())).rejects.toThrow("disk");
  } finally {
    writes.mockRestore();
    saves.mockRestore();
  }
  const next = await f.make({ ledger, recordPolicy });
  f.advance(31 * day);
  await next.removeExpiredRecord();
  const rows = ledger.entries().map(({ record }) => record);
  expect(rows.filter((r) => r.type === "approval").map((r) => r.decision)).toEqual(["approve"]);
  expect(
    rows.filter((r) => r.type === "gate-decision" && r.outcome === "stop").map((r) => r.reason),
  ).toEqual(["expired"]);
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).toEqual([]);
});

it("only accepts late evidence after a timeout or withdrawal on the same subject", async () => {
  const { runtime, ledger, conversation, answer } = await question();
  await runtime.closeConversation(conversation, "withdrawn");
  const rows = ledger.entries().map(({ record }) => record);
  const index = rows.findIndex((r) => r.type === "approval");
  const reply = required(rows[index]);
  const late = {
    ...reply,
    id: "urn:approval:late",
    decision: "approve",
    reason: "approval-given",
    late: true,
  };
  const check = (records: typeof rows) => {
    const copy = new MemoryLedger();
    for (const row of records) copy.append(row, at(0));
    return verifyCoreRecord(copy.entries(), copy.head()).findings.map((finding) => finding.problem);
  };
  expect(check([...rows, late])).toEqual([]);
  const withReply = (decision: string, id?: string) =>
    rows.map((row) => (row === reply ? { ...row, decision, id } : row));
  expect(check([...withReply("timeout"), late])).toEqual([]);
  expect(check([...withReply("deny", "urn:approval:signed"), late])).toContain("reply-unmatched");
  const approved = withReply("approve", "urn:approval:yes");
  const hiddenDenial = { ...late, decision: "deny", reason: "approval-denied" };
  for (const position of [index, index + 1]) {
    expect(
      check([...approved.slice(0, position), hiddenDenial, ...approved.slice(position)]),
    ).toContain("reply-unmatched");
  }
  expect(check([...rows, late, late])).toEqual(["approval-used"]);
  expect(check([...rows, { ...late, actionDigest: "sha-256:other" }])).toContain("reply-unmatched");
  expect(check([...rows, { ...late, rule: undefined }])).toContain("field-missing");
  expect(check([...rows.slice(0, index), late, ...rows.slice(index)])).toContain("reply-unmatched");
  expect(await runtime.submitApproval(await answer())).toMatchObject({ reason: "approval-denied" });
});

it("cannot conclude a parked payment as uncertain before an attempt", async () => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"], { maxStepsPerTask: 1 });
  await f.pay(f.rt, "held", 600);
  const effect = required(f.rt.effectStates().find((e) => e.status === "planned"));
  const runtime = await f.make({ recordPolicy });
  await expect(runtime.concludeEffectUncertain(effect.key, "unknown")).rejects.toThrow(
    "closeConversation",
  );
  expect(runtime.effectStates()).toContainEqual(effect);
  expect(runtime.pendingApprovals()).toHaveLength(1);
  expect(f.effects()).toBe(0);
});

it("records one stop and no second answer when a closed hold is swept again", async () => {
  const { runtime, ledger, conversation, digest } = await question();
  await runtime.closeConversation(conversation, "withdrawn");
  await runtime.removeExpiredRecord();
  const rows = ledger
    .entries()
    .map(({ record }) => record)
    .filter((row) => row.actionDigest === digest);
  expect(rows.filter((row) => row.type === "approval")).toEqual([
    expect.objectContaining({ decision: "deny", reason: "approval-denied" }),
  ]);
  expect(rows.filter((row) => row.type === "gate-decision" && row.outcome === "stop")).toEqual([
    expect.objectContaining({ reason: "approval-denied", checks: [] }),
  ]);
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).toEqual([]);
});

it("leaves an undated question answerable without a policy", async () => {
  const { f, runtime, answer } = await question(false);
  f.advance(31 * day);
  expect(await runtime.submitApproval(await answer())).toMatchObject({ disposition: "accepted" });
});

it.each([false, true])("refuses a late answer after closure with removal %s", async (remove) => {
  const { f, runtime, ledger, conversation, digest, answer } = await question();
  await runtime.closeConversation(conversation, "over");
  expect(f.store.load().pending[digest]).toBeUndefined();
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).toEqual([]);
  expect(ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "question-dropped",
      conversation,
      actionDigest: digest,
      reason: "over",
    }),
  );
  f.advance(day);
  await runtime.receive(await f.signed(2));
  f.advance(30 * day);
  if (remove) await runtime.removeExpiredRecord();
  expect(await runtime.submitApproval(await answer())).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
});

it("starts the period at a stop that cancels the question", async () => {
  const { f, runtime, ledger } = await question();
  const request = required(
    ledger.entries().find(({ record }) => record.type === "approval-requested"),
  );
  f.advance(29 * day);
  await runtime.stop(await f.instruction("stop", 1));
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).toEqual([]);
  f.advance(day);
  await runtime.resume(await f.instruction("resume", 2));
  f.advance(1.5 * day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).toContainEqual(request);
  f.advance(28 * day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).not.toContainEqual(request);
});

it("lets the operator conclude an unknowable effect and starts its period there", async () => {
  const uncertain = () => ({ conclusion: "uncertain" as const, reason: "no answer" });
  const f = await statusFixture({
    performs: () => {},
    firstEffect: uncertain,
    reconciled: uncertain,
  });
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const sam = await f.make("sam");
  const bank = await f.make("bank", { ledger, recordPolicy });
  await bank.receive(f.first(await f.propose(sam)).wire);
  const effect = required(Object.values(f.agents.bank.store.load().effects)[0]);
  await bank.recordAgreementEnded(required(bank.agreements()[0]).id, "done");
  await bank.recover();
  f.advance(4000 * day);
  await bank.removeExpiredRecord();
  expect(bank.workHoldingRecord()).toEqual([
    { kind: "effect", conversation: effect.conversation, since: effect.startedAt },
  ]);
  await expect(bank.concludeEffectUncertain(effect.key, " ")).rejects.toThrow();
  await bank.concludeEffectUncertain(effect.key, "provider lost its records");
  expect(bank.workHoldingRecord()).toEqual([]);
  expect(ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "outcome",
      activity: effect.activity,
      conclusion: "uncertain",
      detail: "provider lost its records",
    }),
  );
  await bank.recover();
  expect(f.executed).toHaveLength(1);
  expect(f.agents.bank.store.load().effects[effect.key]?.status).toBe("concluded");
  await bank.closeConversation(effect.conversation, "finished");
  f.advance(30 * day);
  await bank.removeExpiredRecord();
  expect(ledger.entries().some(({ record }) => record.activity === effect.activity)).toBe(false);
});

it("refuses an operator conclusion while the adapter is executing", async () => {
  const f = await statusFixture({ performs: () => {} });
  const sam = await f.make("sam");
  let start: () => void = () => {};
  let finish: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const bank = await f.make("bank", {
    recordPolicy,
    effects: [
      {
        id: "urn:adapter:ledger",
        execute: async () => {
          start();
          await finished;
          return { conclusion: "completed", observed: {} };
        },
        reconcile: async () => ({ conclusion: "uncertain", reason: "no answer" }),
      },
    ],
  });
  const receiving = bank.receive(f.first(await f.propose(sam)).wire);
  await started;
  try {
    await expect(bank.concludeEffectUncertain("urn:effect:1", "unknown")).rejects.toThrow(
      "being executed",
    );
  } finally {
    finish();
    await receiving;
  }
  expect(f.agents.bank.store.load().effects["urn:effect:1"]?.conclusion).toBe("completed");
});

it("shows a release during its write and clears it even after a failed write", async () => {
  const f = await controlsFixture();
  const ledger = new MemoryLedger();
  await f.make({ ledger, recordPolicy });
  const during: RecordWork[] = [];
  let calls = 0;
  const runtime = await f.make({
    ledger,
    gates: {
      recordMirror: {
        flush: async () => {
          if (++calls !== 2) return true;
          during.push(...runtime.workHoldingRecord());
          return false;
        },
      },
    },
  });
  await runtime.receive(await f.signed(1));
  expect(during).toContainEqual({
    kind: "release",
    conversation: f.message(1).conversation,
    since: f.now().toISOString(),
  });
  expect(runtime.workHoldingRecord()).toEqual([]);
});

it("keeps a queued response usable when its old record is removed", async () => {
  const f = await controlsFixture();
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const runtime = await f.make({ ledger, recordPolicy });
  await runtime.receive(await f.signed(1));
  f.advance(day);
  await runtime.receive(await f.signed(2));
  f.advance(30 * day);
  expect((await runtime.removeExpiredRecord()).entries).toBeGreaterThan(0);
  expect(await runtime.checkedOutbound()).toHaveLength(2);
  expect(await runtime.receive(await f.signed(1))).toMatchObject({
    disposition: "rejected",
    reason: "conversation-closed",
    outbound: [],
  });
});

it("does not hold a refused effect forever after recovery", async () => {
  const f = await statusFixture({
    performs: () => {
      f.places.sam = async () => undefined;
    },
  });
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const sam = await f.make("sam");
  const bank = await f.make("bank", { ledger, recordPolicy });
  await bank.receive(f.first(await f.propose(sam)).wire);
  f.places.sam = () => f.answer("sam");
  await bank.recordAgreementEnded(required(bank.agreements()[0]).id, "done");
  await bank.recover();
  expect(bank.effectStates()).toMatchObject([
    { status: "concluded", conclusion: "not-executed", attempts: 0 },
  ]);
  expect(bank.workHoldingRecord()).toEqual([]);
  expect(f.executed).toHaveLength(0);
  f.advance(4000 * day);
  expect((await bank.removeExpiredRecord()).entries).toBeGreaterThan(1);
});
