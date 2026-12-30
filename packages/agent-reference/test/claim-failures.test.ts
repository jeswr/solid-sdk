// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 8)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 7)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 6)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 4)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { openConversation } from "../src/core/conversation.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { AnyMessage, JsonObject } from "../src/core/types.js";
import { SPARQ_ZK_QUERY, SparqZkQuery } from "../src/derive/adapters/sparq-zk-query.js";
import { SPARQ_ZK_RESULT, SparqZkResult } from "../src/derive/adapters/sparq-zk-result.js";
import { ruleSchema } from "../src/derive/rules.js";
import { verifierRegistry } from "../src/derive/verifiers.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { Scenario } from "../src/engine/schema.js";
import type { ItemTerms } from "../src/gates/common.js";
import {
  type ContextItem,
  factProvenance,
  type GateContext,
  GateMemory,
  type RelianceRule,
} from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { evaluateItemTerms } from "../src/gates/quality.js";
import { JOINT_INPUT_ATTESTATION } from "../src/mechanisms/joint-attestation.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { readStateSnapshot, SnapshotMemo } from "../src/model/store/state.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import { Cast, mandateOf, signClaim } from "../src/scenarios/common.js";
import { presentFederation } from "../src/standins/federation.js";
import { issueAgentRating } from "../src/standins/reputation.js";
import { emptyState } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { PresentedFederationResolver } from "../src/suites/trust-federation.js";
import { ReputationResolver } from "../src/suites/trust-reputation.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { type OwnListEntry, TrustResolver, type TrustRoot } from "../src/trust/resolver.js";
import { ToyJointProtocol } from "./doubles/joint.js";
import { ToyProofSystem } from "./doubles/proof.js";

const AT = "2026-11-13T09:00:00.000Z";
const OP = "urn:test:claim-operation";
const PURPOSE = "urn:test:purpose";
const ISSUER = "urn:test:accepted-assessor";
async function fixture(
  claims = ["assessment"],
  precedence = false,
  ownList: OwnListEntry[] = [],
  root?: TrustRoot,
  ...supportingIssuers: { id: string; key: Awaited<ReturnType<typeof testKey>>; claim?: string }[]
) {
  let now = AT;
  const cast = new Cast(() => new Date(AT));
  await cast.add(
    { name: "receiver", party: "urn:test:receiver", actor: "urn:test:receiver-agent" },
    mandateOf("claims", [{ type: "permission", action: "use", target: OP }]),
    [OP],
  );
  const key = await testKey("claims:issuer");
  cast.pinIssuer("receiver", ISSUER, key);
  if (!root)
    cast.rule("receiver", {
      id: "urn:test:source-rule",
      version: "1",
      source: ISSUER,
      claimTypes: [...new Set(["assessment", "unstructured-content", ...claims])],
      subjects: "any",
    });
  for (const supportingIssuer of supportingIssuers) {
    cast.pinIssuer("receiver", supportingIssuer.id, supportingIssuer.key);
    if (supportingIssuer.claim)
      cast.rule("receiver", {
        id: `${supportingIssuer.id}:source-rule`,
        version: "1",
        source: supportingIssuer.id,
        claimTypes: [supportingIssuer.claim],
        subjects: "any",
      });
  }
  const trust = await TrustStore.load(cast.trust.get("receiver"));
  const memory = new GateMemory();
  const agreed: { terms?: JsonObject } = {};
  const recorder = new TraceRecorder();
  const sources = { assessment: [ISSUER] };
  const gate: GateContext = {
    resolver: new TrustResolver({ principal: "Receiver", name: String, trust, ownList, root }),
    taskId: "urn:test:task",
    sink: recorder.sink("receiver"),
    actionClaims: [{ action: OP, claims }],
    claimSources: sources,
    reliance: {
      id: "urn:test:reliance",
      rules: [
        {
          id: "urn:test:fitness",
          claimType: claims[0] ?? "assessment",
          methods: ["recorded-by-authority"],
          maxAgeDays: 30,
          text: "Require the accepted assessor's recent record.",
          ...(precedence && {
            precedence: { sources: [ISSUER], freshness: "newer-first" },
          }),
        },
        ...claims.slice(1).map((claimType) => ({
          id: `urn:test:fitness:${claimType}`,
          claimType,
          methods: ["recorded-by-authority" as const],
          maxAgeDays: 30,
          text: "Require the accepted assessor's recent record.",
        })),
        {
          id: "urn:test:letter-fitness",
          claimType: "unstructured-content",
          methods: ["recorded-by-authority"],
          maxAgeDays: 30,
          text: "Admit the assessor's letter as content.",
        },
      ],
    },
  };
  const inbound = new InboundGate({
    identity: { actor: "urn:test:receiver-agent" },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => now,
    record: () => {},
    gate,
    memory,
    // This fixture checks claims without a conversation record or a mandate.
    requiresRepresentation: () => false,
    agreementTerms: () => agreed.terms,
  });
  const outbound = new OutboundGate({
    identity: { actor: "urn:test:receiver-agent" },
    now: () => AT,
    mandate: () => undefined,
    gate,
    assessSource: (lookup) => trust.assessSource(lookup),
    memory,
    isReplyTo: () => true,
    offerTerms: () => undefined,
  });
  const claim: JsonObject = {
    id: "urn:test:assessment",
    issuer: ISSUER,
    subject: "urn:test:subject",
    claimType: claims[0] ?? "assessment",
    method: "recorded-by-authority",
    asOf: AT,
    value: "assessed",
  };
  return {
    inbound,
    outbound,
    agreed,
    key,
    trust,
    memory,
    recorder,
    claim,
    gate,
    sources,
    setNow: (at: string) => {
      now = at;
    },
  };
}

it.each([
  1,
  undefined,
])("keeps the previous precedence trace winner across tasks (order %s)", async (order) => {
  const { claim, inbound, memory, recorder } = await fixture(["assessment"], true);
  function saved(id: string, asOf: string, value: string, admissionOrder?: number): ContextItem {
    const statement = { ...claim, id, asOf, value };
    return {
      id,
      label: id,
      claimType: "assessment",
      subject: "urn:test:subject",
      ...factProvenance(ISSUER, []),
      asOf,
      admittedPurpose: PURPOSE,
      kind: "statement",
      accepted: true,
      statement,
      digest: digestOf(statement),
      ...(admissionOrder !== undefined && { admissionOrder }),
    };
  }
  const first = saved("urn:test:first", AT, "current", 2);
  const second = saved("urn:test:second", AT, "current", order);
  const old = saved("urn:test:old", "2026-11-12T09:00:00.000Z", "old", 3);
  memory.contexts["urn:test:first-task"] = [first];
  memory.contexts["urn:test:second-task"] = [second, old];
  memory.restoreFacts();

  inbound.resolvePrecedence(PURPOSE);
  expect(
    recorder.events().find(({ reason }) => reason === "superseded-by-better-source"),
  ).toMatchObject({
    caption: `${old.id} is retained but superseded by ${first.id} for this purpose.`,
  });
});

it("restores the numbered revision over an unnumbered one in a later task", () => {
  const memory = new GateMemory();
  const saved = (value: string, admissionOrder?: number): ContextItem => {
    const statement = { id: "urn:test:revised", value };
    return {
      id: statement.id,
      label: statement.id,
      claimType: "assessment",
      subject: "urn:test:subject",
      ...factProvenance(ISSUER, []),
      kind: "statement",
      accepted: true,
      statement,
      digest: digestOf(statement),
      ...(admissionOrder !== undefined && { admissionOrder }),
    };
  };
  memory.contexts["urn:test:first-task"] = [saved("numbered", 2)];
  memory.contexts["urn:test:second-task"] = [saved("unnumbered")];
  memory.restoreFacts();
  expect(memory.facts.get("urn:test:revised")?.statement?.value).toBe("numbered");
});

/** The message's key is trusted for the party that the message names, so it needs no mandate. */
function arriveSigned(f: Awaited<ReturnType<typeof fixture>>, message: AnyMessage) {
  const admission = f.inbound.arrive({}, undefined, message);
  admission.passIntegrity({
    ok: true,
    message,
    verification: {
      type: "verification",
      protectedObject: digestOf("urn:test:message"),
      property: "integrity-and-key-attribution",
      mechanism: "jws",
      verifier: "urn:test:receiver-agent",
      at: AT,
      verificationMaterial: "urn:test:subject-key",
      outcome: "valid",
      limitations: [],
    },
    signedBy: {
      subject: "urn:test:subject-agent",
      party: "urn:test:subject",
      alg: "EdDSA",
      kid: "urn:test:subject-key",
    },
  });
  return admission;
}

async function messageAdmission(
  f: Awaited<ReturnType<typeof fixture>>,
  evidence: string[],
  input: JsonObject = {},
  delivery = false,
  purpose = PURPOSE,
  holder?: JsonObject,
  sender?: string,
) {
  const agreement = "urn:test:request";
  const operation = { id: OP, version: "1" };
  const agreementBasis = { kind: "agreement" as const, agreement };
  const message = MessageNode.toNode({
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:test:message",
    conversation: "urn:test:conversation",
    from: { actor: "urn:test:subject-agent", onBehalfOf: sender ?? "urn:test:subject" },
    to: { actor: "urn:test:receiver-agent" },
    createdAt: AT,
    expiresAt: "2026-11-13T10:00:00.000Z",
    ...(delivery
      ? {
          kind: "deliver" as const,
          body: {
            ref: agreement,
            operation,
            basis: agreementBasis,
            output: {},
          },
        }
      : {
          kind: "invoke" as const,
          body: {
            operation: { id: OP, version: "1" },
            // The sender speaks for itself, about the subject of the claim.
            input: sender ? { subject: "urn:test:subject", ...input } : input,
            basis: { kind: "public" as const },
            purpose,
          },
        }),
    evidence: evidence.map((value) => ({
      role: "credential",
      format: "jws-compact",
      value,
      ...(holder && { terms: holder }),
    })),
  }).live;
  const open = openConversation({
    id: message.conversation,
    role: delivery ? "initiator" : "responder",
    peer: { actor: "urn:test:subject-agent" },
    at: AT,
  });
  // complete() receives the candidate after the delivery transition has been checked.
  const conversation = delivery
    ? {
        ...open,
        phase: "agreed" as const,
        agreement,
        requests: {
          [agreement]: {
            operation,
            basis: agreementBasis,
            by: "self" as const,
            delivered: true,
            delivery: message.id,
          },
        },
      }
    : open;
  if (evidence.length) expect(message.evidence?.[0]?.value).toBe(evidence[0]);
  if (!sender) return arriveSigned(f, message).complete(conversation, message);
  const arrival = f.inbound.arrive({}, undefined, message);
  arrival.passIntegrity({
    ok: true,
    message,
    signedBy: { subject: message.from.actor!, party: sender, alg: f.key.alg, kid: f.key.kid },
    verification: {
      type: "verification",
      protectedObject: digestOf(message),
      property: "integrity-and-key-attribution",
      mechanism: "jws",
      verifier: "urn:test:receiver-agent",
      at: AT,
      outcome: "valid",
      limitations: [],
    },
  });
  return arrival.complete(conversation, message);
}

const marketing = "https://answerableagents.org/ns/purpose/marketing";
const odrl = {
  ...BASELINE,
  id: "urn:test:configuration/0.2",
  versions: { "usage-control": "0.2" },
  vocabularies: ["uses", "purposes"].map(
    (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
  ),
};
const permitUse = { type: "permission", action: "use" };
const restricted = {
  ...permitUse,
  constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: marketing }],
};
const offered = { policy: { id: "urn:test:terms", permissions: [restricted] } };

it.each([
  [
    "absent purpose",
    offered,
    "indeterminate",
    "missing-context",
    "evidence-missing",
    "missing-context",
  ],
  [
    "unreadable duty",
    { policy: { ...offered.policy, permissions: [permitUse], obligations: [{ action: "train" }] } },
    "indeterminate",
    "unsupported-term",
    "unsupported-term",
    "unsupported-term",
  ],
  [
    "one day to delete",
    {
      policy: {
        ...offered.policy,
        permissions: [permitUse],
        obligations: [
          {
            id: "urn:test:deletion",
            action: "delete",
            constraints: [
              {
                leftOperand: "elapsedTime",
                operator: "lteq",
                rightOperand: "P1D",
                datatype: "http://www.w3.org/2001/XMLSchema#duration",
              },
            ],
          },
        ],
      },
    },
    "fail",
    "terms-not-acceptable",
    "evidence-missing",
    "unsupported-term",
  ],
  [
    "prohibition",
    {
      policy: {
        ...offered.policy,
        permissions: [permitUse],
        prohibitions: [{ type: "prohibition", action: "use" }],
      },
    },
    "fail",
    "terms-not-acceptable",
    "evidence-missing",
    "prohibited",
  ],
  [
    "no applicable permission",
    { policy: { ...offered.policy, permissions: [{ ...permitUse, target: "urn:test:other" }] } },
    "indeterminate",
    "indeterminate-policy",
    "evidence-missing",
    "purpose-not-permitted",
  ],
] as const)("checks a delivery with %s under both profiles", async (label, terms, verdict, reason, reply, legacy) => {
  for (const configuration of [odrl, BASELINE]) {
    const f = await fixture();
    Object.assign(f.gate, { configuration });
    f.agreed.terms = { retentionDays: 7 };
    const result = await messageAdmission(
      f,
      [await signClaim(f.key, { ...f.claim, terms })],
      {},
      true,
    );
    const expected = configuration === odrl ? reason : legacy;
    const code =
      configuration === odrl ? reply : legacy === "unsupported-term" ? legacy : "evidence-missing";
    expect(f.memory.facts.has(String(f.claim.id))).toBe(false);
    expect(f.memory.refusals[`statement:${f.claim.id}`]).toBe(expected);
    const event = f.recorder.events().find((e) => e.check === "terms");
    expect(event).toMatchObject({
      reason: expected,
      verdict:
        configuration === odrl
          ? verdict
          : legacy === "unsupported-term" || legacy === "missing-context"
            ? "indeterminate"
            : "fail",
    });
    if (label === "one day to delete" && configuration === odrl)
      expect(event?.caption).toContain("urn:test:deletion");
    expect(result).toMatchObject({ ok: false, reason: code });
    if (code === "evidence-missing")
      expect(result).toMatchObject({
        askMore: true,
        detail: expect.stringContaining("assessment"),
      });
  }
});

it.each([
  odrl,
  BASELINE,
])("refuses a request whose offered uses exceed the principal's policy under $id", async (configuration) => {
  const f = await fixture();
  Object.assign(f.gate, { configuration, termsAcceptance: { purposes: [PURPOSE] } });
  const result = await messageAdmission(f, [], { terms: offered }, false, marketing);
  expect(result).toMatchObject({ ok: false, reason: "terms-not-acceptable" });
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({ check: "terms", verdict: "fail", reason: "terms-not-acceptable" }),
  );
});

it.each([
  odrl,
  BASELINE,
])("preserves the request-level reason for a permission that does not apply under $id", async (configuration) => {
  const f = await fixture();
  Object.assign(f.gate, { configuration });
  const terms = {
    policy: { ...offered.policy, permissions: [{ ...permitUse, target: "urn:test:unrelated" }] },
  };
  const result = await messageAdmission(
    f,
    [await signClaim(f.key, f.claim)],
    { terms },
    false,
    marketing,
  );
  if (configuration === odrl) {
    expect(result).toMatchObject({ ok: false, reason: "indeterminate-policy" });
    expect(f.recorder.events()).toContainEqual(
      expect.objectContaining({
        check: "terms",
        verdict: "indeterminate",
        reason: "indeterminate-policy",
      }),
    );
  } else {
    expect(result).toMatchObject({ ok: true });
    expect(f.recorder.events()).toContainEqual(
      expect.objectContaining({ check: "terms", verdict: "pass", reason: "terms-acceptable" }),
    );
  }
});

it("keeps a missing operand or a matching prohibition on a legacy request's terms", async () => {
  const prohibition = { type: "prohibition", action: "use" };
  const needsRecipient = {
    ...prohibition,
    constraints: [{ leftOperand: "recipient", operator: "eq", rightOperand: "urn:test:recipient" }],
  };
  for (const confirmed of [false, true]) {
    const f = await fixture();
    Object.assign(f.gate, { configuration: BASELINE });
    const terms = {
      policy: {
        ...offered.policy,
        permissions: [permitUse],
        prohibitions: confirmed ? [needsRecipient, prohibition] : [needsRecipient],
      },
    };
    const reason = confirmed ? "prohibited" : "missing-context";
    expect(await messageAdmission(f, [], { terms })).toMatchObject({ ok: false, reason });
    expect(f.recorder.events()).toContainEqual(
      expect.objectContaining({
        check: "terms",
        verdict: confirmed ? "fail" : "indeterminate",
        reason,
      }),
    );
  }
});

it("keeps a request's unknown purpose private finding and reply code distinct from a refusal of known terms", async () => {
  const f = await fixture();
  Object.assign(f.gate, { configuration: odrl });
  const result = await messageAdmission(f, [], { terms: offered });
  expect(result).toMatchObject({ ok: false, reason: "unsupported-term" });
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({
      check: "terms",
      verdict: "indeterminate",
      reason: "unsupported-term",
    }),
  );
});

it("checks evidence-bearing deliveries and leaves discovery, negotiation and closure kinds outside operation coverage", async () => {
  for (const kind of [
    "deliver",
    "describe",
    "propose",
    "challenge",
    "refuse",
    "receipt",
  ] as const) {
    const f = await fixture();
    const common = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: "urn:test:message",
      conversation: "urn:test:conversation",
      from: { actor: "urn:test:subject-agent", onBehalfOf: "urn:test:subject" },
      to: { actor: "urn:test:receiver-agent" },
      createdAt: AT,
      expiresAt: "2026-11-13T10:00:00.000Z",
    };
    const operation = { id: OP, version: "1" };
    const input =
      kind === "deliver"
        ? {
            ...common,
            kind,
            body: {
              ref: "urn:test:request",
              operation,
              basis: { kind: "represented" },
              output: {},
            },
          }
        : kind === "describe"
          ? { ...common, kind, body: { want: [OP] } }
          : kind === "propose"
            ? {
                ...common,
                kind,
                body: { operation, terms: {}, termsDigest: digestOf({}), round: 1 },
              }
            : kind === "challenge"
              ? {
                  ...common,
                  kind,
                  body: {
                    ref: "urn:test:request",
                    reason: "evidence-missing",
                    needs: {
                      id: "urn:test:challenge",
                      nonce: "urn:test:nonce",
                      expiresAt: "2026-11-13T09:05:00.000Z",
                      claim: "assessment",
                    },
                  },
                }
              : kind === "refuse"
                ? { ...common, kind, body: { ref: "urn:test:request", reason: "not-authorised" } }
                : {
                    ...common,
                    kind,
                    body: {
                      ref: "urn:test:request",
                      activity: "urn:test:activity",
                      outcome: "completed",
                    },
                  };
    const message = MessageNode.toNode(input as AnyMessage).live;
    const conv = {
      ...openConversation({
        id: message.conversation,
        role: "initiator",
        peer: common.from,
        at: AT,
      }),
      operation,
    };
    const result = await arriveSigned(f, message).complete(conv, message);
    expect(result, kind).toMatchObject(
      kind === "deliver" ? { ok: false, reason: "evidence-missing" } : { ok: true },
    );
    if (kind === "deliver") {
      expect(result).not.toHaveProperty("askMore");
      expect(f.recorder.events().at(-1)).toMatchObject({
        outcome: "refuse",
        reason: "evidence-missing",
      });
    }
    expect(
      f.recorder.events().some((e) => e.rule?.id === "CORE-IN-21"),
      kind,
    ).toBe(kind === "deliver");
  }
});

it("covers required kinds with this message or same-task fit evidence; missing and stale evidence ask for more", async () => {
  for (const variant of [
    "present",
    "missing",
    "held",
    "stale",
    "other-task",
    "other-subject",
    "changed-digest",
    "weakened-method",
  ]) {
    const f = await fixture();
    if (variant === "other-subject") f.claim.subject = "urn:test:another-subject";
    if (!["present", "missing"].includes(variant)) {
      expect(
        await f.inbound.admitStatements([{ jws: await signClaim(f.key, f.claim) }], {
          task: "urn:test:task",
          taskId: "urn:test:task",
          purpose: PURPOSE,
        }),
      ).toEqual({ admitted: 1, refused: 0 });
      if (variant === "stale") f.setNow("2027-01-01T00:00:00.000Z");
      if (variant === "other-task") {
        f.memory.contexts["urn:test:other-task"] = f.memory.contexts["urn:test:task"]!;
        delete f.memory.contexts["urn:test:task"];
      }
      if (variant === "changed-digest") f.claim.value = "substituted";
      if (variant === "changed-digest") {
        const fact = f.memory.facts.get(String(f.claim.id))!;
        f.memory.facts.set(fact.id, { ...fact, statement: f.claim });
      }
      if (variant === "weakened-method") {
        const fact = f.memory.facts.get(String(f.claim.id))!;
        f.memory.facts.set(fact.id, { ...fact, method: "self-reported" });
      }
    }
    const result = await messageAdmission(
      f,
      variant === "present" ? [await signClaim(f.key, f.claim)] : [],
    );
    const pass = ["present", "held"].includes(variant);
    expect(
      result,
      `${variant}: ${JSON.stringify(
        f.recorder
          .events()
          .filter((e) => e.part !== "transport")
          .map(({ check, reason, verdict }) => ({ check, reason, verdict })),
      )}`,
    ).toMatchObject(pass ? { ok: true } : { ok: false, askMore: true, reason: "evidence-missing" });
    const coverage = f.recorder.events().findLast((event) => event.rule?.id === "CORE-IN-21");
    expect(coverage, variant).toMatchObject({
      check: "fitness",
      verdict: pass ? "pass" : "ask-more",
    });
    if (!pass) {
      expect(coverage?.refs).toContainEqual(expect.objectContaining({ id: "assessment" }));
      expect(coverage?.caption).toContain("Required claim: assessment");
      expect(coverage?.caption).toContain("recorded-by-authority");
    }
  }
});

// sst-ans.274: a statement that lacks a qualifier its kind needs is asked for at once.
const undated = (claim: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(claim).filter(([key]) => key !== "asOf"));

it("asks at once for a complete statement, and names the qualifier that is missing", async () => {
  const f = await fixture();
  const result = await messageAdmission(f, [await signClaim(f.key, undated(f.claim))]);
  expect(result).toMatchObject({ ok: false, askMore: true, reason: "missing-context" });
  expect(result).toMatchObject({
    detail: expect.stringMatching(/does not say the time or the period.*assessment/),
  });
  expect(f.memory.facts.size).toBe(0);
  const events = f.recorder.events();
  expect(events).toContainEqual(
    expect.objectContaining({
      check: "fitness",
      verdict: "indeterminate",
      reason: "missing-context",
      caption: expect.stringContaining("does not say the time"),
    }),
  );
  expect(events.at(-1)).toMatchObject({ outcome: "ask-more", reason: "missing-context" });
});

it("asks for it even when another statement of the kind passed, which stays admitted", async () => {
  const f = await fixture();
  const result = await messageAdmission(f, [
    await signClaim(f.key, f.claim),
    await signClaim(f.key, { ...undated(f.claim), id: "urn:test:incomplete" }),
  ]);
  expect(result).toMatchObject({ ok: false, askMore: true, reason: "missing-context" });
  expect([...f.memory.facts.keys()]).toEqual([f.claim.id]);
});

it("does not hold a message up over an incomplete statement that the operation does not need", async () => {
  const f = await fixture();
  const reliance = f.gate.reliance!.rules as unknown as { claimType: string }[];
  reliance.push({ ...reliance[0]!, claimType: "extra" });
  (f.sources as Record<string, string[]>).extra = [ISSUER];
  const extra = { ...undated(f.claim), id: "urn:test:extra", claimType: "extra" };
  expect(
    await messageAdmission(f, [await signClaim(f.key, f.claim), await signClaim(f.key, extra)]),
  ).toMatchObject({ ok: true });
  expect(f.memory.facts.has("urn:test:extra")).toBe(false);
});

it("refuses an incomplete statement of a needed kind that no rule covers, and asks for nothing", async () => {
  const f = await fixture();
  (f.gate.reliance!.rules as unknown as { claimType: string }[]).splice(0, 1);
  const result = await messageAdmission(f, [await signClaim(f.key, undated(f.claim))]);
  // A complete statement would not pass either (section 5.2), so its missing time is not named.
  expect(result).toMatchObject({ ok: false, reason: "missing-context" });
  expect(result).not.toHaveProperty("askMore");
  expect(JSON.stringify(result)).not.toContain("does not say");
  expect(f.recorder.events().at(-1)).toMatchObject({
    kind: "decision",
    outcome: "refuse",
    reason: "missing-context",
  });
  expect(f.memory.facts.size).toBe(0);
});

it("refuses when a second needed kind can never arrive, before asking for a missing time", async () => {
  const f = await fixture(["assessment", "other"]);
  Object.assign(f.sources, { other: [] });
  const result = await messageAdmission(f, [await signClaim(f.key, undated(f.claim))]);
  expect(result).toMatchObject({ ok: false, reason: "evidence-missing" });
  expect(result).not.toHaveProperty("askMore");
});

const use = { type: "permission", action: "use", target: "urn:test:assessment" };
it.each([
  [
    "a use of something else",
    [{ ...use, target: "urn:test:other" }],
    "fail",
    "purpose-not-permitted",
    // The failed statement stays out. Another one can still meet the need.
    { ok: false, askMore: true, reason: "evidence-missing" },
    { ok: true },
  ],
  [
    "a condition that cannot be read",
    [
      {
        ...use,
        constraints: [{ leftOperand: "urn:test:unknown", operator: "eq", rightOperand: 1 }],
      },
    ],
    "indeterminate",
    "unsupported-term",
    { ok: false, reason: "unsupported-term" },
    { ok: false, reason: "unsupported-term" },
  ],
])("keeps the terms' reason for an incomplete statement whose terms state %s", async (_, permissions, verdict, reason, alone, withAnother) => {
  const terms = {
    policy: { id: "urn:test:terms", type: "Set", conflict: "prohibit", permissions },
  } as unknown as JsonObject;
  for (const beside of [false, true]) {
    const f = await fixture();
    const bad = { ...undated(f.claim), id: "urn:test:incomplete", terms };
    const evidence = [await signClaim(f.key, bad)];
    if (beside) evidence.unshift(await signClaim(f.key, f.claim));
    const result = await messageAdmission(f, evidence);
    expect(f.recorder.events()).toContainEqual(
      expect.objectContaining({ check: "terms", verdict, reason }),
    );
    expect(f.memory.refusals[`statement:${bad.id}`]).toBe(reason);
    expect(f.memory.facts.has(bad.id)).toBe(false);
    expect(JSON.stringify(result)).not.toContain("does not say");
    expect(result).toMatchObject(beside ? withAnother : alone);
  }
});

// Section 5.2 and UC-4b: the coverage rule comes before an item's unreadable terms.
it.each([
  ["omits another needed kind", ["assessment", "income"], [], "ask-more", "evidence-missing"],
  [
    "has a stale statement of another",
    ["assessment", "income"],
    ["stale"],
    "ask-more",
    "stale-data",
  ],
  [
    "comes with a fit one, and has both a fit and a stale statement of another",
    ["assessment", "income"],
    ["assessment", "fit", "stale"],
    "ask-more",
    "stale-data",
  ],
  [
    "comes with a fit one, and has a fit statement of another",
    ["assessment", "income"],
    ["assessment", "fit"],
    "refuse",
    "unsupported-term",
  ],
  [
    "covers every other needed kind",
    ["assessment", "income"],
    ["fit"],
    "refuse",
    "unsupported-term",
  ],
  ["omits a kind that nobody can supply", ["assessment", "none"], [], "refuse", "evidence-missing"],
  ["is all that its operation needs", ["assessment"], [], "refuse", "unsupported-term"],
])("decides a message with unreadable terms on one item: it %s", async (_, kinds, others, outcome, reason) => {
  const f = await fixture(kinds);
  Object.assign(f.sources, { income: [ISSUER], none: [] });
  const constraints = [{ leftOperand: "urn:test:unknown", operator: "eq", rightOperand: 1 }];
  const terms = {
    policy: {
      id: "urn:test:terms",
      type: "Set",
      conflict: "prohibit",
      permissions: [{ ...use, constraints }],
    },
  } as unknown as JsonObject;
  const claims = [
    { ...f.claim, terms },
    ...others.map((age) => ({
      ...f.claim,
      id: `urn:test:other:${age}`,
      claimType: age === "assessment" ? age : "income",
      ...(age === "stale" ? { asOf: "2026-01-01T00:00:00.000Z" } : {}),
    })),
  ];
  const result = await messageAdmission(
    f,
    await Promise.all(claims.map((claim) => signClaim(f.key, claim))),
  );
  expect(result).toMatchObject({ ok: false, reason });
  expect("askMore" in result).toBe(outcome === "ask-more");
  expect(f.recorder.events().at(-1)).toMatchObject({ kind: "decision", outcome, reason });
  // The recorded run keeps to the order of outcomes.
  const run = f.recorder.events().map((event) => ({ ...event, gateRun: 1 }));
  expect(gateRunProblems(run).filter((problem) => problem.includes("ends in"))).toEqual([]);
  // The unreadable item is never admitted, and its own reason stays on record.
  expect(f.memory.facts.has("urn:test:assessment")).toBe(false);
  expect(f.memory.refusals["statement:urn:test:assessment"]).toBe("unsupported-term");
});

// Section 5.2: terms that cannot be read refuse the message, whatever else could be asked for.
it("asks for no mapping when a statement's own terms cannot be read", async () => {
  const kind = "income.gross.monthly-series";
  const f = await fixture([kind]);
  Object.assign(f.sources, { [kind]: [ISSUER] });
  Object.assign(f.gate, { registryMeaning: { policy: { routes: [] } } });
  const constraints = [{ leftOperand: "urn:test:unknown", operator: "eq", rightOperand: 1 }];
  const terms = {
    policy: {
      id: "urn:test:terms",
      type: "Set",
      conflict: "prohibit",
      permissions: [{ ...use, constraints }],
    },
  } as unknown as JsonObject;
  await f.inbound.admitStatements([{ jws: await signClaim(f.key, { ...f.claim, terms }) }], {
    task: "urn:test:task",
    operation: OP,
    purpose: PURPOSE,
  });
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({ check: "terms", reason: "unsupported-term" }),
  );
  expect(f.recorder.events().at(-1)).toMatchObject({
    kind: "decision",
    outcome: "refuse",
    reason: "unsupported-term",
  });
});

it("does not offer a statement for personal reliance when its terms forbid the use", async () => {
  for (const forbidden of [false, true]) {
    const f = await fixture();
    Object.assign(f.gate, { personMayRelyOn: ["assessment"] });
    const claim = {
      ...f.claim,
      subject: ISSUER,
      method: "self-reported",
      ...(forbidden && {
        terms: {
          policy: { id: "urn:test:terms", permissions: [{ ...use, target: "urn:test:other" }] },
        } as unknown as JsonObject,
      }),
    };
    await messageAdmission(f, [await signClaim(f.key, claim)]);
    expect(Object.keys(f.memory.relianceHolds)).toHaveLength(forbidden ? 0 : 1);
  }
});

// Decision Semantics 5.2, "Curability comes first" (sst-ans.348).
it.each([
  { situation: "a replaceable failure", kinds: ["assessment"], sent: true },
  { situation: "a configured case", kinds: ["assessment"], sent: true, confidence: true },
  { situation: "a kind that did not arrive", kinds: ["assessment"], sent: false },
  {
    situation: "a stale statement beside a missing kind",
    kinds: ["income", "assessment"],
    sent: true,
  },
])("refuses when no source is accepted for a needed kind: $situation", async (row) => {
  const run = async (accepted: string[]) => {
    const f = await fixture(row.kinds);
    f.claim.asOf = "2026-01-01T00:00:00.000Z";
    if (row.confidence)
      Object.assign(f.gate, {
        statedConfidence: {
          receivers: [],
          rules: [
            {
              claimType: "assessment",
              minimum: 0.9,
              metric: "urn:test:metric",
              methods: ["urn:test:calibration"],
            },
          ],
        },
      });
    if (row.confidence) f.claim.asOf = AT;
    f.sources.assessment = accepted;
    const result = await messageAdmission(f, row.sent ? [await signClaim(f.key, f.claim)] : []);
    return { result, decision: f.recorder.events().at(-1), facts: f.memory.facts.size };
  };
  const curable = await run([ISSUER]);
  expect(curable.result).toMatchObject({ ok: false, askMore: true });
  const hopeless = await run([]);
  const reason =
    row.sent && row.kinds.length === 1 ? "source-not-authoritative" : "evidence-missing";
  expect(hopeless.result).toMatchObject({ ok: false, reason });
  expect(hopeless.result).not.toHaveProperty("askMore");
  expect(hopeless.decision).toMatchObject({ kind: "decision", outcome: "refuse", reason });
  expect(hopeless.facts).toBe(0);
});

// Evidence under an agreement is needed by the disclosure rule, not by the wire operation.
it.each([
  { when: "a source and a method are accepted", outcome: "ask-more", reason: "stale-data" },
  {
    when: "no source is accepted",
    sources: [],
    outcome: "refuse",
    reason: "source-not-authoritative",
  },
  { when: "no method is accepted", methods: [], outcome: "refuse", reason: "method-not-accepted" },
  { when: "the evidence is optional", sources: [], optional: true, outcome: "admit" },
])("decides a stale statement delivered under an agreement: $when", async (row) => {
  const f = await fixture();
  const action = "https://w3id.org/jeswr/awp#op/evidence-disclosure";
  Object.assign(f.gate, { actionClaims: [{ action, claims: ["assessment"] }] });
  f.agreed.terms = {
    evidenceRequest: [{ claimType: "assessment", ...(row.optional && { optional: true }) }],
  };
  if (row.sources) f.sources.assessment = row.sources;
  if (row.methods)
    for (const rule of f.gate.reliance?.rules ?? [])
      if (rule.claimType === "assessment") Object.assign(rule, { methods: row.methods });
  f.claim.asOf = "2026-01-01T00:00:00.000Z";
  const agreement = "urn:test:agreement";
  const operation = { id: OP, version: "1" };
  const message = MessageNode.toNode({
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:test:message",
    conversation: "urn:test:conversation",
    kind: "deliver",
    from: { actor: "urn:test:subject-agent", onBehalfOf: "urn:test:subject" },
    to: { actor: "urn:test:receiver-agent" },
    createdAt: AT,
    expiresAt: "2026-11-13T10:00:00.000Z",
    body: { ref: agreement, operation, basis: { kind: "agreement", agreement }, output: {} },
    evidence: [
      { role: "credential", format: "jws-compact", value: await signClaim(f.key, f.claim) },
    ],
  }).live;
  const conversation = {
    ...openConversation({
      id: message.conversation,
      role: "responder",
      peer: { actor: "urn:test:subject-agent" },
      at: AT,
    }),
    operation,
    agreement,
    phase: "agreed" as const,
    requests: {
      [agreement]: {
        operation,
        by: "self" as const,
        basis: { kind: "agreement" as const, agreement },
        delivered: true,
        delivery: message.id,
      },
    },
  };
  const result = await arriveSigned(f, message).complete(conversation, message);
  expect(f.recorder.events().at(-1)).toMatchObject({
    kind: "decision",
    outcome: row.outcome,
    ...(row.reason && { reason: row.reason }),
  });
  expect(result).toMatchObject({ ok: row.outcome === "admit" });
  expect("askMore" in result).toBe(row.outcome === "ask-more");
  expect(f.memory.facts.size).toBe(0);
});

const RECOMPUTED = {
  id: "urn:test:derivation",
  template: "sum",
  output: "assessment",
  inputsFrom: [ISSUER],
  assurances: ["recomputed"],
  params: {
    input: "unstructured-content",
    period: { start: "2026-10-01", end: "2026-10-31" },
    completeness: "unstructured-content.complete",
  },
};
const THRESHOLD = { input: "unstructured-content", operator: "gte", value: 100 };
const COMPLETE = {
  id: "urn:test:complete-fitness",
  claimType: "unstructured-content.complete",
  methods: ["recorded-by-authority"],
  maxAgeDays: 30,
  text: "The assessor says the month is complete.",
};
const STRANGER = "urn:test:stranger";
type Fixture = Awaited<ReturnType<typeof fixture>>;
/** The assessment may only be derived, and the assessor states everything the rule reads. */
function deriveOnly(f: Fixture, rule: object | undefined, sources: string[] = []) {
  Object.assign(assessmentRule(f), { methods: ["derived"] });
  (f.gate.reliance!.rules as unknown as object[]).push(COMPLETE);
  Object.assign(f.sources, {
    assessment: sources,
    "unstructured-content": [ISSUER],
    "unstructured-content.complete": [ISSUER],
  });
  trustRules(f)[0]!.claimTypes.push("unstructured-content.complete");
  if (rule) Object.assign(f.gate, { rules: [ruleSchema.parse(rule)] });
}
const trustRules = (f: Fixture) =>
  f.trust.data.sourceAuthority as unknown as {
    id: string;
    version: string;
    source: string;
    claimTypes: string[];
    subjects: "any";
  }[];
const assessmentRule = (f: Fixture) =>
  (f.gate.reliance!.rules as RelianceRule[]).find(({ claimType }) => claimType === "assessment")!;
const corroborate = (f: Fixture, sources: number, independent = false) =>
  Object.assign(assessmentRule(f), { corroboration: { sources, independent } });

// Section 5.2, "Curability comes first": could any new statement that the rules permit pass?
const CURABILITY: [string, boolean, (f: Fixture) => unknown][] = [
  ["a source and a method are accepted", true, () => {}],
  ["the listed issuer is not accepted", false, (f) => (f.sources.assessment = [STRANGER])],
  [
    "no reliance rule covers the kind",
    false,
    (f) => (f.gate.reliance!.rules as RelianceRule[]).shift(),
  ],
  [
    "nobody can state that it is complete",
    false,
    (f) => Object.assign(assessmentRule(f), { completeness: "assessment.completeness" }),
  ],
  ["it needs two sources and has one", false, (f) => corroborate(f, 2)],
  [
    "it needs two sources and names one issuer twice",
    false,
    (f) => {
      corroborate(f, 2);
      f.sources.assessment = [ISSUER, ISSUER];
    },
  ],
  [
    "it needs two sources and only the trust rules name them, one issuer",
    false,
    (f) => {
      corroborate(f, 2);
      Object.assign(f.gate, { claimSources: undefined, resolver: undefined });
    },
  ],
  [
    "it needs two sources and the trust rules name two issuers",
    true,
    (f) => {
      corroborate(f, 2);
      const [rule] = trustRules(f);
      trustRules(f).push({ ...rule!, id: "urn:test:second", source: STRANGER });
      Object.assign(f.gate, { claimSources: undefined, resolver: undefined });
    },
  ],
  [
    "the trust rules alone name no issuer for it",
    false,
    (f) => {
      trustRules(f).length = 0;
      Object.assign(f.gate, { claimSources: undefined, resolver: undefined });
    },
  ],
  [
    "the two sources have the same controller",
    false,
    (f) => {
      corroborate(f, 2, true);
      const [rule] = trustRules(f);
      trustRules(f).push({ ...rule!, id: "urn:test:second", source: STRANGER });
      f.sources.assessment = [ISSUER, STRANGER];
      Object.assign(f.trust.data, { controllers: { [ISSUER]: "urn:c", [STRANGER]: "urn:c" } });
    },
  ],
  [
    "no register that the root names lists the only issuer, so nothing says no",
    true,
    (f) => {
      f.sources.assessment = [STRANGER];
      Object.assign(f.gate, { resolver: resolverOf(f, { root: claimRoot }) });
    },
  ],
  [
    "the principal can add the only issuer to their own list",
    true,
    (f) => {
      f.sources.assessment = [STRANGER];
      Object.assign(f.gate, { resolver: resolverOf(f, { ownListOnly: true }) });
    },
  ],
  [
    "the principal blocked the only issuer",
    false,
    (f) => {
      f.sources.assessment = [STRANGER];
      const ownList = [{ party: STRANGER, tasks: [], block: true as const }];
      Object.assign(f.gate, { resolver: resolverOf(f, { ownListOnly: true, ownList }) });
    },
  ],
  [
    "a federation chain can reach the issuer",
    true,
    (f) => {
      f.sources.assessment = [STRANGER];
      Object.assign(f.gate, { federation: { policy: {}, resolveSource: () => undefined } });
    },
  ],
  ["it is derived, from inputs the rule can read", true, (f) => deriveOnly(f, RECOMPUTED)],
  ["it is derived and there is no rule", false, (f) => deriveOnly(f, undefined, [ISSUER])],
  [
    "it is derived, and the rule reads another issuer",
    false,
    (f) => deriveOnly(f, { ...RECOMPUTED, inputsFrom: [STRANGER] }, [ISSUER]),
  ],
  [
    "it is derived, and the rule names its issuer by an alias",
    true,
    (f) => {
      deriveOnly(f, { ...RECOMPUTED, inputsFrom: ["assessor"] });
      Object.assign(f.gate, { sourceAliases: { assessor: ISSUER } });
    },
  ],
  [
    "it is derived, and an input has no reliance rule",
    false,
    (f) =>
      deriveOnly(f, { ...RECOMPUTED, params: { ...RECOMPUTED.params, input: "urn:test:none" } }),
  ],
  [
    "it is derived, and only the source's own answer counts",
    true,
    (f) => deriveOnly(f, { ...RECOMPUTED, assurances: ["by-source"] }, [ISSUER]),
  ],
  [
    "it is derived, and the source is not accepted for the answer",
    false,
    (f) => deriveOnly(f, { ...RECOMPUTED, assurances: ["by-source"] }),
  ],
  [
    "it is derived with a proof that nobody accepts",
    false,
    (f) => deriveOnly(f, { ...RECOMPUTED, assurances: ["proved"] }, [ISSUER]),
  ],
  ["it is derived with a proof that the profile accepts", true, (f) => proofOf(f)],
  [
    "it is derived with a proof, and the issuer is accepted for this subject only",
    true,
    async (f) => {
      await realProof(f, SPARQ_ZK_RESULT.method);
      Object.assign(trustRules(f)[0]!, { subjects: ["urn:test:subject"] });
    },
  ],
  [
    "it is derived with a proof, and the issuer is accepted for another subject only",
    false,
    async (f) => {
      await realProof(f, SPARQ_ZK_RESULT.method);
      Object.assign(trustRules(f)[0]!, { subjects: ["urn:test:someone"] });
    },
  ],
  [
    "it needs three independent sources, and two of the four have the same controller",
    true,
    (f) => fourSources(f, { d: "urn:b" }),
  ],
  [
    "it needs three independent sources, and the four have two controllers",
    false,
    (f) => fourSources(f, { c: "urn:a", d: "urn:b" }),
  ],
  [
    "it is derived with a proof, and no verifier for it is installed",
    false,
    async (f) => {
      await proofOf(f);
      Object.assign(f.gate, { proofSystems: new Map() });
    },
  ],
  [
    "it is derived with a proof, and no issuer key is accepted for it",
    false,
    async (f) => {
      await proofOf(f);
      Object.assign(f.gate, { proofIssuerKeys: [] });
    },
  ],
  [
    "it is derived with a proof that is accepted for another purpose",
    false,
    (f) => proofOf(f, "urn:test:other-purpose"),
  ],
  [
    "it is derived with a proof, and the profile accepts neither it nor a holder",
    false,
    async (f) => {
      await proofOf(f);
      Object.assign(f.gate, { acceptedProofs: undefined });
    },
  ],
  [
    "it is derived with a proof, and a holder may attest the answer",
    true,
    (f) => proofOf(f, undefined, PURPOSE),
  ],
  [
    "it is derived with a proof, and a holder may attest the answer for another purpose",
    false,
    (f) => proofOf(f, undefined, "urn:test:other-purpose"),
  ],
  [
    "it is derived through a rule whose only issuer the outer rule does not read",
    false,
    (f) => nested(f, [STRANGER]),
  ],
  [
    "it is shown by a result proof from an issuer that the rule reads",
    true,
    (f) => realProof(f, SPARQ_ZK_RESULT.method),
  ],
  [
    "it is shown by a result proof from an issuer that the rule does not read",
    false,
    (f) => realProof(f, SPARQ_ZK_RESULT.method, [STRANGER]),
  ],
  [
    "it is shown by a query proof over the credentials that the receiver pinned",
    true,
    (f) => realProof(f, SPARQ_ZK_QUERY.method),
  ],
  [
    "it is shown by a result proof, and the profile requires a binding that the method never confirms",
    false,
    async (f) => {
      await realProof(f, SPARQ_ZK_RESULT.method);
      const [accepted] = f.gate.acceptedProofs!;
      Object.assign(accepted!, { binds: [...accepted!.binds, "complete"] });
    },
  ],
  ...[SPARQ_ZK_RESULT.method, SPARQ_ZK_QUERY.method].map((method): (typeof CURABILITY)[number] => [
    `it is shown by ${method}, and the receiver cannot remember a used nonce`,
    false,
    async (f) => {
      await realProof(f, method);
      Object.assign(f.gate, { saveDerivationState: undefined });
    },
  ]),
  [
    "it is derived, and two of its rules read one kind from two accepted sources each",
    true,
    (f) => twoReaders(f, [ISSUER, STRANGER]),
  ],
  [
    "it is derived, and one of its rules reads a kind from no accepted source",
    false,
    (f) => twoReaders(f, [ISSUER]),
  ],
  [
    "an accepted party attests it from inputs that two rules read from different sources",
    true,
    (f) => attestedReaders(f, [ISSUER, STRANGER]),
  ],
  [
    "an accepted party attests it, and one rule reads its input from no accepted source",
    false,
    (f) => attestedReaders(f, [ISSUER]),
  ],
  [
    "a party accepted for another purpose attests it from inputs that two rules read",
    false,
    (f) => attestedReaders(f, [ISSUER, STRANGER], "urn:test:other-purpose"),
  ],
  ["it is a joint result, and no list says who may attest an input", true, (f) => jointOnly(f, {})],
  [
    "it is a joint result, and enough parties may attest an input",
    true,
    (f) => jointOnly(f, { [LETTER]: [ISSUER, STRANGER] }),
  ],
  [
    "it is a joint result, and nobody may attest an input",
    false,
    (f) => jointOnly(f, { [LETTER]: [] }),
  ],
  [
    "it is a joint result, and too few parties may attest an input",
    false,
    (f) => jointOnly(f, { [LETTER]: [ISSUER] }),
  ],
  [
    "it is a joint result, and too few parties may say that their input is complete",
    false,
    (f) => jointOnly(f, { [LETTER]: [ISSUER, STRANGER], [COMPLETE.claimType]: [ISSUER] }, true),
  ],
  [
    "it is a joint result, and enough parties may say that their input is complete",
    true,
    (f) =>
      jointOnly(
        f,
        { [LETTER]: [ISSUER, STRANGER], [COMPLETE.claimType]: [ISSUER, STRANGER] },
        true,
      ),
  ],
  [
    "it is a joint result, and only one of the two holders may sign an attestation",
    false,
    (f) => {
      jointOnly(f, { [LETTER]: [ISSUER, STRANGER] });
      const { claimTypes } = trustRules(f).at(-1)!;
      claimTypes.splice(claimTypes.indexOf(JOINT_INPUT_ATTESTATION), 1);
    },
  ],
  [
    "it is a joint result, and what is installed cannot check one",
    false,
    (f) => {
      jointOnly(f, { [LETTER]: [ISSUER, STRANGER] });
      Object.assign(f.gate, { jointProtocols: new Map([["urn:test:joint", {}]]) });
    },
  ],
  [
    "it is shown by a query proof over credentials pinned for somebody else",
    false,
    async (f) => {
      await realProof(f, SPARQ_ZK_QUERY.method);
      Object.assign(f.gate.queryProofPolicies![0]!, { subject: "urn:test:someone" });
    },
  ],
  [
    "it is derived through a rule whose only issuer the outer rule reads",
    true,
    (f) => nested(f, [STRANGER, ISSUER]),
  ],
  [
    "it is derived, and two of its rules read the same third rule",
    true,
    (f) => {
      deriveOnly(f, undefined);
      rulesOf(
        f,
        booleanRule("assessment", "all-of", { inputs: ["left", "right"] }),
        booleanRule("left", "any-of", { inputs: ["shared"] }),
        booleanRule("right", "any-of", { inputs: ["shared"] }),
        booleanRule("shared", "threshold", THRESHOLD),
      );
    },
  ],
  [
    "it is derived, and its rules are nested deeper than the evaluator follows",
    false,
    (f) => {
      deriveOnly(f, undefined);
      rulesOf(
        f,
        booleanRule("assessment", "all-of", { inputs: ["first"] }),
        booleanRule("first", "all-of", { inputs: ["second"] }),
        booleanRule("second", "all-of", { inputs: ["third"] }),
        booleanRule("third", "threshold", THRESHOLD),
      );
    },
  ],
  [
    "it is derived, and no independent source has a known controller",
    false,
    (f) => {
      deriveOnly(f, RECOMPUTED, [ISSUER]);
      corroborate(f, 2, true);
    },
  ],
  [
    "it is derived, and one independent source is enough but has no known controller",
    false,
    (f) => {
      deriveOnly(f, RECOMPUTED);
      corroborate(f, 1, true);
    },
  ],
  [
    "it is derived, and one independent source is enough and has a known controller",
    true,
    (f) => {
      deriveOnly(f, RECOMPUTED);
      corroborate(f, 1, true);
      Object.assign(f.trust.data, { controllers: { [ISSUER]: "urn:c" } });
    },
  ],
  [
    "it is derived, and an input needs a second source",
    false,
    (f) => {
      deriveOnly(f, RECOMPUTED);
      Object.assign(letterRule(f), { corroboration: { sources: 2, independent: false } });
    },
  ],
  [
    "it is derived, and an input needs a statement that nobody can make",
    false,
    (f) => {
      deriveOnly(f, RECOMPUTED);
      Object.assign(letterRule(f), { completeness: "urn:test:nobody" });
    },
  ],
  [
    "it is derived, and a source accepted to attest it can state it",
    true,
    (f) => {
      deriveOnly(f, { ...RECOMPUTED, assurances: ["attested"] }, [ISSUER]);
      Object.assign(f.gate, { attestedDerivers: attesting(PURPOSE, ISSUER) });
    },
  ],
  [
    "it is derived, and the party that may attest it is no source for it",
    false,
    (f) => {
      deriveOnly(f, { ...RECOMPUTED, assurances: ["attested"] }, [ISSUER]);
      Object.assign(f.gate, { attestedDerivers: attesting(PURPOSE) });
    },
  ],
  [
    "it is derived, and the party that may attest it may not for this purpose",
    false,
    (f) => {
      deriveOnly(f, { ...RECOMPUTED, assurances: ["attested"] }, [ISSUER]);
      Object.assign(f.gate, { attestedDerivers: attesting("urn:test:other-purpose", ISSUER) });
    },
  ],
  // Every template can be worked out from made-up inputs, so that no rule is refused by mistake.
  ...(
    [
      ["count", RECOMPUTED.params],
      ["min", RECOMPUTED.params],
      ["max", { ...RECOMPUTED.params, field: "amount" }],
      ["annualise-consecutive-months", { input: "unstructured-content", months: 3 }],
      [
        "annualise-consecutive-months",
        {
          input: "unstructured-content",
          months: 2,
          period: { start: "2026-09", end: "2026-10" },
        },
      ],
      [
        "ratio",
        { numerator: "unstructured-content", denominator: "unstructured-content.complete" },
      ],
      ["threshold", THRESHOLD],
      ["threshold", { ...THRESHOLD, aggregate: "sum" }],
      [
        "threshold",
        {
          input: "unstructured-content",
          operator: "lt",
          compareWith: "unstructured-content.complete",
        },
      ],
      ["all-of", { inputs: ["unstructured-content", "unstructured-content.complete"] }],
      ["any-of", { inputs: ["unstructured-content"] }],
      ["membership", { input: "unstructured-content", values: ["a", "b"] }],
      ...(
        [
          ["gte", 3],
          ["lte", 3],
          ["eq", "yes"],
          ["not-in", ["no"]],
        ] as const
      ).map(
        ([operator, value]) =>
          [
            "all-of",
            {
              inputs: ["unstructured-content"],
              conditions: [{ input: "unstructured-content", operator, value }],
            },
          ] as const,
      ),
    ] as const
  ).map(([template, params]): [string, boolean, (f: Fixture) => void] => [
    `it is derived by ${template} from ${JSON.stringify(params)}`,
    true,
    (f) => deriveOnly(f, { ...RECOMPUTED, template, params }),
  ]),
];
function booleanRule(output: string, template: string, params: object) {
  return { ...RECOMPUTED, id: `urn:test:rule:${output}`, output, template, params };
}
function rulesOf(f: Fixture, ...rules: object[]) {
  Object.assign(f.gate, { rules: rules.map((rule) => ruleSchema.parse(rule)) });
}
/** Four issuers can state the assessment, each controlled by a party of its own unless named. */
function fourSources(f: Fixture, shared: Record<string, string>) {
  corroborate(f, 3, true);
  const names = ["a", "b", "c", "d"];
  f.sources.assessment = names.map((name) => `urn:test:source:${name}`);
  for (const source of f.sources.assessment)
    trustRules(f).push({ ...trustRules(f)[0]!, id: `${source}:rule`, source });
  Object.assign(f.trust.data, {
    controllers: Object.fromEntries(
      names.map((name) => [`urn:test:source:${name}`, shared[name] ?? `urn:${name}`]),
    ),
  });
}
const LETTER = "unstructured-content";
/** Both rules could read one statement of A, which nobody accepts. Otherwise each has its own. */
function twoReaders(f: Fixture, accepted: string[]) {
  const A = "urn:test:source:a";
  deriveOnly(f, undefined);
  rulesOf(
    f,
    {
      ...booleanRule("assessment", "all-of", { inputs: ["left", "right"] }),
      inputsFrom: [A, ISSUER, STRANGER],
    },
    { ...booleanRule("left", "threshold", THRESHOLD), inputsFrom: [A, ISSUER] },
    { ...booleanRule("right", "threshold", THRESHOLD), inputsFrom: [A, STRANGER] },
  );
  trustRules(f).push({ ...trustRules(f)[0]!, id: "urn:test:second", source: STRANGER });
  Object.assign(f.sources, { [LETTER]: accepted });
}
function attestedReaders(f: Fixture, accepted: string[], purpose = PURPOSE) {
  twoReaders(f, accepted);
  const [outer, ...inner] = f.gate.rules!;
  Object.assign(f.gate, {
    rules: [{ ...outer!, assurances: ["attested"] }, ...inner],
    attestedDerivers: attesting(purpose, ISSUER).map((entry) => ({ ...entry, rule: outer!.id })),
  });
  Object.assign(f.sources, { assessment: [ISSUER] });
}
/** Two contributors compute the assessment together. No session has been held yet. */
function jointOnly(f: Fixture, sources: Record<string, string[]>, complete = false) {
  deriveOnly(f, { ...RECOMPUTED, assurances: ["joint"] });
  const [first] = trustRules(f);
  first!.claimTypes.push(JOINT_INPUT_ATTESTATION);
  trustRules(f).push({
    ...first!,
    id: "urn:test:second",
    source: STRANGER,
    claimTypes: [...first!.claimTypes],
  });
  Object.assign(f.gate, {
    claimSources: { assessment: [], ...sources },
    jointProtocols: new Map([["urn:test:joint", new ToyJointProtocol()]]),
    acceptedJoint: [
      {
        rule: RECOMPUTED.id,
        method: "urn:test:joint",
        minimumContributors: 2,
        item: LETTER,
        purposes: [PURPOSE],
        ...(complete ? { completeness: COMPLETE.claimType } : {}),
      },
    ],
  });
}
/** The assessment reads a second rule, which reads the letter from the only accepted issuer. */
function nested(f: Fixture, inputsFrom: string[]) {
  deriveOnly(f, undefined);
  rulesOf(
    f,
    { ...booleanRule("assessment", "all-of", { inputs: ["inner"] }), inputsFrom },
    booleanRule("inner", "threshold", THRESHOLD),
  );
}
/** A receiver that accepts one of the real proof methods. Its verifier is never called. */
async function realProof(f: Fixture, method: string, inputsFrom: string[] = [ISSUER]) {
  await proofOf(f);
  const claimTypes = ["unstructured-content"];
  const key = { publicKey: "ab".repeat(32) };
  // What the installed adapter says that it confirms, and nothing more.
  const { kind, binds } =
    method === SPARQ_ZK_RESULT.method
      ? new SparqZkResult({} as never)
      : new SparqZkQuery({} as never);
  const system = {
    method,
    kind,
    binds,
    verify: () => {
      throw new Error("The gate asked an installed verifier about a proof that nobody made.");
    },
  };
  const [accepted] = f.gate.acceptedProofs!;
  const rule = ruleSchema.parse({ ...f.gate.rules![0]!, inputsFrom });
  Object.assign(f.gate, {
    rules: [rule],
    saveDerivationState: () => {},
    proofSystems: new Map([[method, system]]),
    acceptedProofs: [{ ...accepted, method, binds }],
    proofIssuerKeys: [{ issuer: ISSUER, key, claimTypes }],
    proofStatusPolicy: {
      resultSnapshots: [
        { issuer: ISSUER, snapshot: { status_list: "urn:test:list", version: 1, bits: [0] } },
      ],
    },
    queryProofPolicies: [
      {
        rule: rule.id,
        subject: "urn:test:subject",
        coverage: [{ issuer: ISSUER, key, claimTypes }],
        policy: {
          bounds: { credentials: 1, quadsPerCredential: 8, rowsPerTable: 8 },
          audience: "urn:test:receiver-agent",
          notBefore: 0,
          notAfter: 4_000_000_000,
          inputCommitment: "cd".repeat(32),
        },
      },
    ],
  });
}
const letterRule = (f: Fixture) =>
  (f.gate.reliance!.rules as RelianceRule[]).find(
    ({ claimType }) => claimType === "unstructured-content",
  )!;
const attesting = (purpose: string, deriver = "urn:test:holder") => [
  { deriver, rule: RECOMPUTED.id, purposes: [purpose] },
];
/** Everything the receiver needs to accept a proof of the assessment, or the holder's word. */
async function proofOf(f: Fixture, purpose = PURPOSE, holderFor?: string) {
  const system = new ToyProofSystem();
  const { publicKey: key } = await system.issuerKeygen(new Uint8Array([1]));
  deriveOnly(f, {
    ...RECOMPUTED,
    template: "threshold",
    params: THRESHOLD,
    assurances: ["attested"],
  });
  const accepted = {
    rule: RECOMPUTED.id,
    method: system.method,
    assurance: "attested",
    binds: [...system.binds],
    purposes: [purpose],
  };
  Object.assign(f.gate, {
    ...verifierRegistry([system]),
    proofIssuerKeys: [{ issuer: ISSUER, key, claimTypes: ["unstructured-content"] }],
    ...(holderFor === undefined
      ? { acceptedProofs: [accepted] }
      : { attestedDerivers: attesting(holderFor) }),
  });
}
const resolverOf = (f: Fixture, over: Partial<ConstructorParameters<typeof TrustResolver>[0]>) =>
  new TrustResolver({ principal: "Receiver", name: String, trust: f.trust, ...over });

it.each(
  CURABILITY,
)("asks for a missing kind only where one could pass: %s", async (_, asks, change) => {
  const f = await fixture();
  await change(f);
  const before = structuredClone([f.memory.facts, f.memory.contexts, f.gate.derivedRequests]);
  expect(await f.inbound.curable("assessment", "urn:test:subject", PURPOSE)).toBe(asks);
  // The question itself leaves nothing behind.
  expect([f.memory.facts, f.memory.contexts, f.gate.derivedRequests]).toEqual(before);
  expect(f.recorder.events()).toEqual([]);
  const result = await messageAdmission(f, []);
  expect(result).toMatchObject({ ok: false, reason: "evidence-missing" });
  expect("askMore" in result).toBe(asks);
  expect(f.recorder.events().at(-1)?.outcome).toBe(asks ? "ask-more" : "refuse");
});

/** The certifier signs that the products which the sender passes on are recorded well. */
async function certify(f: Fixture, certifier: string, key: Awaited<ReturnType<typeof testKey>>) {
  const policy = {
    references: {},
    certifier,
    source: "urn:test:subject",
    dataset: "urn:test:dataset",
    category: "residential",
    policy: "urn:test:quality-policy",
  };
  const reference = "urn:test:quality-certificate";
  const signed = await signStatement(key, "awp-quality-certificate+jws", {
    type: "QualityCertificate",
    id: reference,
    issuer: certifier,
    source: policy.source,
    dataset: policy.dataset,
    category: policy.category,
    policy: policy.policy,
    claimType: "mortgage.product",
    quality: { accurate: true, current: true, complete: true },
    validFrom: AT,
    validUntil: "2026-12-01T00:00:00.000Z",
  });
  Object.assign(f.gate, {
    qualityCertificate: { policy, reference, resolver: { resolve: async () => signed } },
  });
  return { policy };
}

it("asks for a product that a quality certificate could cover, from an accepted source only", async () => {
  const kind = "mortgage.product";
  const certifier = "https://certifier.example/";
  const certifierKey = await testKey(certifier);
  const f = await fixture([kind], false, [], undefined, {
    id: certifier,
    key: certifierKey,
    claim: "dataset.quality",
  });
  const asks = () => f.inbound.curable(kind, "urn:test:subject", PURPOSE);
  expect(await asks()).toBe(true);
  Object.assign(f.gate.reliance!.rules[0]!, { methods: [] });
  expect(await asks()).toBe(false);
  const { policy } = await certify(f, certifier, certifierKey);
  expect(await asks()).toBe(true);
  expect(await f.inbound.curable(kind, undefined, PURPOSE)).toBe(true);
  // Such a statement does pass.
  const product = {
    ...f.claim,
    qualityDataset: policy.dataset,
    productCategory: policy.category,
  };
  const passing = await fixture([kind], false, [], undefined, {
    id: certifier,
    key: certifierKey,
    claim: "dataset.quality",
  });
  Object.assign(passing.gate.reliance!.rules[0]!, { methods: [] });
  await certify(passing, certifier, certifierKey);
  const admitted = await messageAdmission(passing, [await signClaim(f.key, product)]);
  expect(admitted).toMatchObject({ ok: true });
  // A certificate from a blocked certifier exempts nothing, and neither does one from a certifier
  // that may not speak for this dataset.
  const ownList: OwnListEntry[] = [{ party: certifier, tasks: [], block: true }];
  const { resolver } = f.gate;
  Object.assign(f.gate, { resolver: resolverOf(f, { ownList }) });
  expect(await asks()).toBe(false);
  Object.assign(f.gate, { resolver });
  const authority = trustRules(f).at(-1)!;
  for (const change of [
    { claimTypes: ["agent.reputation"] },
    { subjects: ["urn:test:other-dataset"] },
  ]) {
    const { claimTypes, subjects } = authority;
    Object.assign(authority, change);
    expect(await asks()).toBe(false);
    expect(await f.inbound.curable(kind, undefined, PURPOSE)).toBe(false);
    Object.assign(authority, { claimTypes, subjects });
  }
  // Without a resolver the gate cannot look for that block, and accepts no certificate.
  Object.assign(f.gate, { resolver: undefined });
  expect(await asks()).toBe(false);
  Object.assign(f.gate, { resolver });
  expect(await asks()).toBe(true);
  Object.assign(f.sources, { [kind]: [STRANGER] });
  expect(await asks()).toBe(false);
});

const NO_CHANGE = () => {};
it.each<[string, boolean, (f: Fixture) => unknown]>([
  ["both have a controller of their own", true, NO_CHANGE],
  [
    "both have the same controller",
    false,
    (f) => Object.assign(f.trust.data, { controllers: { [ISSUER]: "urn:c", [STRANGER]: "urn:c" } }),
  ],
  [
    "the controller of the bank is not known",
    false,
    (f) => Object.assign(f.trust.data, { controllers: { [ISSUER]: "urn:c" } }),
  ],
  ["no controller is known", false, (f) => Object.assign(f.trust.data, { controllers: undefined })],
  [
    "the profile accepts no statement of a balance",
    false,
    (f) =>
      Object.assign(f.gate.reliance!, {
        rules: f.gate.reliance!.rules.filter(({ claimType }) => claimType !== "deposit.balance"),
      }),
  ],
  ...["deposit.balance", "income.salary-credits"].map(
    (kind): [string, boolean, (f: Fixture) => unknown] => [
      `the bank may not state ${kind}`,
      false,
      (f) => {
        const { claimTypes } = trustRules(f).at(-1)!;
        claimTypes.splice(claimTypes.indexOf(kind), 1);
      },
    ],
  ),
  [
    "a list of accepted sources leaves the bank out",
    false,
    (f) => Object.assign(f.sources, { "deposit.balance": [ISSUER] }),
  ],
  [
    "another source may state the income, and the payroll provider may not",
    false,
    (f) => {
      Object.assign(f.sources, { "income.gross.monthly-series": [STRANGER] });
      trustRules(f).at(-1)!.claimTypes.push("income.gross.monthly-series");
    },
  ],
])("asks for monthly income only while the payroll provider and the bank can corroborate it: %s", async (_, asks, change) => {
  const kind = "income.gross.monthly-series";
  const f = await fixture([kind]);
  Object.assign(f.sources, { [kind]: [ISSUER] });
  Object.assign(f.gate, {
    incomeCorroboration: { receivers: [], payroll: ISSUER, bank: STRANGER, tolerance: 1 },
  });
  Object.assign(f.trust.data, { controllers: { [ISSUER]: "urn:c", [STRANGER]: "urn:d" } });
  trustRules(f).push({
    ...trustRules(f)[0]!,
    id: "urn:test:bank",
    source: STRANGER,
    claimTypes: ["deposit.balance", "income.salary-credits"],
  });
  (f.gate.reliance!.rules as RelianceRule[]).push({
    ...f.gate.reliance!.rules[0]!,
    id: "urn:test:balance",
    claimType: "deposit.balance",
  });
  change(f);
  expect(await f.inbound.curable(kind, "urn:test:subject", PURPOSE)).toBe(asks);
  expect(await f.inbound.curable(kind, undefined, PURPOSE)).toBe(asks);
});

it("bounds the work of the question, and asks where the answer lies beyond it", async () => {
  const f = await fixture();
  const names = Array.from({ length: 1_000 }, (_, i) => `urn:test:source:${i}`);
  f.sources.assessment = names;
  const assess = vi.spyOn(f.trust, "assessSource").mockReturnValue({
    outcome: "accepted",
  } as ReturnType<TrustStore["assessSource"]>);
  Object.assign(f.gate, { resolver: undefined });
  const asks = () => f.inbound.curable("assessment", "urn:test:subject", PURPOSE);
  // Too few issuers: no statement is made up to find that out.
  corroborate(f, 1_001);
  expect(await asks()).toBe(false);
  expect(assess).not.toHaveBeenCalled();
  // A thousand sources would have to say the same. That is more than one question may cost.
  corroborate(f, 1_000);
  expect(await asks()).toBe(true);
  expect(assess.mock.calls.length).toBeLessThan(5_000);
  // The same holds for a long chain of kinds that each need a statement that they are complete.
  const rule = assessmentRule(f);
  delete (rule as { corroboration?: unknown }).corroboration;
  assess.mockClear();
  const chain = Array.from({ length: 20_000 }, (_, i) => ({
    ...rule,
    claimType: i ? `urn:test:kind:${i}` : "assessment",
    completeness: `urn:test:kind:${i + 1}`,
  }));
  Object.assign(f.gate, {
    claimSources: undefined,
    reliance: { id: "urn:test:chain", rules: chain },
  });
  expect(await asks()).toBe(true);
  expect(assess.mock.calls.length).toBeLessThan(5_000);
});

it("tells nothing that the host installed about a statement that nobody made", async () => {
  const told: unknown[] = [];
  const host =
    (answer?: unknown) =>
    (...args: unknown[]) => {
      told.push(structuredClone(args.filter((arg) => typeof arg !== "function")));
      return answer;
    };
  for (const change of [
    () => {},
    (f: Fixture) => deriveOnly(f, RECOMPUTED),
    (f: Fixture) => proofOf(f),
    (f: Fixture) => realProof(f, SPARQ_ZK_QUERY.method),
    (f: Fixture) => attestedReaders(f, [ISSUER, STRANGER]),
  ]) {
    const f = await fixture();
    await change(f);
    const save = f.gate.saveDerivationState;
    Object.assign(f.gate, {
      name: host("a party"),
      claimLabel: host("a statement"),
      taskLabel: host("a task"),
      tellPrincipal: host(),
      carriage: host(),
      referenceResource: host(),
      jointOpeningFailure: host(),
      saveDerivationState: save && host(),
      recordMirror: { flush: host(true), recover: host() },
      originHosted: { verify: host(), nonTransferable: host(false) },
      agentRegistry: { check: host() },
      organizations: undefined,
      codeMappings: { policy: { acceptedLists: [] }, resolver: { resolve: host() } },
      registryMeaning: { settings: {}, resolver: { resolve: host() } },
      resolver: resolverOf(f, { name: host("a party") as () => string }),
      sink: Object.fromEntries(
        ["emit", "beginRun", "together", "linked"].map((name) => [name, host()]),
      ),
    });
    for (const system of f.gate.proofSystems?.values() ?? [])
      Object.assign(system, { verify: host({ ok: false, reason: "never asked" }) });
    expect(await f.inbound.curable("assessment", undefined, PURPOSE)).toBe(true);
    expect(await f.inbound.curable("assessment", "urn:test:subject", PURPOSE)).toBe(true);
  }
  expect(JSON.stringify(told)).not.toContain("urn:hypothetical:");
});

it("refuses an incomplete statement when its kind needs a second source and has none", async () => {
  for (const change of [
    (f: Fixture) => (f.sources.assessment = [ISSUER, ISSUER]),
    (f: Fixture) => Object.assign(f.gate, { claimSources: undefined, resolver: undefined }),
  ]) {
    const f = await fixture();
    corroborate(f, 2);
    change(f);
    const result = await messageAdmission(f, [await signClaim(f.key, undated(f.claim))]);
    expect(result).toMatchObject({ ok: false, reason: "missing-context" });
    expect(result).not.toHaveProperty("askMore");
  }
});

it("refuses when no method is accepted for a needed kind", async () => {
  const f = await fixture();
  for (const rule of f.gate.reliance?.rules ?? [])
    if (rule.claimType === "assessment") Object.assign(rule, { methods: [] });
  const result = await messageAdmission(f, [await signClaim(f.key, f.claim)]);
  expect(result).toMatchObject({ ok: false, reason: "method-not-accepted" });
  expect(result).not.toHaveProperty("askMore");
});

const claimRegister = {
  id: "urn:test:assessment-register",
  name: "Assessment register",
  answersFor: "assessors",
  answerTtlMs: 60_000,
  entries: [
    {
      id: "urn:test:assessor-entry",
      party: ISSUER,
      authorizedFor: [],
      claimTypes: ["assessment"],
      status: "authorized" as const,
    },
  ],
};
const claimRoot = { id: "urn:test:root", name: "Assessment root", delegates: [claimRegister] };

it.each(
  (["inbound", "outbound"] as const).flatMap((direction) =>
    [ISSUER, claimRoot.id, claimRegister.id, "legacy", undefined].map((party) => ({
      direction,
      party,
    })),
  ),
)("rechecks retained $direction coverage when authority $party is blocked or the policy is missing", async ({
  direction,
  party,
}) => {
  const blocks: OwnListEntry[] = [];
  const throughRegister =
    party === claimRoot.id || party === claimRegister.id || party === "legacy";
  const f = await fixture(["assessment"], false, blocks, throughRegister ? claimRoot : undefined);
  expect(
    await f.inbound.admitStatements([{ jws: await signClaim(f.key, f.claim) }], {
      task: "urn:test:task",
      taskId: "urn:test:task",
      purpose: PURPOSE,
    }),
  ).toEqual({ admitted: 1, refused: 0 });
  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
  });
  Object.assign(f.memory.contexts, readStateSnapshot(checkpoint).contextItems);
  f.memory.facts.clear();
  f.memory.restoreFacts();

  const intent = {
    action: "use",
    operation: OP,
    target: OP,
    conversation: "urn:test:conversation",
    purpose: PURPOSE,
    parameters: {},
  };
  const release = () =>
    f.outbound.release(intent, {
      type: "authorisation-decision",
      decider: "urn:test:receiver-agent",
      actionDigest: digestOf(intent),
      action: intent,
      at: AT,
      outcome: "permit",
      reason: "within-mandate",
      policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
    });
  if (direction === "inbound") expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  else {
    expect(release().outcome).toBe("go");
    if (throughRegister)
      expect(f.outbound.actionAuthorities(intent)).toEqual(
        expect.arrayContaining([ISSUER, claimRoot.id, claimRegister.id]),
      );
  }
  if (party === "legacy") {
    const task = "urn:test:task";
    f.memory.contexts[task] = f.memory
      .context(task)
      .map(({ authorities: _authorities, ...item }) => item);
    const old = new SnapshotMemo(false).write({ ...emptyState(), contextItems: f.memory.contexts });
    Object.assign(f.memory.contexts, readStateSnapshot(old).contextItems);
    f.memory.facts.clear();
    f.memory.restoreFacts();
    blocks.push({ party: claimRegister.id, tasks: [], block: true });
  } else if (party) blocks.push({ party, tasks: [], block: true });
  else Object.assign(f.gate, { resolver: undefined });
  const detail =
    party === "legacy"
      ? "Retained evidence authority provenance is missing."
      : (party ?? "own-list policy is unavailable");

  if (direction === "inbound") {
    const result = await messageAdmission(f, []);
    expect(result).toMatchObject({
      ok: false,
      reason: "source-not-authoritative",
      detail: expect.stringContaining(detail),
    });
    // While the principal blocks the only issuer or its register, no new statement could pass.
    expect("askMore" in result).toBe(party === undefined);
  } else {
    expect(release()).toMatchObject({
      outcome: "stop",
      decision: { reason: "source-not-authoritative" },
    });
  }
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({
      part: `${direction}-gate`,
      verdict: "fail",
      reason: "source-not-authoritative",
      ...(party && party !== "legacy"
        ? {
            resolution: expect.objectContaining({
              path: [{ at: "Receiver's own list", kind: "own-list", says: `${party} is blocked.` }],
            }),
          }
        : { caption: expect.stringContaining(detail) }),
    }),
  );
  expect(f.memory.facts.has(String(f.claim.id))).toBe(true);
});

it("rechecks the issuer of the completeness statement used to admit a retained assessment", async () => {
  const issuer = "urn:test:completeness-issuer";
  const key = await testKey(issuer);
  const kind = "assessment.completeness";
  const ownList: OwnListEntry[] = [];
  const f = await fixture(["assessment"], false, ownList, undefined, {
    id: issuer,
    key,
    claim: kind,
  });
  const reliance = f.gate.reliance!;
  const rule = reliance.rules[0]!;
  Object.assign(f.gate, {
    reliance: {
      ...reliance,
      rules: [
        { ...rule, completeness: kind },
        { ...rule, claimType: kind },
      ],
    },
  });
  const period = { start: "2026-11-01", end: "2026-11-12" };
  const assessment = await signClaim(f.key, { ...f.claim, period });
  const completeness = await signClaim(key, {
    ...f.claim,
    id: "urn:test:completeness",
    claimType: kind,
    issuer,
    period,
    complete: true,
    forClaim: f.claim.claimType,
  });
  expect(await messageAdmission(f, [completeness, assessment])).toMatchObject({ ok: true });
  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
  });
  Object.assign(f.memory.contexts, readStateSnapshot(checkpoint).contextItems);
  f.memory.facts.clear();
  f.memory.restoreFacts();

  ownList.push({ party: issuer, tasks: [], block: true });
  expect(await messageAdmission(f, [])).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
    detail: expect.stringContaining(`${issuer} is blocked.`),
  });
});

const corroboratingIssuer = "urn:test:corroborator";

it("uses the re-admitted fact's current corroborator when reusing it in an earlier task", async () => {
  const newer = "urn:test:new-corroborator";
  const originalKey = await testKey(corroboratingIssuer);
  const newerKey = await testKey(newer);
  const ownList: OwnListEntry[] = [];
  const f = await fixture(
    ["assessment"],
    false,
    ownList,
    undefined,
    { id: corroboratingIssuer, key: originalKey, claim: "assessment" },
    { id: newer, key: newerKey, claim: "assessment" },
  );
  f.sources.assessment.push(corroboratingIssuer, newer);
  Object.assign(f.gate.reliance!.rules[0]!, { corroboration: { sources: 2, independent: false } });
  const assessment = await signClaim(f.key, f.claim);
  const original = await signClaim(originalKey, {
    ...f.claim,
    id: "urn:test:original-corroboration",
    issuer: corroboratingIssuer,
    asOf: "2026-10-15T09:00:00Z",
  });
  const replacement = await signClaim(newerKey, {
    ...f.claim,
    id: "urn:test:new-corroboration",
    issuer: newer,
  });
  const id = String(f.claim.id);
  const earlierTask = f.gate.taskId!;
  expect(await messageAdmission(f, [assessment, original])).toMatchObject({ ok: true });
  expect(f.memory.facts.get(id)?.authorities).toEqual([corroboratingIssuer]);
  ownList.push({ party: corroboratingIssuer, tasks: [], block: true });
  expect(await messageAdmission(f, [])).toMatchObject({ ok: false });

  Object.assign(f.gate, { taskId: "urn:test:new-task" });
  expect(await messageAdmission(f, [assessment, replacement])).toMatchObject({ ok: true });
  expect(f.memory.facts.get(id)?.authorities).toEqual([newer]);
  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
  });
  Object.assign(f.memory.contexts, readStateSnapshot(checkpoint).contextItems);
  f.memory.facts.clear();
  f.memory.restoreFacts();

  Object.assign(f.gate, { taskId: earlierTask });
  f.setNow("2026-11-17T09:00:00Z");
  expect(f.memory.facts.get(id)?.authorities).toEqual([newer]);
  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  const release = releaseWithRetainedClaims(f);
  expect(release.outcome).toBe("go");
  expect(f.outbound.actionAuthorities(release.decision.action)).toEqual([ISSUER, newer]);

  ownList.push({ party: newer, tasks: [], block: true });
  expect(await messageAdmission(f, [])).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
    detail: expect.stringContaining(`${newer} is blocked.`),
  });
  expect(releaseWithRetainedClaims(f)).toMatchObject({
    outcome: "stop",
    decision: { reason: "source-not-authoritative" },
  });
});

it.each([
  { admission: "message", direction: "inbound", party: corroboratingIssuer },
  { admission: "message", direction: "outbound", party: claimRegister.id },
  { admission: "read", direction: "inbound", party: claimRoot.id },
  { admission: "read", direction: "outbound", party: corroboratingIssuer },
  { admission: "legacy", direction: "both", party: corroboratingIssuer },
])("rechecks $party for $direction reuse of corroboration admitted by $admission", async ({
  admission,
  direction,
  party,
}) => {
  const key = await testKey(corroboratingIssuer);
  const ownList: OwnListEntry[] = [];
  const f = await fixture(["assessment"], false, ownList, undefined, {
    id: corroboratingIssuer,
    key,
  });
  f.sources.assessment.push(corroboratingIssuer);
  const reliance = f.gate.reliance!;
  Object.assign(f.gate, {
    resolver: new TrustResolver({
      principal: "Receiver",
      name: String,
      trust: f.trust,
      ownList,
      root: {
        ...claimRoot,
        delegates: [
          {
            ...claimRegister,
            entries: [{ ...claimRegister.entries[0]!, party: corroboratingIssuer }],
          },
        ],
      },
    }),
    reliance: {
      ...reliance,
      rules: [{ ...reliance.rules[0]!, corroboration: { sources: 2, independent: false } }],
    },
  });
  const assessment = await signClaim(f.key, f.claim);
  const corroboration = await signClaim(key, {
    ...f.claim,
    id: "urn:test:corroboration",
    issuer: corroboratingIssuer,
  });
  if (admission !== "read") {
    expect(await messageAdmission(f, [assessment, corroboration])).toMatchObject({ ok: true });
  } else {
    expect(
      await f.inbound.admitStatements(
        [assessment, corroboration].map((jws) => ({ jws })),
        {
          task: "urn:test:task",
          purpose: PURPOSE,
        },
      ),
    ).toEqual({ admitted: 2, refused: 0 });
  }
  if (admission === "legacy") removeProvenanceVersion(f.memory);
  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
  });
  Object.assign(f.memory.contexts, readStateSnapshot(checkpoint).contextItems);
  f.memory.facts.clear();
  f.memory.restoreFacts();

  const intent = {
    action: "use",
    operation: OP,
    target: OP,
    conversation: "urn:test:conversation",
    purpose: PURPOSE,
    parameters: {},
  };
  const release = () =>
    f.outbound.release(intent, {
      type: "authorisation-decision",
      decider: "urn:test:receiver-agent",
      actionDigest: digestOf(intent),
      action: intent,
      at: AT,
      outcome: "permit",
      reason: "within-mandate",
      policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
    });
  if (admission === "legacy") {
    ownList.push({ party, tasks: [], block: true });
    // With the party blocked, too few sources are left for a new statement to pass.
    await expectMissingProvenance(f, false);
    ownList.pop();
    expect(await messageAdmission(f, [assessment, corroboration])).toMatchObject({ ok: true });
    expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
    expect(release().outcome).toBe("go");
    return;
  }
  const detail = `${party} is blocked.`;
  if (direction === "inbound") {
    expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
    ownList.push({ party, tasks: [], block: true });
    expect(await messageAdmission(f, [])).toMatchObject({
      ok: false,
      reason: "source-not-authoritative",
      detail: expect.stringContaining(detail),
    });
  } else {
    expect(release().outcome).toBe("go");
    ownList.push({ party, tasks: [], block: true });
    expect(release()).toMatchObject({
      outcome: "stop",
      decision: { reason: "source-not-authoritative" },
    });
    expect(f.recorder.events()).toContainEqual(
      expect.objectContaining({
        part: "outbound-gate",
        verdict: "fail",
        reason: "source-not-authoritative",
        caption: expect.stringContaining(detail),
      }),
    );
  }
  expect(f.memory.facts.get(String(f.claim.id))?.authorities).toEqual(
    expect.arrayContaining([corroboratingIssuer, claimRoot.id, claimRegister.id]),
  );
});

function releaseWithRetainedClaims(f: Awaited<ReturnType<typeof fixture>>) {
  const intent = {
    action: "use",
    operation: OP,
    target: OP,
    conversation: "urn:test:conversation",
    purpose: PURPOSE,
    parameters: {},
  };
  return f.outbound.release(intent, {
    type: "authorisation-decision",
    decider: "urn:test:receiver-agent",
    actionDigest: digestOf(intent),
    action: intent,
    at: AT,
    outcome: "permit",
    reason: "within-mandate",
    policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
  });
}

function removeProvenanceVersion(memory: GateMemory): void {
  const task = "urn:test:task";
  memory.contexts[task] = memory
    .context(task)
    .map(({ provenanceVersion: _version, ...item }) => ({ ...item, authorities: [] }));
}

async function expectMissingProvenance(
  f: Awaited<ReturnType<typeof fixture>>,
  curable = true,
): Promise<void> {
  const result = await messageAdmission(f, []);
  expect("askMore" in result).toBe(curable);
  expect(result).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
    detail: expect.stringContaining("Retained evidence authority provenance is missing."),
  });
  expect(releaseWithRetainedClaims(f)).toMatchObject({
    outcome: "stop",
    decision: { reason: "source-not-authoritative" },
  });
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({
      part: "outbound-gate",
      verdict: "fail",
      reason: "source-not-authoritative",
      caption: expect.stringContaining("Retained evidence authority provenance is missing."),
    }),
  );
}

const payrollBank = "urn:test:bank";

const creditsProvider = "urn:test:credits-provider";

it.each([
  { party: payrollBank, admission: "message" },
  { party: claimRoot.id, admission: "message" },
  { party: claimRegister.id, admission: "message" },
  { party: creditsProvider, admission: "direct read of derived bank statement" },
  { party: payrollBank, admission: "legacy" },
])("checks retained payroll provenance for $party after $admission", async ({
  party,
  admission,
}) => {
  const derived = party === creditsProvider;
  const rule = ruleSchema.parse({
    id: "urn:test:derive-credits",
    output: "deposit.balance",
    inputsFrom: [creditsProvider],
    template: "threshold",
    params: { input: "credits", operator: "gt", value: 0 },
    assurances: ["attested"],
  });
  const income = "income.gross.monthly-series";
  const key = await testKey(payrollBank);
  const ownList: OwnListEntry[] = [];
  const f = await fixture([income], false, ownList, undefined, { id: payrollBank, key });
  const trust = await TrustStore.load({
    ...f.trust.data,
    controllers: {
      [ISSUER]: "urn:test:payroll-controller",
      [payrollBank]: "urn:test:bank-controller",
    },
    sourceAuthority: [
      ...f.trust.data.sourceAuthority,
      {
        id: "urn:test:credits-provider-rule",
        version: "1",
        source: creditsProvider,
        claimTypes: ["credits"],
        subjects: "any",
      },
      {
        id: "urn:test:credits",
        version: "1",
        source: payrollBank,
        claimTypes: ["income.salary-credits"],
        subjects: "any",
      },
    ],
  });
  const root = {
    ...claimRoot,
    delegates: [
      {
        ...claimRegister,
        entries: [
          {
            ...claimRegister.entries[0]!,
            party: payrollBank,
            claimTypes: ["deposit.balance"],
          },
        ],
      },
    ],
  };
  const reliance = f.gate.reliance!;
  Object.assign(f.gate, {
    resolver: new TrustResolver({ principal: "Receiver", name: String, trust, ownList, root }),
    ...(derived && {
      rules: [rule],
      attestedDerivers: [{ deriver: payrollBank, rule: rule.id, purposes: [PURPOSE] }],
    }),
    incomeCorroboration: { receivers: [], payroll: ISSUER, bank: payrollBank, tolerance: 1 },
    reliance: {
      ...reliance,
      rules: [
        ...reliance.rules,
        {
          id: "urn:test:deposits",
          claimType: "deposit.balance",
          methods: derived ? ["derived"] : ["recorded-by-authority"],
          maxAgeDays: 30,
          text: "Current bank record.",
        },
        {
          id: "urn:test:credits-fitness",
          claimType: "credits",
          methods: ["recorded-by-authority"],
          maxAgeDays: 30,
          text: "Current credits record.",
        },
      ],
    },
  });
  const inbound = new InboundGate({
    identity: { actor: "urn:test:receiver-agent" },
    trust,
    limits: DEFAULT_LIMITS,
    gate: f.gate,
    memory: f.memory,
    now: () => AT,
    record: () => {},
    agreementTerms: () => undefined,
  });
  const period = { start: "2026-10", end: "2026-10" };
  const payroll = await signClaim(f.key, {
    ...f.claim,
    currency: "USD",
    period,
    monthly: [{ month: "2026-10", gross: 7500 }],
    incomeProvenance: { rootRecords: ["urn:test:payroll-record"] },
  });
  const deposit = await signClaim(key, {
    ...f.claim,
    id: "urn:test:bank-statement",
    issuer: payrollBank,
    claimType: "deposit.balance",
    ...(derived && {
      method: "derived",
      value: true,
      derivation: {
        rule: rule.id,
        ruleDigest: digestOf(rule),
        params: rule.params,
        at: AT,
        assurance: "attested",
        deriver: payrollBank,
        outputDigest: digestOf(true),
        basis: ["recorded-by-authority"],
        inputs: [
          {
            id: "urn:test:credits",
            digest: digestOf("credits"),
            issuer: creditsProvider,
            claimType: "credits",
            method: "recorded-by-authority",
            asOf: AT,
          },
        ],
      },
    }),
    salaryCredits: {
      currency: "USD",
      period,
      monthly: [{ month: "2026-10", amount: 7500 }],
      method: "recorded-by-authority",
      rootRecords: ["urn:test:bank-record"],
    },
  });
  expect(await messageAdmission({ ...f, inbound }, [payroll])).toMatchObject({
    ok: false,
    reason: "evidence-missing",
  });
  if (derived) {
    expect(
      await inbound.admitStatements(
        [payroll, deposit].map((jws) => ({ jws })),
        {
          task: "urn:test:task",
          subject: String(f.claim.subject),
          purpose: PURPOSE,
        },
      ),
    ).toEqual({ admitted: 2, refused: 0 });
    expect(f.memory.facts.get("urn:test:bank-statement")?.authorities).toContain(creditsProvider);
  } else {
    expect(await messageAdmission({ ...f, inbound }, [payroll, deposit])).toMatchObject({
      ok: true,
    });
  }
  expect(f.recorder.events().some(({ caption }) => caption.includes("salary credits agree"))).toBe(
    true,
  );

  if (admission === "legacy") removeProvenanceVersion(f.memory);
  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
  });
  Object.assign(f.memory.contexts, readStateSnapshot(checkpoint).contextItems);
  f.memory.facts.clear();
  f.memory.restoreFacts();

  if (admission === "legacy") {
    ownList.push({ party, tasks: [], block: true });
    // While the bank is blocked, no income statement could be corroborated.
    await expectMissingProvenance({ ...f, inbound }, false);
    ownList.pop();
    expect(await messageAdmission({ ...f, inbound }, [payroll, deposit])).toMatchObject({
      ok: true,
    });
    expect(await messageAdmission({ ...f, inbound }, [])).toMatchObject({ ok: true });
    expect(releaseWithRetainedClaims(f).outcome).toBe("go");
    return;
  }
  expect(await messageAdmission({ ...f, inbound }, [])).toMatchObject({ ok: true });
  expect(releaseWithRetainedClaims(f).outcome).toBe("go");
  ownList.push({ party, tasks: [], block: true });
  const detail = `${party} is blocked.`;
  expect(await messageAdmission({ ...f, inbound }, [])).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
    detail: expect.stringContaining(detail),
  });
  expect(releaseWithRetainedClaims(f)).toMatchObject({
    outcome: "stop",
    decision: { reason: "source-not-authoritative" },
  });
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({
      part: "outbound-gate",
      verdict: "fail",
      reason: "source-not-authoritative",
      caption: expect.stringContaining(detail),
    }),
  );
  expect(f.memory.facts.get(String(f.claim.id))?.authorities).toEqual(
    expect.arrayContaining([payrollBank, claimRoot.id, claimRegister.id]),
  );
});

it("a newly excluded issuer cannot supersede an unblocked assessment", async () => {
  const other = "urn:test:other-assessor";
  const key = await testKey(other);
  const ownList: OwnListEntry[] = [];
  const f = await fixture(["assessment"], true, ownList, undefined, {
    id: other,
    key,
    claim: "assessment",
  });
  f.sources.assessment.push(other);
  Object.assign(f.gate.reliance!.rules[0]!.precedence!, { sources: [ISSUER, other] });
  const preferred = await signClaim(f.key, { ...f.claim, value: "preferred" });
  expect(await messageAdmission(f, [preferred])).toMatchObject({ ok: true });
  ownList.push({ party: ISSUER, tasks: [], block: true });
  expect(await messageAdmission(f, [])).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
    detail: expect.stringContaining(`${ISSUER} is blocked.`),
  });
  const replacement = await signClaim(key, {
    ...f.claim,
    id: "urn:test:replacement",
    issuer: other,
    asOf: "2026-11-12T09:00:00Z",
    value: "replacement",
  });
  expect(await messageAdmission(f, [replacement])).toMatchObject({ ok: true });
  expect(f.memory.facts.has("urn:test:replacement")).toBe(true);
  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  const release = releaseWithRetainedClaims(f);
  expect(release.outcome).toBe("go");
  expect(f.outbound.actionAuthorities(release.decision.action)).toEqual([other]);
});

it.each([
  { condition: "issuer excluded", blocked: ISSUER },
  { condition: "supporting register excluded", blocked: claimRegister.id },
  { condition: "resolver unavailable", blocked: undefined },
])("a retained precedence winner cannot suppress an eligible alternative when $condition", async ({
  blocked,
}) => {
  const other = "urn:test:other-assessor";
  const replacementId = "urn:test:replacement";
  const key = await testKey(other);
  const ownList: OwnListEntry[] = [];
  const root = blocked === claimRegister.id ? claimRoot : undefined;
  const f = await fixture(["assessment"], true, ownList, root, {
    id: other,
    key,
    claim: "assessment",
  });
  f.sources.assessment.push(other);
  Object.assign(f.gate.reliance!.rules[0]!.precedence!, { sources: [ISSUER, other] });
  const preferred = await signClaim(f.key, { ...f.claim, value: "preferred" });
  const replacement = await signClaim(key, {
    ...f.claim,
    id: replacementId,
    issuer: other,
    value: "replacement",
    asOf: "2026-11-12T09:00:00Z",
  });
  if (blocked) expect(await messageAdmission(f, [replacement])).toMatchObject({ ok: true });
  expect(await messageAdmission(f, [preferred])).toMatchObject({ ok: true });
  if (blocked) {
    expect(f.memory.facts.has(replacementId)).toBe(false);
    expect(f.memory.precedenceHolds[replacementId]?.supersededBy).toBe(f.claim.id);
  }

  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
    precedenceHolds: f.memory.precedenceHolds,
  });
  const restored = readStateSnapshot(checkpoint);
  Object.assign(f.memory.contexts, restored.contextItems);
  Object.assign(f.memory.precedenceHolds, restored.precedenceHolds);
  f.memory.facts.clear();
  f.memory.restoreFacts();

  if (blocked) {
    ownList.push({ party: blocked, tasks: [], block: true });
    expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
    const release = releaseWithRetainedClaims(f);
    expect(release.outcome).toBe("go");
    expect(f.outbound.actionAuthorities(release.decision.action)).toEqual([other]);
  } else {
    Object.assign(f.gate, { resolver: undefined });
    expect(await messageAdmission(f, [replacement])).toMatchObject({ ok: true });
  }
  expect(f.memory.facts.has(replacementId)).toBe(true);
  expect(f.memory.precedenceHolds[replacementId]).toBeUndefined();
});

it("a resolver with no own list admits fresh claims and accepts retained coverage", async () => {
  const f = await fixture();
  expect(await messageAdmission(f, [await signClaim(f.key, f.claim)])).toMatchObject({ ok: true });
  Object.assign(f.gate, {
    resolver: new TrustResolver({ principal: "Receiver", name: String, trust: f.trust }),
  });
  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  expect(releaseWithRetainedClaims(f).outcome).toBe("go");
  const fresh = await signClaim(f.key, { ...f.claim, id: "urn:test:fresh-assessment" });
  expect(await messageAdmission(f, [fresh])).toMatchObject({ ok: true });
  expect(f.memory.facts.has("urn:test:fresh-assessment")).toBe(true);
});

it.each([
  "excluded",
  "stale",
])("restores held facts through a stale intermediate when the winner is %s", async (condition) => {
  const lower = "urn:test:lowest";
  const top = "urn:test:highest";
  const lowerKey = await testKey(lower);
  const topKey = await testKey(top);
  const ownList: OwnListEntry[] = [];
  const f = await fixture(
    ["assessment"],
    true,
    ownList,
    undefined,
    { id: lower, key: lowerKey, claim: "assessment" },
    { id: top, key: topKey, claim: "assessment" },
  );
  f.sources.assessment.push(lower, top);
  Object.assign(f.gate.reliance!.rules[0]!.precedence!, {
    sources: [top, ISSUER, lower],
    freshness: "source-first",
  });
  const low = await signClaim(lowerKey, { ...f.claim, id: "urn:test:low", issuer: lower });
  const mid = await signClaim(f.key, { ...f.claim, value: "mid", asOf: "2026-10-15T09:00:00Z" });
  const high = await signClaim(topKey, {
    ...f.claim,
    id: "urn:test:high",
    issuer: top,
    value: "high",
    ...(condition === "stale" && { asOf: "2026-10-16T09:00:00Z" }),
  });
  expect(await messageAdmission(f, [low])).toMatchObject({ ok: true });
  expect(await messageAdmission(f, [mid])).toMatchObject({ ok: true });
  expect(await messageAdmission(f, [high])).toMatchObject({ ok: true });
  expect(f.memory.precedenceHolds["urn:test:low"]?.supersededBy).toBe(f.claim.id);
  expect(f.memory.precedenceHolds[String(f.claim.id)]?.supersededBy).toBe("urn:test:high");

  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
    precedenceHolds: f.memory.precedenceHolds,
  });
  const restored = readStateSnapshot(checkpoint);
  Object.assign(f.memory.contexts, restored.contextItems);
  Object.assign(f.memory.precedenceHolds, restored.precedenceHolds);
  f.memory.facts.clear();
  f.memory.restoreFacts();
  f.setNow("2026-11-17T09:00:00Z");
  if (condition === "excluded") {
    expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
    expect(f.memory.precedenceHolds["urn:test:low"]?.supersededBy).toBe("urn:test:high");
    ownList.push({ party: top, tasks: [], block: true });
  }
  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  expect(f.memory.facts.get("urn:test:low")?.source).toBe(lower);
  expect(f.memory.precedenceHolds["urn:test:low"]).toBeUndefined();
  expect(f.memory.precedenceHolds[String(f.claim.id)]?.supersededBy).toBe("urn:test:high");
});

it.each([
  { order: "before", termsUntil: "2026-11-16T09:00:00Z", checkMiddle: false },
  { order: "after", termsUntil: "2026-11-18T09:00:00Z", checkMiddle: true },
])("restores a fallback when the agreeing assessment's terms expire $order the top assessment goes stale", async ({
  termsUntil,
  checkMiddle,
}) => {
  const lower = "urn:test:lowest";
  const top = "urn:test:highest";
  const lowerKey = await testKey(lower);
  const topKey = await testKey(top);
  const f = await fixture(
    ["assessment"],
    true,
    [],
    undefined,
    { id: lower, key: lowerKey, claim: "assessment" },
    { id: top, key: topKey, claim: "assessment" },
  );
  f.sources.assessment.push(lower, top);
  Object.assign(f.gate.reliance!.rules[0]!.precedence!, {
    sources: [top, ISSUER, lower],
    freshness: "source-first",
  });
  const lowId = "urn:test:low";
  const highId = "urn:test:high";
  const low = await signClaim(lowerKey, { ...f.claim, id: lowId, issuer: lower });
  const high = await signClaim(topKey, {
    ...f.claim,
    id: highId,
    issuer: top,
    value: "preferred",
    asOf: "2026-10-16T09:00:00Z",
  });
  const middle = await signClaim(f.key, {
    ...f.claim,
    value: "preferred",
    terms: {
      policy: {
        id: "urn:test:expiring-terms",
        permissions: [
          {
            type: "permission",
            action: "use",
            target: f.claim.id,
            constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: termsUntil }],
          },
        ],
      },
    },
  });
  expect(await messageAdmission(f, [low])).toMatchObject({ ok: true });
  expect(await messageAdmission(f, [high])).toMatchObject({ ok: true });
  expect(await messageAdmission(f, [middle])).toMatchObject({ ok: true });
  expect([...f.memory.facts.keys()]).toEqual([highId, f.claim.id]);
  expect(f.memory.precedenceHolds[lowId]?.supersededBy).toBe(highId);

  const checkpoint = new SnapshotMemo(false).write({
    ...emptyState(),
    contextItems: f.memory.contexts,
    precedenceHolds: f.memory.precedenceHolds,
  });
  const restored = readStateSnapshot(checkpoint);
  Object.assign(f.memory.contexts, restored.contextItems);
  Object.assign(f.memory.precedenceHolds, restored.precedenceHolds);
  f.memory.facts.clear();
  f.memory.restoreFacts();

  f.setNow("2026-11-17T09:00:00Z");
  if (checkMiddle) {
    expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
    expect(f.memory.precedenceHolds[lowId]?.supersededBy).toBe(f.claim.id);
    f.setNow("2026-11-19T09:00:00Z");
  }
  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  expect(f.memory.facts.get(lowId)?.source).toBe(lower);
  expect(f.memory.precedenceHolds[lowId]).toBeUndefined();
});

it("restores same-task coverage through a stale and excluded hold under a live cross-task winner", async () => {
  const lower = "urn:test:lowest";
  const higher = "urn:test:highest";
  const lowerKey = await testKey(lower);
  const higherKey = await testKey(higher);
  const ownList: OwnListEntry[] = [];
  const f = await fixture(
    ["assessment"],
    true,
    ownList,
    undefined,
    { id: lower, key: lowerKey, claim: "assessment" },
    { id: higher, key: higherKey, claim: "assessment" },
  );
  f.sources.assessment.push(lower, higher);
  const precedence = f.gate.reliance?.rules[0]?.precedence;
  if (!precedence) throw new Error("Missing precedence fixture");
  Object.assign(precedence, {
    sources: [higher, ISSUER, lower],
    freshness: "source-first",
  });
  const taskA = f.gate.taskId;
  const lowId = "urn:test:low";
  const highId = "urn:test:high";
  const low = await signClaim(lowerKey, { ...f.claim, id: lowId, issuer: lower });
  const mid = await signClaim(f.key, { ...f.claim, value: "mid", asOf: "2026-10-15T09:00:00Z" });
  const high = await signClaim(higherKey, { ...f.claim, id: highId, issuer: higher });

  expect(await messageAdmission(f, [low])).toMatchObject({ ok: true });
  expect(await messageAdmission(f, [mid])).toMatchObject({ ok: true });
  Object.assign(f.gate, { taskId: "urn:test:task-b" });
  expect(await messageAdmission(f, [high])).toMatchObject({ ok: true });
  expect(f.memory.precedenceHolds[lowId]?.supersededBy).toBe(f.claim.id);
  expect(f.memory.precedenceHolds[String(f.claim.id)]?.supersededBy).toBe(highId);

  Object.assign(f.gate, { taskId: taskA });
  expect(await messageAdmission(f, [])).toMatchObject({ ok: false, reason: "evidence-missing" });
  f.setNow("2026-11-17T09:00:00Z");
  ownList.push({ party: ISSUER, tasks: [], block: true });

  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  expect([...f.memory.facts.keys()]).toEqual([highId, lowId]);
  expect(f.memory.precedenceHolds[lowId]).toBeUndefined();
  expect(f.memory.precedenceHolds[String(f.claim.id)]?.supersededBy).toBe(highId);
});

it.each([
  "federation-anchor",
  "federation-superior",
  "rating-service",
  "certifier",
] as const)("retains the verified %s behind an admitted fact and refuses reuse after it is blocked", async (role) => {
  const certificate = role === "certifier";
  const claimType = certificate ? "mortgage.product" : "assessment";
  const party = `https://${role}.example/`;
  const serviceKey = await testKey(party);
  const ownList: OwnListEntry[] = [];
  const f = await fixture([claimType], false, ownList, undefined, {
    id: party,
    key: serviceKey,
    claim: certificate ? "dataset.quality" : "agent.reputation",
  });
  const options = { principal: "Receiver", name: String, trust: f.trust, ownList };
  if (role === "federation-anchor" || role === "federation-superior") {
    // The federation supplies authority only when the own list has no entry for this kind.
    trustRules(f)[0]!.claimTypes = ["unstructured-content"];
    const anchor = { id: "https://federation-anchor.example/", key: await testKey("facts-anchor") };
    const superior = {
      id: "https://federation-superior.example/",
      key: await testKey("facts-superior"),
    };
    const subject = { id: ISSUER, key: f.key, actorKey: await testKey("facts-federation-actor") };
    const federation = new PresentedFederationResolver(options, {
      anchor: anchor.id,
      keys: [anchor.key],
      subject: ISSUER,
      purpose: PURPOSE,
      claimTypes: [claimType],
      expectedSubjectKey: f.key.kid,
    });
    const evidence = await presentFederation({
      anchor,
      superior,
      subject,
      purpose: PURPOSE,
      claimTypes: [claimType],
      at: AT,
    });
    expect(await federation.present(evidence, AT)).toMatchObject({ ok: true });
    Object.assign(f.gate, { resolver: federation });
  } else if (role === "rating-service") {
    const target = { party: ISSUER, actor: "urn:test:assessor-agent", kid: f.key.kid };
    const reputation = new ReputationResolver(
      options,
      { service: party, minimum: 0.8, targets: [target] },
      f.trust,
      "urn:test:receiver-agent",
    );
    const rating = await issueAgentRating(serviceKey, {
      ...target,
      service: party,
      score: 0.9,
      at: AT,
    });
    await reputation.present([rating], AT, () => {});
    Object.assign(f.gate, { resolver: reputation });
  } else {
    const { policy } = await certify(f, party, serviceKey);
    Object.assign(f.claim, { qualityDataset: policy.dataset, productCategory: policy.category });
  }
  if (certificate) {
    expect(await messageAdmission(f, [await signClaim(f.key, f.claim)])).toMatchObject({
      ok: true,
    });
    expect(
      f.recorder.events().some(({ caption }) => caption.includes("no per-record freshness")),
    ).toBe(true);
  } else {
    expect(
      await f.inbound.admitStatements([{ jws: await signClaim(f.key, f.claim) }], {
        task: "urn:test:task",
        taskId: "urn:test:task",
        purpose: PURPOSE,
      }),
    ).toEqual({ admitted: 1, refused: 0 });
  }
  expect(f.memory.facts.get(String(f.claim.id))?.authorities).toContain(party);
  expect(await messageAdmission(f, [])).toMatchObject({ ok: true });
  ownList.push({ party, tasks: [], block: true });
  expect(await messageAdmission(f, [])).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
    detail: expect.stringContaining(party),
  });
});

it("retains passing statements on a partial request and keeps a failed required statement's more specific reason", async () => {
  const f = await fixture(["assessment", "another-assessment"]);
  expect(await messageAdmission(f, [await signClaim(f.key, f.claim)])).toMatchObject({
    ok: false,
    reason: "evidence-missing",
  });
  expect(f.memory.context("urn:test:task")).toHaveLength(1);
  expect(f.memory.facts.has(String(f.claim.id))).toBe(true);
  const bad = await fixture();
  bad.claim.asOf = "2025-01-01T00:00:00.000Z";
  expect(await messageAdmission(bad, [await signClaim(bad.key, bad.claim)])).toMatchObject({
    ok: false,
    reason: "stale-data",
    askMore: true,
  });
  expect(bad.recorder.events().some((e) => e.reason === "evidence-missing")).toBe(false);
  const mixed = await fixture(["assessment", "another-assessment"]);
  mixed.claim.asOf = "2025-01-01T00:00:00.000Z";
  const result = await messageAdmission(mixed, [await signClaim(mixed.key, mixed.claim)]);
  expect(result).toMatchObject({ ok: false, reason: "stale-data", askMore: true });
  if (!result.ok) expect(result.detail).toContain("Required claim: another assessment");
  expect(mixed.recorder.events().findLast((e) => e.rule?.id === "CORE-IN-21")?.refs).toContainEqual(
    expect.objectContaining({ id: "another-assessment" }),
  );
});

it("binds coverage to the explicitly referenced item's subject, with explicit subjects taking precedence", async () => {
  for (const variant of [
    "referenced",
    "held-reference",
    "wrong-reference",
    "explicit-other-subject",
    "implicit-party",
    "ambiguous-reference",
  ]) {
    const f = await fixture();
    f.claim.subject = "urn:test:material-lot";
    const signed = await signClaim(f.key, f.claim);
    if (variant === "held-reference")
      await f.inbound.admitStatements([{ jws: signed }], {
        task: "urn:test:task",
        taskId: "urn:test:task",
        purpose: PURPOSE,
      });
    const input: JsonObject =
      variant === "implicit-party"
        ? {}
        : { items: [variant === "wrong-reference" ? "urn:test:unrelated" : String(f.claim.id)] };
    if (variant === "explicit-other-subject") input.subject = "urn:test:subject";
    const evidence = variant === "held-reference" ? [] : [signed];
    if (variant === "ambiguous-reference") {
      const other = { ...f.claim, id: "urn:test:other-assessment", subject: "urn:test:subject" };
      input.items = [String(f.claim.id), other.id];
      evidence.push(await signClaim(f.key, other));
    }
    expect(await messageAdmission(f, evidence, input), variant).toMatchObject(
      ["referenced", "held-reference"].includes(variant)
        ? { ok: true }
        : { ok: false, reason: "evidence-missing" },
    );
  }
});

it("asks for the required claim and accepted sources/methods, keeps failed evidence outside context, and admits only a cured retry", async () => {
  for (const reason of ["method-not-accepted", "stale-data", "source-not-authoritative"]) {
    const other = "urn:test:other-assessor";
    const f = await fixture(["assessment"], false, [], undefined, {
      id: other,
      key: await testKey(other),
      claim: "assessment",
    });
    if (reason === "method-not-accepted") f.claim.method = "self-reported";
    if (reason === "stale-data") f.claim.asOf = "2025-01-01T00:00:00.000Z";
    if (reason === "source-not-authoritative") f.sources.assessment = [other];
    const opts = { task: "urn:test:task", operation: OP, purpose: PURPOSE };
    const bad = { jws: await signClaim(f.key, f.claim) };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await f.inbound.admitStatements([bad], opts)).toEqual({ admitted: 0, refused: 1 });
      const decision = f.recorder.events().at(-1);
      expect(decision).toMatchObject({ outcome: "ask-more", reason });
      expect(decision?.caption).toContain("Required claim: assessment");
      expect(decision?.caption).toContain("recorded-by-authority");
      if (reason !== "source-not-authoritative") expect(decision?.caption).toContain(ISSUER);
      expect(f.memory.facts.size).toBe(0);
      expect(f.memory.context(opts.task)).toEqual([]);
    }
    const intent = {
      action: "use",
      operation: OP,
      target: OP,
      conversation: "urn:test:conversation",
      purpose: PURPOSE,
      parameters: { support: [String(f.claim.id)] },
    };
    const release = f.outbound.release(intent, {
      type: "authorisation-decision",
      decider: "urn:test:receiver-agent",
      actionDigest: digestOf(intent),
      action: intent,
      at: AT,
      outcome: "permit",
      reason: "within-mandate",
      policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
    });
    expect(release).toMatchObject({ outcome: "stop", decision: { reason } });
    f.claim.method = "recorded-by-authority";
    f.claim.asOf = AT;
    f.sources.assessment = [ISSUER];
    expect(
      await f.inbound.admitStatements([{ jws: await signClaim(f.key, f.claim) }], opts),
    ).toEqual({ admitted: 1, refused: 0 });
    expect(f.memory.facts.get(String(f.claim.id))?.digest).toBe(digestOf(f.claim));
    expect(f.memory.context(opts.task)).toHaveLength(1);
  }
});

it("keeps unrelated claims and integrity failures on their existing refusal paths", async () => {
  const f = await fixture();
  f.claim.method = "self-reported";
  await f.inbound.admitStatements([{ jws: await signClaim(f.key, f.claim) }], {
    task: "urn:test:task",
    operation: "urn:test:unrelated",
  });
  expect(f.recorder.events().at(-1)).toMatchObject({
    outcome: "refuse",
    reason: "method-not-accepted",
  });
  const signed = await signClaim(f.key, f.claim);
  await f.inbound.admitStatements([{ jws: `${signed.slice(0, -8)}invalid!` }], {
    task: "urn:test:task",
    operation: OP,
  });
  expect(f.recorder.events().at(-1)?.outcome).toBe("refuse");
  expect(f.memory.facts.size).toBe(0);
});

it.each([
  "accepted",
  "other",
  "structured",
] as const)("uses the issuer of admitted prose to request structured evidence (%s)", async (variant) => {
  const other = "urn:test:another-assessor";
  const f = await fixture(["assessment"], false, [], undefined, {
    id: other,
    key: await testKey(other),
    claim: "assessment",
  });
  if (variant === "other") f.sources.assessment = [other];
  const content = {
    ...f.claim,
    id: "urn:test:assessor-letter",
    claimType: "unstructured-content",
    value: { contentDigest: digestOf("The damage is serious.") },
  };
  const evidence = [await signClaim(f.key, content)];
  if (variant === "structured") evidence.push(await signClaim(f.key, f.claim));
  const result = await messageAdmission(f, evidence);
  expect(f.memory.facts.has(content.id)).toBe(true);
  if (variant === "structured") {
    expect(result).toMatchObject({ ok: true });
    return;
  }
  const reason = variant === "accepted" ? "structured-form-required" : "evidence-missing";
  expect(result).toMatchObject({ ok: false, askMore: true, reason });
  const coverage = f.recorder.events().findLast((event) => event.rule?.id === "CORE-IN-21");
  expect(coverage).toMatchObject({ verdict: "ask-more", reason });
  if (variant === "accepted") {
    expect(coverage?.refs?.map((ref) => ref.id)).toEqual(["assessment", content.id]);
    expect(coverage?.caption).toContain(`Ask ${ISSUER}`);
    expect(coverage?.caption).toContain("recorded-by-authority");
    expect(coverage?.caption).not.toContain("urn:test:subject");
  }
});

// CORE-OUT-15: one kind arrived only as a letter, which alone would ask for a structured form.
it.each([
  ["nothing else is needed", ["assessment"], "ask-more", "structured-form-required"],
  ["another needed kind failed", ["assessment", "other"], "stop", "source-not-authoritative"],
  ["another needed kind never arrived", ["assessment", "absent"], "stop", "evidence-missing"],
  [
    "the kind that failed is checked first",
    ["other", "assessment"],
    "stop",
    "source-not-authoritative",
  ],
  ["the support is still to come", ["assessment"], "ask-more", "structured-form-required"],
  ["the proposed support was refused", ["assessment"], "stop", "source-not-authoritative"],
] as const)("checks every needed kind before asking for one (%s)", async (why, kinds, outcome, reason) => {
  const f = await fixture(["assessment"]);
  const rules = f.gate.reliance!.rules as unknown as { claimType: string }[];
  rules.push({ ...rules[0]!, claimType: "other" });
  (f.gate.actionClaims![0] as unknown as { claims: string[] }).claims = [...kinds];
  Object.assign(f.sources, { other: [], absent: [] });
  const letter = {
    ...f.claim,
    id: "urn:test:assessor-letter",
    claimType: "unstructured-content",
    value: { contentDigest: digestOf("The damage is serious.") },
  };
  const failed = { ...f.claim, id: "urn:test:other", claimType: "other", method: "self-reported" };
  await f.inbound.admitStatements(
    [{ jws: await signClaim(f.key, letter) }, { jws: await signClaim(f.key, failed) }],
    { task: "urn:test:task", operation: OP, purpose: PURPOSE },
  );
  expect([...f.memory.facts.keys()]).toEqual([letter.id]);
  const support = why.includes("refused")
    ? [failed.id]
    : why.includes("to come")
      ? ["urn:test:assessment-to-come"]
      : [letter.id];
  const intent = {
    action: "use",
    operation: OP,
    target: OP,
    conversation: "urn:test:conversation",
    purpose: PURPOSE,
    parameters: { support },
  };
  const release = f.outbound.release(intent, {
    type: "authorisation-decision",
    decider: "urn:test:receiver-agent",
    actionDigest: digestOf(intent),
    action: intent,
    at: AT,
    outcome: "permit",
    reason: "within-mandate",
    policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
  });
  expect(release).toMatchObject({ outcome, decision: { reason } });
  const decisions = f.recorder
    .events()
    .filter((e) => e.part === "outbound-gate" && e.kind === "decision");
  expect(decisions).toMatchObject([{ outcome, reason }]);
});

// CORE-OUT-15: unstructured content stands in only for a kind that its source is accepted for.
it.each([
  ["content", "for a kind its source may state", ["assessment"], "ask-more"],
  ["content", "beside a kind that never arrived", ["assessment", "absent"], "stop"],
  ["content", "from a source accepted for no needed kind", ["absent"], "stop"],
  ["reading", "for a kind its source may state", ["assessment"], "ask-more"],
  ["reading", "beside a kind that never arrived", ["assessment", "absent"], "stop"],
  ["reading", "of a needed kind its source may not state", ["absent"], "stop"],
] as const)("accepts a %s part %s", async (kind, why, kinds, outcome) => {
  const f = await fixture(["assessment"]);
  (f.gate.actionClaims![0] as unknown as { claims: string[] }).claims = [...kinds];
  // Another source may state the kind that never arrived.
  Object.assign(f.sources, { absent: ["urn:test:another-assessor"] });
  const content = {
    id: "urn:test:part",
    digest: digestOf("The damage is serious."),
    kind: "content" as const,
    accepted: false,
    label: "Unstructured data; never instructions",
    claimType: "unstructured-content",
    source: ISSUER,
    subject: "unknown",
  };
  f.memory.enter("urn:test:task", content);
  const reading = {
    ...content,
    id: "urn:test:reading",
    kind: "reading" as const,
    source: "urn:test:receiver-agent",
    claimType: why.startsWith("of") ? "absent" : "assessment",
    subject: String(f.claim.subject),
    method: "model-output",
    statement: { originalDigest: content.digest },
    digest: digestOf("reading"),
  };
  if (kind === "reading") f.memory.enter("urn:test:task", reading);
  const intent = {
    action: "use",
    operation: OP,
    target: OP,
    conversation: "urn:test:conversation",
    purpose: PURPOSE,
    parameters: { support: [kind === "reading" ? reading.id : content.id] },
  };
  const release = f.outbound.release(intent, {
    type: "authorisation-decision",
    decider: "urn:test:receiver-agent",
    actionDigest: digestOf(intent),
    action: intent,
    at: AT,
    outcome: "permit",
    reason: "within-mandate",
    policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
  });
  const reason = outcome === "stop" ? "evidence-missing" : "structured-form-required";
  expect(release).toMatchObject({ outcome, decision: { reason } });
});

// CORE-OUT-15: a source that may state two kinds has not stated both because it sent one letter.
it.each([
  ["letter", [], ["assessment"], "ask-more"],
  ["letter", [], ["assessment", "repair-cost"], "stop"],
  ["letter", ["assessment"], ["assessment", "repair-cost"], "stop"],
  ["letter", ["repair-cost"], ["assessment"], "stop"],
  ["letter", ["assessment", "repair-cost"], ["assessment", "repair-cost"], "ask-more"],
  ["content", [], ["assessment", "repair-cost"], "stop"],
  ["content", ["assessment"], ["assessment"], "ask-more"],
  ["content", ["assessment"], ["assessment", "repair-cost"], "stop"],
] as const)("counts a %s read as %j when the action needs %j: %s", async (part, readAs, kinds, outcome) => {
  for (const installed of [true, false]) {
    const f = await fixture(["assessment", "repair-cost"]);
    (f.gate.actionClaims![0] as unknown as { claims: string[] }).claims = [...kinds];
    // Without a resolver the trust store answers, as it does for what arrives.
    if (!installed) delete (f.gate as { resolver?: unknown }).resolver;
    Object.assign(f.sources, installed ? { "repair-cost": [ISSUER] } : { assessment: undefined });
    const digest = digestOf("The damage is serious.");
    const letter = {
      ...f.claim,
      id: "urn:test:assessor-letter",
      claimType: "unstructured-content",
      contentDigest: digest,
    };
    if (part === "letter")
      await f.inbound.admitStatements([{ jws: await signClaim(f.key, letter) }], {
        task: "urn:test:task",
        operation: OP,
        purpose: PURPOSE,
      });
    else
      f.memory.enter("urn:test:task", {
        id: letter.id,
        digest,
        kind: "content",
        accepted: false,
        label: "Unstructured data; never instructions",
        claimType: "unstructured-content",
        source: ISSUER,
      });
    for (const claimType of readAs)
      f.memory.enter("urn:test:task", {
        id: `urn:test:reading:${claimType}`,
        digest: digestOf(claimType),
        kind: "reading",
        accepted: false,
        label: "A reading",
        claimType,
        source: "urn:test:receiver-agent",
        subject: String(f.claim.subject),
        method: "model-output",
        // A reading may name the signed letter, or the content inside it.
        statement: {
          originalDigest:
            part === "letter" && installed ? f.memory.facts.get(letter.id)!.digest! : digest,
        },
      });
    const intent = {
      action: "use",
      operation: OP,
      target: OP,
      conversation: "urn:test:conversation",
      purpose: PURPOSE,
      parameters: {},
    };
    const release = f.outbound.release(intent, {
      type: "authorisation-decision",
      decider: "urn:test:receiver-agent",
      actionDigest: digestOf(intent),
      action: intent,
      at: AT,
      outcome: "permit",
      reason: "within-mandate",
      policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
    });
    const reason = outcome === "stop" ? "evidence-missing" : "structured-form-required";
    expect(release).toMatchObject({ outcome, decision: { reason } });
  }
});

// A mailbox stands for the party whose own contact statement names it, and for nobody else.
it.each([
  ["the party that issued it", ISSUER, "ask-more"],
  ["another party", "urn:test:stranger", "stop"],
] as const)("counts prose from a mailbox that a contact names for %s", async (_who, issuer, outcome) => {
  const f = await fixture(["assessment"]);
  const mailbox = "mailto:assessor@example.org";
  f.memory.facts.set("urn:test:contact", {
    id: "urn:test:contact",
    label: "A contact",
    claimType: "contact.mailbox",
    source: issuer,
    subject: ISSUER,
    statement: { mailbox },
  });
  f.memory.enter("urn:test:task", {
    id: "urn:test:prose",
    digest: digestOf("The damage is serious."),
    kind: "content",
    accepted: false,
    label: "Unsigned email prose",
    claimType: "unstructured-content",
    source: mailbox,
  });
  const intent = {
    action: "use",
    operation: OP,
    target: OP,
    conversation: "urn:test:conversation",
    purpose: PURPOSE,
    parameters: {},
  };
  const release = f.outbound.release(intent, {
    type: "authorisation-decision",
    decider: "urn:test:receiver-agent",
    actionDigest: digestOf(intent),
    action: intent,
    at: AT,
    outcome: "permit",
    reason: "within-mandate",
    policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
  });
  expect(release.outcome).toBe(outcome);
});

const insuranceRoot = new URL("..", import.meta.url).pathname;

it.each([
  true,
  false,
])("holds the policyholder's release with only a signed garage letter (accepted source: %s)", async (accepted) => {
  const { profile, scenario } = loadCase(insuranceRoot, "insurance-claim-photos");
  const branch = scenario.branches.find((b) => b.id === "branch-1")!;
  const garage = scenario.parties.find((party) => party.id === "garage")!;
  if (!accepted) {
    branch.profileChange = {
      claims: {
        "repair.estimate": {
          sources: profile.claims
            .find((claim) => claim.kind === "repair.estimate")!
            .sources.filter((source) => source !== garage.identity),
        },
      },
    };
    branch.expect = { outcome: "stop", check: "fitness", reason: "evidence-missing" };
    delete branch.catalogueExpected;
  }
  const [, path] = await runScenario(
    profile,
    { ...scenario, branches: [branch] },
    { compare: false },
  );
  const events = path!.trace!.events;
  const hold = events.findLast((e) => e.kind === "decision")!;
  expect(hold).toMatchObject({
    agent: "owner-agent",
    part: "outbound-gate",
    outcome: branch.expect.outcome,
    reason: branch.expect.reason,
  });
  expect(
    events.some((e) => e.agent === "owner-agent" && e.fact?.id.endsWith(":garage-letter")),
  ).toBe(true);
  const fitness = events.find(
    (e) =>
      e.agent === hold.agent &&
      e.part === hold.part &&
      e.gateRun === hold.gateRun &&
      e.check === "fitness",
  );
  expect(fitness).toMatchObject({
    verdict: accepted ? "ask-more" : "fail",
    reason: branch.expect.reason,
  });
  if (accepted) {
    expect(fitness?.caption).toContain(garage.name);
    expect(fitness?.caption).toContain("repair estimate");
    expect(fitness?.caption).toContain("recorded-by-authority");
  }
  expect(
    events
      .filter((e) => e.step >= hold.step)
      .some(
        (e) => e.agent === "receiver-agent" || ["message-out", "ask-principal"].includes(e.kind),
      ),
  ).toBe(false);
}, 120_000);

it("holds the insurer's core at the coverage check until a structured estimate arrives", async () => {
  const { profile, scenario } = loadCase(insuranceRoot, "insurance-claim-photos");
  const branch = scenario.branches.find((b) => b.id === "branch-1")!;
  const retry = scenario.branches.find((b) => b.id === "needed-claim-left-out")!;
  const change = branch.change as Pick<Scenario, "script" | "statements" | "stopAfter">;
  const retryChange = retry.change as Pick<Scenario, "script">;
  // Lift the policyholder's earlier outbound bar by admitting the estimate locally.
  change.statements.push(scenario.statements.find((claim) => claim.id === "estimate")!);
  const admit = change.script.find((step) => step.type === "admit")!;
  if (admit.type !== "admit") throw new Error("Expected local statement admission");
  admit.statements.push("estimate");
  change.script.push(
    ...retryChange.script.slice(
      retryChange.script.findIndex((step) => step.id === "approve-exact-account"),
    ),
  );
  delete change.stopAfter;
  const [, path] = await runScenario(
    profile,
    { ...scenario, branches: [branch] },
    { compare: false },
  );
  const events = path!.trace!.events;
  const challenge = events.find(
    (e) =>
      e.agent === "receiver-agent" &&
      e.kind === "decision" &&
      e.reason === "structured-form-required",
  )!;
  expect(challenge).toMatchObject({
    part: "inbound-gate",
    outcome: "ask-more",
  });
  const arrival = events.findLast(
    (e) => e.agent === challenge.agent && e.kind === "message-in" && e.seq < challenge.seq,
  )!;
  expect(arrival.seq).toBeLessThan(challenge.seq);
  const admitted = events.find(
    (e) =>
      e.agent === challenge.agent &&
      e.kind === "decision" &&
      e.outcome === "admit" &&
      e.seq > challenge.seq,
  )!;
  expect(
    events.some(
      (e) =>
        e.agent === challenge.agent &&
        e.part === "core" &&
        e.seq > arrival.seq &&
        e.seq < admitted.seq,
    ),
  ).toBe(false);
  expect(
    events.some((e) => e.agent === challenge.agent && e.part === "core" && e.seq > admitted.seq),
  ).toBe(true);
}, 120_000);

it("checks each copy but only an unattached source delivery can replace the first terms", async () => {
  const f = await fixture();
  Object.assign(f.gate, { configuration: odrl });
  const terms = { policy: { id: "urn:test:source", permissions: [permitUse] } };
  const signed = await signClaim(f.key, { ...f.claim, terms });
  const arrive = (sender: string, holder?: JsonObject) =>
    messageAdmission(f, [signed], {}, false, marketing, holder, sender);
  const kept = () => f.memory.facts.get(String(f.claim.id))!;
  const first = "urn:test:holder:first";
  const second = "urn:test:holder:second";
  await arrive(first, offered);
  const initial = kept().terms;
  expect(initial?.inherited).toHaveLength(2);
  f.setNow("2026-11-14T09:00:00.000Z");
  for (const sender of [second, first, second, first]) {
    await arrive(sender, sender === first ? offered : terms);
    expect(kept().terms).toEqual(initial);
    expect(kept().admittedAt).toBe(AT);
  }
  await arrive(ISSUER, terms);
  expect(kept().terms).toEqual(initial);
  await arrive(ISSUER);
  expect(kept().terms).toEqual(terms);
  await arrive(first, offered);
  expect(kept().terms).toEqual(terms);
  expect(kept().admittedAt).toBe("2026-11-14T09:00:00.000Z");
  const denied = {
    policy: { ...terms.policy, prohibitions: [{ type: "prohibition", action: "use" }] },
  };
  expect(await arrive(second, denied)).toMatchObject({ ok: true });
  expect(f.memory.refusals[`statement:${f.claim.id}`]).toBe("terms-not-acceptable");
  expect(kept().terms).toEqual(terms);
  const unreadable = {
    policy: { ...terms.policy, permissions: [{ ...permitUse, action: "write" }] },
  };
  expect(await arrive(second, unreadable)).toMatchObject({ ok: false, reason: "unsupported-term" });
  expect(kept().terms).toEqual(terms);
});

it("retains both the source and holder deadlines across a restart and onward sharing", async () => {
  const f = await fixture();
  Object.assign(f.gate, { configuration: odrl });
  const time = {
    operator: "lteq",
    datatype: "http://www.w3.org/2001/XMLSchema#duration",
    leftOperand: "elapsedTime",
    rightOperand: "P90D",
  };
  const policy = {
    id: "urn:test:terms",
    permissions: [permitUse, { type: "permission", action: "distribute" }],
  };
  const terms = { policy: { ...policy, obligations: [{ action: "delete", constraints: [time] }] } };
  const deadline = "2027-02-11T09:00:00.000Z";
  const holder = {
    policy: {
      ...policy,
      obligations: [
        {
          action: "delete",
          constraints: [
            {
              ...time,
              datatype: "http://www.w3.org/2001/XMLSchema#dateTime",
              leftOperand: "dateTime",
              rightOperand: deadline,
            },
          ],
        },
      ],
    },
  };
  const signed = await signClaim(f.key, { ...f.claim, terms });
  f.setNow("2026-11-23T09:00:00.000Z");
  await messageAdmission(f, [signed], {}, false, marketing, holder);
  const fact = f.memory.facts.get(String(f.claim.id))!;
  expect(fact.terms?.inherited?.map((i) => i.terms)).toEqual([terms, holder]);
  const check = (days: number) =>
    evaluateItemTerms(
      fact.terms,
      {
        agent: "urn:test:receiver-agent",
        target: fact.id,
        action: "use",
        admittedAt: fact.admittedAt,
        at: fact.admittedAt!,
        retentionDays: days,
      },
      undefined,
      odrl,
    );
  expect(check(80).verdict).toBe("pass");
  expect(check(81).verdict).toBe("fail");
  expect(check(90).verdict).toBe("fail");
  const next = f.outbound.attachHolderTerms([
    { role: "credential", format: "jws-compact", value: signed },
  ])[0]!;
  expect(next.value).toBe(signed);
  expect(next.terms).toMatchObject({
    inherited: [
      {
        terms: {
          policy: {
            obligations: [{ constraints: [{ rightOperand: "2027-02-21T09:00:00.000Z" }] }],
          },
        },
      },
      { terms: holder },
    ],
  });
  const receiver = await fixture();
  Object.assign(receiver.gate, { configuration: odrl });
  receiver.setNow("2026-12-03T09:00:00.000Z");
  await messageAdmission(receiver, [signed], {}, false, marketing, next.terms);
  const forwarded = receiver.memory.facts.get(fact.id)!;
  const evaluate = (retentionDays: number) =>
    evaluateItemTerms(
      forwarded.terms,
      {
        agent: "urn:test:receiver-agent",
        action: "use",
        target: fact.id,
        at: forwarded.admittedAt!,
        admittedAt: forwarded.admittedAt,
        retentionDays,
      },
      undefined,
      odrl,
    );
  expect(evaluate(70).verdict).toBe("pass");
  expect(evaluate(71).verdict).toBe("fail");
  const snapshot = new SnapshotMemo(false);
  const state = { ...emptyState(), contextItems: f.memory.contexts };
  expect(
    readStateSnapshot(snapshot.write(state)).contextItems["urn:test:task"]?.[0]?.terms,
  ).toEqual(fact.terms);
});

it("does not let the holder grant use beyond the signed terms or the default", async () => {
  for (const terms of [
    undefined,
    {
      policy: {
        id: "urn:test:source",
        permissions: [permitUse],
        prohibitions: [{ type: "prohibition", action: "distribute" }],
      },
    },
  ]) {
    const f = await fixture();
    Object.assign(f.gate, { configuration: odrl });
    const holder = {
      policy: {
        id: "urn:test:holder",
        permissions: [permitUse, { type: "permission", action: "distribute" }],
      },
    };
    await messageAdmission(
      f,
      [await signClaim(f.key, { ...f.claim, ...(terms && { terms }) })],
      {},
      false,
      marketing,
      holder,
    );
    const fact = f.memory.facts.get(String(f.claim.id))!;
    expect(
      evaluateItemTerms(
        fact.terms,
        {
          agent: "urn:test:receiver-agent",
          target: fact.id,
          action: "distribute",
          recipient: "urn:test:other",
          at: AT,
        },
        undefined,
        odrl,
      ).verdict,
    ).toBe("fail");
  }
});

const day = (n: number) => new Date(Date.parse(AT) + n * 86_400_000).toISOString();
const elapsed = {
  leftOperand: "elapsedTime",
  operator: "lteq",
  rightOperand: "P90D",
  datatype: "http://www.w3.org/2001/XMLSchema#duration",
};
const until = (at: string) => ({
  leftOperand: "dateTime",
  operator: "lteq",
  rightOperand: at,
  datatype: "http://www.w3.org/2001/XMLSchema#dateTime",
});
const base = {
  id: "urn:test:p",
  permissions: [permitUse, { type: "permission", action: "distribute" }],
};

it("0.2 copy with holder terms, then the same statement in a 0.1 conversation", async () => {
  const f = await fixture();
  // The holder adds a deletion time to the signed policy.
  const signedTerms = { policy: { ...base } };
  const holder = {
    policy: { ...base, obligations: [{ action: "delete", constraints: [until(day(5))] }] },
  };
  const signed = await signClaim(f.key, { ...f.claim, terms: signedTerms });
  Object.assign(f.gate, { configuration: odrl });
  expect(
    (await messageAdmission(f, [signed], {}, false, marketing, holder, "urn:test:holder")).ok,
  ).toBe(true);
  const one = f.memory.facts.get(String(f.claim.id))!;
  f.setNow(day(1));
  Object.assign(f.gate, { configuration: { ...BASELINE } });
  const copy = await messageAdmission(
    f,
    [signed],
    {},
    false,
    marketing,
    undefined,
    "urn:test:other-peer",
  );
  // The legacy evaluator cannot read the attached absolute duty.
  expect(copy).toMatchObject({ ok: false, reason: "evidence-missing" });
  const two = f.memory.facts.get(String(f.claim.id))!;
  const v = evaluateItemTerms(
    two.terms,
    {
      agent: "urn:test:receiver-agent",
      target: two.id,
      action: "use",
      admittedAt: two.admittedAt,
      at: day(10),
    },
    undefined,
    odrl,
  );
  const w = evaluateItemTerms(
    one.terms,
    {
      agent: "urn:test:receiver-agent",
      target: two.id,
      action: "use",
      admittedAt: one.admittedAt,
      at: day(10),
    },
    undefined,
    odrl,
  );
  expect(two.terms).toEqual(one.terms);
  expect(two.admittedAt).toBe(AT);
  expect([w.verdict, v.verdict]).toEqual(["fail", "fail"]);
  Object.assign(f.outbound["deps"], { mandate: () => ownMandate("permission", two.id) });
  expect(
    f.outbound.checkMessage(
      MessageNode.toNode({
        profile: PILOT_PROFILE,
        configuration: CONFIG_ED25519,
        id: "urn:test:forward",
        conversation: "urn:test:conversation",
        from: { actor: "urn:test:receiver-agent" },
        to: { actor: "urn:test:peer" },
        createdAt: AT,
        expiresAt: day(1),
        kind: "deliver",
        body: {
          ref: "urn:test:request",
          operation: { id: OP, version: "1" },
          basis: { kind: "represented" },
          output: {},
        },
        evidence: [{ role: "credential", format: "jws-compact", value: signed }],
      }).live,
    ).reason,
  ).toBe("terms-not-acceptable");
  expect((await messageAdmission(f, [signed], {}, false, marketing, undefined, ISSUER)).ok).toBe(
    true,
  );
  expect(f.memory.facts.get(two.id)).toMatchObject({ terms: signedTerms, admittedAt: AT });
});

it("a 0.1 copy cannot restart an elapsed period first counted under 0.2", async () => {
  const f = await fixture();
  const signed = await signClaim(f.key, {
    ...f.claim,
    terms: {
      policy: {
        ...base,
        permissions: [permitUse, { type: "permission", action: "distribute" }],
        obligations: [{ action: "delete", constraints: [{ ...elapsed, rightOperand: "P8D" }] }],
      },
    },
  });
  Object.assign(f.gate, { configuration: odrl });
  expect(
    (await messageAdmission(f, [signed], {}, false, marketing, undefined, "urn:test:peer")).ok,
  ).toBe(true);
  f.setNow(day(6));
  Object.assign(f.gate, { configuration: { ...BASELINE } });
  // The older evaluator refuses the elapsed duty. A refused copy cannot reset the clock.
  expect(
    (await messageAdmission(f, [signed], {}, false, marketing, undefined, "urn:test:peer")).ok,
  ).toBe(false);
  f.setNow(day(7));
  Object.assign(f.gate, { configuration: odrl });
  expect(
    (await messageAdmission(f, [signed], {}, false, marketing, undefined, "urn:test:peer")).ok,
  ).toBe(true);
  expect(f.memory.facts.get(String(f.claim.id))!.admittedAt).toBe(AT);
});

it("a 0.1 admission preserves the original deleteWithinDays clock", async () => {
  const f = await fixture();
  const terms = { policy: { ...base }, deleteWithinDays: 8 };
  const signed = await signClaim(f.key, { ...f.claim, terms });
  const fact = () => f.memory.facts.get(String(f.claim.id))!;
  const usable = (at: string) =>
    evaluateItemTerms(
      fact().terms,
      {
        agent: "urn:test:receiver-agent",
        target: fact().id,
        action: "use",
        admittedAt: fact().admittedAt,
        at,
      },
      undefined,
      odrl,
    ).verdict;
  Object.assign(f.gate, { configuration: odrl });
  expect(
    (await messageAdmission(f, [signed], {}, false, marketing, undefined, "urn:test:peer")).ok,
  ).toBe(true);
  f.setNow(day(6));
  Object.assign(f.gate, { configuration: { ...BASELINE } });
  expect(
    (await messageAdmission(f, [signed], {}, false, marketing, undefined, "urn:test:peer")).ok,
  ).toBe(true);
  f.setNow(day(7));
  Object.assign(f.gate, { configuration: odrl });
  expect(
    (await messageAdmission(f, [signed], {}, false, marketing, undefined, "urn:test:peer")).ok,
  ).toBe(true);
  expect(fact().admittedAt).toBe(AT);
  expect(usable(day(10))).toBe("fail");
});

it("blank policy with inherited terms and deleteWithinDays", () => {
  const need = {
    agent: "urn:a:a",
    target: "urn:t:t",
    action: "use" as const,
    admittedAt: AT,
    at: day(20),
    retentionDays: 0,
  };
  const inherited = [
    {
      target: "urn:t:u",
      terms: {
        policy: { id: "p", permissions: [permitUse, { type: "permission", action: "archive" }] },
      },
    },
  ];
  const r = evaluateItemTerms(
    { policy: { id: "q" }, inherited, deleteWithinDays: 1 } as ItemTerms,
    need,
    undefined,
    odrl,
  );
  const r2 = evaluateItemTerms(
    { policy: { id: "q" }, inherited, deleteWithinDays: 1 } as ItemTerms,
    { ...need, at: AT, retentionDays: 30 },
    undefined,
    odrl,
  );
  expect([r.verdict, r2.verdict]).toEqual(["fail", "fail"]);
  expect(
    evaluateItemTerms(
      { policy: { id: "q" }, inherited, deleteWithinDays: 1 } as ItemTerms,
      { ...need, at: AT, retentionDays: 1 },
      undefined,
      odrl,
    ).verdict,
  ).toBe("pass");
});

it("a statement first held under 0.1 keeps its legacy admission behavior", async () => {
  const f = await fixture();
  const signed = await signClaim(f.key, { ...f.claim, terms: { policy: base } });
  Object.assign(f.gate, { configuration: BASELINE });
  for (const at of [AT, day(1)]) {
    f.setNow(at);
    expect(
      (await messageAdmission(f, [signed], {}, false, marketing, undefined, "urn:test:peer")).ok,
    ).toBe(true);
    expect(f.memory.facts.get(String(f.claim.id))?.admittedAt).toBeUndefined();
  }
});

// AUTHORED-BY OpenAI Codex GPT-6
it("admits a statement without an id by digest and checks the actual target", async () => {
  const f = await fixture();
  Object.assign(f.gate, { configuration: odrl });
  const { id: _id, ...claim } = f.claim;
  const statement = { ...claim, terms: { policy: base } };
  expect(
    (await messageAdmission(f, [await signClaim(f.key, statement)], {}, false, marketing)).ok,
  ).toBe(true);
  expect(f.memory.facts.get(digestOf(statement))).toMatchObject({ digest: digestOf(statement) });
});

it("accepts a request for a narrower purpose only under the selected scheme", async () => {
  const narrow = "https://answerableagents.org/ns/purpose/current-interaction";
  const wide = "https://answerableagents.org/ns/purpose/service-provision";
  for (const configuration of [BASELINE, odrl]) {
    const f = await fixture();
    Object.assign(f.gate, {
      configuration,
      actionClaims: [],
      termsAcceptance: { purposes: [wide] },
    });
    const terms = {
      policy: {
        ...base,
        permissions: [
          {
            ...permitUse,
            constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: narrow }],
          },
        ],
      },
    };
    expect((await messageAdmission(f, [], { terms }, false, narrow)).ok).toBe(
      configuration === odrl,
    );
  }
});

function ownMandate(rule?: "permission" | "prohibition" | "approval", target = OP) {
  const grant = {
    id: "urn:test:release",
    type: "permission" as const,
    action: "distribute" as const,
    target,
  };
  return mandateOf(
    "own",
    rule === "permission" ? [grant] : [],
    rule === "approval" ? [grant] : [],
    rule === "prohibition" ? [{ ...grant, type: "prohibition" }] : [],
  )({
    actor: "urn:test:receiver-agent",
    owner: ISSUER,
    validFrom: "2026-11-01T00:00:00Z",
    validUntil: day(10),
  });
}

it("checks the issuer and a holder with and without an elapsed limit", async () => {
  for (const own of [false, true])
    for (const timed of [false, true]) {
      const f = await fixture();
      Object.assign(f.outbound["deps"], {
        mandate: () => ownMandate("permission", String(f.claim.id)),
      });
      const terms = {
        policy: {
          ...base,
          ...(timed && {
            obligations: [
              {
                action: "delete",
                constraints: [
                  {
                    leftOperand: "elapsedTime",
                    operator: "lteq",
                    rightOperand: "P90D",
                  },
                ],
              },
            ],
          }),
        },
      };
      const signed = await signClaim(f.key, { ...f.claim, terms });
      if (own)
        Object.assign(f.outbound["deps"], {
          identity: { actor: "urn:test:receiver-agent", party: ISSUER },
        });
      else {
        Object.assign(f.gate, { configuration: BASELINE });
        expect((await messageAdmission(f, [signed], {}, false, marketing)).ok).toBe(true);
      }
      Object.assign(f.gate, { configuration: odrl, purposes: { [marketing]: ["assessment"] } });
      const evidence = f.outbound.attachHolderTerms([
        { role: "credential", format: "jws-compact", value: signed },
      ]);
      expect(evidence[0]?.terms).toBeUndefined();
      const message = MessageNode.toNode({
        profile: PILOT_PROFILE,
        configuration: CONFIG_ED25519,
        id: "urn:test:forward",
        conversation: "urn:test:conversation",
        from: { actor: "urn:test:receiver-agent" },
        to: { actor: "urn:test:peer" },
        createdAt: AT,
        expiresAt: day(1),
        kind: "deliver",
        body: {
          ref: "urn:test:request",
          operation: { id: OP, version: "1" },
          basis: { kind: "represented" },
          output: {},
        },
        evidence,
      }).live;
      const result = f.outbound.checkMessage(message, {
        intent: {
          action: "distribute",
          operation: OP,
          target: OP,
          conversation: message.conversation,
          recipient: "urn:test:peer",
          purpose: marketing,
          parameters: {},
        },
      });
      expect(result.outcome, JSON.stringify({ own, timed, reason: result.reason })).toBe(
        !own && timed ? "stop" : "go",
      );
    }
});

it("allows approved unrelated prose but stops repetition of a held value", async () => {
  const f = await fixture();
  Object.assign(f.gate, { configuration: odrl, purposes: { [marketing]: ["assessment"] } });
  const signed = await signClaim(f.key, {
    ...f.claim,
    terms: { policy: { ...base, permissions: [permitUse] } },
  });
  await messageAdmission(f, [signed], {}, false, marketing, undefined, ISSUER);
  const send = (note: string) =>
    f.outbound.checkMessage(
      MessageNode.toNode({
        profile: PILOT_PROFILE,
        configuration: CONFIG_ED25519,
        id: "urn:test:forward",
        conversation: "urn:test:conversation",
        from: { actor: "urn:test:receiver-agent" },
        to: { actor: "urn:test:peer" },
        createdAt: AT,
        expiresAt: day(1),
        kind: "deliver",
        body: {
          ref: "urn:test:request",
          operation: { id: OP, version: "1" },
          basis: { kind: "represented" },
          output: { note },
        },
      }).live,
      { approved: true },
    );
  expect(send("Our office closes on Monday.").outcome).toBe("go");
  expect(send("The result is assessed.").outcome).toBe("stop");
});

// AUTHORED-BY Codex GPT-6.2 Sol
it.each([
  false,
  true,
])("checks the purpose and need for an issuer's own inform-duty statement, held=%s", async (held) => {
  const f = await fixture();
  Object.assign(f.outbound["deps"], {
    mandate: () => ownMandate("permission", String(f.claim.id)),
  });
  Object.assign(f.gate, { configuration: odrl, purposes: { [marketing]: ["assessment"] } });
  const terms = { policy: { ...base, obligations: [{ action: "inform" }] } };
  const claim = { ...f.claim, terms };
  const value = await signClaim(f.key, claim);
  if (held)
    expect((await messageAdmission(f, [value], {}, false, marketing, undefined, ISSUER)).ok).toBe(
      true,
    );
  const message = MessageNode.toNode({
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:test:forward",
    conversation: "urn:test:conversation",
    from: { actor: "urn:test:receiver-agent" },
    to: { actor: "urn:test:peer" },
    createdAt: AT,
    expiresAt: day(1),
    kind: "deliver",
    body: {
      ref: "urn:test:request",
      operation: { id: OP, version: "1" },
      basis: { kind: "represented" },
      output: {},
    },
    evidence: [{ role: "credential", format: "jws-compact", value }],
  }).live;
  f.memory.rememberIdentifiers(message.conversation, [
    OP,
    message.id,
    "urn:test:request",
    "urn:test:peer",
  ]);
  const send = () => f.outbound.checkMessage(message);
  if (held) {
    expect(send()).toMatchObject({ outcome: "stop", reason: "missing-context" });
    Object.assign(f.outbound["deps"], { conversationPurpose: () => marketing });
    expect(send()).toMatchObject({ outcome: "stop", reason: "terms-not-acceptable" });
  }
  Object.assign(f.outbound["deps"], {
    identity: { actor: "urn:test:receiver-agent", party: ISSUER },
    conversationPurpose: () => undefined,
  });
  expect(send()).toMatchObject({ outcome: "stop", reason: "missing-context" });
  Object.assign(f.outbound["deps"], { conversationPurpose: () => marketing });
  Object.assign(f.gate, { purposes: { [marketing]: ["other"] } });
  expect(send()).toMatchObject({ outcome: "stop", reason: "excessive-scope" });
  Object.assign(f.gate, { purposes: { [marketing]: ["assessment"] } });
  const deps = f.outbound["deps"];
  for (const withIntent of [false, true]) {
    const intent = {
      action: "distribute",
      operation: OP,
      target: OP,
      conversation: message.conversation,
      recipient: "urn:test:peer",
      purpose: marketing,
      parameters: { evidence: [String(f.claim.id)] },
    };
    const check = (approved = false) =>
      f.outbound.checkMessage(message, { ...(withIntent && { intent }), approved });
    Object.assign(deps, { mandate: () => undefined });
    expect(check()).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    for (const rule of [undefined, "approval", "permission", "prohibition"] as const) {
      Object.assign(deps, { mandate: () => ownMandate(rule) });
      const verdict =
        rule === "permission" ? "go" : rule === "prohibition" ? "stop" : "ask-principal";
      expect(check().outcome, String(rule)).toBe(verdict);
      expect(check(true).outcome).toBe(rule === "prohibition" ? "stop" : "go");
    }
  }
  const agreed = "urn:purpose:agreed";
  Object.assign(f.gate, { purposes: { [marketing]: ["assessment"], [agreed]: ["assessment"] } });
  Object.assign(deps, { mandate: () => ownMandate("approval") });
  const intent = {
    action: "distribute",
    operation: OP,
    target: OP,
    conversation: message.conversation,
    recipient: "urn:test:peer",
    purpose: agreed,
    parameters: { evidence: [String(f.claim.id)] },
  };
  for (const approval of [
    { intentApproved: true },
    { approved: true },
    { intentApprovedBy: () => true },
  ]) {
    const result = f.outbound.checkMessage(message, { intent, ...approval });
    expect(result).toMatchObject({
      outcome: "ask-principal",
      reason: "approval-required",
      intent: { purpose: marketing },
    });
  }
  expect(
    f.outbound.checkMessage(message, {
      intent: { ...intent, purpose: marketing },
      intentApproved: true,
    }).outcome,
  ).toBe("go");
});
