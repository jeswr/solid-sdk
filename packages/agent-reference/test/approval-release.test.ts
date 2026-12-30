// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, it, vi } from "vitest";
import { digestBytes, digestOf } from "../src/core/canonical.js";
import type { ActionIntent, AnyMessage, EvidenceItem, JsonObject } from "../src/core/types.js";
import { ConsumerMortgageHandler } from "../src/domains/mortgage.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { checkApprovalRelease } from "../src/gates/approval-release.js";
import { actionDigest } from "../src/mechanisms/mandate.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { ActionIntentNode, MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { OperationHandler } from "../src/runtime/operations.js";
import { Cast, mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { runMortgage } from "../src/scenarios/mortgage.js";
import { FileStateStore, MemoryStateStore, type StateStore } from "../src/store/state.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { identifiedAction, snapshotApprovalRelease } from "../src/wire/approval-release.js";
import * as authenticity from "../src/wire/authenticity.js";
import { type MessagePacket, packetDocumentDigest } from "../src/wire/message-packet.js";
import { required } from "./helpers/runtime-controls.js";

const at = "2026-11-13T09:00:00.000Z";
const op = { id: "urn:test:approved-send", version: "0.1" };
const purpose = "urn:test:purpose";
const intent: ActionIntent = {
  operation: op.id,
  action: "use",
  target: op.id,
  purpose,
  recipient: "urn:test:recipient",
  conversation: "urn:test:conversation",
  parameters: { amount: 450 },
};
function acceptance(): AnyMessage {
  return {
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:test:accept",
    conversation: intent.conversation,
    kind: "accept",
    from: { actor: "urn:test:sender-agent", onBehalfOf: "urn:test:sender" },
    to: { actor: "urn:test:recipient-agent", party: intent.recipient },
    createdAt: at,
    expiresAt: "2026-11-13T10:00:00.000Z",
    body: {
      proposal: "urn:test:offer",
      termsDigest: digestOf({ amount: 450 }),
      agreement: "urn:test:agreement",
    },
  };
}
it.each([
  "intent",
  "terms",
  "carried intent",
])("stops an acceptance whose %s differs from the approval", async (attack) => {
  let message = acceptance();
  const changed = structuredClone(intent);
  if (attack === "intent") changed.parameters.amount = 495;
  if (attack === "terms" && message.kind === "accept")
    message = { ...message, body: { ...message.body, termsDigest: digestOf({ amount: 495 }) } };
  // Original signed mandate proof is tested by the payment-contract tests; this gate reads the carried intent.
  if (attack === "carried intent")
    message = {
      ...message,
      evidence: [
        {
          role: "credential",
          format: "jws-compact",
          value: await signClaim(await testKey("approval-parts"), {
            id: "urn:test:part",
            issuer: "urn:test:sender",
            subject: "urn:test:sender",
            claimType: "test",
            method: "recorded-by-authority",
            value: 1,
          }),
        },
        {
          role: "authorisation",
          format: "awp-action-intent/0.1",
          value: JSON.stringify({ ...intent, parameters: { amount: 495 } }),
        },
      ],
    };
  const recorder = new TraceRecorder();
  expect(
    checkApprovalRelease({
      message: MessageNode.toNode(message),
      intent: ActionIntentNode.toNode(changed),
      binding: {
        intentDigest: actionDigest(intent),
        kind: "accept",
        fields: { termsDigest: digestOf({ amount: 450 }) },
      },
      sink: recorder.sink("sender"),
    }),
  ).toBe(false);
  expect(recorder.events().at(-1)).toMatchObject({ outcome: "stop", reason: "approval-mismatch" });
});

// sst-3cd7: a binding read back without its fields threw, or matched as if nothing was bound.
it.each([
  ["no fields", undefined],
  ["null", null],
  ["a list", []],
  ["a string", "termsDigest"],
  ["a number", 0],
])("stops a release whose stored binding has %s", (_, fields) => {
  const recorder = new TraceRecorder();
  const check = (value: unknown) =>
    checkApprovalRelease({
      message: MessageNode.toNode(acceptance()),
      intent: ActionIntentNode.toNode(intent),
      binding: {
        intentDigest: actionDigest(intent),
        kind: "accept",
        fields: value as Record<string, never>,
      },
      sink: recorder.sink("sender"),
    });
  expect(check(fields)).toBe(false);
  expect(recorder.events().at(-1)).toMatchObject({ outcome: "stop", reason: "approval-mismatch" });
  expect(check({ termsDigest: digestOf({ amount: 450 }) })).toBe(true);
});

it.each([
  "valid",
  "tampered",
  "approval expires during resume",
  "two matching bindings",
  "second binding differs",
  "second approval unbound",
])("checks the actual prepared invocation before signing (%s)", async (mode) => {
  let now = Date.parse(at);
  const cast = new Cast(() => new Date(now));
  const sender = { name: "sender", actor: "urn:test:sender-agent", party: "urn:test:sender" };
  const recipient = {
    name: "recipient",
    actor: "urn:test:recipient-agent",
    party: "urn:test:recipient",
  };
  const mandate = mandateOf(
    "approval-release",
    [],
    [permit("use", op.id, [purpose], [recipient.party])],
  );
  await cast.add(sender, mandate, [op.id]);
  await cast.add(recipient, mandate, [op.id]);
  cast.introduce(sender.name, recipient.name);
  const handler = {
    requiresRepresentation: true,
    contentProfile: {
      vocabulary: { "input.amount": { type: "number" as const, values: [450, 495] } },
    },
    description: {
      ...op,
      label: "Approved request",
      pattern: "invoke" as const,
      access: "represented" as const,
      roles: ["initiator", "responder"] as const,
      models: [],
      effects: [],
      outcomes: [],
    },
    intentForInvoke: (
      ctx: { conversation: { id: string }; peer: { party?: string } },
      input: Record<string, unknown>,
    ) =>
      ({
        ...intent,
        conversation: ctx.conversation.id,
        recipient: ctx.peer.party,
        parameters: input,
      }) as ActionIntent,
  };
  const { runtime, ledger } = await cast.runtime(sender.name, [handler], [], [CONFIG_ED25519], {
    gates: {
      sink: {
        agent: sender.actor,
        emit(event) {
          if (mode === "approval expires during resume" && event.kind === "principal-reply")
            now = Date.parse(at) + 3_600_000;
        },
      },
    },
  });
  const held = await runtime.startInvocation({
    peer: { actor: recipient.actor, party: recipient.party },
    operation: op,
    input: { amount: 450 },
    basis: { kind: "public" },
    purpose,
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const pending = held.pendingApproval!;
  expect(pending).toBeDefined();
  if (mode === "valid")
    expect(runtime["state"].pending[pending.actionDigest]?.releaseBinding).toMatchObject({
      evidence: [],
    });
  if (
    mode === "two matching bindings" ||
    mode === "second binding differs" ||
    mode === "second approval unbound"
  ) {
    const state = runtime["state"];
    const binding = state.pending[pending.actionDigest]?.releaseBinding;
    if (!binding) throw new Error("Expected a release binding for the held invocation");
    state.organisationApprovals[pending.actionDigest] = [
      {
        type: "OrganisationApproval",
        id: "urn:test:organisation-approval",
        signer: "urn:test:reviewer",
        kid: "urn:test:reviewer-key",
        actor: sender.actor,
        actionDigest: pending.actionDigest,
        conversation: pending.intent.conversation,
        issuedAt: at,
        validUntil: "2026-11-13T10:00:00.000Z",
        ...(mode === "second approval unbound"
          ? {}
          : {
              releaseBinding:
                mode === "two matching bindings"
                  ? binding
                  : { ...binding, fields: { ...binding.fields, input: { amount: 495 } } },
            }),
      },
    ];
  }
  const original = MessageNode.toNode;
  const spy = vi.spyOn(MessageNode, "toNode").mockImplementation((...args) => {
    const object = args[0];
    if (mode === "tampered" && object.kind === "invoke") {
      args[0] = { ...object, body: { ...object.body, input: { amount: 495 } } };
    }
    return original(...args);
  });
  const signing = vi.spyOn(authenticity, "sign");
  try {
    const result = await runtime.submitApproval(
      await cast.approval(sender.name, pending.actionDigest, pending.intent.conversation),
    );
    if (
      mode === "tampered" ||
      mode === "second binding differs" ||
      mode === "second approval unbound"
    ) {
      expect(signing).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        disposition: "rejected",
        reason: "approval-mismatch",
        outbound: [],
      });
      expect(ledger.entries().some((entry) => entry.record.type === "message-out")).toBe(false);
    } else if (mode === "approval expires during resume") {
      expect(signing).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        disposition: "pending-approval",
        conversation: pending.intent.conversation,
        pendingApproval: pending,
        outbound: [],
      });
      expect(runtime.pendingApprovals()).toEqual([
        { ...pending, conversation: pending.intent.conversation },
      ]);
      expect(ledger.entries().some((entry) => entry.record.type === "message-out")).toBe(false);
      const released = await runtime.submitApproval(
        await cast.approval(sender.name, pending.actionDigest, pending.intent.conversation),
      );
      expect(released.disposition).toBe("accepted");
      expect(released.pendingApproval).toBeUndefined();
      expect(released.outbound).toHaveLength(1);
      expect(runtime.pendingApprovals()).toEqual([]);
    } else {
      expect(signing).toHaveBeenCalledTimes(1);
      expect(result.disposition).toBe("accepted");
      expect(result.pendingApproval).toBeUndefined();
      expect(result.outbound).toHaveLength(1);
      if (mode === "valid")
        expect(result.outbound[0]!.message.evidence).toContainEqual(
          expect.objectContaining({ role: "representation" }),
        );
      const binding = ledger
        .entries()
        .find((entry) => entry.record.type === "approval-message-binding");
      const sent = ledger.entries().find((entry) => entry.record.type === "message-out");
      if (!binding || !sent) throw new Error("Missing approval message binding");
      // The sent row can be shown in a record range, so the approval is only in the row before.
      expect(sent.seq).toBe(binding.seq + 1);
      expect(sent.record).not.toHaveProperty("approvalBinding");
      const { conversation } = pending.intent;
      expect(runtime["rangeMessageRecord"](sent.record, conversation)).toBe(true);
      expect(runtime["rangeMessageRecord"](binding.record, conversation)).toBe(false);
      expect(binding.record).toMatchObject({ id: result.outbound[0]!.id, kind: "invoke" });
      expect(sent.record).toMatchObject({
        actionId: `urn:awp:action:${pending.actionDigest}`,
        actionDigest: pending.actionDigest,
      });
      expect(binding.record.approvalBinding).toMatchObject({
        links: [
          expect.objectContaining({
            id: expect.any(String),
            decision: "approve",
            actionDigest: pending.actionDigest,
          }),
          // The rule asks the owner only, so another matching approval is not named as used.
        ],
        approval: expect.any(String),
        message: result.outbound[0]!.id,
        messageDigest: expect.stringMatching(/^sha-256:/),
      });
      expect((binding.record.approvalBinding as { messageDigest: string }).messageDigest).toBe(
        await packetDocumentDigest(result.outbound[0]!.wire as MessagePacket, "jws"),
      );
    }
  } finally {
    signing.mockRestore();
    spy.mockRestore();
  }
});

async function approvedDeliveryFixture(store: StateStore, withSupplementary = false) {
  const cast = new Cast(() => new Date(at));
  const sender = { name: "sender", actor: "urn:test:sender-agent", party: "urn:test:sender" };
  const recipient = {
    name: "recipient",
    actor: "urn:test:recipient-agent",
    party: "urn:test:recipient",
  };
  const supplier = await cast.add(
    sender,
    mandateOf("sender", [], [permit("distribute", op.id, [purpose], [recipient.party])]),
    [op.id],
  );
  await cast.add(
    recipient,
    mandateOf("recipient", [permit("use", op.id, [purpose], [sender.party])], []),
    [op.id],
  );
  cast.introduce(sender.name, recipient.name);
  const claim = {
    id: "urn:test:approved-claim",
    issuer: sender.party,
    subject: sender.party,
    claimType: "test",
    method: "recorded-by-authority",
    value: 1,
  };
  const credential: EvidenceItem = {
    role: "credential",
    format: "jws-compact",
    value: await signClaim(supplier.ownerKey, claim),
  };
  const changed = await signClaim(supplier.ownerKey, { ...claim, value: 2 });
  const supporting: EvidenceItem = {
    role: "representation",
    format: "jws-compact",
    value: supplier.representationJws,
  };
  const handler: OperationHandler = {
    requiresRepresentation: true,
    contentProfile: {
      vocabulary: { "output.amount": { type: "number", values: [450] } },
    },
    description: {
      ...op,
      label: "Approved delivery",
      pattern: "invoke",
      access: "represented",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    intentForInvoke: (ctx) => ({
      ...intent,
      recipient: sender.party,
      conversation: ctx.conversation.id,
      parameters: {},
    }),
    onInvoke: (ctx) => ({
      type: "deliver",
      output: { amount: 450 },
      evidence: [credential, supporting],
      intent: {
        ...intent,
        action: "distribute",
        conversation: ctx.conversation.id,
      },
    }),
  };
  const { runtime: client } = await cast.runtime(recipient.name, [handler]);
  const started = await client.startInvocation({
    peer: sender,
    operation: op,
    input: {},
    basis: { kind: "represented" },
    purpose,
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(started).toMatchObject({ disposition: "local", outbound: [{ kind: "invoke" }] });
  const recorder = new TraceRecorder();
  const supplementary = async (validUntil: string): Promise<EvidenceItem> => ({
    role: "membership",
    format: "jws-compact",
    value: await signStatement(supplier.ownerKey, "awp-statement+jws", {
      id: "urn:test:gate-membership",
      issuer: sender.party,
      subject: sender.party,
      validUntil,
    }),
  });
  const { runtime, ledger } = await cast.runtime(sender.name, [handler], [], [CONFIG_ED25519], {
    store,
    gates: {
      sink: recorder.sink(sender.actor),
      purposes: { [purpose]: ["test"] },
      ...(withSupplementary && {
        supplementaryEvidence: [await supplementary("2026-11-14T00:00:00Z")],
      }),
    },
  });
  return {
    cast,
    sender,
    client,
    started,
    runtime,
    ledger,
    recorder,
    credential,
    supporting,
    changed,
    supplementary,
  };
}

it.each([
  "added item",
  "removed item",
  "other terms",
  "other value",
  "unchanged items in a different order",
  "restart",
  "older pending entry",
] as const)("checks the evidence of an approved delivery (%s)", async (mode) => {
  const directory =
    mode === "restart" ? mkdtempSync(join(tmpdir(), "approved-delivery-")) : undefined;
  const file = directory && join(directory, "state.nq");
  const store = file ? new FileStateStore(file) : new MemoryStateStore();
  const {
    cast,
    sender,
    client,
    started,
    runtime,
    ledger,
    recorder,
    credential,
    supporting,
    changed,
  } = await approvedDeliveryFixture(store);
  let replying = runtime;
  try {
    const held = await runtime.receive(started.outbound[0]!.wire);
    expect(held.outbound.map(({ kind }) => kind)).toEqual([]);
    const pending = runtime.pendingApprovals()[0]!;
    const readBinding = () => store.load().pending[pending.actionDigest]?.releaseBinding;
    if (file) {
      runtime.close();
      replying = await AgentRuntime.create({
        ...runtime["options"],
        store: new FileStateStore(file),
      });
    }
    if (mode === "older pending entry") {
      const binding = replying["state"].pending[pending.actionDigest]!.releaseBinding!;
      delete (binding as { evidence?: unknown }).evidence;
    }
    const original = MessageNode.toNode;
    const construction = vi.spyOn(MessageNode, "toNode").mockImplementation((...args) => {
      const message = args[0];
      if (message.kind === "deliver") {
        const evidence = message.evidence ?? [];
        args[0] = {
          ...message,
          evidence:
            mode === "added item" || mode === "older pending entry"
              ? [...evidence, supporting]
              : mode === "removed item" || mode === "restart"
                ? evidence.filter((item) => item.role !== "representation")
                : mode === "other terms"
                  ? [{ ...credential, terms: { purpose: "urn:test:other-purpose" } }, supporting]
                  : mode === "other value"
                    ? [{ ...credential, value: changed }, supporting]
                    : [...evidence].reverse(),
        };
      }
      return original(...args);
    });
    const binding =
      mode === "older pending entry" || mode === "unchanged items in a different order"
        ? readBinding()
        : undefined;
    const signing = vi.spyOn(authenticity, "sign");
    try {
      const result = await replying.submitApproval(
        await cast.approval(sender.name, pending.actionDigest, pending.conversation),
      );
      if (mode === "older pending entry" || mode === "unchanged items in a different order") {
        expect(result).toMatchObject({ disposition: "accepted" });
        expect(result.outbound.map(({ kind }) => kind)).toEqual(["deliver"]);
        expect(signing).toHaveBeenCalledTimes(1);
        expect(binding).toMatchObject({
          evidence: expect.arrayContaining([
            {
              role: "credential",
              format: "jws-compact",
              valueDigest: digestBytes(credential.value),
            },
            {
              role: "representation",
              format: "jws-compact",
              valueDigest: digestBytes(supporting.value),
            },
          ]),
        });
      } else {
        expect(result).toMatchObject({
          disposition: "rejected",
          reason: "approval-mismatch",
          outbound: [],
        });
        expect(signing).not.toHaveBeenCalled();
        expect(ledger.entries().some(({ record }) => record.type === "message-out")).toBe(false);
        expect(recorder.events()).toContainEqual(
          expect.objectContaining({
            part: "outbound-gate",
            kind: "decision",
            outcome: "stop",
            reason: "approval-mismatch",
          }),
        );
      }
    } finally {
      signing.mockRestore();
      construction.mockRestore();
    }
  } finally {
    replying.close();
    client.close();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
});

it.each([
  ["without supplementary evidence", false],
  ["with supplementary evidence", true],
] as const)("finds the saved answer for an unchanged retry after restart %s", async (_, supplementary) => {
  const store = new MemoryStateStore();
  const f = await approvedDeliveryFixture(store, supplementary);
  let runtime = f.runtime;
  try {
    const request = required(f.started.outbound[0]);
    expect(await runtime.receive(request.wire)).toMatchObject({ disposition: "pending-approval" });
    const pending = required(runtime.pendingApprovals()[0]);
    const toNode = MessageNode.toNode;
    {
      using _prepared = vi
        .spyOn(MessageNode, "toNode")
        .mockImplementation((message, ...args) =>
          toNode(message.kind === "deliver" ? { ...message, evidence: [] } : message, ...args),
        );
      expect(
        await runtime.submitApproval(
          await f.cast.approval(f.sender.name, pending.actionDigest, pending.conversation),
        ),
      ).toMatchObject({ reason: "approval-mismatch", outbound: [] });
    }
    expect(store.load().approvals[pending.actionDigest]?.decision).toBe("approve");
    runtime.close();
    runtime = await AgentRuntime.create({ ...runtime["options"], store });

    expect(
      await runtime.sendMessage(pending.conversation, {
        kind: "deliver",
        body: {
          ref: request.id,
          basis: { kind: "invocation", invocation: request.id },
          operation: op,
          output: { amount: 450 },
        },
        intent: pending.intent,
        evidence: [f.credential, f.supporting],
      }),
    ).toMatchObject({ outbound: [{ kind: "deliver" }] });
    expect(runtime.pendingApprovals()).toEqual([]);
    expect(
      f.ledger.entries().filter(({ record }) => record.type === "approval-requested"),
    ).toHaveLength(1);
  } finally {
    runtime.close();
    f.client.close();
  }
});

it.each([
  ["only gate evidence is renewed", false],
  ["handler evidence also changes", true],
] as const)("resumes a delivery after restart when %s", async (_, changeSupplied) => {
  const store = new MemoryStateStore();
  const f = await approvedDeliveryFixture(store, true);
  let runtime = f.runtime;
  try {
    const held = await runtime.receive(f.started.outbound[0]!.wire);
    expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
    const pending = runtime.pendingApprovals()[0]!;
    runtime.close();

    const state = store.load();
    const updated = [{ ...f.credential, value: f.changed }, f.supporting];
    if (changeSupplied) {
      // The restart uses the saved handler reply.
      const continuation = state.pending[pending.actionDigest]!.continuation as JsonObject;
      expect(continuation.type).toBe("reply");
      (continuation.reply as JsonObject).evidence = updated as unknown as JsonObject[];
    }
    const renewed = await f.supplementary("2026-11-15T00:00:00Z");
    runtime = await AgentRuntime.create({
      ...runtime["options"],
      store: MemoryStateStore.from(state),
      gates: { ...runtime["options"].gates, supplementaryEvidence: [renewed] },
    });
    const result = await runtime.submitApproval(
      await f.cast.approval(f.sender.name, pending.actionDigest, pending.conversation),
    );
    if (changeSupplied) {
      expect(result).toMatchObject({
        disposition: "pending-approval",
        pendingApproval: { actionDigest: pending.actionDigest },
        outbound: [],
      });
      expect(f.ledger.entries().some(({ record }) => record.type === "message-out")).toBe(false);

      const request = f.started.outbound[0]!;
      const retry = await runtime.sendMessage(pending.conversation, {
        kind: "deliver",
        body: {
          ref: request.id,
          basis: { kind: "invocation", invocation: request.id },
          operation: op,
          output: { amount: 450 },
        },
        intent: pending.intent,
        evidence: updated,
      });
      expect(retry).toMatchObject({
        disposition: "pending-approval",
        pendingApproval: { actionDigest: pending.actionDigest },
        outbound: [],
      });
      const released = await runtime.submitApproval(
        await f.cast.approval(f.sender.name, pending.actionDigest, pending.conversation),
      );
      expect(released).toMatchObject({ disposition: "accepted", outbound: [{ kind: "deliver" }] });
      expect(released.outbound[0]?.message.evidence).toEqual([...updated, renewed]);
    } else {
      expect(result).toMatchObject({ disposition: "accepted", outbound: [{ kind: "deliver" }] });
      expect(result.outbound[0]?.message.evidence).toEqual([f.credential, f.supporting, renewed]);
      expect(runtime.pendingApprovals()).toEqual([]);
    }
  } finally {
    runtime.close();
    f.client.close();
  }
});

it.each([
  "unchanged",
  "added item",
  "omitted delivery evidence",
  "empty delivery evidence",
] as const)("checks the evidence of a delivery paired with acceptance (%s)", async (mode) => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, "mortgage-main");
  scenario.stopAfter = "consent";
  scenario.branches = [];
  scenario.result = undefined;
  const originalProposal = ConsumerMortgageHandler.prototype.onProposal;
  const proposal = vi
    .spyOn(ConsumerMortgageHandler.prototype, "onProposal")
    .mockImplementation(function (this: ConsumerMortgageHandler, ...args) {
      const reply = originalProposal.apply(this, args);
      if (reply.type !== "accept") return reply;
      if (mode === "empty delivery evidence") return { ...reply, deliveryEvidence: [] };
      if (mode !== "omitted delivery evidence") return reply;
      const { deliveryEvidence: _, ...accept } = reply;
      return accept;
    });
  const original = ConsumerMortgageHandler.prototype.onAgreement;
  const plan = vi
    .spyOn(ConsumerMortgageHandler.prototype, "onAgreement")
    .mockImplementation(function (this: ConsumerMortgageHandler, ...args) {
      const result = original.apply(this, args);
      if (mode !== "added item") return result;
      const delivery = result.messages?.[0];
      const evidence = delivery?.evidence;
      if (delivery?.kind !== "deliver" || !evidence?.length)
        throw new Error("Expected mortgage evidence");
      return {
        ...result,
        messages: [
          { ...delivery, evidence: [...evidence, { ...evidence[0]!, role: "authorisation" }] },
        ],
      };
    });
  try {
    const [path] = await runScenario(profile, scenario, { compare: false });
    const events = path!.trace!.events;
    expect(plan).toHaveBeenCalledTimes(1);
    const releases = (trace: typeof events) =>
      trace
        .filter(
          ({ kind, step, packet }) =>
            kind === "message-out" &&
            step === 11 &&
            (packet?.kind === "accept" || packet?.kind === "deliver"),
        )
        .map(({ packet }) => ({
          kind: packet?.kind,
          jsonld: packet?.jsonld,
          attachments: packet?.attachments,
        }));
    if (mode === "unchanged") {
      const recorded = JSON.parse(
        readFileSync(new URL("../traces/mortgage-main--baseline.json", import.meta.url), "utf8"),
      );
      expect(releases(events).map(({ kind }) => kind)).toEqual(["accept", "deliver"]);
      expect(releases(events)).toEqual(releases(recorded.events));
    } else {
      expect(releases(events).map(({ kind }) => kind)).toEqual(["accept"]);
      // The changed delivery waits for an answer of its own.
      expect(events.findLast(({ kind }) => kind === "decision")).toMatchObject({
        outcome: "ask-principal",
        reason: "approval-required",
      });
    }
  } finally {
    plan.mockRestore();
    proposal.mockRestore();
  }
}, 90_000);

it("binds an absent acceptance selection as well as its exact terms", () => {
  const message = acceptance();
  if (message.kind !== "accept") throw new Error("Expected acceptance fixture");
  const terms = { amount: 450 };
  const approved = { ...intent, parameters: { termsDigest: digestOf(terms) } };
  const binding = snapshotApprovalRelease(
    approved,
    { type: "reply", reply: { type: "accept", intent: approved } },
    { id: message.body.proposal, termsDigest: message.body.termsDigest },
    terms,
  );
  const check = (value: AnyMessage) =>
    checkApprovalRelease({
      message: MessageNode.toNode(value),
      intent: ActionIntentNode.toNode(approved),
      binding,
      termsDigest: digestOf(terms),
    });
  expect(check(message)).toBe(true);
  expect(check({ ...message, body: { ...message.body, selection: { changed: true } } })).toBe(
    false,
  );
});

it.each([
  "intent",
  "terms",
])("stops a paid mortgage acceptance with changed %s before the document signer", async (attack) => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, "mortgage-main");
  scenario.branches = [];
  scenario.stopAfter = "fee-accept-approved";
  scenario.result = undefined;
  let changedId: string | undefined;
  const original = MessageNode.toNode;
  const construction = vi.spyOn(MessageNode, "toNode").mockImplementation((...args) => {
    const message = args[0];
    if (
      message.kind === "accept" &&
      message.evidence?.some((e) => e.format === "awp-action-intent/0.1")
    ) {
      changedId = message.id;
      args[0] =
        attack === "terms"
          ? { ...message, body: { ...message.body, termsDigest: digestOf({ changed: true }) } }
          : {
              ...message,
              evidence: message.evidence.map((e) =>
                e.format === "awp-action-intent/0.1"
                  ? {
                      ...e,
                      value: JSON.stringify({
                        ...JSON.parse(e.value),
                        parameters: { termsDigest: digestOf({ changed: true }) },
                      }),
                    }
                  : e,
              ),
            };
    }
    return original(...args);
  });
  const signing = vi.spyOn(authenticity, "sign");
  try {
    const [path] = await runScenario(profile, scenario, { compare: false });
    expect(changedId).toBeDefined();
    expect(path?.trace?.events.findLast((e) => e.kind === "decision")).toMatchObject({
      outcome: "stop",
      reason: "approval-mismatch",
    });
    expect(signing.mock.calls.some(([document]) => document.id === changedId)).toBe(false);
    expect(path?.trace?.events.some((e) => e.caption.includes("records the ledger transfer"))).toBe(
      false,
    );
  } finally {
    construction.mockRestore();
    signing.mockRestore();
  }
}, 90_000);

it("checks record-backed credentials before asking approval for an agreement invocation", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "pay-an-invoice",
  );
  const invoke = scenario.script.find((step) => step.type === "invoke-agreement")!;
  if (invoke.type !== "invoke-agreement") throw new Error("Missing agreement invocation");
  const supplier = scenario.mandates.find((mandate) => mandate.agent === invoke.agent)!;
  const permission = supplier.autonomous.find((rule) => rule.target === invoke.operation)!;
  supplier.autonomous = supplier.autonomous.filter((rule) => rule !== permission);
  supplier.withApproval.push(permission);
  profile.claims.find((claim) => claim.kind === "invoice")!.recordBacked = true;
  scenario.stopAfter = invoke.id;
  scenario.branches = [];
  scenario.result = undefined;

  const [path] = await runScenario(profile, scenario, { compare: false });
  const events = path!.trace!.events;
  const stop = events.findLast(
    (event) => event.agent === invoke.agent && event.kind === "decision",
  )!;
  expect(stop).toMatchObject({ outcome: "stop", reason: "evidence-invalid" });
  expect(events).toContainEqual(
    expect.objectContaining({
      agent: invoke.agent,
      kind: "check",
      gateRun: stop.gateRun,
      part: "outbound-gate",
      check: "evidence",
      verdict: "fail",
      reason: "evidence-invalid",
    }),
  );
  expect(
    events.some(
      (event) =>
        event.agent === invoke.agent && event.step === stop.step && event.kind === "ask-principal",
    ),
  ).toBe(false);
  expect(
    events.some(
      (event) =>
        event.agent === invoke.agent &&
        event.kind === "message-out" &&
        event.packet?.kind === "invoke",
    ),
  ).toBe(false);
}, 90_000);

it("cannot use an acceptance-only approval for a delivery of the same items", () => {
  const accepted = acceptance();
  if (accepted.kind !== "accept") throw new Error("Expected acceptance");
  const scope = { ...intent, action: "distribute", parameters: { evidence: [] } };
  const delivery: AnyMessage = {
    ...accepted,
    kind: "deliver",
    body: {
      ref: accepted.body.agreement,
      basis: { kind: "agreement", agreement: accepted.body.agreement },
      operation: op,
      output: {},
    },
  };
  expect(
    checkApprovalRelease({
      message: MessageNode.toNode(delivery),
      intent: ActionIntentNode.toNode(scope),
      binding: { intentDigest: actionDigest(scope), kind: "accept", fields: { ...accepted.body } },
    }),
  ).toBe(false);
});

it("requires a released acceptance, even if the agreement is already present", () => {
  const accepted = acceptance();
  if (accepted.kind !== "accept") throw new Error("Expected acceptance");
  const { proposal, termsDigest, agreement } = accepted.body;
  const acceptanceScope = { offer: proposal, termsDigest, selection: null };
  const acceptanceIntent = { ...intent, parameters: { acceptance: acceptanceScope } };
  const deliveryIntent = { ...intent, parameters: { evidence: [], output: {} } };
  const pair = {
    ...intent,
    parameters: {
      acceptance: { ...acceptanceScope, ...identifiedAction(acceptanceIntent) },
      delivery: { ...identifiedAction(deliveryIntent), intent: deliveryIntent },
    },
  };
  const delivery: AnyMessage = {
    ...accepted,
    kind: "deliver",
    body: {
      ref: agreement,
      basis: { kind: "agreement", agreement },
      operation: op,
      output: {},
    },
  };
  const input = {
    message: MessageNode.toNode(delivery),
    intent: ActionIntentNode.toNode(pair),
    binding: {
      intentDigest: actionDigest(pair),
      kind: "accept",
      fields: { ...accepted.body },
      termsDigest,
    },
    termsDigest,
    agreement: {
      type: "agreement" as const,
      id: agreement,
      offer: proposal,
      acceptance: accepted.id,
      termsDigest,
      conversation: intent.conversation,
      operation: op,
      terms: { amount: 450 },
      offeror: accepted.to!,
      acceptor: accepted.from,
      formedAt: at,
    },
  };
  expect(checkApprovalRelease(input)).toBe(false);
  const released = { ...input, acceptanceRelease: accepted.id };
  expect(checkApprovalRelease(released)).toBe(true);
  for (const changed of [
    { ...delivery, body: { ...delivery.body, output: { answer: 1 } } },
    { ...delivery, to: { ...delivery.to, party: "urn:test:another-party" } },
    { ...delivery, body: { ...delivery.body, purpose: "urn:test:different-purpose" } },
  ]) {
    expect(
      checkApprovalRelease({
        ...released,
        message: { live: changed } as Pick<MessageNode, "live">,
      }),
    ).toBe(false);
  }
  expect(
    checkApprovalRelease({
      ...released,
      agreement: { ...released.agreement, terms: { amount: 495 } },
    }),
  ).toBe(false);
});

it("pays the fee that an approved order prescribes, under that one approval", async () => {
  let time = Date.parse("2026-10-05T09:00:00Z");
  const { obs } = await runMortgage({
    now: () => new Date(time),
    advance: (ms) => {
      time += ms;
    },
  });
  expect(obs.valuation).toMatchObject({
    samDecisionBeforeApproval: "approval-required",
    instruction: "submitted",
    samPhase: "completed",
  });
});

it("reads the answer to an acceptance again for the delivery that it covers", async () => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, "mortgage-main");
  scenario.stopAfter = "consent";
  scenario.branches = [];
  scenario.result = undefined;
  const { create } = AgentRuntime;
  const runtimes: AgentRuntime[] = [];
  using _create = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options) => {
    const runtime = await create.call(AgentRuntime, options);
    runtimes.push(runtime);
    return runtime;
  });
  await runScenario(profile, scenario, { compare: false });
  const covered = runtimes.flatMap((runtime) =>
    Object.values(runtime["state"].outbox)
      .filter(({ kind, approval }) => kind === "deliver" && approval)
      .map((entry) => ({ runtime, entry })),
  );
  expect(covered).toHaveLength(1);
  const { runtime, entry } = required(covered[0]);
  const digest = required(entry.approval);
  const first = required(runtime["state"].approvals[digest]);
  expect(entry.acceptanceEvidence).toEqual(first.releaseBinding?.evidence);
  runtime["saveOwnerAnswer"](digest, {
    ...first,
    id: "urn:approval:later",
    decision: "deny",
    releaseBinding: {
      ...required(first.releaseBinding),
      evidence: [{ role: "representation", format: "jws-compact", valueDigest: digest }],
    },
  });
  expect(runtime["entryAnswer"](entry)).toMatchObject({ id: first.id, decision: "approve" });
  const message = runtime["outboundFromEntry"](entry).message;
  expect(runtime["queuedReleaseRefusal"](entry, message, "send")).toBeUndefined();
}, 90_000);
