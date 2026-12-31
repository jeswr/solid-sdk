// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-25b)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import {
  type ConversationState,
  isTerminal,
  openConversation,
  transition,
} from "../src/core/conversation.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { Message } from "../src/core/types.js";
import { CONFIG_ED25519, CONFIG_PUBLIC } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { Cast, craftSigned, mandateOf, signClaim } from "../src/scenarios/common.js";
import { fixingChecks } from "./helpers/checks-version.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

it("closes both sides when the responder refuses to describe itself (CORE-M-12)", async () => {
  const f = await controlsFixture();
  const asker = await f.make();
  try {
    const started = await asker.startNegotiation({
      peer: sender,
      operation,
      terms: {},
      models: [],
      discover: true,
      configuration: CONFIG_ED25519,
    });
    const { message: request, conversation } = required(started.outbound[0]);
    expect(request.kind).toBe("describe");
    const at = f.now().toISOString();
    const responder = openConversation({
      id: conversation,
      role: "responder",
      peer: principal,
      at,
    });
    const received = transition(
      responder,
      { type: "message", direction: "in", message: request, at },
      DEFAULT_LIMITS,
    );
    if (!received.ok) throw new Error(received.detail);
    const refusal: Message<"refuse"> = {
      ...f.message(1),
      conversation,
      kind: "refuse",
      inReplyTo: request.id,
      body: { ref: request.id, reason: "not-authorised" },
    };
    expect(
      transition(
        received.state,
        { type: "message", direction: "out", message: refusal, at },
        DEFAULT_LIMITS,
      ),
    ).toMatchObject({ ok: true, state: { phase: "refused" } });

    const discovering = required(asker.conversation(conversation));
    const before = structuredClone(discovering);
    expect(before.phase).toBe("discovering");
    for (const kind of ["refuse", "unsupported", "indeterminate"] as const) {
      for (const ref of [request.id, "urn:msg:unknown"]) {
        const notice: Message<typeof kind> = {
          ...request,
          id: "urn:msg:outbound-notice",
          kind,
          inReplyTo: ref,
          body: { ref, reason: "not-authorised" },
        };
        expect(
          transition(
            discovering,
            { type: "message", direction: "out", message: notice, at },
            DEFAULT_LIMITS,
          ),
        ).toMatchObject({ ok: false, reason: "protocol-violation" });
        expect(discovering).toEqual(before);
      }
    }
    const unknown = await craftSigned(f.peer, {
      ...refusal,
      id: "urn:msg:unknown-refusal",
      inReplyTo: "urn:msg:unknown",
      body: { ...refusal.body, ref: "urn:msg:unknown" },
    });
    expect(await asker.receive(unknown)).toMatchObject({
      disposition: "rejected",
      reason: "protocol-violation",
    });
    expect(asker.conversation(conversation)).toEqual(before);
    expect(await asker.receive(await craftSigned(f.peer, refusal))).toMatchObject({
      disposition: "accepted",
      admitted: true,
      phase: "refused",
    });
    expect(asker.conversation(conversation)?.phase).toBe("refused");
  } finally {
    asker.close();
  }
});

it.each([
  { cite: "unknown", kind: "refuse" },
  { cite: "another conversation", kind: "unsupported" },
  { cite: "its own describe", kind: "indeterminate" },
] as const)("rejects a closing $kind citing $cite", async ({ cite, kind }) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  try {
    const { body: _input, ...envelope } = f.message(1);
    const opening: Message<"describe"> = { ...envelope, kind: "describe", body: {} };
    const response = await runtime.receive(await craftSigned(f.peer, opening));
    expect(response).toMatchObject({ disposition: "accepted", phase: "described" });
    expect(required(response.outbound[0]).message.kind).toBe("description");
    const otherEnvelope = f.message(2);
    const other: Message<"describe"> = { ...otherEnvelope, kind: "describe", body: {} };
    const otherResponse = await runtime.receive(await craftSigned(f.peer, other));
    expect(otherResponse).toMatchObject({
      disposition: "accepted",
      phase: "described",
    });
    const before = structuredClone(required(runtime.conversation(opening.conversation)));
    const refs = {
      unknown: "urn:msg:unknown",
      "another conversation": required(otherResponse.outbound[0]).id,
      "its own describe": opening.id,
    };
    const ref = refs[cite];
    const notice: Message<typeof kind> = {
      ...opening,
      id: "urn:msg:closing",
      kind,
      inReplyTo: ref,
      body: { ref, reason: "not-authorised" },
    };
    const result = await runtime.receive(await craftSigned(f.peer, notice));
    expect(result).toMatchObject({ disposition: "rejected", reason: "protocol-violation" });
    expect(runtime.conversation(opening.conversation)).toEqual(before);
  } finally {
    runtime.close();
  }
});

it("accepts a signed unsupported notice citing our description", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  try {
    const opening: Message<"describe"> = { ...f.message(1), kind: "describe", body: {} };
    const response = await runtime.receive(await craftSigned(f.peer, opening));
    expect(response).toMatchObject({ disposition: "accepted", phase: "described" });
    const description = required(response.outbound[0]);
    expect(description.message.kind).toBe("description");
    const notice: Message<"unsupported"> = {
      ...opening,
      id: "urn:msg:unsupported",
      kind: "unsupported",
      inReplyTo: description.id,
      body: { ref: description.id, reason: "unsupported-term" },
    };
    expect(await runtime.receive(await craftSigned(f.peer, notice))).toMatchObject({
      disposition: "accepted",
      admitted: true,
      phase: "unsupported",
    });
    expect(runtime.conversation(opening.conversation)?.phase).toBe("unsupported");
  } finally {
    runtime.close();
  }
});

it.each([
  "accept",
  "deliver",
  "receipt",
] as const)("accepts a signed refusal citing our %s and clears the conversation's approval", async (kind) => {
  const f = await controlsFixture(true, false);
  const onClosed = vi.fn();
  const intent = (ctx: HandlerContext) => required(f.handler.intentForInvoke?.(ctx, {}));
  const handler: OperationHandler = {
    ...f.handler,
    description: { ...f.handler.description, pattern: "negotiate" },
    agreementDelivery: "acceptor",
    intentForProposal: intent,
    onProposal: (ctx) => ({
      type: "accept",
      intent: intent(ctx),
    }),
    onClosed,
  };
  const runtime = await f.make({ handlers: [handler] });
  const { runtime: peer } = await f.cast.runtime(sender.name, [handler]);
  try {
    const started = await peer.startNegotiation({
      peer: principal,
      operation,
      terms: {},
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    });
    const offer = required(started.outbound[0]);
    const heldAccept = await runtime.receive(offer.wire);
    expect(heldAccept.disposition).toBe("pending-approval");
    const conversation = offer.conversation;
    const accepted = await runtime.submitApproval(
      await f.cast.approval(
        principal.name,
        required(heldAccept.pendingApproval).actionDigest,
        conversation,
      ),
    );
    const accept = required(accepted.outbound[0]);
    expect(accept.message.kind).toBe("accept");
    const agreement = required(runtime.conversation(conversation)?.agreement);
    const receipt = { activity: agreement, outcome: "completed" as const, final: false };
    let cited = accept;
    if (kind === "deliver") {
      const delivery = await runtime.sendMessage(conversation, {
        kind: "deliver",
        body: { ref: agreement, operation, basis: { kind: "agreement", agreement }, output: {} },
      });
      cited = required(delivery.outbound[0]);
    } else if (kind === "receipt") {
      const report = await runtime.sendMessage(conversation, {
        kind: "receipt",
        body: { ...receipt, ref: agreement },
      });
      cited = required(report.outbound[0]);
    }
    expect(cited.message.kind).toBe(kind);
    expect(runtime.conversation(conversation)?.phase).toBe("agreed");
    const held = await runtime.sendMessage(conversation, {
      kind: "receipt",
      body: { ...receipt, ref: agreement },
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        recipient: sender.party,
        conversation,
        parameters: { followUp: true },
      },
    });
    expect(held.disposition).toBe("pending-approval");
    expect(runtime.pendingApprovals()).toHaveLength(1);

    const notice: Message<"refuse"> = {
      ...f.message(1),
      conversation,
      kind: "refuse",
      inReplyTo: cited.id,
      body: { ref: cited.id, reason: "not-authorised" },
    };
    expect(await runtime.receive(await craftSigned(f.peer, notice))).toMatchObject({
      disposition: "accepted",
      admitted: true,
      phase: "refused",
    });
    expect(runtime.conversation(conversation)?.phase).toBe("refused");
    expect(runtime.pendingApprovals()).toHaveLength(0);
    expect(onClosed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.objectContaining({ id: notice.id }) }),
      "refuse",
      "not-authorised",
    );
  } finally {
    runtime.close();
    peer.close();
  }
});

it("refuses a signed closing notice without changing the conversation", async () => {
  const now = () => new Date("2026-10-19T08:00:00Z");
  const cast = new Cast(now, {
    ids(scope) {
      let id = 0;
      return () => `urn:test:${scope}:${++id}`;
    },
  });
  const sender = await cast.add(
    { name: "sender", actor: "urn:test:sender-actor", party: "urn:test:sender-party" },
    mandateOf("deny-all", []),
    [],
  );
  const receiver = await cast.add(
    { name: "receiver", actor: "urn:test:receiver-actor", party: "urn:test:receiver-party" },
    mandateOf("deny-all", []),
    [],
  );
  cast.pin("receiver", "sender");
  const { runtime } = await cast.runtime("receiver", []);
  const { runtime: clean } = await cast.runtime("receiver", []);
  try {
    const opening: Message<"describe"> = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: "urn:test:describe",
      conversation: "urn:test:conversation",
      kind: "describe",
      from: { actor: sender.identity.actor },
      to: { actor: receiver.identity.actor },
      createdAt: now().toISOString(),
      expiresAt: "2026-10-19T09:00:00.000Z",
      body: {},
    };
    const signedOpening = await craftSigned(sender, opening);
    const opened = await runtime.receive(signedOpening);
    await clean.receive(signedOpening);
    expect(opened).toMatchObject({ disposition: "accepted", admitted: true });
    const description = required(opened.outbound[0]);
    const before = structuredClone(runtime.conversation(opening.conversation));

    const notice: Message<"refuse"> = {
      ...opening,
      id: "urn:test:closing",
      kind: "refuse",
      body: { ref: description.id, reason: "not-authorised" },
      evidence: [
        {
          role: "credential",
          format: "jws-compact",
          value: await signClaim(sender.ownerKey, {
            id: "urn:test:receipt",
            claimType: "payment-receipt",
            issuer: sender.identity.party,
            subject: receiver.identity.party,
            method: "recorded-by-authority",
            asOf: now().toISOString(),
          }),
        },
      ],
    };
    const result = await runtime.receive(await craftSigned(sender, notice));
    expect(result).toMatchObject({
      disposition: "rejected",
      reason: "source-not-authoritative",
      messageId: notice.id,
      outbound: [],
    });
    expect(result.admitted).toBeUndefined();

    const valid = await craftSigned(sender, {
      ...opening,
      id: "urn:test:valid-closing",
      kind: "refuse",
      body: notice.body,
    });
    const afterRefusal = structuredClone(runtime.conversation(opening.conversation));
    const expected = await clean.receive(valid);
    expect(expected).toMatchObject({ disposition: "accepted", admitted: true, phase: "refused" });
    expect(await runtime.receive(valid)).toMatchObject({
      disposition: expected.disposition,
      admitted: expected.admitted,
      phase: expected.phase,
    });
    expect(afterRefusal).toEqual(before);
    expect(runtime.conversation(opening.conversation)).toEqual(
      clean.conversation(opening.conversation),
    );
  } finally {
    runtime.close();
    clean.close();
  }
});

it.each([
  ["nothing", false, {}],
  ["version 0.1 of the list of checks", false, { configuration: fixingChecks("0.1") }],
  ["version 0.2 of the list of checks", true, { configuration: fixingChecks("0.2") }],
  [
    "version 0.2 under another configuration",
    false,
    {
      configuration: fixingChecks("0.1"),
      configurations: { [CONFIG_PUBLIC]: fixingChecks("0.2") },
    },
  ],
  [
    "version 0.2 under the message's configuration",
    true,
    {
      configuration: fixingChecks("0.1"),
      configurations: { [CONFIG_ED25519]: fixingChecks("0.2") },
    },
  ],
  [
    "version 0.2 under a default that the message does not name",
    false,
    { configuration: { ...fixingChecks("0.2"), pilotConfiguration: CONFIG_PUBLIC } },
  ],
])("uses the conversation check only when selected (%s)", async (_, conversationCheck, gates) => {
  const f = await controlsFixture();
  const runtime = await f.make({ gates: { ...gates, sink: f.trace.sink("receiver") } });
  await runtime.receive(await f.signed(1));
  const checks = f.trace.events().filter((e) => e.part === "inbound-gate" && e.kind === "check");
  expect(checks[0]?.check).toBe("integrity");
  if (conversationCheck)
    expect(checks[1]).toMatchObject({
      check: "conversation",
      verdict: "pass",
      reason: "fits-conversation",
    });
  else expect(checks.some((e) => e.check === "conversation")).toBe(false);
  runtime.close();
});

it("refuses a configuration whose lists don't belong together, however the host passes it", async () => {
  const f = await controlsFixture();
  const good = fixingChecks("0.2");
  const reasons = "https://answerableagents.org/ns/vocab/reason-codes/0.1";
  const bad = { ...good, vocabularies: [...required(good.vocabularies), reasons] };
  for (const gates of [
    { configuration: bad },
    { configuration: good, configurations: { [CONFIG_PUBLIC]: bad } },
  ])
    await expect(f.make({ gates })).rejects.toThrow(/reason-codes\/0\.2 and no other version/);
  (await f.make({ gates: { configuration: good } })).close();
});

it("checks and uses one copy of the configurations that the host passes", async () => {
  const f = await controlsFixture();
  const reasons = "https://answerableagents.org/ns/vocab/reason-codes/0.1";
  const mine = fixingChecks("0.2");
  const other = fixingChecks("0.2");
  const { create } = AgentRuntime;
  const spy = vi.spyOn(AgentRuntime, "create").mockImplementation((options, recorded) => {
    const making = create.call(AgentRuntime, options, recorded);
    // The host changes its own objects while the agent is still being made.
    for (const changed of [mine, other])
      Object.assign(changed, { vocabularies: [...required(changed.vocabularies), reasons] });
    return making;
  });
  const runtime = await f.make({
    gates: { configuration: mine, configurations: { [CONFIG_PUBLIC]: other } },
  });
  spy.mockRestore();
  const { configuration, configurations } = required(runtime["options"].gates);
  for (const used of [configuration, configurations?.[CONFIG_PUBLIC]])
    expect(used?.vocabularies).toEqual(fixingChecks("0.2").vocabularies);
  runtime.close();
});

/** What a receiver does with one message that opens nothing it can use, by check list. */
type Controls = Awaited<ReturnType<typeof controlsFixture>>;
async function misfits(
  message: (f: Controls) => object,
  held?: (f: Controls) => Partial<Parameters<typeof openConversation>[0]>,
  prepare?: (runtime: Awaited<ReturnType<Controls["make"]>>) => void,
) {
  const results = [];
  for (const version of ["0.1", "0.2"] as const) {
    const f = await controlsFixture();
    const runtime = await f.make({
      gates: { configuration: fixingChecks(version), sink: f.trace.sink("receiver") },
      handlers: [
        {
          ...f.handler,
          description: { ...f.handler.description, pattern: "negotiate" },
          onProposal: () => ({ type: "none" }),
        },
      ],
      limits: { maxOpenConversations: 1 },
    });
    if (held) {
      const conv = openConversation({
        id: "urn:test:only",
        role: "responder",
        peer: { actor: "urn:test:another-actor" },
        at: f.now().toISOString(),
        ...held(f),
      });
      runtime["state"].conversations[conv.id] = conv;
    }
    prepare?.(runtime);
    const wire = await craftSigned(f.peer, { ...f.message(1), ...message(f) });
    const { outbound, detail: _, ...result } = await runtime.receive(wire);
    // The explanation in words stays local under 0.2, as with every other refusal of this check.
    const replies = outbound.map(({ kind, message }) => [
      kind,
      { ...message.body, detail: undefined },
    ]);
    const verdicts = f.trace
      .events()
      .filter(({ check }) => check === "conversation")
      .map(({ verdict, reason }) => [verdict, reason]);
    const open = held && !isTerminal(Object.values(runtime["state"].conversations)[0]!.phase);
    const again = (await runtime.receive(wire)).disposition;
    results.push({ result, replies, verdicts, open, again });
    runtime.close();
  }
  const [before, now] = results as [(typeof results)[0], (typeof results)[0]];
  const { verdicts, ...outcome } = before;
  // Without a reply, the reason is only in this agent's own record. The check may find another first.
  const reason = now.replies.length ? outcome.result.reason : now.result.reason;
  expect(now).toEqual({
    ...outcome,
    result: { ...outcome.result, reason },
    verdicts: now.verdicts,
  });
  return { ...now, before: verdicts };
}
const proposal = (round: number, terms = {}, more = {}) => ({
  kind: "propose",
  body: { operation, terms, termsDigest: digestOf(terms), round, ...more },
});

it("answers an opening proposal that names an earlier offer as before", async () => {
  const { result, replies, verdicts, before } = await misfits(() =>
    proposal(1, {}, { counters: "urn:absent" }),
  );
  expect(result).toMatchObject({ reason: "protocol-violation", phase: "refused" });
  expect(replies).toMatchObject([["refuse", { reason: "protocol-violation" }]]);
  expect([before, verdicts]).toEqual([[], [["fail", "protocol-violation"]]]);
});

it("gives a later round without a conversation no reply, as before", async () => {
  const { replies, verdicts } = await misfits(() => proposal(2, {}, { counters: "urn:absent" }));
  expect(replies).toEqual([]);
  expect(verdicts).toEqual([["fail", "protocol-violation"]]);
});

it("refuses an opening invocation that answers an absent challenge, as before", async () => {
  const { replies, verdicts } = await misfits((f) => ({
    body: { ...f.message(1).body, challenge: { id: "urn:absent", nonce: "urn:absent-nonce" } },
  }));
  expect(replies).toMatchObject([["refuse", { reason: "protocol-violation" }]]);
  expect(verdicts).toEqual([["fail", "protocol-violation"]]);
});

it.each([
  ["nothing wrong", () => ({})],
  ["an earlier offer", () => proposal(1, {}, { counters: "urn:absent" })],
  ["another digest", () => proposal(1, {}, { termsDigest: digestOf({ other: 1 }) })],
])("gives one verdict for an opening with %s when no conversation is free", async (_, message) => {
  const { result, replies, verdicts } = await misfits(message, () => ({}));
  expect(result).toMatchObject({ reason: "capacity" });
  expect(replies).toEqual([]);
  expect(verdicts).toEqual([["fail", "capacity"]]);
});

it("gives one verdict at the message limit of a conversation", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({
    gates: { configuration: fixingChecks("0.2"), sink: f.trace.sink("receiver") },
  });
  const conv = openConversation({ role: "responder", at: f.now().toISOString(), ...ongoing(f) });
  const messageCount = DEFAULT_LIMITS.maxMessagesPerConversation;
  runtime["state"].conversations[conv.id] = {
    ...conv,
    configuration: CONFIG_ED25519,
    messageCount,
  };
  const result = await runtime.receive(await craftSigned(f.peer, f.message(1)));
  expect(result).toMatchObject({ disposition: "rejected", outbound: [] });
  expect(
    f.trace.events().flatMap((e) => (e.check === "conversation" ? [[e.verdict, e.reason]] : [])),
  ).toEqual([["fail", "protocol-violation"]]);
  runtime.close();
});

/** Put the one conversation of a run in the given state. */
const inState =
  (more: Partial<ConversationState>) => (runtime: Awaited<ReturnType<Controls["make"]>>) => {
    const [conv] = Object.values(runtime["state"].conversations);
    runtime["state"].conversations[conv!.id] = { ...conv!, ...more };
  };

it("names the missing agreement before the message limit", async () => {
  const { verdicts } = await misfits(
    (f) => ({
      body: { ...f.message(1).body, basis: { kind: "agreement", agreement: "urn:absent" } },
    }),
    ongoing,
    inState({ messageCount: DEFAULT_LIMITS.maxMessagesPerConversation }),
  );
  expect(verdicts).toEqual([["fail", "no-agreement"]]);
});

it("names the round limit before the message limit", async () => {
  const f = await controlsFixture();
  const offer = f.message(1).id;
  const rounds = DEFAULT_LIMITS.maxProposalRounds;
  const { result, verdicts } = await misfits(
    () => proposal(rounds + 1, {}, { counters: offer }),
    ongoing,
    (runtime) => {
      const [conv] = Object.values(runtime["state"].conversations);
      runtime["state"].conversations[conv!.id] = {
        ...conv!,
        configuration: CONFIG_ED25519,
        phase: "negotiating",
        operation,
        messageCount: DEFAULT_LIMITS.maxMessagesPerConversation,
        openProposal: { id: offer, by: "self", round: rounds, termsDigest: digestOf({}) } as never,
      };
    },
  );
  // The proposal fits the conversation, and the profile's own limit refuses it.
  expect(verdicts).toEqual([["pass", "fits-conversation"]]);
  expect(result).toMatchObject({ reason: "round-limit" });
});

it.each([
  ["in time", 1, [["pass", "fits-conversation"]]],
  ["after its deadline", 0, [["fail", "protocol-violation"]]],
  ["after its deadline with another nonce", 0, [["fail", "protocol-violation"]], "urn:other"],
] as const)("judges an answer to a challenge %s", async (_, left, wanted, nonce?: string) => {
  const challenge = { id: "urn:test:challenge", nonce: "urn:test:nonce" };
  const answer = (f: Controls) => {
    const { body } = f.message(1);
    return { body: { ...body, challenge: { ...challenge, nonce: nonce ?? challenge.nonce } } };
  };
  const f = await controlsFixture();
  const { operation: asked, input, basis } = f.message(1).body;
  const { verdicts } = await misfits(
    answer,
    ongoing,
    inState({
      configuration: CONFIG_ED25519,
      phase: "challenged",
      operation,
      invocation: "urn:test:first",
      challenge: {
        ...challenge,
        by: "self",
        expiresAt: new Date(f.now().getTime() + left).toISOString(),
        requestDigest: digestOf({ operation: asked, input, basis, purpose: null }),
      },
    }),
  );
  expect(verdicts).toEqual(wanted);
});

it("does not let a withdrawal close an offer whose exchange is past its idle limit", async () => {
  const offer = { id: "urn:test:offer", by: "peer", termsDigest: digestOf({}), round: 1 } as const;
  const { result, replies, verdicts } = await misfits(
    () => ({
      kind: "refuse",
      inReplyTo: undefined,
      body: { ref: offer.id, reason: "not-authorised", termsDigest: offer.termsDigest },
    }),
    ongoing,
    inState({
      phase: "negotiating",
      openProposal: offer,
      history: [{ id: offer.id, kind: "propose", direction: "in", phaseAfter: "negotiating" }],
      updatedAt: "2020-01-01T00:00:00.000Z",
    }),
  );
  expect(result).toMatchObject({ disposition: "rejected", reason: "protocol-violation" });
  expect(replies).toEqual([]);
  expect(verdicts).toEqual([["fail", "protocol-violation"]]);
});

it("gives the code of the finding in the reply when an opening has two faults", async () => {
  const replies = [];
  for (const version of ["0.1", "0.2"] as const) {
    const f = await controlsFixture();
    const runtime = await f.make({
      gates: { configuration: fixingChecks(version), sink: f.trace.sink("receiver") },
    });
    const message = proposal(1, {}, { counters: "urn:absent" });
    const absent = { id: "urn:test:absent", version: "0.1" };
    const { outbound } = await runtime.receive(
      await craftSigned(f.peer, {
        ...f.message(1),
        ...message,
        body: { ...message.body, operation: absent },
      }),
    );
    const verdict = f.trace.events().find(({ check }) => check === "conversation")?.reason;
    replies.push([verdict, (required(outbound[0]).message.body as { reason?: string }).reason]);
    runtime.close();
  }
  // Decision Semantics 5.2: the order of the check decides which fault the reply names.
  expect(replies).toEqual([
    [undefined, "protocol-violation"],
    ["unsupported-operation", "unsupported-operation"],
  ]);
});

it("refuses an invocation under an unknown agreement, as before", async () => {
  const { replies, verdicts } = await misfits((f) => ({
    body: { ...f.message(1).body, basis: { kind: "agreement", agreement: "urn:absent" } },
  }));
  expect(replies).toMatchObject([["refuse", { reason: "no-agreement" }]]);
  expect(verdicts).toEqual([["fail", "no-agreement"]]);
});

const ongoing = (f: Controls) => ({
  id: f.message(1).conversation,
  peer: { actor: f.message(1).from.actor, party: f.message(1).from.onBehalfOf },
});

it.each([
  ["another digest", {}, { termsDigest: digestOf({ other: 1 }) }],
  ["an offer that was replaced", {}, { ref: "urn:test:earlier-offer" }],
  ["an offer of the ended exchange", {}, {}],
  ["no digest", { reason: "conversation-closed" }, { termsDigest: undefined }],
] as const)("says of a withdrawal with %s after the end what is wrong with it", async (_, more, body) => {
  const { reason } = { reason: "protocol-violation", ...more };
  const offer = { id: "urn:test:offer", by: "peer", termsDigest: digestOf({}) } as const;
  const { result, replies, verdicts, open } = await misfits(
    () => ({
      kind: "refuse",
      body: { ref: offer.id, reason: "not-authorised", termsDigest: offer.termsDigest, ...body },
    }),
    ongoing,
    (runtime) => {
      const [conv] = Object.values(runtime["state"].conversations);
      runtime["state"].conversations[conv!.id] = {
        ...conv!,
        phase: "refused",
        openProposal: { ...offer, round: 1 },
      };
    },
  );
  expect(result).toMatchObject({ disposition: "rejected", reason });
  expect(replies).toEqual([]);
  expect(verdicts).toEqual([["fail", reason]]);
  expect(open).toBe(false);
});

it.each([
  ["our operation and basis", {}, ["pass", "fits-conversation"]],
  [
    "another operation",
    { operation: { id: "urn:test:other", version: "0.1" } },
    ["fail", "protocol-violation"],
  ],
  [
    "another basis",
    { basis: { kind: "agreement", agreement: digestOf({}) } },
    ["fail", "protocol-violation"],
  ],
] as const)("checks a delivery with %s without a handler for it", async (_, body, verdict) => {
  const request = "urn:test:request";
  const { verdicts } = await misfits(
    (f) => ({
      kind: "deliver",
      inReplyTo: request,
      body: {
        ref: request,
        operation,
        basis: { kind: "invocation", invocation: request },
        output: {},
        ...body,
      },
    }),
    (f) => ({ ...ongoing(f), role: "initiator" }),
    (runtime) => {
      const [conv] = Object.values(runtime["state"].conversations);
      runtime["handlers"].clear();
      runtime["state"].conversations[conv!.id] = {
        ...conv!,
        phase: "invoked",
        operation,
        invocation: request,
        requests: { [request]: { operation, basis: { kind: "public" }, by: "self" } },
        history: [{ id: request, kind: "invoke", direction: "out", phaseAfter: "invoked" }],
      };
    },
  );
  expect(verdicts).toEqual([verdict]);
});

it.each([
  ["the challenge in time", "urn:test:challenge", 60_000, ["pass", "fits-conversation"]],
  ["the challenge too late", "urn:test:challenge", -1, ["fail", "protocol-violation"]],
  ["the request in time", "urn:test:request", 60_000, ["fail", "protocol-violation"]],
  ["the request too late", "urn:test:request", -1, ["fail", "protocol-violation"]],
] as const)("checks a correction that answers %s", async (_, inReplyTo, left, verdict) => {
  const request = "urn:test:request";
  const { verdicts } = await misfits(
    () => ({
      kind: "deliver",
      inReplyTo,
      body: {
        ref: request,
        operation,
        basis: { kind: "invocation", invocation: request },
        output: {},
      },
    }),
    (f) => ({ ...ongoing(f), role: "initiator" }),
    (runtime) => {
      const [conv] = Object.values(runtime["state"].conversations);
      const step = (id: string, kind: "invoke" | "challenge") =>
        ({ id, kind, direction: "out", phaseAfter: "invoked" }) as const;
      runtime["state"].conversations[conv!.id] = {
        ...conv!,
        phase: "invoked",
        operation,
        invocation: request,
        requests: {
          [request]: {
            operation,
            basis: { kind: "public" },
            by: "self",
            replacementUntil: new Date(Date.parse(runtime["now"]()) + left).toISOString(),
            replacementChallenge: "urn:test:challenge",
          },
        },
        history: [step(request, "invoke"), step("urn:test:challenge", "challenge")],
      };
    },
  );
  expect(verdicts).toEqual([verdict]);
});

it("answers no misfit as if its agreement were pending", async () => {
  // Without the check the message is only told to wait, so the two lists differ here.
  const f = await controlsFixture();
  const runtime = await f.make({
    gates: { configuration: fixingChecks("0.2"), sink: f.trace.sink("receiver") },
  });
  const conv = openConversation({ role: "responder", at: f.now().toISOString(), ...ongoing(f) });
  runtime["state"].conversations[conv.id] = { ...conv, configuration: CONFIG_ED25519 };
  Object.assign(runtime, {
    commitments02: () => true,
    messageAgreementRefusal: ({ kind }: { kind: string }) =>
      kind === "invoke" ? { reason: "pending-agreement" } : undefined,
  });
  const result = await runtime.receive(
    await craftSigned(f.peer, {
      ...f.message(1),
      body: { ...f.message(1).body, operation: { id: "urn:test:absent", version: "0.1" } },
    }),
  );
  expect(result).toMatchObject({ reason: "unsupported-operation" });
  runtime.close();
});

it("ends no conversation for a proposal that can't come next", async () => {
  const { result, replies, verdicts, open } = await misfits(
    () => proposal(3, {}, { counters: "urn:absent", termsDigest: digestOf({ other: 1 }) }),
    ongoing,
  );
  expect(result).toMatchObject({ disposition: "rejected" });
  expect([replies, open]).toEqual([[], true]);
  expect(verdicts).toEqual([["fail", "terms-digest-mismatch"]]);
});

it.each([
  ["a wrong digest", "our offer", true, "urn:test:our-offer", ["refuse"], "refused"],
  ["a wrong digest", "an absent message", true, "urn:absent", [], "negotiating"],
  ["a wrong digest", "our offer", false, "urn:test:our-offer", ["refuse"], "refused"],
  ["a wrong digest", "an absent message", false, "urn:absent", [], "negotiating"],
  ["a wrong digest", "itself", true, "urn:msg:catalogue:1", [], "negotiating"],
  ["a wrong digest", "itself", false, "urn:msg:catalogue:1", [], "negotiating"],
  [
    "an operation not offered",
    "our offer",
    false,
    "urn:test:our-offer",
    ["unsupported"],
    "unsupported",
  ],
  ["an operation not offered", "an absent message", false, "urn:absent", [], "negotiating"],
  ["an operation not offered", "itself", false, "urn:msg:catalogue:1", [], "negotiating"],
] as const)("lets a counterproposal with %s close only what it answers (%s, check %s)", async (fault, _, conversationCheck, inReplyTo, kinds, phase) => {
  const f = await controlsFixture();
  const runtime = await f.make({
    gates: {
      configuration: fixingChecks(conversationCheck ? "0.2" : "0.1"),
      sink: f.trace.sink("receiver"),
    },
    handlers: [
      {
        ...f.handler,
        description: {
          ...f.handler.description,
          pattern: fault === "a wrong digest" ? "negotiate" : "invoke",
        },
        onProposal: () => ({ type: "none" }),
      },
    ],
  });
  const at = f.now().toISOString();
  const id = "urn:test:our-offer";
  const { id: conversation, peer } = ongoing(f);
  runtime["state"].conversations[conversation] = {
    ...openConversation({ id: conversation, role: "initiator", peer, at }),
    configuration: CONFIG_ED25519,
    phase: "negotiating",
    operation,
    rounds: 1,
    openProposal: { id, termsDigest: digestOf({}), by: "self", round: 1 },
    history: [{ id, kind: "propose", direction: "out", phaseAfter: "negotiating" }],
  };
  const { outbound } = await runtime.receive(
    await craftSigned(f.peer, {
      ...f.message(1),
      ...proposal(2, {}, { counters: id, termsDigest: digestOf({ other: 1 }) }),
      inReplyTo,
    }),
  );
  expect(outbound.map(({ kind }) => kind)).toEqual(kinds);
  expect(runtime.conversation(conversation)?.phase).toBe(phase);
  expect(
    f.trace.events().flatMap((e) => (e.check === "conversation" ? [[e.verdict, e.reason]] : [])),
  ).toEqual(conversationCheck ? [["fail", "terms-digest-mismatch"]] : []);
  runtime.close();
});

it("keeps an active conversation open past its original idle deadline", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({
    gates: { configuration: fixingChecks("0.2") },
    limits: { conversationTtlMs: 100 },
  });
  try {
    const started = await runtime.startNegotiation({
      peer: sender,
      operation,
      terms: {},
      models: [],
      discover: true,
      configuration: CONFIG_ED25519,
    });
    const describe = required(started.outbound[0]);
    f.advance(80);
    // Change the conversation while discovery remains open, then cross its original deadline.
    const active = required(runtime.conversation(describe.conversation));
    const saved = f.store.load();
    saved.conversations[active.id] = { ...active, updatedAt: f.now().toISOString() };
    runtime.close();
    f.store.save(saved);
    f.advance(80);
    const reopened = await f.make({
      gates: { configuration: fixingChecks("0.2") },
      limits: { conversationTtlMs: 100 },
    });
    try {
      const refusal: Message<"refuse"> = {
        ...f.message(1),
        kind: "refuse",
        conversation: active.id,
        inReplyTo: describe.id,
        body: { ref: describe.id, reason: "not-authorised" },
      };
      expect(await reopened.receive(await craftSigned(f.peer, refusal))).toMatchObject({
        admitted: true,
        phase: "refused",
      });
    } finally {
      reopened.close();
    }
  } finally {
    runtime.close();
  }
});

it("refuses an unknown operation at conversation, before source, with the usual reply", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({
    gates: { configuration: fixingChecks("0.2"), sink: f.trace.sink("receiver") },
  });
  const msg = f.message(1);
  const result = await runtime.receive(
    await craftSigned(f.peer, {
      ...msg,
      body: { ...msg.body, operation: { ...operation, id: "urn:op:unknown" } },
    }),
  );
  expect(result.reason).toBe("unsupported-operation");
  expect(result.outbound.map((out) => out.kind)).toEqual(["unsupported"]);
  expect(
    f.trace
      .events()
      .filter((e) => e.part === "inbound-gate" && e.kind === "check")
      .map((e) => [e.check, e.verdict]),
  ).toEqual([
    ["integrity", "pass"],
    ["conversation", "fail"],
  ]);
  expect(f.onInvoke).not.toHaveBeenCalled();
  runtime.close();
});

it.each([
  "stranger",
  "unknown",
  "closed",
  "operation",
  "digest",
  "reference",
] as const)("gives the first conversation failure for %s", async (mode) => {
  const f = await controlsFixture();
  const invoke = f.message(1);
  const conv = openConversation({
    id: invoke.conversation,
    role: "responder",
    configuration: CONFIG_ED25519,
    at: invoke.createdAt,
    peer: mode === "stranger" ? { actor: "urn:agent:other" } : sender,
  });
  const setup = await f.make();
  await setup.checkpoint();
  setup.close();
  const state = f.store.load();
  if (mode !== "unknown")
    state.conversations[conv.id] =
      mode === "closed" || mode === "stranger" ? { ...conv, phase: "refused" } : conv;
  f.store.save(state);
  const msg =
    mode === "unknown"
      ? {
          ...invoke,
          kind: "receipt",
          body: { ref: "urn:absent", activity: "urn:activity", outcome: "completed" },
        }
      : mode === "digest"
        ? {
            ...invoke,
            kind: "propose",
            body: { operation, terms: {}, termsDigest: "sha-256:wrong", round: 1 },
          }
        : {
            ...invoke,
            inReplyTo: "urn:absent",
            body: {
              ...invoke.body,
              operation: mode === "reference" ? operation : { ...operation, id: "urn:op:other" },
            },
          };
  const runtime = await f.make({
    handlers: [
      mode === "digest"
        ? {
            ...f.handler,
            description: { ...f.handler.description, pattern: "negotiate" },
            onProposal: () => ({ type: "none" }),
          }
        : f.handler,
    ],
    gates: { configuration: fixingChecks("0.2"), sink: f.trace.sink("receiver") },
  });
  await runtime.receive(await craftSigned(f.peer, msg));
  expect(f.trace.events().find((e) => e.check === "conversation")).toMatchObject({
    verdict: "fail",
    reason: {
      stranger: "protocol-violation",
      unknown: "protocol-violation",
      closed: "conversation-closed",
      operation: "unsupported-operation",
      digest: "terms-digest-mismatch",
      reference: "protocol-violation",
    }[mode],
  });
  expect(f.onInvoke).not.toHaveBeenCalled();
  runtime.close();
});
