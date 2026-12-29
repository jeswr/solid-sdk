// AUTHORED-BY OpenAI Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it } from "vitest";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { buildRecordPolicy } from "../src/mechanisms/record-policy.js";
import { craftSigned } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { statusFixture } from "./helpers/mandate-status.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

const day = 86_400_000;
const recordPolicy = { period: "P30D" };

it("keeps the request of an answerable action until the period after its answer", async () => {
  const f = await controlsFixture(true, false);
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const runtime = await f.make({ ledger, recordPolicy });
  const held = await runtime.receive(await f.signed(1));
  const digest = required(held.pendingApproval).actionDigest;
  const request = required(
    ledger.entries().find(({ record }) => record.type === "approval-requested"),
  );
  f.advance(day);
  await runtime.receive(await f.signed(2));
  f.advance(28 * day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).toContainEqual(request);
  const approval = await f.cast.approval("receiver", digest, f.message(1).conversation);
  expect(await runtime.submitApproval(approval)).toMatchObject({ disposition: "accepted" });
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).not.toContainEqual(
    expect.objectContaining({ problem: "field-missing" }),
  );
  f.advance(29 * day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).toContainEqual(request);
  f.advance(day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).not.toContainEqual(request);
});

it("keeps an uncertain effect through reconciliation and starts the period at its conclusion", async () => {
  let done = false;
  const f = await statusFixture({
    performs: () => {},
    firstEffect: () => ({ conclusion: "uncertain", reason: "x" }),
    reconciled: () =>
      done ? { conclusion: "completed", observed: {} } : { conclusion: "uncertain", reason: "x" },
  });
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const sam = await f.make("sam");
  const bank = await f.make("bank", { ledger, recordPolicy });
  await bank.receive(f.first(await f.propose(sam)).wire);
  const activity = required(
    ledger.entries().find(({ record }) => record.type === "activity" && record.effectKey),
  );
  await bank.recordAgreementEnded(required(bank.agreements()[0]).id, "done");
  f.advance(day);
  await bank.receive(f.first(await f.question(sam)).wire);
  f.advance(30 * day);
  await bank.removeExpiredRecord();
  expect(ledger.entries()).toContainEqual(activity);
  done = true;
  await bank.recover();
  expect(Object.values(f.agents.bank.store.load().effects)).toMatchObject([
    { status: "concluded", conclusion: "completed" },
  ]);
  f.advance(29 * day);
  await bank.removeExpiredRecord();
  expect(ledger.entries()).toContainEqual(activity);
  f.advance(day);
  await bank.removeExpiredRecord();
  expect(ledger.entries()).not.toContainEqual(activity);
});

it("keeps a release awaiting its record until the release is abandoned", () => {
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  ledger.keepByPolicy(buildRecordPolicy(recordPolicy));
  const at = (days: number) => new Date(Date.UTC(2026, 10, 13) + days * day).toISOString();
  const subject = { conversation: "urn:conversation:one", id: "urn:message:one" };
  const first = ledger.append({ type: "message-release-intended", ...subject }, at(0));
  ledger.append(
    { type: "message-in", id: "urn:other", conversation: "urn:conversation:other" },
    at(1),
  );
  ledger.prepareRemoval(at(31), undefined, new Map([[subject.conversation, Infinity]]))?.remove();
  expect(ledger.entries()).toContainEqual(first);
  ledger.append({ type: "message-release-aborted", ...subject }, at(31));
  ledger.prepareRemoval(at(60))?.remove();
  expect(ledger.entries()).toContainEqual(first);
  required(ledger.prepareRemoval(at(61))).remove();
  expect(ledger.entries()).not.toContainEqual(first);
});

it.each([
  false,
  true,
])("starts the period at the unanswered trust question's expiry (long window: %s)", async (long) => {
  const f = await controlsFixture();
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const runtime = await f.make({
    ledger,
    recordPolicy,
    limits: { maxMessageLifetimeMs: 40 * day },
    gates: {
      purposes: { "urn:purpose:fictional-catalogue": [] },
      trust: { levels: ["own-list"], onUnknown: "ask-principal" },
    },
  });
  const start = f.now().getTime();
  const message = f.message(1);
  if (long) message.expiresAt = new Date(start + 40 * day).toISOString();
  await runtime.receive(await craftSigned(f.peer, message));
  const hold = required(Object.values(runtime.pendingTrustRequests())[0]);
  expect(runtime.workHoldingRecord()).toContainEqual({
    kind: "trust question",
    conversation: hold.message.conversation,
    since: new Date(start).toISOString(),
    end: long ? new Date(start + 30 * day).toISOString() : hold.expiresAt,
  });
  const request = required(
    ledger.entries().find(({ record }) => record.type === "trust-requested"),
  );
  const lifetime = long ? 30 * day : Date.parse(hold.expiresAt) - start;
  f.advance(lifetime);
  if (!long) {
    await runtime.receive(await f.signed(2));
    await runtime.closeConversation(f.message(2).conversation, "withdrawn");
  }
  await runtime.removeExpiredRecord();
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).toEqual([]);
  expect(Object.values(runtime.pendingTrustRequests())).not.toContainEqual(hold);
  expect(ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "question-dropped",
      conversation: hold.message.conversation,
      actionDigest: hold.digest,
      reason: "expired",
      expiresAt: new Date(start + lifetime).toISOString(),
    }),
  );
  f.advance(30 * day - 1);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).toContainEqual(request);
  f.advance(1);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).not.toContainEqual(request);
});

it("records the actual deadline on a late sweep and refuses the late answer once", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make({ recordPolicy });
  const held = await runtime.receive(await f.signed(1));
  const digest = required(held.pendingApproval).actionDigest;
  const expiresAt = required(runtime.workHoldingRecord()[0]?.end);
  f.advance(31 * day);
  const answer = await f.cast.approval("receiver", digest, required(held.conversation));
  expect(await runtime.preflightApproval(answer)).toEqual({ ok: false, reason: "expired" });
  await runtime.removeExpiredRecord();
  expect(await runtime.submitApproval(answer)).toMatchObject({ reason: "expired", outbound: [] });
  await runtime.removeExpiredRecord();
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter((r) => r.type === "question-dropped")).toEqual([
    expect.objectContaining({
      actionDigest: digest,
      expiresAt,
      reason: "expired",
      at: f.now().toISOString(),
    }),
  ]);
  expect(rows.filter((r) => r.type === "approval")).toEqual([
    expect.objectContaining({ decision: "timeout" }),
  ]);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("ends just the expired question selected by digest before sweeping the rest", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({
    recordPolicy,
    gates: {
      purposes: { "urn:purpose:fictional-catalogue": [] },
      trust: { levels: ["own-list"], onUnknown: "ask-principal" },
    },
  });
  const first = f.message(1);
  const second = { ...f.message(2), conversation: first.conversation };
  for (const message of [first, second]) await runtime.receive(await craftSigned(f.peer, message));
  const [one, two] = Object.values(runtime.pendingTrustRequests());
  const digest = required(one).digest;
  f.advance(2 * 3600_000);
  runtime["dropQuestions"]("expired", first.conversation, true, digest);
  expect(Object.values(runtime.pendingTrustRequests())).toEqual([two]);
  const drops = () =>
    f.ledger
      .entries()
      .map(({ record }) => record)
      .filter((r) => r.type === "question-dropped");
  expect(drops()).toEqual([
    expect.objectContaining({ actionDigest: digest, expiresAt: first.expiresAt }),
  ]);
  await runtime.removeExpiredRecord();
  expect(drops().map(({ actionDigest }) => actionDigest)).toEqual([digest, required(two).digest]);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("lets an operator's withdrawal end an unanswered action", async () => {
  const f = await controlsFixture(true, false);
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const runtime = await f.make({ ledger, recordPolicy });
  const held = await runtime.receive(await f.signed(1));
  const request = required(
    ledger.entries().find(({ record }) => record.type === "approval-requested"),
  );
  f.advance(31 * day);
  await runtime.closeConversation(required(held.conversation), "withdrawn");
  expect(f.store.load().pending).toEqual({});
  f.advance(29 * day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).toContainEqual(request);
  f.advance(day);
  await runtime.removeExpiredRecord();
  expect(ledger.entries()).not.toContainEqual(request);
});
