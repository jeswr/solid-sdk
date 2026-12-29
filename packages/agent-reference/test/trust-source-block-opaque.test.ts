// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 4)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 5)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { JsonObject } from "../src/core/types.js";
import {
  type ResultPackage,
  resultVerificationMethod,
  SparqZkResult,
} from "../src/derive/adapters/sparq-zk-result.js";
import { queryFor, ruleSchema } from "../src/derive/rules.js";
import { proofRequestPolicy } from "../src/derive/verification.js";
import {
  type ProofBinds,
  type ProofSystem,
  type StoredDerivedRequest,
  verifierRegistry,
} from "../src/derive/verifiers.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import { Cast, mandateOf, signClaim } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { messageSubject } from "../src/trace/gate-subject.js";
import type { TraceEventInput } from "../src/trace/types.js";
import { type OwnListEntry, TrustResolver } from "../src/trust/resolver.js";
import { deferred } from "./helpers/deferred.js";

const at = "2026-11-20T12:00:00Z";
const owner = "urn:proof:receiver";
const holder = "urn:proof:holder";
const representedParty = "urn:proof:represented-party";
const issuer = "urn:proof:input-issuer";
const register = "urn:proof:input-register";
const subject = "urn:proof:subject";
const purpose = "urn:proof:purpose";
const kind = "identity.verified";

async function proofCheck({
  blocked,
  assurance = "attested",
  actor = false,
  withProof = true,
  issuerNamedBy = "rule",
  duringVerification,
  blockRegisterAfterIssuance = false,
}: {
  blocked?: string;
  assurance?: "attested" | "proved";
  actor?: boolean;
  withProof?: boolean;
  issuerNamedBy?: "rule" | "statement" | "verifier";
  duringVerification?: string;
  blockRegisterAfterIssuance?: boolean;
} = {}) {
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
      ...(!blockRegisterAfterIssuance
        ? [
            {
              id: "urn:proof:input-authority",
              version: "1",
              source: issuer,
              claimTypes: [kind],
              subjects: [subject],
            },
          ]
        : []),
      {
        id: "urn:proof:deriver-authority",
        version: "1",
        source: holder,
        claimTypes: ["test.eligibility"],
        subjects: [subject],
      },
    ],
  });
  const ownList: OwnListEntry[] = blocked ? [{ party: blocked, tasks: [], block: true }] : [];
  const resolver = new TrustResolver({
    principal: "Sam",
    trust,
    ownList,
    name: String,
    root: {
      id: "urn:proof:root",
      name: "Input root",
      delegates: [
        {
          id: register,
          name: "Input register",
          answersFor: "Input issuers",
          answerTtlMs: 60_000,
          entries: [
            {
              id: "urn:proof:input-registration",
              party: issuer,
              status: "authorized",
              authorizedFor: [],
              claimTypes: [kind],
            },
          ],
        },
      ],
    },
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
  const started = deferred();
  const resume = deferred();
  const verify = vi.fn<ProofSystem["verify"]>(async ({ nonce, seenNonces }) => {
    if (!seenNonces || seenNonces.has(nonce)) return { ok: false, reason: "nonce unavailable" };
    if (duringVerification) {
      started.resolve();
      await resume.promise;
    }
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
  const proofIssuerKeys = [{ issuer, key, claimTypes: [kind] }];
  const sourceAliases = { "input-issuer": issuer };
  const allowsIssuer = (source: string, claimType: string) =>
    resolver.resolveSource({ evaluator: owner, source, claimType, subject, at }).outcome ===
    "accepted";
  const request = {
    rule: rule.id,
    ruleDigest,
    subject,
    purpose,
    nonce,
    assurances: [assurance],
    query: queryFor(rule),
    policy: blockRegisterAfterIssuance
      ? proofRequestPolicy({ proofIssuerKeys, sourceAliases }, rule, subject, allowsIssuer).policy
      : {},
    consumed: false,
  };
  if (blockRegisterAfterIssuance) {
    expect(request.policy).toMatchObject({ issuerKeys: [key] });
    ownList.push({ party: register, tasks: [], block: true });
  }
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
      sourceAliases,
      attestedDerivers: [{ deriver: holder, rule: rule.id, purposes: [purpose] }],
      acceptedProofs:
        assurance === "proved"
          ? [{ rule: rule.id, method: system.method, assurance, binds, purposes: [purpose] }]
          : [],
      proofIssuerKeys,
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
  const admission = inbound.claimChecks(
    messageSubject(digestOf(item), "message-object"),
    item,
    subject,
    { task: "urn:proof:task", purpose },
    "source",
    new Map(),
  );
  if (duringVerification) {
    await Promise.race([
      started.promise,
      admission.then(() => {
        throw new Error("Admission ended before verification was pending");
      }),
    ]);
    ownList.push({ party: duringVerification, tasks: [], block: true });
    resume.resolve();
  }
  const accepted = await admission;
  return { accepted, events, request, verify, saveDerivationState };
}

function blockedSource(party: string, clause?: string) {
  return expect.objectContaining({
    check: "source",
    verdict: "fail",
    reason: "source-not-authoritative",
    ...(clause ? { rule: expect.objectContaining({ id: clause }) } : {}),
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
  const result = await proofCheck({ blocked: holder });
  expect(result.accepted).toBe(false);
  expect(result.events).toContainEqual(blockedSource(holder));
  expect(result.request.consumed).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
});

it.each([
  "attested",
  "proved",
] as const)("refuses a known blocked %s input issuer before verifier nonce consumption", async (assurance) => {
  const result = await proofCheck({ blocked: issuer, assurance });
  expect(result.accepted).toBe(false);
  expect(result.request.consumed).toBe(false);
  expect(result.saveDerivationState).not.toHaveBeenCalled();
  expect(result.verify).not.toHaveBeenCalled();
  expect(result.events).toContainEqual(blockedSource(issuer));
});

it("records a blocked issuer discovered only in the verifier result", async () => {
  const result = await proofCheck({
    blocked: issuer,
    assurance: "proved",
    issuerNamedBy: "verifier",
  });
  expect(result.accepted).toBe(false);
  expect(result.verify).toHaveBeenCalledOnce();
  expect(result.request.consumed).toBe(false);
  expect(result.saveDerivationState).not.toHaveBeenCalled();
  expect(result.events).toContainEqual(blockedSource(issuer, "DER-18"));
});

it("refuses before the verifier when the register that qualified the input issuer is blocked after issuance", async () => {
  const result = await proofCheck({
    assurance: "proved",
    blockRegisterAfterIssuance: true,
  });
  expect(result.accepted).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
  expect(result.request.consumed).toBe(false);
  expect(result.saveDerivationState).not.toHaveBeenCalled();
  expect(result.events).toContainEqual(
    expect.objectContaining({
      check: "source",
      verdict: "fail",
      reason: "source-not-authoritative",
      resolution: expect.objectContaining({
        path: expect.arrayContaining([
          {
            at: "Sam's own list",
            kind: "own-list",
            says: "The principal blocked Input register as a register.",
          },
        ]),
      }),
    }),
  );
});

it.each([
  holder,
  representedParty,
  issuer,
])("refuses attestation and leaves the nonce unused when %s is blocked during verification", async (party) => {
  const result = await proofCheck({
    actor: true,
    duringVerification: party,
  });
  expect(result.accepted).toBe(false);
  expect(result.verify).toHaveBeenCalledOnce();
  expect(result.request.consumed).toBe(false);
  expect(result.saveDerivationState).not.toHaveBeenCalled();
  expect(result.events).toContainEqual(blockedSource(party));
});

const alternateIssuer = "urn:proof:issuer-b";
const unrelatedIssuer = "urn:proof:issuer-c";
it.each([
  {
    name: "admits A when B was blocked before issuance",
    blocked: alternateIssuer,
    blockBeforeIssue: true,
    accepted: true,
  },
  {
    name: "admits A with unrelated blocked C",
    blocked: unrelatedIssuer,
    accepted: true,
  },
  {
    name: "admits A using B's only status list",
    statusPublisher: alternateIssuer,
    omitASnapshot: true,
    accepted: true,
  },
  {
    name: "refuses A using blocked B's status list",
    statusPublisher: alternateIssuer,
    blocked: alternateIssuer,
    accepted: false,
  },
  {
    name: "names blocked B when its key is absent and A claims B's snapshot",
    statusPublisher: alternateIssuer,
    blocked: alternateIssuer,
    omittedPublisher: alternateIssuer,
    omittedClaim: "proof.issuer-key",
    conflictingPublisher: true,
    accepted: false,
  },
  {
    name: "refuses A's status metadata when the request pinned B",
    statusPublisher: alternateIssuer,
    omittedPublisher: alternateIssuer,
    omittedClaim: "proof.issuer-key",
    conflictingPublisher: true,
    accepted: false,
  },
  {
    name: "names blocked B whose status statement is missing",
    statusPublisher: alternateIssuer,
    blocked: alternateIssuer,
    omittedPublisher: alternateIssuer,
    accepted: false,
  },
  {
    name: "refuses status reliance when the own-list resolver is omitted",
    statusPublisher: alternateIssuer,
    blocked: alternateIssuer,
    omitResolver: true,
    accepted: false,
  },
  {
    name: "refuses a stored request with no snapshot publishers",
    statusPublisher: alternateIssuer,
    omitPublisherPins: true,
    accepted: false,
  },
  {
    name: "names B blocked during successful result verification",
    statusPublisher: alternateIssuer,
    duringVerification: "success",
    accepted: false,
  },
  {
    name: "names B blocked during unsuccessful result verification",
    statusPublisher: alternateIssuer,
    duringVerification: "failure",
    accepted: false,
  },
  { name: "refuses A without a status statement", omittedPublisher: issuer, accepted: false },
  {
    name: "refuses B without a status statement",
    omittedPublisher: alternateIssuer,
    accepted: false,
  },
  {
    name: "refuses B without a key statement",
    omittedPublisher: alternateIssuer,
    omittedClaim: "proof.issuer-key",
    accepted: false,
  },
  {
    name: "refuses blocked B in the issuer slots",
    slot: "key-b",
    statusPublisher: alternateIssuer,
    blocked: alternateIssuer,
    accepted: false,
  },
])("$name", async ({
  slot = "key-a",
  statusPublisher = issuer,
  blocked,
  blockBeforeIssue = false,
  accepted,
  omittedPublisher,
  omittedClaim = "proof.status",
  omitASnapshot = false,
  conflictingPublisher = false,
  omitResolver = false,
  omitPublisherPins = false,
  duringVerification,
}) => {
  const block = blocked ? { party: blocked, tasks: [], block: true } : undefined;
  const ownList: OwnListEntry[] = blockBeforeIssue && block ? [block] : [];
  const holderKey = await testKey("sst-ans.275d/result-holder");
  const issuers = await Promise.all(
    [
      { source: issuer, publicKey: "key-a", publishesStatus: !omitASnapshot },
      { source: alternateIssuer, publicKey: "key-b", publishesStatus: true },
      { source: unrelatedIssuer, publicKey: "key-c", publishesStatus: false },
    ].map(async ({ source, publicKey, publishesStatus }) => ({
      issuer: source,
      publicKey,
      signingKey: await testKey(`sst-ans.275d/result/${source}`),
      snapshot: publishesStatus
        ? { status_list: `${source}:status`, version: 1, bits: [0] }
        : undefined,
    })),
  );
  const sources = issuers.map(({ issuer }) => issuer);
  const metadataKinds = ["proof.issuer-key", "proof.status"];
  const clock = () => new Date(at);
  const receiver = await new Cast(clock).add(
    { name: "receiver", actor: `${owner}:actor`, party: owner },
    mandateOf("proof", [], []),
    [],
  );
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [
      ...receiver.trust.keys,
      {
        kid: holderKey.kid,
        alg: holderKey.alg,
        publicJwk: holderKey.publicJwk,
        role: "issuer",
        subject: holder,
      },
      ...issuers.map(({ issuer, signingKey }) => ({
        kid: signingKey.kid,
        alg: signingKey.alg,
        publicJwk: signingKey.publicJwk,
        role: "issuer",
        subject: issuer,
      })),
    ],
    sourceAuthority: sources.map((source) => ({
      id: `${source}:authority`,
      version: "1",
      source,
      claimTypes: [kind, ...metadataKinds],
      subjects: [subject, source],
    })),
  });
  const resolver = new TrustResolver({ principal: "Sam", trust, ownList, name: String });
  const rule = ruleSchema.parse({
    id: "urn:proof:result-rule",
    template: "membership",
    params: { input: kind, values: [true] },
    output: "test.eligibility",
    inputsFrom: sources,
    assurances: ["attested"],
  });
  const statusRef = { status_list: `${statusPublisher}:status`, version: 1, index: 0 };
  const entered = deferred();
  const resume = deferred();
  // The native verifier resolves the credential's private status reference by list ID and version.
  const verify = vi.fn<ResultPackage["verify"]>(
    async ({ policy, presentation, nonce, seenNonces }) => {
      if (duringVerification) {
        entered.resolve();
        await resume.promise;
        if (duringVerification === "failure")
          return { verified: false, released: [], reason: "proof did not verify" };
      }
      const snapshot = policy.snapshots.find(
        ({ status_list, version }) =>
          status_list === statusRef.status_list && version === statusRef.version,
      );
      if (snapshot?.bits[statusRef.index] !== 0)
        return {
          verified: false,
          released: [],
          reason: "credential status is unavailable or inactive",
        };
      seenNonces.add(nonce);
      return {
        verified: true,
        released: [{ subject: { kind: "iri", value: subject } }],
        report: {
          rule: { query: presentation.query, member: "test-member" },
          issuers: [slot],
          subject: [],
          fresh: nonce,
          complete: false,
        },
      };
    },
  );
  const system = new SparqZkResult({
    testIssue: vi.fn(),
    testIssuerKeygen: vi.fn(),
    prove: vi.fn(),
    verify,
  });
  const { method, binds } = system;
  const gate = {
    ...verifierRegistry([system]),
    resolver,
    rules: [rule],
    acceptedProofs: [
      {
        rule: rule.id,
        method,
        assurance: "attested" as const,
        binds: [...binds],
        purposes: [purpose],
      },
    ],
    proofIssuerKeys: issuers.map(({ issuer, publicKey }) => ({
      issuer,
      key: { publicKey },
      claimTypes: [kind],
    })),
    proofStatusPolicy: {
      resultSnapshots: issuers.flatMap(({ issuer, snapshot }) =>
        snapshot ? [{ issuer, snapshot }] : [],
      ),
    },
  };
  const store = new MemoryStateStore();
  const runtime = await AgentRuntime.create({
    identity: receiver.identity,
    actorKeys: [receiver.actorKey],
    trust,
    mandateJws: receiver.mandateJws,
    representationJws: receiver.representationJws,
    accepted: [CONFIG_ED25519],
    handlers: [],
    store,
    ledger: new MemoryLedger(),
    now: clock,
    gates: gate,
  });
  const issued = runtime.issueDerivationRequest({
    rule: rule.id,
    subject,
    purpose,
    assurances: ["attested"],
  });
  const { nonce, ruleDigest, policy } = issued;
  expect(policy.trustedIssuers).toEqual(
    blockBeforeIssue ? ["key-a", "key-c"] : ["key-a", "key-b", "key-c"],
  );
  const stored = (
    store.load().domain.derivedRequests as unknown as Record<string, StoredDerivedRequest>
  )[nonce];
  if (!stored) throw new Error("The result request was not persisted before issuance");
  expect(issued).not.toHaveProperty("resultStatusPublishers");
  expect(stored).toEqual({
    ...issued,
    resultStatusPublishers: issuers.flatMap(({ issuer, snapshot }) =>
      snapshot && !(blockBeforeIssue && issuer === blocked)
        ? [{ issuer, statusList: snapshot.status_list, version: snapshot.version }]
        : [],
    ),
  });
  const request = omitPublisherPins ? issued : stored;
  const events: TraceEventInput[] = [];
  const memory = new GateMemory();
  const saveDerivationState = vi.fn();
  const inbound = new InboundGate({
    identity: { actor: owner, party: owner },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: () => {},
    memory,
    gate: {
      ...gate,
      resolver: omitResolver ? undefined : resolver,
      derivedRequests: { [nonce]: request },
      saveDerivationState,
      reliance: {
        id: "urn:reliance:result",
        rules: [...metadataKinds, rule.output].map((claimType) => ({
          id: `urn:reliance:${claimType}`,
          claimType,
          methods: ["derived", "recorded-by-authority"],
          maxAgeDays: 1,
          text: "Result proof test policy.",
        })),
      },
      sink: { agent: owner, emit: (event) => events.push(event) },
    },
    agreementTerms: () => undefined,
  });
  const opts = { task: "urn:proof:task", purpose };
  for (const { issuer: publisher, publicKey, signingKey } of issuers) {
    if (blockBeforeIssue && publisher === blocked) continue;
    const snapshots = issuers.flatMap(({ issuer: source, snapshot }) =>
      snapshot &&
      (source === publisher ||
        (conflictingPublisher && publisher === issuer && source === alternateIssuer))
        ? [snapshot]
        : [],
    );
    for (const [claimType, value] of [
      [
        "proof.issuer-key",
        {
          method,
          publicKey,
          verificationMethod: resultVerificationMethod(publisher),
          statusLists: snapshots.map(({ status_list }) => status_list),
        },
      ],
      ...snapshots.map((status) => ["proof.status", { method, ...status }] as const),
    ] as const) {
      if (publisher === omittedPublisher && claimType === omittedClaim) continue;
      const jws = await signClaim(signingKey, {
        id: `${publisher}:${claimType}${"status_list" in value ? `:${value.status_list}` : ""}`,
        subject: publisher,
        issuer: publisher,
        claimType,
        value,
        method: "recorded-by-authority",
        asOf: at,
      });
      expect(await inbound.admitStatements([{ jws }], { ...opts, policyMetadata: true })).toEqual({
        admitted: 1,
        refused: 0,
      });
    }
  }
  if (block && !blockBeforeIssue) ownList.push(block);
  const statement: JsonObject = {
    id: "urn:proof:result",
    subject,
    issuer: holder,
    claimType: rule.output,
    value: true,
    method: "derived",
    asOf: at,
    derivation: {
      rule: rule.id,
      ruleDigest,
      assurance: "attested",
      deriver: holder,
      at,
      outputDigest: digestOf(true),
      proofBinds: [...binds],
      proof: {
        method,
        nonce,
        presentation: {
          version: 5,
          query: request.query,
          rows: [],
          challenge: nonce,
          issuer_slots: [slot],
          proof: [0],
        },
      },
    },
  };
  const jws = await signClaim(holderKey, statement);
  const admission = inbound.admitStatements([{ jws, format: "derivation+jws" }], {
    ...opts,
    subject,
  });
  if (duringVerification) {
    await Promise.race([
      entered.promise,
      admission.then(() => {
        throw new Error("Admission ended before result verification was pending");
      }),
    ]);
    ownList.push({ party: alternateIssuer, tasks: [], block: true });
    resume.resolve();
  }
  expect(await admission).toEqual(
    accepted ? { admitted: 1, refused: 0 } : { admitted: 0, refused: 1 },
  );
  expect(memory.facts.has(String(statement.id))).toBe(accepted);
  expect(verify).toHaveBeenCalledTimes(accepted || duringVerification ? 1 : 0);
  expect(saveDerivationState).toHaveBeenCalledTimes(accepted ? 1 : 0);
  expect(request.consumed).toBe(accepted);
  if (accepted) expect(verify.mock.calls[0]?.[0].policy).toEqual(policy);
  else if (omitResolver)
    expect(events).toContainEqual(
      expect.objectContaining({
        check: "source",
        verdict: "fail",
        reason: "source-not-authoritative",
        rule: expect.objectContaining({ id: "DER-18" }),
        caption: expect.stringContaining("own-list resolver is unavailable"),
      }),
    );
  else if (blocked || duringVerification) {
    expect(events).toContainEqual(blockedSource(blocked ?? alternateIssuer, "DER-18"));
    expect(events).not.toContainEqual(
      expect.objectContaining({
        verdict: "fail",
        rule: expect.objectContaining({ id: "DER-key-binding" }),
      }),
    );
  } else
    expect(events).toContainEqual(
      expect.objectContaining({
        check: "source",
        verdict: "fail",
        reason: "source-not-accepted",
        rule: expect.objectContaining({ id: "DER-key-binding" }),
        caption: expect.stringContaining("status snapshot"),
      }),
    );
});

it("checks an issuer named in the signed input references before verification", async () => {
  const result = await proofCheck({
    blocked: issuer,
    assurance: "proved",
    issuerNamedBy: "statement",
  });
  expect(result.accepted).toBe(false);
  expect(result.request.consumed).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
  expect(result.events).toContainEqual(blockedSource(issuer));
});

it("vetoes an authenticated actor attester when its pinned party is blocked", async () => {
  expect((await proofCheck({ actor: true })).accepted).toBe(true);
  const result = await proofCheck({ blocked: representedParty, actor: true });
  expect(result.accepted).toBe(false);
  expect(result.events).toContainEqual(blockedSource(representedParty));
  expect(result.request.consumed).toBe(false);
  expect(result.verify).not.toHaveBeenCalled();
});

it("vetoes a signed attestation without a proof when the actor's pinned party is blocked", async () => {
  expect((await proofCheck({ actor: true, withProof: false })).accepted).toBe(true);
  const result = await proofCheck({ blocked: representedParty, actor: true, withProof: false });
  expect(result.accepted).toBe(false);
  expect(result.events).toContainEqual(blockedSource(representedParty));
});

it.each([
  holder,
  representedParty,
])("admits a proof with independent rule, issuer and subject bindings despite a block on %s", async (blocked) => {
  expect((await proofCheck({ assurance: "proved", actor: true })).accepted).toBe(true);
  const result = await proofCheck({ blocked, assurance: "proved", actor: true });
  expect(result.accepted).toBe(true);
  expect(result.request.consumed).toBe(true);
  expect(result.verify).toHaveBeenCalledOnce();
});
