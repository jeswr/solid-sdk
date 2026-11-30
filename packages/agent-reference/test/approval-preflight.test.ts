// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { base64url } from "jose";
import { expect, it, vi } from "vitest";
import { generateSigningKey, type OwnerApproval, signApproval } from "../src/host.js";
import { controlsFixture, principal, required } from "./helpers/runtime-controls.js";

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
