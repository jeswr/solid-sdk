// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// Research-grade, unaudited package: these checks establish integration, not an audit.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { randomBytes } from "crypto";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync, writeSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { JsonObject } from "../src/core/types.js";
import { availableAdapters } from "../src/derive/adapters/index.js";
import { loadSparqAggregate } from "../src/derive/adapters/sparq-aggregate.js";
import { verifyJointMessageOutcome } from "../src/derive/verification.js";
import type { FixedJointSession, SessionParams } from "../src/derive/verifiers.js";
import { verifierRegistry } from "../src/derive/verifiers.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { JointParty } from "../src/mechanisms/joint.js";
import {
  buildAttestation,
  JOINT_INPUT_ATTESTATION,
  jointInputFailure,
  type VerifyAttestations,
} from "../src/mechanisms/joint-attestation.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext } from "../src/runtime/operations.js";
import { signClaim } from "../src/scenarios/common.js";
import { MemoryStateStore } from "../src/store/state.js";
import { item, jointFacts, now, subject } from "./helpers/joint.js";
import { PurposeResolver } from "./helpers/purpose-resolver.js";

const installed = loadSparqAggregate();
if (!installed)
  writeSync(
    1,
    "Skipped real aggregation tests: research-grade, unaudited sparq-verifiable-aggregate is not installed.\n",
  );
const root = join(import.meta.dirname, "..");
async function fixture(
  n = 3,
  count = 5,
  minimumGroup = 10,
  threshold?: SessionParams["threshold"],
) {
  const protocol = required(loadSparqAggregate());
  const parties = Array.from({ length: n }, (_, i) => `urn:party:${i}`);
  const keys = await Promise.all(
    parties.map((p) => protocol.generateKeys(new TextEncoder().encode(p))),
  );
  const made = await protocol.newSession({
    sessionId: randomBytes(32).toString("base64url"),
    statistic: "count-and-sum",
    minimumGroup,
    minimumContributors: 3,
    ...(threshold ? { threshold } : {}),
    roster: parties.map((party, i) => ({ party, publicKeys: required(keys[i]).publicKeys })),
  });
  const states = await Promise.all(
    parties.map((party, i) =>
      protocol.contribute({
        session: made.session,
        party,
        secretKeys: required(keys[i]).secretKeys,
        count,
        sum: count * 100,
      }),
    ),
  );
  const contributions = states.map((s) => s.contribution);
  const dispatches =
    n < 3
      ? []
      : await Promise.all(
          parties.map((party, i) =>
            protocol.receiveAndPartial({
              session: made.session,
              party,
              secretKeys: required(keys[i]).secretKeys,
              contributions,
              shares: [],
              local: required(states[i]).local,
            }),
          ),
        );
  const finish = async (cs = contributions) => {
    const own = dispatches[0];
    const partials = dispatches.flatMap((d, i) =>
      d.ok && i !== 0
        ? (d.partial.messages as JsonObject[])
            .filter((m) => m.recipient === 0)
            .map((message) => ({ party: required(parties[i]), message }))
        : [],
    );
    return protocol.finish({
      session: made.session,
      party: required(parties[0]),
      secretKeys: required(keys[0]).secretKeys,
      contributions: cs,
      partials,
      local: own?.ok ? own.local : undefined,
    });
  };
  return { protocol, parties, keys, made, states, contributions, dispatches, finish };
}

describe.skipIf(!installed)("real research-grade, unaudited aggregation", () => {
  it("claims a bare outcome in the inbound source check, rejects concurrent replay, and releases a failed claim", async () => {
    const f = await fixture(),
      outcome = await f.finish();
    const fixed = {
      method: f.protocol.method,
      session: f.made.session,
      ruleDigest: f.made.ruleDigest,
      rule: "urn:rule",
      purpose: "urn:purpose",
      assurances: ["joint"],
      outcomeConsumed: false,
      question: {
        rule: "urn:rule",
        purpose: "urn:purpose",
        receiver: "urn:receiver",
        subject,
        item,
      },
    };
    const gate = {
      ...verifierRegistry([f.protocol]),
      acceptedJoint: [
        {
          method: fixed.method,
          rule: fixed.rule,
          purposes: [fixed.purpose],
          minimumContributors: 3,
          item,
        },
      ],
      fixedJointSessions: { [String(f.made.session.sessionId)]: fixed },
    };
    const value = {
      sessionId: String(f.made.session.sessionId),
      outcome: outcome as unknown as JsonObject,
      contributions: f.contributions,
      attestations: [],
    };
    const attestations = f.contributions.map((contribution, i) => ({
      id: `urn:attestation:${i}`,
      ...required(
        buildAttestation(jointFacts(String(contribution.party)), fixed, contribution, undefined, [
          "recorded-by-authority",
        ]),
      ),
    }));
    const attestationCheck: VerifyAttestations = async () => ({ ok: true, attestations });
    const check = (policy: typeof gate, payload: typeof value, purpose?: string) =>
      verifyJointMessageOutcome(policy, payload, attestationCheck, () => true, purpose);
    expect((await check(gate, value, "urn:wrong-purpose")).reason).toBe("method-not-accepted");
    expect((await check({ ...gate, acceptedJoint: [] }, value)).reason).toBe("method-not-accepted");
    const bad = structuredClone(value);
    (bad.outcome.evidence as JsonObject).signature = "AA";
    expect((await check(gate, bad)).ok).toBe(false);
    expect(fixed.outcomeConsumed).toBe(false);
    const verify = f.protocol.verifyOutcome.bind(f.protocol);
    f.protocol.verifyOutcome = async (input) => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      return verify(input);
    };
    const results = await Promise.all([check(gate, value), check(gate, value)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)?.reason).toBe("replay-conflict");
    expect((await check(gate, value)).reason).toBe("replay-conflict");
  }, 60000);
  it("checks a release and a hidden-total threshold verdict", async () => {
    for (const threshold of [
      undefined,
      { statistic: "sum", operator: ">=", value: 1000 } as const,
    ]) {
      const f = await fixture(3, 5, 10, threshold),
        outcome = await f.finish();
      expect(outcome).toMatchObject(
        threshold
          ? { type: "threshold-verdict", verdict: true }
          : { type: "release", count: 15, sum: 1500 },
      );
      expect(
        (
          await f.protocol.verifyOutcome({
            session: f.made.session,
            contributions: f.contributions,
            outcome,
          })
        ).ok,
      ).toBe(true);
      if (threshold) {
        expect(outcome).not.toHaveProperty("count");
        expect(outcome).not.toHaveProperty("sum");
      }
    }
  }, 60000);
  it.each([
    [3, 1, "below-minimum-group"],
    [2, 10, "too-few-contributors"],
  ] as const)(
    "verifies the %s party refusal without releasing totals",
    async (n, count, type) => {
      const f = await fixture(n, count),
        outcome = await f.finish();
      expect(outcome.type).toBe(type);
      expect(outcome).not.toHaveProperty("count");
      expect(outcome).not.toHaveProperty("sum");
      expect(
        (
          await f.protocol.verifyOutcome({
            session: f.made.session,
            contributions: f.contributions,
            outcome,
          })
        ).ok,
      ).toBe(true);
    },
    60000,
  );
  it("refuses missing and tampered contributions and retains the backend check and index", async () => {
    const f = await fixture();
    await expect(f.finish(f.contributions.slice(1))).rejects.toMatchObject({
      reason: "input-not-attested",
    });
    const changed = structuredClone(f.contributions);
    required(changed[0]).signature = "AA";
    const checked = await f.protocol.receiveAndPartial({
      session: f.made.session,
      party: required(f.parties[0]),
      secretKeys: required(f.keys[0]).secretKeys,
      contributions: changed,
      shares: [],
      local: required(f.states[0]).local,
    });
    expect(checked).toMatchObject({
      ok: false,
      reason: "input-not-attested",
      index: 0,
      partyAtFault: f.parties[0],
    });
    expect(!checked.ok && typeof checked.check === "string" && checked.check.length > 0).toBe(true);
  }, 60000);
  it("rejects a signed outcome against a different, correctly signed complete contribution set and unknown wire fields", async () => {
    const f = await fixture(),
      outcome = await f.finish();
    const replacement = await f.protocol.contribute({
      session: f.made.session,
      party: required(f.parties[0]),
      secretKeys: required(f.keys[0]).secretKeys,
      count: 6,
      sum: 600,
    });
    expect(
      (
        await f.protocol.verifyOutcome({
          session: f.made.session,
          contributions: [replacement.contribution, ...f.contributions.slice(1)],
          outcome,
        })
      ).ok,
    ).toBe(false);
    const extra = structuredClone(outcome);
    extra.evidence.extra = true;
    expect(
      (
        await f.protocol.verifyOutcome({
          session: f.made.session,
          contributions: f.contributions,
          outcome: extra,
        })
      ).ok,
    ).toBe(false);
  }, 60000);
  it("requires independently pinned identity-signed key bindings before accepting a real roster", async () => {
    const f = await fixture(),
      identity = await testKey("aggregate/binding");
    const party = required(f.parties[0]),
      purpose = "urn:purpose:aggregate",
      events: { reason?: string }[] = [];
    const trust = await TrustStore.load({
      version: 1,
      owner: "urn:requester",
      keys: [
        {
          kid: identity.kid,
          alg: identity.alg,
          publicJwk: identity.publicJwk,
          role: "issuer",
          subject: party,
        },
      ],
      sourceAuthority: [
        {
          id: "urn:binding-rule",
          version: "1",
          source: party,
          claimTypes: ["joint.keys"],
          subjects: "any",
        },
      ],
    });
    const gate = new InboundGate({
      identity: { actor: "urn:requester" },
      trust,
      limits: DEFAULT_LIMITS,
      now: () => "2026-11-13T09:00:00Z",
      record: () => {},
      memory: new GateMemory(),
      gate: {
        sink: { agent: "requester", emit: (e) => events.push(e) },
        resolver: new PurposeResolver(
          { principal: "requester", trust, name: (id) => id ?? "unknown" },
          purpose,
        ),
      },
      agreementTerms: () => undefined,
    });
    const member = { party, publicKeys: required(f.keys[0]).publicKeys };
    const binding = await signClaim(identity, {
      id: "urn:binding",
      issuer: party,
      subject: party,
      claimType: "joint.keys",
      method: "recorded-by-authority",
      asOf: "2026-11-13T09:00:00Z",
      value: { publicKeys: member.publicKeys, computeOnly: false },
    });
    expect(
      await gate.checkJointBindings(
        { wire: {}, roster: [{ ...member, keyBinding: binding }] },
        purpose,
      ),
    ).toBe(true);
    // The holder is a source for its keys only for the purpose of this session.
    expect(
      await gate.checkJointBindings(
        { wire: {}, roster: [{ ...member, keyBinding: binding }] },
        "urn:purpose:other",
      ),
    ).toBe(false);
    expect(await gate.checkJointBindings({ wire: {}, roster: [member] }, purpose)).toBe(false);
    expect(events.at(-1)?.reason).toBe("source-not-accepted");
    const outsider = await testKey("aggregate/outsider");
    const forged = await signClaim(outsider, {
      id: "urn:forged",
      issuer: party,
      subject: party,
      claimType: "joint.keys",
      method: "recorded-by-authority",
      value: { publicKeys: member.publicKeys, computeOnly: false },
    });
    expect(
      await gate.checkJointBindings(
        { wire: {}, roster: [{ ...member, keyBinding: forged }] },
        purpose,
      ),
    ).toBe(false);
  }, 60000);
  it("requires an attestation signed by the party key bound to the real roster", async () => {
    const f = await fixture();
    const party = required(f.parties[0]);
    const keys = await Promise.all(
      f.parties.map((holder) => testKey(`aggregate/identity/${holder}`)),
    );
    const otherKey = await testKey("aggregate/other-key");
    const trust = await TrustStore.load({
      version: 1,
      owner: "urn:receiver",
      keys: [...keys, otherKey].map(({ kid, alg, publicJwk }, i) => ({
        role: "party",
        subject: f.parties[i] ?? party,
        kid,
        alg,
        publicJwk,
      })),
      sourceAuthority: f.parties.map((holder) => ({
        id: `${holder}:source`,
        version: "1",
        source: holder,
        subjects: [subject, holder],
        claimTypes: ["joint.keys", JOINT_INPUT_ATTESTATION],
      })),
    });
    const inbound = new InboundGate({
      identity: { actor: "urn:receiver" },
      trust,
      limits: DEFAULT_LIMITS,
      now: () => now,
      record: () => {},
      memory: new GateMemory(),
      gate: {},
      agreementTerms: () => undefined,
    });
    const roster = await Promise.all(
      (f.made.session.roster as JsonObject[]).map(async (member, i) => ({
        ...member,
        keyBinding: await signClaim(required(keys[i]), {
          id: `urn:binding:${i}`,
          issuer: member.party,
          subject: member.party,
          claimType: "joint.keys",
          method: "recorded-by-authority",
          asOf: now,
          value: { publicKeys: member.publicKeys, computeOnly: false },
        }),
      })),
    );
    const fixed: FixedJointSession = {
      method: f.protocol.method,
      session: { ...f.made.session, roster },
      ruleDigest: f.made.ruleDigest,
      rule: "urn:rule",
      purpose: "urn:purpose",
      assurances: ["joint"],
      question: {
        rule: "urn:rule",
        purpose: "urn:purpose",
        receiver: "urn:receiver",
        subject,
        item,
      },
    };
    expect(await inbound.checkJointBindings(fixed.session, fixed.purpose)).toBe(true);
    const claims = f.contributions.map((contribution, i) => ({
      id: `urn:attestation:${i}`,
      ...required(
        buildAttestation(jointFacts(String(contribution.party)), fixed, contribution, undefined, [
          "recorded-by-authority",
        ]),
      ),
    }));
    const tokens = await Promise.all(claims.map((claim, i) => signClaim(required(keys[i]), claim)));
    expect(await inbound.checkInputAttestations(fixed, f.contributions, tokens)).toMatchObject({
      ok: true,
    });
    const replacement = await signClaim(otherKey, required(claims[0]));
    expect(
      await inbound.assessClaim(
        { role: "credential", format: "derivation+jws", value: replacement },
        subject,
        "party",
      ),
    ).toMatchObject({ verdict: "pass", claim: { issuer: party } });
    expect(
      await inbound.checkInputAttestations(
        fixed,
        f.contributions,
        [replacement, ...tokens.slice(1)],
        f.parties,
      ),
    ).toMatchObject({ ok: false, partyAtFault: party });
  });
  it("answers once to open/contribute, refuses a rule mismatch, and routes partials only to their encrypted recipient", async () => {
    const f = await fixture(),
      party = required(f.parties[0]);
    const question = {
      rule: "urn:rule",
      receiver: "urn:requester",
      purpose: "urn:purpose",
      subject,
      item,
    };
    const signingKey = await testKey("aggregate/holder-identity");
    const runtime = {
      admittedStatements: () => jointFacts(party),
      jointInputFailure: (facts: unknown[], question: Parameters<typeof jointInputFailure>[1]) =>
        jointInputFailure(facts, question, now),
      acceptedJointPolicy: () => ({
        rule: question.rule,
        method: f.protocol.method,
        purposes: [question.purpose],
        minimumContributors: 3,
        item,
      }),
      jointMethodOrder: () => ["recorded-by-authority"],
      signJointInputAttestation: (statement: JsonObject) =>
        signClaim(signingKey, { id: "urn:attestation", ...statement }),
      derivationRelease: () => true,
      derivationStopped: () => false,
    } as unknown as AgentRuntime;
    const holder = new JointParty({
      party,
      requester: "urn:requester",
      protocol: f.protocol,
      secretKeys: required(f.keys[0]).secretKeys,
      fixed: {
        method: f.protocol.method,
        session: f.made.session,
        ruleDigest: f.made.ruleDigest,
        rule: "urn:rule",
        purpose: "urn:purpose",
        assurances: ["joint"],
        question,
      },
      runtime: () => runtime,
      store: new MemoryStateStore(),
      inputs: jointFacts(party).map(({ id }) => id),
      purpose: "urn:purpose",
      recipient: "urn:requester",
    });
    const ctx = { peer: { party: "urn:requester" }, record: () => {} } as unknown as HandlerContext;
    const open = {
      sessionId: String(f.made.session.sessionId),
      session: f.made.session,
      ruleDigest: f.made.ruleDigest,
      question,
    };
    expect(
      await holder.receive(ctx, "urn:op:joint:open", { ...open, ruleDigest: "wrong" }),
    ).toMatchObject({ ok: false, reason: "rule-not-accepted" });
    expect(await holder.receive(ctx, "urn:op:joint:open", open)).toMatchObject({ ok: true });
    expect(await holder.receive(ctx, "urn:op:joint:open", open)).toMatchObject({
      ok: false,
      reason: "replay-conflict",
    });
    expect(await holder.contribute()).toMatchObject({ ok: true });
    expect(await holder.contribute()).toMatchObject({ ok: false, reason: "replay-conflict" });
    await expect(
      holder.receive({ ...ctx, peer: { party: required(f.parties[1]) } }, "urn:op:joint:partial", {
        sessionId: String(f.made.session.sessionId),
        partial: {
          party: required(f.parties[1]),
          message: { recipient: 0, packet: { ciphertext: "x".repeat(5000) } },
        },
      }),
    ).rejects.toMatchObject({ code: "too-large" });
    const contribution = required(f.contributions[1]);
    const from = { ...ctx, peer: { party: required(f.parties[1]) } };
    expect(
      await holder.receive(from, "urn:op:joint:contribute", {
        sessionId: String(f.made.session.sessionId),
        contribution,
        share: {},
        attestation: "signed-by-peer",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await holder.receive(from, "urn:op:joint:contribute", {
        sessionId: String(f.made.session.sessionId),
        contribution,
        share: {},
        attestation: "signed-by-peer",
      }),
    ).toMatchObject({ ok: false, reason: "replay-conflict" });
    expect(
      await holder.receive(from, "urn:op:joint:partial", {
        sessionId: String(f.made.session.sessionId),
        partial: { party: required(f.parties[1]), message: { recipient: 2 } },
      }),
    ).toMatchObject({ ok: false, reason: "source-not-accepted" });
  }, 60000);
  it("preserves the five recorded joint projections and keeps secrets out of the traces", async () => {
    const registry = await availableAdapters(),
      protocol = required(registry.jointProtocols.get("sparq-aggregate/1"));
    const secretValues = new Set<string>();
    const collect = (v: unknown) => {
      if (typeof v === "string") secretValues.add(v);
      else if (v && typeof v === "object") for (const x of Object.values(v)) collect(x);
    };
    // Observe real package responses only in this test; values are never assertion output.
    const callable = protocol as unknown as { call: (...args: unknown[]) => unknown };
    const call = callable.call.bind(protocol);
    const spy = vi.spyOn(callable, "call").mockImplementation((...args) => {
      const result = call(...args) as Record<string, unknown>;
      if (result.secret) collect(result.secret);
      if (result.local) collect((result.local as Record<string, unknown>).shares);
      if (result.audit_opening) collect(result.audit_opening);
      return result;
    });
    try {
      const oracle = JSON.parse(readFileSync(join(root, "test/oracle/pre-rdf.json"), "utf8"));
      let runs = 0;
      for (const name of ["cohort-count", "platform-income", "salary-benchmark"]) {
        const { profile, scenario } = loadCase(root, name);
        if (name === "salary-benchmark") scenario.branches = [];
        const paths = await runScenario(profile, scenario, {
          registry: verifierRegistry([protocol]),
          compare: false,
        });
        for (const path of paths.filter(
          (p) =>
            p.trace?.generated &&
            p.usedTestDouble !== true &&
            (p.path === "main" || name !== "platform-income"),
        )) {
          runs++;
          expect(
            path.trace!.events.map(({ agent, part, kind, check, verdict, reason, outcome }) => ({
              agent,
              part,
              kind,
              check,
              verdict,
              reason,
              outcome,
            })),
          ).toEqual(oracle[`${name}/${path.path}`]);
          const serialized = JSON.stringify(path.trace);
          expect([...secretValues].some((v) => serialized.includes(v))).toBe(false);
          expect(serialized.includes('"shares"')).toBe(false);
          expect(serialized.includes('"packet":{"ephemeral_key"')).toBe(false);
          if (path.path === "main")
            expect(
              path.trace?.events.some((e) => e.rule?.id === "DER-14" && e.verdict === "pass"),
            ).toBe(true);
          else
            expect(path.actual).toMatchObject({
              outcome: "stop",
              reason:
                name === "cohort-count" && path.path === "branch-2"
                  ? "derivation-not-verified"
                  : "prohibited",
            });
        }
      }
      expect(runs).toBe(5);
      expect(secretValues.size > 0).toBe(true);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  }, 600000);
});
function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("Missing fixture");
  return value;
}
