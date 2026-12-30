// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 CI fixes)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-22)
// AUTHORED-BY Claude Opus 5.6
import type { OdrlRule } from "@jeswr/solid-odrl";
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { ActionIntent, AnyMessage, AuthorisationDecision } from "../src/core/types.js";
import { ruleSchema } from "../src/derive/rules.js";
import type { ProofSystem } from "../src/derive/verifiers.js";
import { type ContextItem, factProvenance, GateMemory } from "../src/gates/common.js";
import { type OutboundDeps, OutboundGate } from "../src/gates/outbound.js";
import { actionDigest } from "../src/mechanisms/mandate.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { PaymentAgreementNode } from "../src/model/payment.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import { mandateOf, signClaim } from "../src/scenarios/common.js";
import { BASELINE } from "../src/suites/baseline.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { TrustResolver } from "../src/trust/resolver.js";

const now = "2026-11-13T09:00:00.000Z";
const validUntil = "2026-11-14T09:00:00.000Z";
const actor = "urn:payer:agent";
const owner = "urn:payer";
const bank = "urn:bank";
const payee = "urn:merchant";
const purpose = "urn:purpose:pay";
const task = "urn:task:pay";
const target = "urn:op:pay";
const account = "urn:account:merchant";
const binding = "urn:statement:account";
const invoice = "urn:invoice";
const resolver = new TrustResolver({
  principal: owner,
  trust: await TrustStore.load({ version: 1, owner, keys: [], sourceAuthority: [] }),
  name: String,
  ownList: [{ party: bank, tasks: [target] }],
});
const listing = async (ownList: ConstructorParameters<typeof TrustResolver>[0]["ownList"]) =>
  new TrustResolver({
    principal: owner,
    trust: await TrustStore.load({ version: 1, owner, keys: [], sourceAuthority: [] }),
    name: String,
    ownList,
  });
const unlisted = await listing([]);
const blocking = await listing([{ party: bank, tasks: [target], block: true }]);
const approval = { id: "urn:approval", decision: "approve" as const };
const budget = { task, maxSteps: 4, maxActions: 2, actionWindowMs: 60_000 };
const combinedApproval = {
  ...approval,
  payment: { termsDigest: "sha-256:terms", orderDigest: "sha-256:order", taskBudget: budget },
};

function fixture(
  options: Partial<OutboundDeps> = {},
  {
    allowAccount = true,
    limited = true,
    requiredRole,
  }: { allowAccount?: boolean; limited?: boolean; requiredRole?: string } = {},
) {
  const intent: ActionIntent = {
    action: "pay",
    operation: target,
    target,
    recipient: bank,
    purpose,
    conversation: task,
    parameters: {
      amount: 600,
      currency: "GBP",
      reference: invoice,
      payee,
      account,
      agreement: "sha-256:terms",
      instalment: 1,
      validUntil,
    },
  };
  const permission: OdrlRule = { type: "permission", action: "pay" as OdrlRule["action"], target };
  const rule = {
    ...permission,
    id: "urn:rule:spend",
    ...(requiredRole
      ? { approvals: { roles: [requiredRole], count: 1, distinctFromRequester: false } }
      : {}),
    ...(limited
      ? { limit: { perAction: 500, perPeriod: 2000, period: "calendar-month", currency: "GBP" } }
      : {}),
  };
  const mandate = mandateOf(
    "pay",
    // The rule for passing data on covers the papers that go with the payment.
    [rule, { ...permission, action: "distribute" }],
    [permission],
  )({
    owner,
    actor,
    validFrom: now,
    validUntil,
  });
  const decision: AuthorisationDecision = {
    type: "authorisation-decision",
    at: now,
    action: intent,
    actionDigest: actionDigest(intent),
    decider: actor,
    policy: { id: mandate.autonomous.id, digest: digestOf(mandate.autonomous), evaluator: "test" },
    matchedRule: rule.id,
    outcome: "permit",
    basis: "autonomous",
    reason: "within-mandate",
  };
  const memory = new GateMemory();
  const admit = (item: ContextItem) => {
    const fact = { ...item, ...factProvenance(item.source, item.authorities ?? []) };
    memory.enter(task, fact);
    memory.facts.set(item.id, fact);
  };
  memory.rememberIdentifiers(task, [payee, invoice]);
  admit({
    id: binding,
    label: "Merchant account",
    claimType: "payee-account",
    source: bank,
    digest: "sha-256:account",
    kind: "statement",
    accepted: true,
    statement: { payee, account },
    terms: {
      policy: {
        id: "urn:terms:account",
        permissions: allowAccount
          ? [{ type: "permission", action: "distribute", target: binding }]
          : [{ type: "permission", action: "use", target: binding }],
      },
    },
  });
  const agreement = PaymentAgreementNode.create({
    digest: "sha-256:terms",
    service: "Test service",
    payee,
    amount: "600",
    currency: "GBP",
    validFrom: now,
    validUntil: "2026-11-15T09:00:00.000Z",
    offerProof: "offer",
    acceptanceProof: "acceptance",
  });
  const trace = new TraceRecorder();
  const gate = new OutboundGate({
    identity: { actor, party: owner },
    now: () => now,
    mandate: () => mandate,
    memory,
    isReplyTo: () => false,
    offerTerms: () => undefined,
    paymentSpent: () => 0,
    paymentRecord: () => ({
      agreement,
      offeror: payee,
      proofsVerified: true,
      inEffect: true,
      ordered: () => false,
    }),
    ...options,
    gate: {
      configuration: BASELINE,
      taskId: task,
      sink: trace.sink("payer"),
      resolver,
      ...options.gate,
    },
  });
  const asks = () => trace.events().filter((e) => e.kind === "ask-principal");
  const lastCheck = () => trace.events().findLast((e) => e.kind === "check");
  const release: typeof gate.release = (
    intent,
    decision,
    evidence,
    budgetExceeded,
    approval,
    mayAskBudget,
    actionApprovalUnavailable,
  ) =>
    gate.release(
      intent,
      decision,
      evidence,
      budgetExceeded,
      approval,
      mayAskBudget,
      actionApprovalUnavailable,
      { rule, withApproval: false },
    );
  const events = () => trace.events();
  return { gate, release, intent, decision, admit, asks, lastCheck, events, memory };
}

it.each([
  true,
  false,
])("even an approved payment needs an exact running balance (limit %s)", async (limited) => {
  const f = fixture(
    {
      personApproved: () => true,
      paymentApprovalMatches: () => true,
      paymentSpent: () => Number.MAX_SAFE_INTEGER,
    },
    { limited },
  );
  expect(f.release(f.intent, f.decision, [], false, approval)).toMatchObject({
    outcome: "stop",
    decision: { reason: "limit-exceeded" },
  });
  expect(f.asks()).toEqual([]);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it("stops an otherwise held payment when the task budget cannot be asked about", async () => {
  const f = fixture();
  expect(f.release(f.intent, f.decision, [], budget, undefined, false)).toMatchObject({
    outcome: "stop",
    decision: { reason: "budget-exceeded" },
  });
  expect(f.lastCheck()).toMatchObject({
    check: "limits-approval",
    verdict: "fail",
    reason: "budget-exceeded",
  });
  expect(f.asks()).toEqual([]);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it("still stops on retry with a valid combined approval", async () => {
  const f = fixture({ personApproved: () => true, paymentApprovalMatches: () => true });
  expect(f.release(f.intent, f.decision, [], budget, combinedApproval, false)).toMatchObject({
    outcome: "stop",
    decision: { reason: "budget-exceeded" },
  });
  expect(f.asks()).toEqual([]);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it.each([
  ["maxSteps", 5],
  ["maxActions", 3],
  ["actionWindowMs", 120_000],
] as const)("asks again when only the approved %s differs", async (field, value) => {
  const f = fixture({ personApproved: () => true, paymentApprovalMatches: () => true });
  const result = f.release(f.intent, f.decision, [], budget, {
    ...combinedApproval,
    payment: { ...combinedApproval.payment, taskBudget: { ...budget, [field]: value } },
  });
  expect(result).toMatchObject({ outcome: "ask-principal", paymentBudget: budget });
  expect(f.asks()).toHaveLength(1);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it.each([
  ["an unmatched order binding", false, "approve"],
  ["a refusal", true, "deny"],
] as const)("asks again when a matching budget scope comes with %s", async (_, matches, decision) => {
  const f = fixture({ personApproved: () => true, paymentApprovalMatches: () => matches });
  const result = f.release(f.intent, f.decision, [], budget, {
    ...combinedApproval,
    decision,
  });
  expect(result).toMatchObject({ outcome: "ask-principal", paymentBudget: budget });
  expect(f.asks()).toHaveLength(1);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it("holds an autonomous payment at the task budget until the combined approval releases it", async () => {
  let approved = false;
  const f = fixture(
    {
      personApproved: () => approved,
      paymentApprovalMatches: () => approved,
    },
    { limited: false },
  );
  const held = f.release(f.intent, f.decision, [], budget);
  expect(held).toMatchObject({ outcome: "ask-principal", paymentBudget: budget });
  expect(held.verdicts).toContainEqual(expect.objectContaining({ check: "P6", verdict: "pass" }));
  expect(f.asks().at(-1)?.chat?.text).toContain("task budget of 4 proposal steps");
  expect(f.asks().at(-1)?.chat?.text).toContain(
    "This exception covers this exact payment once in any action window until the approval expires.",
  );
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
  approved = true;
  expect(f.release(f.intent, f.decision, [], budget, combinedApproval).outcome).toBe("go");
  await expect(f.gate.paymentOrder(f.intent)).resolves.toBeDefined();
});

it("still requires an admitted role after owner approval of the payment", async () => {
  const role = "urn:role:finance";
  let approvedOrder = false;
  let approvedRole = false;
  const f = fixture(
    {
      organisationApprovals: () => (approvedRole ? "pass" : "missing"),
      personApproved: () => approvedOrder,
      paymentApprovalMatches: () => approvedOrder,
    },
    { requiredRole: role },
  );
  expect(f.release(f.intent, f.decision).outcome).toBe("ask-principal");
  expect(f.asks().map((e) => e.chat?.text)).toEqual([expect.stringContaining("May I pay 600 GBP")]);
  expect(f.asks().at(-1)?.chat?.text).toContain(
    `After you approve, approval from ${role} is still required.`,
  );
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
  approvedOrder = true;
  expect(f.release(f.intent, f.decision, [], false, approval).outcome).toBe("ask-principal");
  expect(f.asks().at(-1)?.chat?.text).toContain(`To ${role}:`);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
  approvedRole = true;
  expect(f.release(f.intent, f.decision, [], false, approval).outcome).toBe("go");
});

it("still requires the CORE-OUT-8 approval after the exact order is approved", async () => {
  let approvedOrder = false;
  let attested = false;
  const f = fixture(
    {
      personApproved: () => approvedOrder,
      paymentApprovalMatches: () => approvedOrder,
      demandedApproval: () => ({
        approval: "urn:approval:stronger",
        label: "a witnessed approval",
        ...(attested ? { approvedBy: approval.id } : {}),
      }),
    },
    { limited: false },
  );
  expect(f.release(f.intent, { ...f.decision, outcome: "approval-required" }).outcome).toBe(
    "ask-principal",
  );
  expect(f.asks().map((e) => e.chat?.text)).toEqual([expect.stringContaining("May I pay 600 GBP")]);
  expect(f.asks().at(-1)?.chat?.text).toContain(
    "After you approve, a witnessed approval is still required.",
  );
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
  approvedOrder = true;
  expect(f.release(f.intent, f.decision, [], false, approval).outcome).toBe("ask-principal");
  expect(f.asks().at(-1)?.chat?.text).toContain("a witnessed approval");
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
  attested = true;
  expect(f.release(f.intent, f.decision, [], false, approval).outcome).toBe("go");
});

it.each([
  "recipient",
  "account data terms",
  "mandate status",
] as const)("does not expose a held payment when %s fails", async (failure) => {
  const f = fixture(
    {
      ...(failure === "recipient" ? { recipientPinned: () => false } : {}),
      ...(failure === "mandate status"
        ? {
            gate: {
              mandateCredential: {
                outbound: () => "mandate-withdrawn",
                check: async () => undefined,
              },
            },
          }
        : {}),
    },
    { allowAccount: failure !== "account data terms" },
  );
  expect(f.release(f.intent, f.decision).outcome).toBe("stop");
  const check = { recipient: "recipient", "account data terms": "P4", "mandate status": "P5" }[
    failure
  ];
  expect(f.lastCheck()).toMatchObject({ check, verdict: "fail" });
  expect(f.asks()).toEqual([]);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it("stops before asking where the evidence would disclose more than the recipient needs", async () => {
  const rule = ruleSchema.parse({
    id: "urn:rule:threshold",
    output: "threshold",
    inputsFrom: [bank],
    template: "threshold",
    params: { input: "balance", operator: "gte", value: 0 },
  });
  const proof: ProofSystem = {
    method: "test",
    kind: "test-double",
    binds: ["rule"],
    issue: vi.fn(),
    issuerKeygen: vi.fn(),
    prove: vi.fn(),
    verify: vi.fn(),
  };
  const f = fixture({
    gate: {
      actionClaims: [{ action: "pay", claims: ["threshold"] }],
      rules: [rule],
      acceptedProofs: [
        {
          rule: rule.id,
          purposes: [purpose],
          assurance: "proved",
          method: proof.method,
          binds: proof.binds,
        },
      ],
      proofSystems: new Map([[proof.method, proof]]),
    },
  });
  f.admit({
    id: "urn:request",
    label: "Proof request",
    claimType: "derivation.request",
    source: bank,
    digest: "sha-256:request",
    kind: "statement",
    accepted: true,
    statement: {
      value: { purpose, rule: rule.id, ruleDigest: digestOf(rule), assurances: ["proved"] },
    },
  });
  const evidence = await signClaim(await testKey("held-payment/disclosure"), {
    claimType: "balance",
    method: "recorded-by-authority",
  });
  expect(
    f.release(f.intent, f.decision, [
      { role: "credential", format: "jws-compact", value: evidence },
    ]),
  ).toMatchObject({
    outcome: "stop",
    decision: { reason: "excessive-scope" },
  });
  expect(f.lastCheck()).toMatchObject({
    check: "disclosure",
    verdict: "fail",
    reason: "excessive-scope",
  });
  expect(f.asks()).toEqual([]);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it.each([
  [true, "limit-exceeded"],
  [false, "approval-required"],
] as const)("records an ask when the owner's approval is stale (payment limited: %s)", async (limited, reason) => {
  const f = fixture(
    { personApproved: () => true, paymentApprovalMatches: () => false },
    { limited },
  );
  const result = f.release(
    f.intent,
    {
      ...f.decision,
      basis: "owner-approval",
      approval: approval.id,
    },
    [],
    false,
    approval,
  );
  expect(result.outcome).toBe("ask-principal");
  expect(f.lastCheck()).toMatchObject({
    check: "limits-approval",
    verdict: "ask-principal",
    reason,
  });
  expect(f.lastCheck()?.caption).not.toContain("approved this exact action");
  expect(f.asks()).toHaveLength(1);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it("asks about the task budget if a previously approved order now needs an exception", async () => {
  const f = fixture({ personApproved: () => true, paymentApprovalMatches: () => true });
  const result = f.release(f.intent, f.decision, [], budget, approval);
  expect(result).toMatchObject({ outcome: "ask-principal", paymentBudget: budget });
  expect(f.asks().at(-1)?.chat?.text).toContain(
    "task budget of 4 proposal steps and 2 actions per 60 seconds",
  );
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

// sst-3542: the gate scaled every amount by 100, whatever the currency.
it.each([
  // [currency, limit, spent so far in minor units, amount, over the limit]
  ["JPY", 500, 0, 500, false],
  ["JPY", 500, 0, 501, true],
  ["JPY", 500, 0, 499.999, true],
  // 1,600 yen are spent: 500 more go over the 2,000 yen of the period. Scaled by 100, the limit let them go.
  ["JPY", 500, 1600, 500, true],
  ["KWD", 1.5, 0, 1.5, false],
  ["KWD", 1.5, 0, 1.501, true],
  // Rounded to two digits this was 1.50 and passed.
  ["KWD", 1.5, 0, 1.504, true],
  ["KWD", 1.5, 1_999_000, 1, false],
  ["KWD", 1.5, 1_999_001, 1, true],
  ["GBP", 500, 150_000, 500, false],
  ["GBP", 500, 150_001, 500, true],
  // No minor unit is known, so no amount fits the limit.
  ["XXX", 500, 0, 1, true],
])("limits a payment in %s to %s with %s spent: %s is over %s", (currency, perAction, spent, amount, over) => {
  const f = fixture({ paymentSpent: () => spent });
  const intent = { ...f.intent, parameters: { ...f.intent.parameters, amount, currency } };
  const limit = { perAction, perPeriod: 2000, period: "calendar-month" as const, currency };
  expect(f.gate["paymentExceedsLimit"](intent, "urn:rule:spend", limit, now)).toBe(over);
});

// CORE-C-3a: a budget that no approval can raise stops the action, so no person is asked first.
it.each([
  true,
  false,
])("asks for a person's decision only when the action can still go (over budget: %s)", (over) => {
  const f = fixture({
    mandate: () =>
      mandateOf("person", [
        { type: "permission", action: "pay" as OdrlRule["action"], target },
        { type: "permission", action: "use", target },
      ])({ owner, actor, validFrom: now, validUntil }),
    gate: { personDecisions: [{ action: "use", claims: [] }] as never },
  });
  const intent = { ...f.intent, action: "use" as const, parameters: {} };
  const decision = {
    ...f.decision,
    action: intent,
    actionDigest: actionDigest(intent),
    outcome: "approval-required" as const,
  };
  expect(f.release(intent, decision, [], over)).toMatchObject(
    over
      ? { outcome: "stop", decision: { reason: "budget-exceeded" } }
      : { outcome: "ask-principal" },
  );
  expect(f.asks()).toHaveLength(over ? 0 : 1);
});

/** An action that a person decides, with whatever approval rule and state the case needs. */
function personDecides(
  options: Partial<OutboundDeps> = {},
  approvals?: { roles: string[]; count: number },
) {
  const use: OdrlRule = { type: "permission", action: "use", target };
  const f = fixture({
    ...options,
    mandate: () =>
      mandateOf("person", [use, { ...use, action: "pay" as OdrlRule["action"] }])({
        owner,
        actor,
        validFrom: now,
        validUntil,
      }),
    gate: { personDecisions: [{ action: "use", claims: [] }] as never, ...options.gate },
  });
  const intent = { ...f.intent, action: "use" as const, parameters: {} };
  const decision = {
    ...f.decision,
    action: intent,
    actionDigest: actionDigest(intent),
    outcome: "approval-required" as const,
  };
  const release = (over: boolean) =>
    f.gate.release(intent, decision, [], over, undefined, true, undefined, {
      rule: { ...use, id: "urn:rule:use", ...(approvals && { approvals }) } as never,
      withApproval: !!approvals,
    });
  return { ...f, intent, release };
}

// The first stop in the order of section 5.3 gives the reason, whatever else would stop it.
it.each([
  ["mismatch", "approval-mismatch"],
  ["invalid", "not-authorised"],
] as const)("stops for a %s approval before the budget that nobody can raise", (state, reason) => {
  const f = personDecides(
    { organisationApprovals: () => state },
    { roles: ["urn:role:finance"], count: 1 },
  );
  expect(f.release(true)).toMatchObject({ outcome: "stop", decision: { reason } });
  expect(f.lastCheck()).toMatchObject({ check: "limits-approval", verdict: "fail", reason });
  expect(f.asks()).toEqual([]);
});

// RL-8 lets a person rely on a self-made statement, but not when the action stops anyway.
it.each([
  ["mismatch", false, "approval-mismatch"],
  ["invalid", false, "not-authorised"],
  ["missing", true, "budget-exceeded"],
  ["missing", false, undefined],
] as const)("asks about a self-made statement only past the approvals (%s, over budget %s)", (state, over, reason) => {
  const f = personDecides(
    {
      organisationApprovals: () => state,
      gate: { personMayRelyOn: ["skill"], actionClaims: [{ action: "use", claims: ["skill"] }] },
    },
    { roles: ["urn:role:finance"], count: 1 },
  );
  const statement = { id: "urn:test:skill", claimType: "skill", issuer: bank, subject: bank };
  f.memory.relianceHolds[`${task}|${statement.id}`] = {
    task,
    statement,
    digest: digestOf(statement),
    reason: "method-not-accepted",
  };
  expect(f.release(over)).toMatchObject(
    reason
      ? { outcome: "stop", decision: { reason } }
      : { outcome: "ask-principal", decision: { reason: "method-not-accepted" } },
  );
  expect(f.asks()).toHaveLength(reason ? 0 : 1);
});

it("names the first question of a combined one as the reason for the hold", () => {
  const f = fixture({}, { limited: false });
  // The mandate asks about the payment itself (P6), and the task budget needs an exception too.
  const result = f.release(f.intent, { ...f.decision, outcome: "approval-required" }, [], budget);
  expect(result).toMatchObject({
    outcome: "ask-principal",
    paymentBudget: budget,
    decision: { outcome: "approval-required", reason: "approval-required" },
  });
  const first = result.verdicts.find(({ verdict }) => verdict === "ask-principal");
  expect(first).toMatchObject({ check: "P6", reason: "approval-required" });
  expect(f.events().filter((e) => e.kind === "decision")).toMatchObject([
    { outcome: "ask-principal", reason: "approval-required" },
  ]);
  expect(f.asks()).toHaveLength(1);
});

it.each([
  ["no own-list pin", { recipientPinned: () => false }, "source-unknown"],
  ["no route to it", { gate: { resolver: unlisted } }, "lookup-failed"],
  ["a block", { gate: { resolver: blocking } }, "not-authorised"],
] as const)("stops an action with the recipient's own reason: %s", (_, options, reason) => {
  const f = personDecides(options);
  expect(f.release(false)).toMatchObject({ outcome: "stop", decision: { reason } });
  expect(f.lastCheck()).toMatchObject({ check: "recipient", reason });
  expect(f.events().at(-1)).toMatchObject({ kind: "decision", outcome: "stop", reason });
});

it.each([
  [true, "lookup-failed"],
  [false, "source-unknown"],
])("stops a message with the recipient's own reason (pinned: %s)", (pinned, reason) => {
  const f = fixture({ recipientPinned: () => pinned, gate: { resolver: unlisted } });
  f.memory.rememberIdentifiers(task, ["urn:their:request"]);
  const message = {
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:our:refusal",
    conversation: task,
    kind: "refuse",
    from: { actor, onBehalfOf: owner },
    to: { actor: "urn:bank:agent", party: bank },
    createdAt: now,
    expiresAt: validUntil,
    body: { ref: "urn:their:request", reason: "not-authorised" },
  } as AnyMessage;
  expect(f.gate.checkMessage(message, { operation: target })).toMatchObject({
    outcome: "stop",
    reason,
  });
  expect(f.events().at(-1)).toMatchObject({ kind: "decision", outcome: "stop", reason });
});

const unavailable = "Action-level approval is unavailable for prose replies.";

it("records the payment checks and the exceeded limit when no approval can be asked for", async () => {
  const f = fixture();
  const stopped = f.release(f.intent, f.decision, [], false, undefined, true, unavailable);
  expect(stopped).toMatchObject({
    outcome: "stop",
    decision: { outcome: "deny", reason: "approval-required" },
  });
  const held = fixture();
  const asked = held.release(held.intent, held.decision, [], false, undefined, true);
  const payment = asked.verdicts.filter(({ check }) => /^P\d$/.test(check));
  expect(payment.at(-1)).toMatchObject({ verdict: "ask-principal", reason: "limit-exceeded" });
  expect(stopped.verdicts).toEqual(
    payment.map((v) => (v.verdict === "ask-principal" ? { ...v, verdict: "fail" } : v)),
  );
  expect(f.asks()).toEqual([]);
  await expect(f.gate.paymentOrder(f.intent)).rejects.toThrow("Payment was not checked");
});

it("records which stronger approval was asked for when it cannot be asked for", () => {
  const f = fixture(
    {
      personApproved: () => true,
      paymentApprovalMatches: () => true,
      demandedApproval: () => ({
        approval: "urn:approval:stronger",
        label: "a witnessed approval",
      }),
    },
    { limited: false },
  );
  expect(f.release(f.intent, f.decision, [], false, approval, true, unavailable)).toMatchObject({
    outcome: "stop",
    decision: { outcome: "deny", reason: "approval-required" },
  });
  expect(f.lastCheck()).toMatchObject({
    check: "limits-approval",
    verdict: "fail",
    caption: expect.stringContaining("asked for a witnessed approval"),
  });
  expect(f.asks()).toEqual([]);
});
