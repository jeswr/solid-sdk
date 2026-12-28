// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { AnyMessage, RepresentationAssessment } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import type { OperationHandler } from "../src/runtime/operations.js";
import { craftSigned } from "../src/scenarios/common.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { controlsFixture, operation, principal, sender } from "./helpers/runtime-controls.js";

const objection: Partial<RepresentationAssessment> = {
  outcome: "not-accepted",
  reason: "approval-required",
  deciderRole: "a safeguarding lead",
};
const outOfScope: Partial<RepresentationAssessment> = {
  outcome: "not-accepted",
  reason: "representation-out-of-scope",
};
const missing: Partial<RepresentationAssessment> = {
  outcome: "not-accepted",
  reason: "representation-missing",
};
/** Terms that offer a use the receiver's principal does not accept. */
const unacceptable = {
  policy: {
    id: "urn:terms:resale",
    permissions: [
      {
        type: "permission",
        action: "use",
        constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: "urn:resale" }],
      },
    ],
  },
};

/** A receiver whose register or mandate check answers as told; every other check is real. */
async function receive(
  answer: Partial<RepresentationAssessment>,
  input: Record<string, unknown>,
  over: Partial<OperationHandler> = {},
  proposal = false,
) {
  const f = await controlsFixture();
  const handler: OperationHandler = { ...f.handler, requiresRepresentation: true, ...over };
  const runtime = await f.make({
    handlers: [handler],
    gates: { sink: f.trace.sink("receiver"), termsAcceptance: { purposes: ["urn:service"] } },
  });
  vi.spyOn(runtime["inbound"], "checkRepresentation").mockResolvedValue({
    type: "representation-assessment",
    evaluator: principal.actor,
    actor: sender.actor,
    party: sender.party,
    operation: operation.id,
    at: f.now().toISOString(),
    outcome: "accepted",
    ...answer,
  });
  const message = f.message(1);
  const result = await runtime.receive(
    await craftSigned(f.peer, {
      ...message,
      ...(proposal
        ? {
            kind: "propose",
            body: { operation, terms: input, termsDigest: digestOf(input), round: 1 },
          }
        : {
            body: {
              ...message.body,
              basis: { kind: "represented" },
              purpose: "urn:resale",
              input,
            },
          }),
    }),
  );
  const events = f.trace.events().filter((e) => e.agent === "receiver");
  expect(gateRunProblems(events)).toEqual([]);
  const inbound = events.filter((e) => e.part === "inbound-gate");
  return {
    ...f,
    runtime,
    result,
    events,
    verdicts: inbound
      .filter((e) => e.kind === "check")
      .map((e) => [e.check, e.verdict, e.reason] as const),
    decisions: inbound.filter((e) => e.kind === "decision").map((e) => [e.outcome, e.reason]),
  };
}

describe("the order of CORE-C-3a, inbound", () => {
  const approval = {
    requiredApproval: { level: "urn:level:high", label: "a strong approval", claimType: "consent" },
  };
  it.each([
    ["an objection", objection, {}, ["ask-principal", "approval-required"]],
    ["a mandate too narrow", outOfScope, {}, ["ask-more", "representation-out-of-scope"]],
    ["a weak approval", {}, approval, ["ask-more", "assurance-insufficient"]],
  ] as const)("asks over %s when no later check refuses", async (_, answer, over, decision) => {
    const run = await receive(answer, {}, over);
    expect(run.decisions).toEqual([decision]);
    expect(run.onInvoke).not.toHaveBeenCalled();
  });
  it.each([
    ["a mandate too narrow", outOfScope, {}],
    ["a weak approval", {}, approval],
  ] as const)("refuses over %s when the terms refuse the message anyway", async (_, answer, over) => {
    const run = await receive(answer, { terms: unacceptable }, over);
    expect(run.verdicts.at(-1)).toEqual(["terms", "fail", "terms-not-acceptable"]);
    expect(run.decisions).toEqual([["refuse", "terms-not-acceptable"]]);
    // Nobody is asked: not our own person, and not the sender.
    expect(run.events.some((e) => e.kind === "ask-principal")).toBe(false);
    expect(run.result.outbound.some((m) => m.message.kind === "challenge")).toBe(false);
    expect(run.onInvoke).not.toHaveBeenCalled();
  });
  // A hold ends the run, so the checks after it give no verdict before the person has answered.
  it("holds over an objection without a verdict on the terms", async () => {
    const run = await receive(objection, { terms: unacceptable });
    expect(run.verdicts.at(-1)).toEqual(["authority", "ask-principal", "approval-required"]);
    expect(run.decisions).toEqual([["ask-principal", "approval-required"]]);
    expect(run.onInvoke).not.toHaveBeenCalled();
  });
});

// A proposal cannot be challenged and sent again. It used to reach the core all the same.
it("refuses a proposal that lacks the stronger approval it needs", async () => {
  const onProposal = vi.fn(() => ({ type: "refuse" as const, reason: "invalid-terms" as const }));
  const negotiate = { ...(await controlsFixture()).handler.description, pattern: "negotiate" };
  const run = await receive(
    {},
    {},
    {
      description: negotiate as OperationHandler["description"],
      onProposal,
      requiredApproval: { level: "urn:level:high", label: "a strong approval", claimType: "c" },
    },
    true,
  );
  expect(run.verdicts.at(-1)).toEqual(["authority", "fail", "assurance-insufficient"]);
  expect(run.decisions).toEqual([["refuse", "assurance-insufficient"]]);
  expect(onProposal).not.toHaveBeenCalled();
});

describe("a source failure of the whole message", () => {
  async function authority(
    answer: Partial<RepresentationAssessment>,
    over: Partial<OperationHandler> = {},
  ) {
    const at = "2026-11-13T09:00:00.000Z";
    const recorder = new TraceRecorder();
    const f = await controlsFixture();
    const message = f.message(1) as unknown as AnyMessage;
    const trust = TrustStore.empty(principal.party);
    const inbound = new InboundGate({
      identity: { actor: principal.actor, party: principal.party },
      trust,
      limits: DEFAULT_LIMITS,
      now: () => at,
      record: () => {},
      gate: {
        sink: recorder.sink("receiver"),
        // The presented chain is there and does not establish the sender.
        federation: {
          policy: { subject: sender.party },
          resolveBlock: () => undefined,
          present: async () => ({ ok: false, reason: "source-not-authoritative", path: [] }),
        } as never,
      },
      memory: new GateMemory(),
      agreementTerms: () => undefined,
    });
    vi.spyOn(inbound, "checkRepresentation").mockResolvedValue({
      type: "representation-assessment",
      evaluator: principal.actor,
      actor: sender.actor,
      party: sender.party,
      operation: operation.id,
      at,
      outcome: "accepted",
      ...answer,
    });
    const admission = inbound.arrive(undefined, undefined, undefined);
    const conv = { id: message.conversation, peer: {}, history: [] } as never;
    const rep = await admission.authority(conv, message, { ...f.handler, ...over }, undefined);
    return { rep, admission, conv, message, events: recorder.events() };
  }
  it.each([
    ["an objection", objection],
    ["a mandate too narrow", outOfScope],
    ["no mandate", missing],
  ])("decides before %s, with the reason of the first check", async (_, answer) => {
    const { rep, admission, conv, message, events } = await authority(answer);
    expect(rep).toMatchObject({ outcome: "not-accepted", reason: "source-not-authoritative" });
    expect(rep?.deciderRole).toBeUndefined();
    expect(admission.askedFor).toBeUndefined();
    expect(events.filter((e) => e.kind === "decision")).toEqual([
      expect.objectContaining({ outcome: "refuse", reason: "source-not-authoritative" }),
    ]);
    // The run has ended, and asking again never turns the refusal into an admission.
    expect(await admission.complete(conv, message)).toMatchObject({ ok: false });
  });
});
