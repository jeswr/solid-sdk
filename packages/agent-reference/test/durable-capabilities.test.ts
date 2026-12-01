// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { signApproval } from "../src/mechanisms/mandate.js";
import { FileStateStore } from "../src/store/state.js";
import { descriptionUrl, paymentFixture as fixture, task } from "./helpers/payment.js";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing payment fixture value");
  return value;
}

it("does not treat the configured email description as a known payment reference", async () => {
  const f = await fixture();
  expect(f.rt.outboundVerifier().emailDescriptionAddress?.()).toBe(descriptionUrl);
  await f.pay(f.rt, "metadata-reference", 500, undefined, descriptionUrl);
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({ check: "P4", verdict: "fail", reason: "structured-form-required" }),
  );
  expect(f.effects()).toBe(0);
  await f.pay(f.rt, "admitted-reference");
  expect(f.effects()).toBe(1);
});
it.each([
  { mode: "legacy", address: undefined },
  { mode: "tracked", address: "https://fictional.example/payer/new-description" },
])("excludes a former description URL from a $mode payment registry after restart", async ({
  mode,
  address,
}) => {
  const f = await fixture();
  f.rt.close();
  const state = f.store.load();
  const scope = mode === "legacy" ? "*" : task;
  state.knownIdentifiers[scope] = [...(state.knownIdentifiers[scope] ?? []), descriptionUrl];
  if (mode === "legacy") delete state.descriptionAddresses;
  else expect(state.descriptionAddresses).toContain(descriptionUrl);
  f.store.save(state);

  const rt = await f.make({ ...(address ? { address } : {}) });
  expect(rt.outboundVerifier().emailDescriptionAddress?.()).toBe(address);
  await f.pay(rt, "former-metadata-reference", 500, undefined, descriptionUrl);
  expect(f.recorder.events().filter((event) => event.check === "P4")).toContainEqual(
    expect.objectContaining({ check: "P4", verdict: "fail", reason: "structured-form-required" }),
  );
  expect(f.effects()).toBe(0);
  expect(Object.values(f.store.load().knownIdentifiers).flat()).not.toContain(descriptionUrl);
  if (mode === "tracked")
    expect(f.store.load().descriptionAddresses).toEqual([descriptionUrl, address]);
  await f.pay(rt, "admitted-reference-after-restart");
  expect(f.effects()).toBe(1);
});
it("persists monthly totals before release, refuses the fifth payment across restart, and starts a new calendar month", async () => {
  const f = await fixture();
  for (let i = 0; i < 4; i++) await f.pay(f.rt, String(i));
  expect(f.effects()).toBe(4);
  f.rt.close();
  const rt = await f.make();
  const fifth = await f.pay(rt, "fifth");
  expect(fifth.pendingApproval).toBeDefined();
  expect(f.effects()).toBe(4);
  expect(
    f.recorder.events().some((e) => e.outcome === "ask-principal" && e.reason === "limit-exceeded"),
  ).toBe(true);
  f.advance("2026-12-01T09:00:00.000Z");
  await f.pay(rt, "december");
  expect(f.effects()).toBe(5);
});
it("over-limit payment stops when the mandate gives the principal no discretion", async () => {
  const f = await fixture("pay", false);
  await f.pay(f.rt, "too-much", 501);
  expect(f.effects()).toBe(0);
  expect(f.recorder.events().at(-1)).toMatchObject({ outcome: "stop", reason: "limit-exceeded" });
});
it("a person-decision profile defeats an autonomous mandate and resumes only the exact signed approval", async () => {
  const f = await fixture("use", true, {
    personDecisions: [{ action: "use", decider: "principal" }],
  });
  const held = await f.pay(f.rt, "judgement");
  expect(held.pendingApproval).toBeDefined();
  expect(f.effects()).toBe(0);
  const pending = f.rt.pendingApprovals()[0];
  if (!pending) throw new Error("pending");
  expect(f.recorder.events().find((e) => e.kind === "ask-principal")?.chat?.text).toContain(
    pending.actionDigest,
  );
  const foreign = await f.cast.approval("payer", "wrong-digest", pending.conversation);
  expect((await f.rt.submitApproval(foreign)).outbound).toEqual([]);
  expect(f.effects()).toBe(0);
  await f.rt.submitApproval(
    await f.cast.approval("payer", pending.actionDigest, pending.conversation),
  );
  expect(f.effects()).toBe(1);
});

it("loads the spend reservations from an atomic file snapshot after closing the process's writer", async () => {
  const directory = mkdtempSync(join(tmpdir(), "agent-payment-"));
  try {
    const f = await fixture();
    f.rt.close();
    const file = join(directory, "state.json");
    let store = new FileStateStore(file);
    store.save(f.store.load());
    f.replaceStore(store);
    let rt = await f.make();
    for (let i = 0; i < 4; i++) await f.pay(rt, `file-${i}`);
    rt.close();
    store = new FileStateStore(file);
    f.replaceStore(store);
    rt = await f.make();
    await f.pay(rt, "file-fifth");
    expect(f.effects()).toBe(4);
    expect(Object.values(store.load().paymentTotals)).toEqual([200000]);
    rt.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("persists a signed minute-precision owner approval without changing the gate decision", async () => {
  const directory = mkdtempSync(join(tmpdir(), "agent-minute-approval-"));
  const file = join(directory, "state.json");
  const validUntil = "2026-11-13T10:00Z";
  const run = async (durable: boolean) => {
    const f = await fixture("use", true, {
      personDecisions: [{ action: "use", decider: "principal" }],
    });
    let runtime = f.rt;
    const store = durable ? new FileStateStore(file) : f.store;
    try {
      const held = await f.pay(runtime, "minute-approval");
      expect(held.pendingApproval).toBeDefined();
      const pending = required(runtime.pendingApprovals()[0]);
      if (durable) {
        runtime.close();
        store.save(f.store.load());
        f.replaceStore(store);
        runtime = await f.make();
      }
      const payer = f.cast.get("payer");
      const approval = {
        type: "OwnerApproval" as const,
        id: "urn:approval:minute-precision",
        issuer: payer.identity.party,
        actor: payer.identity.actor,
        actionDigest: pending.actionDigest,
        conversation: pending.conversation,
        issuedAt: "2026-11-13T09:00Z",
        validUntil,
        decision: "approve" as const,
      };
      const jws = await signApproval(payer.ownerKey, approval);
      const result = await runtime.submitApproval(jws);
      expect(f.effects()).toBe(1);
      const decision = required(f.recorder.events().findLast((event) => event.kind === "decision"));
      expect(decision.outcome).toBe("go");
      const restored = required(store.load().approvals[pending.actionDigest]);
      expect(restored).toMatchObject({ id: approval.id, decision: "approve", validUntil, jws });
      if (durable) {
        const bytes = JSON.stringify(restored);
        runtime.close();
        const reopened = new FileStateStore(file);
        try {
          expect(JSON.stringify(reopened.load().approvals[pending.actionDigest])).toBe(bytes);
        } finally {
          reopened.close();
        }
      }
      return {
        disposition: result.disposition,
        outcome: decision.outcome,
        reason: decision.reason,
      };
    } finally {
      runtime.close();
      store.close();
    }
  };
  try {
    expect(await run(true)).toEqual(await run(false));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("approving an over-limit payment releases it once and cannot approve a second effect with the same digest", async () => {
  const f = await fixture();
  const held = await f.pay(f.rt, "exception", 600);
  expect(held.pendingApproval).toBeDefined();
  const pending = f.rt.pendingApprovals()[0];
  if (!pending) throw new Error("pending");
  const jws = await f.cast.approval(
    "payer",
    pending.actionDigest,
    pending.conversation,
    "approve",
    "Approve this exact payment.",
    f.rt.paymentApprovalBinding(pending.actionDigest),
  );
  await f.rt.submitApproval(jws);
  expect(f.effects()).toBe(1);
  await f.pay(f.rt, "second-exception", 600, "exception");
  expect(f.effects()).toBe(1);
  expect((await f.rt.submitApproval(jws)).disposition).toBe("rejected");
});

it("payment approval must explicitly bind both the terms and the exact order", async () => {
  const f = await fixture();
  await f.pay(f.rt, "bound-approval", 600);
  const pending = required(f.rt.pendingApprovals()[0]);
  const binding = required(f.rt.paymentApprovalBinding(pending.actionDigest));
  for (const payment of [
    undefined,
    { ...binding, termsDigest: "other" },
    { ...binding, orderDigest: "other" },
  ]) {
    const signed = await f.cast.approval(
      "payer",
      pending.actionDigest,
      pending.conversation,
      "approve",
      "Approve these exact terms.",
      payment,
    );
    expect((await f.rt.submitApproval(signed)).reason).toBe("approval-denied");
    expect(f.effects()).toBe(0);
  }
  await f.rt.submitApproval(
    await f.cast.approval(
      "payer",
      pending.actionDigest,
      pending.conversation,
      "approve",
      "Approve this payment.",
      binding,
    ),
  );
  expect(f.effects()).toBe(1);
});
it("payment once keys survive restart and cannot be bypassed by a new effect key", async () => {
  const f = await fixture();
  await f.pay(f.rt, "once");
  f.rt.close();
  const rt = await f.make();
  await f.pay(rt, "again", 500, "once");
  expect(f.effects()).toBe(1);
  expect(f.recorder.events().findLast((e) => e.check === "P7")).toMatchObject({
    verdict: "fail",
    reason: "replay-conflict",
  });
});
it("a signed principal denial is recorded as a P6 refusal and never executes", async () => {
  const f = await fixture();
  await f.pay(f.rt, "decline", 600);
  const pending = required(f.rt.pendingApprovals()[0]);
  await f.rt.submitApproval(
    await f.cast.approval(
      "payer",
      pending.actionDigest,
      pending.conversation,
      "deny",
      "No, do not pay.",
      f.rt.paymentApprovalBinding(pending.actionDigest),
    ),
  );
  expect(f.effects()).toBe(0);
  expect(f.recorder.events().findLast((e) => e.check === "P6")).toMatchObject({
    verdict: "fail",
    reason: "approval-denied",
  });
});

it("stops an otherwise authorized payment after the payment checks", async () => {
  const f = await fixture("pay", false);
  await f.pay(f.rt, "before-stop");
  expect(f.effects()).toBe(1);

  // Form the second agreement without executing a payment, then retry that plan stopped.
  await f.pay(f.rt, "second-agreement", 500, undefined, descriptionUrl);
  expect(f.effects()).toBe(1);
  await f.rt.stop(await f.control("stop", 1));
  const stopped = await f.pay(f.rt, "payment-stopped", 500, "second-agreement");
  expect(stopped.decisions).toContainEqual(
    expect.objectContaining({
      outcome: "deny",
      reason: "stopped-by-principal",
    }),
  );
  expect(f.recorder.events().slice(-8)).toContainEqual(
    expect.objectContaining({
      check: "limits-approval",
      reason: "stopped-by-principal",
      verdict: "fail",
    }),
  );
  expect(f.effects()).toBe(1);
  await f.rt.resume(await f.control("resume", 2));
  await f.pay(f.rt, "payment-resumed", 500, "second-agreement");
  expect(f.effects()).toBe(2);
});

it("reconciles an uncertain pre-stop action without retrying on its consumed approval", async () => {
  const f = await fixture(
    "use",
    true,
    {
      personDecisions: [{ action: "use", decider: "principal" }],
    },
    true,
  );
  const held = await f.pay(f.rt, "uncertain-before-stop");
  expect(held.pendingApproval).toBeDefined();
  const pending = required(f.rt.pendingApprovals()[0]);
  await f.rt.submitApproval(
    await f.cast.approval("payer", pending.actionDigest, pending.conversation),
  );
  expect(f.effects()).toBe(1);
  expect(f.store.load().effects["urn:effect:uncertain-before-stop"]?.status).toBe("attempting");
  await f.rt.stop(await f.control("stop", 1));
  await f.rt.resume(await f.control("resume", 2));
  await f.rt.reconcile();
  expect(f.effects()).toBe(1);
  expect(f.store.load().effects["urn:effect:uncertain-before-stop"]).toMatchObject({
    status: "concluded",
    conclusion: "not-executed",
    attempts: 1,
  });
});
