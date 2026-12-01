// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { queryFor, ruleSchema } from "../src/derive/rules.js";
import { type ProofBinds, type ProofSystem, verifierRegistry } from "../src/derive/verifiers.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { signClaim } from "../src/scenarios/common.js";
import type { TraceEventInput } from "../src/trace/types.js";
import { TrustResolver } from "../src/trust/resolver.js";

const at = "2026-11-20T12:00:00Z";
const owner = "urn:proof:receiver";
const holder = "urn:proof:holder";
const representedParty = "urn:proof:represented-party";
const issuer = "urn:proof:input-issuer";
const subject = "urn:proof:subject";
const purpose = "urn:proof:purpose";
const kind = "identity.verified";

async function proofCheck(
  blocked?: string,
  assurance: "attested" | "proved" = "attested",
  actor = false,
  withProof = true,
  issuerNamedBy: "rule" | "statement" | "verifier" = "rule",
) {
  const holderKey = await testKey("sst-ans.275b/opaque-holder");
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [
      {
        kid: holderKey.kid,
        alg: holderKey.alg,
        publicJwk: holderKey.publicJwk,
        role: actor ? "actor" : "issuer",
        subject: holder,
        ...(actor ? { party: representedParty } : {}),
      },
    ],
    sourceAuthority: [
      {
        id: "urn:proof:input-authority",
        version: "1",
        source: issuer,
        claimTypes: [kind],
        subjects: [subject],
      },
      {
        id: "urn:proof:deriver-authority",
        version: "1",
        source: holder,
        claimTypes: ["test.eligibility"],
        subjects: [subject],
      },
    ],
  });
  const resolver = new TrustResolver({
    principal: "Sam",
    trust,
    ownList: blocked ? [{ party: blocked, tasks: [], block: true }] : [],
    name: String,
  });
  const rule = ruleSchema.parse({
    id: "urn:proof:rule",
    template: "membership",
    params: { input: kind, values: [true] },
    output: "test.eligibility",
    inputsFrom: [issuerNamedBy === "rule" ? "input-issuer" : "urn:proof:other-issuer"],
    assurances: [assurance],
  });
  const ruleDigest = digestOf(rule);
  const key = { test: "input issuer key" };
  const binds: ProofBinds[] =
    assurance === "proved" ? ["rule", "issuers", "subject"] : ["rule", "issuers"];
  const saveDerivationState = vi.fn();
  const verify = vi.fn<ProofSystem["verify"]>(async ({ nonce, seenNonces }) => {
    if (!seenNonces || seenNonces.has(nonce)) return { ok: false, reason: "nonce unavailable" };
    seenNonces.add(nonce);
    return { ok: true, released: true, binds, issuerKeys: [key] };
  });
  const system: ProofSystem = {
    method: "test-proof",
    kind: "test-double",
    binds,
    verify,
    issue: vi.fn(),
    issuerKeygen: vi.fn(),
    prove: vi.fn(),
  };
  const nonce = "test-nonce";
  const request = {
    rule: rule.id,
    ruleDigest,
    subject,
    purpose,
    nonce,
    assurances: [assurance],
    query: queryFor(rule),
    policy: {},
    consumed: false,
  };
  const events: TraceEventInput[] = [];
  const inbound = new InboundGate({
    identity: { actor: owner, party: owner },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: () => {},
    memory: new GateMemory(),
    gate: {
      ...verifierRegistry([system]),
      name: String,
      resolver,
      rules: [rule],
      sourceAliases: { "input-issuer": issuer },
      attestedDerivers: [{ deriver: holder, rule: rule.id, purposes: [purpose] }],
      acceptedProofs:
        assurance === "proved"
          ? [{ rule: rule.id, method: system.method, assurance, binds, purposes: [purpose] }]
          : [],
      proofIssuerKeys: [{ issuer, key, claimTypes: [kind] }],
      derivedRequests: { [nonce]: request },
      saveDerivationState,
      sink: { agent: owner, emit: (e) => events.push(e) },
    },
    agreementTerms: () => undefined,
  });
  const input = {
    id: "urn:proof:input",
    digest: digestOf(true),
    issuer,
    claimType: kind,
    method: "recorded-by-authority",
    asOf: at,
  };
  const item = {
    role: "credential" as const,
    format: "derivation+jws",
    value: await signClaim(holderKey, {
      id: "urn:proof:claim",
      subject,
      issuer: holder,
      claimType: rule.output,
      method: "derived",
      asOf: at,
      value: true,
      derivation: {
        rule: rule.id,
        ruleDigest,
        deriver: holder,
        assurance,
        at,
        outputDigest: digestOf(true),
        ...(!withProof || issuerNamedBy === "statement" ? { inputs: [input] } : {}),
        ...(withProof
          ? { proofBinds: binds, proof: { method: system.method, presentation: {}, nonce } }
          : {
              params: rule.params,
              basis: ["recorded-by-authority"],
            }),
      },
    }),
  };
  const accepted = await inbound.claimChecks(
    item,
    subject,
    { task: "urn:proof:task", purpose },
    "source",
    new Map(),
  );
  return { accepted, events, request, verify, saveDerivationState };
}

function blockedSource(party: string) {
  return expect.objectContaining({
    check: "source",
    verdict: "fail",
    reason: "source-not-authoritative",
    resolution: expect.objectContaining({
      question: expect.stringContaining(party),
      path: expect.arrayContaining([
        { at: "Sam's own list", kind: "own-list", says: `${party} is blocked.` },
      ]),
    }),
  });
}

it("admits the proof source phase using the rule-and-purpose attester allowance", async () => {
  const result = await proofCheck();
  expect(result.accepted).toBe(true);
  expect(result.request.consumed).toBe(true);
  expect(result.saveDerivationState).toHaveBeenCalled();
});

it("refuses a blocked rule-and-purpose attester before relying on the proof", async () => {
  const result = await proofCheck(holder);
  expect(result.accepted).toBe(false);
  expect(result.events).toContainEqual(blockedSource(holder));
  expect(result.request.consumed).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
});

it.each([
  "attested",
  "proved",
] as const)("refuses a known blocked %s input issuer before verifier nonce consumption", async (assurance) => {
  const result = await proofCheck(issuer, assurance);
  expect(result.accepted).toBe(false);
  expect(result.request.consumed).toBe(false);
  expect(result.saveDerivationState).not.toHaveBeenCalled();
  expect(result.verify).not.toHaveBeenCalled();
  expect(result.events).toContainEqual(blockedSource(issuer));
});

it("records a blocked issuer discovered only in the verifier result", async () => {
  const result = await proofCheck(issuer, "proved", false, true, "verifier");
  expect(result.accepted).toBe(false);
  expect(result.verify).toHaveBeenCalledOnce();
  expect(result.events).toContainEqual(blockedSource(issuer));
});

it("checks an issuer named in the signed input references before verification", async () => {
  const result = await proofCheck(issuer, "proved", false, true, "statement");
  expect(result.accepted).toBe(false);
  expect(result.request.consumed).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
  expect(result.events).toContainEqual(blockedSource(issuer));
});

it("vetoes an authenticated actor attester when its pinned party is blocked", async () => {
  expect((await proofCheck(undefined, "attested", true)).accepted).toBe(true);
  const result = await proofCheck(representedParty, "attested", true);
  expect(result.accepted).toBe(false);
  expect(result.events).toContainEqual(blockedSource(representedParty));
  expect(result.request.consumed).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
});

it("vetoes a signed attestation without a proof when the actor's pinned party is blocked", async () => {
  expect((await proofCheck(undefined, "attested", true, false)).accepted).toBe(true);
  const result = await proofCheck(representedParty, "attested", true, false);
  expect(result.accepted).toBe(false);
  expect(result.events).toContainEqual(blockedSource(representedParty));
});

it.each([
  holder,
  representedParty,
])("admits a proof with independent rule, issuer and subject bindings despite a block on %s", async (blocked) => {
  expect((await proofCheck(undefined, "proved", true)).accepted).toBe(true);
  const result = await proofCheck(blocked, "proved", true);
  expect(result.accepted).toBe(true);
  expect(result.request.consumed).toBe(true);
  expect(result.verify).toHaveBeenCalledOnce();
});
