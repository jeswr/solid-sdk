// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
// AUTHORED-BY Codex GPT-6.1 Sol (sst-ans.252)
import { AgentRuntime, MemoryLedger } from "@jeswr/agent-reference/host";
import { decodeJwt } from "jose";
import { expect, it, vi } from "vitest";
import { approval, approveFaceCheck, session, validateTrace } from "./helpers/host.js";

const lender = "org:north";

it("reports a waiting mortgage decision without classifying the approval as failed", async () => {
  const { host, sign } = await session();
  await host.tools.compareLenders();
  await host.tools.applyForDecision(lender);
  await approveFaceCheck(host, sign);
  const ask = approval(host);
  const invoke = vi.spyOn(AgentRuntime.prototype, "invokeUnderAgreement").mockResolvedValueOnce({
    disposition: "pending-agreement",
    outbound: [],
    decisions: [],
  });
  try {
    const jws = await sign(host.approvalDraft(ask, "approve"), "awp-approval+jws");
    expect(await host.answer(ask, jws)).toMatchObject({ mortgage: { status: "waiting" } });
    expect(invoke).toHaveBeenCalledOnce();
  } finally {
    invoke.mockRestore();
  }
});

it("compares signed products and releases only the approved evidence for a signed decision", async () => {
  const { host, sign, hostSign } = await session();
  const offers = await host.tools.compareLenders();
  expect(offers.map(({ id }) => id)).toEqual(["org:north", "org:canal", "org:mill"]);
  expect(offers[2]).toMatchObject({ product: "Tracker", rateType: "tracker", fixedYears: 0 });
  expect(JSON.stringify(offers)).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]+/);
  expect(await host.tools.applyForDecision(lender)).toMatchObject({ status: "face-check" });
  expect(await host.admitFaceCheck("")).toMatchObject({
    status: "blocked",
    reason: "approval-mismatch",
  });
  expect(await approveFaceCheck(host, sign)).toMatchObject({ status: "approval" });
  expect(hostSign.mock.calls.map(([, kind]) => kind)).toEqual([
    "awp-mandate+jws",
    "awp-representation+jws",
  ]);
  const ask = approval(host);
  if (!ask.disclosure) throw new Error("The gate did not describe the evidence release");
  const { offered, withheld } = ask.disclosure;
  expect(offered.map(({ claimType }) => claimType)).toEqual([
    "deposit.balance",
    "income.gross.monthly-series",
  ]);
  expect(withheld).toContain("income.national-insurance");
  const jws = await sign(host.approvalDraft(ask, "approve"), "awp-approval+jws");
  const answer = await host.answer(ask, jws);
  expect(answer.mortgage).toMatchObject({
    status: "decided",
    decision: { lender, amount: 272_000, currency: "USD", binding: false },
    sent: offered,
  });
  expect(host.pending()).toEqual([]);
  const trace = await host.trace();
  validateTrace(trace);
  expect(trace.standIns).toContainEqual(
    expect.objectContaining({
      replacedBy: expect.stringMatching(/simulated face check/i),
    }),
  );
  const sent = trace.events.filter(
    ({ agent, kind, packet }) =>
      agent === "errand" && kind === "message-out" && packet?.kind === "deliver",
  );
  expect(sent).toHaveLength(1);
  expect(sent[0]?.actionDigest).toBe(ask.actionDigest);
  const evidence = sent[0]?.packet?.layers.evidence.raw as { id: string; claimType: string }[];
  expect(evidence.map(({ id }) => id).sort()).toEqual(ask.intent.parameters.evidence);
  expect(evidence.map(({ claimType }) => claimType).sort()).toEqual(
    offered.map(({ claimType }) => claimType),
  );
  expect(JSON.stringify(sent)).not.toContain("income.national-insurance");
  const decision = trace.events.find(
    ({ agent, kind, packet }) =>
      agent === "https://northbank.example/#org" &&
      kind === "message-out" &&
      packet?.kind === "deliver",
  );
  expect(decision?.packet?.layers.evidence.raw).toContainEqual(
    expect.objectContaining({
      issuer: "https://northbank.example/#org",
      claimType: "mortgage.decision-in-principle",
      method: "decided-by-authority",
      decision: {
        operation: expect.any(String),
        amount: 272_000,
        currency: "USD",
        binding: false,
        note: expect.any(String),
      },
    }),
  );
  const outline = trace.events
    .filter(
      ({ kind, outcome }) =>
        ["propose", "ask-principal", "message-out"].includes(kind) ||
        ["ask-principal", "ask-more", "stop"].includes(outcome ?? ""),
    )
    .map(({ agent, part, kind, outcome, reason, packet }) =>
      [agent, part, kind, outcome, reason, packet?.kind].filter(Boolean).join(" | "),
    );
  expect(outline).toMatchInlineSnapshot(`
    [
      "errand | core | propose",
      "errand | transport | message-out | invoke",
      "https://mortgage-index.example/#org | transport | message-out | deliver",
      "errand | core | propose",
      "errand | transport | message-out | invoke",
      "https://mortgage-index.example/#org | transport | message-out | deliver",
      "errand | core | propose",
      "errand | transport | message-out | invoke",
      "https://harbourbank.example/#org | inbound-gate | decision | ask-more | assurance-insufficient",
      "https://harbourbank.example/#org | transport | message-out | challenge",
      "errand | core | propose",
      "errand | outbound-gate | decision | ask-principal | approval-required",
      "errand | principal | ask-principal",
      "https://id-provider.example/#org | core | propose",
      "errand | transport | message-out | invoke",
      "https://harbourbank.example/#org | core | propose",
      "https://harbourbank.example/#org | transport | message-out | deliver",
      "errand | core | propose",
      "errand | transport | message-out | propose",
      "https://northbank.example/#org | core | propose",
      "https://northbank.example/#org | transport | message-out | propose",
      "errand | core | propose",
      "errand | outbound-gate | decision | ask-principal | approval-required",
      "errand | principal | ask-principal",
      "errand | transport | message-out | accept",
      "errand | transport | message-out | deliver",
      "https://northbank.example/#org | transport | message-out | receipt",
      "errand | core | propose",
      "errand | transport | message-out | invoke",
      "https://northbank.example/#org | core | propose",
      "https://northbank.example/#org | transport | message-out | deliver",
    ]
  `);
}, 60_000);

it("denies the first exact action and asks again before sharing less", async () => {
  const { host, sign } = await session();
  await host.tools.applyForDecision(lender);
  await approveFaceCheck(host, sign);
  const first = approval(host);
  const approveFirst = await sign(host.approvalDraft(first, "approve"), "awp-approval+jws");
  const deny = await sign(host.approvalDraft(first, "deny"), "awp-approval+jws");
  expect(await host.shareLess(first, deny, ["income.gross.monthly-series"])).toEqual({
    status: "blocked",
    reason: "invalid-terms",
  });
  expect(await host.shareLess(first, approveFirst, ["deposit.balance"])).toMatchObject({
    status: "blocked",
  });
  expect(await host.shareLess(first, deny, ["deposit.balance"])).toMatchObject({
    status: "approval",
  });
  const second = approval(host);
  expect(second.actionDigest).not.toBe(first.actionDigest);
  expect(second.disclosure?.offered.map(({ claimType }) => claimType)).toEqual([
    "income.gross.monthly-series",
  ]);
  expect((await host.answer(second, approveFirst)).outbound).toEqual([]);
  expect(approval(host).actionDigest).toBe(second.actionDigest);
  const approve = await sign(host.approvalDraft(second, "approve"), "awp-approval+jws");
  expect((await host.answer(second, approve)).mortgage).toMatchObject({
    status: "decided",
    sent: second.disclosure?.offered,
  });
  const trace = await host.trace();
  expect(
    trace.events
      .filter(
        ({ approvalDecision, actionDigest }) =>
          approvalDecision &&
          [first.actionDigest, second.actionDigest].includes(actionDigest ?? ""),
      )
      .map(({ actionDigest, approvalDecision }) => [actionDigest, approvalDecision]),
  ).toEqual([
    [first.actionDigest, "deny"],
    [second.actionDigest, "approve"],
  ]);
  expect(
    trace.events
      .filter(
        ({ agent, kind, packet }) =>
          agent === "errand" && kind === "message-out" && packet?.kind === "deliver",
      )
      .map(({ actionDigest }) => actionDigest),
  ).toEqual([second.actionDigest]);
}, 60_000);

it("waits for the face check and refuses a challenge outside its window", async () => {
  const { host, sign, advance } = await session();
  expect(await host.tools.applyForDecision(lender)).toMatchObject({ status: "face-check" });
  expect(host.pending()).toMatchObject([{ kind: "face-check", simulated: true }]);
  const [ask] = host.pending();
  if (!ask) throw new Error("Expected a face-check question");
  expect(await host.answer(ask, "")).toMatchObject({
    reason: "assurance-insufficient",
    outbound: [],
  });
  expect((await host.trace()).events.some(({ packet }) => packet?.kind === "deliver")).toBe(false);
  const signed = await sign(host.approvalDraft(ask, "approve"), "awp-approval+jws");
  advance(2 * 3_600_000);
  expect(await host.admitFaceCheck(signed)).toMatchObject({ status: "blocked", reason: "expired" });
  expect(host.pending()).toEqual([]);
}, 120_000);

it("refuses an authentic face attestation for another action and keeps the current ask pending", async () => {
  const { host, sign } = await session();
  const submit = vi.spyOn(AgentRuntime.prototype, "submitApproval");
  let previous: string | undefined;
  try {
    expect(await host.tools.applyForDecision(lender)).toEqual({ status: "face-check" });
    expect(await approveFaceCheck(host, sign)).toEqual({ status: "approval" });
    previous = submit.mock.calls[0]?.[1]?.evidence?.[0]?.value;
  } finally {
    submit.mockRestore();
  }
  if (!previous) throw new Error("The identity provider did not issue a statement");
  expect(decodeJwt(previous)).toMatchObject({ synthetic: true, simulated: true });
  const first = approval(host);
  await host.answer(first, await sign(host.approvalDraft(first, "deny"), "awp-approval+jws"));
  expect(await host.tools.applyForDecision(lender)).toEqual({ status: "face-check" });
  expect(await approveFaceCheck(host, sign, previous)).toMatchObject({
    status: "blocked",
    reason: "approval-mismatch",
  });
  expect(host.pending()).toMatchObject([{ kind: "face-check" }]);
  expect(await approveFaceCheck(host, sign)).toEqual({ status: "approval" });
}, 120_000);

it("logs a signed answer it refuses, without applying it", async () => {
  const { host, sign } = await session();
  expect(await host.tools.applyForDecision(lender)).toEqual({ status: "face-check" });
  const [ask] = host.pending();
  if (ask?.kind !== "face-check") throw new Error("Expected a face-check question");
  const refuse = vi.spyOn(AgentRuntime.prototype, "refuseApproval");
  const submit = vi.spyOn(AgentRuntime.prototype, "submitApproval");
  try {
    const draft = host.approvalDraft(ask, "approve");
    const other = await sign(
      { ...draft, actionDigest: `sha-256:${"0".repeat(64)}` },
      "awp-approval+jws",
    );
    expect(await host.admitFaceCheck(other)).toMatchObject({ status: "blocked" });
    expect(refuse.mock.calls).toEqual([[other]]);

    // Approving the face check needs the simulated attestation, not a plain answer.
    const plain = await sign(draft, "awp-approval+jws");
    expect(await host.answer(ask, plain)).toMatchObject({ reason: "assurance-insufficient" });
    expect(refuse.mock.calls).toEqual([[other], [plain, "assurance-insufficient"]]);
    expect(submit).not.toHaveBeenCalled();
    expect(host.pending()).toMatchObject([{ kind: "face-check" }]);
    expect(await approveFaceCheck(host, sign)).toEqual({ status: "approval" });

    refuse.mockClear();
    submit.mockClear();
    const share = approval(host);
    const approve = await sign(host.approvalDraft(share, "approve"), "awp-approval+jws");
    expect(await host.shareLess(share, approve, ["income.gross.monthly-series"])).toEqual({
      status: "blocked",
      reason: "invalid-terms",
    });
    for (const answer of [approve, "not a signed answer"])
      expect(await host.shareLess(share, answer, ["deposit.balance"])).toMatchObject({
        status: "blocked",
      });
    expect(refuse.mock.calls).toEqual([
      [approve, "invalid-terms"],
      [approve],
      ["not a signed answer"],
    ]);
    expect(submit).not.toHaveBeenCalled();
    expect(approval(host).actionDigest).toBe(share.actionDigest);
  } finally {
    refuse.mockRestore();
    submit.mockRestore();
  }
}, 60_000);

it.each([
  ["no application", "approval-mismatch", "missing-context", "approval-mismatch"],
  ["no face-check question", "approval-mismatch", "missing-context", "approval-mismatch"],
  ["expired challenge", "expired", "expired", "expired"],
  ["expired answer", "expired", "expired", "approval-denied"],
  ["no attestation", "assurance-insufficient", "assurance-insufficient", "assurance-insufficient"],
  ["invalid attestation", "evidence-invalid", "evidence-invalid", "evidence-invalid"],
  [
    "refused attestation",
    "source-not-authoritative",
    "source-not-authoritative",
    "source-not-authoritative",
  ],
] as const)(
  "logs a signed face-check answer it refuses with %s, without applying it",
  async (problem, reason, returned, recorded) => {
    const { host, sign, advance } = await session();
    expect(await host.tools.applyForDecision(lender)).toEqual({ status: "face-check" });
    const [ask] = host.pending();
    if (ask?.kind !== "face-check") throw new Error("Expected a face-check question");
    const draft = host.approvalDraft(ask, "approve");
    const signed = await sign(
      {
        ...draft,
        validUntil:
          problem === "expired challenge"
            ? new Date(Date.parse(ask.expiresAt) + 60_000).toISOString()
            : draft.validUntil,
      },
      "awp-approval+jws",
    );
    if (problem === "no application")
      await host.answer(ask, await sign(host.approvalDraft(ask, "deny"), "awp-approval+jws"));
    if (problem === "no face-check question") await approveFaceCheck(host, sign);
    if (problem === "expired challenge" || problem === "expired answer")
      advance(host.remainingTime(ask));
    const refuse = vi.spyOn(AgentRuntime.prototype, "refuseApproval");
    const submit = vi.spyOn(AgentRuntime.prototype, "submitApproval");
    const records = vi.spyOn(MemoryLedger.prototype, "append");
    const tasks = vi.spyOn(AgentRuntime.prototype, "runTask");
    const admission = vi.spyOn(AgentRuntime.prototype, "admitStatements");
    try {
      if (problem === "no application" || problem === "no face-check question") {
        expect(await host.admitFaceCheck("")).toEqual({
          status: "blocked",
          reason: "missing-context",
        });
        expect(refuse).not.toHaveBeenCalled();
        expect(records.mock.results.map(({ value }) => value.record.type)).not.toContain(
          "approval-refused",
        );
      }
      if (problem === "no attestation")
        tasks.mockImplementationOnce(async ({ taskId, kind, plan }) => ({
          task: {
            id: taskId,
            kind,
            effectKey: plan.key,
            status: "denied",
            createdAt: draft.issuedAt,
            updatedAt: draft.issuedAt,
          },
          decisions: [],
        }));
      if (problem === "refused attestation")
        admission.mockResolvedValueOnce({ admitted: 0, refused: 1, reason });
      expect(
        await host.admitFaceCheck(
          signed,
          problem === "invalid attestation" || problem === "refused attestation"
            ? "not a signed attestation"
            : undefined,
        ),
      ).toEqual({ status: "blocked", reason: returned });
      expect(refuse.mock.calls).toEqual([
        reason === "approval-mismatch" ? [signed] : [signed, reason],
      ]);
      expect(submit).not.toHaveBeenCalled();
      expect(records.mock.results.map(({ value }) => value.record)).toContainEqual(
        expect.objectContaining({
          type: "approval-refused",
          id: draft.id,
          actionDigest: ask.actionDigest,
          reason: recorded,
        }),
      );
    } finally {
      admission.mockRestore();
      tasks.mockRestore();
      records.mockRestore();
      submit.mockRestore();
      refuse.mockRestore();
    }
  },
  60_000,
);

it("records a signed face-check denial without releasing evidence", async () => {
  const { host, sign } = await session();
  expect(await host.tools.applyForDecision(lender)).toEqual({ status: "face-check" });
  const [ask] = host.pending();
  if (ask?.kind !== "face-check") throw new Error("Expected a face-check question");
  const denial = await sign(host.approvalDraft(ask, "deny"), "awp-approval+jws");
  expect(await host.answer(ask, denial)).toMatchObject({ disposition: "accepted", outbound: [] });
  expect(host.pending()).toEqual([]);
  const { events } = await host.trace();
  expect(events).toContainEqual(
    expect.objectContaining({
      agent: "errand",
      approvalDecision: "deny",
      actionDigest: ask.actionDigest,
    }),
  );
  expect(
    events.some(({ kind, packet }) => kind === "message-out" && packet?.kind === "deliver"),
  ).toBe(false);
}, 60_000);
