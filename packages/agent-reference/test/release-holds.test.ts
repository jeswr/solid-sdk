// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { AnyMessage, JsonObject } from "../src/core/types.js";
import { projectCore } from "../src/engine/core-projection.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { copyData } from "../src/model/copy.js";
import { alternativeWireId, CONFIG_ED25519, CONFIG_PUBLIC } from "../src/profile/configurations.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import type { TraceRecorder } from "../src/trace/recorder.js";
import { deferred } from "./helpers/deferred.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:fictional-catalogue";
const trustGate = {
  purposes: { [purpose]: [] },
  trust: { levels: ["own-list" as const], onUnknown: "ask-principal" as const },
};

async function approveSender(
  f: Awaited<ReturnType<typeof controlsFixture>>,
  runtime: AgentRuntime,
  message: { id: string },
) {
  const [id, hold] = required(
    Object.entries(runtime.pendingTrustRequests()).find(([, h]) => h.message.id === message.id),
  );
  const approval = await f.cast.approval(principal.name, hold.digest, hold.message.conversation);
  return { id, approval, submit: () => runtime.submitTrustDecision(id, approval) };
}

it.each([
  ["another conversation", "approval-denied"],
  ["another message", "approval-denied"],
  ["no hold", "approval-denied"],
  ["an approval that has ended", "approval-denied"],
  ["an approval that was used", "approval-denied"],
  ["a hold that has ended", "approval-denied"],
  ["a purpose that is no longer allowed", "purpose-not-permitted"],
  ["a key that has changed", "unknown-key"],
])("records the refusal of a signed trust approval for %s (CORE-R-1, CORE-R-2)", async (why, reason) => {
  const f = await controlsFixture();
  const runtime = await f.make({ gates: { ...trustGate, sink: f.trace.sink("receiver") } });
  const message = await f.signed(1);
  await runtime.receive(message);
  const [id, hold] = required(Object.entries(runtime.pendingTrustRequests())[0]);
  const issuedAt = f.now();
  const ended = why === "an approval that has ended";
  const signed = {
    type: "OwnerApproval" as const,
    id: "urn:approval:trust",
    issuer: principal.party,
    actor: principal.actor,
    conversation:
      why === "another conversation" ? "urn:conversation:other" : hold.message.conversation,
    actionDigest: why === "another message" ? `sha-256:${"0".repeat(64)}` : hold.digest,
    decision: "approve" as const,
    issuedAt: issuedAt.toISOString(),
    validUntil: new Date(issuedAt.getTime() + (ended ? 1_000 : 30 * 86_400_000)).toISOString(),
  };
  const approval = await signApproval(f.receiver.ownerKey, signed);
  const saved = { ...required(runtime["state"].trustHolds[id]), purpose };
  runtime["state"].trustHolds[id] = saved;
  if (ended) f.advance(1_000);
  if (why === "an approval that was used") runtime["state"].usedApprovals[signed.id] = true;
  if (why === "a hold that has ended") f.advance(Date.parse(hold.expiresAt) - f.now().getTime());
  if (why === "a purpose that is no longer allowed")
    runtime["state"].trustHolds[id] = { ...saved, purpose: "urn:purpose:ended" };
  if (why === "a key that has changed") {
    const { kid, alg, publicJwk } = f.peer.actorKey;
    const verifiedKey = { kid, alg, publicJwk, role: "party" as const, subject: sender.party };
    runtime["state"].trustHolds[id] = { ...saved, verifiedKey };
  }
  const before = f.ledger.entries().length;
  expect(
    await runtime.submitTrustDecision(why === "no hold" ? "urn:hold:none" : id, approval),
  ).toMatchObject({ disposition: "rejected", reason, outbound: [] });
  const refusals = f.ledger
    .entries()
    .slice(before)
    .filter(({ record }) => record.type === "approval-refused");
  expect(refusals.map(({ record }) => record)).toEqual([
    expect.objectContaining({ id: signed.id, actionDigest: signed.actionDigest, reason }),
  ]);
  expect(f.store.load().ledgerAuditHead ?? f.ledger.head()).toMatchObject({
    seq: required(refusals[0]).seq,
  });
});

it("keeps an approved held message usable until its conversation exists (sst-ans.179)", async () => {
  const f = await controlsFixture();
  const terms = { purpose };
  const intent = (ctx: HandlerContext) => ({
    ...required(f.handler.intentForInvoke?.(ctx, {})),
    purpose,
  });
  const handler: OperationHandler = {
    ...f.handler,
    description: { ...f.handler.description, pattern: "negotiate" },
    contentProfile: { vocabulary: { "terms.purpose": { type: "identifier" } } },
    intentForProposal: intent,
    onProposal: (ctx, body) =>
      body.round === 1
        ? { type: "counter", terms, intent: intent(ctx) }
        : { type: "refuse", reason: "terms-not-acceptable" },
  };
  let n = 0;
  const runtime = await f.make({
    handlers: [handler],
    newId: () => `urn:test:receiver:${++n}`,
    gates: { ...trustGate, identifiers: [purpose] },
  });
  const propose = (id: number, round: number, counters?: string) => {
    const { body: _body, ...envelope } = f.message(1);
    return {
      ...envelope,
      id: `urn:msg:proposal:${id}`,
      kind: "propose",
      body: {
        operation,
        terms,
        termsDigest: digestOf(terms),
        round,
        ...(counters ? { counters } : {}),
      },
    } as unknown as AnyMessage;
  };
  // The third round overtakes the first, so its conversation does not exist yet.
  const late = propose(3, 3, "urn:test:receiver:1");
  const lateWire = await craftSigned(f.peer, late);
  expect(await runtime.receive(lateWire)).toMatchObject({ disposition: "pending-approval" });
  const held = await approveSender(f, runtime, late);
  expect(await held.submit()).toMatchObject({
    disposition: "rejected",
    reason: "protocol-violation",
  });
  expect(f.store.load().seen[late.id]).toBeUndefined();
  const recorded = runtime.description().recordPolicy;
  if (recorded) {
    expect(Object.keys(f.store.load().usedApprovals)).toHaveLength(1);
    expect(runtime.pendingTrustRequests()).toEqual({});
    expect((await held.submit()).reason).toBe("approval-denied");
  } else {
    expect(f.store.load().usedApprovals).toEqual({});
    expect(runtime.pendingTrustRequests()[held.id]).toBeDefined();
  }

  const first = propose(1, 1);
  await runtime.receive(await craftSigned(f.peer, first));
  const opened = await (await approveSender(f, runtime, first)).submit();
  expect(opened.outbound.map(({ id, kind }) => [id, kind])).toEqual([
    ["urn:test:receiver:1", "propose"],
  ]);

  expect(recorded ? await runtime.receive(lateWire) : await held.submit()).toMatchObject({
    disposition: "accepted",
    outbound: [{ kind: "refuse" }],
  });
  expect(runtime.pendingTrustRequests()).toEqual({});
});

it("records a refused sender as one decision about the held message (sst-ans.346)", async () => {
  const f = await controlsFixture();
  const make = () => f.make({ gates: { ...trustGate, sink: f.trace.sink("receiver") } });
  let runtime = await make();
  const messages = [1, 2].map((id) => {
    const message = f.message(id);
    return { ...message, body: { ...message.body, purpose } } as AnyMessage;
  });
  const pending = { disposition: "pending-approval", reason: "source-unknown" };
  const integrity = () =>
    f.ledger.entries().filter(({ record }) => record.check === "integrity").length;
  for (const message of messages) {
    const wire = await craftSigned(f.peer, message);
    expect(await runtime.receive(wire)).toMatchObject(pending);
    // A second delivery changes nothing, so it is not evaluated again.
    const checked = integrity();
    expect(await runtime.receive(wire)).toMatchObject(pending);
    expect(integrity()).toBe(checked);
    // The hold and the row for the second delivery are saved together.
    expect(f.store.load().ledgerAuditHead).toEqual(f.ledger.head());
    runtime.close();
    runtime = await make();
  }
  // The later message is refused by the process that received it, the earlier one after a restart.
  for (const message of messages.toReversed()) {
    const [id, hold] = required(
      Object.entries(runtime.pendingTrustRequests()).find(([, h]) => h.message.id === message.id),
    );
    const before = f.ledger.entries().length;
    const calls = f.onInvoke.mock.calls.length;
    expect(
      await runtime.submitTrustDecision(
        id,
        await f.cast.approval(principal.name, hold.digest, message.conversation, "deny"),
      ),
    ).toMatchObject({ disposition: "rejected", reason: "approval-denied", outbound: [] });
    const rows = f.ledger
      .entries()
      .slice(before)
      .map(({ record }) => record);
    expect(rows).toMatchObject([
      { type: "approval", decision: "deny", messageId: message.id },
      {
        type: "gate-decision",
        outcome: "refuse",
        reason: "approval-denied",
        check: "source",
        messageId: message.id,
        messageDigest: digestOf(message),
        rule: "CORE-C-7",
        configuration: CONFIG_ED25519,
        checks: [],
      },
    ]);
    expect(f.onInvoke).toHaveBeenCalledTimes(calls);
    runtime.close();
    runtime = await make();
  }
  expect(runtime.pendingTrustRequests()).toEqual({});
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
  const events = f.trace.events();
  const { outcomes, reasons, approvals, gaps } = projectCore({
    scenario: { id: "fixture", title: "Fixture" },
    configuration: { id: "fixture", layers: {} as never },
    events,
  });
  const refused = ["receiver#received-1", "receiver#received-3"];
  expect(outcomes).toEqual([
    { subject: refused[0], outcome: ["refuse"] },
    { subject: "receiver#received-2", outcome: [], repeats: refused[0] },
    { subject: refused[1], outcome: ["refuse"] },
    { subject: "receiver#received-4", outcome: [], repeats: refused[1] },
  ]);
  expect(reasons.map(({ subject, at, code }) => [subject, at, code])).toEqual(
    refused.map((subject) => [subject, "refuse", "approval-denied"]),
  );
  expect(approvals.map(({ subject, reply }) => [subject, reply])).toEqual(
    refused.map((subject) => [subject, "deny"]),
  );
  // The trace does not repeat what the person was shown (`approval-content`), and nothing else.
  expect(gaps.map(({ gap, subject }) => [gap, subject])).toEqual(
    refused.map((subject) => ["approval-content", subject]),
  );
});

it("evaluates a held message again when it comes back after its sender is trusted", async () => {
  const f = await controlsFixture();
  const handler: OperationHandler = { ...f.handler, onInvoke: () => ({ type: "none" }) };
  const make = () => f.make({ gates: trustGate, handlers: [handler] });
  let runtime = await make();
  const [first, second] = [1, 2].map((id) => {
    const message = f.message(id);
    return { ...message, body: { ...message.body, purpose } } as AnyMessage;
  });
  for (const message of [first, second])
    await runtime.receive(await craftSigned(f.peer, required(message)));
  const [id, hold] = required(
    Object.entries(runtime.pendingTrustRequests()).find(([, h]) => h.message.id === second?.id),
  );
  const approved = await (await approveSender(f, runtime, required(first))).submit();
  expect(approved).toMatchObject({ disposition: "accepted", outbound: [] });
  const before = f.ledger.entries().length;
  expect(await runtime.receive(await craftSigned(f.peer, required(second)))).toMatchObject({
    disposition: "accepted",
  });
  const checks = f.ledger
    .entries()
    .slice(before)
    .filter(({ record }) => record.type === "gate-check" && record.gate === "inbound-gate")
    .map(({ record }) => record.check);
  expect(checks[0]).toBe("integrity");
  expect(checks.filter((check) => check === "integrity")).toHaveLength(1);

  // The message is admitted, so the question about its sender is closed, also after a restart.
  expect(runtime.pendingTrustRequests()).toEqual({});
  const rows = f.ledger.entries().length;
  const no = await f.cast.approval(principal.name, hold.digest, hold.message.conversation, "deny");
  const closed = { disposition: "rejected", reason: "approval-denied" };
  expect(await runtime.submitTrustDecision(id, no)).toMatchObject(closed);
  runtime.close();
  runtime = await make();
  expect(await runtime.submitTrustDecision(id, no)).toMatchObject(closed);
  // Neither answer decides anything.
  const later = f.ledger
    .entries()
    .slice(rows)
    .map(({ record }) => record.type);
  expect(new Set(later.filter((type) => /^gate-|^approval/.test(type)))).toEqual(
    new Set(["approval-refused"]),
  );
});

/** A message that needs the principal's decision on its sender and then on its configuration. */
async function bothApprovals(recordPolicy?: { period: string }, expireDuringHold = false) {
  const f = await controlsFixture();
  f.onInvoke.mockReturnValue({ type: "none" } as never);
  const entry = alternativeWireId("entry-email");
  const permission = { type: "permission" as const, action: "use" as const, target: operation.id };
  const receiver = await f.cast.add(
    principal,
    mandateOf(
      "both-approvals",
      [permission],
      [{ ...permission, target: "urn:awp:operation:accept-weaker-configuration" }],
    ),
    [operation.id],
    { ownerKey: f.receiver.ownerKey },
  );
  f.cast.pin(principal.name, sender.name);
  const make = () =>
    f.make({
      actorKeys: [receiver.actorKey],
      mandateJws: receiver.mandateJws,
      representationJws: receiver.representationJws,
      accepted: [CONFIG_ED25519, entry],
      recordPolicy,
      gates: trustGate,
    });
  let runtime = await make();
  const invoke = (id: number, configuration = CONFIG_ED25519) => {
    const message = f.message(id);
    return { ...message, configuration, body: { ...message.body, purpose } } as AnyMessage;
  };
  const strong = invoke(1);
  await runtime.receive(await craftSigned(f.peer, strong));
  await (await approveSender(f, runtime, strong)).submit();
  const calls = f.onInvoke.mock.calls.length;

  if (expireDuringHold) {
    f.advance(50 * 60_000);
  } else {
    // The remembered sender pin lapses before the weaker message arrives.
    const state = f.store.load();
    state.trustPins = [];
    runtime.close();
    f.store.save(state);
    runtime = await make();
  }
  const weak = invoke(2, entry);
  const held = await runtime.receive(await craftSigned(f.peer, weak));
  expect(held).toMatchObject({
    disposition: "pending-approval",
    reason: expireDuringHold ? "approval-required" : "source-unknown",
  });
  if (expireDuringHold) f.advance(15 * 60_000);
  return { f, make, runtime, weak, calls, held };
}

const recordPolicy = { period: "P30D" };

it("keeps the new trust question on restart when the pin expires during a configuration hold", async () => {
  const { f, make, runtime, weak, held, calls } = await bothApprovals(recordPolicy, true);
  const yes = await f.cast.approval(
    principal.name,
    required(held.pendingApproval).actionDigest,
    weak.conversation,
  );
  expect(await runtime.submitApproval(yes)).toMatchObject({
    disposition: "pending-approval",
    reason: "source-unknown",
  });
  const before = f.ledger.entries().length;
  const pending = runtime.pendingTrustRequests();
  runtime.close();
  const next = await make();
  expect(next.pendingTrustRequests()).toEqual(pending);
  expect(
    f.ledger
      .entries()
      .slice(before)
      .filter(({ record }) => record.type === "gate-decision"),
  ).toEqual([]);
  const trusted = await (await approveSender(f, next, weak)).submit();
  expect(trusted).toMatchObject({ disposition: "pending-approval", reason: "approval-required" });
  const fresh = await f.cast.approval(
    principal.name,
    required(trusted.pendingApproval).actionDigest,
    weak.conversation,
  );
  expect((await next.submitApproval(fresh)).disposition).toBe("accepted");
  expect(f.onInvoke).toHaveBeenCalledTimes(calls + 1);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it.each([
  "approve",
  "deny",
  "close",
  "expire",
] as const)("records one configuration answer on %s", async (how) => {
  const { f, runtime, weak, calls } = await bothApprovals(recordPolicy);
  const second = await (await approveSender(f, runtime, weak)).submit();
  const digest = required(second.pendingApproval).actionDigest;
  const signed = await f.cast.approval(
    principal.name,
    digest,
    weak.conversation,
    how === "deny" ? "deny" : "approve",
  );
  if (how === "close") {
    await runtime.closeConversation(weak.conversation, "over");
    expect(await runtime.submitApproval(signed)).toMatchObject({ reason: "approval-denied" });
    const again = await runtime.receive(await craftSigned(f.peer, weak));
    expect(again.pendingApproval?.actionDigest).toBe(digest);
    expect(await runtime.submitApproval(signed)).toMatchObject({ reason: "approval-denied" });
    expect(f.onInvoke).toHaveBeenCalledTimes(calls);
    expect(
      await runtime.submitApproval(
        await f.cast.approval(principal.name, digest, weak.conversation),
      ),
    ).toMatchObject({ admitted: true });
  } else if (how === "expire") {
    f.advance(2 * 3600_000);
    await runtime.removeExpiredRecord();
  } else {
    expect((await runtime.submitApproval(signed)).disposition).toBe(
      how === "approve" ? "accepted" : "rejected",
    );
  }
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(
    rows.filter((r) => r.type === "approval" && r.actionDigest === digest).map((r) => r.decision),
  ).toEqual(how === "close" ? ["deny", "approve"] : [how === "expire" ? "timeout" : how]);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("ends a trust question when the approved retry meets a full replay set", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ recordPolicy, gates: trustGate, limits: { maxSeenMessages: 1 } });
  const message = f.message(1);
  const wire = await craftSigned(f.peer, { ...message, body: { ...message.body, purpose } });
  await runtime.receive(wire);
  const held = await approveSender(f, runtime, message);
  const other = f.message(2);
  await runtime.receive(await craftSigned(f.peer, { ...other, body: { ...other.body, purpose } }));
  expect((await (await approveSender(f, runtime, other)).submit()).disposition).toBe("accepted");
  expect(await held.submit()).toMatchObject({ disposition: "rejected", reason: "capacity" });
  expect(runtime.pendingTrustRequests()).toEqual({});
  expect((await held.submit()).reason).toBe("approval-denied");
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter((r) => r.type === "approval")).toHaveLength(2);
  expect(
    rows
      .filter((r) => r.type === "gate-decision" && r.messageId === message.id)
      .map((r) => r.outcome),
  ).toEqual(["ask-principal", "refuse"]);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("keeps a first trust answer usable after it reaches the action method", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ recordPolicy, gates: trustGate });
  const message = f.message(1);
  const wire = await craftSigned(f.peer, { ...message, body: { ...message.body, purpose } });
  await runtime.receive(wire);
  await runtime.closeConversation(message.conversation, "withdrawn");
  await runtime.receive(wire);
  const held = await approveSender(f, runtime, message);
  expect(await runtime.preflightApproval(held.approval)).toEqual({
    ok: false,
    reason: "approval-denied",
  });
  expect(await runtime.submitApproval(held.approval)).toMatchObject({ disposition: "rejected" });
  expect(f.store.load().usedApprovals).toEqual({});
  expect((await held.submit()).disposition).toBe("accepted");
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("keeps a configuration answer usable after it reaches the trust method", async () => {
  const { f, runtime, weak } = await bothApprovals(recordPolicy);
  const trust = await approveSender(f, runtime, weak);
  const held = await trust.submit();
  const digest = required(held.pendingApproval).actionDigest;
  const signed = await f.cast.approval(principal.name, digest, weak.conversation);
  const before = f.store.load().usedApprovals;
  expect((await runtime.submitTrustDecision(trust.id, signed)).disposition).toBe("rejected");
  expect(f.store.load().usedApprovals).toEqual(before);
  expect(await runtime.preflightApproval(signed)).toEqual({ ok: true });
  expect(await runtime.submitApproval(signed)).toMatchObject({ admitted: true });
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("spends a refused trust signature even if the sender asks again", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ recordPolicy, gates: trustGate });
  const message = f.message(1);
  const wire = await craftSigned(f.peer, { ...message, body: { ...message.body, purpose } });
  await runtime.receive(wire);
  const held = await approveSender(f, runtime, message);
  await runtime.closeConversation(message.conversation, "withdrawn");
  expect(await held.submit()).toMatchObject({ reason: "approval-denied" });
  const head = f.ledger.head();
  expect(await held.submit()).toMatchObject({ reason: "approval-denied" });
  expect(f.ledger.head()).toEqual(head);
  expect(await runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
  expect(await held.submit()).toMatchObject({ reason: "approval-denied" });
  expect(f.onInvoke).not.toHaveBeenCalled();
  expect(await (await approveSender(f, runtime, message)).submit()).toMatchObject({
    disposition: "accepted",
  });
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it.each([
  "purpose-not-permitted",
  "unknown-key",
])("ends a trust question immediately on %s after a yes", async (reason) => {
  const f = await controlsFixture();
  const runtime = await f.make({ recordPolicy, gates: trustGate });
  const message = f.message(1);
  const wire = await craftSigned(f.peer, { ...message, body: { ...message.body, purpose } });
  await runtime.receive(wire);
  const held = await approveSender(f, runtime, message);
  const hold = required(runtime.pendingTrustRequests()[held.id]);
  const no = await f.cast.approval(principal.name, hold.digest, message.conversation, "deny");
  runtime.close();
  const next = await f.make({
    recordPolicy,
    gates: reason === "unknown-key" ? trustGate : { ...trustGate, purposes: {} },
  });
  if (reason === "unknown-key") {
    const { kid, alg, publicJwk } = f.peer.actorKey;
    next["state"].trustHolds[held.id] = {
      ...hold,
      verifiedKey: { kid, alg, publicJwk, role: "party", subject: sender.party },
    };
  }
  expect(await next.submitTrustDecision(held.id, held.approval)).toMatchObject({
    disposition: "rejected",
    reason,
  });
  expect(next.pendingTrustRequests()).toEqual({});
  expect(Object.keys(f.store.load().usedApprovals)).toHaveLength(1);
  expect((await next.submitTrustDecision(held.id, held.approval)).disposition).toBe("rejected");
  expect((await next.submitTrustDecision(held.id, no)).disposition).toBe("rejected");
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter((r) => r.type === "approval").map((r) => r.decision)).toEqual(["approve"]);
  expect(
    rows
      .filter((r) => r.type === "gate-decision" && r.messageId === message.id)
      .map((r) => r.outcome),
  ).toEqual(["ask-principal", "refuse"]);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("carries a sender approval through the configuration hold (sst-ans.180)", async () => {
  const { f, make, weak, calls, ...opened } = await bothApprovals();
  let { runtime } = opened;
  const held = await approveSender(f, runtime, weak);
  const second = await held.submit();
  expect(second).toMatchObject({ disposition: "pending-approval", reason: "approval-required" });
  expect(runtime.pendingTrustRequests()).toEqual({});
  expect(f.store.load().trustPins).toHaveLength(1);
  expect(f.onInvoke).toHaveBeenCalledTimes(calls);

  // Both decisions survive a restart between them.
  runtime.close();
  runtime = await make();
  const digest = required(second.pendingApproval).actionDigest;
  const approved = await runtime.submitApproval(
    await f.cast.approval(principal.name, digest, weak.conversation),
  );
  expect(approved).toMatchObject({ disposition: "accepted", admitted: true });
  expect(f.onInvoke).toHaveBeenCalledTimes(calls + 1);
  expect(await held.submit()).toMatchObject({ reason: "approval-denied" });
});

it("keeps the earlier hold when the row for a new request cannot be written (sst-ans.296)", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const append = f.ledger.append.bind(f.ledger);
  const error = new Error("Fictional ledger failure");
  let failing = true;
  vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    if (failing && record.type === "approval-requested") throw error;
    return append(record, ...args);
  });
  const message = f.message(1);
  const wire = await craftSigned(f.peer, message);

  // Nothing was asked on the record, so nothing may wait for an answer.
  await expect(runtime.receive(wire)).rejects.toBe(error);
  expect(runtime.pendingApprovals()).toEqual([]);

  failing = false;
  const next = f.message(2);
  expect(await runtime.receive(await craftSigned(f.peer, next))).toMatchObject({
    disposition: "pending-approval",
  });
  const held = required(runtime.pendingApprovals()[0]);
  const saved = copyData(required(runtime["state"].pending[held.actionDigest]));
  const conversation = runtime.conversation(next.conversation);

  failing = true;
  f.advance(1000);
  expect(() =>
    runtime["park"](next.conversation, held.intent, saved.continuation as never),
  ).toThrow(error);
  expect(runtime["state"].pending[held.actionDigest]).toEqual(saved);
  expect(runtime.conversation(next.conversation)).toEqual(conversation);

  failing = false;
  const result = await runtime.submitApproval(
    await f.cast.approval(principal.name, held.actionDigest, held.conversation),
  );
  expect(result.outbound).toHaveLength(1);
  runtime.close();
});

it("keeps the sender hold when the row for its pin cannot be written (sst-ans.180)", async () => {
  const { f, runtime, weak } = await bothApprovals();
  const held = await approveSender(f, runtime, weak);
  const append = f.ledger.append.bind(f.ledger);
  const error = new Error("Fictional ledger failure");
  const writes = vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    if (record.type === "trust-pinned") throw error;
    return append(record, ...args);
  });
  await expect(held.submit()).rejects.toBe(error);
  expect(runtime["state"].trustPins).toEqual([]);
  expect(Object.keys(runtime.pendingTrustRequests())).toEqual([held.id]);
  writes.mockRestore();
  expect(await held.submit()).toMatchObject({ reason: "approval-required" });
  expect(runtime["state"].trustPins).toHaveLength(1);
  expect(
    f.ledger
      .entries()
      .filter(({ record }) => record.type === "trust-pinned" && record.requestId === held.id),
  ).toEqual([
    expect.objectContaining({
      record: expect.objectContaining({
        approval: expect.any(String),
        messageDigest: expect.any(String),
        configuration: expect.any(String),
      }),
    }),
  ]);
});

it("keeps the waiting conversation's configuration through another conversation's send check", async () => {
  const f = await controlsFixture();
  const ready = deferred();
  const finish = deferred();
  const configurations: (string | undefined)[] = [];
  let lastCheck: (() => void) | undefined;
  let check: (() => void) | undefined;
  const runtime = await f.make({
    gates: {
      recordMirror: {
        async flush() {
          if (check) {
            const send = check;
            check = undefined;
            configurations.push(runtime["carriage"]);
            send();
            configurations.push(runtime["carriage"]);
          }
          return true;
        },
      },
    },
  });
  const first = required((await f.start(runtime)).outbound[0]);
  const sending = runtime.transmit(
    {
      messageId: first.id,
      binding: "test",
      externalId: "first",
      wireDigest: wireDigest(first.wire),
    },
    {
      async send(_, fence) {
        lastCheck = fence;
        ready.resolve();
        await finish.promise;
        return { outcome: "accepted", providerRef: "first" };
      },
    },
  );
  try {
    await Promise.race([
      ready.promise,
      sending.then((result) => {
        throw new Error(`First send ended as ${result.status}`);
      }),
    ]);
    check = required(lastCheck);
    const second = await runtime.startInvocation({
      peer: sender,
      operation,
      input: {},
      basis: { kind: "public" },
      models: [],
      configuration: CONFIG_PUBLIC,
      discover: false,
    });
    expect(second.outbound).toMatchObject([{ message: { configuration: CONFIG_PUBLIC } }]);
    expect(configurations).toEqual([CONFIG_PUBLIC, CONFIG_PUBLIC]);
  } finally {
    finish.resolve();
    expect((await sending).status).toBe("sent");
    runtime.close();
  }
});

describe("a reply given again to an identical retry (CORE-IN-2a)", () => {
  it.each([
    ["the mandate is withdrawn", "not-authorised"],
    ["the mandate expires", "not-authorised"],
  ] as const)("stays back once %s", async (change, reason) => {
    const f = await controlsFixture();
    const runtime = await f.make();
    const wire = await f.signed(1);
    const [reply] = (await runtime.receive(wire)).outbound;
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "duplicate",
      outbound: [{ id: required(reply).id }],
    });
    const before = f.trace.events().length;
    if (change === "the mandate expires")
      runtime["mandate"] = {
        ...required(runtime["mandate"]),
        mandate: { ...required(runtime["mandate"]).mandate, validUntil: f.now().toISOString() },
      } as never;
    else await runtime.revokeMandate();
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason,
      outbound: [],
    });
    const events = f.trace.events().slice(before);
    expect(events).toContainEqual(
      expect.objectContaining({ part: "outbound-gate", kind: "decision", outcome: "stop" }),
    );
    expect(gateRunProblems(f.trace.events())).toEqual([]);
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  const outboundDecisions = (events: ReturnType<TraceRecorder["events"]>) =>
    events.filter(({ part, kind }) => part === "outbound-gate" && kind === "decision");

  it("passes the outbound gate once more, and nothing else is done", async () => {
    const f = await controlsFixture();
    const runtime = await f.make();
    const wire = await f.signed(1);
    const [reply] = (await runtime.receive(wire)).outbound;
    const before = f.trace.events().length;
    const rows = f.ledger.entries().length;
    expect((await runtime.receive(wire)).outbound).toEqual([reply]);
    const events = f.trace.events().slice(before);
    expect(outboundDecisions(events)).toMatchObject([{ outcome: "go" }]);
    const passed = events.filter(({ verdict }) => verdict === "pass").map(({ check }) => check);
    expect(passed).toEqual(expect.arrayContaining(["mandate", "recipient", "evidence"]));
    expect(events.filter(({ kind }) => kind === "message-out")).toMatchObject([
      { messageId: required(reply).id },
    ]);
    expect(events.filter(({ part }) => part === "inbound-gate" || part === "core")).toEqual([]);
    const types = f.ledger
      .entries()
      .slice(rows)
      .map(({ record }) => (record as { type?: string }).type);
    expect(types.filter((type) => type === "gate-decision")).toHaveLength(1);
    expect(types).not.toContain("message-out");
    expect(gateRunProblems(f.trace.events())).toEqual([]);
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  it("stays back once the mandate it was sent under is withdrawn, also when a new one is in force", async () => {
    const f = await controlsFixture();
    const runtime = await f.make();
    // A description answers no action, so no action check looks at the mandate for it.
    const wire = await craftSigned(f.peer, { ...f.message(1), kind: "describe", body: {} });
    const first = await runtime.receive(wire);
    expect(first.outbound).toMatchObject([{ kind: "description" }]);
    expect((await runtime.receive(wire)).outbound).toEqual(first.outbound);
    const mandate = required(runtime["mandate"]);
    await runtime.revokeMandate();
    runtime["mandate"] = {
      ...mandate,
      digest: "sha-256:new",
      mandate: { ...mandate.mandate, version: mandate.mandate.version + 1 },
    } as never;
    const before = f.trace.events().length;
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason: "not-authorised",
      outbound: [],
    });
    const events = f.trace.events().slice(before);
    expect(outboundDecisions(events)).toMatchObject([
      { outcome: "stop", reason: "not-authorised" },
    ]);
    expect(events).toContainEqual(expect.objectContaining({ check: "mandate", verdict: "fail" }));
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("has its own go, start and result in the record each time (CORE-R-1, CORE-OUT-9)", async () => {
    const f = await controlsFixture();
    const runtime = await f.make();
    const wire = await f.signed(1);
    const { id } = required((await runtime.receive(wire)).outbound[0]);
    const before = f.ledger.entries().length;
    expect(await runtime.receive(wire)).toMatchObject({ outbound: [{ id }] });
    expect(
      f.ledger
        .entries()
        .slice(before)
        .map(({ record }) => record)
        .filter((row) => [row.messageId, row.id, row.activity].includes(id))
        .filter(({ type }) => type !== "gate-check")
        .map(({ type, outcome, status, conclusion }) => [type, outcome ?? status ?? conclusion]),
    ).toEqual([
      ["gate-decision", "go"],
      ["activity", "started"],
      ["outcome", "queued"],
    ]);
  });

  it("is evaluated again when the record comes back during the retry", async () => {
    const f = await controlsFixture();
    let available = true;
    const recover = vi.fn(async () => {
      available = true;
    });
    const runtime = await f.make({
      gates: {
        sink: f.trace.sink("receiver"),
        recordMirror: { flush: async () => available, recover, maxWaitMs: 60_000 },
      },
    });
    const wire = await f.signed(1);
    const first = await runtime.receive(wire);
    const before = f.trace.events().length;
    available = false;
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "duplicate",
      outbound: [{ id: required(first.outbound[0]).id }],
    });
    expect(recover).toHaveBeenCalledOnce();
    expect(outboundDecisions(f.trace.events().slice(before))).toMatchObject([{ outcome: "go" }]);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("stays back once a condition of its disclosure lapses", async () => {
    const f = await controlsFixture();
    let ok = true;
    const conditions = [{ kind: "subscription", ref: { id: "urn:fictional:subscription" } }];
    const handler: OperationHandler = {
      ...f.handler,
      onInvoke: (ctx) => ({ ...f.onInvoke(ctx), conditions }),
    };
    const runtime = await f.make({
      handlers: [handler],
      disclosureChecks: { subscription: () => (ok ? { ok } : { ok, reason: "lapsed" }) },
    });
    const wire = await f.signed(1);
    expect((await runtime.receive(wire)).outbound).toHaveLength(1);
    ok = false;
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "rejected", outbound: [] });
    ok = true;
    expect((await runtime.receive(wire)).outbound).toHaveLength(1);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("is not sent when a condition of its disclosure lapses while the record recovers (CORE-OUT-9a)", async () => {
    const f = await controlsFixture();
    let [ok, available] = [true, false];
    const conditions = [{ kind: "subscription", ref: { id: "urn:fictional:subscription" } }];
    const runtime = await f.make({
      handlers: [{ ...f.handler, onInvoke: (ctx) => ({ ...f.onInvoke(ctx), conditions }) }],
      disclosureChecks: { subscription: () => (ok ? { ok } : { ok, reason: "lapsed" }) },
      gates: {
        sink: f.trace.sink("receiver"),
        recordMirror: {
          flush: async () => available,
          recover: async () => {
            [ok, available] = [false, true];
          },
          maxWaitMs: 60_000,
        },
      },
    });
    const result = await runtime.receive(await f.signed(1));
    expect(available).toBe(true);
    expect(result.outbound).toEqual([]);
    expect(Object.keys(runtime["state"].outbox)).toEqual([]);
    expect(outboundDecisions(f.trace.events())).toMatchObject([
      { outcome: "stop", reason: "not-authorised" },
    ]);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("includes a reply that waited for the principal's approval, also after a restart", async () => {
    const f = await controlsFixture(true, false);
    let runtime = await f.make();
    const wire = await f.signed(1);
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "duplicate", outbound: [] });
    const held = required(runtime.pendingApprovals()[0]);
    const released = await runtime.submitApproval(
      await f.cast.approval(principal.name, held.actionDigest, held.conversation),
    );
    const again = {
      disposition: "duplicate",
      outbound: [{ id: required(released.outbound[0]).id }],
    };
    expect(await runtime.receive(wire)).toMatchObject(again);
    runtime.close();
    runtime = await f.make();
    expect(await runtime.receive(wire)).toMatchObject(again);
  });

  it("stays back once its approval ends, and does not ask the principal again", async () => {
    const f = await controlsFixture(true, false);
    const runtime = await f.make({ messageLifetimeMs: 7 * 86_400_000 });
    const wire = await f.signed(1);
    await runtime.receive(wire);
    const held = required(runtime.pendingApprovals()[0]);
    const issuedAt = f.now();
    const approval = await signApproval(f.receiver.ownerKey, {
      type: "OwnerApproval",
      id: "urn:approval:brief",
      issuer: principal.party,
      actor: principal.actor,
      conversation: held.conversation,
      actionDigest: held.actionDigest,
      decision: "approve",
      issuedAt: issuedAt.toISOString(),
      validUntil: new Date(issuedAt.getTime() + 60_000).toISOString(),
    });
    expect((await runtime.submitApproval(approval)).outbound).toHaveLength(1);
    f.advance(120_000);
    const before = f.trace.events().length;
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason: "approval-required",
      outbound: [],
    });
    const events = f.trace.events().slice(before);
    expect(events.filter(({ kind }) => kind === "ask-principal")).toEqual([]);
    expect(
      events.filter(({ part, kind }) => part === "outbound-gate" && kind === "decision"),
    ).toMatchObject([{ outcome: "stop", reason: "approval-required" }]);
    expect(runtime.pendingApprovals()).toEqual([]);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });
});

it.each([
  ["stops when the approval", 120_000, 60_000],
  ["sends a new message when the first one", 7_200_000, 14_400_000],
] as const)("%s lapses while the record recovers (sst-ans.143)", async (_, wait, approvedFor) => {
  const f = await controlsFixture(true, false);
  let available = true;
  const recover = vi.fn(async () => {
    f.advance(wait);
    available = true;
  });
  const runtime = await f.make({
    gates: {
      sink: f.trace.sink("receiver"),
      recordMirror: { flush: async () => available, recover, maxWaitMs: 60_000 },
    },
    messageLifetimeMs: 3_600_000,
  });
  await runtime.receive(await f.signed(1));
  const held = required(runtime.pendingApprovals()[0]);
  const seal = runtime["outbound"].seal.bind(runtime["outbound"]);
  vi.spyOn(runtime["outbound"], "seal").mockImplementationOnce((...args) => {
    available = false;
    return seal(...args);
  });
  const issuedAt = f.now();
  const approval = await signApproval(f.receiver.ownerKey, {
    type: "OwnerApproval",
    id: "urn:approval:brief",
    issuer: principal.party,
    actor: principal.actor,
    conversation: held.conversation,
    actionDigest: held.actionDigest,
    decision: "approve",
    issuedAt: issuedAt.toISOString(),
    validUntil: new Date(issuedAt.getTime() + approvedFor).toISOString(),
  });
  const result = await runtime.submitApproval(approval);
  expect(recover).toHaveBeenCalledOnce();
  const decisions = f.trace
    .events()
    .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision");
  expect(gateRunProblems(f.trace.events())).toEqual([]);
  if (approvedFor < wait) {
    expect(result).toMatchObject({ reason: "approval-required", outbound: [] });
    expect(Object.keys(runtime["state"].outbox)).toHaveLength(0);
    expect(decisions.at(-1)).toMatchObject({ outcome: "stop", reason: "approval-required" });
    expect(decisions.filter(({ outcome }) => outcome === "go")).toEqual([]);
    expect(runtime.pendingApprovals()).toEqual([]);
  } else {
    const [sent] = Object.values(runtime["state"].outbox);
    expect(required(sent).createdAt).toBe(f.now().toISOString());
    expect(result.outbound).toHaveLength(1);
    expect(decisions.filter(({ outcome }) => outcome === "go")).toHaveLength(1);
  }
});
