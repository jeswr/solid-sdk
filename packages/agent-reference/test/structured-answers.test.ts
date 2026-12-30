// AUTHORED-BY Codex GPT-6.1 Sol (sst-ans.119)
// AUTHORED-BY Codex GPT-6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { DirectHttpBinding, directHttpRequest } from "../src/bindings/direct-http.js";
import { transition } from "../src/core/conversation.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { JsonObject, Message } from "../src/core/types.js";
import { ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import { signApproval, signMandate } from "../src/mechanisms/mandate.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntime, AgentRuntimeOptions, OutboundMessage } from "../src/runtime/agent.js";
import type { EffectAdapter, HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned, mandateOf, signClaim } from "../src/scenarios/common.js";
import { domainValue, FileStateStore, MemoryStateStore } from "../src/store/state.js";
import { carriageBytes } from "../src/wire/carriage.js";
import {
  type MessagePacket,
  packetDocumentDigest,
  writeMessagePacket,
} from "../src/wire/message-packet.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const direct = { directHttp: {} };
const receipt = { activity: "urn:activity:answer", outcome: "completed" as const, final: false };
const adapter = "urn:adapter:answer";
const intent = (ctx: HandlerContext) => ({
  action: "use" as const,
  operation: operation.id,
  target: operation.id,
  recipient: ctx.peer.party,
  conversation: ctx.conversation.id,
  parameters: {},
});
const delivery = (ref: string, agreement: string): JsonObject => ({
  ref,
  basis: { kind: "agreement", agreement },
  operation,
  output: {},
});

async function admitted(peer: AgentRuntime, out: OutboundMessage) {
  const observed = vi.fn();
  await new DirectHttpBinding(peer, { onReceive: observed }).handle(
    directHttpRequest(carriageBytes(out.wire)),
  );
  expect(observed).toHaveBeenCalledWith(
    expect.objectContaining({ admitted: true, disposition: "accepted" }),
  );
}

async function fixture({
  localAccepts = false,
  automatic = false,
  effect = false,
  uncertain = false,
  hold = false,
  holdInvocation = false,
  holdAcceptance = false,
  organisationApproval = false,
} = {}) {
  const f = await controlsFixture();
  const reviewer = organisationApproval
    ? {
        party: "urn:party:structured-controller",
        key: await testKey("structured-controller"),
      }
    : undefined;
  let roleStatement: string | undefined;
  if (reviewer) {
    const directory = "urn:directory:structured-answers";
    const directoryKey = await testKey("structured-controller-directory");
    f.cast.pinIssuer(principal.name, reviewer.party, reviewer.key);
    f.cast.pinIssuer(principal.name, directory, directoryKey);
    f.cast.rule(principal.name, {
      id: "urn:rule:structured-controller",
      version: "1",
      source: directory,
      claimTypes: ["organization.role"],
      subjects: "any",
    });
    roleStatement = await signClaim(directoryKey, {
      id: "urn:claim:structured-controller",
      issuer: directory,
      subject: reviewer.party,
      claimType: "organization.role",
      method: "recorded-by-authority",
      asOf: f.now().toISOString(),
      organization: principal.party,
      role: "controller",
      subjectKey: reviewer.key.kid,
      status: "active",
      validFrom: f.now().toISOString(),
      validUntil: "2026-11-14T00:00:00Z",
    });
  }
  const third = await f.cast.add(
    { name: "third", actor: "urn:actor:third", party: "urn:party:third" },
    mandateOf("third", []),
    [operation.id],
  );
  f.cast.introduce(principal.name, "third");
  const execute = vi.fn(async () =>
    uncertain
      ? { conclusion: "uncertain" as const, reason: "awaiting provider" }
      : { conclusion: "completed" as const, observed: {} },
  );
  const reconcile = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
  const effects: EffectAdapter[] = [{ id: adapter, execute, reconcile }];
  const handler: OperationHandler = {
    ...f.handler,
    description: {
      ...f.handler.description,
      pattern: "negotiate",
      effects: [adapter],
      outcomes: [receipt.activity],
    },
    agreementDelivery: localAccepts ? "acceptor" : "offeror",
    contentProfile: {
      identifiers: ["urn:unknown"],
      vocabulary: { activity: { type: "identifier" } },
    },
    intentForProposal: intent,
    onProposal: (ctx) => ({
      type: "accept",
      intent: holdAcceptance ? { ...intent(ctx), action: "distribute" } : intent(ctx),
    }),
    onInvoke: holdInvocation
      ? (ctx) => ({ type: "deliver", output: {}, intent: { ...intent(ctx), action: "distribute" } })
      : () => ({ type: "none" }),
    onAgreement: (ctx, agreement) => ({
      requiredOutcomes: [],
      ...(automatic
        ? { messages: [{ kind: "deliver", body: delivery(agreement.id, agreement.id) }] }
        : {}),
      ...(effect
        ? {
            effects: [
              {
                adapter,
                key: "urn:effect:answer",
                activityType: receipt.activity,
                params: {},
                intent: intent(ctx),
                receipt: { final: true },
              },
            ],
          }
        : {}),
    }),
  };
  const mandateJws =
    hold || holdInvocation || holdAcceptance
      ? await signMandate(
          f.receiver.ownerKey,
          mandateOf(
            "structured-answers",
            [{ type: "permission", action: "use", target: operation.id }],
            [
              {
                type: "permission",
                action: "distribute",
                target: operation.id,
                ...(organisationApproval
                  ? {
                      id: "urn:rule:structured-approval",
                      approvals: { count: 1, roles: ["controller"], distinctFromRequester: true },
                    }
                  : {}),
              },
            ],
          )({
            owner: principal.party,
            actor: principal.actor,
            validFrom: f.now().toISOString(),
            validUntil: "2026-12-01T00:00:00Z",
          }),
        )
      : f.receiver.mandateJws;
  const make = (extra: Partial<AgentRuntimeOptions> = {}) =>
    f.make({
      handlers: [handler],
      effects,
      mandateJws,
      ...(organisationApproval
        ? {
            gates: {
              reliance: {
                id: "urn:profile:structured-controllers",
                rules: [
                  {
                    id: "urn:profile:structured-controller-role",
                    claimType: "organization.role",
                    methods: ["recorded-by-authority"],
                    maxAgeDays: 1,
                    text: "Use current directory role statements.",
                  },
                ],
              },
            },
          }
        : {}),
      ...extra,
    });
  const runtime = await make();
  const peerStore = new MemoryStateStore();
  const peerHandler: OperationHandler = {
    ...handler,
    onAgreement: () => ({ requiredOutcomes: [] }),
    onInvoke: () => ({ type: "deliver", output: {} }),
  };
  const { runtime: peer } = await f.cast.runtime(sender.name, [peerHandler], [], [CONFIG_ED25519], {
    store: peerStore,
  });
  const offeror = localAccepts ? peer : runtime;
  const acceptor = localAccepts ? runtime : peer;
  const offered = await offeror.startNegotiation({
    peer: localAccepts ? principal : sender,
    operation,
    terms: {},
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(offered).toMatchObject({ outbound: [expect.anything()] });
  const offer = required(offered.outbound[0]);
  let accepted = await acceptor.receive(offer.wire, direct);
  if (holdAcceptance) {
    expect(accepted).toMatchObject({ disposition: "pending-approval", outbound: [] });
    expect(accepted.admitted).toBeUndefined();
    expect(f.store.load().agreements).toEqual({});
    expect(f.store.load().seen[offer.id]?.disposition).toBe("pending-approval");
    accepted = await runtime.submitApproval(
      await f.cast.approval(
        principal.name,
        required(accepted.pendingApproval).actionDigest,
        offer.conversation,
      ),
    );
    expect(accepted.disposition).toBe("accepted");
  } else expect(accepted).toMatchObject({ admitted: true });
  const acceptance = required(accepted.outbound.find((out) => out.kind === "accept"));
  const agreed = await offeror.receive(acceptance.wire, { directHttp: { replyTo: offer.id } });
  expect(agreed).toMatchObject({ admitted: true });
  const conversation = offer.conversation;
  const agreement = required(f.store.load().conversations[conversation]?.agreement);
  return {
    ...f,
    runtime,
    peer,
    peerStore,
    reviewer,
    roleStatement,
    third,
    make,
    execute,
    reconcile,
    offer,
    acceptance,
    conversation,
    agreement,
    parent: localAccepts ? offer.id : acceptance.id,
    outbound: localAccepts
      ? accepted.outbound.filter((out) => out.kind !== "accept")
      : agreed.outbound,
  };
}

it.each([
  false,
  true,
])("binds an agreement-plan delivery when this agent accepted: %s", async (localAccepts) => {
  const f = await fixture({ localAccepts, automatic: true });
  const out = required(f.outbound[0]);
  expect(out.message).toMatchObject({ inReplyTo: f.parent, body: { ref: f.agreement } });
  await admitted(f.peer, out);
});

it.each([
  "automatic delivery",
  "effect receipt",
])("binds an agreement-plan %s after the owner approves a held acceptance", async (kind) => {
  const f = await fixture({
    localAccepts: true,
    holdAcceptance: true,
    automatic: kind === "automatic delivery",
    effect: kind === "effect receipt",
  });
  const out = required(f.outbound[0]);
  expect(out.kind).toBe(kind === "automatic delivery" ? "deliver" : "receipt");
  expect(out.message.inReplyTo).toBe(f.offer.id);
  expect(f.store.load().seen[f.offer.id]?.disposition).toBe("pending-approval");
  await admitted(f.peer, out);
});

it("binds a receipt to an admitted peer delivery in the same conversation", async () => {
  const f = await fixture();
  const invocation = required(
    (
      await f.runtime.invokeUnderAgreement({
        conversation: f.conversation,
        operation,
        input: {},
      })
    ).outbound[0],
  );
  const delivery = required((await f.peer.receive(invocation.wire, direct)).outbound[0]);
  expect(await f.runtime.receive(delivery.wire, direct)).toMatchObject({ admitted: true });
  expect(
    // biome-ignore lint/complexity/useLiteralKeys: a delivery reference is eligible only for receipts
    f.runtime["structuredReplyTo"](
      required(f.store.load().conversations[f.conversation]),
      delivery.id,
      "deliver",
    ),
  ).toBeUndefined();
  const out = required(
    (
      await f.runtime.sendMessage(f.conversation, {
        kind: "receipt",
        body: { ref: delivery.id, ...receipt },
      })
    ).outbound[0],
  );
  expect(out.message.inReplyTo).toBe(delivery.id);
  await admitted(f.peer, out);
});

it("binds a sendMessage delivery to the peer invocation", async () => {
  const f = await fixture();
  const invocation = required(
    (await f.peer.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound[0],
  );
  expect(await f.runtime.receive(invocation.wire, direct)).toMatchObject({ admitted: true });
  const out = required(
    (
      await f.runtime.sendMessage(f.conversation, {
        kind: "deliver",
        body: delivery(invocation.id, f.agreement),
      })
    ).outbound[0],
  );
  expect(out.message.inReplyTo).toBe(invocation.id);
  await admitted(f.peer, out);
});

it("binds a delivery to a peer invocation without an agreement", async () => {
  const f = await fixture();
  const invocation = required(
    (
      await f.peer.startInvocation({
        peer: principal,
        operation,
        input: {},
        basis: { kind: "public" },
        models: [],
        discover: false,
        configuration: CONFIG_ED25519,
      })
    ).outbound[0],
  );
  expect(await f.runtime.receive(invocation.wire, direct)).toMatchObject({ admitted: true });
  const out = required(
    (
      await f.runtime.sendMessage(invocation.conversation, {
        kind: "deliver",
        body: {
          ref: invocation.id,
          basis: { kind: "invocation", invocation: invocation.id },
          operation,
          output: {},
        },
      })
    ).outbound[0],
  );
  expect(out.message.inReplyTo).toBe(invocation.id);
  await admitted(f.peer, out);
});

it("keeps an explicit inReplyTo supplied by a caller", async () => {
  const f = await fixture();
  const invocation = required(
    (await f.peer.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound[0],
  );
  expect(await f.runtime.receive(invocation.wire, direct)).toMatchObject({ admitted: true });
  // biome-ignore lint/complexity/useLiteralKeys: exercise the private caller options without widening the API
  const out = await f.runtime["emit"](
    f.conversation,
    "receipt",
    { ref: f.agreement, ...receipt },
    { inReplyTo: invocation.id },
  );
  expect(out.message.inReplyTo).toBe(invocation.id);
  expect(out.message.inReplyTo).not.toBe(f.parent);
  await admitted(f.peer, out);
});

it("keeps a structured message's held document when it resumes", async () => {
  const f = await fixture({ hold: true });
  const held = await f.runtime.sendMessage(f.conversation, {
    kind: "receipt",
    body: { ref: f.agreement, ...receipt, observed: { note: "The fictional activity finished." } },
  });
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  const pending = required(held.pendingApproval);
  const continuation = required(f.store.load().pending[pending.actionDigest])
    .continuation as JsonObject;
  const document = continuation.document as unknown as MessagePacket;
  const digest = await packetDocumentDigest(document, "jws");
  expect(continuation.message).toMatchObject({ inReplyTo: f.parent });
  const approval = await f.cast.approval(principal.name, pending.actionDigest, f.conversation);
  f.runtime.close();
  const reopened = await f.make();
  const out = required((await reopened.submitApproval(approval)).outbound[0]);
  expect(await packetDocumentDigest(out.wire as MessagePacket, "jws")).toBe(digest);
  expect(out.message.inReplyTo).toBe(f.parent);
  await admitted(f.peer, out);
});

it.each([
  "approve",
  "deny",
  "deny, and ends first",
] as const)("keeps a queued delivery's own answer after a later answer (%s) about other evidence", async (later) => {
  const f = await fixture({ hold: true });
  const evidence = async (value: number) => [
    {
      role: "credential" as const,
      format: "jws-compact" as const,
      value: await signClaim(f.receiver.ownerKey, {
        id: "urn:claim:structured-answer",
        issuer: principal.party,
        subject: principal.party,
        claimType: "test",
        method: "recorded-by-authority",
        value,
      }),
    },
  ];
  const ask = async (value: number, ref: string = f.agreement) => {
    const held = await f.runtime.sendMessage(f.conversation, {
      kind: "deliver",
      body: delivery(ref, f.agreement),
      intent: {
        action: "distribute",
        operation: operation.id,
        target: operation.id,
        recipient: sender.party,
        conversation: f.conversation,
        parameters: {},
      },
      evidence: await evidence(value),
    });
    expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
    return required(held.pendingApproval).actionDigest;
  };
  const answer = async (digest: string, decision: "approve" | "deny", seconds = 3600) =>
    f.runtime.submitApproval(
      await signApproval(f.receiver.ownerKey, {
        type: "OwnerApproval",
        id: `urn:approval:${decision}-${seconds}`,
        issuer: principal.party,
        actor: principal.actor,
        actionDigest: digest,
        conversation: f.conversation,
        decision,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + seconds * 1000).toISOString(),
      }),
    );
  const digest = await ask(1);
  const first = required((await answer(digest, "approve")).outbound[0]);
  const invocation = required(
    (await f.peer.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound[0],
  );
  await admitted(f.runtime, invocation);
  expect(await ask(2, invocation.id)).toBe(digest);
  const second = (await answer(digest, later === "approve" ? "approve" : "deny", 60)).outbound;
  expect(second).toHaveLength(later === "approve" ? 1 : 0);

  f.runtime.close();
  if (later === "deny, and ends first") f.advance(61_000);
  const reopened = await f.make();
  for (const out of [first, ...second]) {
    expect(
      await reopened.transmit(
        {
          messageId: out.id,
          binding: "test",
          externalId: out.id,
          wireDigest: wireDigest(out.wire),
        },
        {
          send: async (_, lastCheck) => {
            lastCheck();
            return { outcome: "accepted", providerRef: out.id };
          },
        },
      ),
    ).toMatchObject({ status: "sent" });
  }
});

it("clears every unused owner answer of a cancelled question", async () => {
  const f = await fixture({ hold: true });
  // biome-ignore lint/complexity/useLiteralKeys: put answers for two lists of evidence beside each other
  const state = f.runtime["state"];
  const saved = (id: string) => ({
    id,
    decision: "approve" as const,
    validUntil: "2026-12-01T00:00:00Z",
    jws: "test",
  });
  state.approvals = {
    "sha256:a": saved("urn:approval:last"),
    "sha256:a#urn:approval:kept": saved("urn:approval:kept"),
    "sha256:a#urn:approval:used": saved("urn:approval:used"),
    "sha256:b": saved("urn:approval:other"),
  };
  state.usedApprovals["urn:approval:used"] = true;
  // biome-ignore lint/complexity/useLiteralKeys: the step that a cancelled question runs
  f.runtime["clearUnusedApprovals"]("sha256:a");
  expect(Object.keys(state.approvals)).toEqual(["sha256:a#urn:approval:used", "sha256:b"]);
});

it("keeps the direct HTTP outbox fallback before its history step is saved", async () => {
  const f = await fixture();
  const invocation = required(
    (await f.runtime.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound[0],
  );
  const reply = required((await f.peer.receive(invocation.wire, direct)).outbound[0]);
  const conv = required(f.store.load().conversations[f.conversation]);
  // biome-ignore lint/complexity/useLiteralKeys: simulate an outbox write preceding the conversation save
  f.runtime["saveConversation"]({
    ...conv,
    history: conv.history.filter((entry) => entry.id !== invocation.id),
  });
  expect(
    await f.runtime.receive(reply.wire, { directHttp: { replyTo: invocation.id } }),
  ).toMatchObject({ admitted: true, disposition: "accepted" });
});

it.each([
  "direct",
  "reconcile",
  "owed",
] as const)("binds an effect receipt after %s conclusion", async (method) => {
  const f = await fixture({ effect: true, uncertain: method !== "direct" });
  let out = required(f.outbound[0]);
  if (method !== "direct") {
    await admitted(f.peer, out);
    f.runtime.close();
    if (method === "owed") {
      // The durable point after conclusion and before its final receipt was released.
      const state = f.store.load();
      const saved = required(state.effects["urn:effect:answer"]);
      state.effects[saved.key] = {
        ...saved,
        status: "concluded",
        conclusion: "completed",
        observed: {},
        receiptSent: false,
      };
      f.store.save(state);
    }
    const reopened = await f.make();
    out = required((await reopened.recover()).outbound.find((item) => item.kind === "receipt"));
    expect(f.reconcile).toHaveBeenCalledTimes(method === "reconcile" ? 1 : 0);
  }
  expect(out.message).toMatchObject({
    inReplyTo: f.parent,
    body: { ref: f.agreement, outcome: "completed", final: true },
  });
  await admitted(f.peer, out);
});

it.each([
  false,
  true,
])("names the open replacement challenge (original replay pruned: %s)", async (pruned) => {
  const f = await fixture({ automatic: true });
  const first = required(f.outbound[0]);
  await admitted(f.peer, first);
  const challenge: Message<"challenge"> = {
    ...f.message(2),
    kind: "challenge",
    conversation: f.conversation,
    inReplyTo: first.id,
    body: {
      ref: first.id,
      reason: "structured-form-required",
      needs: {
        claim: "inspection",
        id: "urn:challenge:replacement",
        nonce: "urn:nonce:replacement",
        expiresAt: new Date(f.now().getTime() + 1000).toISOString(),
      },
    },
  };
  const changed = transition(
    required(f.peerStore.load().conversations[f.conversation]),
    {
      type: "message",
      direction: "out",
      message: challenge,
      at: f.now().toISOString(),
    },
    DEFAULT_LIMITS,
  );
  if (!changed.ok) throw new Error(changed.detail);
  // biome-ignore lint/complexity/useLiteralKeys: save the peer's challenge transition before checking its replacement
  f.peer["saveConversation"](changed.state);
  const challengeWire = await craftSigned(f.cast.get(sender.name), challenge);
  // biome-ignore lint/complexity/useLiteralKeys: the crafted challenge's sender also retains its released outbox entry
  f.peer["state"].outbox[challenge.id] = {
    id: challenge.id,
    conversation: f.conversation,
    kind: "challenge",
    toActor: principal.actor,
    createdAt: challenge.createdAt,
    wire: challengeWire,
    message: challenge,
  };
  expect(await f.runtime.receive(challengeWire, direct)).toMatchObject({ admitted: true });
  let runtime = f.runtime;
  if (pruned) {
    runtime.close();
    const state = f.store.load();
    delete state.seen[f.parent];
    f.store.save(state);
    runtime = await f.make();
  }
  const out = required(
    (
      await runtime.sendMessage(f.conversation, {
        kind: "deliver",
        body: delivery(f.agreement, f.agreement),
      })
    ).outbound[0],
  );
  expect(out.message.inReplyTo).toBe(challenge.id);
  await admitted(f.peer, out);
});

it.each([
  false,
  true,
])("binds the public receipt method when this agent accepted: %s", async (localAccepts) => {
  const f = await fixture({ localAccepts });
  const result = await f.runtime.sendReceipt(f.conversation, receipt);
  expect(result).toMatchObject({ outbound: [expect.anything()] });
  const out = required(result.outbound[0]);
  expect(out.message.inReplyTo).toBe(f.parent);
  await admitted(f.peer, out);
});

it("does not bind a receipt about this agent's own request", async () => {
  const f = await fixture();
  const invocation = required(
    (await f.runtime.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound[0],
  );
  expect(await f.peer.receive(invocation.wire, direct)).toMatchObject({ admitted: true });
  const out = required(
    (
      await f.runtime.sendMessage(f.conversation, {
        kind: "receipt",
        body: { ref: invocation.id, ...receipt },
      })
    ).outbound[0],
  );
  expect(out.message).not.toHaveProperty("inReplyTo");
  await admitted(f.peer, out);
});

it("does not name an invocation whose action is waiting for approval", async () => {
  const f = await fixture({ holdInvocation: true });
  const invocation = required(
    (
      await f.peer.invokeUnderAgreement({
        conversation: f.conversation,
        operation,
        input: {},
      })
    ).outbound[0],
  );
  const held = await f.runtime.receive(invocation.wire, direct);
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  expect(held.admitted).toBeUndefined();
  expect(f.store.load().seen[invocation.id]?.disposition).toBe("pending-approval");
  const out = required(
    (
      await f.runtime.sendMessage(f.conversation, {
        kind: "receipt",
        body: { ref: invocation.id, ...receipt },
      })
    ).outbound[0],
  );
  expect(out.message).not.toHaveProperty("inReplyTo");
  await admitted(f.peer, out);
});

it.each([
  "delivery",
  "effect receipt",
])("names an invocation in the %s after its held action is approved", async (answer) => {
  const f = await fixture({ holdInvocation: true });
  const invocation = required(
    (
      await f.peer.invokeUnderAgreement({
        conversation: f.conversation,
        operation,
        input: {},
      })
    ).outbound[0],
  );
  const held = await f.runtime.receive(invocation.wire, direct);
  const approved = await f.cast.approval(
    principal.name,
    required(held.pendingApproval).actionDigest,
    f.conversation,
  );
  f.runtime.close();
  const reopened = await f.make();
  const resumed = await reopened.submitApproval(approved);
  expect(resumed).toMatchObject({ disposition: "accepted", outbound: [expect.anything()] });
  const delivered = required(resumed.outbound[0]);
  expect(delivered.message.inReplyTo).toBe(invocation.id);
  await admitted(f.peer, delivered);
  expect(f.store.load().seen[invocation.id]?.disposition).toBe("pending-approval");
  expect(domainValue(f.store.load().domain[`_replyAdmission:${invocation.id}`])).toEqual({
    conversation: f.conversation,
    digest: required(f.store.load().seen[invocation.id]).digest,
  });
  if (answer === "effect receipt") {
    // biome-ignore lint/complexity/useLiteralKeys: exercise the effect conclusion for the approved invocation
    const effects = await reopened["runEffect"](
      f.conversation,
      {
        adapter,
        key: "urn:effect:approved-invocation",
        activityType: receipt.activity,
        params: {},
        intent: {
          action: "use",
          operation: operation.id,
          target: operation.id,
          conversation: f.conversation,
          recipient: sender.party,
          parameters: {},
        },
        receipt: { final: true },
      },
      invocation.id,
    );
    const out = required(effects[0]);
    expect(out.message.inReplyTo).toBe(invocation.id);
    await admitted(f.peer, out);
  }
});

it("marks a performed held reply through submitOrganisationApproval without changing seen", async () => {
  const f = await fixture({ holdInvocation: true, organisationApproval: true });
  expect(
    await f.runtime.admitStatements([{ jws: required(f.roleStatement) }], {
      task: f.conversation,
      taskId: f.conversation,
      operation: operation.id,
    }),
  ).toEqual({ admitted: 1, refused: 0 });
  const invocation = required(
    (
      await f.peer.invokeUnderAgreement({
        conversation: f.conversation,
        operation,
        input: {},
      })
    ).outbound[0],
  );
  const held = await f.runtime.receive(invocation.wire, direct);
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  const reviewer = required(f.reviewer);
  const resumed = await f.runtime.submitOrganisationApproval(
    await signStatement(reviewer.key, ORGANISATION_APPROVAL_TYP, {
      type: "OrganisationApproval",
      id: "urn:approval:structured-controller",
      signer: reviewer.party,
      actor: principal.actor,
      actionDigest: required(held.pendingApproval).actionDigest,
      conversation: f.conversation,
      issuedAt: f.now().toISOString(),
      validUntil: "2026-11-13T10:00:00.000Z",
    }),
  );
  expect(resumed).toMatchObject({ disposition: "accepted", outbound: [expect.anything()] });
  const delivered = required(resumed.outbound[0]);
  expect(delivered.message.inReplyTo).toBe(invocation.id);
  await admitted(f.peer, delivered);
  expect(f.store.load().seen[invocation.id]?.disposition).toBe("pending-approval");
  expect(domainValue(f.store.load().domain[`_replyAdmission:${invocation.id}`])).toEqual({
    conversation: f.conversation,
    digest: required(f.store.load().seen[invocation.id]).digest,
  });
  const receiptOut = required(
    (
      await f.runtime.sendMessage(f.conversation, {
        kind: "receipt",
        body: { ref: invocation.id, ...receipt },
      })
    ).outbound[0],
  );
  expect(receiptOut.message.inReplyTo).toBe(invocation.id);
  await admitted(f.peer, receiptOut);
});

it.each([
  "denied",
  "refused",
  "held again",
])("does not mark a held reply that is %s", async (outcome) => {
  const f = await fixture({ holdInvocation: true });
  const invocation = required(
    (
      await f.peer.invokeUnderAgreement({
        conversation: f.conversation,
        operation,
        input: {},
      })
    ).outbound[0],
  );
  const held = await f.runtime.receive(invocation.wire, direct);
  const pending = required(held.pendingApproval);
  if (outcome !== "denied") {
    const permission = {
      type: "permission" as const,
      action: "distribute" as const,
      target: operation.id,
    };
    const changed = mandateOf(
      "structured-answers",
      [{ type: "permission", action: "use", target: operation.id }],
      outcome === "held again"
        ? [
            {
              ...permission,
              id: "urn:rule:structured-second-approval",
              approvals: { count: 1, roles: ["controller"], distinctFromRequester: true },
            },
          ]
        : [],
      outcome === "refused" ? [{ ...permission, type: "prohibition" }] : [],
    )({
      owner: principal.party,
      actor: principal.actor,
      validFrom: f.now().toISOString(),
      validUntil: "2026-12-01T00:00:00Z",
    });
    expect(
      await f.runtime.reloadMandate(
        await signMandate(f.receiver.ownerKey, { ...changed, version: 2 }),
      ),
    ).toMatchObject({ ok: true });
  }
  const result = await f.runtime.submitApproval(
    await f.cast.approval(
      principal.name,
      pending.actionDigest,
      f.conversation,
      outcome === "denied" ? "deny" : "approve",
    ),
  );
  if (outcome === "held again") {
    expect(result.outbound).toEqual([]);
    expect(f.runtime.pendingApprovals()).toHaveLength(1);
  } else expect(result.outbound).toMatchObject([{ kind: "refuse" }]);
  expect(f.store.load().seen[invocation.id]?.disposition).toBe("pending-approval");
  expect(domainValue(f.store.load().domain[`_replyAdmission:${invocation.id}`])).toBeUndefined();
});

it("refuses an answer to an invocation whose release failed late", async () => {
  const f = await fixture();
  f.runtime.close();
  let writes = 0;
  const withMirror = await f.make({
    gates: { recordMirror: { flush: async () => ++writes !== 2 } },
  });
  const result = await withMirror.invokeUnderAgreement({
    conversation: f.conversation,
    operation,
    input: {},
  });
  expect(result).toMatchObject({
    disposition: "rejected",
    reason: "record-unavailable",
    outbound: [],
  });
  const id = String(
    required(f.ledger.entries().findLast(({ record }) => record.type === "message-release-aborted"))
      .record.id,
  );
  expect(f.store.load().outbox[id]).toBeUndefined();
  expect(f.store.load().conversations[f.conversation]?.history).not.toContainEqual(
    expect.objectContaining({ id }),
  );
  const wire = await craftSigned(f.cast.get(sender.name), {
    ...f.message(31),
    kind: "deliver",
    conversation: f.conversation,
    inReplyTo: id,
    body: delivery(id, f.agreement),
  });
  expect(await withMirror.receive(wire, { directHttp: { replyTo: id } })).toMatchObject({
    disposition: "rejected",
    reason: "wrong-audience",
    outbound: [],
  });
  withMirror.close();
  // Older saved states kept the invocation in the history without its outbox entry.
  const old = f.store.load();
  const conv = required(old.conversations[f.conversation]);
  old.conversations[f.conversation] = {
    ...conv,
    history: [...conv.history, { id, direction: "out", kind: "invoke", phaseAfter: conv.phase }],
  };
  f.store.save(old);
  const reopened = await f.make();
  const again = await craftSigned(f.cast.get(sender.name), {
    ...f.message(32),
    kind: "deliver",
    conversation: f.conversation,
    inReplyTo: id,
    body: delivery(id, f.agreement),
  });
  expect(await reopened.receive(again, { directHttp: { replyTo: id } })).toMatchObject({
    disposition: "rejected",
    reason: "wrong-audience",
    outbound: [],
  });
});

it.each([
  false,
  true,
])("loads an older file snapshot without release marks (erased: %s)", async (erased) => {
  const f = await fixture();
  const invocation = required(
    (
      await f.runtime.invokeUnderAgreement({
        conversation: f.conversation,
        operation,
        input: {},
      })
    ).outbound[0],
  );
  const reply = required((await f.peer.receive(invocation.wire, direct)).outbound[0]);
  f.runtime.close();
  const old = f.store.load();
  expect(old.conversations[f.conversation]?.history.every((entry) => !("released" in entry))).toBe(
    true,
  );
  if (erased) {
    delete old.outbox[invocation.id];
    delete old.recordMessages[invocation.id];
  }
  const directory = mkdtempSync(join(tmpdir(), "h119-unmarked-state-"));
  const path = join(directory, "state.nq");
  const store = new FileStateStore(path);
  let reopened: AgentRuntime | undefined;
  try {
    store.save(old);
    store.close();
    reopened = await f.make({ store: new FileStateStore(path) });
    expect(
      await reopened.receive(reply.wire, { directHttp: { replyTo: invocation.id } }),
    ).toMatchObject(
      erased
        ? { disposition: "rejected", reason: "wrong-audience" }
        : { disposition: "accepted", admitted: true },
    );
  } finally {
    reopened?.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("does not borrow a peer request from another conversation", async () => {
  const f = await fixture();
  const foreign = required(
    (
      await f.peer.startInvocation({
        peer: principal,
        operation,
        input: {},
        basis: { kind: "public" },
        models: [],
        discover: false,
        configuration: CONFIG_ED25519,
      })
    ).outbound[0],
  );
  expect(await f.runtime.receive(foreign.wire, direct)).toMatchObject({ admitted: true });
  // The release gate also scopes known identifiers to their conversation. Check the
  // binding separately so a foreign, admitted request cannot be borrowed at that boundary.
  expect(
    // biome-ignore lint/complexity/useLiteralKeys: exercise the private binding boundary without widening the API
    f.runtime["structuredReplyTo"](
      required(f.store.load().conversations[f.conversation]),
      foreign.id,
      "receipt",
    ),
  ).toBeUndefined();
});

it.each([
  "conversation",
  "unknown",
  "no agreement",
])("does not bind a receipt with %s as its reference", async (kind) => {
  const f = await fixture();
  let runtime = f.runtime;
  if (kind === "no agreement") {
    runtime.close();
    const state = f.store.load();
    const { agreement: _agreement, ...conv } = required(state.conversations[f.conversation]);
    state.conversations[f.conversation] = conv;
    f.store.save(state);
    runtime = await f.make();
  }
  const result =
    kind === "no agreement"
      ? await runtime.sendReceipt(f.conversation, receipt)
      : await runtime.sendMessage(f.conversation, {
          kind: "receipt",
          body: { ref: kind === "conversation" ? f.conversation : "urn:unknown", ...receipt },
        });
  const out = required(result.outbound[0]);
  expect(out.message).not.toHaveProperty("inReplyTo");
  await admitted(f.peer, out);
});

it.each([
  ["erased invocation", false],
  ["erased invocation", true],
  ["erased invocation", "file"],
  ["unknown", true],
  ["incoming", true],
  ["another conversation", true],
  ["another sender", true],
  ["wrong expected", true],
] as const)("direct HTTP checks a reply to an %s against retained history (reload: %s)", async (kind, reload) => {
  const f = await fixture();
  // biome-ignore lint/complexity/useLiteralKeys: use the compact carriage whose payload the erasure boundary deletes
  const invocation = await f.runtime["emit"](
    f.conversation,
    "invoke",
    {
      operation,
      input: {},
      basis: { kind: "agreement", agreement: f.agreement },
    },
    {
      compactJws: true,
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: f.conversation,
        recipient: sender.party,
        parameters: {},
      },
    },
  );
  const reply = required((await f.peer.receive(invocation.wire, direct)).outbound[0]);
  // biome-ignore lint/complexity/useLiteralKeys: run the real payload erasure without adding a public test hook
  f.runtime["erasePayloads"](new Set([invocation.id]));
  // biome-ignore lint/complexity/useLiteralKeys: persist the private erasure before reopening the reader
  f.runtime["persist"]();
  expect(f.store.load().outbox[invocation.id]).toBeUndefined();
  expect(f.store.load().recordMessages[invocation.id]).toBeUndefined();
  expect(f.store.load().conversations[f.conversation]?.history).toContainEqual(
    expect.objectContaining({ id: invocation.id, direction: "out", released: true }),
  );
  let parent = invocation.id;
  let actor = f.cast.get(sender.name);
  if (kind === "unknown") parent = "urn:never-sent";
  if (kind === "incoming") parent = f.acceptance.id;
  if (kind === "another conversation") {
    parent = required((await f.start(f.runtime)).outbound[0]).id;
  }
  if (kind === "another sender") {
    actor = f.third;
  }
  const key = actor.actorKey;
  const wire = await writeMessagePacket(
    MessageNode.toNode({
      ...reply.message,
      from: { actor: actor.identity.actor, onBehalfOf: actor.identity.party },
      inReplyTo: parent,
    }),
    {
      suite: "jws",
      key,
      verificationMethod: `urn:awp:key:${key.kid}`,
      created: f.now().toISOString(),
    },
  );
  let reopened = f.runtime;
  let directory: string | undefined;
  if (reload) {
    f.runtime.close();
    if (reload === "file") {
      directory = mkdtempSync(join(tmpdir(), "h119-released-state-"));
      const path = join(directory, "state.nq");
      const store = new FileStateStore(path);
      store.save(f.store.load());
      store.close();
      reopened = await f.make({ store: new FileStateStore(path) });
    } else reopened = await f.make();
  }
  try {
    const result = await reopened.receive(wire, {
      directHttp: { replyTo: kind === "wrong expected" ? "urn:wrong-expected" : parent },
    });
    expect(result).toMatchObject(
      kind === "erased invocation"
        ? { admitted: true, disposition: "accepted" }
        : { disposition: "rejected", reason: "wrong-audience", outbound: [] },
    );
  } finally {
    reopened.close();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
});
