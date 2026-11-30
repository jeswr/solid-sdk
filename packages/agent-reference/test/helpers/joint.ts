// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
import { digestOf } from "../../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../../src/core/limits.js";
import type { JsonObject } from "../../src/core/types.js";
import { ruleSchema } from "../../src/derive/rules.js";
import { type FixedJointSession, verifierRegistry } from "../../src/derive/verifiers.js";
import { type GateContext, GateMemory } from "../../src/gates/common.js";
import { InboundGate } from "../../src/gates/inbound.js";
import {
  attestedQuality,
  buildAttestation,
  JOINT_INPUT_ATTESTATION,
} from "../../src/mechanisms/joint-attestation.js";
import { TrustStore } from "../../src/mechanisms/trust.js";
import { testKey } from "../../src/reference/keys.js";
import { signClaim } from "../../src/scenarios/common.js";
import type { TraceEventInput } from "../../src/trace/types.js";
import { ToyJointProtocol } from "../doubles/joint.js";

export async function jointFixture(n = 3, count = 5, computeOnly = false) {
  const protocol = new ToyJointProtocol(),
    parties = Array.from({ length: n }, (_, i) => `urn:party:${i}`);
  const keys = await Promise.all(
    parties.map((p) => protocol.generateKeys(new TextEncoder().encode(p))),
  );
  const made = await protocol.newSession({
    sessionId: "urn:session:test",
    statistic: "count-and-sum",
    minimumGroup: 10,
    minimumContributors: 3,
    roster: parties.map((party, i) => ({
      party,
      publicKeys: required(keys[i]).publicKeys,
      ...(computeOnly && i === n - 1 ? { computeOnly: true } : {}),
    })),
  });
  const all = await Promise.all(
    parties.map((party, i) =>
      protocol.contribute({
        session: made.session,
        party,
        secretKeys: required(keys[i]).secretKeys,
        count: computeOnly && i === n - 1 ? 0 : count,
        sum: computeOnly && i === n - 1 ? 0 : count * 100,
      }),
    ),
  );
  const contributions = all.map((a) => a.contribution),
    partials: JsonObject[] = [];
  for (const [i, party] of parties.entries()) {
    const p = await protocol.receiveAndPartial({
      session: made.session,
      party,
      secretKeys: required(keys[i]).secretKeys,
      contributions,
      shares: all.flatMap((a) => (a.shares[party] ? [required(a.shares[party])] : [])),
    });
    if (!p.ok) throw new Error(p.reason);
    partials.push(p.partial);
  }
  const outcome = await protocol.finish({ session: made.session, contributions, partials });
  return { protocol, parties, keys, made, all, contributions, partials, outcome };
}
export const subject = "urn:subject:joint";
export const item = "joint.sum";
export const completeness = "accounts.complete";
export const now = "2026-11-13T09:00:00.000Z";
export const oldest = "2026-11-12T09:00:00.000Z";
export const holderTerms: JsonObject = {
  policy: {
    id: "urn:terms:joint",
    permissions: [
      { type: "permission", action: "use" },
      { type: "permission", action: "distribute" },
    ],
  },
};
export function jointFacts(
  party: string,
  at = now,
  method = "recorded-by-authority",
  currency = "GBP",
) {
  return ["count", "sum"].map((name) => ({
    id: `${party}:input:${name}`,
    issuer: party,
    subject,
    claimType: `joint.${name}`,
    asOf: at,
    method,
    currency,
    value: name === "count" ? 5 : 500,
    terms: holderTerms,
  }));
}

export async function gateFixture(
  options: {
    computeOnly?: boolean;
    attestCompleteness?: boolean;
    requireCompleteness?: boolean;
    missingSource?: boolean;
    secondCurrency?: string;
    secondTime?: string;
    secondMethod?: string;
    allowWeaker?: boolean;
    nonIdentityFirst?: boolean;
    notBefore?: string;
    localParty?: string;
    /** When the first holder's completeness statement was made. */
    completenessAsOf?: string;
    /** The first holder is not an accepted source for the completeness kind. */
    missingCompletenessSource?: boolean;
    /** The second holder's inputs expire at this time. */
    secondValidUntil?: string;
    /** Further subjects every holder is an accepted source for. */
    otherSubjects?: string[];
  } = {},
) {
  const f = await jointFixture(3, 5, options.computeOnly),
    holders = options.computeOnly ? f.parties.slice(0, -1) : f.parties,
    methods = ["recorded-by-authority", ...(options.allowWeaker ? ["self-reported"] : [])],
    rule = ruleSchema.parse({
      id: "urn:rule:joint",
      output: "joint.total",
      inputsFrom: f.parties,
      template: "sum",
      params: {
        input: "joint.sum",
        completeness: "joint.complete",
        period: { start: "2026-10-01", end: "2026-10-31" },
      },
      assurances: ["joint"],
    });
  const fixed: FixedJointSession = {
    method: f.protocol.method,
    session: f.made.session,
    ruleDigest: f.made.ruleDigest,
    rule: rule.id,
    purpose: "urn:purpose:test",
    assurances: ["joint"],
    question: {
      rule: rule.id,
      receiver: "urn:receiver",
      purpose: "urn:purpose:test",
      subject,
      item,
      ...(options.notBefore ? { notBefore: options.notBefore } : {}),
    },
  };
  const key = await testKey("joint/gate-signer");
  const holderKeys = await Promise.all(f.parties.map((party) => testKey(`identity/${party}`)));
  const nonIdentityKey = await testKey("joint/non-identity");
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:receiver",
    keys: [
      {
        role: "issuer",
        subject: "urn:computer",
        kid: key.kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
      },
      ...f.parties.map((party, i) => {
        const issuerOnly = options.nonIdentityFirst && i === 0;
        const pin = issuerOnly ? nonIdentityKey : required(holderKeys[i]);
        return {
          role: issuerOnly ? ("issuer" as const) : ("party" as const),
          subject: party,
          kid: pin.kid,
          alg: pin.alg,
          publicJwk: pin.publicJwk,
        };
      }),
    ],
    sourceAuthority: [
      {
        id: "urn:computer:source",
        version: "1",
        source: "urn:computer",
        subjects: ["urn:computer"],
        claimTypes: ["joint.message"],
      },
      ...f.parties.map((party, i) => ({
        id: `${party}:source`,
        version: "1",
        source: party,
        subjects: [subject, ...(options.otherSubjects ?? [])],
        claimTypes: [
          JOINT_INPUT_ATTESTATION,
          ...(options.missingCompletenessSource && i === 0 ? [] : [completeness]),
          ...(options.missingSource && i === 0 ? [] : [item]),
        ],
      })),
    ],
  });
  const claims = holders.map((party, index) => ({
    id: `${party}:attestation`,
    ...required(
      buildAttestation(
        jointFacts(
          party,
          index === 1 ? (options.secondTime ?? oldest) : now,
          index === 1 ? options.secondMethod : undefined,
          index === 1 ? options.secondCurrency : undefined,
        ).map((fact) =>
          index === 1 && options.secondValidUntil
            ? { ...fact, validUntil: options.secondValidUntil }
            : fact,
        ),
        fixed,
        required(f.contributions[index]),
        options.attestCompleteness
          ? {
              claimType: completeness,
              method: "recorded-by-authority",
              asOf: index === 0 ? (options.completenessAsOf ?? now) : now,
              complete: true,
              forClaim: item,
              issuer: party,
              subject,
            }
          : undefined,
        methods,
      ),
    ),
  }));
  const attestations = await Promise.all(
    claims.map((claim, index) => signClaim(required(holderKeys[index]), claim)),
  );
  const quality = attestedQuality(claims, methods);
  const events: TraceEventInput[] = [],
    memory = new GateMemory();
  const gate: GateContext = {
    ...verifierRegistry([f.protocol]),
    rules: [rule],
    acceptedJoint: [
      {
        rule: rule.id,
        method: f.protocol.method,
        purposes: [fixed.purpose],
        minimumContributors: options.computeOnly ? 2 : 3,
        item,
        ...(options.requireCompleteness ? { completeness } : {}),
      },
    ],
    fixedJointSessions: { [String(f.made.session.sessionId)]: fixed },
    reliance: {
      id: "urn:reliance",
      rules: [
        {
          id: "urn:reliance:joint",
          claimType: "joint.total",
          methods: ["derived"],
          maxAgeDays: 1,
          text: "Test joint result.",
        },
        { id: "urn:reliance:input", claimType: item, methods, maxAgeDays: 1, text: "Test item." },
        {
          id: "urn:reliance:complete",
          claimType: completeness,
          methods: ["recorded-by-authority"],
          maxAgeDays: 31,
          text: "Test completeness statement.",
        },
      ],
    },
    sink: { agent: "receiver", emit: (e) => events.push(e) },
  };
  const statement: JsonObject = {
    id: "urn:joint-result",
    issuer: "urn:computer",
    subject,
    method: "derived",
    claimType: "joint.total",
    value: options.computeOnly ? { count: 10, sum: 1000 } : { count: 15, sum: 1500 },
    asOf: quality?.asOf ?? now,
    ...(quality?.validUntil ? { validUntil: quality.validUntil } : {}),
    currency: quality?.currency ?? "GBP",
    ...(quality ? { terms: quality.terms } : {}),
    derivation: {
      rule: rule.id,
      ruleDigest: digestOf(rule),
      assurance: "joint",
      deriver: "urn:computer",
      outputDigest: digestOf(
        options.computeOnly ? { count: 10, sum: 1000 } : { count: 15, sum: 1500 },
      ),
      inputs: quality?.inputs ?? [],
      basis: quality?.basis ?? [],
      completeness: quality?.completeness ?? [],
      joint: {
        method: f.protocol.method,
        session: structuredClone(f.made.session),
        contributions: structuredClone(f.contributions),
        outcome: f.outcome as unknown as JsonObject,
        parties: f.parties,
        assumption: f.protocol.assumption,
        question: fixed.question,
        attestations,
      },
    },
  };
  const inbound = new InboundGate({
    identity: { actor: "urn:actor:receiver", party: options.localParty ?? fixed.question.receiver },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => now,
    record: () => {},
    memory,
    gate,
    agreementTerms: () => undefined,
  });
  const admit = () =>
    signClaim(key, statement).then((jws) =>
      inbound.admitStatements([{ jws }], { task: "urn:task", purpose: fixed.purpose }),
    );
  return {
    ...f,
    gate,
    fixed,
    statement,
    events,
    memory,
    admit,
    inbound,
    claims,
    methods,
    key,
    trust,
    holderKeys,
    nonIdentityKey,
    attestations,
    outcomeMessage: {
      sessionId: String(fixed.session.sessionId),
      outcome: f.outcome as unknown as JsonObject,
      contributions: f.contributions,
      attestations,
    },
  };
}
export function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("Required joint fixture is missing");
  return value;
}
