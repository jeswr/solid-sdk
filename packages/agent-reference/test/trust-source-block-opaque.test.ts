// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.275b)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { queryFor, ruleSchema } from "../src/derive/rules.js";
import { type ProofSystem, verifierRegistry } from "../src/derive/verifiers.js";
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
const issuer = "urn:proof:input-issuer";
const subject = "urn:proof:subject";
const purpose = "urn:proof:purpose";
const kind = "identity.verified";

async function proofCheck(blocked?: string) {
  const holderKey = await testKey("sst-ans.275b/opaque-holder");
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [
      {
        kid: holderKey.kid,
        alg: holderKey.alg,
        publicJwk: holderKey.publicJwk,
        role: "issuer",
        subject: holder,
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
    inputsFrom: [issuer],
    assurances: ["attested"],
  });
  const ruleDigest = digestOf(rule);
  const key = { test: "input issuer key" };
  const verify = vi.fn<ProofSystem["verify"]>().mockResolvedValue({
    ok: true,
    released: true,
    binds: ["rule", "issuers"],
    issuerKeys: [key],
  });
  const system: ProofSystem = {
    method: "test-proof",
    kind: "test-double",
    binds: ["rule", "issuers"],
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
    assurances: ["attested" as const],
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
      resolver,
      rules: [rule],
      attestedDerivers: [{ deriver: holder, rule: rule.id, purposes: [purpose] }],
      proofIssuerKeys: [{ issuer, key, claimTypes: [kind] }],
      derivedRequests: { [nonce]: request },
      sink: { agent: owner, emit: (e) => events.push(e) },
    },
    agreementTerms: () => undefined,
  });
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
        assurance: "attested",
        at,
        outputDigest: digestOf(true),
        proofBinds: ["rule", "issuers"],
        proof: { method: system.method, presentation: {}, nonce },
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
  return { accepted, events, request, verify };
}

function blockedSource(party: string) {
  return expect.objectContaining({
    check: "source",
    verdict: "fail",
    reason: "source-not-authoritative",
    resolution: expect.objectContaining({
      question: expect.stringContaining(party),
      path: expect.arrayContaining([
        { at: "Sam's own list", kind: "own-list", says: "The principal blocked this source." },
      ]),
    }),
  });
}

it("admits the proof source phase using the rule-and-purpose attester allowance", async () => {
  const result = await proofCheck();
  expect(result.accepted).toBe(true);
  expect(result.request.consumed).toBe(true);
});

it("refuses a blocked rule-and-purpose attester before relying on the proof", async () => {
  const result = await proofCheck(holder);
  expect(result.accepted).toBe(false);
  expect(result.events).toContainEqual(blockedSource(holder));
  expect(result.request.consumed).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
});

it("records the opaque input issuer's block path on the source event", async () => {
  const result = await proofCheck(issuer);
  expect(result.accepted).toBe(false);
  expect(result.verify).toHaveBeenCalledOnce();
  expect(result.events).toContainEqual(blockedSource(issuer));
  expect(result.request.consumed).toBe(false);
});
