// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { Json, JsonObject } from "../src/core/types.js";
import { type FixedJointSession, verifierRegistry } from "../src/derive/verifiers.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { GateContext } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { JointParty, jointPayloadSchema } from "../src/mechanisms/joint.js";
import {
  buildAttestation,
  JOINT_INPUT_ATTESTATION,
  jointInputFailure,
} from "../src/mechanisms/joint-attestation.js";
import { jointLogView } from "../src/mechanisms/joint-privacy.js";
import { signCompact } from "../src/mechanisms/jws.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext } from "../src/runtime/operations.js";
import { Cast, craftSigned, mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { FileStateStore, MemoryStateStore } from "../src/store/state.js";
import { messageSubject } from "../src/trace/gate-subject.js";
import type { TraceEventInput } from "../src/trace/types.js";
import { ToyJointProtocol } from "./doubles/joint.js";
import {
  completeness,
  gateFixture,
  item,
  jointFacts,
  jointFixture,
  now,
  required,
  subject,
} from "./helpers/joint.js";

it("accepts a joint record only after every roster signature, contribution and outcome checks", async () => {
  const f = await gateFixture();
  expect((await f.admit()).admitted).toBe(1);
  expect(f.events.some((e) => e.rule?.id === "DER-14" && e.verdict === "pass")).toBe(true);
});
it.each([
  "missing",
  "unsigned",
  "off-roster-key",
  "digest",
  "minimum",
  "changed-outcome",
  "missing-partial",
  "bad-partial",
])("refuses %s joint evidence at the real source gate", async (attack) => {
  const f = await gateFixture(),
    joint = (f.statement.derivation as JsonObject).joint as JsonObject,
    contributions = joint.contributions as JsonObject[];
  if (attack === "missing") contributions.pop();
  if (attack === "unsigned") delete required(contributions[0]).signature;
  if (attack === "off-roster-key") {
    const c = required(contributions[0]),
      { signature, ...payload } = c;
    const outsider = await testKey("joint/off-roster");
    c.signature = await signCompact(outsider, "awp-toy-contribution+jws", payload);
  }
  if (attack === "digest") (joint.session as JsonObject).ruleDigest = "other";
  if (attack === "minimum")
    required(
      (f.gate.acceptedJoint as unknown as { minimumContributors: number }[])[0],
    ).minimumContributors = 4;
  if (attack === "changed-outcome")
    ((joint.outcome as JsonObject).evidence as JsonObject).session = "other";
  if (attack === "bad-partial") {
    const { loadSigningKey } = await import("../src/mechanisms/jws.js");
    const p = required(
      ((joint.outcome as JsonObject).evidence as JsonObject).partials as JsonObject[],
    )[0];
    if (!p) throw new Error("Missing partial");
    p.count = Number(p.count) + 1;
    const { signature, ...payload } = p;
    const key = await loadSigningKey(
      required(f.keys[0]).secretKeys.signing as import("jose").JWK,
      "EdDSA",
    );
    p.signature = await signCompact(key, "awp-toy-partial+jws", payload);
  }
  if (attack === "missing-partial")
    (((joint.outcome as JsonObject).evidence as JsonObject).partials as JsonObject[]).pop();
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events.findLast((e) => e.kind === "decision")?.reason).toBe("derivation-not-verified");
});
it("produces verifiable nonnumeric below-minimum and too-few outcomes, and never treats a missing roster input as a smaller total", async () => {
  for (const [n, count, type] of [
    [3, 1, "below-minimum-group"],
    [2, 10, "too-few-contributors"],
  ] as const) {
    const f = await jointFixture(n, count);
    expect(f.outcome.type).toBe(type);
    expect(f.outcome).not.toHaveProperty("count");
    expect(f.outcome).not.toHaveProperty("sum");
    expect(
      (
        await f.protocol.verifyOutcome({
          session: f.made.session,
          outcome: f.outcome,
          contributions: f.contributions,
        })
      ).ok,
    ).toBe(true);
  }
  const f = await jointFixture();
  const contributions = f.contributions.slice(1),
    outcome = await f.protocol.finish({
      session: f.made.session,
      contributions,
      partials: f.partials,
    });
  expect(
    await f.protocol.verifyOutcome({ session: f.made.session, contributions, outcome }),
  ).toMatchObject({ ok: false, partyAtFault: f.parties[0] });
});
it("resumes durable holder state with signed attestations after restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "joint-restart-"));
  let store = new FileStateStore(join(directory, "joint.json"));
  let runtimeStore = new FileStateStore(join(directory, "runtime.json"));
  try {
    const f = await jointFixture(),
      party = required(f.parties[0]),
      purpose = "urn:purpose:test",
      at = new Date("2026-11-13T09:00:00.000Z");
    const cast = new Cast(() => at);
    const actor = await cast.add(
      { name: "holder", actor: "urn:holder:actor", party },
      mandateOf("joint", [], []),
      [],
    );
    const source = actor.ownerKey;
    const peers = await Promise.all(
      f.parties
        .slice(1)
        .map((member, index) =>
          cast.add(
            { name: `holder-${index}`, actor: `${member}:actor`, party: member },
            mandateOf("joint", [], []),
            [],
          ),
        ),
    );
    for (const peer of peers) cast.introduce("holder", peer.identity.name);
    cast.rule("holder", {
      id: "urn:rule:data",
      version: "1",
      source: party,
      claimTypes: ["joint.count", "joint.sum", JOINT_INPUT_ATTESTATION],
      subjects: [subject],
    });
    for (const member of f.parties.slice(1))
      cast.rule("holder", {
        id: `${member}:attestation-source`,
        version: "1",
        source: member,
        claimTypes: [JOINT_INPUT_ATTESTATION],
        subjects: [subject],
      });
    const gates: GateContext = {
      acceptedJoint: [
        {
          rule: "urn:rule:joint",
          method: f.protocol.method,
          purposes: [purpose],
          minimumContributors: 3,
          item,
        },
      ],
      taskId: "urn:task",
      purposes: { [purpose]: ["joint.count", "joint.sum"] },
      reliance: {
        id: "urn:reliance",
        rules: ["joint.count", "joint.sum"].map((claimType) => ({
          id: `urn:r:${claimType}`,
          claimType,
          methods: ["recorded-by-authority"],
          maxAgeDays: 1,
          text: "Test data.",
        })),
      },
    };
    const held = cast.trust.get("holder")!;
    // The holder signs its input attestations with a pin that states a current window (ID-4).
    const trust = await TrustStore.load({
      ...held,
      keys: held.keys.map((key) =>
        key.kid === source.kid ? { ...key, validFrom: "2020-01-01T00:00:00Z" } : key,
      ),
    });
    const ledger = new (await import("../src/store/ledger.js")).MemoryLedger();
    const makeRuntime = async () =>
      AgentRuntime.create({
        identity: actor.identity,
        actorKeys: [actor.actorKey],
        sourceKey: source,
        trust,
        mandateJws: actor.mandateJws,
        representationJws: actor.representationJws,
        accepted: [(await import("../src/profile/configurations.js")).CONFIG_ED25519],
        handlers: [],
        store: runtimeStore,
        ledger,
        now: () => at,
        gates,
      });
    let runtime = await makeRuntime();
    const inputs = ["count", "sum"].map((k) => `urn:input:${k}`);
    await runtime.admitStatements(
      await Promise.all(
        inputs.map(async (id, i) => ({
          jws: await signClaim(source, {
            id,
            issuer: party,
            subject,
            claimType: i ? "joint.sum" : "joint.count",
            value: i ? 500 : 5,
            method: "recorded-by-authority",
            asOf: at.toISOString(),
            terms: {
              policy: {
                id: "urn:terms",
                permissions: [
                  { type: "permission", action: "use" },
                  { type: "permission", action: "distribute" },
                ],
              },
            },
          }),
        })),
      ),
      { task: "urn:task", purpose },
    );
    const fixed: FixedJointSession = {
      method: f.protocol.method,
      rule: "urn:rule:joint",
      session: f.made.session,
      ruleDigest: f.made.ruleDigest,
      purpose,
      assurances: ["joint"],
      question: { rule: "urn:rule:joint", receiver: "urn:requester", purpose, subject, item },
    };
    const make = () =>
      new JointParty({
        party,
        requester: "urn:requester",
        protocol: f.protocol,
        secretKeys: required(f.keys[0]).secretKeys,
        fixed,
        runtime: () => runtime,
        store,
        inputs,
        purpose,
        recipient: "urn:requester",
      });
    const ctx = { peer: { party: "urn:requester" }, record: () => {} } as unknown as HandlerContext;
    let holder = make();
    const open = {
      sessionId: required(f.made.session.sessionId),
      session: f.made.session,
      ruleDigest: f.made.ruleDigest,
    };
    // A signed question is required, and an altered or malformed one is refused (60-25, 60-28).
    expect(await holder.receive(ctx, "urn:op:joint:open", open)).toEqual({
      ok: false,
      reason: "rule-not-accepted",
    });
    for (const altered of [
      { ...fixed.question, rule: "urn:wrong-rule" },
      { ...fixed.question, receiver: "urn:wrong-receiver" },
      "malformed question",
      [fixed.question],
    ])
      expect(
        await holder.receive(ctx, "urn:op:joint:open", { ...open, question: altered }),
      ).toEqual({ ok: false, reason: "rule-not-accepted" });
    expect(
      await holder.receive(ctx, "urn:op:joint:open", { ...open, question: fixed.question }),
    ).toEqual({ ok: true });
    const contributed = await holder.contribute();
    expect(contributed.ok).toBe(true);
    for (const [offset, peer] of peers.entries()) {
      const i = offset + 1;
      const contribution = required(f.all[i]).contribution;
      const attestation = required(
        buildAttestation(
          jointFacts(required(f.parties[i])).map(({ currency: _, ...fact }) => fact),
          fixed,
          contribution,
          undefined,
          ["recorded-by-authority"],
        ),
      );
      expect(
        await holder.receive({ ...ctx, peer: { party: f.parties[i] } }, "urn:op:joint:contribute", {
          sessionId: required(f.made.session.sessionId),
          contribution,
          share: required(required(f.all[i]).shares[party]),
          attestation: await signClaim(peer.ownerKey, {
            id: `urn:attestation:${i}`,
            ...attestation,
          }),
        }),
      ).toMatchObject({ ok: true });
    }
    store.close();
    runtimeStore.close();
    store = new FileStateStore(join(directory, "joint.json"));
    runtimeStore = new FileStateStore(join(directory, "runtime.json"));
    runtime = await makeRuntime();
    holder = make();
    expect(runtime.admittedStatements()).toHaveLength(2);
    expect(await holder.partial()).toMatchObject({ ok: true });
    expect(store.load().domain.joint).toHaveProperty("own");
  } finally {
    store.close();
    runtimeStore.close();
    rmSync(directory, { recursive: true });
  }
});

it("claims the joint outcome while verification is in flight and admits exactly one copy", async () => {
  const f = await gateFixture();
  const verify = f.protocol.verifyOutcome.bind(f.protocol);
  f.protocol.verifyOutcome = async (input) => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    return verify(input);
  };
  const results = await Promise.all([f.admit(), f.admit()]);
  expect(results.map((r) => r.admitted).sort()).toEqual([0, 1]);
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events.some((e) => e.reason === "replay-conflict")).toBe(true);
});

it("requires the complete signed question even without a suite label", () => {
  const opening = { sessionId: "urn:session:test", session: {}, ruleDigest: "digest" };
  expect(jointPayloadSchema.safeParse(opening).success).toBe(false);
  expect(
    jointPayloadSchema.safeParse({
      ...opening,
      question: {
        rule: "urn:rule:joint",
        receiver: "urn:receiver",
        purpose: "urn:purpose:test",
        subject: "urn:subject",
        item: "joint.sum",
      },
    }).success,
  ).toBe(true);
});
it("requires attestations in a joint outcome message", () => {
  expect(
    jointPayloadSchema.safeParse({
      sessionId: "urn:session:test",
      outcome: { type: "release", sum: 3, evidence: {} },
      contributions: [],
    }).success,
  ).toBe(false);
});

async function openingFixture() {
  const f = await gateFixture();
  const party = required(f.parties[0]);
  const fixed = f.fixed;
  const records: JsonObject[] = [];
  const facts = jointFacts(party);
  const local = {
    entry: f.gate.acceptedJoint?.[0],
    facts,
    stopped: false,
    order: ["recorded-by-authority"] as string[],
  };
  const release = vi.fn(() => true);
  const sign = vi.fn(async (statement: JsonObject) =>
    signClaim(required(f.holderKeys[0]), { id: "urn:attestation:local", ...statement }),
  );
  const make = (binding = fixed, store = new MemoryStateStore(), localParty = party) =>
    new JointParty({
      fixed: binding,
      party: localParty,
      requester: "urn:receiver",
      recipient: "urn:receiver",
      purpose: binding.purpose,
      protocol: f.protocol,
      secretKeys: required(f.keys[0]).secretKeys,
      store,
      inputs: localParty === party ? facts.map((f) => f.id) : [],
      runtime: () =>
        ({
          acceptedJointPolicy: () => local.entry,
          admittedStatements: () => local.facts,
          jointInputFailure: (
            facts: unknown[],
            question: Parameters<typeof jointInputFailure>[1],
          ) => jointInputFailure(facts, question, now),
          jointMethodOrder: () => local.order,
          jointCompleteness: () => undefined,
          signJointInputAttestation: sign,
          derivationRelease: release,
          derivationStopped: () => local.stopped,
          verifyInputAttestations: f.inbound.checkInputAttestations.bind(f.inbound),
          queueInputAttestations: f.inbound.checkInputAttestations.bind(f.inbound),
        }) as unknown as AgentRuntime,
    });
  const from = (sender: string) =>
    ({
      peer: { party: sender },
      record: (entry: JsonObject) => records.push(entry),
    }) as unknown as HandlerContext;
  const message = {
    sessionId: fixed.session.sessionId!,
    session: fixed.session,
    ruleDigest: fixed.ruleDigest,
    question: fixed.question,
  };
  const receive = (holder: JointParty, opening: JsonObject = message) =>
    holder.receive(from(fixed.question.receiver), "urn:op:joint:open", opening);
  return { ...f, records, local, make, message, receive, party, from, release, sign };
}

it("refuses to finish when durable state lacks one holder attestation", async () => {
  const f = await openingFixture();
  const store = new MemoryStateStore();
  const holder = f.make(f.fixed, store);
  const snapshot = store.load();
  snapshot.domain.joint = {
    fixedDigest: digestOf(f.fixed),
    opened: true,
    contributions: Object.fromEntries(f.contributions.map((c) => [String(c.party), c])),
    shares: {},
    attestations: Object.fromEntries(
      f.attestations.slice(1).map((token, i) => [required(f.parties[i + 1]), token]),
    ),
    partials: Object.fromEntries(f.partials.map((p) => [String(p.party), p])),
  };
  store.save(snapshot);
  const finish = vi.spyOn(f.protocol, "finish");
  expect(await holder.finish()).toEqual({ ok: false, reason: "derivation-not-verified" });
  expect(finish).not.toHaveBeenCalled();
  expect(f.release).toHaveBeenCalledWith(
    expect.objectContaining({
      way: "joint outcome",
      evidenceOk: false,
      partyAtFault: f.parties[0],
    }),
    undefined,
  );
});

it("refuses to record an outcome without its holder attestations", async () => {
  const f = await openingFixture();
  const holder = f.make();
  expect(await f.receive(holder)).toEqual({ ok: true });
  const sender = f.from(required(f.parties[1]));
  expect(
    await holder.receive(sender, "urn:op:joint:outcome", { ...f.outcomeMessage, attestations: [] }),
  ).toEqual({ ok: false, reason: "derivation-not-verified" });
  expect(f.release).toHaveBeenCalledWith(
    expect.objectContaining({ way: "joint outcome", evidenceOk: false }),
    undefined,
  );
  expect(await holder.receive(sender, "urn:op:joint:outcome", f.outcomeMessage)).toEqual({
    ok: true,
  });
});

it("records only the first verified outcome when different senders race", async () => {
  const f = await openingFixture();
  const holder = f.make();
  expect(await f.receive(holder)).toEqual({ ok: true });
  const sender1 = required(f.parties[1]);
  const sender2 = required(f.parties[2]);
  const checks = vi.spyOn(f.protocol, "verifyOutcome");
  const results = await Promise.all([
    holder.receive(f.from(sender1), "urn:op:joint:outcome", f.outcomeMessage),
    holder.receive(f.from(sender2), "urn:op:joint:outcome", f.outcomeMessage),
  ]);
  expect(results).toContainEqual({ ok: true });
  expect(results).toContainEqual({ ok: false, reason: "replay-conflict" });
  expect(checks).toHaveBeenCalledTimes(2);
  expect(f.records.filter(({ operation }) => operation === "urn:op:joint:outcome")).toEqual([
    expect.objectContaining({ sender: results[0].ok ? sender1 : sender2 }),
  ]);
});

it.each([
  "rule",
  "purpose",
  "receiver",
  "item",
  "subject",
])("refuses an opening with a different %s and records the failed check privately", async (key) => {
  const f = await openingFixture();
  expect(
    await f.receive(f.make(), {
      ...f.message,
      question: { ...f.fixed.question, [key]: "urn:wrong" },
    }),
  ).toEqual({ ok: false, reason: "rule-not-accepted" });
  expect(f.records.at(-1)).toMatchObject({ failedTest: key, reason: "rule-not-accepted" });
});

it.each([
  "none",
  "string",
  "array",
  "extra key",
  "missing field",
])("refuses an opening with %s for the question", async (attack) => {
  const f = await openingFixture();
  const { question, ...base } = f.message;
  const changed: Record<string, JsonObject["question"]> = {
    string: "not a question",
    array: [question],
    "extra key": { ...question, extra: true },
    "missing field": { rule: question.rule },
  };
  expect(
    await f.receive(f.make(), attack === "none" ? base : { ...base, question: changed[attack]! }),
  ).toEqual({ ok: false, reason: "rule-not-accepted" });
  expect(f.records.at(-1)).toHaveProperty("failedTest", "question");
});

it("requires local holder policy and an explicit exception for a receiver other than the requester", async () => {
  const f = await openingFixture();
  const entry = required(f.local.entry);
  f.local.entry = undefined;
  expect(await f.receive(f.make())).toEqual({ ok: false, reason: "rule-not-accepted" });
  expect(f.records.at(-1)).toHaveProperty("failedTest", "acceptedJoint");
  const question = { ...f.fixed.question, receiver: "urn:allowed-third-party" };
  const holder = f.make({ ...f.fixed, question });
  f.local.entry = entry;
  expect(await f.receive(holder, { ...f.message, question })).toEqual({
    ok: false,
    reason: "rule-not-accepted",
  });
  f.local.entry = { ...entry, receivers: [question.receiver] };
  expect(await f.receive(holder, { ...f.message, question })).toEqual({ ok: true });
});

it.each([
  { receiver: "urn:allowed-third-party" },
  { notBefore: "2026-11-13T08:00:00.000Z" },
])("refuses a policy-acceptable opening that changes the fixed question with %j", async (change) => {
  const f = await openingFixture();
  const question = { ...f.fixed.question, ...change };
  f.local.entry = {
    ...required(f.local.entry),
    receivers: [f.fixed.question.receiver, question.receiver],
  };
  expect(await f.receive(f.make({ ...f.fixed, question }), { ...f.message, question })).toEqual({
    ok: true,
  });
  expect(await f.receive(f.make(), { ...f.message, question })).toEqual({
    ok: false,
    reason: "rule-not-accepted",
  });
  expect(f.records.at(-1)).toHaveProperty("failedTest", "question");
});

it("refuses facts about another subject and rechecks facts swapped after admission", async () => {
  const f = await openingFixture();
  const correct = f.local.facts;
  f.local.facts = correct.map((fact) => ({ ...fact, subject: "urn:subject:other" }));
  const holder = f.make();
  expect(await f.receive(holder)).toEqual({ ok: false, reason: "rule-not-accepted" });
  expect(f.records.at(-1)).toHaveProperty("failedTest", "subject");
  const swapped = f.local.facts;
  f.local.facts = correct;
  expect(await f.receive(holder)).toEqual({ ok: true });
  f.local.facts = swapped;
  await expect(holder.contribute()).rejects.toThrow("joint inputs are unavailable or invalid");
});

it("requires observations at or after the fixed floor", async () => {
  const f = await openingFixture();
  const question = { ...f.fixed.question, notBefore: "2026-11-14T09:00:00.000Z" };
  expect(await f.receive(f.make({ ...f.fixed, question }), { ...f.message, question })).toEqual({
    ok: false,
    reason: "rule-not-accepted",
  });
  expect(f.records.at(-1)).toHaveProperty("failedTest", "notBefore");
});

it("admits the fixed question for a compute-only party with no inputs", async () => {
  const f = await openingFixture();
  const party = required(f.parties.at(-1));
  const roster = (f.fixed.session.roster as JsonObject[]).map((member) =>
    member.party === party ? { ...member, computeOnly: true } : member,
  );
  const holder = f.make({ ...f.fixed, session: { ...f.fixed.session, roster } }, undefined, party);
  const message = { ...f.message, session: { ...f.fixed.session, roster } };
  expect(
    await f.receive(holder, {
      ...message,
      question: { ...f.fixed.question, rule: "urn:rule:wrong" },
    }),
  ).toEqual({ ok: false, reason: "rule-not-accepted" });
  expect(await f.receive(holder, message)).toEqual({ ok: true });
});

it.each([
  ["before the contribution", false],
  ["as the contribution is made", false],
  ["as the attestation is signed", false],
  ["as the contribution is made", true],
])("saves and gives back no contribution for a stop %s (compute-only: %s, sst-ans.58)", async (when, computeOnly) => {
  const f = await openingFixture();
  const party = computeOnly ? required(f.parties.at(-1)) : undefined;
  const roster = (f.fixed.session.roster as JsonObject[]).map((member) =>
    member.party === party ? { ...member, computeOnly: true } : member,
  );
  const session = { ...f.fixed.session, roster };
  const store = new MemoryStateStore();
  const holder = f.make({ ...f.fixed, session }, store, party);
  expect(await f.receive(holder, { ...f.message, session })).toEqual({ ok: true });
  // The stop arrives once the value exists, before the holder goes on with it.
  const stop = <T>(value: T): T => {
    f.local.stopped = true;
    return value;
  };
  const { protocol } = holder.options;
  const contribute = protocol.contribute.bind(protocol);
  const made = vi.spyOn(protocol, "contribute").mockImplementation(async (input) => {
    const result = await contribute(input);
    return when === "as the contribution is made" ? stop(result) : result;
  });
  const sign = f.sign.getMockImplementation() ?? (async () => "");
  if (when === "as the attestation is signed")
    f.sign.mockImplementation(async (statement) => stop(await sign(statement)));
  if (when === "before the contribution") stop(undefined);
  try {
    expect(await holder.contribute()).toEqual({ ok: false, reason: "stopped-by-principal" });
    expect(made).toHaveBeenCalledTimes(when === "before the contribution" ? 0 : 1);
  } finally {
    made.mockRestore();
  }
  expect(store.load().domain.joint).toMatchObject({ contributions: {}, attestations: {} });
  expect(store.load().domain.joint).not.toHaveProperty("own");
});

it("rejects a second opening under the same session ID with a changed question", async () => {
  const f = await openingFixture();
  const store = new MemoryStateStore();
  const holder = f.make(f.fixed, store);
  expect(await f.receive(holder)).toEqual({ ok: true });
  const question = { ...f.fixed.question, subject: "urn:another" };
  expect(await f.receive(holder, { ...f.message, question })).toEqual({
    ok: false,
    reason: "replay-conflict",
  });
  await expect(
    f.receive(f.make({ ...f.fixed, question }, store), { ...f.message, question }),
  ).rejects.toThrow("replay-conflict");
});

it.each([
  "other question",
  "no question",
  "other subject",
  "session as subject",
])("refuses a valid joint computation presented with %s", async (attack) => {
  const f = await gateFixture();
  const record = (f.statement.derivation as JsonObject).joint as JsonObject;
  if (attack === "other question") record.question = { ...f.fixed.question, subject: "urn:wrong" };
  if (attack === "no question") delete record.question;
  if (attack === "other subject") f.statement.subject = "urn:wrong";
  if (attack === "session as subject") f.statement.subject = f.fixed.session.sessionId!;
  expect((await f.admit()).admitted).toBe(0);
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-14d" }),
      verdict: "fail",
      reason: "derivation-not-verified",
    }),
  );
});

it("refuses a verified total at a holder other than the question's receiver", async () => {
  const f = await gateFixture({ localParty: "urn:party:0" });
  expect(await f.admit()).toEqual({ admitted: 0, refused: 1 });
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-14d" }),
      verdict: "fail",
      reason: "derivation-not-verified",
    }),
  );
});

it.each([
  { localParty: "urn:receiver", accepted: true },
  { localParty: "urn:party:0", accepted: false },
])("admits the joint outcome evidence for its fixed receiver only ($localParty)", async ({
  localParty,
  accepted,
}) => {
  const f = await gateFixture({ localParty });
  const jws = await signClaim(f.key, {
    id: "urn:outcome",
    issuer: "urn:computer",
    subject: "urn:computer",
    claimType: "joint.message",
    method: "recorded-by-authority",
    asOf: now,
    value: f.outcomeMessage,
  });
  const passed = await f.inbound.claimChecks(
    messageSubject(digestOf(jws), "message-object"),
    { role: "credential", format: "derivation+jws", value: jws },
    undefined,
    { task: "urn:task", purpose: f.fixed.purpose },
    "source",
    new Map(),
  );
  expect(passed).toBe(accepted);
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-14" }),
      verdict: accepted ? "pass" : "fail",
      reason: accepted ? "source-accepted" : "derivation-not-verified",
      caption: expect.stringContaining(
        accepted ? "before core admission" : "names a different receiver",
      ),
    }),
  );
});

async function jointSender(options: { legacy?: boolean; requireCompleteness?: boolean } = {}) {
  const f = await gateFixture({ requireCompleteness: options.requireCompleteness });
  const clock = () => new Date(now);
  const cast = new Cast(clock);
  const operation = { id: "urn:op:joint:outcome", version: "0.1" };
  const sender = await cast.add(
    { name: "computer", actor: "urn:computer:agent", party: "urn:computer" },
    mandateOf("computer", [
      permit("use", operation.id, [f.fixed.purpose]),
      permit("distribute", operation.id, [f.fixed.purpose]),
    ]),
    [operation.id],
  );
  const peerKeys = await Promise.all(
    [f.fixed.question.receiver, required(f.parties[0])].map(async (party) => {
      const { kid, alg, publicJwk } = await testKey(`actor/${party}`);
      return { role: "actor", subject: `${party}:agent`, party, kid, alg, publicJwk };
    }),
  );
  const trust = await TrustStore.load({
    ...sender.trust,
    keys: [
      ...sender.trust.keys,
      ...f.trust.data.keys.filter(({ role }) => role === "party"),
      ...peerKeys,
    ],
    sourceAuthority: f.trust.data.sourceAuthority,
  });
  const store = new MemoryStateStore();
  if (options.legacy) {
    const { question, ...legacy } = f.fixed;
    const snapshot = store.load();
    // Restore the legacy session in a snapshot bound to the sender.
    const { actor, party } = sender.identity;
    snapshot.domain._principal = { actor, ...(party ? { party } : {}) };
    snapshot.domain.fixedJointSessions = {
      [f.outcomeMessage.sessionId]: legacy as unknown as Json,
    };
    store.save(snapshot);
  }
  const runtime = await AgentRuntime.create({
    identity: sender.identity,
    actorKeys: [sender.actorKey],
    sourceKey: sender.ownerKey,
    trust,
    mandateJws: sender.mandateJws,
    representationJws: sender.representationJws,
    accepted: [CONFIG_ED25519],
    handlers: [
      {
        description: {
          ...operation,
          label: "Joint outcome",
          pattern: "invoke",
          access: "represented",
          roles: ["initiator"],
          models: [],
          effects: [],
          outcomes: [],
        },
        requiresRepresentation: true,
        intentForInvoke: (ctx) => ({
          action: "use",
          target: operation.id,
          operation: operation.id,
          purpose: f.fixed.purpose,
          recipient: ctx.peer.party,
          parameters: {},
          conversation: ctx.conversation.id,
        }),
      },
    ],
    store,
    ledger: new MemoryLedger(),
    now: clock,
    gates: { resolver: cast.ownListResolver("computer", trust), ...f.gate },
  });
  if (!options.legacy) runtime.fixJointSession(f.fixed);
  const send = async (party: string) => {
    const { statement, jws } = await runtime.protocolStatement(
      "joint.message",
      f.outcomeMessage,
      f.fixed.purpose,
    );
    return runtime.startInvocation({
      peer: { actor: `${party}:agent`, party },
      operation,
      input: { items: [String(statement.id)] },
      evidence: [{ role: "credential", format: "derivation+jws", value: jws }],
      purpose: f.fixed.purpose,
      basis: { kind: "represented" },
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    });
  };
  return { ...f, runtime, send, sender };
}

it("sends a verified outcome only to the receiver fixed in the question", async () => {
  const f = await jointSender();
  expect(await f.send(required(f.parties[0]))).toMatchObject({
    disposition: "rejected",
    reason: "derivation-not-verified",
    outbound: [],
  });
  expect(await f.send(f.fixed.question.receiver)).toMatchObject({
    disposition: "local",
    outbound: [expect.any(Object)],
  });
});

it("records the authenticated sender of an outcome missing a holder's attestation at intake", async () => {
  const f = await jointSender();
  const receiver = f.fixed.question.receiver;
  const sent = required((await f.send(receiver)).outbound[0]);
  const { actorKey, identity, ownerKey } = f.sender;
  const badOutcome = await f.runtime.protocolStatement(
    "joint.message",
    { ...f.outcomeMessage, attestations: f.attestations.slice(1) },
    f.fixed.purpose,
  );
  const message = {
    ...sent.message,
    evidence: [
      ...(sent.message.evidence ?? []).filter(({ role }) => role !== "credential"),
      { role: "credential" as const, format: "derivation+jws", value: badOutcome.jws },
    ],
  };
  const wire = await craftSigned(f.sender, message);
  const record = vi.fn();
  const inbound = new InboundGate({
    identity: { actor: `${receiver}:agent`, party: receiver },
    trust: await TrustStore.load({
      ...f.trust.data,
      keys: [
        ...f.trust.data.keys,
        {
          role: "actor",
          subject: identity.actor,
          party: identity.party,
          kid: actorKey.kid,
          alg: actorKey.alg,
          publicJwk: actorKey.publicJwk,
        },
        {
          role: "issuer",
          subject: identity.party,
          kid: ownerKey.kid,
          alg: ownerKey.alg,
          publicJwk: ownerKey.publicJwk,
        },
      ],
    }),
    gate: f.gate,
    memory: f.memory,
    limits: DEFAULT_LIMITS,
    now: () => now,
    record,
    agreementTerms: () => undefined,
  });
  const integrity = await inbound.verifyIntegrity(wire, {}, () => false);
  if (!integrity.ok) throw new Error(integrity.detail);
  const admission = inbound.arrive(wire, undefined, integrity.message);
  admission.passIntegrity(integrity);
  await admission.source(integrity.message);
  expect(f.fixed.outcomeConsumed).not.toBe(true);
  expect(record).toHaveBeenCalledWith({
    type: "joint-message",
    operation: "urn:op:joint:outcome",
    session: f.fixed.session.sessionId,
    reason: "derivation-not-verified",
    partyAtFault: identity.party,
  });
});

it("refuses to send an outcome from a restored question-less fixed session", async () => {
  const f = await jointSender({ legacy: true });
  expect(await f.send(f.fixed.question.receiver)).toMatchObject({
    disposition: "rejected",
    reason: "derivation-not-verified",
    outbound: [],
  });
  expect(f.events).toContainEqual(
    expect.objectContaining({
      part: "outbound-gate",
      rule: expect.objectContaining({ id: "DER-23" }),
      verdict: "fail",
      reason: "derivation-not-verified",
    }),
  );
});

it("signs the available completeness references without marking the joint result partial", async () => {
  const f = await jointSender({ requireCompleteness: true });
  const joint = required((f.statement.derivation as JsonObject).joint) as JsonObject;
  const result = await f.runtime.jointResult(f.fixed.rule, joint);
  expect(result).toMatchObject({
    ok: true,
    statement: { derivation: { completeness: [] } },
  });
  expect(result.ok && result.statement).not.toHaveProperty("partial");
});

it("signs no joint result once the principal has stopped the agent (sst-ans.58)", async () => {
  const f = await jointSender({ requireCompleteness: true });
  const joint = required((f.statement.derivation as JsonObject).joint) as JsonObject;
  const runtime = f.runtime as unknown as { state: { principalControl?: unknown } };
  runtime.state.principalControl = { stopped: true, sequence: 1 };
  expect(await f.runtime.jointResult(f.fixed.rule, joint)).toEqual({
    ok: false,
    reason: "stopped-by-principal",
  });
});

it.each([
  "joint result",
  "protocol statement",
])("gives back no %s for a stop during its signature (CORE-OUT-10)", async (made) => {
  const f = await jointSender({ requireCompleteness: true });
  const joint = required((f.statement.derivation as JsonObject).joint) as JsonObject;
  const runtime = f.runtime as unknown as { state: { principalControl?: unknown } };
  const record = vi.spyOn(
    f.runtime as unknown as { record: (row: JsonObject) => unknown },
    "record",
  );
  // The stop comes after the last check before the signature, and before the signature is ready.
  const options = f.runtime["options"];
  const { sourceKey } = options;
  Object.defineProperty(options, "sourceKey", {
    get: () => {
      queueMicrotask(() => {
        runtime.state.principalControl = { stopped: true, sequence: 1 };
      });
      return sourceKey;
    },
  });
  const signed =
    made === "joint result"
      ? f.runtime.jointResult(f.fixed.rule, joint)
      : f.runtime.protocolStatement("joint.message", {}, f.fixed.purpose);
  if (made === "joint result")
    expect(await signed).toEqual({ ok: false, reason: "stopped-by-principal" });
  else await expect(signed).rejects.toMatchObject({ reason: "stopped-by-principal" });
  const rows = record.mock.calls.map(([row]) => row);
  expect(rows.map(({ type }) => type)).not.toContain("joint-derivation");
  // The attempt has its stop in the record.
  expect(
    rows.filter(({ type, gate }) => type === "gate-decision" && gate === "outbound-gate"),
  ).toMatchObject([{ outcome: "stop", reason: "stopped-by-principal" }]);
});

it.each([
  "an input attestation does not verify",
  "the protocol fails",
  "the result does not verify",
])("ends in a stop when %s after the principal stopped the agent (CORE-OUT-10)", async (when) => {
  const f = await openingFixture();
  const store = new MemoryStateStore();
  const holder = f.make(f.fixed, store);
  const snapshot = store.load();
  snapshot.domain.joint = {
    fixedDigest: digestOf(f.fixed),
    opened: true,
    contributions: Object.fromEntries(f.contributions.map((c) => [String(c.party), c])),
    shares: {},
    attestations: Object.fromEntries(
      f.attestations.map((token, i) => [required(f.parties[i]), token]),
    ),
    partials: Object.fromEntries(f.partials.map((p) => [String(p.party), p])),
  };
  store.save(snapshot);
  const { protocol } = holder.options;
  const finish = protocol.finish.bind(protocol);
  const attested = when === "an input attestation does not verify";
  if (attested) {
    const runtime = holder.options.runtime();
    holder.options.runtime = () => runtime;
    vi.spyOn(runtime, "queueInputAttestations").mockImplementation(async () => {
      f.local.stopped = true;
      return { ok: false, detail: "Fictional failure" } as never;
    });
  }
  const finishing = vi.spyOn(protocol, "finish").mockImplementation(async (input) => {
    f.local.stopped = true;
    if (when === "the protocol fails") throw new Error("Fictional protocol failure");
    return finish(input);
  });
  const verifying = vi
    .spyOn(protocol, "verifyOutcome")
    .mockResolvedValue({ ok: false, reason: "proof-invalid" } as never);
  try {
    expect(await holder.finish()).toEqual({ ok: false, reason: "stopped-by-principal" });
    expect(finishing).toHaveBeenCalledTimes(attested ? 0 : 1);
    expect(f.release).not.toHaveBeenCalledWith(
      expect.objectContaining({ way: "joint outcome" }),
      undefined,
    );
  } finally {
    finishing.mockRestore();
    verifying.mockRestore();
  }
});

it.each([
  "before",
  "during",
])("signs no input attestation for a stop %s signing (sst-ans.58)", async (when) => {
  const { runtime, fixed } = await holderRuntime(now);
  const stop = () => {
    (runtime as unknown as { state: { principalControl: unknown } }).state.principalControl = {
      stopped: true,
      sequence: 1,
    };
  };
  const statement = {
    issuer: runtime.identity.party,
    claimType: JOINT_INPUT_ATTESTATION,
    session: fixed().session.sessionId,
  } as unknown as Parameters<typeof runtime.signJointInputAttestation>[0];
  expect(await runtime.signJointInputAttestation(statement)).toEqual(expect.any(String));
  if (when === "before") stop();
  const signed = runtime.signJointInputAttestation(statement);
  stop();
  await expect(signed).rejects.toMatchObject({ reason: "stopped-by-principal" });
});

it("admits no total when the requester signs different subjects under one session ID", async () => {
  const root = new URL("..", import.meta.url).pathname;
  const { profile, scenario } = loadCase(root, "cohort-count");
  const secondOpening = required(
    scenario.script.find((step) => step.id === "open-requester-agent-to-contributor-2-agent"),
  );
  if (secondOpening.type !== "joint-send") throw new Error("Missing second opening");
  const joint = required(scenario.jointSession);
  const requester = required(scenario.parties.find((p) => p.id === "requester"));
  secondOpening.payload.question = {
    rule: joint.rule,
    receiver: requester.identity,
    purpose: joint.purpose,
    subject: "urn:another",
    item: joint.item,
    notBefore: joint.notBefore!,
  };
  scenario.stopAfter = "receive-open-requester-agent-to-contributor-2-agent";
  scenario.branches = [];
  const [split] = await runScenario(profile, scenario, {
    registry: verifierRegistry([new ToyJointProtocol()]),
    testOnly: true,
    compare: false,
  });
  const events = required(split?.trace).events;
  const openings = events.filter(
    ({ kind, agent }) =>
      kind === "message-in" && ["contributor-1-agent", "contributor-2-agent"].includes(agent),
  );
  const evidence = openings.flatMap(
    (opening) => opening.packet?.layers.evidence.raw as JsonObject[],
  );
  const values = evidence.map(({ value }) => value as JsonObject);
  expect(values).toHaveLength(2);
  expect(new Set(values.map(({ sessionId }) => sessionId)).size).toBe(1);
  expect(new Set(values.map(({ question }) => (question as JsonObject).subject)).size).toBe(2);
  expect(events).toContainEqual(
    expect.objectContaining({
      agent: "contributor-1-agent",
      verdict: "pass",
      rule: expect.objectContaining({ id: "DA-8" }),
    }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      agent: "contributor-2-agent",
      outcome: "refuse",
      reason: "rule-not-accepted",
    }),
  );
  // The engine fixes one question for every agent, so the run cannot go further than this
  // refusal. The test below runs a real split, where each holder fixed a different question.
}, 30_000);

it("admits no total from holders that fixed different subjects under one session ID", async () => {
  const other = "urn:another";
  // Every holder is an accepted source about both subjects, so only the question binding refuses.
  const f = await gateFixture({ otherSubjects: [other] });
  const p0 = required(f.parties[0]);
  const p1 = required(f.parties[1]);
  // Holder 1 fixed, and attests under, the same session with a different subject.
  const split: FixedJointSession = {
    ...f.fixed,
    question: { ...f.fixed.question, subject: other },
  };
  const splitToken = await signClaim(required(f.holderKeys[1]), {
    id: "urn:attestation:split",
    ...required(
      buildAttestation(
        jointFacts(p1).map((fact) => ({ ...fact, subject: other })),
        split,
        required(f.contributions[1]),
        undefined,
        f.methods,
      ),
    ),
  });
  const party = async (tokens: readonly string[]) => {
    const release = vi.fn(() => true);
    const holder = new JointParty({
      fixed: f.fixed,
      party: p0,
      protocol: f.protocol,
      requester: f.fixed.question.receiver,
      secretKeys: required(f.keys[0]).secretKeys,
      purpose: f.fixed.purpose,
      recipient: f.fixed.question.receiver,
      store: new MemoryStateStore(),
      inputs: jointFacts(p0).map(({ id }) => id),
      runtime: () =>
        ({
          acceptedJointPolicy: () => f.gate.acceptedJoint?.[0],
          admittedStatements: () => jointFacts(p0),
          jointInputFailure: (
            facts: unknown[],
            question: Parameters<typeof jointInputFailure>[1],
          ) => jointInputFailure(facts, question, now),
          derivationRelease: release,
          derivationStopped: () => false,
          verifyInputAttestations: f.inbound.checkInputAttestations.bind(f.inbound),
          queueInputAttestations: f.inbound.checkInputAttestations.bind(f.inbound),
        }) as unknown as AgentRuntime,
    });
    const from = (sender: string) =>
      ({ peer: { party: sender }, record: () => {} }) as unknown as HandlerContext;
    const sessionId = String(f.fixed.session.sessionId);
    await holder.receive(from(f.fixed.question.receiver), "urn:op:joint:open", {
      sessionId,
      session: f.fixed.session,
      ruleDigest: f.fixed.ruleDigest,
      question: f.fixed.question,
    });
    for (const [i, contribution] of f.contributions.entries())
      await holder.receive(from(String(contribution.party)), "urn:op:joint:contribute", {
        sessionId,
        contribution,
        ...(required(f.all[i]).shares[p0] ? { share: required(f.all[i]).shares[p0] } : {}),
        attestation: required(tokens[i]),
      });
    return { holder, release };
  };
  // With one question every party makes its partial, so a total could follow from here.
  const agreed = await party(f.attestations);
  expect(await agreed.holder.partial()).toMatchObject({ ok: true });
  const tokens = f.attestations.map((token, i) => (i === 1 ? splitToken : token));
  const divided = await party(tokens);
  expect(await divided.holder.partial()).toEqual({ ok: false, reason: "derivation-not-verified" });
  expect(divided.release).toHaveBeenCalledWith(
    expect.objectContaining({ evidenceOk: false, way: "joint partial", partyAtFault: p1 }),
    undefined,
  );
  // A finisher that went on anyway gets no total admitted: the receiver checks every
  // attestation against the question it fixed.
  ((f.statement.derivation as JsonObject).joint as JsonObject).attestations = tokens;
  expect(await f.admit()).toEqual({ admitted: 0, refused: 1 });
  expect(f.events).toContainEqual(
    expect.objectContaining({
      rule: expect.objectContaining({ id: "DER-14" }),
      verdict: "fail",
      caption: "Input attestation did not verify.",
    }),
  );
});

it("refuses to commit inputs with different currencies at a single holder", async () => {
  const f = await openingFixture();
  const holder = f.make();
  expect(await f.receive(holder)).toEqual({ ok: true });
  f.local.facts = f.local.facts.map((fact, i) => (i === 1 ? { ...fact, currency: "EUR" } : fact));
  await expect(holder.contribute()).rejects.toThrow("joint inputs are unavailable or invalid");
});

// 60-28c: a real holder runtime whose clock the test moves.
async function holderRuntime(start: string) {
  const f = await jointFixture();
  const party = required(f.parties[0]);
  const purpose = "urn:purpose:test";
  const clock = { at: new Date(start) };
  const events: TraceEventInput[] = [];
  const cast = new Cast(() => clock.at);
  const actor = await cast.add(
    { name: "holder", actor: "urn:holder:actor", party },
    mandateOf("joint", [], []),
    [],
  );
  cast.rule("holder", {
    id: "urn:rule:data",
    version: "1",
    source: party,
    claimTypes: ["joint.count", "joint.sum", completeness],
    subjects: [subject, "urn:subject:other"],
  });
  const gates: GateContext = {
    taskId: "urn:task",
    purposes: { [purpose]: ["joint.count", "joint.sum", completeness] },
    reliance: {
      id: "urn:reliance",
      rules: [
        ...["joint.count", "joint.sum"].map((claimType) => ({
          id: `urn:r:${claimType}`,
          claimType,
          methods: ["recorded-by-authority"],
          maxAgeDays: 400,
          text: "Test data.",
        })),
        {
          id: "urn:r:complete",
          claimType: completeness,
          methods: ["recorded-by-authority"],
          maxAgeDays: 31,
          text: "Test completeness statement.",
        },
      ],
    },
    sink: { agent: "holder", emit: (e) => events.push(e) },
  };
  const runtime = await AgentRuntime.create({
    identity: actor.identity,
    actorKeys: [actor.actorKey],
    sourceKey: actor.ownerKey,
    trust: await TrustStore.load(cast.trust.get("holder")),
    mandateJws: actor.mandateJws,
    representationJws: actor.representationJws,
    accepted: [CONFIG_ED25519],
    handlers: [],
    store: new MemoryStateStore(),
    ledger: new MemoryLedger(),
    now: () => clock.at,
    gates,
  });
  const terms = {
    policy: {
      id: "urn:terms",
      permissions: [
        { type: "permission", action: "use" },
        { type: "permission", action: "distribute" },
      ],
    },
  };
  const admit = async (statement: JsonObject) =>
    runtime.admitStatements(
      [
        {
          jws: await signClaim(actor.ownerKey, {
            issuer: party,
            subject,
            method: "recorded-by-authority",
            asOf: clock.at.toISOString(),
            terms,
            ...statement,
          }),
        },
      ],
      { task: "urn:task", purpose },
    );
  const fixed = (notBefore?: string): FixedJointSession => ({
    method: f.protocol.method,
    rule: "urn:rule:joint",
    session: f.made.session,
    ruleDigest: f.made.ruleDigest,
    purpose,
    assurances: ["joint"],
    question: {
      rule: "urn:rule:joint",
      receiver: "urn:requester",
      purpose,
      subject,
      item,
      ...(notBefore ? { notBefore } : {}),
    },
  });
  return { f, party, clock, runtime, admit, fixed, events };
}

const completeStatement = (id: string, extra: JsonObject = {}) => ({
  id,
  claimType: completeness,
  complete: true,
  forClaim: item,
  value: { complete: true, forClaim: item },
  ...extra,
});

it("picks the freshest qualifying completeness statement by exact observation time", async () => {
  const h = await holderRuntime(now);
  const observations = [
    ["urn:complete:older", "2026-11-12T09:00:00.000100Z"],
    ["urn:complete:newer", "2026-11-12T08:00:00.000200-01:00"],
  ] as const;
  for (const [id, asOf] of observations)
    expect((await h.admit(completeStatement(id, { asOf }))).admitted).toBe(1);
  expect(h.runtime.jointCompleteness(h.fixed(), completeness)).toMatchObject({
    id: "urn:complete:newer",
  });
  expect(
    h.runtime.jointCompleteness(h.fixed("2026-11-12T09:00:00.000300Z"), completeness),
  ).toBeUndefined();
});

it("references only a completeness statement fit under the profile, the question's floor and its expiry", async () => {
  const h = await holderRuntime("2025-01-15T09:00:00.000Z");
  expect((await h.admit(completeStatement("urn:complete:2025"))).admitted).toBe(1);
  h.clock.at = new Date(now);
  // A 2025 statement is past the 31-day profile and below the question's floor.
  expect(h.runtime.jointCompleteness(h.fixed(), completeness)).toBeUndefined();
  expect(h.runtime.jointCompleteness(h.fixed("2026-11-01T00:00:00.000Z"), completeness)).toBe(
    undefined,
  );
  // Within 31 days but below the floor: not referenced under the floor, referenced without it.
  h.clock.at = new Date("2026-10-25T09:00:00.000Z");
  expect((await h.admit(completeStatement("urn:complete:october"))).admitted).toBe(1);
  h.clock.at = new Date(now);
  expect(h.runtime.jointCompleteness(h.fixed("2026-11-01T00:00:00.000Z"), completeness)).toBe(
    undefined,
  );
  expect(h.runtime.jointCompleteness(h.fixed(), completeness)).toMatchObject({
    id: "urn:complete:october",
  });
  // An expired statement is never referenced.
  expect(
    (
      await h.admit(
        completeStatement("urn:complete:expiring", { validUntil: "2026-11-13T10:00:00.000Z" }),
      )
    ).admitted,
  ).toBe(1);
  h.clock.at = new Date("2026-11-13T11:00:00.000Z");
  expect(
    h.runtime.jointCompleteness(h.fixed("2026-11-01T00:00:00.000Z"), completeness),
  ).toBeUndefined();
  // A fresh one is referenced, with its method in the attestation.
  expect((await h.admit(completeStatement("urn:complete:fresh"))).admitted).toBe(1);
  const fresh = required(
    h.runtime.jointCompleteness(h.fixed("2026-11-01T00:00:00.000Z"), completeness),
  );
  expect(fresh).toMatchObject({ id: "urn:complete:fresh" });
  const attestation = required(
    buildAttestation(
      jointFacts(h.party, "2026-11-13T09:00:00.000Z"),
      h.fixed("2026-11-01T00:00:00.000Z"),
      required(h.f.contributions[0]),
      fresh,
      ["recorded-by-authority"],
    ),
  );
  expect(attestation.value.completeness).toEqual({
    claimType: completeness,
    method: "recorded-by-authority",
    asOf: "2026-11-13T11:00:00.000Z",
    digest: digestOf(fresh),
  });
});

it("records the stop that holds back a joint value (CORE-OUT-10)", async () => {
  const { runtime, events } = await holderRuntime(now);
  expect(runtime.derivationStopped(subject)).toBe(false);
  expect(events).toEqual([]);
  (runtime as unknown as { state: { principalControl: unknown } }).state.principalControl = {
    stopped: true,
    sequence: 1,
  };
  expect(runtime.derivationStopped(subject)).toBe(true);
  expect(events.filter(({ kind }) => kind === "decision")).toMatchObject([
    { outcome: "stop", reason: "stopped-by-principal" },
  ]);
});

it("keeps a contribution about another subject at the outbound gate (DA-8)", async () => {
  const h = await holderRuntime(now);
  for (const [name, value] of [
    ["count", 5],
    ["sum", 500],
  ] as const) {
    expect(
      (await h.admit({ id: `urn:input:${name}`, claimType: `joint.${name}`, value })).admitted,
    ).toBe(1);
    expect(
      (
        await h.admit({
          id: `urn:other:${name}`,
          claimType: `joint.${name}`,
          value,
          subject: "urn:subject:other",
        })
      ).admitted,
    ).toBe(1);
  }
  const release = (inputs: string[]) =>
    h.runtime.derivationRelease(
      {
        subject,
        purpose: h.fixed().purpose,
        recipient: "urn:requester",
        minimumGroup: 10,
        inputs,
        way: "joint contribution",
      },
      h.fixed(),
    );
  const da8 = () => h.events.filter((e) => e.rule?.id === "DA-8");
  expect(release(["urn:input:count", "urn:other:sum"])).toBe(false);
  expect(da8().at(-1)).toMatchObject({ verdict: "fail", reason: "prohibited" });
  release(["urn:input:count", "urn:input:sum"]);
  expect(da8().at(-1)).toMatchObject({ verdict: "pass" });
});

it("shows a joint result only to a view that holds its session and policy", async () => {
  const f = await openingFixture();
  const { fixed } = f;
  const result = {
    claimType: "joint.result",
    value: 500,
    derivation: {
      assurance: "joint",
      joint: { session: fixed.session },
      inputs: [{ issuer: f.party }],
      completeness: [],
    },
  };
  const policy = {
    acceptedJoint: [required(f.local.entry)],
    fixedJointSessions: { [String(fixed.session.sessionId)]: fixed },
  };
  const hidden = { privateJointMessage: true, digest: digestOf(result) };
  expect(jointLogView(result, policy)).toEqual(result);
  // The packet is shown before any check, so a receiver outside the session proves nothing.
  expect(jointLogView(result, { ...policy, fixedJointSessions: {} })).toEqual(hidden);
  expect(jointLogView(result, { ...policy, acceptedJoint: [] })).toEqual(hidden);
  expect(jointLogView(result, {})).toEqual(hidden);
});

it("commits only the statement kinds its policy maps to the question's item (DA-8)", async () => {
  const f = await openingFixture();
  const generic = f.local.facts;
  f.local.entry = {
    ...required(f.local.entry),
    inputKinds: { count: "deposit.count", sum: "deposit.total" },
  };
  expect(await f.receive(f.make())).toEqual({ ok: false, reason: "rule-not-accepted" });
  expect(f.records.at(-1)).toHaveProperty("failedTest", "inputs");
  const mapped = generic.map((fact, i) => ({
    ...fact,
    claimType: i ? "deposit.total" : "deposit.count",
  }));
  f.local.facts = mapped;
  const holder = f.make();
  expect(await f.receive(holder)).toEqual({ ok: true });
  // The pair that names no item cannot replace the mapped one after the opening either.
  f.local.facts = generic;
  await expect(holder.contribute()).rejects.toThrow("joint inputs are unavailable or invalid");
  f.local.facts = mapped;
  expect(await holder.contribute()).toMatchObject({ ok: true });
});

it("refuses an expired input at opening and at contribution, and attests the earliest expiry", async () => {
  const f = await openingFixture();
  const correct = f.local.facts;
  f.local.facts = correct.map((fact, i) =>
    i === 1 ? { ...fact, validUntil: "2026-11-13T08:00:00.000Z" } : fact,
  );
  expect(await f.receive(f.make())).toEqual({ ok: false, reason: "rule-not-accepted" });
  expect(f.records.at(-1)).toHaveProperty("failedTest", "validUntil");
  const holder = f.make();
  f.local.facts = correct;
  expect(await f.receive(holder)).toEqual({ ok: true });
  f.local.facts = correct.map((fact, i) =>
    i === 1 ? { ...fact, validUntil: "2026-11-13T08:00:00.000Z" } : fact,
  );
  await expect(holder.contribute()).rejects.toThrow("joint inputs are unavailable or invalid");
  expect(f.sign).not.toHaveBeenCalled();
  const later = f.make();
  f.local.facts = correct.map((fact, i) => ({
    ...fact,
    validUntil: i === 1 ? "2026-11-20T09:00:00.000Z" : "2026-12-20T09:00:00.000Z",
  }));
  expect(await f.receive(later)).toEqual({ ok: true });
  expect(await later.contribute()).toMatchObject({ ok: true });
  expect(f.sign).toHaveBeenCalledWith(
    expect.objectContaining({ validUntil: "2026-11-20T09:00:00.000Z" }),
  );
});

it.each([
  [[], undefined],
  [["recorded-by-authority", "self-reported"], "self-reported"],
  [["recorded-by-authority"], "self-reported"],
])("attests the weakest method with the holder's order %j, refusing when it cannot rank them", async (order, expected) => {
  const f = await openingFixture();
  f.local.order = order;
  f.local.facts = f.local.facts.map((fact, i) =>
    i === 1 ? { ...fact, method: "self-reported" } : fact,
  );
  const holder = f.make();
  expect(await f.receive(holder)).toEqual({ ok: true });
  if (expected === undefined) {
    await expect(holder.contribute()).rejects.toThrow("joint inputs are unavailable or invalid");
    expect(f.sign).not.toHaveBeenCalled();
  } else {
    expect(await holder.contribute()).toMatchObject({ ok: true });
    expect(f.sign).toHaveBeenCalledWith(expect.objectContaining({ method: expected }));
  }
});

it("attests the one method present when the holder has no order for the item", async () => {
  const f = await openingFixture();
  f.local.order = [];
  const holder = f.make();
  expect(await f.receive(holder)).toEqual({ ok: true });
  expect(await holder.contribute()).toMatchObject({ ok: true });
  expect(f.sign).toHaveBeenCalledWith(expect.objectContaining({ method: "recorded-by-authority" }));
});
