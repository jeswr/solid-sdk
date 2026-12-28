// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { AnyMessage, EvidenceItem, RepresentationAssessment } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519, CONFIG_ENTRY_EMAIL } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntimeOptions } from "../src/runtime/agent.js";
import type { OperationHandler } from "../src/runtime/operations.js";
import { craftSigned, signClaim } from "../src/scenarios/common.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { signCompact } from "../src/wire/jws-compact.js";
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

type Fixture = Awaited<ReturnType<typeof controlsFixture>>;
const REGISTRY = "urn:test:registry";

/** A signed statement whose code only a table from a publisher our person blocked could map. */
async function blockedMapping(f: Fixture) {
  const issuer = "urn:test:assessor";
  const key = await testKey("mixed-verdicts:assessor");
  f.cast.pinIssuer(principal.name, issuer, key);
  f.cast.rule(principal.name, {
    id: "urn:test:source-rule",
    version: "1",
    source: issuer,
    claimTypes: ["assessment"],
    subjects: "any",
  });
  const trust = await TrustStore.load(f.cast.trust.get(principal.name));
  const statement = {
    id: "urn:test:assessment",
    issuer,
    subject: sender.party,
    claimType: "assessment",
    method: "recorded-by-authority",
    asOf: f.now().toISOString(),
    codeList: "urn:test:their-codes",
    code: "A1",
  };
  return {
    gates: {
      resolver: new TrustResolver({
        principal: principal.name,
        trust,
        name: (id) => id ?? "unknown",
        ownList: [
          { party: sender.party, tasks: [operation.id] },
          { party: sender.actor, tasks: [operation.id] },
          { party: REGISTRY, tasks: [], block: true },
        ],
      }),
      claimSources: { assessment: [issuer] },
      reliance: {
        id: "urn:test:reliance",
        rules: [
          {
            id: "urn:test:fitness",
            claimType: "assessment",
            methods: ["recorded-by-authority"],
            maxAgeDays: 30,
            text: "A recent record by the assessor.",
          },
        ],
      },
      codeMappings: {
        policy: {
          receivers: [principal.actor],
          acceptedLists: ["urn:test:our-codes"],
          maxStatusAgeSeconds: 60,
          assurance: "recomputed" as const,
          approximate: "ask-more" as const,
          routes: [
            {
              fromList: "urn:test:their-codes",
              toList: "urn:test:our-codes",
              registry: REGISTRY,
              table: "urn:test:table",
              version: "1",
            },
          ],
        },
        resolver: { resolve: async () => undefined },
      },
    } as unknown as AgentRuntimeOptions["gates"],
    evidence: [
      { role: "credential", format: "jws-compact", value: await signClaim(key, statement) },
    ] as EvidenceItem[],
  };
}

/**
 * A receiver whose register or mandate check answers as told; every other check is real. Without
 * an answer that check is real too.
 */
async function receive(
  answer: Partial<RepresentationAssessment> | undefined,
  input: Record<string, unknown>,
  over: Partial<OperationHandler> = {},
  proposal = false,
  prepare?: (f: Fixture) => Promise<{
    gates: AgentRuntimeOptions["gates"];
    evidence: EvidenceItem[];
  }>,
) {
  const f = await controlsFixture();
  const handler: OperationHandler = { ...f.handler, requiresRepresentation: true, ...over };
  const extra = await prepare?.(f);
  const runtime = await f.make({
    handlers: [handler],
    gates: {
      sink: f.trace.sink("receiver"),
      termsAcceptance: { purposes: ["urn:service"] },
      ...extra?.gates,
    },
  });
  if (answer)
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
      ...(extra && { evidence: extra.evidence }),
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
  // Another mandate credential can widen what a statement covers. It cannot widen the registration.
  it.each([
    ["asks over a statement", ["urn:op:other"], undefined, "ask-more"],
    ["refuses over a registration", [operation.id], "representation-out-of-scope", "refuse"],
  ] as const)("%s that does not cover the operation", async (_, operations, registered, outcome) => {
    const run = await receive(undefined, {}, {}, false, async (f) => ({
      gates: { agentRegistry: { check: async () => registered } },
      evidence: [
        {
          role: "representation",
          format: "jws-compact",
          value: await signStatement(f.peer.ownerKey, TYP.representation, {
            type: "RepresentationStatement",
            id: "urn:test:representation",
            party: sender.party,
            actor: sender.actor,
            actorKid: f.peer.actorKey.kid,
            operations,
            validFrom: "2026-11-01T00:00:00.000Z",
            validUntil: "2026-12-01T00:00:00.000Z",
            issuedAt: "2026-11-01T00:00:00.000Z",
          }),
        },
      ],
    }));
    expect(run.verdicts.at(-1)).toEqual([
      "authority",
      outcome === "refuse" ? "fail" : outcome,
      "representation-out-of-scope",
    ]);
    expect(run.decisions).toEqual([[outcome, "representation-out-of-scope"]]);
    expect(run.result.outbound.map((m) => m.message.kind)).toEqual([
      outcome === "refuse" ? "refuse" : "challenge",
    ]);
    expect(run.onInvoke).not.toHaveBeenCalled();
  });
  it("leaves no trace of the look at the later checks when it asks", async () => {
    const blocks = vi.spyOn(TrustResolver.prototype, "resolveBlock");
    const asked = await receive({}, {}, approval, false, blockedMapping);
    expect(asked.decisions).toEqual([["ask-more", "assurance-insufficient"]]);
    expect(asked.verdicts.at(-1)).toEqual(["authority", "ask-more", "assurance-insufficient"]);
    expect(asked.events.some((e) => JSON.stringify(e).includes(REGISTRY))).toBe(false);
    expect(asked.ledger.entries().some((e) => JSON.stringify(e).includes(REGISTRY))).toBe(false);
    // The later checks did run, and met the block.
    expect(blocks).toHaveBeenCalledWith(expect.objectContaining({ party: REGISTRY }));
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

// CORE-IN-22 and CORE-C-7: the other side gets no final answer while the named person decides.
it("holds a proposal over an objection, and sends no reply", async () => {
  const onProposal = vi.fn();
  const negotiate = { ...(await controlsFixture()).handler.description, pattern: "negotiate" };
  const description = negotiate as OperationHandler["description"];
  const run = await receive(objection, {}, { description, onProposal }, true);
  expect(run.verdicts.at(-1)).toEqual(["authority", "ask-principal", "approval-required"]);
  expect(run.decisions).toEqual([["ask-principal", "approval-required"]]);
  expect(run.result).toMatchObject({ disposition: "pending-approval", outbound: [] });
  expect(run.runtime.conversation(run.message(1).conversation)?.phase).not.toBe("refused");
  expect(onProposal).not.toHaveBeenCalled();
});

/** An offer under the weaker configuration, and what the peer's answer under the other finds. */
async function acceptedOffer(assessment: Partial<RepresentationAssessment>) {
  const f = await controlsFixture();
  const runtime = await f.make({
    accepted: [CONFIG_ED25519, CONFIG_ENTRY_EMAIL],
    handlers: [
      {
        ...f.handler,
        description: { ...f.handler.description, pattern: "negotiate" },
        requiresRepresentation: true,
        intentForProposal: (ctx) => f.handler.intentForInvoke!(ctx, {})!,
      },
    ],
  });
  const started = await runtime.startNegotiation({
    peer: sender,
    operation,
    terms: {},
    models: [],
    discover: false,
    configuration: CONFIG_ENTRY_EMAIL,
  });
  const offer = started.outbound[0]!;
  vi.spyOn(runtime["inbound"], "checkRepresentation").mockResolvedValue({
    type: "representation-assessment",
    evaluator: principal.actor,
    actor: sender.actor,
    party: sender.party,
    operation: operation.id,
    at: f.now().toISOString(),
    outcome: "not-accepted",
    ...assessment,
  });
  const before = runtime.conversation(offer.conversation)!;
  const termsDigest = digestOf({});
  const agreement = runtime["agreementId"](offer.id, termsDigest);
  const result = await runtime.receive(
    await craftSigned(f.peer, {
      ...f.message(1),
      conversation: offer.conversation,
      kind: "accept",
      inReplyTo: offer.id,
      body: { proposal: offer.id, termsDigest, agreement },
    }),
  );
  return { f, runtime, offer, before, result };
}

it("answers a refused acceptance under the configuration that it came under", async () => {
  const { runtime, offer, before, result } = await acceptedOffer({
    reason: "representation-invalid",
  });
  expect(before.configuration).toBe(CONFIG_ENTRY_EMAIL);
  expect(result.outbound[0]?.message).toMatchObject({ configuration: CONFIG_ED25519 });
  expect(runtime.conversation(offer.conversation)?.agreement).toBeUndefined();
});

it("holds an acceptance over an objection, and records no agreement", async () => {
  const { f, runtime, offer, before, result } = await acceptedOffer(objection);
  expect(result).toMatchObject({ disposition: "pending-approval", outbound: [] });
  const decisions = f.trace
    .events()
    .filter((e) => e.part === "inbound-gate" && e.kind === "decision");
  expect(decisions).toMatchObject([{ outcome: "ask-principal", reason: "approval-required" }]);
  // The hold saves that the message arrived, and nothing of what it would change.
  const saved = runtime.conversation(offer.conversation)!;
  const { history, ...rest } = saved;
  expect(history).toEqual([
    ...before.history,
    { direction: "in", kind: "accept", id: expect.any(String), phaseAfter: "negotiating" },
  ]);
  expect({ ...rest, history: before.history }).toEqual({
    ...before,
    messageCount: before.messageCount + 1,
    updatedAt: saved.updatedAt,
  });
  expect(before).toMatchObject({
    configuration: CONFIG_ENTRY_EMAIL,
    openProposal: { id: offer.id },
  });
  // Nothing can act under the held acceptance.
  await expect(
    runtime.invokeUnderAgreement({ conversation: offer.conversation, operation, input: {} }),
  ).rejects.toThrow("conversation has no agreement");
  expect(runtime["state"].agreements).toEqual({});
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

describe("a source failure of the whole message", () => {
  async function authority(
    answer: Partial<RepresentationAssessment>,
    over: Partial<OperationHandler> = {},
    {
      blocked = false,
      change,
    }: { blocked?: boolean; change?: (message: AnyMessage) => AnyMessage } = {},
  ) {
    const at = "2026-11-13T09:00:00.000Z";
    const recorder = new TraceRecorder();
    const f = await controlsFixture();
    const message = (change ?? ((m) => m))(f.message(1) as unknown as AnyMessage);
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
          resolveBlock: () =>
            blocked
              ? { question: "Accepted?", answer: "The sender is blocked.", path: [] }
              : undefined,
          present: async () => ({ ok: false, reason: "source-not-authoritative", path: [] }),
        } as never,
        accessPod: {} as never,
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

  it.each([
    [
      "a pod pointer that does not verify",
      async (m: AnyMessage) => ({
        ...m,
        evidence: [
          {
            role: "grant",
            format: "jws-compact",
            value: await signCompact(
              await testKey("mixed-verdicts:stranger"),
              "awp-access-pointer+jws",
              {},
            ),
          },
        ],
      }),
    ],
    [
      "a joint invocation without its evidence",
      async (m: AnyMessage) => ({
        ...m,
        body: { ...m.body, operation: { id: "urn:op:joint:outcome", version: "1" } },
        evidence: [
          {
            role: "credential",
            format: "jws-compact",
            value: await signClaim(await testKey("mixed-verdicts:stranger"), {
              id: "urn:test:joint",
              issuer: "urn:test:stranger",
              subject: sender.party,
              claimType: "joint.message",
              method: "recorded-by-authority",
            }),
          },
        ],
      }),
    ],
  ])("keeps the block's reason when %s fails after it", async (_, change) => {
    const f = await controlsFixture();
    const message = (await change(f.message(1) as unknown as AnyMessage)) as AnyMessage;
    const { admission, conv, events } = await authority(
      {},
      {},
      { blocked: true, change: () => message },
    );
    // The later failure really happened.
    const failures = events.filter((e) => e.check === "source" && e.verdict !== "pass");
    expect(failures.length).toBeGreaterThan(1);
    expect(failures[0]?.reason).toBe("not-authorised");
    expect(failures.at(-1)?.reason).not.toBe("not-authorised");
    expect(await admission.complete(conv, message)).toMatchObject({
      ok: false,
      reason: "not-authorised",
    });
  });
});
