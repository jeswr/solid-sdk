// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { canonicalJson, digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import {
  CURRENT_MANDATE_KEY,
  type OwnerMandate,
  savedVersionFailure,
  signApproval,
  signMandate,
  verifyApproval,
} from "../src/mechanisms/mandate.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { PaymentAgreementNode, PaymentFacts, paymentOnceKey } from "../src/model/payment.js";
import { readStateSnapshot, SnapshotMemo } from "../src/model/store/state.js";
import { testKey } from "../src/reference/keys.js";
import { craftSigned } from "../src/scenarios/common.js";
import { FileLedger, LEDGER_GENESIS, MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore, SnapshotNotSyncedError } from "../src/store/state.js";
import {
  liftPaymentObjects,
  paymentDocument,
  readPaymentObjects,
  readPaymentOffer,
  verifyPaymentProofs,
} from "../src/wire/payment.js";
import { verifyRecordedMessage } from "../src/wire/recorded-message.js";
import { descriptionUrl, op, paymentFixture, purpose, task } from "./helpers/payment.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

it("refuses payment proofs when the offer names a different recipient party", async () => {
  const f = await paymentFixture();
  onTestFinished(() => f.rt.close());
  await f.pay(f.rt, "addressed-offer");
  const agreement = required(f.rt.agreements()[0]);
  const held = required(f.rt.heldPaymentAgreement(agreement.termsDigest));
  const payer = f.payer.identity.party;
  f.cast.pin("payer", "payer");
  const trust = await TrustStore.load(f.cast.trust.get("payer"));
  const now = agreement.formedAt;
  const offer = required(
    await verifyRecordedMessage(required(held.offerProof), trust, now),
  ).message;
  const offerNode = await readPaymentOffer(agreement.terms, payer);
  expect(offerNode.payer).toBe(payer);

  const verifyOrder = async (party: string) => {
    const { jws } = await craftSigned(f.cast.get("payee"), {
      ...offer,
      to: { ...required(offer.to), party },
    });
    const proofs = required(
      PaymentAgreementNode.fromRecord(agreement, {
        offer: jws,
        acceptance: required(held.acceptanceProof),
        offerNode,
      }),
    );
    const order = PaymentFacts.create({
      id: "urn:order:addressed-offer",
      agreement: agreement.termsDigest,
      payer,
      payee: "urn:payee",
      account: "urn:account:payee",
      amount: "500",
      currency: "GBP",
      invoice: required(agreement.terms.invoice as string),
      instalment: 1,
      onceKey: paymentOnceKey(agreement.termsDigest, 1),
      validUntil: "2026-12-31T09:00:00Z",
    });
    order.attachAgreement(proofs);
    const facts = liftPaymentObjects(await readPaymentObjects(await paymentDocument(order)));
    return verifyPaymentProofs(facts, trust, now);
  };
  expect(await verifyOrder(payer)).toBe(true);
  expect(await verifyOrder("urn:other-party")).toBe(false);
});

it("rechecks the retained account registry at P4 independently of the bank", async () => {
  const registry = "urn:account-registry";
  const f = await paymentFixture("pay", false, {}, false, [], undefined, undefined, registry);
  expect((await f.pay(f.rt, "allowed")).effect?.conclusion).toBe("completed");
  const firstAuthorities = f.store.load().effects["urn:effect:allowed"]?.authorities;

  f.ownList.push({ party: registry, tasks: [], block: true });
  const restarted = await f.make();
  expect((await f.pay(restarted, "blocked")).decisions.at(-1)).toMatchObject({
    outcome: "deny",
    reason: "source-not-authoritative",
  });
  expect(f.effects()).toBe(1);
  expect(
    f.recorder.events().findLast(({ check, verdict }) => check === "P4" && verdict === "fail"),
  ).toMatchObject({
    reason: "source-not-authoritative",
    resolution: expect.objectContaining({
      path: [{ at: "Payer's own list", kind: "own-list", says: `${registry} is blocked.` }],
    }),
  });
  expect(firstAuthorities).toContain(registry);
});

it("releases the payment reservation if a block lands during the final effect flush", async () => {
  const registry = "urn:account-registry";
  let afterReservation: (() => void) | undefined;
  const f = await paymentFixture(
    "pay",
    false,
    {
      recordMirror: {
        flush: async () => {
          afterReservation?.();
          return true;
        },
      },
    },
    false,
    [],
    undefined,
    undefined,
    registry,
  );
  afterReservation = () => {
    if (f.ledger.entries().some(({ record }) => record.type === "payment-reserved")) {
      f.ownList.push({ party: registry, tasks: [], block: true });
      afterReservation = undefined;
    }
  };
  const refused = await f.pay(f.rt, "blocked-at-flush");
  expect(refused.effect?.conclusion).toBe("not-executed");
  expect(f.effects()).toBe(0);
  expect(f.store.load()).toMatchObject({
    paymentTotals: {},
    paymentOrders: {},
    paymentOrderKeys: {},
    paymentReleases: {},
    paymentReservations: {},
  });
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "payment-reservation-released",
      releaseId: "urn:effect:blocked-at-flush",
      reason: "source-not-authoritative",
    }),
  );
  expect(f.ownList.pop()).toMatchObject({ party: registry, block: true });
  const retried = await f.pay(f.rt, "retry-after-block", 500, "blocked-at-flush");
  expect(retried.effect?.conclusion).toBe("completed");
  expect(f.effects()).toBe(1);
});

it("stops an exactly approved over-cap payment when its exception ends during the attempt save", async () => {
  const f = await paymentFixture("pay", true);
  onTestFinished(() => f.rt.close());
  const expiresAt = "2026-11-13T09:00:00.001Z";
  const original = decodeMandate(f.payer.mandateJws);
  const exception = required(original.withApproval.permissions?.[0]);
  const mandate = await signMandate(f.payer.ownerKey, {
    ...original,
    version: original.version + 1,
    withApproval: {
      ...original.withApproval,
      permissions: [
        {
          ...exception,
          constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: expiresAt }],
        },
      ],
    },
  });
  expect(await f.rt.reloadMandate(mandate)).toMatchObject({ ok: true });
  const held = await f.pay(f.rt, "exception-save", 501);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  expect(held.pendingApproval).toBe(actionDigest);
  const approval = await f.cast.approval(
    "payer",
    actionDigest,
    conversation,
    "approve",
    "",
    required(f.rt.paymentApprovalBinding(actionDigest)),
  );
  const key = "urn:effect:exception-save";
  const save = f.store.save.bind(f.store);
  let crossed = false;
  using _saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (!crossed && state.effects[key]?.status === "attempting") {
      crossed = true;
      f.advance(expiresAt);
    }
  });
  await f.rt.submitApproval(approval);
  expect(crossed).toBe(true);
  expect(f.effects()).toBe(0);
  expect(f.rt.effectStates()).toContainEqual(
    expect.objectContaining({ key, conclusion: "not-executed" }),
  );
});

it.each([
  "none",
  "attempt",
  "result",
] as const)("keeps the moved payment reservation when approval ends at the save (crash: %s)", async (crash) => {
  let move = () => {};
  const f = await paymentFixture("pay", true, {
    recordMirror: {
      async flush() {
        move();
        return true;
      },
    },
  });
  const original = decodeMandate(f.payer.mandateJws);
  const base = required(original.autonomous.permissions?.find((rule) => rule.target === op));
  const changeAt = "2026-11-13T09:00:00.001Z";
  const validUntil = "2026-11-13T09:00:00.100Z";
  const mandate = await signMandate(f.payer.ownerKey, {
    ...original,
    version: original.version + 1,
    autonomous: {
      ...original.autonomous,
      permissions: [
        ...required(original.autonomous.permissions).filter((rule) => rule.target !== op),
        ...(["early", "current"] as const).map((name) => ({
          ...base,
          id: `urn:rule:${name}`,
          limit: {
            perAction: 25,
            perPeriod: 200,
            period: "calendar-month" as const,
            currency: "GBP",
          },
          constraints: [
            {
              leftOperand: "dateTime" as const,
              operator: name === "early" ? ("lt" as const) : ("gteq" as const),
              rightOperand: changeAt,
            },
          ],
        })),
      ],
    },
  });
  expect(await f.rt.reloadMandate(mandate)).toMatchObject({ ok: true });
  const held = await f.pay(f.rt, "approval-save", 50);
  const pending = required(f.rt.pendingApprovals()[0]);
  expect(held.pendingApproval).toBe(pending.actionDigest);
  const key = "urn:effect:approval-save";
  const beforeActions = f.store.load().taskBudgets?.[`configured:${task}`]?.actions.length ?? 0;
  const approval = await signApproval(f.payer.ownerKey, {
    type: "OwnerApproval",
    id: "urn:approval:save",
    issuer: f.payer.identity.party,
    actor: f.payer.identity.actor,
    actionDigest: pending.actionDigest,
    conversation: pending.conversation,
    decision: "approve",
    issuedAt: "2026-11-13T09:00:00.000Z",
    validUntil,
    payment: required(f.rt.paymentApprovalBinding(pending.actionDigest)),
  });
  let moved = false;
  move = () => {
    if (!moved && f.ledger.entries().some(({ record }) => record.type === "payment-reserved")) {
      moved = true;
      f.advance(changeAt);
    }
  };
  const save = f.store.save.bind(f.store);
  let crossed = false;
  let crashed = false;
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    if (crashed) throw new Error("simulated crash");
    save(state);
    const effect = state.effects[key];
    if (!crossed && effect?.status === "attempting") {
      crossed = true;
      f.advance(validUntil);
      if (crash === "attempt") crashed = true;
    }
    if (crash === "result" && effect?.unrecorded) crashed = true;
    if (crashed) throw new Error("simulated crash");
  });
  try {
    const result = f.rt.submitApproval(approval);
    if (crash === "none") await result;
    else await expect(result).rejects.toThrow("simulated crash");
    expect(crossed).toBe(true);
    expect(moved).toBe(true);
    expect(f.effects()).toBe(0);
    expect(f.store.load()).toMatchObject({
      paymentTotals: { "urn:rule:current|GBP|2026-11": 5000 },
      paymentReservations: { [key]: { period: "urn:rule:current|GBP|2026-11", amountMinor: 5000 } },
      paymentReleases: { [key]: true },
      usedApprovals: { "urn:approval:save": true },
      effects: { [key]: { attempts: 1 } },
    });
    expect(f.store.load().taskBudgets?.["configured:" + task]?.actions).toHaveLength(
      beforeActions + 1,
    );
    if (crash === "result")
      expect(f.store.load().effects[key]?.unrecorded).toMatchObject({
        result: { conclusion: "not-executed", reason: "approval-denied" },
      });
    saving.mockRestore();
    f.rt.close();
    const restored = await f.make({ mandateJws: mandate });
    await restored.recover();
    const after = f.store.load();
    expect(f.effects()).toBe(0);
    expect(after.effects[key]).toMatchObject({
      status: "concluded",
      conclusion: "not-executed",
      attempts: 1,
    });
    expect(after.paymentTotals).toEqual({ "urn:rule:current|GBP|2026-11": 5000 });
    expect(after.paymentReservations[key]).toMatchObject({
      period: "urn:rule:current|GBP|2026-11",
      amountMinor: 5000,
    });
    expect(after.usedApprovals["urn:approval:save"]).toBe(true);
    expect(after.taskBudgets?.["configured:" + task]?.actions).toHaveLength(beforeActions + 1);
    const rows = f.ledger.entries().map(({ record }) => record);
    const go = rows.findLastIndex((r) => r.type === "gate-decision" && r.effectRelease);
    // The record names the rule that let the payment go, not the one it was planned under.
    expect(rows.slice(0, go).findLast((r) => r.type === "authorisation-decision")).toMatchObject({
      actionDigest: pending.actionDigest,
      matchedRule: "urn:rule:current",
    });
    expect(rows.slice(go + 1)).toContainEqual(
      expect.objectContaining({
        type: "outcome",
        activity: after.effects[key]?.activity,
        actionDigest: pending.actionDigest,
        conclusion: "not-executed",
      }),
    );
    expect(rows).not.toContainEqual(
      expect.objectContaining({ type: "payment-reservation-released", reason: "approval-denied" }),
    );
    expect(Object.keys(after.paymentOrders)).toHaveLength(1);
    expect(Object.keys(after.paymentOrderKeys)).toHaveLength(1);
    restored.close();
  } finally {
    saving.mockRestore();
    f.rt.close();
  }
});

it.each([
  { signature: "none", namedException: false, completes: false },
  { signature: "owner", namedException: false, completes: true },
  { signature: "owner", namedException: true, completes: false },
  { signature: "designated", namedException: true, completes: true },
])("applies a lower autonomous cap after the final flush ($signature signature, named exception: $namedException)", async ({
  signature,
  namedException,
  completes,
}) => {
  const highFrom = "2026-11-13T09:00:01.000Z";
  const lowFrom = "2026-11-13T09:00:02.000Z";
  let duringFinalFlush = () => {};
  const f = await paymentFixture(
    "pay",
    true,
    {
      recordMirror: {
        async flush() {
          duringFinalFlush();
          return true;
        },
      },
    },
    false,
    namedException ? ["urn:payee", "urn:other-payee"] : [],
  );
  const original = decodeMandate(f.payer.mandateJws);
  const rules = original.autonomous.permissions ?? [];
  const base = required(rules.find((rule) => rule.target === op));
  const exception = required(original.withApproval.permissions?.[0]);
  const reviewer = namedException ? f.cast.get("other-payee") : undefined;
  const approvals = reviewer && {
    count: 1,
    people: [reviewer.identity.party],
    distinctFromRequester: false,
  };
  const cap = (perAction: number) =>
    ({ perAction, perPeriod: 200, period: "calendar-month", currency: "GBP" }) as const;
  const time = (operator: "lt" | "gteq", rightOperand: string) =>
    ({ leftOperand: "dateTime", operator, rightOperand }) as const;
  const cappedRule = (id: string, amount: number, constraints: ReturnType<typeof time>[]) => ({
    ...base,
    id,
    limit: cap(amount),
    constraints,
  });
  expect(
    await f.rt.reloadMandate(
      await signMandate(f.payer.ownerKey, {
        ...original,
        version: original.version + 1,
        autonomous: {
          ...original.autonomous,
          permissions: [
            ...rules.filter((rule) => rule.target !== op),
            cappedRule("urn:rule:early-cap", 25, [time("lt", highFrom)]),
            {
              ...cappedRule("urn:rule:high-cap", 100, [
                time("gteq", highFrom),
                time("lt", lowFrom),
              ]),
              ...(signature === "designated" ? { approvals } : {}),
            },
            cappedRule("urn:rule:late-cap", 25, [time("gteq", lowFrom)]),
          ],
        },
        withApproval: namedException
          ? {
              ...original.withApproval,
              permissions: [
                { ...exception, constraints: [time("lt", lowFrom)] },
                {
                  ...exception,
                  id: "urn:rule:reviewer-exception",
                  constraints: [time("gteq", lowFrom)],
                  approvals,
                },
              ],
            }
          : original.withApproval,
      }),
    ),
  ).toMatchObject({ ok: true });

  if (signature === "designated") f.advance(highFrom);
  let submitApproval: (() => Promise<unknown>) | undefined;
  if (signature !== "none") {
    const held = await f.pay(f.rt, "cap-drop", 50);
    const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
    expect(held.pendingApproval).toBe(actionDigest);
    if (signature === "owner") {
      const approval = await f.cast.approval(
        "payer",
        actionDigest,
        conversation,
        "approve",
        "",
        required(f.rt.paymentApprovalBinding(actionDigest)),
      );
      submitApproval = () => f.rt.submitApproval(approval);
    } else {
      const { actorKey, identity } = required(reviewer);
      const approval = await signStatement(actorKey, ORGANISATION_APPROVAL_TYP, {
        type: "OrganisationApproval",
        id: "urn:approval:cap-drop",
        signer: identity.party,
        actor: f.payer.identity.actor,
        actionDigest,
        conversation,
        issuedAt: highFrom,
        validUntil: "2026-11-13T10:00:00.000Z",
      });
      submitApproval = () => f.rt.submitOrganisationApproval(approval);
    }
  }
  f.advance(highFrom);
  let crossed = false;
  duringFinalFlush = () => {
    if (f.ledger.entries().some(({ record }) => record.type === "payment-reserved")) {
      f.advance(lowFrom);
      crossed = true;
    }
  };
  if (submitApproval) await submitApproval();
  else await f.pay(f.rt, "cap-drop", 50);
  expect(crossed).toBe(true);
  expect(f.effects()).toBe(completes ? 1 : 0);
  expect(f.rt.effectStates()).toMatchObject([
    completes ? { conclusion: "completed" } : { conclusion: "not-executed" },
  ]);
  if (!completes)
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "outcome", reason: "approval-denied" }),
    );
  expect(f.store.load().paymentTotals).toEqual(
    completes ? { "urn:rule:late-cap|GBP|2026-11": 5000 } : {},
  );
});

it.each([
  {
    change: "the autonomous rule expires",
    lateCap: undefined,
    exceptionCap: 30,
    ownerExpires: false,
  },
  { change: "the autonomous cap falls", lateCap: 25, exceptionCap: 30, ownerExpires: false },
  {
    change: "the owner approval expires",
    lateCap: 25,
    exceptionCap: undefined,
    ownerExpires: true,
  },
])("rechecks the current reviewer exception when $change during the final flush", async ({
  lateCap,
  exceptionCap,
  ownerExpires,
}) => {
  const at = "2026-11-13T09:00:00.000Z";
  const highFrom = "2026-11-13T09:00:01.000Z";
  const changeAt = "2026-11-13T09:00:02.000Z";
  const validUntil = "2026-11-13T10:00:00.000Z";
  let crossed = false;
  const f = await paymentFixture(
    "pay",
    true,
    {
      recordMirror: {
        async flush() {
          if (
            !crossed &&
            f.ledger.entries().some(({ record }) => record.type === "payment-reserved")
          ) {
            crossed = true;
            f.advance(changeAt);
          }
          return true;
        },
      },
    },
    false,
    ["urn:payee", "urn:other-payee"],
  );
  const original = decodeMandate(f.payer.mandateJws);
  const rules = original.autonomous.permissions ?? [];
  const base = required(rules.find((rule) => rule.target === op));
  const exception = required(original.withApproval.permissions?.[0]);
  const reviewer = f.cast.get("other-payee");
  const approvals = { count: 1, people: [reviewer.identity.party], distinctFromRequester: false };
  const cap = (perAction: number) =>
    ({ perAction, perPeriod: 200, period: "calendar-month", currency: "GBP" }) as const;
  const time = (operator: "lt" | "gteq", rightOperand = changeAt) =>
    ({ leftOperand: "dateTime", operator, rightOperand }) as const;
  const cappedRule = (id: string, perAction: number, constraints: ReturnType<typeof time>[]) => ({
    ...base,
    id,
    limit: cap(perAction),
    constraints,
  });
  const mandate = await signMandate(f.payer.ownerKey, {
    ...original,
    version: original.version + 1,
    autonomous: {
      ...original.autonomous,
      permissions: [
        ...rules.filter((rule) => rule.target !== op),
        ...(ownerExpires
          ? [{ ...cappedRule("urn:rule:early", 25, [time("lt", highFrom)]), approvals }]
          : []),
        {
          ...cappedRule(
            "urn:rule:high",
            100,
            ownerExpires ? [time("gteq", highFrom), time("lt")] : [time("lt")],
          ),
          approvals,
        },
        ...(lateCap === undefined ? [] : [cappedRule("urn:rule:late", lateCap, [time("gteq")])]),
      ],
    },
    withApproval: {
      ...original.withApproval,
      permissions: [
        { ...exception, constraints: [time("lt")] },
        {
          ...exception,
          id: "urn:rule:current-exception",
          approvals,
          constraints: [time("gteq")],
          ...(exceptionCap === undefined ? {} : { limit: cap(exceptionCap) }),
        },
      ],
    },
  });
  expect(await f.rt.reloadMandate(mandate)).toMatchObject({ ok: true });
  const held = await f.pay(f.rt, "reviewer-exception", 50);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  expect(held.pendingApproval).toBe(actionDigest);
  const reviewerApproval = await signStatement(reviewer.actorKey, ORGANISATION_APPROVAL_TYP, {
    type: "OrganisationApproval",
    id: "urn:approval:reviewer",
    signer: reviewer.identity.party,
    actor: f.payer.identity.actor,
    actionDigest,
    conversation,
    issuedAt: at,
    validUntil,
  });
  if (ownerExpires) {
    expect(await f.rt.submitOrganisationApproval(reviewerApproval)).toMatchObject({
      disposition: "pending-approval",
    });
    const ownerApproval = await signApproval(f.payer.ownerKey, {
      type: "OwnerApproval",
      id: "urn:approval:earlier-owner",
      issuer: f.payer.identity.party,
      actor: f.payer.identity.actor,
      actionDigest,
      conversation,
      decision: "approve",
      issuedAt: at,
      validUntil: changeAt,
      payment: required(f.rt.paymentApprovalBinding(actionDigest)),
    });
    f.advance(highFrom);
    await f.rt.submitApproval(ownerApproval);
  } else {
    await f.rt.submitOrganisationApproval(reviewerApproval);
  }
  expect(crossed).toBe(true);
  expect(f.effects()).toBe(ownerExpires ? 1 : 0);
  expect(f.rt.effectStates()).toMatchObject([
    ownerExpires ? { conclusion: "completed" } : { conclusion: "not-executed" },
  ]);
  if (!ownerExpires) {
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "outcome", reason: "limit-exceeded" }),
    );
    expect(f.store.load().paymentReservations).toEqual({});
  }
});

it("runs the generic outbound checks and preserves the held payment and its exact-order ask", async () => {
  const names = new Map([
    ["urn:payer", "Payer"],
    ["urn:bank", "Bank"],
    ["urn:payee", "Merchant"],
  ]);
  const f = await paymentFixture(
    "pay",
    true,
    { name: (id) => names.get(id ?? "") ?? "Unknown" },
    false,
    ["urn:payee"],
  );
  const allowed = await f.pay(f.rt, "allowed");
  expect(allowed.effect?.conclusion).toBe("completed");
  const releasedChecks = f.recorder
    .events()
    .filter((e) => e.kind === "check" && e.actionScope?.action === "pay")
    .map(({ check, verdict, reason, caption }) => ({ check, verdict, reason, caption }));
  const expectedRelease = [
    ["P1", "pass", "terms-acceptable"],
    ["P2", "pass", "terms-acceptable"],
    ["P3", "pass", "recipient-established"],
    ["P4", "pass", "source-accepted"],
    ["P5", "pass", "within-mandate"],
    ["P6", "pass", "within-limits"],
    ["P7", "pass", "evidence-complete"],
    ["P8", "pass", "within-limits"],
    ["mandate", "pass", "within-mandate"],
    ["recipient", "pass", "recipient-established"],
    ["disclosure", "not-applicable", "no-personal-data"],
    ["data-terms", "not-applicable", "no-personal-data"],
    ["limits-approval", "pass", "within-limits"],
  ];
  expect(releasedChecks.map(({ check, verdict, reason }) => [check, verdict, reason])).toEqual([
    ...expectedRelease,
    ["evidence", "pass", "evidence-complete"],
  ]);
  expect(releasedChecks.slice(-2).map(({ caption }) => caption)).toEqual([
    "Inside what the agent may do on its own, and within Payer's limits.",
    "The activity is written to the record before it runs.",
  ]);

  const held = await f.pay(f.rt, "held", 600);
  const pending = f.rt.pendingApprovals();
  expect(pending).toHaveLength(1);
  const { actionDigest, intent } = required(pending[0]);
  expect(held.pendingApproval).toBe(actionDigest);
  expect(held.decisions.at(-1)).toMatchObject({
    outcome: "approval-required",
    reason: "approval-required",
    actionDigest,
    action: intent,
    matchedRule: "urn:rule:spend:0",
  });
  expect(actionDigest).toBe(digestOf(intent));
  expect(intent).toMatchObject({
    action: "pay",
    operation: op,
    target: op,
    conversation: task,
    recipient: "urn:bank",
    purpose,
    parameters: { amount: 600, currency: "GBP", payee: "urn:payee", account: "urn:account:payee" },
  });
  expect(f.store.load().pending[actionDigest]).toMatchObject({
    actionDigest,
    intent,
    conversation: "urn:task:held",
    continuation: {
      type: "effect",
      plan: {
        adapter: "urn:adapter:bank",
        key: "urn:effect:held",
        intent,
        params: intent.parameters,
      },
    },
  });
  const asks = f.recorder.events().filter((e) => e.kind === "ask-principal");
  expect(asks).toHaveLength(1);
  expect(asks[0]).toMatchObject({
    actionDigest,
    caption: "The gate asks for approval of the agreement and exact order.",
    rule: { id: "urn:rule:spend:0" },
    chat: {
      who: "agent",
      // The bank adapter gets exactly these parameters, so the question shows them (CORE-OUT-7).
      text: `May I pay 600 GBP to Merchant for Test service? Your limit is 500 GBP per payment and 2000 GBP per calendar month. Parameters: ${canonicalJson(intent.parameters)}`,
    },
  });
  expect(f.effects()).toBe(1);
  const events = f.recorder.events().filter((e) => e.actionDigest === actionDigest);
  expect(events.filter((e) => e.kind === "decision")).toMatchObject([
    {
      outcome: "ask-principal",
      reason: "approval-required",
      caption: "Approval covers the terms digest and this exact payment order where required.",
    },
  ]);
  const checks = events
    .filter((e) => e.kind === "check")
    .map(({ check, verdict, reason, caption }) => ({ check, verdict, reason, caption }));
  expect(checks.map(({ check }) => check)).toEqual([
    "P1",
    "P2",
    "P3",
    "P4",
    "P5",
    "P7",
    "P8",
    "P6",
    "mandate",
    "recipient",
    "disclosure",
    "data-terms",
    "limits-approval",
  ]);
  expect(checks.slice(4, 8)).toMatchObject([
    { check: "P5", verdict: "pass", reason: "within-mandate" },
    { check: "P7", verdict: "pass", reason: "evidence-complete" },
    { check: "P8", verdict: "pass", reason: "within-limits" },
    { check: "P6", verdict: "ask-principal", reason: "approval-required" },
  ]);
  expect(checks.slice(8, 12)).toEqual(releasedChecks.slice(8, 12));
  expect(checks.at(-1)).toEqual({
    check: "limits-approval",
    verdict: "ask-principal",
    reason: "limit-exceeded",
    caption: "This is outside Payer's limits, so the gate asks Payer.",
  });
});

it("holds an over-budget payment until the signed approval names the task budget", async () => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"], { maxStepsPerTask: 1 });
  const held = await f.pay(f.rt, "over-budget", 600);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  expect(held.pendingApproval).toBe(actionDigest);
  const ask = required(f.recorder.events().findLast((e) => e.kind === "ask-principal"));
  expect.soft(ask.chat?.text).toContain("task budget");
  expect.soft(ask.chat?.text).toContain("1 proposal");
  const scope = required(f.rt.paymentApprovalBinding(actionDigest));
  const paymentOnly = await f.cast.approval("payer", actionDigest, conversation, "approve", "", {
    termsDigest: scope.termsDigest,
    orderDigest: scope.orderDigest,
  });
  const refused = await f.rt.submitApproval(paymentOnly);
  expect.soft(refused).toMatchObject({ disposition: "rejected", reason: "approval-denied" });
  expect.soft(f.effects()).toBe(0);
  expect(f.rt.pendingApprovals()).toHaveLength(1);

  const wrongBudget = await f.cast.approval("payer", actionDigest, conversation, "approve", "", {
    ...scope,
    taskBudget: { ...required(scope.taskBudget), task: "urn:task:other" },
  });
  expect(await f.rt.submitApproval(wrongBudget)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
  });
  expect(f.rt.pendingApprovals()).toHaveLength(1);

  const snapshot = readStateSnapshot(new SnapshotMemo().write(f.store.load()));
  f.replaceStore(MemoryStateStore.from(snapshot));
  const reopened = await f.make();
  const savedScope = required(reopened.paymentApprovalBinding(actionDigest));
  expect(savedScope).toMatchObject({ taskBudget: { task, maxSteps: 1 } });
  expect(savedScope).toEqual(scope);
  const combined = await f.cast.approval("payer", actionDigest, conversation, "approve", "", scope);
  // The rolling action window has advanced, but the step budget is still exceeded.
  f.advance("2026-11-13T09:01:01.000Z");
  expect(await reopened.submitApproval(combined)).toMatchObject({ disposition: "accepted" });
  expect(f.effects()).toBe(1);
  expect(reopened.pendingApprovals()).toEqual([]);
  expect(await reopened.submitApproval(combined)).toMatchObject({ disposition: "rejected" });
  expect(f.effects()).toBe(1);
});

it.each([
  "current",
  "used",
  "expired",
  "refused",
] as const)("allows only a current, unused owner binding at P6 when the person check passes (%s)", async (status) => {
  const f = await paymentFixture("pay", true, { personDecisions: [{ action: "pay" }] }, false, [
    "urn:payee",
  ]);
  const held = await f.pay(f.rt, "stored-binding", 600);
  const { actionDigest, conversation, intent } = required(f.rt.pendingApprovals()[0]);
  const stored = {
    id: "urn:approval:stored-binding",
    decision: status === "refused" ? ("deny" as const) : ("approve" as const),
    issuedAt: "2026-11-13T09:00:00.000Z",
    validUntil: "2026-11-13T09:01:00.000Z",
    payment: required(f.rt.paymentApprovalBinding(actionDigest)),
  };
  const jws = await signApproval(f.payer.ownerKey, {
    ...stored,
    type: "OwnerApproval",
    issuer: f.payer.identity.party,
    actor: f.payer.identity.actor,
    actionDigest,
    conversation,
  });
  const snapshot = f.store.load();
  snapshot.approvals[actionDigest] = { ...stored, jws };
  if (status === "used") snapshot.usedApprovals[stored.id] = true;
  if (status === "expired") f.advance(stored.validUntil);
  f.replaceStore(MemoryStateStore.from(snapshot));
  const reopened = await f.make();

  // Supply a positive person decision independently of the stored owner signature.
  // Exercise the runtime's payment binding predicate through the real P6 check.
  const gate = reopened["outbound"];
  vi.spyOn(gate["deps"], "personApproved").mockReturnValue(true);
  const decision = { ...required(held.decisions.at(-1)), outcome: "permit" as const };
  const checked = gate.release(intent, decision);
  if (status === "current") {
    expect(checked.outcome).toBe("go");
    expect(checked.verdicts).toContainEqual(
      expect.objectContaining({ check: "P6", verdict: "pass" }),
    );
  } else {
    expect(checked.outcome).toBe("ask-principal");
    expect(checked.verdicts).toContainEqual(
      expect.objectContaining({ check: "P6", verdict: "ask-principal" }),
    );
    await expect(gate.paymentOrder(intent)).rejects.toThrow("Payment was not checked");
  }
  expect(f.effects()).toBe(0);
});

it.each([
  ["maxSteps", "maxStepsPerTask", 2],
  ["maxActions", "maxActionsPerTaskWindow", 2],
  ["actionWindowMs", "actionWindowMs", 120_000],
] as const)("asks again when only the live %s changes after signing", async (scopeKey, limit, value) => {
  const limits = { maxStepsPerTask: 1, maxActionsPerTaskWindow: 1 };
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"], limits);
  await f.pay(f.rt, "changed-budget", 600);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  const signedScope = required(f.rt.paymentApprovalBinding(actionDigest));
  const signed = await f.cast.approval(
    "payer",
    actionDigest,
    conversation,
    "approve",
    "",
    signedScope,
  );

  const reopened = await f.make({
    address: descriptionUrl,
    limits: { ...limits, [limit]: value },
  });
  const before = f.recorder.events().length;
  const result = await reopened.submitApproval(signed);
  expect(result).toMatchObject({ disposition: "accepted", outbound: [] });
  expect(reopened.pendingApprovals().map((pending) => pending.actionDigest)).toEqual([
    actionDigest,
  ]);
  expect(reopened.paymentApprovalBinding(actionDigest)).toEqual({
    ...signedScope,
    taskBudget: { ...required(signedScope.taskBudget), [scopeKey]: value },
  });
  expect(
    f.recorder
      .events()
      .slice(before)
      .filter((e) => e.kind === "ask-principal"),
  ).toEqual([
    expect.objectContaining({
      actionDigest,
      chat: { who: "agent", text: expect.stringContaining("task budget") },
    }),
  ]);
  expect(f.effects()).toBe(0);
});

it("re-parks an approved payment when another action fills the budget while it waits", async () => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"], {
    maxActionsPerTaskWindow: 3,
  });
  await f.pay(f.rt, "waiting", 600);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  const paymentOnly = required(f.rt.paymentApprovalBinding(actionDigest));
  expect(paymentOnly.taskBudget).toBeUndefined();
  const signed = await f.cast.approval(
    "payer",
    actionDigest,
    conversation,
    "approve",
    "",
    paymentOnly,
  );

  expect((await f.pay(f.rt, "fills-budget")).effect?.conclusion).toBe("completed");
  expect(f.store.load().taskBudgets?.[`configured:${task}`]?.actions).toHaveLength(3);
  const result = await f.rt.submitApproval(signed);
  expect(result).toMatchObject({ disposition: "accepted", outbound: [] });
  expect(f.rt.pendingApprovals().map((pending) => pending.actionDigest)).toEqual([actionDigest]);
  expect(f.effects()).toBe(1);
  const combined = required(f.rt.paymentApprovalBinding(actionDigest));
  expect(combined).toEqual({
    ...paymentOnly,
    taskBudget: {
      task,
      maxSteps: DEFAULT_LIMITS.maxStepsPerTask,
      maxActions: 3,
      actionWindowMs: DEFAULT_LIMITS.actionWindowMs,
    },
  });
  expect(f.recorder.events().findLast((e) => e.kind === "ask-principal")).toMatchObject({
    actionDigest,
    chat: { text: expect.stringContaining("task budget") },
  });
  const missingBudget = await f.cast.approval(
    "payer",
    actionDigest,
    conversation,
    "approve",
    "",
    paymentOnly,
  );
  expect(await f.rt.submitApproval(missingBudget)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
  });
  expect(f.effects()).toBe(1);

  const approved = await f.cast.approval(
    "payer",
    actionDigest,
    conversation,
    "approve",
    "",
    combined,
  );
  expect(await f.rt.submitApproval(approved)).toMatchObject({ disposition: "accepted" });
  expect(f.rt.pendingApprovals()).toEqual([]);
  expect(f.effects()).toBe(2);
});

it("asks again for an over-budget held payment restored from a pre-scope snapshot", async () => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"], { maxStepsPerTask: 1 });
  await f.pay(f.rt, "legacy-hold", 600);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  const scope = required(f.rt.paymentApprovalBinding(actionDigest));
  const legacy = f.store.load();
  delete required(required(legacy.pending[actionDigest]).releaseBinding).paymentBudget;
  const snapshot = readStateSnapshot(new SnapshotMemo().write(legacy));
  f.replaceStore(MemoryStateStore.from(snapshot));
  const reopened = await f.make();
  const paymentOnly = required(reopened.paymentApprovalBinding(actionDigest));
  expect(paymentOnly.taskBudget).toBeUndefined();
  const signed = await f.cast.approval(
    "payer",
    actionDigest,
    conversation,
    "approve",
    "",
    paymentOnly,
  );
  const before = f.recorder.events().length;
  expect(await reopened.submitApproval(signed)).toMatchObject({
    disposition: "accepted",
    outbound: [],
  });
  expect(reopened.pendingApprovals().map((pending) => pending.actionDigest)).toEqual([
    actionDigest,
  ]);
  expect(reopened.paymentApprovalBinding(actionDigest)).toEqual(scope);
  expect(
    f.recorder
      .events()
      .slice(before)
      .filter((e) => e.kind === "ask-principal"),
  ).toEqual([
    expect.objectContaining({
      actionDigest,
      chat: { who: "agent", text: expect.stringContaining("task budget") },
    }),
  ]);
  expect(f.effects()).toBe(0);
});

it("releases an otherwise autonomous payment with a combined budget approval", async () => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"], { maxStepsPerTask: 1 });
  const held = await f.pay(f.rt, "autonomous-over-budget", 400);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  expect(held.pendingApproval).toBe(actionDigest);
  expect(f.effects()).toBe(0);
  expect(f.recorder.events().findLast((e) => e.kind === "ask-principal")).toMatchObject({
    actionDigest,
    chat: { text: expect.stringContaining("task budget of 1 proposal") },
  });
  const binding = required(f.rt.paymentApprovalBinding(actionDigest));
  expect(binding.taskBudget).toBeDefined();
  const signed = await f.cast.approval("payer", actionDigest, conversation, "approve", "", binding);
  expect(await f.rt.submitApproval(signed)).toMatchObject({ disposition: "accepted" });
  expect(f.rt.pendingApprovals()).toEqual([]);
  expect(f.effects()).toBe(1);
});

it.each([
  ["replayed instalment", "P7", "replay-conflict"],
  ["expired order", "P8", "protocol-violation"],
] as const)("stops a held payment for a %s without asking", async (kind, check, reason) => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"]);
  if (check === "P7") {
    await f.pay(f.rt, "original", 600);
    const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
    await f.rt.submitApproval(
      await f.cast.approval(
        "payer",
        actionDigest,
        conversation,
        "approve",
        "",
        f.rt.paymentApprovalBinding(actionDigest),
      ),
    );
    expect(f.effects()).toBe(1);
  }
  const before = f.recorder.events().length;
  const result = await f.pay(
    f.rt,
    kind,
    600,
    check === "P7" ? "original" : undefined,
    undefined,
    "payee",
    check === "P8" ? { validUntil: "2026-11-13T08:59:59.000Z" } : {},
  );
  expect(result.decisions.at(-1)).toMatchObject({ outcome: "deny", reason });
  expect(result.pendingApproval).toBeUndefined();
  expect(result.effect?.conclusion).toBe("not-executed");
  const events = f.recorder.events().slice(before);
  expect(events.filter((e) => e.kind === "ask-principal")).toEqual([]);
  expect(
    events.findLast((e) => e.kind === "check" && e.actionScope?.action === "pay"),
  ).toMatchObject({ check, verdict: "fail", reason });
  expect(f.effects()).toBe(check === "P7" ? 1 : 0);
});

it("checks the tightened mandate after the exact payment has been signed", async () => {
  const f = await paymentFixture("pay", true, {}, false, ["urn:payee"]);
  await f.pay(f.rt, "tightened", 600);
  const { actionDigest, conversation } = required(f.rt.pendingApprovals()[0]);
  const signed = await f.cast.approval(
    "payer",
    actionDigest,
    conversation,
    "approve",
    "",
    f.rt.paymentApprovalBinding(actionDigest),
  );
  const original = decodeMandate(f.payer.mandateJws);
  const revised = await signMandate(f.payer.ownerKey, {
    ...original,
    version: original.version + 1,
    withApproval: { ...original.withApproval, permissions: [] },
  });
  expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: true });
  const before = f.recorder.events().length;
  expect(await f.rt.submitApproval(signed)).toMatchObject({ disposition: "accepted" });
  const events = f.recorder.events().slice(before);
  expect(
    events.findLast((e) => e.kind === "check" && e.actionScope?.action === "pay"),
  ).toMatchObject({ check: "limits-approval", verdict: "fail", reason: "limit-exceeded" });
  expect(events.filter((e) => e.kind === "ask-principal")).toEqual([]);
  expect(f.rt.pendingApprovals()).toEqual([]);
  expect(f.effects()).toBe(0);
});

it.each([
  500, 600,
])("stops a %i GBP payment whose generic fitness check fails before any ask", async (amount) => {
  const f = await paymentFixture(
    "pay",
    true,
    {
      actionClaims: [{ action: "pay", claims: ["payee-clearance"] }],
    },
    false,
    ["urn:payee"],
  );
  const result = await f.pay(f.rt, "missing-evidence", amount);
  expect(result.decisions.at(-1)).toMatchObject({ outcome: "deny", reason: "evidence-missing" });
  expect(result.effect?.conclusion).toBe("not-executed");
  expect(result.pendingApproval).toBeUndefined();
  expect(f.store.load().pending).toEqual({});
  expect(f.effects()).toBe(0);
  const events = f.recorder.events().filter((e) => e.actionScope?.action === "pay");
  expect(events.find((e) => e.check === "P6")?.verdict).toBe(
    amount === 600 ? "ask-principal" : "pass",
  );
  expect(events.filter((e) => e.kind === "check").at(-1)).toMatchObject({
    check: "fitness",
    verdict: "fail",
    reason: "evidence-missing",
  });
  expect(events.filter((e) => e.kind === "decision")).toMatchObject([
    { outcome: "stop", reason: "evidence-missing" },
  ]);
  expect(f.recorder.events().filter((e) => e.kind === "ask-principal")).toEqual([]);
});

it.each([
  ["urn:payee", "completed"],
  ["urn:bank", "not-executed"],
])("matches a payment recipient constraint naming %s", async (recipient, conclusion) => {
  const f = await paymentFixture("pay", false, {}, false, [recipient]);
  expect((await f.pay(f.rt, "scoped")).effect?.conclusion).toBe(conclusion);
  expect(f.effects()).toBe(conclusion === "completed" ? 1 : 0);
});

it("does not match a payee claimed only by the payment proposal", async () => {
  const f = await paymentFixture("pay", false, {}, false, ["urn:payee"]);
  const result = await f.pay(f.rt, "unverified", 500, undefined, undefined, "payee", {
    unverified: true,
  });
  expect(result.effect?.conclusion).toBe("not-executed");
  expect(result.decisions.at(-1)).toMatchObject({ outcome: "deny", reason: "no-agreement" });
  expect(result.decisions.at(-1)?.matchedRule).toBeUndefined();
});

it.each([
  "permission",
  "prohibition",
] as const)("fails closed on an unverified payee for a recipient-constrained %s", async (type) => {
  const f = await paymentFixture("pay", false, {}, false, ["urn:payee", "urn:other-payee"]);
  const current = JSON.parse(
    Buffer.from(required(f.payer.mandateJws.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const next: OwnerMandate =
    type === "permission"
      ? { ...current, version: 2 }
      : {
          ...current,
          version: 2,
          autonomous: {
            ...current.autonomous,
            permissions: [
              ...(current.autonomous.permissions ?? []).filter((rule) => rule.target !== op),
              { id: "urn:rule:any-pay", type: "permission", action: "pay", target: op },
            ] as OwnerMandate["autonomous"]["permissions"],
            prohibitions: [
              {
                id: "urn:rule:never-fleet",
                type: "prohibition",
                action: "pay",
                target: op,
                constraints: [
                  { leftOperand: "recipient", operator: "eq", rightOperand: "urn:payee" },
                ],
              },
            ] as unknown as OwnerMandate["autonomous"]["prohibitions"],
          },
        };
  expect(await f.rt.reloadMandate(await signMandate(f.payer.ownerKey, next))).toMatchObject({
    ok: true,
  });
  const result = await f.pay(f.rt, "third-party-payee", 500, undefined, undefined, "payee", {
    offeror: "other-payee",
  });
  expect(f.rt.agreements().at(-1)).toMatchObject({
    offeror: { onBehalfOf: "urn:other-payee" },
    terms: { compensation: { payee: "urn:payee" } },
  });
  expect(result.effect?.conclusion).toBe("not-executed");
  expect(result.decisions.at(-1)).toMatchObject({
    outcome: "deny",
    reason: "not-authorised",
  });
  expect(f.effects()).toBe(0);
});

it("reserves spend independently and shows the matched store rule when it asks", async () => {
  const f = await paymentFixture(
    "pay",
    true,
    { name: (id) => (id === "urn:payee" ? "First Merchant" : "Other Party") },
    false,
    ["urn:payee", "urn:other-payee"],
  );
  for (const key of ["first", "second", "third", "fourth"])
    expect((await f.pay(f.rt, key)).effect?.conclusion).toBe("completed");
  expect(
    (await f.pay(f.rt, "other", 500, undefined, undefined, "other-payee")).effect?.conclusion,
  ).toBe("completed");
  expect(f.store.load().paymentTotals).toEqual({
    "urn:rule:spend:0|GBP|2026-11": 200_000,
    "urn:rule:spend:1|GBP|2026-11": 50_000,
  });
  await f.pay(f.rt, "over");
  expect(f.effects()).toBe(5);
  expect(f.recorder.events().findLast((e) => e.kind === "ask-principal")).toMatchObject({
    rule: { id: "urn:rule:spend:0", text: expect.stringContaining("First Merchant") },
    chat: { text: expect.stringContaining("500 GBP") },
  });
}, 30_000);

it("refuses foreign, stale, wrong-actor and expired mandates and cites the current JWS", async () => {
  const f = await paymentFixture();
  const original = f.payer.mandateJws;
  const active = f.rt.activeMandateDigest();
  const mandate = JSON.parse(
    Buffer.from(required(original.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const next = { ...mandate, version: mandate.version + 1 };
  const owner = f.payer.ownerKey;
  const candidates = [
    [await signMandate(await testKey("other-owner"), next), /not verified/],
    [original, /version/],
    [await signMandate(owner, { ...next, subject: "urn:foreign:actor" }), /different actor/],
    [await signMandate(owner, { ...next, validUntil: "2026-11-13T08:59:59.000Z" }), /expired/],
  ] as const;
  for (const [jws, reason] of candidates) {
    expect(await f.rt.reloadMandate(jws)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(reason),
    });
    expect(f.rt.activeMandateDigest()).toBe(active);
  }
  const revised = await signMandate(owner, next);
  expect(await f.rt.reloadMandate(revised)).toMatchObject({
    ok: true,
    mandate: { version: next.version },
  });
  expect(f.rt.activeMandateDigest()).not.toBe(active);
  expect((await f.pay(f.rt, "after-reload")).effect?.conclusion).toBe("completed");
  expect(f.acceptances[0]?.evidence).toContainEqual({
    role: "authorisation",
    format: "jws-compact",
    value: revised,
  });
  expect(f.acceptances[0]?.evidence?.some(({ value }) => value === original)).toBe(false);
});

it("refuses an older mandate after reopening from a durable snapshot", async () => {
  const f = await paymentFixture();
  const original = f.payer.mandateJws;
  const current = JSON.parse(
    Buffer.from(required(original.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const revised = await signMandate(f.payer.ownerKey, { ...current, version: 2 });
  expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: true });
  const digest = f.rt.activeMandateDigest();
  const snapshot = readStateSnapshot(new SnapshotMemo().write(f.store.load()));
  f.replaceStore(MemoryStateStore.from(snapshot));
  f.replaceLedger(
    MemoryLedger.from(f.ledger.entries(), {
      expectedHead: required(snapshot.ledgerAuditHead),
    }),
  );
  const stale = await f.make();
  expect(stale.activeMandateDigest()).toBeUndefined();
  expect(stale.mandateStatus()).toMatchObject({
    loaded: false,
    failure: expect.stringContaining("version"),
  });
  expect(await stale.reloadMandate(original)).toMatchObject({
    ok: false,
    reason: expect.stringContaining("version"),
  });
  const rewritten = await signMandate(f.payer.ownerKey, {
    ...current,
    version: 2,
    note: "Rewritten",
  });
  expect((await f.make({ mandateJws: rewritten })).activeMandateDigest()).toBeUndefined();
  const currentAgain = await f.make({ mandateJws: revised });
  expect(currentAgain.activeMandateDigest()).toBe(digest);
});

it("leaves no valid verification when the second ledger append fails during reload", async () => {
  const f = await paymentFixture();
  const current = JSON.parse(
    Buffer.from(required(f.payer.mandateJws.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const revised = await signMandate(f.payer.ownerKey, { ...current, version: 2 });
  const before = f.ledger.entries().length;
  const digest = f.rt.activeMandateDigest();
  const append = f.ledger.append.bind(f.ledger);
  const writes = vi
    .spyOn(f.ledger, "append")
    .mockImplementationOnce(append)
    .mockImplementationOnce(() => {
      throw new Error("second append failed");
    });
  try {
    expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: false });
    expect(writes).toHaveBeenCalledTimes(2);
    expect(f.rt.activeMandateDigest()).toBe(digest);
    expect(
      f.ledger
        .entries()
        .slice(before)
        .map(({ record }) => record),
    ).not.toContainEqual(expect.objectContaining({ type: "verification", outcome: "valid" }));
  } finally {
    writes.mockRestore();
  }
  expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: true });
});

it("records nothing for a mandate whose version could not be saved, and accepts the retry", async () => {
  const f = await paymentFixture();
  const current = JSON.parse(
    Buffer.from(required(f.payer.mandateJws.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const revised = await signMandate(f.payer.ownerKey, { ...current, version: 2 });
  const before = f.ledger.entries().length;
  const digest = f.rt.activeMandateDigest();
  const mandateRows = () =>
    f.ledger
      .entries()
      .slice(before)
      .map(({ record }) => record.type)
      .filter((type) => type === "grant" || type === "verification");
  vi.spyOn(f.store, "save").mockImplementationOnce(() => {
    throw new Error("save failed");
  });
  expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: false });
  expect(f.rt.activeMandateDigest()).toBe(digest);
  expect(mandateRows()).toEqual([]);

  expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: true });
  expect(mandateRows()).toEqual(["grant", "verification"]);
  expect(f.store.load().mandateVersions?.[current.id]?.version).toBe(2);
});

it("installs a mandate whose version and rows are durable even if the closing save fails", async () => {
  const f = await paymentFixture();
  const current = JSON.parse(
    Buffer.from(required(f.payer.mandateJws.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const revised = await signMandate(f.payer.ownerKey, { ...current, version: 2 });
  const save = f.store.save.bind(f.store);
  vi.spyOn(f.store, "save")
    .mockImplementationOnce(save)
    .mockImplementationOnce(() => {
      throw new Error("save failed");
    });
  expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: true, mandate: { version: 2 } });
  const reopened = await f.make({ mandateJws: revised });
  expect(reopened.activeMandateDigest()).toBe(f.rt.activeMandateDigest());
  // A host that still holds the old file can finish the installation it had started.
  const behind = await f.make();
  expect(behind.activeMandateDigest()).toBeUndefined();
  expect(await behind.reloadMandate(revised)).toMatchObject({ ok: true });
});

it("rejects mandate reload when its closing save cannot be synced", async () => {
  const f = await paymentFixture();
  const current = decodeMandate(f.payer.mandateJws);
  const revised = await signMandate(f.payer.ownerKey, { ...current, version: 2 });
  const digest = f.rt.activeMandateDigest();
  const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
  const save = f.store.save.bind(f.store);
  using saving = vi
    .spyOn(f.store, "save")
    .mockImplementationOnce(save)
    .mockImplementationOnce((state) => {
      save(state);
      throw new Error("Closing save failed", { cause: failure });
    });
  await expect(f.rt.reloadMandate(revised)).rejects.toBe(failure);
  expect(saving).toHaveBeenCalledTimes(2);
  expect(f.rt.activeMandateDigest()).toBe(digest);
});

it("fences settlement ingress before it can refuse an oversized wire", async () => {
  const f = await paymentFixture();
  onTestFinished(() => f.rt.close());
  const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
  const save = f.store.save.bind(f.store);
  using bounds = vi.spyOn(InboundGate.prototype, "wireBounds");
  using _saving = vi.spyOn(f.store, "save").mockImplementationOnce((state) => {
    save(state);
    throw failure;
  });
  await expect(f.rt.checkpoint()).rejects.toBe(failure);
  const jws = "x".repeat(DEFAULT_LIMITS.maxEnvelopeBytes + 1);
  await expect(f.rt.admitSettlementMessage({ format: "awp-jws-compact/0.1", jws })).rejects.toBe(
    failure,
  );
  expect(bounds).not.toHaveBeenCalled();
});

it("refuses an older mandate that comes back under another id", async () => {
  const f = await paymentFixture();
  const original = f.payer.mandateJws;
  const current = JSON.parse(
    Buffer.from(required(original.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const revised = await signMandate(f.payer.ownerKey, {
    ...current,
    id: `${current.id}-v2`,
    version: 2,
  });
  expect(await f.rt.reloadMandate(revised)).toMatchObject({ ok: true });
  const stale = await f.make({ mandateJws: original });
  expect(stale.activeMandateDigest()).toBeUndefined();
  expect(stale.mandateStatus()).toMatchObject({
    loaded: false,
    failure: "mandate version is below the saved version",
  });
  expect(await stale.reloadMandate(original)).toMatchObject({ ok: false });
  expect((await f.make({ mandateJws: revised })).activeMandateDigest()).toBe(
    f.rt.activeMandateDigest(),
  );
});

it("records a trust question with the gate's rule text and request digest", async () => {
  const f = await controlsFixture();
  const rt = await f.make({
    trust: await TrustStore.load(f.cast.trust.get(principal.name)),
    gates: {
      trust: { levels: ["own-list"], onUnknown: "ask-principal" },
      sink: f.trace.sink("receiver"),
    },
  });
  expect(await rt.receive(await f.signed(1))).toMatchObject({ disposition: "pending-approval" });
  const hold = required(Object.values(rt.pendingTrustRequests())[0]);
  expect(hold).toMatchObject({
    party: sender.party,
    kid: f.peer.actorKey.kid,
    message: { from: { actor: sender.actor } },
  });
  expect(f.trace.events().find((e) => e.kind === "ask-principal")).toMatchObject({
    actionDigest: hold.digest,
    rule: { text: "The sender's key is in no own list accepted for this purpose." },
    chat: { text: expect.stringContaining("this request") },
  });
});

it("correlates an approval question with the held action, and names the mandate rule that asks", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  await f.start(runtime);
  const pending = runtime.pendingApprovals();
  expect(pending).toHaveLength(1);
  const question = f.trace.events().find((event) => event.kind === "ask-principal");
  expect(question).toMatchObject({
    actionDigest: required(pending[0]).actionDigest,
    chat: { text: expect.any(String) },
  });
  // CORE-E-7: every question names the rule that raised it.
  expect(question).toMatchObject({ rule: { id: "urn:rule:catalogue" } });
});

it("installs a representation with its mandate only for covered operations and dates", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const initial = runtime.activeMandateDigest();
  const mandate = JSON.parse(
    Buffer.from(required(f.receiver.mandateJws.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const jws = await signMandate(f.receiver.ownerKey, { ...mandate, version: 2 });
  const representation = {
    type: "RepresentationStatement",
    id: "urn:representation:catalogue",
    party: principal.party,
    actor: principal.actor,
    actorKid: f.receiver.actorKey.kid,
    mandateId: mandate.id,
    mandateVersion: 2,
    operations: [operation.id],
    validFrom: mandate.validFrom,
    validUntil: new Date(f.now().getTime() + 1_000).toISOString(),
    issuedAt: f.now().toISOString(),
  };
  const sign = (draft: typeof representation, key = f.receiver.ownerKey) =>
    signStatement(key, TYP.representation, draft);
  const invalid = [
    await sign({ ...representation, mandateVersion: mandate.version }),
    await sign({ ...representation, mandateId: "urn:mandate:other" }),
    await sign({ ...representation, operations: ["urn:op:outside-mandate"] }),
    await sign({
      ...representation,
      validUntil: new Date(Date.parse(mandate.validUntil) + 1).toISOString(),
    }),
    await sign({ ...representation, actorKid: f.peer.actorKey.kid }),
    await sign(representation, f.peer.ownerKey),
  ];
  for (const proof of invalid) {
    expect(await runtime.reloadMandate(jws, proof)).toEqual({
      ok: false,
      reason: "representation does not match the mandate",
    });
    expect(runtime.activeMandateDigest()).toBe(initial);
  }
  const proof = await sign(representation);
  expect(await runtime.reloadMandate(jws, proof)).toMatchObject({ ok: true });
  expect(required((await f.start(runtime)).outbound[0]).message.evidence).toContainEqual({
    role: "representation",
    format: "jws-compact",
    value: proof,
  });
  f.advance(1_000);
  expect(required((await f.start(runtime)).outbound[0]).message.evidence ?? []).toEqual([]);
});

it("refuses a superseded paired representation at startup", async () => {
  const f = await controlsFixture();
  const mandate = decodeMandate(f.receiver.mandateJws);
  const next = { ...mandate, version: mandate.version + 1 };
  const proof = await signStatement(f.receiver.ownerKey, TYP.representation, {
    type: "RepresentationStatement",
    id: "urn:representation:saved",
    party: principal.party,
    actor: principal.actor,
    actorKid: f.receiver.actorKey.kid,
    mandateId: mandate.id,
    mandateVersion: mandate.version,
    operations: [operation.id],
    validFrom: mandate.validFrom,
    validUntil: mandate.validUntil,
    issuedAt: f.now().toISOString(),
  });
  const runtime = await f.make({
    mandateJws: await signMandate(f.receiver.ownerKey, next),
    mandateRepresentationJws: proof,
  });
  expect(runtime.activeMandateDigest()).toBeUndefined();
  expect(f.ledger.entries().map(({ record }) => record)).not.toContainEqual(
    expect.objectContaining({ type: "grant", kind: "owner-mandate" }),
  );
});

function decodeMandate(jws: string): OwnerMandate {
  return JSON.parse(Buffer.from(required(jws.split(".")[1]), "base64url").toString());
}

it("admits a version-bound representation only while the peer's verified mandate version matches", async () => {
  const f = await controlsFixture();
  f.cast.introduce(sender.name, principal.name);
  const mandate = decodeMandate(f.receiver.mandateJws);
  const binding = {
    type: "RepresentationStatement",
    id: "urn:representation:current",
    party: principal.party,
    actor: principal.actor,
    actorKid: f.receiver.actorKey.kid,
    mandateId: mandate.id,
    mandateVersion: mandate.version,
    operations: [operation.id],
    validFrom: mandate.validFrom,
    validUntil: mandate.validUntil,
    issuedAt: f.now().toISOString(),
  };
  const proof = await signStatement(f.receiver.ownerKey, TYP.representation, binding);
  let version = mandate.version;
  const representationMandate = vi.fn((party: string, actor: string, id?: string) =>
    party === principal.party && actor === principal.actor && id === mandate.id
      ? { ...mandate, version }
      : undefined,
  );
  const peer = new InboundGate({
    identity: sender,
    trust: await TrustStore.load(f.cast.trust.get(sender.name)),
    limits: DEFAULT_LIMITS,
    now: () => f.now().toISOString(),
    record: () => {},
    memory: new GateMemory(),
    agreementTerms: () => undefined,
    gate: { representationMandate },
  });
  const expected = { actor: principal.actor, party: principal.party, operation: operation.id };
  expect(await peer.assessRepresentation(proof, expected)).toMatchObject({ outcome: "accepted" });
  const overlong = await signStatement(f.receiver.ownerKey, TYP.representation, {
    ...binding,
    validUntil: new Date(Date.parse(mandate.validUntil) + 1000).toISOString(),
  });
  expect(await peer.assessRepresentation(overlong, expected)).toMatchObject({
    outcome: "not-accepted",
    reason: "representation-invalid",
  });
  const otherId = "urn:mandate:other";
  const wrongMandate = await signStatement(f.receiver.ownerKey, TYP.representation, {
    ...binding,
    mandateId: otherId,
  });
  representationMandate.mockReturnValueOnce(mandate);
  expect(await peer.assessRepresentation(wrongMandate, expected)).toMatchObject({
    outcome: "not-accepted",
    reason: "representation-invalid",
  });
  expect(representationMandate).toHaveBeenLastCalledWith(principal.party, principal.actor, otherId);
  version++;
  expect(await peer.assessRepresentation(proof, expected)).toMatchObject({
    outcome: "not-accepted",
    reason: "representation-invalid",
  });
});

it("refuses a verified owner approval if the verification clock is invalid", async () => {
  const f = await controlsFixture();
  const answer = await signStatement(f.receiver.ownerKey, TYP.approval, {
    type: "OwnerApproval",
    id: "urn:test:clock:approval",
    issuer: principal.party,
    actor: principal.actor,
    actionDigest: "sha-256:approval",
    conversation: "urn:test:clock:conversation",
    decision: "approve",
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
  });
  const options = {
    trust: await TrustStore.load(f.cast.trust.get(principal.name)),
    actor: principal.actor,
    limits: DEFAULT_LIMITS,
    at: f.now().toISOString(),
  };
  expect(await verifyApproval(answer, options)).toMatchObject({ ok: true });
  expect(await verifyApproval(answer, { ...options, at: "invalid" })).toMatchObject({
    ok: false,
    reason: "malformed",
  });
});

it("consumes a verified answer after host rollback without releasing the held action", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  expect(await f.start(runtime)).toMatchObject({ disposition: "pending-approval", outbound: [] });
  const { actionDigest, conversation } = required(runtime.pendingApprovals()[0]);
  const id = "urn:test:failed-exchange:approval";
  const answer = {
    type: "OwnerApproval",
    id,
    issuer: principal.party,
    actor: principal.actor,
    actionDigest,
    conversation,
    decision: "approve",
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
  };
  const foreign = await signStatement(
    await testKey("failed-exchange/foreign"),
    TYP.approval,
    answer,
  );
  expect(await runtime.submitApproval(foreign, { consumeOnly: true })).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
  expect(runtime.pendingApprovals()).toHaveLength(1);
  const signed = await signStatement(f.receiver.ownerKey, TYP.approval, answer);
  const before = structuredClone(f.store.load().outbox);
  expect(await runtime.submitApproval(signed, { consumeOnly: true })).toMatchObject({
    disposition: "local",
    reason: "execution-failed",
    outbound: [],
  });
  expect(f.store.load().outbox).toEqual(before);
  expect(runtime.pendingApprovals()).toEqual([]);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "approval-consumed", id, actionDigest }),
  );
  const restored = await f.make();
  expect(await restored.submitApproval(signed)).toMatchObject({
    reason: "approval-denied",
    detail: "approval already used",
    outbound: [],
  });
});

describe("a state saved when each mandate id had its own floor (sst-ans.80)", () => {
  /** Mandates of two ids, and a way to save the state as earlier code did. */
  async function legacy() {
    const f = await paymentFixture();
    const base = JSON.parse(
      Buffer.from(required(f.payer.mandateJws.split(".")[1]), "base64url").toString(),
    ) as OwnerMandate;
    const mandate = async (name: string, version: number) => {
      const document = { ...base, id: `urn:mandate:${name}`, version };
      return { jws: await signMandate(f.payer.ownerKey, document), document };
    };
    type Mandate = Awaited<ReturnType<typeof mandate>>;
    const entry = ({ document }: Mandate) => ({
      [document.id]: { version: document.version, digest: digestOf(document) },
    });
    const save = (...saved: Mandate[]) => {
      const state = f.store.load();
      delete state.domain[CURRENT_MANDATE_KEY];
      state.mandateVersions = Object.assign({}, ...saved.map(entry));
      f.store.save(state);
    };
    const start = async ({ jws }: Mandate) =>
      (await f.make({ mandateJws: jws })).activeMandateDigest();
    /** Install each in turn, as earlier code allowed. */
    const install = async (...mandates: Mandate[]) => {
      for (const next of mandates) {
        save();
        expect(await start(next)).toBe(digestOf(next.document));
      }
    };
    return { f, mandate, entry, save, start, install };
  }

  it("takes the mandate its record installed last, whatever the saved order", async () => {
    const { mandate, save, start, install } = await legacy();
    const [a1, b2, a3] = [await mandate("a", 1), await mandate("b", 2), await mandate("a", 3)];
    await install(a1, b2, a3);
    // Replacing A kept its place before B, so B is the last entry.
    save(a3, b2);
    expect(await start(b2)).toBeUndefined();
    expect(await start(a3)).toBe(digestOf(a3.document));

    const [b1, a5] = [await mandate("b", 1), await mandate("a", 5)];
    await install(a1, b1, a5);
    save(a5, b1);
    expect(await start(b1)).toBeUndefined();
    expect(await start(a5)).toBe(digestOf(a5.document));
  });

  it("keeps a current mandate below an older one, then names it in the state", async () => {
    const { f, mandate, entry, save, start, install } = await legacy();
    const [a3, b1] = [await mandate("a", 3), await mandate("b", 1)];
    await install(a3, b1);
    save(a3, b1);
    // Without a record that shows it, no saved mandate is excused.
    const saved = { ...entry(a3), ...entry(b1) };
    const failure = ({ document }: typeof a3) =>
      savedVersionFailure(saved, document, digestOf(document), undefined);
    expect(failure(b1)).toBe("mandate version is below the saved version");
    expect(failure(a3)).toBeUndefined();
    const changed = { ...b1.document, validUntil: "2026-12-31T00:00:00Z" };
    expect(
      await start({ jws: await signMandate(f.payer.ownerKey, changed), document: changed }),
    ).toBeUndefined();
    save(a3, b1);
    expect(await start(b1)).toBe(digestOf(b1.document));
    expect(f.store.load().domain[CURRENT_MANDATE_KEY]).toEqual({
      id: b1.document.id,
      ...entry(b1)[b1.document.id],
    });
    expect(await start(a3)).toBeUndefined();
    expect(await start(b1)).toBe(digestOf(b1.document));

    // Its replacement must pass every saved version.
    const runtime = await f.make({ mandateJws: b1.jws });
    for (const version of [2, 3])
      expect(await runtime.reloadMandate((await mandate("b", version)).jws)).toMatchObject({
        ok: false,
      });
    const b4 = await mandate("b", 4);
    expect(await runtime.reloadMandate(b4.jws)).toMatchObject({ ok: true });
    expect(await start(b1)).toBeUndefined();
    expect(await start(b4)).toBe(digestOf(b4.document));
  });

  it("refuses an unknown mandate at the saved version, at startup as in a reload", async () => {
    const { f, mandate, start } = await legacy();
    const [a3, c3, c4] = [await mandate("a", 3), await mandate("c", 3), await mandate("c", 4)];
    expect(await start(a3)).toBe(digestOf(a3.document));
    expect((await f.make({ mandateJws: c3.jws })).mandateStatus()).toMatchObject({
      loaded: false,
      failure: "different mandate at saved version 3; use the saved mandate or a higher version",
    });
    expect(await start(a3)).toBe(digestOf(a3.document));
    expect(await start(c4)).toBe(digestOf(c4.document));
    expect(await start(a3)).toBeUndefined();
  });

  it("does not take a mandate from rows after the saved ledger head", async () => {
    const { f, mandate, save, start } = await legacy();
    const directory = mkdtempSync(join(tmpdir(), "mandate-head-"));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const open = () => new FileLedger(join(directory, "ledger"));
    const [a1, b2] = [await mandate("a", 1), await mandate("b", 2)];
    save();
    f.store.save({ ...f.store.load(), ledgerAuditHead: LEDGER_GENESIS });
    f.replaceLedger(open());
    for (const next of [a1, b2]) {
      const runtime = await f.make({ mandateJws: next.jws });
      expect(runtime.activeMandateDigest()).toBe(digestOf(next.document));
      // A file ledger takes the startup rows with the first write.
      runtime["ensureRecordWritable"]();
      await runtime.checkpoint();
      f.replaceLedger(open());
    }
    save(a1, b2);
    // A crash left this row behind the saved state, and recovery will drop it.
    const { record, statement } = required(
      f.ledger
        .entries()
        .find(({ record }) => record.type === "grant" && record.digest === digestOf(a1.document)),
    );
    f.ledger.append(record, a1.document.validFrom, statement);
    f.replaceLedger(open());
    expect(await start(a1)).toBeUndefined();
    f.replaceLedger(open());
    expect(await start(b2)).toBe(digestOf(b2.document));
  });
});
