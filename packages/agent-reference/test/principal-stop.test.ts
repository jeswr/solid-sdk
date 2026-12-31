// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction } from "../src/mechanisms/statements.js";
import type { MemoryLedger } from "../src/store/ledger.js";
import { FileStateStore } from "../src/store/state.js";
import * as authenticity from "../src/wire/authenticity.js";
import {
  controlsFixture,
  operation,
  pausePoint,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

it("accepts only an actor-bound instruction from the pinned principal and refuses replays", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ mandateJws: undefined });
  expect(await runtime.stop("")).toMatchObject({ disposition: "rejected" });
  expect(await runtime.stop(await f.instruction("stop", 1, f.peer.ownerKey))).toMatchObject({
    disposition: "rejected",
  });
  expect(
    await runtime.stop(await f.instruction("stop", 1, f.receiver.ownerKey, sender.actor)),
  ).toMatchObject({
    disposition: "rejected",
  });
  const stop = await f.instruction("stop", 1);
  expect(await runtime.stop(stop)).toMatchObject({ disposition: "local" });
  expect(await runtime.resume(stop)).toMatchObject({ disposition: "rejected" });
  expect(await runtime.resume(await f.instruction("resume", 2, f.peer.ownerKey))).toMatchObject({
    disposition: "rejected",
  });
  expect(await runtime.resume(await f.instruction("resume", 2))).toMatchObject({
    disposition: "local",
  });
  expect(await runtime.stop(stop)).toMatchObject({ disposition: "rejected" });
  expect(
    f.ledger.entries().filter(({ record }) => record.type === "principal-instruction"),
  ).toHaveLength(8);
});

it("stops an invocation, a delivery and a protocol refusal before message signing", async () => {
  const f = await controlsFixture();
  const represented = {
    ...f.handler,
    description: { ...f.handler.description, access: "represented" as const },
  };
  const runtime = await f.make({
    handlers: [
      f.handler,
      { ...represented, description: { ...represented.description, version: "0.2" } },
    ],
  });
  const refused = f.message(2);
  refused.body.operation = { ...operation, version: "0.2" };
  const { craftSigned } = await import("../src/scenarios/common.js");
  const delivery = await f.signed(1);
  const refusal = await craftSigned(f.peer, refused);
  await runtime.stop(await f.instruction("stop", 1));
  const signing = vi.spyOn(authenticity, "sign");
  try {
    expect(await f.start(runtime)).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
    expect(await runtime.receive(delivery)).toMatchObject({
      reason: "stopped-by-principal",
      admitted: true,
      outbound: [],
    });
    expect(await runtime.receive(refusal)).toMatchObject({
      reason: "stopped-by-principal",
      outbound: [],
    });
    expect(signing).not.toHaveBeenCalled();
  } finally {
    signing.mockRestore();
  }
  expect(Object.keys(f.store.load().outbox)).toHaveLength(0);
  expect(f.store.load().recordMessages[f.message(1).id]).toBeDefined();
  expect(f.ledger.entries().filter(({ record }) => record.type === "action-stopped")).toHaveLength(
    3,
  );
  const checks = f.trace.events().filter((e) => e.part === "outbound-gate" && e.kind === "check");
  expect(checks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ check: "mandate" }),
      expect.objectContaining({ check: "recipient" }),
      expect.objectContaining({ check: "disclosure" }),
      expect.objectContaining({ check: "data-terms" }),
      expect.objectContaining({
        check: "limits-approval",
        verdict: "fail",
        reason: "stopped-by-principal",
      }),
    ]),
  );
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      part: "principal",
      chat: expect.objectContaining({ text: expect.stringMatching(/stopped.*principal/i) }),
    }),
  );
});

it("stops a payment without calling its adapter", async () => {
  const f = await controlsFixture();
  const execute = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
  const runtime = await f.make({
    effects: [
      {
        id: "urn:adapter:fictional-bank",
        execute,
        reconcile: async () => ({
          conclusion: "not-executed" as const,
          reason: "nothing submitted",
        }),
      },
    ],
  });
  await runtime.stop(await f.instruction("stop", 1));
  const taskId = "urn:task:fictional-payment";
  const parameters = {
    payee: sender.party,
    account: "urn:account:fictional",
    amount: 25,
    currency: "GBP",
  };
  const result = await runtime.runTask({
    taskId,
    kind: "payment",
    plan: {
      key: "urn:effect:fictional-payment",
      adapter: "urn:adapter:fictional-bank",
      activityType: "urn:activity:payment",
      params: parameters,
      intent: {
        action: "pay",
        operation: operation.id,
        target: operation.id,
        conversation: taskId,
        recipient: sender.party,
        parameters,
      },
    },
  });
  expect(result.decisions).toContainEqual(
    expect.objectContaining({ outcome: "deny", reason: "stopped-by-principal" }),
  );
  expect(execute).not.toHaveBeenCalled();
});

it("persists stop, cancels a pending and unused grant, then permits a fresh approval after resume", async () => {
  const f = await controlsFixture(true, false);
  const dir = mkdtempSync(join(tmpdir(), "principal-stop-"));
  const path = join(dir, "state.nq");
  let store = new FileStateStore(path);
  try {
    let runtime = await f.make({ store });
    const first = required((await f.start(runtime)).pendingApproval);
    expect(first).toBeDefined();
    const approval = {
      type: "OwnerApproval" as const,
      id: "urn:approval:unused",
      issuer: principal.party,
      actor: principal.actor,
      actionDigest: first.actionDigest,
      conversation: first.intent.conversation,
      decision: "approve" as const,
      issuedAt: f.now().toISOString(),
      validUntil: "2026-11-13T10:00:00Z",
    };
    const old = await signApproval(f.receiver.ownerKey, approval);
    const state = store.load();
    state.approvals[first.actionDigest] = {
      id: approval.id,
      decision: approval.decision,
      jws: old,
      validUntil: approval.validUntil,
    };
    runtime.close();
    store = new FileStateStore(path);
    store.save(state);
    runtime = await f.make({ store });
    await runtime.stop(await f.instruction("stop", 1));
    expect(store.load().pending).toEqual({});
    expect(store.load().approvals).toEqual({});
    runtime.close();
    store = new FileStateStore(path);
    runtime = await f.make({ store });
    expect(await f.start(runtime)).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
    expect(runtime.undeliveredOutbound()).toEqual([]);
    await runtime.resume(await f.instruction("resume", 2));
    f.advance(1);
    const late = await f.cast.approval(
      principal.name,
      first.actionDigest,
      first.intent.conversation,
    );
    expect(await runtime.submitApproval(late)).toMatchObject({
      disposition: "rejected",
      outbound: [],
    });
    f.advance(1);
    const reparked = await runtime.sendMessage(first.intent.conversation, {
      kind: "invoke",
      body: { operation, input: {}, basis: { kind: "public" } },
      intent: first.intent,
    });
    const fresh = required(reparked.pendingApproval);
    expect(fresh.actionDigest).toBe(first.actionDigest);
    expect(await runtime.submitApproval(late)).toMatchObject({
      disposition: "rejected",
      outbound: [],
    });

    const refused = await runtime.submitApproval(old);
    // An approval issued before the stop is refused for the stop; caller and record agree (60-03-c).
    expect(refused).toMatchObject({
      disposition: "rejected",
      reason: "stopped-by-principal",
      outbound: [],
    });
    expect(refused.detail).toBeUndefined();
    expect(runtime.pendingApprovals()).toMatchObject([{ actionDigest: first.actionDigest }]);
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "approval-refused",
        id: approval.id,
        reason: "stopped-by-principal",
      }),
    );
    const signed = await f.cast.approval(
      principal.name,
      fresh.actionDigest,
      fresh.intent.conversation,
    );
    expect((await runtime.submitApproval(signed)).outbound).toHaveLength(1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("holds an already signed outbox entry and suppresses replayed replies until resume", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const incoming = await f.signed(1);
  const reply = required((await runtime.receive(incoming)).outbound[0]);
  expect(reply.kind).toBe("deliver");
  expect(runtime.undeliveredOutbound()).toHaveLength(1);
  const { wireDigest } = await import("../src/runtime/transmission.js");
  const request = {
    messageId: reply.id,
    binding: "fictional-provider",
    externalId: "fictional-delivery",
    wireDigest: wireDigest(reply.wire),
  };
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "fictional-1" }));
  await runtime.stop(await f.instruction("stop", 1));
  expect(runtime.undeliveredOutbound()).toEqual([]);
  expect(await runtime.receive(incoming)).toMatchObject({ disposition: "duplicate", outbound: [] });
  expect(await runtime.checkTransmission(request)).toMatchObject({
    status: "refused",
    reason: "stopped-by-principal",
  });
  expect(await runtime.transmit(request, { send })).toMatchObject({
    status: "refused",
    reason: "stopped-by-principal",
  });
  expect(send).not.toHaveBeenCalled();
  await runtime.resume(await f.instruction("resume", 2));
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  expect(await runtime.transmit(request, { send })).toMatchObject({ status: "sent" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("returns the recorded stop reason for an approval refused after a stop", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const pending = required((await f.start(runtime)).pendingApproval);
  expect(await runtime.stop(await f.instruction("stop", 1))).toMatchObject({
    disposition: "local",
  });
  const approval = await f.cast.approval(
    principal.name,
    pending.actionDigest,
    pending.intent.conversation,
  );
  expect(f.ledger.entries().some(({ record }) => record.type === "approval-refused")).toBe(false);
  expect(await runtime.submitApproval(approval)).toMatchObject({
    disposition: "rejected",
    reason: "stopped-by-principal",
    outbound: [],
  });
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "approval-refused", reason: "stopped-by-principal" }),
  );
});

it("accepts a slightly future stop and cuts off older approvals on the principal's clock", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const first = required((await f.start(runtime)).pendingApproval);
  f.advance(20_000);
  const old = await f.cast.approval(principal.name, first.actionDigest, first.intent.conversation);
  f.advance(10_000);
  const stop = await f.instruction("stop", 1);
  f.advance(-30_000);
  expect(await runtime.stop(stop)).toMatchObject({ disposition: "local" });
  await runtime.resume(await f.instruction("resume", 2));
  f.advance(60_000);
  const reparked = await runtime.sendMessage(first.intent.conversation, {
    kind: "invoke",
    body: { operation, input: {}, basis: { kind: "public" } },
    intent: first.intent,
  });
  const fresh = required(reparked.pendingApproval);
  expect(fresh.actionDigest).toBe(first.actionDigest);
  expect((await runtime.submitApproval(old)).reason).toBe("stopped-by-principal");
  expect(
    (
      await runtime.submitApproval(
        await f.cast.approval(principal.name, fresh.actionDigest, fresh.intent.conversation),
      )
    ).outbound,
  ).toHaveLength(1);
});

it("retains the fractional stop cutoff and accepts an approval issued 500 ns later", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const pending = required((await f.start(runtime)).pendingApproval);
  const fraction = (ns: string) => f.now().toISOString().replace(/Z$/, `${ns}Z`);
  const cutoff = fraction("000500");
  const after = fraction("001000");
  const validUntil = new Date(f.now().getTime() + 60_000).toISOString();
  const stop = await signPrincipalInstruction(f.receiver.ownerKey, {
    type: "PrincipalInstruction",
    action: "stop",
    sequence: 1,
    issuer: principal.party,
    actor: principal.actor,
    issuedAt: cutoff,
    validUntil,
  });
  expect((await runtime.stop(stop)).disposition).toBe("local");
  expect(f.store.load().principalControl?.stoppedAt).toBe(cutoff);
  f.advance(1);
  expect((await runtime.resume(await f.instruction("resume", 2))).disposition).toBe("local");
  expect(
    (
      await runtime.sendMessage(pending.intent.conversation, {
        kind: "invoke",
        body: { operation, input: {}, basis: { kind: "public" } },
        intent: pending.intent,
      })
    ).pendingApproval?.actionDigest,
  ).toBe(pending.actionDigest);

  const approval = (issuedAt: string) =>
    signApproval(f.receiver.ownerKey, {
      type: "OwnerApproval",
      id: "urn:approval:fractional-stop",
      issuer: principal.party,
      actor: principal.actor,
      decision: "approve",
      actionDigest: pending.actionDigest,
      conversation: pending.intent.conversation,
      issuedAt,
      validUntil,
    });
  expect((await runtime.submitApproval(await approval(cutoff))).reason).toBe(
    "stopped-by-principal",
  );
  expect((await runtime.submitApproval(await approval(after))).outbound).toHaveLength(1);
});

it("enforces the configured stop skew and rejects unsafe sequence numbers", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { principalInstructionClockSkewMs: 10_000 } });
  expect(
    (await runtime.stop(await f.instruction("stop", Number.MAX_SAFE_INTEGER + 1))).disposition,
  ).toBe("rejected");
  f.advance(10_000);
  const boundary = await f.instruction("stop", 1);
  f.advance(1);
  const tooFar = await f.instruction("stop", 1);
  f.advance(-10_001);
  expect((await runtime.stop(tooFar)).disposition).toBe("rejected");
  expect((await runtime.stop(boundary)).disposition).toBe("local");
});

it("clears trust holds and refuses a pre-stop trust decision for the same held message", async () => {
  const f = await controlsFixture();
  const purpose = "urn:purpose:fictional-catalogue";
  const runtime = await f.make({
    gates: {
      purposes: { [purpose]: [] },
      trust: { levels: ["own-list"], onUnknown: "ask-principal" },
    },
  });
  const { craftSigned } = await import("../src/scenarios/common.js");
  const message = f.message(1);
  const wire = await craftSigned(f.peer, { ...message, body: { ...message.body, purpose } });
  expect(await runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
  const [id, hold] = required(Object.entries(runtime.pendingTrustRequests())[0]);
  const sign = () => f.cast.approval(principal.name, hold.digest, hold.message.conversation);
  const old = await sign();
  f.advance(1);
  expect(await runtime.stop(await f.instruction("stop", 1))).toMatchObject({
    disposition: "local",
  });
  expect(f.store.load().trustHolds).toEqual({});
  expect(await runtime.resume(await f.instruction("resume", 2))).toMatchObject({
    disposition: "local",
  });
  f.advance(1);
  expect(await runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
  expect(runtime.pendingTrustRequests()[id]).toEqual(hold);
  expect(await runtime.submitTrustDecision(id, old)).toMatchObject({
    disposition: "rejected",
    reason: "stopped-by-principal",
    outbound: [],
  });
  expect(runtime.pendingTrustRequests()[id]).toEqual(hold);
  expect((await runtime.submitTrustDecision(id, await sign())).outbound).toHaveLength(1);
});

it("records the same stop reason returned for a pre-stop trust approval", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const id = "urn:approval:pre-stop-trust";
  const proof = await signApproval(f.receiver.ownerKey, {
    type: "OwnerApproval",
    id,
    issuer: principal.party,
    actor: principal.actor,
    actionDigest: "sha-256:pre-stop-trust",
    conversation: "urn:conversation:trust",
    decision: "approve",
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
  });
  f.advance(1);
  await runtime.stop(await f.instruction("stop", 1));
  f.advance(1);
  await runtime.resume(await f.instruction("resume", 2));
  expect(await runtime.submitTrustDecision("urn:hold:trust", proof)).toMatchObject({
    reason: "stopped-by-principal",
    outbound: [],
  });
  expect(f.ledger.entries()).toContainEqual(
    expect.objectContaining({
      record: expect.objectContaining({
        type: "approval-refused",
        id,
        reason: "stopped-by-principal",
      }),
    }),
  );
});

it("tells the principal's trace that a pre-stop trust approval is refused (sst-ans.112)", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const actionDigest = "sha-256:pre-stop-trust-sink";
  const proof = await signApproval(f.receiver.ownerKey, {
    type: "OwnerApproval",
    id: "urn:approval:pre-stop-trust-sink",
    issuer: principal.party,
    actor: principal.actor,
    actionDigest,
    conversation: "urn:conversation:trust",
    decision: "approve",
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
  });
  f.advance(1);
  await runtime.stop(await f.instruction("stop", 1));
  f.advance(1);
  await runtime.resume(await f.instruction("resume", 2));
  const isRefusal = (event: { part?: string; kind?: string; outcome?: string }) =>
    event.part === "principal" && event.kind === "record" && event.outcome === "refuse";
  expect(f.trace.events().filter(isRefusal)).toEqual([]);
  expect(await runtime.submitTrustDecision("urn:hold:trust", proof)).toMatchObject({
    reason: "stopped-by-principal",
  });
  expect(f.trace.events().filter(isRefusal)).toEqual([
    expect.objectContaining({
      part: "principal",
      kind: "record",
      outcome: "refuse",
      reason: "stopped-by-principal",
      actionDigest,
    }),
  ]);
});

it("binds the step in progress when a stop arrives behind a slow handler (sst-ans.59)", async () => {
  const f = await controlsFixture();
  let finish = () => {};
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let entered = () => {};
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const onInvoke = vi.fn(async (ctx: Parameters<typeof f.onInvoke>[0]) => {
    entered();
    await waiting;
    return f.onInvoke(ctx);
  });
  const runtime = await f.make({ handlers: [{ ...f.handler, onInvoke }] });
  const received = runtime.receive(await f.signed(1));
  await started;
  const signing = vi.spyOn(authenticity, "sign");
  try {
    const stopped = runtime.stop(await f.instruction("stop", 1));
    // The instruction is judged when it arrives, not when the slow handler lets it through.
    await new Promise((resolve) => setTimeout(resolve, 50));
    f.advance(2 * 3600_000);
    finish();
    expect(await received).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
    expect(await stopped).toMatchObject({ disposition: "local" });
    expect(signing).not.toHaveBeenCalled();
  } finally {
    signing.mockRestore();
  }
  expect(Object.keys(f.store.load().outbox)).toHaveLength(0);
  expect(runtime.principalControl()).toMatchObject({ stopped: true, sequence: 1 });
  await runtime.resume(await f.instruction("resume", 2));
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});

it("stops work in progress for a valid instruction only (sst-ans.59)", async () => {
  const f = await controlsFixture();
  let pause = pausePoint();
  const handler = {
    ...f.handler,
    onInvoke: async (ctx: Parameters<typeof f.onInvoke>[0]) => {
      await pause.here();
      return f.onInvoke(ctx);
    },
  };
  const runtime = await f.make({ handlers: [handler] });
  const stopDuring = async (i: number, key?: typeof f.peer.ownerKey) => {
    pause = pausePoint();
    const received = runtime.receive(await f.signed(i));
    let judged: boolean | undefined;
    const stopped = await pause.during(async () => {
      const result = runtime.stop(await f.instruction("stop", i, key));
      setTimeout(() => {
        judged = runtime.principalControl().stopped;
      }, 40);
      return result;
    });
    return { received: await received, stopped: await stopped(), judged };
  };
  // Both are judged while the handler still runs, and only the principal's own binds it.
  const refused = await stopDuring(1, f.peer.ownerKey);
  expect(refused.judged).toBe(false);
  expect(refused.received.outbound).toHaveLength(1);
  expect(refused.stopped).toMatchObject({ disposition: "rejected", reason: "not-authorised" });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  const valid = await stopDuring(2);
  expect(valid.judged).toBe(true);
  expect(valid.received).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
  expect(valid.stopped).toMatchObject({ disposition: "local" });
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

it("signs no protocol statement for another party while stopped (sst-ans.58)", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ sourceKey: f.receiver.ownerKey });
  const state = () => runtime.protocolStatement("joint.message", {}, "urn:purpose:fictional");
  expect((await state()).jws).toEqual(expect.any(String));
  await runtime.stop(await f.instruction("stop", 1));
  await expect(state()).rejects.toMatchObject({ reason: "stopped-by-principal" });
  await runtime.resume(await f.instruction("resume", 2));
  expect((await state()).jws).toEqual(expect.any(String));
});

it.each([
  ["signing", 0],
  ["the first mirror write", 1],
  ["the second mirror write", 2],
])("sends no reply when a stop arrives during %s (sst-ans.59)", async (_, flush) => {
  const f = await controlsFixture();
  const pause = pausePoint();
  let flushes = 0;
  const runtime = await f.make({
    gates: {
      sink: f.trace.sink("receiver"),
      ...(flush
        ? {
            recordMirror: {
              flush: async () => {
                if (++flushes === flush) await pause.here();
                return true;
              },
            },
          }
        : {}),
    },
  });
  const wire = await f.signed(1);
  const sign = authenticity.sign;
  const signing = vi.spyOn(authenticity, "sign").mockImplementation(async (...args) => {
    if (!flush) await pause.here();
    return sign(...args);
  });
  try {
    const received = runtime.receive(wire);
    const stopped = await pause.during(async () => runtime.stop(await f.instruction("stop", 1)));
    expect(await received).toMatchObject({
      reason: "stopped-by-principal",
      outbound: [],
    });
    expect(await stopped()).toMatchObject({ disposition: "local" });
  } finally {
    signing.mockRestore();
  }
  const saved = f.store.load();
  expect(saved.outbox).toEqual({});
  expect(saved.conversations["urn:conversation:catalogue:1"]?.phase).not.toBe("completed");
  expect(Object.values(saved.taskBudgets ?? {}).flatMap(({ actions }) => actions)).toEqual([]);
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows).not.toContainEqual(expect.objectContaining({ type: "message-out" }));
  expect(rows).toContainEqual(
    expect.objectContaining({ type: "message-release-aborted", reason: "stopped-by-principal" }),
  );
  expect(await runtime.auditRecord()).toMatchObject({ ok: true, judged: 0, unjudged: 0 });
  expect(gateRunProblems(f.trace.events())).toEqual([]);
  await runtime.resume(await f.instruction("resume", 2));
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});

it("lets a later resume clear a stop whose own record failed (sst-ans.59)", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const append = vi.spyOn(f.ledger, "append").mockImplementationOnce(() => {
    throw new Error("Fictional append failure");
  });
  await expect(runtime.stop(await f.instruction("stop", 1))).rejects.toThrow("Fictional append");
  append.mockRestore();
  // The principal's stop holds even though it could not be recorded.
  expect(runtime.principalControl()).toMatchObject({ stopped: true });
  expect((await f.start(runtime)).outbound).toEqual([]);
  expect(await runtime.resume(await f.instruction("resume", 2))).toMatchObject({
    disposition: "local",
  });
  expect(runtime.principalControl()).toMatchObject({ stopped: false, sequence: 2 });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});

/** Refuse the ledger's next append, once. */
function failNextAppend(ledger: MemoryLedger) {
  return vi.spyOn(ledger, "append").mockImplementationOnce(() => {
    throw new Error("Fictional append failure");
  });
}

/** How often the record shows each instruction applied, as "stop 5". */
const applied = (ledger: MemoryLedger) =>
  ledger
    .entries()
    .map(({ record }) => record)
    .filter((row) => row.type === "principal-instruction" && row.outcome === "applied")
    .map((row) => `${row.action} ${row.sequence}`);

it("keeps a stop whose own record failed against an older resume and a restart (sst-ans.59)", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  failNextAppend(f.ledger);
  await expect(runtime.stop(await f.instruction("stop", 5))).rejects.toThrow("Fictional append");
  expect(await runtime.resume(await f.instruction("resume", 3))).toMatchObject({
    disposition: "rejected",
    reason: "not-authorised",
  });
  expect(f.store.load().principalControl).toMatchObject({ stopped: true, sequence: 5 });
  const reopened = await f.make();
  expect(reopened.principalControl()).toMatchObject({ stopped: true, sequence: 5 });
  expect(await reopened.resume(await f.instruction("resume", 5))).toMatchObject({
    disposition: "rejected",
  });
  expect((await f.start(reopened)).outbound).toEqual([]);
  await reopened.resume(await f.instruction("resume", 6));
  expect((await f.start(reopened)).outbound).toHaveLength(1);
  expect(applied(f.ledger)).toEqual(["stop 5", "resume 6"]);
});

it("completes a repeated stop whose first record failed, and refuses the next copy (sst-ans.59)", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const stop = await f.instruction("stop", 5);
  failNextAppend(f.ledger);
  const [first, second, third] = await Promise.allSettled([
    runtime.stop(stop),
    runtime.stop(stop),
    runtime.stop(stop),
  ]);
  expect(first).toMatchObject({ status: "rejected" });
  expect(second).toMatchObject({ value: { disposition: "local" } });
  expect(third).toMatchObject({ value: { disposition: "rejected" } });
  expect(runtime.principalControl()).toMatchObject({ stopped: true, sequence: 5 });
  expect(await runtime.auditRecord()).toMatchObject({ ok: true });
  expect(applied(f.ledger)).toEqual(["stop 5"]);
});

it.each([
  ["its record is refused", "append", false],
  ["its record is refused", "append", true],
  ["its last save fails", "save", false],
  ["its last save fails", "save", true],
] as const)("records a stop once when %s (%s, restart: %s) and it is given again (sst-ans.59)", async (_, failing, restart) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const stop = await f.instruction("stop", 5);
  if (failing === "append") {
    const append = f.ledger.append.bind(f.ledger);
    vi.spyOn(f.ledger, "append").mockImplementation((record, ...rest) => {
      if (record.type === "principal-instruction") throw new Error("Fictional failure");
      return append(record, ...rest);
    });
  } else {
    const save = f.store.save.bind(f.store);
    let saves = 0;
    vi.spyOn(f.store, "save").mockImplementation((state) => {
      if (++saves === 2) throw new Error("Fictional failure");
      return save(state);
    });
  }
  await expect(runtime.stop(stop)).rejects.toThrow("Fictional failure");
  vi.restoreAllMocks();
  const later = restart ? await f.make() : runtime;
  expect(await later.stop(stop)).toMatchObject({ disposition: "local" });
  expect(await later.stop(stop)).toMatchObject({ disposition: "rejected" });
  expect(applied(f.ledger)).toEqual(["stop 5"]);
  expect(await later.resume(await f.instruction("resume", 6))).toMatchObject({
    disposition: "local",
  });
  expect(applied(f.ledger)).toEqual(["stop 5", "resume 6"]);
  expect((await f.start(later)).outbound).toHaveLength(1);
});

it("keeps an agent stopped when its resume cannot be recorded or saved", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  await runtime.stop(await f.instruction("stop", 1));
  const resume = await f.instruction("resume", 2);
  const append = f.ledger.append.bind(f.ledger);
  const appending = vi.spyOn(f.ledger, "append").mockImplementation((record, ...rest) => {
    if (record.type === "principal-instruction") throw new Error("Fictional append failure");
    return append(record, ...rest);
  });
  await expect(runtime.resume(resume)).rejects.toThrow("Fictional append");
  appending.mockRestore();
  expect(runtime.principalControl()).toMatchObject({ stopped: true, sequence: 1 });
  vi.spyOn(f.store, "save").mockImplementationOnce(() => {
    throw new Error("Fictional save failure");
  });
  await expect(runtime.resume(resume)).rejects.toThrow("Fictional save");
  expect(runtime.principalControl()).toMatchObject({ stopped: true, sequence: 1 });
  expect((await f.start(runtime)).outbound).toEqual([]);
  expect(await runtime.resume(resume)).toMatchObject({ disposition: "local" });
  expect(applied(f.ledger)).toEqual(["stop 1", "resume 2"]);
});

it.each([
  ["a resume", false],
  ["a restart and a resume", true],
])("cancels approvals of a stop whose record failed on %s (sst-ans.59)", async (_, restart) => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const held = await runtime.receive(await f.signed(1));
  const pending = required(held.pendingApproval);
  const approve = (id: string) =>
    signApproval(f.receiver.ownerKey, {
      id,
      type: "OwnerApproval",
      issuer: principal.party,
      actor: principal.actor,
      actionDigest: pending.actionDigest,
      conversation: pending.intent.conversation,
      decision: "approve",
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600_000).toISOString(),
    });
  const old = await approve("urn:approval:fictional:old");
  f.advance(1000);
  // A policy writes the question's ending before recording the instruction.
  const append = f.ledger.append.bind(f.ledger);
  const writes = vi.spyOn(f.ledger, "append").mockImplementation((row, ...args) => {
    if (row.type === "principal-instruction") {
      writes.mockRestore();
      throw new Error("Fictional append failure");
    }
    return append(row, ...args);
  });
  await expect(runtime.stop(await f.instruction("stop", 1))).rejects.toThrow("Fictional append");
  f.advance(1000);
  const later = restart ? await f.make() : runtime;
  await later.resume(await f.instruction("resume", 2));
  expect(f.store.load().pending).toEqual({});
  expect((await later.submitApproval(old)).outbound).toEqual([]);
  expect(f.store.load().outbox).toEqual({});
});

it("announces each instruction in the order of the queue", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const resume = await f.instruction("resume", 2);
  const stop = await f.instruction("stop", 1);
  const turn = pausePoint();
  const busy = runtime["exclusive"](() => turn.here());
  const both = await turn.during(async () => {
    const results = Promise.all([runtime.resume(resume), runtime.stop(stop)]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runtime["waitingStops"].size).toBe(1);
    return results;
  });
  await busy;
  const results = await both();
  expect(results.map(({ disposition }) => disposition)).toEqual(["local", "rejected"]);
  expect(applied(f.ledger)).toEqual(["resume 2"]);
  expect(f.trace.events().filter((event) => event.kind === "principal-instruction")).toHaveLength(
    1,
  );
  expect(runtime.principalControl()).toMatchObject({ stopped: false, sequence: 2 });
});

it("applies a stop when its turn comes, also to a question that ends meanwhile", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make({ recordPolicy: { period: "P30D" } });
  expect((await f.start(runtime)).pendingApproval).toBeDefined();
  const stop = await f.instruction("stop", 1);
  const turn = pausePoint();
  const busy = runtime["exclusive"](() => turn.here());
  const stopped = await turn.during(async () => {
    const result = runtime.stop(stop);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runtime["waitingStops"].size).toBe(1);
    f.advance(30 * 86_400_000);
    return result;
  });
  await busy;
  expect(await stopped()).toMatchObject({ disposition: "local" });
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter(({ type }) => type === "question-dropped")).toMatchObject([
    { reason: "expired" },
  ]);
  expect(rows.filter(({ type }) => type === "principal-instruction")).toMatchObject([
    { action: "stop", at: f.now().toISOString() },
  ]);
});

it.each([
  ["stop", false],
  ["stop", true],
  ["resume", false],
  ["resume", true],
] as const)("dates a stop that a later %s finishes from that instruction (saved time: %s)", async (by, saved) => {
  const f = await controlsFixture(true, false);
  const make = () => f.make({ recordPolicy: { period: "P30D" } });
  const runtime = await make();
  expect((await f.start(runtime)).pendingApproval).toBeDefined();
  f.advance(30 * 86_400_000 - 60_000);
  const arrived = f.now().toISOString();
  const stop = await f.instruction("stop", 1);
  // Only the save before the stop is finished is kept.
  vi.spyOn(
    runtime as unknown as { cancelApprovals(): void },
    "cancelApprovals",
  ).mockImplementationOnce(() => {
    throw new Error("Fictional failure");
  });
  await expect(runtime.stop(stop)).rejects.toThrow("Fictional failure");
  vi.restoreAllMocks();
  if (saved) {
    // An earlier version saved the time also without trust roots.
    const state = f.store.load();
    const key = "_unfinishedStop";
    state.domain[key] = { ...(state.domain[key] as object), at: arrived };
    f.store.save(state);
  }
  f.advance(60_000);
  const reopened = await make();
  const result =
    by === "stop"
      ? await reopened.stop(stop)
      : await reopened.resume(await f.instruction("resume", 2));
  expect(result).toMatchObject({ disposition: "local" });
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter(({ type }) => type === "question-dropped")).toMatchObject([
    { reason: "expired" },
  ]);
  expect(
    rows.filter(({ type, action }) => type === "principal-instruction" && action === "stop"),
  ).toMatchObject([{ at: f.now().toISOString() }]);
});

it("ends a question by the time of the sweep, and dates the stop from its instruction", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make({ recordPolicy: { period: "P30D" } });
  expect((await f.start(runtime)).pendingApproval).toBeDefined();
  f.advance(30 * 86_400_000 - 60_000);
  const turn = f.now().toISOString();
  const stop = await f.instruction("stop", 1);
  const save = f.store.save.bind(f.store);
  const markers: unknown[] = [];
  vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    const marker = state.domain._unfinishedStop;
    if (!marker) return;
    markers.push(structuredClone(marker));
    f.advance(60_000);
  });
  expect(await runtime.stop(stop)).toMatchObject({ disposition: "local" });
  vi.restoreAllMocks();
  expect(markers).toHaveLength(1);
  expect(markers[0]).not.toHaveProperty("at");
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter(({ type }) => type === "question-dropped")).toMatchObject([
    { reason: "expired" },
  ]);
  expect(rows.filter(({ type }) => type === "principal-instruction")).toMatchObject([
    { outcome: "applied", at: turn },
  ]);
});
