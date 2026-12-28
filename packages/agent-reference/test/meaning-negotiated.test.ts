// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { ActionIntent, AnyMessage, AuthorisationDecision } from "../src/core/types.js";
import { GateMemory } from "../src/gates/common.js";
import { type OutboundDeps, OutboundGate } from "../src/gates/outbound.js";
import { actionDigest } from "../src/mechanisms/mandate.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { FictionalDeliberationPlatform } from "../src/standins/deliberation.js";
import { BASELINE } from "../src/suites/baseline.js";
import type { TraceEventInput } from "../src/trace/types.js";
import { TrustResolver } from "../src/trust/resolver.js";

/** An unapproved term that the agents agreed on, and the two ways out that depend on it. */
async function unapprovedTerm(over: Partial<OutboundDeps> = {}) {
  const f = await fixture();
  await f.service.record(f.signed, f.accepted, []);
  const offered = {
    evidenceRequest: [
      { claimType: "income.gross.monthly-series", incomeDefinition: { term: f.proposal.term } },
    ],
  };
  const { operation } = f.service.settings;
  const at = "2026-11-13T09:00:00Z";
  const events: TraceEventInput[] = [];
  const gate = new OutboundGate({
    identity: { actor: "urn:agent:sam", party: "urn:sam" },
    now: () => at,
    mandate: () => undefined,
    memory: new GateMemory(),
    isReplyTo: () => true,
    offerTerms: () => offered,
    ...over,
    gate: {
      configuration: BASELINE,
      name: String,
      resolver: new TrustResolver({
        principal: "Sam",
        name: String,
        trust: f.trust,
        ownList: [{ party: "urn:lender", tasks: [operation] }],
      }),
      sink: { agent: "urn:sam", emit: (event) => events.push(event) },
      negotiatedMeaning: {
        operation,
        term: f.proposal.term,
        platform: f.service.identity,
        approved: () => false,
      },
      ...over.gate,
    },
  });
  const intent: ActionIntent = {
    action: "distribute",
    operation,
    conversation: f.proposal.exchange,
    target: "urn:requested-income-evidence",
    recipient: "urn:lender",
    parameters: { termsDigest: digestOf(offered) },
  };
  const release = (budgetExceeded: boolean) =>
    gate.release(
      intent,
      {
        action: intent,
        actionDigest: actionDigest(intent),
        type: "authorisation-decision",
        decider: "urn:agent:sam",
        at,
        policy: { id: "urn:mandate", digest: "sha-256:test", evaluator: "test" },
        outcome: "permit",
        reason: "within-mandate",
      },
      [],
      budgetExceeded,
    );
  const accept = (budgetExceeded: boolean) =>
    gate.checkMessage(
      {
        profile: "https://w3id.org/jeswr/awp#profile/pilot/0.1",
        configuration: BASELINE.pilotConfiguration,
        id: "urn:accept:negotiated-term",
        conversation: f.proposal.exchange,
        kind: "accept",
        from: { actor: "urn:agent:sam", onBehalfOf: "urn:sam" },
        to: { actor: "urn:agent:lender", party: "urn:lender" },
        createdAt: at,
        expiresAt: "2026-11-13T10:00:00Z",
        body: {
          proposal: "urn:lender:proposal",
          agreement: "urn:lender:agreement",
          termsDigest: digestOf(offered),
        },
      } as AnyMessage,
      { operation, intent, budgetExceeded },
    );
  return { release, accept, events };
}

// CORE-C-3a: nobody is asked to approve a definition for something that the budget stops anyway.
it.each([
  "release",
  "accept",
] as const)("asks for approval of the term only inside the budget (%s)", async (path) => {
  for (const over of [false, true]) {
    const f = await unapprovedTerm();
    expect(f[path](over)).toMatchObject({ outcome: over ? "stop" : "ask-principal" });
    expect(f.events.filter((e) => e.kind === "decision")).toMatchObject([
      over
        ? { outcome: "stop", reason: "budget-exceeded" }
        : { outcome: "ask-principal", reason: "approval-required" },
    ]);
    expect(f.events.some((e) => e.verdict === "ask-principal")).toBe(!over);
  }
});

async function fixture() {
  const [platform, proposer, peer, sam, lender] = await Promise.all([
    testKey("term-platform"),
    testKey("term-proposer"),
    testKey("term-peer"),
    testKey("term-sam"),
    testKey("term-lender"),
  ]);
  const settings = {
    platform: "platform",
    proposer: "proposer",
    peer: "peer",
    term: "urn:term:irregular-income:v1",
    definition: "Sum the twelve recorded monthly gross amounts.",
    version: "1",
    operation: "urn:op:mortgage",
  };
  const service = new FictionalDeliberationPlatform(
    "urn:platform",
    platform,
    { identity: "urn:agent:sam", key: proposer },
    { "urn:sam": sam, "urn:lender": lender },
    { identity: "urn:agent:lender", key: peer },
    settings,
  );
  const proposal = {
    type: "TermProposal",
    issuer: "urn:agent:sam",
    term: settings.term,
    definition: settings.definition,
    version: "1",
    exchange: "urn:exchange:one",
    principals: ["urn:sam", "urn:lender"],
  };
  const signed = await signStatement(proposer, "awp-term-proposal+jws", proposal);
  const accepted = await signStatement(peer, "awp-term-agent-acceptance+jws", {
    type: "TermAgentAcceptance",
    issuer: "urn:agent:lender",
    exchange: proposal.exchange,
    proposalDigest: digestOf(proposal),
  });
  const approval = (issuer: string) => ({
    type: "TermApproval",
    issuer,
    term: settings.term,
    exchange: proposal.exchange,
    proposalDigest: digestOf(proposal),
    decision: "approve",
    validUntil: "2026-11-14T00:00:00Z",
  });
  const approvals = await Promise.all(
    [
      ["urn:sam", sam],
      ["urn:lender", lender],
    ].map(([identity, key]) =>
      signStatement(key as typeof sam, "awp-term-approval+jws", approval(identity as string)),
    ),
  );
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:sam",
    keys: [],
    sourceAuthority: [
      {
        id: "urn:rule:terms",
        version: "1",
        source: "urn:platform",
        claimTypes: ["term.deliberation"],
        subjects: [settings.term],
      },
    ],
  });
  return { service, signed, accepted, approvals, trust, proposal, proposer, approval, sam };
}

it("records agent agreement without inventing a person's approval, and scopes approvals to both principals and one exchange", async () => {
  const f = await fixture();
  await f.service.record(f.signed, f.accepted, []);
  const check = (
    exchange = f.proposal.exchange,
    at = "2026-11-13T09:00:00Z",
    peer = "urn:lender",
  ) => f.service.approved(exchange, "urn:sam", peer, at, f.trust, "urn:agent:sam");
  expect(check()).toBe(false);
  await f.service.record(f.signed, f.accepted, [f.approvals[0]!]);
  expect(check()).toBe(false);
  await f.service.record(f.signed, f.accepted, f.approvals);
  expect(check()).toBe(true);
  expect(check("urn:exchange:two")).toBe(false);
  expect(check(undefined, "2026-11-14T00:00:00Z")).toBe(false);
  expect(check(undefined, undefined, "urn:stranger")).toBe(false);
  const unaccepted = await TrustStore.load({
    version: 1,
    owner: "urn:sam",
    keys: [],
    sourceAuthority: [],
  });
  expect(
    f.service.approved(
      f.proposal.exchange,
      "urn:sam",
      "urn:lender",
      "2026-11-13T09:00:00Z",
      unaccepted,
      "urn:agent:sam",
    ),
  ).toBe(false);
});

it("rejects an agent signing as a person, a changed definition and approval for different bytes", async () => {
  const f = await fixture();
  const forged = await signStatement(f.proposer, "awp-term-approval+jws", f.approval("urn:sam"));
  await expect(f.service.record(f.signed, f.accepted, [forged])).rejects.toThrow(/approval/);
  const other = await signStatement(f.sam, "awp-term-approval+jws", {
    ...f.approval("urn:sam"),
    proposalDigest: "sha-256:other",
  });
  await expect(f.service.record(f.signed, f.accepted, [other])).rejects.toThrow(/exact term/);
  const changed = await signStatement(f.proposer, "awp-term-proposal+jws", {
    ...f.proposal,
    definition: "Use a larger amount.",
  });
  await expect(f.service.record(changed, f.accepted, f.approvals)).rejects.toThrow(/scope/);
});

it.each([
  { description: "missing term approvals", approvals: false, blocked: false },
  { description: "term approvals at a blocked platform", approvals: true, blocked: true },
  { description: "term approvals at an accepted platform", approvals: true, blocked: false },
  { description: "valid term approvals without a block policy", approvals: true, noPolicy: true },
  {
    description: "valid term approvals with no platform identity",
    approvals: true,
    invalidPlatform: "missing",
  },
  {
    description: "valid term approvals with a relative platform identity",
    approvals: true,
    invalidPlatform: "unknown",
  },
  {
    description: "valid term approvals with a malformed platform identity",
    approvals: true,
    invalidPlatform: "https://",
  },
  {
    description: "valid term approvals with an invalid percent escape in the platform identity",
    approvals: true,
    invalidPlatform: "https://platform.example/%GG",
  },
])("checks $description before accepting a term or disclosing data", async (test) => {
  const f = await fixture();
  await f.service.record(f.signed, f.accepted, test.approvals ? f.approvals : []);
  const offered = {
    evidenceRequest: [
      {
        claimType: "income.gross.monthly-series",
        incomeDefinition: { term: f.proposal.term },
      },
    ],
  };
  const operation = f.service.settings.operation;
  const platform = f.service.identity;
  const actor = "urn:agent:sam";
  const owner = "urn:sam";
  const at = "2026-11-13T09:00:00Z";
  const events: TraceEventInput[] = [];
  const negotiatedMeaning = {
    operation,
    term: f.proposal.term,
    platform: test.invalidPlatform ?? platform,
    approved: (
      exchange: string,
      principal: string | undefined,
      peer: string | undefined,
      at: string,
    ) => f.service.approved(exchange, principal, peer, at, f.trust, actor),
  };
  // JavaScript hosts upgrading from the previous shape can omit the required field.
  if (test.invalidPlatform === "missing") Reflect.deleteProperty(negotiatedMeaning, "platform");
  const gate = new OutboundGate({
    identity: { actor, party: owner },
    now: () => at,
    mandate: () => undefined,
    gate: {
      configuration: BASELINE,
      name: String,
      ...(!test.noPolicy
        ? {
            resolver: new TrustResolver({
              principal: "Sam",
              name: String,
              trust: f.trust,
              ownList: test.blocked ? [{ party: platform, tasks: [], block: true }] : [],
            }),
          }
        : {}),
      sink: { agent: owner, emit: (event) => events.push(event) },
      negotiatedMeaning,
    },
    memory: new GateMemory(),
    isReplyTo: () => true,
    offerTerms: (digest) => (digest === digestOf(offered) ? offered : undefined),
  });
  const message = {
    profile: "https://w3id.org/jeswr/awp#profile/pilot/0.1",
    configuration: BASELINE.pilotConfiguration,
    id: "urn:accept:negotiated-term",
    conversation: f.proposal.exchange,
    kind: "accept",
    from: { actor: "urn:agent:sam", onBehalfOf: "urn:sam" },
    to: { actor: "urn:agent:lender", party: "urn:lender" },
    createdAt: "2026-11-13T09:00:00Z",
    expiresAt: "2026-11-13T10:00:00Z",
    body: {
      proposal: "urn:lender:proposal",
      agreement: "urn:lender:agreement",
      termsDigest: digestOf(offered),
    },
  } as AnyMessage;
  const intent: ActionIntent = {
    action: "distribute",
    operation,
    conversation: f.proposal.exchange,
    target: "urn:requested-income-evidence",
    recipient: "urn:lender",
    parameters: { termsDigest: digestOf(offered) },
  };
  const decision: AuthorisationDecision = {
    action: intent,
    actionDigest: actionDigest(intent),
    type: "authorisation-decision",
    decider: actor,
    at,
    policy: { id: "urn:mandate", digest: "sha-256:test", evaluator: "test" },
    outcome: "permit",
    reason: "within-mandate",
  };
  for (const run of [
    () => gate.checkMessage(message, { operation, approved: true }),
    () => gate.release(intent, decision),
  ]) {
    events.length = 0;
    const result = run();
    if (test.blocked) {
      expect(result.outcome).toBe("stop");
      expect(events).toContainEqual(
        expect.objectContaining({
          check: "disclosure",
          verdict: "fail",
          reason: "source-not-authoritative",
          resolution: {
            question: expect.stringContaining(platform),
            path: [{ at: "Sam's own list", kind: "own-list", says: `${platform} is blocked.` }],
            answer: "Blocked.",
          },
        }),
      );
    } else if (test.noPolicy || test.invalidPlatform) {
      expect(result.outcome).toBe("stop");
      expect(events).toContainEqual(
        expect.objectContaining({
          check: "disclosure",
          verdict: "fail",
          reason: "source-not-authoritative",
          caption: expect.stringContaining(
            test.noPolicy ? "own-list policy is unavailable" : "absolute IRI",
          ),
        }),
      );
    } else if (test.approvals) {
      expect(events).toContainEqual(
        expect.objectContaining({
          check: "disclosure",
          verdict: "pass",
          caption: expect.stringContaining("principals approved this exact definition"),
        }),
      );
    } else {
      expect(result.outcome).toBe("ask-principal");
      expect(events).toContainEqual(
        expect.objectContaining({ check: "disclosure", reason: "approval-required" }),
      );
    }
  }
  if (!test.blocked && !test.noPolicy && !test.invalidPlatform && !test.approvals) {
    events.length = 0;
    const stopped = gate.release(intent, decision, [], false, undefined, true, "No action ask.");
    expect(stopped).toMatchObject({ outcome: "stop", decision: { reason: "approval-required" } });
    expect(stopped.verdicts.at(-1)).toMatchObject({
      check: "disclosure",
      verdict: "fail",
      reason: "approval-required",
    });
    expect(events.some(({ kind }) => kind === "ask-principal")).toBe(false);
  }
});
