// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { base64url, decodeJwt } from "jose";
import { expect, it, vi } from "vitest";
import {
  digestOf,
  generateSigningKey,
  mandateOf,
  type OwnerApproval,
  signApproval,
  signMandate,
} from "../src/host.js";
import {
  CONFIG_ED25519,
  CONFIG_ENTRY_EMAIL,
  CONFIGURATION_STEP_DOWN,
} from "../src/profile/configurations.js";
import { craftSigned } from "../src/scenarios/common.js";
import { paymentFixture } from "./helpers/payment.js";
import { controlsFixture, operation, principal, required } from "./helpers/runtime-controls.js";

it("checks an owner approval against the pending action without recording or consuming it", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const held = await f.start(runtime);
  const pending = required(held.pendingApproval);
  const draft: OwnerApproval = {
    type: "OwnerApproval",
    id: "urn:approval:preflight",
    issuer: principal.party,
    actor: principal.actor,
    conversation: pending.intent.conversation,
    actionDigest: pending.actionDigest,
    decision: "approve",
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
  };
  const sign = (changes: Partial<OwnerApproval> = {}) =>
    signApproval(f.receiver.ownerKey, { ...draft, ...changes });
  const genuine = await sign();
  const [header, , signature] = genuine.split(".");
  const altered = `${header}.${base64url.encode(JSON.stringify({ ...draft, note: "changed" }))}.${signature}`;
  const { key: foreign } = await generateSigningKey(f.receiver.ownerKey.alg);
  const forged = await signApproval({ ...foreign, kid: f.receiver.ownerKey.kid }, draft);

  const state = f.store.load();
  const facts = structuredClone(runtime.admittedStatements());
  const records = structuredClone(f.ledger.entries());
  const events = structuredClone(f.trace.events());
  const save = vi.spyOn(f.store, "save");
  try {
    const invalid = {
      forged,
      altered,
      "different actor": await sign({ actor: f.peer.identity.actor }),
      "different action": await sign({ actionDigest: `sha-256:${"0".repeat(64)}` }),
      "different conversation": await sign({ conversation: "urn:conversation:other" }),
      "future issuance": await sign({ issuedAt: new Date(f.now().getTime() + 1).toISOString() }),
      "expired approval": await sign({
        issuedAt: new Date(f.now().getTime() - 60_000).toISOString(),
        validUntil: f.now().toISOString(),
      }),
    };
    for (const [label, jws] of Object.entries(invalid)) {
      expect(await runtime.preflightApproval(jws), label).toEqual({
        ok: false,
        reason: "approval-denied",
      });
    }
    expect(await runtime.preflightApproval(genuine)).toEqual({ ok: true });
    expect(await runtime.preflightApproval(genuine)).toEqual({ ok: true });
    expect(save).not.toHaveBeenCalled();
    expect(f.store.load()).toEqual(state);
    expect(runtime.admittedStatements()).toEqual(facts);
    expect(f.ledger.entries()).toEqual(records);
    expect(f.trace.events()).toEqual(events);
    expect(runtime.pendingApprovals()).toEqual([{ ...pending, conversation: draft.conversation }]);
  } finally {
    save.mockRestore();
  }

  expect((await runtime.submitApproval(genuine)).outbound).toHaveLength(1);
  expect(await runtime.preflightApproval(genuine)).toEqual({
    ok: false,
    reason: "approval-denied",
  });
});

it("refuses a consumed approval ID with a valid signature for a still-pending action", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const usedId = "urn:approval:used";
  const sign = (pending: { actionDigest: string; intent: { conversation: string } }, id: string) =>
    signApproval(f.receiver.ownerKey, {
      type: "OwnerApproval",
      id,
      issuer: principal.party,
      actor: principal.actor,
      conversation: pending.intent.conversation,
      actionDigest: pending.actionDigest,
      decision: "approve",
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
    });
  const first = required((await f.start(runtime)).pendingApproval);
  expect(
    await runtime.submitApproval(await sign(first, usedId), { consumeOnly: true }),
  ).toMatchObject({ disposition: "local", reason: "execution-failed" });
  expect(f.store.load().usedApprovals[usedId]).toBe(true);

  const next = required((await f.start(runtime)).pendingApproval);
  expect(await runtime.preflightApproval(await sign(next, "urn:approval:fresh"))).toEqual({
    ok: true,
  });
  expect(await runtime.preflightApproval(await sign(next, usedId))).toEqual({
    ok: false,
    reason: "approval-denied",
  });
});

it("persists a failed signature verification before accessing evidence", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const { actionDigest, intent } = required((await f.start(runtime)).pendingApproval);
  const genuine = await f.cast.approval(principal.name, actionDigest, intent.conversation);
  const [header, payload, signature] = genuine.split(".");
  const alteredBytes = base64url.decode(required(signature));
  alteredBytes[0] = required(alteredBytes[0]) ^ 1;
  const forged = `${header}.${payload}.${base64url.encode(alteredBytes)}`;
  const before = f.ledger.head();
  const readEvidence = vi.fn(() => {
    throw new Error("Evidence must not be read for a bad signature");
  });

  expect(
    await runtime.submitApproval(forged, {
      get evidence() {
        return readEvidence();
      },
    }),
  ).toMatchObject({ disposition: "rejected", reason: "approval-denied", outbound: [] });
  expect(readEvidence).not.toHaveBeenCalled();
  expect(f.ledger.entries().slice(before.seq)).toEqual([
    expect.objectContaining({
      record: expect.objectContaining({ type: "verification", outcome: "invalid" }),
    }),
  ]);
  expect(f.store.load().ledgerAuditHead).toEqual(f.ledger.head());
});

it("preflights the principal's stop without recording a refusal", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const { actionDigest, intent } = required((await f.start(runtime)).pendingApproval);
  const approval = await f.cast.approval(principal.name, actionDigest, intent.conversation);
  expect(await runtime.stop(await f.instruction("stop", 1))).toMatchObject({
    disposition: "local",
  });
  const ledger = f.ledger.head();
  const state = f.store.snapshot();
  const trace = f.trace.events().length;

  expect(await runtime.preflightApproval(approval)).toEqual({
    ok: false,
    reason: "stopped-by-principal",
  });
  expect(f.ledger.head()).toEqual(ledger);
  expect(f.store.snapshot()).toBe(state);
  expect(f.trace.events()).toHaveLength(trace);
});

it("preflights an expired challenge without closing it", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const { actionDigest, intent } = required((await f.start(runtime)).pendingApproval);
  const conversation = intent.conversation;
  const approval = await f.cast.approval(principal.name, actionDigest, conversation);
  const saved = f.store.load();
  const expiresAt = new Date(f.now().getTime() + 1_000).toISOString();
  saved.conversations[conversation] = {
    ...required(saved.conversations[conversation]),
    phase: "challenged",
    challenge: {
      id: "urn:challenge:preflight",
      nonce: "urn:nonce:preflight",
      expiresAt,
      by: "peer",
      requestDigest: actionDigest,
    },
  };
  f.store.save(saved);
  const restored = await f.make();
  expect(await restored.preflightApproval(approval)).toEqual({ ok: true });
  const ledger = f.ledger.head();
  const state = f.store.snapshot();
  f.advance(1_000);

  expect(await restored.preflightApproval(approval)).toEqual({ ok: false, reason: "expired" });
  expect(restored.conversation(conversation)?.phase).toBe("challenged");
  expect(restored.pendingApprovals()).toHaveLength(1);
  expect(f.ledger.head()).toEqual(ledger);
  expect(f.store.snapshot()).toBe(state);
});

it.each([
  "live",
  "expired",
  "terminal conversation",
  "other conversation",
  "inbound history",
])("preflights a configuration hold (%s)", async (condition) => {
  const f = await controlsFixture();
  const mandate = mandateOf(
    "preflight",
    [{ type: "permission", action: "use", target: operation.id }],
    [{ type: "permission", action: "use", target: CONFIGURATION_STEP_DOWN }],
  )({
    owner: principal.party,
    actor: principal.actor,
    validFrom: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 2 * 3_600_000).toISOString(),
  });
  const mandateJws = await signMandate(f.receiver.ownerKey, mandate);
  const make = () => f.make({ accepted: [CONFIG_ED25519, CONFIG_ENTRY_EMAIL], mandateJws });
  const runtime = await make();
  const opening = f.message(0);
  expect(await runtime.receive(await f.signed(0))).toMatchObject({ admitted: true });
  const message = { ...f.message(1), configuration: CONFIG_ENTRY_EMAIL };
  const { conversation } = message;
  const held = await runtime.receive(await craftSigned(f.peer, message));
  expect(held).toMatchObject({ disposition: "pending-approval", conversation, outbound: [] });
  const { actionDigest } = required(held.pendingApproval);
  expect(runtime.conversation(conversation)).toBeUndefined();
  runtime.close();
  if (condition === "terminal conversation" || condition === "inbound history") {
    const saved = f.store.load();
    const conv = required(saved.conversations[opening.conversation]);
    saved.conversations[conversation] = {
      ...conv,
      id: conversation,
      configuration: message.configuration,
      phase: condition === "terminal conversation" ? "refused" : conv.phase,
      history:
        condition === "terminal conversation"
          ? []
          : [{ direction: "in", id: message.id, kind: "invoke", phaseAfter: conv.phase }],
    };
    f.store.save(saved);
  }
  if (condition === "expired") f.advance(Date.parse(message.expiresAt) - f.now().getTime());
  const restored = await make();
  const approval = await f.cast.approval(
    principal.name,
    actionDigest,
    condition === "other conversation" ? "urn:conversation:other" : conversation,
  );
  const ledger = f.ledger.head();
  const state = f.store.snapshot();
  const before = f.store.load();

  expect(await restored.preflightApproval(approval)).toEqual(
    condition === "live" ? { ok: true } : { ok: false, reason: "approval-denied" },
  );
  expect(f.ledger.head()).toEqual(ledger);
  expect(f.store.snapshot()).toBe(state);
  if (condition === "live") {
    expect(await restored.submitApproval(approval)).toMatchObject({
      admitted: true,
      conversation,
      messageId: message.id,
    });
    expect(restored.pendingApprovals()).toEqual([]);
    const { id } = decodeJwt<OwnerApproval>(approval);
    expect(f.store.load().usedApprovals[id]).toBe(true);
    expect(
      f.ledger
        .entries()
        .filter(({ record }) => record.type === "approval-consumed" && record.id === id),
    ).toEqual([
      expect.objectContaining({
        record: expect.objectContaining({
          actionDigest,
          actionId: expect.any(String),
          configuration: expect.any(String),
        }),
      }),
    ]);
  } else {
    expect(await restored.submitApproval(approval)).toMatchObject({
      disposition: "rejected",
      reason: "approval-denied",
      outbound: [],
    });
    // An expired question under a record policy ends on submission, as on a sweep.
    expect(f.ledger.entries().at(-1)?.record).toMatchObject({ type: "approval-refused" });
    const ledgerAuditHead = f.ledger.head();
    if (condition === "expired" && restored.description().recordPolicy) {
      expect(restored.pendingApprovals()).toEqual([]);
      expect(f.store.load().usedApprovals[decodeJwt<OwnerApproval>(approval).id]).toBe(true);
      expect(f.ledger.entries().filter(({ record }) => record.type === "approval")).toEqual([
        expect.objectContaining({
          record: expect.objectContaining({ decision: "timeout", actionDigest }),
        }),
      ]);
    } else {
      expect(f.store.load()).toEqual({ ...before, ledgerAuditHead });
    }
  }
});

it("preflights the exact payment terms, order and task budget shown in the ask", async () => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"], { maxStepsPerTask: 1 });
  const held = await f.pay(f.rt, "preflight", 600);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  expect(held.pendingApproval).toBe(actionDigest);
  const scope = required(f.rt.paymentApprovalBinding(actionDigest));
  const sign = (payment: typeof scope) =>
    f.cast.approval("payer", actionDigest, conversation, "approve", "", payment);
  const state = f.store.snapshot();
  for (const payment of [
    { ...scope, termsDigest: digestOf("other terms") },
    { ...scope, orderDigest: digestOf("other order") },
    { ...scope, taskBudget: { ...required(scope.taskBudget), task: "urn:task:other" } },
  ]) {
    expect(await f.rt.preflightApproval(await sign(payment))).toEqual({
      ok: false,
      reason: "approval-denied",
    });
  }
  expect(await f.rt.preflightApproval(await sign(scope))).toEqual({ ok: true });
  expect(f.effects()).toBe(0);
  expect(f.store.snapshot()).toBe(state);
});
