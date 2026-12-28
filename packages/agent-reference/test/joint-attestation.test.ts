// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { JOINT_ATTESTATION_MAX_BYTES } from "../src/core/limits.js";
import type { JsonObject } from "../src/core/types.js";
import { verifyJointMessageOutcome } from "../src/derive/verification.js";
import { JointParty } from "../src/mechanisms/joint.js";
import {
  attestedQuality,
  buildAttestation,
  jointInputFailure,
} from "../src/mechanisms/joint-attestation.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext } from "../src/runtime/operations.js";
import { signClaim } from "../src/scenarios/common.js";
import { MemoryStateStore } from "../src/store/state.js";
import { messageSubject } from "../src/trace/gate-subject.js";
import { type SourceQuery, TrustResolver } from "../src/trust/resolver.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import {
  completeness,
  gateFixture,
  item,
  jointFacts,
  now,
  oldest,
  required,
  subject,
} from "./helpers/joint.js";
import { PurposeResolver } from "./helpers/purpose-resolver.js";

function bindGate(f: Awaited<ReturnType<typeof gateFixture>>) {
  return f.inbound.checkInputAttestations.bind(f.inbound);
}

it("admits an identity-attested total about the subject with oldest observation and a reference per holder", async () => {
  const f = await gateFixture({ attestCompleteness: true, requireCompleteness: true });
  expect((await f.admit()).admitted).toBe(1);
  expect(f.statement).toMatchObject({
    subject,
    asOf: oldest,
    currency: "GBP",
    value: { count: 15, sum: 1500 },
  });
  expect(f.statement.derivation).toMatchObject({
    inputs: f.contributions.map((contribution, i) => ({
      issuer: f.parties[i],
      claimType: item,
      method: "recorded-by-authority",
      asOf: i === 1 ? oldest : now,
      digest: digestOf(contribution),
      currency: "GBP",
    })),
    basis: ["recorded-by-authority"],
    completeness: f.parties.map((issuer) => ({ issuer, claimType: completeness })),
  });
  expect(f.events.filter((e) => e.rule?.id === "DER-18" && e.verdict === "pass")).toHaveLength(3);
  expect(f.events).toContainEqual(
    expect.objectContaining({ rule: expect.objectContaining({ id: "DER-14c" }), verdict: "pass" }),
  );
});

it("asks whether a holder is a source for the purpose the session was fixed for", async () => {
  const f = await gateFixture();
  const party = required(f.parties[0]);
  const trust = await TrustStore.load({
    ...f.trust.data,
    sourceAuthority: [
      ...f.trust.data.sourceAuthority,
      {
        id: "urn:keys",
        version: "1",
        source: party,
        subjects: [party],
        claimTypes: ["joint.keys"],
      },
    ],
  });
  const publicKeys = { fictional: "key" };
  const keyBinding = await signClaim(required(f.holderKeys[0]), {
    id: "urn:binding",
    issuer: party,
    subject: party,
    claimType: "joint.keys",
    method: "recorded-by-authority",
    asOf: now,
    value: { publicKeys, computeOnly: false },
  });
  const session = { wire: {}, roster: [{ party, publicKeys, keyBinding }] };
  const accepts = async (purpose: string) => {
    const options = { principal: "receiver", trust, name: (id?: string) => id ?? "unknown" };
    Object.assign(f.gate, { resolver: new PurposeResolver(options, purpose) });
    return {
      keys: await f.inbound.checkJointBindings(session, f.fixed.purpose),
      inputs: (await bindGate(f)(f.fixed, f.contributions, f.attestations)).ok,
    };
  };
  expect(await accepts(f.fixed.purpose)).toEqual({ keys: true, inputs: true });
  expect(await accepts("urn:purpose:other")).toEqual({ keys: false, inputs: false });
});

it.each([
  ["the question's purpose, for which the roster is accepted", undefined, undefined, true],
  ["no purpose of its own", null, undefined, true],
  [
    "another purpose, for which the roster is accepted",
    "urn:purpose:other",
    "urn:purpose:other",
    false,
  ],
  ["another purpose, for which the roster is not accepted", "urn:purpose:other", undefined, false],
  [
    "the question's purpose, for which the roster is not accepted",
    undefined,
    "urn:purpose:other",
    false,
  ],
] as const)("judges a signed opening whose message states %s", async (_, stated, roster, accepted) => {
  const f = await gateFixture();
  const party = required(f.parties[0]);
  const authority = (source: string, claimType: string) => ({
    id: `urn:source:${claimType}`,
    version: "1",
    source,
    subjects: [source],
    claimTypes: [claimType],
  });
  const trust = await TrustStore.load({
    ...f.trust.data,
    sourceAuthority: [...f.trust.data.sourceAuthority, authority(party, "joint.keys")],
  });
  const publicKeys = { fictional: "key" };
  const statement = { subject: party, method: "recorded-by-authority", asOf: now };
  const keyBinding = await signClaim(required(f.holderKeys[0]), {
    ...statement,
    id: "urn:binding",
    issuer: party,
    claimType: "joint.keys",
    value: { publicKeys, computeOnly: false },
  });
  // Only the key bindings depend on the purpose here; the sender's own authority does not.
  const options = { principal: "receiver", trust, name: (id?: string) => id ?? "unknown" };
  const byPurpose = new PurposeResolver(options, roster ?? f.fixed.purpose);
  const resolver = new TrustResolver(options);
  const members = [{ party, publicKeys, keyBinding }];
  const session: JsonObject = { ...f.fixed.session, wire: {}, roster: members };
  const resolveSource = (input: SourceQuery) =>
    (input.claimType === "joint.keys" ? byPurpose : resolver).resolveSource(input);
  Object.assign(f.gate, {
    resolver: Object.assign(Object.create(resolver), { resolveSource }),
    fixedJointSessions: { [String(session.sessionId)]: { ...f.fixed, session } },
    // The holder's own checks of the question pass.
    jointOpeningFailure: () => undefined,
  });
  const issuer = "urn:computer";
  const jws = await signClaim(f.key, {
    ...statement,
    id: "urn:opening",
    issuer,
    subject: issuer,
    claimType: "joint.message",
    value: {
      sessionId: session.sessionId,
      session,
      question: f.fixed.question,
      ruleDigest: f.fixed.ruleDigest,
    },
  });
  const cache = new Map();
  const purpose = stated === undefined ? f.fixed.purpose : (stated ?? undefined);
  const passed = await f.inbound.claimChecks(
    messageSubject(digestOf(jws), "message-object"),
    { role: "credential", format: "derivation+jws", value: jws },
    undefined,
    {
      task: "",
      carriedBy: issuer,
      jointOperation: "urn:op:joint:open",
      ...(purpose === undefined ? {} : { purpose }),
    },
    "source",
    cache,
  );
  expect(passed).toBe(accepted);
  if (stated) expect(cache.get(jws)).toMatchObject({ reason: "rule-not-accepted" });
});

it("stops every computing party before it can make a partial when one holder omits its attestation", async () => {
  const f = await gateFixture();
  const performPartial = vi.spyOn(f.protocol, "receiveAndPartial");
  for (const [index, party] of f.parties.entries()) {
    const store = new MemoryStateStore();
    const release = vi.fn();
    const runtime = {
      acceptedJointPolicy: () => f.gate.acceptedJoint?.[0],
      admittedStatements: () => jointFacts(party),
      jointInputFailure: (facts: unknown[], question: Parameters<typeof jointInputFailure>[1]) =>
        jointInputFailure(facts, question, now),
      verifyInputAttestations: bindGate(f),
      queueInputAttestations: bindGate(f),
      derivationRelease: release,
      derivationStopped: () => false,
    } as unknown as AgentRuntime;
    const holder = new JointParty({
      fixed: f.fixed,
      party,
      protocol: f.protocol,
      requester: f.fixed.question.receiver,
      secretKeys: required(f.keys[index]).secretKeys,
      purpose: f.fixed.purpose,
      recipient: f.fixed.question.receiver,
      store,
      runtime: () => runtime,
      inputs: jointFacts(party).map(({ id }) => id),
    });
    const from = (sender: string) =>
      ({ peer: { party: sender }, record: () => {} }) as unknown as HandlerContext;
    const sessionId = String(f.fixed.session.sessionId);
    expect(
      await holder.receive(from(f.fixed.question.receiver), "urn:op:joint:open", {
        sessionId,
        session: f.fixed.session,
        ruleDigest: f.fixed.ruleDigest,
        question: f.fixed.question,
      }),
    ).toMatchObject({ ok: true });
    for (const [i, contribution] of f.contributions.entries()) {
      expect(
        await holder.receive(from(String(contribution.party)), "urn:op:joint:contribute", {
          sessionId,
          contribution,
          share: {},
          ...(i === 1 ? {} : { attestation: required(f.attestations[i]) }),
        }),
      ).toMatchObject(i === 1 ? { ok: false, reason: "derivation-not-verified" } : { ok: true });
    }
    expect(await holder.partial()).toEqual({ ok: false, reason: "derivation-not-verified" });
    expect(release).toHaveBeenCalledWith(
      expect.objectContaining({
        evidenceOk: false,
        way: "joint partial",
        partyAtFault: f.parties[1],
      }),
      undefined,
    );
  }
  expect(performPartial).not.toHaveBeenCalled();
});

it("refuses an otherwise verified outcome that omits one holder and leaves the session available", async () => {
  const f = await gateFixture();
  const omitted = { ...f.outcomeMessage, attestations: f.attestations.slice(1) };
  expect(
    await f.protocol.verifyOutcome({
      session: f.fixed.session,
      outcome: f.outcome,
      contributions: f.contributions,
    }),
  ).toMatchObject({ ok: true });
  expect(
    await verifyJointMessageOutcome(f.gate, omitted, bindGate(f), () => true, f.fixed.purpose),
  ).toMatchObject({ ok: false, reason: "derivation-not-verified" });
  expect(f.fixed.outcomeConsumed).not.toBe(true);
  expect(
    await verifyJointMessageOutcome(
      f.gate,
      f.outcomeMessage,
      bindGate(f),
      () => true,
      f.fixed.purpose,
    ),
  ).toMatchObject({ ok: true });
});

it.each([
  "non-identity key",
  "another party's key",
  "another session",
  "another question",
  "another subject",
  "another item",
  "another party",
])("refuses an input attestation with %s", async (attack) => {
  const f = await gateFixture({ nonIdentityFirst: attack === "non-identity key" });
  const statement = structuredClone(required(f.claims[0]));
  const value = statement.value;
  if (attack === "another session") value.sessionId = "urn:session:other";
  if (attack === "another question")
    value.question = digestOf({ ...f.fixed.question, receiver: "urn:other" });
  if (attack === "another subject") statement.subject = "urn:subject:other";
  if (attack === "another item") value.item = "other.item";
  if (attack === "another party") value.party = required(f.parties[1]);
  const key =
    attack === "non-identity key"
      ? f.nonIdentityKey
      : required(f.holderKeys[attack === "another party's key" ? 1 : 0]);
  f.attestations[0] = await signClaim(key, statement);
  expect(await f.admit()).toMatchObject({ admitted: 0, refused: 1 });
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe("derivation-not-verified");
});

it.each([
  "an observation below the floor",
  "a different commitment",
])("rejects %s at DER-14 even when the record matches the attested quality", async (mismatch) => {
  const floor = "2026-11-12T10:00:00.000Z";
  const f = await gateFixture({
    notBefore: floor,
    secondTime: floor,
    attestCompleteness: true,
    requireCompleteness: true,
  });
  const claim = required(f.claims[0]);
  if (mismatch === "an observation below the floor") claim.asOf = "2026-11-12T09:30:00.000Z";
  else claim.value.commitment = digestOf(required(f.contributions[1]));
  f.attestations[0] = await signClaim(required(f.holderKeys[0]), claim);
  const { asOf, currency, terms, inputs, basis, completeness } = required(
    attestedQuality(f.claims, f.methods),
  );
  Object.assign(f.statement, { asOf, currency, terms });
  Object.assign(f.statement.derivation as JsonObject, { inputs, basis, completeness });
  expect(await f.admit()).toEqual({ admitted: 0, refused: 1 });
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-14" }),
      verdict: "fail",
      reason: "derivation-not-verified",
      caption: "Input attestation did not verify.",
    }),
  );
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe("derivation-not-verified");
});

it("refuses different currencies across attested holders", async () => {
  const f = await gateFixture({ secondCurrency: "EUR" });
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events).toContainEqual(
    expect.objectContaining({
      check: "source",
      reason: "derivation-not-verified",
      caption: expect.stringContaining("currency"),
    }),
  );
});

it("uses attested observation times for fitness", async () => {
  const f = await gateFixture({ secondTime: "2026-11-09T09:00:00.000Z" });
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe("stale-data");
});

it.each([
  true,
  false,
])("uses the weakest attested method with profile acceptance set to %s", async (allowWeaker) => {
  const f = await gateFixture({ secondMethod: "self-reported", allowWeaker });
  expect(f.statement.derivation).toMatchObject({ basis: ["self-reported"] });
  expect((await f.admit()).admitted).toBe(allowWeaker ? 1 : 0);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe(
    allowWeaker ? undefined : "method-not-accepted",
  );
});

it.each([
  true,
  false,
])("checks missing completeness with a requirement set to %s", async (requireCompleteness) => {
  const f = await gateFixture({ requireCompleteness, attestCompleteness: true });
  const claim = structuredClone(required(f.claims[1]));
  claim.value.completeness = null;
  f.attestations[1] = await signClaim(required(f.holderKeys[1]), claim);
  if (!requireCompleteness)
    (f.statement.derivation as JsonObject).completeness = f.claims.flatMap(
      ({ issuer, value }, index) =>
        index === 1 ? [] : [{ issuer, ...required(value.completeness) }],
    );
  expect((await f.admit()).admitted).toBe(requireCompleteness ? 0 : 1);
  if (requireCompleteness)
    expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe(
      "completeness-not-established",
    );
});

it.each([
  "asOf",
  "currency",
  "inputs",
  "completeness",
  "partial",
  "basis",
  "terms",
])("refuses a finisher's incorrect %s", async (field) => {
  const f = await gateFixture({ attestCompleteness: true, requireCompleteness: true });
  const d = f.statement.derivation as JsonObject;
  if (field === "asOf") f.statement.asOf = now;
  if (field === "currency") f.statement.currency = "EUR";
  if (field === "inputs") (d.inputs as JsonObject[]).push({ issuer: "urn:extra" });
  if (field === "completeness") d.completeness = [];
  if (field === "partial") f.statement.partial = true;
  if (field === "basis") d.basis = ["self-reported"];
  if (field === "terms") f.statement.terms = { policy: { id: "urn:replacement-terms" } };
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-14c" }),
      verdict: "fail",
      reason: "derivation-not-verified",
    }),
  );
});

it("excludes a compute-only slot and rejects an attestation from it", async () => {
  const f = await gateFixture({ computeOnly: true });
  expect(f.attestations).toHaveLength(2);
  expect((f.statement.derivation as JsonObject).inputs).toHaveLength(2);
  expect((await f.admit()).admitted).toBe(1);
  const invalid = await gateFixture({ computeOnly: true });
  const third = required(invalid.parties[2]);
  const claim = structuredClone(required(invalid.claims[0]));
  claim.issuer = third;
  claim.value.party = third;
  claim.value.commitment = digestOf(required(invalid.contributions[2]));
  invalid.attestations[0] = await signClaim(required(invalid.holderKeys[2]), claim);
  expect((await invalid.admit()).admitted).toBe(0);
  expect(invalid.events.findLast((e) => e.kind === "decision")?.reason).toBe(
    "derivation-not-verified",
  );
});

it("checks every identity-attested holder's source authority for the item and subject", async () => {
  const f = await gateFixture({ missingSource: true });
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-18" }),
      verdict: "fail",
      reason: "source-not-authoritative",
    }),
  );
});

it("attests a commitment reference, quality, and policy without balances, shares or audit openings", async () => {
  const f = await gateFixture();
  for (const [i, token] of f.attestations.entries()) {
    const parsed = decodeCompactPayload(token) as JsonObject;
    expect(parsed.value).toEqual({
      sessionId: f.fixed.session.sessionId,
      question: digestOf(f.fixed.question),
      party: f.parties[i],
      item,
      commitment: digestOf(required(f.contributions[i])),
      currency: "GBP",
      completeness: null,
      terms: expect.any(Object),
    });
    expect(JSON.stringify(parsed)).not.toMatch(/\b500\b|"(?:shares?|auditOpening|audit_opening)"/);
  }
});

it("refuses an attestation beyond its per-holder size allowance", async () => {
  const f = await gateFixture();
  f.attestations[0] = "x".repeat(JOINT_ATTESTATION_MAX_BYTES + 1);
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events).toContainEqual(
    expect.objectContaining({
      check: "source",
      verdict: "fail",
      caption: expect.stringContaining("out of bounds"),
    }),
  );
});

async function localHolder(f: Awaited<ReturnType<typeof gateFixture>>) {
  const party = required(f.parties[0]);
  const release = vi.fn(() => true);
  const runtime = {
    acceptedJointPolicy: () => f.gate.acceptedJoint?.[0],
    admittedStatements: () => jointFacts(party),
    jointInputFailure: (facts: unknown[], question: Parameters<typeof jointInputFailure>[1]) =>
      jointInputFailure(facts, question, now),
    verifyInputAttestations: bindGate(f),
    queueInputAttestations: bindGate(f),
    derivationRelease: release,
    derivationStopped: () => false,
  } as unknown as AgentRuntime;
  const holder = new JointParty({
    fixed: f.fixed,
    party,
    protocol: f.protocol,
    requester: f.fixed.question.receiver,
    secretKeys: required(f.keys[0]).secretKeys,
    purpose: f.fixed.purpose,
    recipient: f.fixed.question.receiver,
    store: new MemoryStateStore(),
    runtime: () => runtime,
    inputs: jointFacts(party).map(({ id }) => id),
  });
  const from = (sender: string) =>
    ({ peer: { party: sender }, record: () => {} }) as unknown as HandlerContext;
  const sessionId = String(f.fixed.session.sessionId);
  expect(
    await holder.receive(from(f.fixed.question.receiver), "urn:op:joint:open", {
      sessionId,
      session: f.fixed.session,
      ruleDigest: f.fixed.ruleDigest,
      question: f.fixed.question,
    }),
  ).toMatchObject({ ok: true });
  return { holder, release, from, sessionId };
}

it.each([
  "resends B's genuine token",
  "signs a token naming B",
])("blames holder A, the sender, when A %s", async (attack) => {
  const f = await gateFixture();
  const a = required(f.parties[1]);
  const b = required(f.parties[2]);
  const forged = structuredClone(required(f.claims[2]));
  const tokenFromA =
    attack === "resends B's genuine token"
      ? required(f.attestations[2])
      : await signClaim(required(f.holderKeys[1]), forged);
  const { holder, release, from, sessionId } = await localHolder(f);
  for (const [i, contribution] of f.contributions.entries())
    expect(
      await holder.receive(from(String(contribution.party)), "urn:op:joint:contribute", {
        sessionId,
        contribution,
        share: {},
        attestation: i === 1 ? tokenFromA : required(f.attestations[i]),
      }),
    ).toMatchObject({ ok: true });
  expect(await holder.partial()).toEqual({ ok: false, reason: "derivation-not-verified" });
  expect(release).toHaveBeenCalledWith(
    expect.objectContaining({ evidenceOk: false, way: "joint partial", partyAtFault: a }),
    undefined,
  );
  expect(release).not.toHaveBeenCalledWith(expect.objectContaining({ partyAtFault: b }), undefined);
});

it("blames the outcome's sender, not the holder, for a dropped attestation", async () => {
  const f = await gateFixture();
  const finisher = required(f.parties[2]);
  const { holder, release, from } = await localHolder(f);
  expect(
    await holder.receive(from(finisher), "urn:op:joint:outcome", {
      ...f.outcomeMessage,
      attestations: f.attestations.slice(0, 1),
    }),
  ).toEqual({ ok: false, reason: "derivation-not-verified" });
  expect(release).toHaveBeenCalledWith(
    expect.objectContaining({ evidenceOk: false, way: "joint outcome", partyAtFault: finisher }),
    undefined,
  );
});

it.each([
  [
    "a 2025 reference under the floor",
    "2025-01-15T09:00:00.000Z",
    "2026-11-01T00:00:00.000Z",
    "stale-data",
  ],
  ["a reference past the 31-day profile", "2026-10-01T09:00:00.000Z", undefined, "stale-data"],
  [
    "a fit reference below the floor",
    "2026-10-25T09:00:00.000Z",
    "2026-11-01T00:00:00.000Z",
    "stale-data",
  ],
  [
    "a fit reference a fraction of a millisecond below the floor",
    "2026-11-05T08:00:00.000100-01:00",
    "2026-11-05T09:00:00.000200Z",
    "stale-data",
  ],
  [
    "a fit reference exactly on the floor with a different offset",
    "2026-11-05T08:00:00.000200-01:00",
    "2026-11-05T09:00:00.000200Z",
    undefined,
  ],
  ["a fresh reference", "2026-11-05T09:00:00.000Z", "2026-11-01T00:00:00.000Z", undefined],
  ["a fresh reference without a floor", "2026-10-25T09:00:00.000Z", undefined, undefined],
])("checks the completeness reference like any input: %s", async (_name, completenessAsOf, notBefore, refused) => {
  const f = await gateFixture({
    attestCompleteness: true,
    requireCompleteness: true,
    completenessAsOf,
    ...(notBefore ? { notBefore } : {}),
  });
  expect((await f.admit()).admitted).toBe(refused ? 0 : 1);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe(refused);
  if (refused)
    expect(f.events).toContainEqual(
      expect.objectContaining({
        rule: expect.objectContaining({ id: "DER-14c" }),
        verdict: "fail",
        reason: refused,
        caption: expect.stringContaining(`${f.parties[0]}'s ${completeness} reference`),
      }),
    );
});

it("refuses a completeness reference whose method the profile does not accept", async () => {
  const f = await gateFixture({ attestCompleteness: true, requireCompleteness: true });
  const claim = structuredClone(required(f.claims[0]));
  claim.value.completeness = { ...required(claim.value.completeness), method: "self-reported" };
  f.attestations[0] = await signClaim(required(f.holderKeys[0]), claim);
  const claims = [claim, ...f.claims.slice(1)];
  (f.statement.derivation as JsonObject).completeness = required(
    attestedQuality(claims, f.methods),
  ).completeness;
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe("method-not-accepted");
});

it("checks that every holder is an accepted source for the required completeness kind", async () => {
  const f = await gateFixture({
    attestCompleteness: true,
    requireCompleteness: true,
    missingCompletenessSource: true,
  });
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe(
    "completeness-not-established",
  );
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-25" }),
      verdict: "fail",
      caption: `${f.parties[0]} must be accepted to attest ${completeness} about the question's subject.`,
    }),
  );
});

it.each([
  ["matches", undefined],
  ["omits", "derivation-not-verified"],
  ["extends", "derivation-not-verified"],
])("recomputes the earliest input expiry and refuses a total that %s it", async (change, refused) => {
  const f = await gateFixture({ secondValidUntil: "2026-11-20T09:00:00.000Z" });
  expect(f.statement.validUntil).toBe("2026-11-20T09:00:00.000Z");
  expect((f.statement.derivation as JsonObject).inputs).toContainEqual(
    expect.objectContaining({ issuer: f.parties[1], validUntil: "2026-11-20T09:00:00.000Z" }),
  );
  if (change === "omits") delete f.statement.validUntil;
  if (change === "extends") f.statement.validUntil = "2026-12-20T09:00:00.000Z";
  expect((await f.admit()).admitted).toBe(refused ? 0 : 1);
  if (refused)
    expect(f.events).toContainEqual(
      expect.objectContaining({
        rule: expect.objectContaining({ id: "DER-14c" }),
        verdict: "fail",
        reason: refused,
      }),
    );
});

it("refuses a total whose earliest attested input has expired", async () => {
  const f = await gateFixture({ secondValidUntil: "2026-11-13T08:00:00.000Z" });
  expect(f.statement.validUntil).toBe("2026-11-13T08:00:00.000Z");
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe("stale-data");
});

it("uses the exact earliest expiry across holder inputs and completeness references", async () => {
  const earlier = "2026-11-20T09:00:00.000100Z";
  const later = "2026-11-20T08:00:00.000200-01:00";
  const f = await gateFixture({ secondValidUntil: later, attestCompleteness: true });
  const first = required(f.claims[0]);
  const facts = jointFacts(first.issuer).map((fact, i) => ({
    ...fact,
    validUntil: i === 0 ? later : earlier,
  }));
  expect(
    buildAttestation(facts, f.fixed, required(f.contributions[0]), undefined, f.methods),
  ).toMatchObject({ validUntil: earlier });
  first.value.completeness = { ...required(first.value.completeness), validUntil: earlier };
  expect(attestedQuality(f.claims, f.methods)?.validUntil).toBe(earlier);
  f.attestations[0] = await signClaim(required(f.holderKeys[0]), first);
  const derivation = f.statement.derivation as JsonObject;
  derivation.completeness = required(attestedQuality(f.claims, f.methods)).completeness;
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe("derivation-not-verified");
});
