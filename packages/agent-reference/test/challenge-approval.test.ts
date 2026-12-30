// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
import { expect, it, vi } from "vitest";
import { DirectBus } from "../src/bindings/direct.js";
import type { JsonObject } from "../src/core/types.js";
import { SAM } from "../src/fixtures/mortgage.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { MORTGAGE_CONTENT } from "../src/profile/mortgage.js";
import { PURPOSE } from "../src/profile/vocabulary.js";
import {
  BALANCE_OP,
  BalanceRequestHandler,
  BalanceStatementHandler,
  faceCheckAttestation,
  HARBOUR_AGENT,
  harbourMandate,
  IDP,
  samMainMandate,
} from "../src/reference/main-fixtures.js";
import { Cast, craftSigned, newIssuer, signClaim } from "../src/scenarios/common.js";
import { MemoryStateStore } from "../src/store/state.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { required } from "./helpers/runtime-controls.js";

const recordPolicy = { period: "P30D" };

async function challenged(
  stopBeforeChallenge = false,
  policy?: typeof recordPolicy,
  peerEnd?: string,
) {
  let time = Date.parse("2026-11-29T10:00:00Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const owner = await cast.add(SAM, samMainMandate(), [BALANCE_OP.id]);
  await cast.add(HARBOUR_AGENT, harbourMandate(), [BALANCE_OP.id]);
  cast.introduce(SAM.name, HARBOUR_AGENT.name);
  const issuer = await newIssuer();
  cast.pinIssuer(SAM.name, IDP, issuer);
  cast.rule(SAM.name, {
    id: "urn:face-check:authority",
    version: "1",
    source: IDP,
    claimTypes: ["identity.approval"],
    subjects: "any",
  });
  const trace = new TraceRecorder();
  const gates = {
    ...MORTGAGE_CONTENT,
    vocabulary: {
      ...MORTGAGE_CONTENT.vocabulary,
      "needs.label": { type: "code" as const, values: ["a certified face check"] },
      detail: { type: "code" as const, values: ["needs a certified face check"] },
    },
  };
  const requester = new BalanceRequestHandler();
  const { runtime, ledger } = await cast.runtime(SAM.name, [requester], [], undefined, {
    gates: { ...gates, sink: trace.sink(SAM.name) },
    recordPolicy: policy,
  });
  const { runtime: bank } = await cast.runtime(
    HARBOUR_AGENT.name,
    [
      new BalanceStatementHandler(
        { id: "urn:bank:statement", jws: "", label: "Balance" },
        { id: "urn:bank:terms", text: "Fictional terms" },
      ),
    ],
    [],
    undefined,
    { gates },
  );
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(owner.ownerKey, {
      type: "PrincipalInstruction",
      action,
      sequence,
      issuer: SAM.party,
      actor: SAM.actor,
      issuedAt: now().toISOString(),
      validUntil: new Date(time + 3_600_000).toISOString(),
    });
  if (stopBeforeChallenge) {
    expect(await runtime.stop(await instruction("stop", 1))).toMatchObject({
      disposition: "local",
    });
    time += 1_000;
    expect(await runtime.resume(await instruction("resume", 2))).toMatchObject({
      disposition: "local",
    });
    time += 1_000;
  }
  const start = await runtime.startInvocation({
    peer: HARBOUR_AGENT,
    operation: BALANCE_OP,
    input: {},
    basis: { kind: "represented" },
    purpose: PURPOSE.mortgageApplication,
    models: [],
    configuration: CONFIG_ED25519,
    discover: false,
  });
  const conversation = required(start.conversation);
  if (peerEnd) {
    const { message } = required(
      (await bank.receive(required(start.outbound[0]).wire)).outbound[0],
    );
    if (message.kind !== "challenge") throw new Error("Expected a challenge");
    const wire = await craftSigned(cast.get(HARBOUR_AGENT.name), {
      ...message,
      body: { ...message.body, needs: { ...message.body.needs, expiresAt: peerEnd } },
    });
    expect(await runtime.receive(wire)).toMatchObject({ admitted: true });
  } else {
    const bus = new DirectBus().register(bank, runtime).send(runtime, start);
    await bus.run();
    expect(bus.trace.map(({ kind }) => kind)).toEqual(["invoke", "challenge"]);
  }
  const received = required(bank.conversation(conversation));
  expect(received.history.map((row) => row.kind)).toEqual(["challenge"]);
  expect(received.invocation).toBeUndefined();
  expect(received.requests).toBeUndefined();
  const pending = required((await runtime.retryChallenge(conversation)).pendingApproval);
  const challenge = required(runtime.conversation(conversation)?.challenge);
  const expiresAt = challenge.expiresAt;
  const statement = faceCheckAttestation({
    at: now().toISOString(),
    actionDigest: pending.actionDigest,
    operation: BALANCE_OP.id,
    challenge: pending.intent.parameters.challenge as JsonObject,
  });
  const attest = async (payload = statement, admit = true) => {
    const value = await signClaim(issuer, payload);
    if (admit) {
      const result = await runtime.admitStatements([{ jws: value }], {
        subject: String(payload.subject),
        task: conversation,
        purpose: PURPOSE.mortgageApplication,
        operation: BALANCE_OP.id,
      });
      expect(
        result,
        JSON.stringify(
          ledger
            .entries()
            .slice(-8)
            .map(({ record }) => record),
        ),
      ).toMatchObject({ admitted: 1 });
    }
    return { role: "credential" as const, format: "jws-compact" as const, value };
  };
  const approval = () => cast.approval(SAM.name, pending.actionDigest, conversation);
  const shortApproval = () =>
    signApproval(owner.ownerKey, {
      type: "OwnerApproval",
      id: "urn:approval:challenge-window",
      issuer: SAM.party,
      actor: SAM.actor,
      actionDigest: pending.actionDigest,
      conversation,
      decision: "approve",
      issuedAt: now().toISOString(),
      validUntil: expiresAt,
    });
  return {
    runtime,
    trace,
    ledger,
    conversation,
    actionDigest: pending.actionDigest,
    statement,
    attest,
    mandate: owner.mandateJws,
    approval,
    shortApproval,
    expiresAt,
    instruction,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

it("limits a century-long challenge to the period since the question was asked", async () => {
  const f = await challenged(false, recordPolicy, "2126-01-01T00:00:00.000Z");
  const day = 86_400_000;
  expect(f.runtime.workHoldingRecord()).toContainEqual(
    expect.objectContaining({
      end: new Date(Date.parse(String(f.statement.issuedAt)) + 30 * day).toISOString(),
    }),
  );
  f.advance(30 * day);
  expect(f.runtime.workHoldingRecord()).toEqual([]);
  expect(await f.runtime.submitApproval(await f.approval())).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
  expect(f.runtime.pendingApprovals()).toEqual([]);
});

it.each(
  [undefined, recordPolicy].flatMap((policy) =>
    ["retry", "approval", "expired approval"].map((path) => ({ path, policy })),
  ),
)("records and persists expiration on $path with policy $policy", async ({ path, policy }) => {
  const f = await challenged(false, policy);
  const evidence = await f.attest();
  const shortApproval = await f.shortApproval();
  const save = vi.spyOn(MemoryStateStore.prototype, "save");
  try {
    f.advance(Date.parse(f.expiresAt) - Date.parse(String(f.statement.issuedAt)));
    const result =
      path === "retry"
        ? await f.runtime.retryChallenge(f.conversation)
        : await f.runtime.submitApproval(path === "approval" ? await f.approval() : shortApproval, {
            evidence: [evidence],
          });
    expect(result).toMatchObject({ disposition: "rejected", reason: "expired", outbound: [] });
    expect(f.runtime.pendingApprovals()).toEqual([]);
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ pending: {} }));
    const rows = f.ledger.entries().map(({ record }) => record);
    expect(f.runtime.conversation(f.conversation)?.phase).toBe("refused");
    expect(rows).toContainEqual(
      expect.objectContaining({ type: "closed-locally", reason: "expired" }),
    );
    expect(rows.filter((r) => r.type === "question-dropped")).toHaveLength(policy ? 1 : 0);
    const refusals = rows.filter(({ type }) => type === "approval-refused");
    if (path !== "retry") {
      const shown = f.trace
        .events()
        .filter((e) => e.part === "principal" && e.kind === "record" && e.outcome === "refuse");
      expect(shown).toEqual([
        expect.objectContaining({ reason: "expired", actionDigest: f.actionDigest }),
      ]);
    }
    expect(refusals).toEqual([
      expect.objectContaining({
        reason: "expired",
        ...(path === "retry" ? {} : { id: expect.any(String), actionDigest: f.actionDigest }),
      }),
    ]);
  } finally {
    save.mockRestore();
  }
});

it("closes an expired challenge on the sweep itself and only records a refusal on a late answer", async () => {
  const f = await challenged(false, recordPolicy);
  const evidence = await f.attest();
  f.advance(Date.parse(f.expiresAt) - Date.parse(String(f.statement.issuedAt)));
  await f.runtime.removeExpiredRecord();
  expect(f.runtime.conversation(f.conversation)?.phase).toBe("refused");
  expect(f.runtime.pendingApprovals()).toEqual([]);
  const before = f.ledger.entries().length;
  expect(
    await f.runtime.submitApproval(await f.approval(), { evidence: [evidence] }),
  ).toMatchObject({
    disposition: "rejected",
    reason: "expired",
    outbound: [],
  });
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.slice(before)).toEqual([
    expect.objectContaining({ type: "approval-refused", reason: "expired" }),
  ]);
  expect(rows.filter((r) => r.type === "closed-locally")).toHaveLength(1);
  expect(rows.filter((r) => r.type === "approval")).toEqual([
    expect.objectContaining({ decision: "timeout" }),
  ]);
  expect(rows.filter((r) => r.type === "gate-decision" && r.outcome === "stop")).toHaveLength(1);
});

it("voids a challenged conversation on stop and refuses a retry with the old attestation", async () => {
  const f = await challenged();
  const evidence = await f.attest();
  f.advance(1_000);
  expect(await f.runtime.stop(await f.instruction("stop", 1))).toMatchObject({
    disposition: "local",
  });
  f.advance(1_000);
  expect(await f.runtime.resume(await f.instruction("resume", 2))).toMatchObject({
    disposition: "local",
  });
  f.advance(1_000);
  expect(f.runtime.conversation(f.conversation)).toMatchObject({ phase: "refused" });
  expect(await f.runtime.retryChallenge(f.conversation)).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
  expect(
    await f.runtime.submitApproval(await f.approval(), { evidence: [evidence] }),
  ).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
});

it.each([
  "subject",
  "actor",
  "level",
  "operation",
  "digest",
  "nonce",
  "expired",
  "unadmitted",
  "missing",
])("refuses a face attestation with %s", async (field) => {
  const f = await challenged();
  const statement = structuredClone(f.statement);
  const approves = statement.approves as JsonObject;
  switch (field) {
    case "subject":
      statement.subject = "urn:party:another";
      break;
    case "actor":
      approves.actor = "urn:agent:another";
      break;
    case "level":
      statement.level = "urn:level:another";
      break;
    case "operation":
      approves.operation = "urn:operation:another";
      break;
    case "digest":
      approves.actionDigest = "another-digest";
      break;
    case "nonce":
      (approves.challenge as JsonObject).nonce = "urn:nonce:stale";
      break;
    case "expired":
      statement.validUntil = new Date(Date.parse(String(statement.issuedAt)) + 1_000).toISOString();
      break;
  }
  const evidence = field === "missing" ? [] : [await f.attest(statement, field !== "unadmitted")];
  f.advance(2_000);
  const jws = await f.approval();
  expect(await f.runtime.submitApproval(jws, { evidence })).toMatchObject({
    disposition: "rejected",
    reason: "approval-mismatch",
    outbound: [],
  });
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
});

it("permits the exact admitted face attestation with the caller's approval", async () => {
  const f = await challenged();
  const evidence = await f.attest();
  expect(
    (await f.runtime.submitApproval(await f.approval(), { evidence: [evidence] })).outbound,
  ).toHaveLength(1);
});

it("carries a face attestation and supporting evidence supplied with the answer", async () => {
  const f = await challenged();
  const evidence = [
    await f.attest(),
    { role: "authorisation" as const, format: "jws-compact", value: f.mandate },
  ];
  const result = await f.runtime.submitApproval(await f.approval(), { evidence });
  expect(result).toMatchObject({ disposition: "accepted", outbound: [{ kind: "invoke" }] });
  expect(result.outbound[0]?.message.evidence?.slice(-2)).toEqual(evidence);
});

it("refuses a copy of the admitted attestation with another signature (sst-ans.84)", async () => {
  const f = await challenged();
  const evidence = await f.attest();
  const signature = evidence.value.lastIndexOf(".") + 1;
  const copy = {
    ...evidence,
    value: evidence.value.slice(0, signature) + "A".repeat(evidence.value.length - signature),
  };
  const jws = await f.approval();
  expect(await f.runtime.submitApproval(jws, { evidence: [copy] })).toMatchObject({
    disposition: "rejected",
    reason: "approval-mismatch",
    outbound: [],
  });
  expect((await f.runtime.submitApproval(jws, { evidence: [evidence] })).outbound).toHaveLength(1);
});

it("refuses an attestation whose admitted fact was saved without its proof (CORE-OUT-8)", async () => {
  const f = await challenged();
  const evidence = await f.attest();
  const facts = f.runtime["gateMemory"].facts;
  const { compactProofDigest, ...older } = required(facts.get(String(f.statement.id)));
  expect(compactProofDigest).toEqual(expect.any(String));
  facts.set(older.id, older);
  const signature = evidence.value.lastIndexOf(".") + 1;
  const copy = {
    ...evidence,
    value: evidence.value.slice(0, signature) + "A".repeat(evidence.value.length - signature),
  };
  const jws = await f.approval();
  for (const given of [copy, evidence])
    expect(await f.runtime.submitApproval(jws, { evidence: [given] })).toMatchObject({
      disposition: "rejected",
      reason: "approval-mismatch",
      outbound: [],
    });
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
});

it("refuses a matching attestation issued by the time of the last stop", async () => {
  const f = await challenged(true);
  const old = await f.attest({ ...f.statement, issuedAt: "2026-11-29T10:00:00.000Z" });
  expect(await f.runtime.submitApproval(await f.approval(), { evidence: [old] })).toMatchObject({
    disposition: "rejected",
    reason: "approval-mismatch",
    outbound: [],
  });
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
});
