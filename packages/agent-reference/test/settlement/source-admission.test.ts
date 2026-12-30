// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-b)
import { expect, it, vi } from "vitest";
import { digestOf } from "../../src/core/canonical.js";
import type { AnyMessage } from "../../src/core/types.js";
import { verifyCoreRecord } from "../../src/engine/core-record.js";
import { TrustStore } from "../../src/mechanisms/trust.js";
import { MessageNode } from "../../src/model/message-nodes.js";
import {
  CONFIG_ED25519,
  CONFIG_ENTRY_EMAIL,
  CONFIGURATION_STEP_DOWN,
} from "../../src/profile/configurations.js";
import { PILOT_PROFILE } from "../../src/profile/vocabulary.js";
import { AgentRuntime } from "../../src/runtime/agent.js";
import { Cast, craftSigned, mandateOf, signClaim } from "../../src/scenarios/common.js";
import { publishProtocolKey } from "../../src/settlement/adapter.js";
import type { SettlementSuite } from "../../src/settlement/types.js";
import { MemoryStateStore } from "../../src/store/state.js";
import { TraceRecorder } from "../../src/trace/recorder.js";
import { TrustResolver } from "../../src/trust/resolver.js";
import { writeMessagePacket } from "../../src/wire/message-packet.js";
import { fixingChecks } from "../helpers/checks-version.js";
import { required } from "../helpers/runtime-controls.js";

it.each([
  "accepted",
  "no source authority",
  "no source statement",
  "configuration floor",
  "rate-limited approval",
  "recorded rate-limited approval",
  "recorded rate-limited denial",
  "recorded held retry",
  "recorded legacy denial",
  "recorded legacy denial with invalid wire",
  "recorded denial at capacity",
  "recorded denial after expiry",
  "lookup-failed",
  "capacity",
  "blocked sender",
  "conversation check",
])("admits a published protocol key only through its pinned identity and source check: %s", async (mode) => {
  const at = "2026-11-13T09:00:00.000Z";
  let now = new Date(at);
  const cast = new Cast(() => now);
  const a = await cast.add(
    { name: "a", actor: "urn:test:a-agent", party: "urn:test:a" },
    mandateOf("keys", []),
    [],
  );
  const b = await cast.add(
    { name: "b", actor: "urn:test:b-agent", party: "urn:test:b" },
    mandateOf("keys", [], [{ type: "permission", action: "use", target: CONFIGURATION_STEP_DOWN }]),
    [],
  );
  cast.introduce("a", "b");
  if (mode !== "no source authority" && mode !== "no source statement")
    cast.rule("b", {
      id: "urn:test:key-source",
      version: "1",
      source: a.identity.party,
      claimTypes: ["settlement-key"],
      subjects: [a.identity.party],
    });
  const recorder = new TraceRecorder();
  const unavailable = async () => {
    throw new Error("No effect or protocol verifier is called by transport admission");
  };
  const suite: SettlementSuite = {
    id: "x402",
    request: unavailable,
    order: unavailable,
    settle: unavailable,
    lift: () => {
      throw new Error("No unchecked lift");
    },
  };
  const rateLimited = mode.includes("rate-limited");
  const refusal = mode === "lookup-failed" || mode === "capacity";
  const store = new MemoryStateStore();
  const denial = mode.startsWith("recorded") && mode.includes("denial");
  let { runtime, ledger } = await cast.runtime("b", [], [], [CONFIG_ED25519, CONFIG_ENTRY_EMAIL], {
    ...(refusal || mode.startsWith("recorded") ? { recordPolicy: { period: "P30D" } } : {}),
    store,
    ...(mode.startsWith("recorded denial") && {
      limits: { maxSeenMessages: 2, maxMessagesPerSenderWindow: 5 },
    }),
    ...(rateLimited && { limits: { maxMessagesPerSenderWindow: 3 } }),
    settlement: suite,
    gates: {
      sink: recorder.sink("b"),
      ...(mode === "conversation check" && { configuration: fixingChecks("0.2") }),
      ...(mode === "blocked sender"
        ? {
            // Only the agent is blocked: the party's own source rule still accepts its statement.
            resolver: new TrustResolver({
              principal: "b",
              trust: await TrustStore.load(cast.trust.get("b")),
              name: (id) => id ?? "unknown",
              ownList: [{ party: a.identity.actor, tasks: [], block: true }],
            }),
          }
        : {}),
      reliance: {
        id: "urn:test:key-reliance",
        rules: [
          {
            id: "urn:test:key-rule",
            claimType: "settlement-key",
            methods: ["recorded-by-authority"],
            maxAgeDays: 1,
            text: "An admitted key publication",
          },
        ],
      },
    },
  });
  expect(
    runtime
      .description()
      .configurations.implemented.some((id) => id.includes("#config/settlement-")),
  ).toBe(false);
  const key = await publishProtocolKey(a.ownerKey, {
    type: "SettlementKey",
    party: a.identity.party,
    suite: "x402",
    algorithm: "secp256k1",
    publicKey: "0x1111111111111111111111111111111111111111",
    validFrom: at,
    validUntil: "2026-11-20T09:00:00.000Z",
  });
  const observed = {
    suite: "x402",
    objects: [{ name: "SettlementKey", form: "identity-signed JWS", raw: key, shown: null }],
  };
  const claim = {
    id: "urn:test:key-statement",
    issuer: a.identity.party,
    subject: a.identity.party,
    claimType: "settlement-key",
    method: "recorded-by-authority",
    asOf: at,
    objectDigest: digestOf(observed),
    terms: {
      policy: {
        id: "urn:test:publication-terms",
        permissions: [
          {
            type: "permission",
            action: "use",
            constraints: [
              { leftOperand: "purpose", operator: "eq", rightOperand: "urn:purpose:valuation" },
            ],
          },
        ],
      },
    },
  };
  const message = {
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:test:key-message",
    conversation: "urn:test:key-conversation",
    kind: "receipt",
    from: { actor: a.identity.actor, onBehalfOf: a.identity.party },
    to: { actor: b.identity.actor, party: b.identity.party },
    createdAt: at,
    expiresAt: "2026-11-13T09:05:00.000Z",
    body: {
      ref: "urn:test:publication",
      activity: "urn:test:key-publication",
      outcome: "completed",
      final: true,
      observed,
    },
    evidence:
      mode === "no source statement"
        ? []
        : [
            {
              role: "credential",
              format: "jws-compact",
              value: await signClaim(a.ownerKey, claim),
            },
          ],
  } as AnyMessage;
  const sign = (value: AnyMessage) =>
    writeMessagePacket(MessageNode.toNode(value), {
      suite: "jws",
      key: a.actorKey,
      verificationMethod: `urn:awp:key:${a.actorKey.kid}`,
      created: at,
    });
  const wire = await sign(message);
  if (mode === "conversation check") {
    // This path does not run that check, so it takes nothing under a list that has it.
    await expect(runtime.admitSettlementMessage(wire)).rejects.toMatchObject({
      reason: "unsupported-configuration",
    });
    expect(recorder.events().filter(({ kind }) => kind === "decision")).toMatchObject([
      { outcome: "refuse", reason: "unsupported-configuration" },
    ]);
    // It saves nothing either, so the ordinary way still judges the message itself.
    expect(runtime["state"].seen).toEqual({});
    expect((await runtime.receive(wire)).disposition).not.toBe("duplicate");
    runtime.close();
    return;
  }
  const retries = async (evaluated: AnyMessage, sent: typeof wire) => {
    const verdicts = () =>
      recorder.events().filter(({ kind }) => kind === "check" || kind === "decision");
    const before = verdicts().length;
    // A decision of another step says nothing about this message.
    runtime["decisions"].push({ outcome: "permit" } as (typeof runtime)["decisions"][number]);
    expect(await runtime.admitSettlementMessage(sent)).toMatchObject({
      disposition: "duplicate",
      messageId: evaluated.id,
      outbound: [],
      decisions: [],
    });
    expect(verdicts()).toHaveLength(before);
    const changed = await sign({ ...evaluated, expiresAt: "2026-11-13T09:04:00.000Z" });
    await expect(runtime.admitSettlementMessage(changed)).rejects.toMatchObject({
      reason: "replay-conflict",
    });
    expect(verdicts().slice(before)).toMatchObject([
      { check: "integrity", verdict: "fail", reason: "replay-conflict" },
      { outcome: "refuse", reason: "replay-conflict" },
    ]);
  };
  if (
    mode === "configuration floor" ||
    refusal ||
    rateLimited ||
    mode === "recorded held retry" ||
    denial
  ) {
    const opening = {
      ...message,
      id: "urn:test:opening",
      kind: "describe",
      body: {},
      evidence: [],
    };
    expect(await runtime.receive(await craftSigned(a, opening))).toMatchObject({ admitted: true });
    const switched = { ...message, id: "urn:test:switched", configuration: CONFIG_ENTRY_EMAIL };
    await expect(runtime.admitSettlementMessage(await sign(switched))).rejects.toMatchObject({
      reason: "configuration-mismatch",
    });
    expect(recorder.events()).toContainEqual(
      expect.objectContaining({
        check: "integrity",
        verdict: "fail",
        reason: "configuration-mismatch",
      }),
    );
    const weaker = {
      ...switched,
      id: "urn:test:weaker",
      conversation: "urn:test:fresh",
    };
    const weakerWire = await sign(weaker);
    await expect(runtime.admitSettlementMessage(weakerWire)).rejects.toMatchObject({
      reason: "approval-required",
    });
    expect(runtime.conversation(weaker.conversation)).toBeUndefined();
    const [held] = runtime.pendingApprovals();
    expect(held).toMatchObject({ conversation: weaker.conversation });
    const answer = await cast.approval(
      "b",
      required(held).actionDigest,
      weaker.conversation,
      denial ? "deny" : "approve",
    );
    const reopen = async () => {
      const options = runtime["options"];
      runtime.close();
      runtime = await AgentRuntime.create({
        ...options,
        gates: { ...options.gates, sink: recorder.sink("b") },
      });
    };
    let traceStart = recorder.events().length;
    const checkRecord = async (reason?: string) => {
      const outcomes = recorder
        .events()
        .slice(traceStart)
        .filter((e) => e.kind === "decision");
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]).toMatchObject({
        outcome: reason ? "refuse" : "admit",
        ...(reason && { reason }),
      });
      await runtime.checkpoint();
      const decisions = ledger
        .entries()
        .map(({ record }) => record)
        .filter((r) => r.type === "gate-decision" && r.messageId === weaker.id);
      const answers = ledger.entries().filter(({ record }) => record.type === "approval");
      expect(answers).toHaveLength(1);
      expect(decisions).toHaveLength(2);
      expect(decisions[1]).toMatchObject({
        outcome: reason ? "refuse" : "admit",
        messageDigest: decisions[0]?.messageDigest,
        ...(reason && { reason }),
      });
      expect(
        verifyCoreRecord(ledger.entries(), ledger.head()).findings.filter(
          (f) => f.clause === "CORE-R-1",
        ),
      ).toEqual([]);
    };
    if (mode === "recorded held retry") {
      await expect(runtime.admitSettlementMessage(weakerWire)).rejects.toMatchObject({
        reason: "approval-required",
      });
      expect(runtime.pendingApprovals()).toEqual([held]);
      expect(await runtime.submitApproval(answer)).toMatchObject({ admitted: true });
      await checkRecord();
      return;
    }
    if (mode.startsWith("recorded legacy denial")) {
      await runtime.checkpoint();
      const saved = store.load();
      const hold = required(saved.configurationHolds?.[required(held).actionDigest]);
      Reflect.deleteProperty(hold, "settlementReplay");
      if (mode.endsWith("invalid wire"))
        Object.assign(hold, { wire: { ...weakerWire, jsonld: "{}" } });
      store.save(saved);
      await reopen();
      if (mode.endsWith("invalid wire")) {
        expect(await runtime.submitApproval(answer)).toMatchObject({ reason: "approval-denied" });
        expect(store.load().configurationRefusals?.[digestOf(weaker)]).toBe(weaker.expiresAt);
        expect(Object.keys(store.load().seen)).toHaveLength(1);
        await checkRecord("approval-denied");
        return;
      }
    }
    if (mode.startsWith("recorded denial")) {
      expect(await runtime.admitSettlementMessage(wire)).toMatchObject({ id: message.id });
      await runtime.checkpoint();
      traceStart = recorder.events().length;
      const before = store.load().seen;
      expect(Object.keys(before)).toHaveLength(2);
      if (mode.endsWith("capacity")) {
        expect(await runtime.submitApproval(answer)).toMatchObject({ reason: "capacity" });
        expect(store.load().seen).toEqual(before);
        expect(runtime.pendingApprovals()).toEqual([]);
        expect((await runtime.submitApproval(answer)).reason).toBe("approval-denied");
        await checkRecord("approval-denied");
        return;
      }
      const expired = required(before[opening.id]);
      Object.assign(expired, { expiresAt: "2025-11-13T09:00:00.000Z" });
      store.save({ ...store.load(), seen: before });
      await reopen();
    }
    if (denial) {
      const denied = await runtime.submitApproval(answer);
      expect(denied).toMatchObject({ disposition: "rejected", reason: "approval-denied" });
      expect(denied).not.toHaveProperty("rateRefused");
      expect(denied).not.toHaveProperty("retryAfter");
      expect(runtime.pendingApprovals()).toEqual([]);
      expect((await runtime.submitApproval(answer)).reason).toBe("approval-denied");
      if (rateLimited) now = new Date(now.getTime() + runtime.limits.senderWindowMs);
      if (mode.endsWith("expiry")) {
        expect(store.load().seen[opening.id]).toBeUndefined();
        expect(Object.keys(store.load().seen)).toHaveLength(2);
      }
      expect(await runtime.admitSettlementMessage(weakerWire)).toMatchObject({
        disposition: "duplicate",
        messageId: weaker.id,
        decisions: [],
        outbound: [],
      });
      await checkRecord("approval-denied");
      return;
    }
    if (refusal) {
      const limits = runtime.limits;
      const verify = vi.spyOn(
        runtime as unknown as { checkInboundIntegrity: () => Promise<unknown> },
        "checkInboundIntegrity",
      );
      if (mode === "lookup-failed")
        verify.mockResolvedValueOnce({ ok: false, reason: mode, detail: "no answer" });
      else Object.assign(runtime, { limits: { ...limits, maxSeenMessages: 1 } });
      try {
        expect(await runtime.submitApproval(answer)).toMatchObject({
          disposition: "rejected",
          reason: mode,
        });
      } finally {
        verify.mockRestore();
        Object.assign(runtime, { limits });
      }
      expect(runtime.pendingApprovals()).toEqual([]);
      expect((await runtime.submitApproval(answer)).reason).toBe("approval-denied");
      await expect(runtime.admitSettlementMessage(weakerWire)).rejects.toMatchObject({
        reason: "approval-required",
      });
      expect(runtime.pendingApprovals()).toEqual([held]);
      expect((await runtime.submitApproval(answer)).reason).toBe("approval-denied");
      expect(
        await runtime.submitApproval(
          await cast.approval("b", required(held).actionDigest, weaker.conversation),
        ),
      ).toMatchObject({ admitted: true });
      const rows = ledger.entries().map(({ record }) => record);
      expect(rows.filter((r) => r.type === "configuration-approval-requested")).toHaveLength(2);
      expect(rows.filter((r) => r.type === "approval")).toHaveLength(2);
      expect(rows.filter((r) => r.type === "approval-refused")).toHaveLength(1);
      expect(
        rows
          .filter((r) => r.type === "gate-decision" && r.messageId === weaker.id)
          .map((r) => r.outcome),
      ).toEqual(["ask-principal", "refuse", "ask-principal", "admit"]);
      expect(
        verifyCoreRecord(ledger.entries(), ledger.head()).findings.filter(
          (f) => f.clause === "CORE-R-1",
        ),
      ).toEqual([]);
      return;
    }
    if (rateLimited) {
      const approved = await runtime.submitApproval(answer);
      expect(approved).toMatchObject({
        disposition: "rejected",
        reason: "bounds-exceeded",
        rateRefused: true,
      });
      if (mode === "recorded rate-limited approval") {
        await checkRecord("bounds-exceeded");
        expect(runtime.pendingApprovals()).toEqual([]);
        expect((await runtime.submitApproval(answer)).reason).toBe("approval-denied");
        return;
      }
      await expect(runtime.admitSettlementMessage(wire)).rejects.toMatchObject({
        reason: "bounds-exceeded",
        rateRefused: true,
        retryAfter: approved.retryAfter,
      });
      expect(runtime.pendingApprovals()).toContainEqual(held);
      now = new Date(required(approved.retryAfter));
      expect(await runtime.submitApproval(answer)).toMatchObject({ admitted: true });
      expect(runtime.pendingApprovals()).toEqual([]);
      return;
    }
    expect(await runtime.submitApproval(answer)).toMatchObject({ admitted: true });
    // An identical retry gets no verdict. A changed one conflicts (CORE-IN-2a).
    await retries(weaker, weakerWire);
    const denied = { ...weaker, id: "urn:test:denied", conversation: "urn:test:denied-run" };
    const deniedWire = await sign(denied);
    await expect(runtime.admitSettlementMessage(deniedWire)).rejects.toMatchObject({
      reason: "approval-required",
    });
    const [asked] = runtime.pendingApprovals();
    expect(
      await runtime.submitApproval(
        await cast.approval("b", required(asked).actionDigest, denied.conversation, "deny"),
      ),
    ).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration" });
    await retries(denied, deniedWire);
  } else if (mode === "accepted") {
    // A lookup without an answer refuses this delivery, and the same one can come again (TA-20).
    const verify = vi
      .spyOn(
        runtime as unknown as { checkInboundIntegrity: () => Promise<unknown> },
        "checkInboundIntegrity",
      )
      .mockResolvedValueOnce({ ok: false, reason: "lookup-failed", detail: "no answer" });
    const from = recorder.events().length;
    await expect(runtime.admitSettlementMessage(wire)).rejects.toMatchObject({
      reason: "lookup-failed",
    });
    verify.mockRestore();
    expect(
      recorder
        .events()
        .slice(from)
        .filter(({ kind }) => kind === "check" || kind === "decision"),
    ).toMatchObject([
      { check: "integrity", verdict: "indeterminate", reason: "lookup-failed" },
      { outcome: "refuse", reason: "lookup-failed" },
    ]);
    const results = await Promise.allSettled([
      runtime.admitSettlementMessage(wire),
      runtime.admitSettlementMessage(wire),
    ]);
    expect(results).toMatchObject([
      { status: "fulfilled", value: { id: message.id } },
      { status: "fulfilled", value: { disposition: "duplicate", messageId: message.id } },
    ]);
    expect(
      new Set(
        recorder
          .events()
          .filter((e) => e.kind === "check")
          .map((e) => e.check),
      ),
    ).toEqual(new Set(["integrity", "source", "authority", "terms", "fitness"]));
    await expect(
      runtime.admitSettlementMessage(
        await sign({
          ...message,
          configuration: CONFIG_ENTRY_EMAIL,
          id: "urn:test:fresh-weak-key",
          conversation: "urn:test:fresh",
        }),
      ),
    ).rejects.toMatchObject({ reason: "approval-required" });
  } else if (mode === "blocked sender") {
    await expect(runtime.admitSettlementMessage(wire)).rejects.toMatchObject({
      reason: "not-authorised",
    });
    expect(runtime.conversation(message.conversation)).toBeUndefined();
    expect(recorder.events()).toContainEqual(
      expect.objectContaining({ check: "source", verdict: "fail", reason: "not-authorised" }),
    );
    expect(recorder.events().at(-1)).toMatchObject({ outcome: "refuse", reason: "not-authorised" });
    await retries(message, wire);
  } else {
    await expect(runtime.admitSettlementMessage(wire)).rejects.toMatchObject({
      reason: "source-not-authoritative",
    });
    expect(recorder.events().at(-1)).toMatchObject({
      outcome: "refuse",
      reason: "source-not-authoritative",
    });
    await retries(message, wire);
  }
});
