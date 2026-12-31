// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it, vi } from "vitest";
import { derivedUrn, digestOf } from "../src/core/canonical.js";
import type { AnyMessage, EvidenceItem, Message } from "../src/core/types.js";
import type { GateContext } from "../src/gates/common.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { LocalDocumentResolver } from "../src/mechanisms/organizations.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { EffectAdapter, HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { craftSigned, mandateOf, newIssuer, signClaim } from "../src/scenarios/common.js";
import { BASELINE } from "../src/suites/baseline.js";
import { fixingChecks } from "./helpers/checks-version.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

async function presentOffer(
  challenge = false,
  gates: GateContext = {},
  fixture?: Awaited<ReturnType<typeof controlsFixture>>,
  evidence?: EvidenceItem[],
  leaveOpen = false,
  extraHandlers: OperationHandler[] = [],
  effect?: EffectAdapter,
) {
  const f = fixture ?? (await controlsFixture());
  const intent = (ctx: HandlerContext) => required(f.handler.intentForInvoke?.(ctx, {}));
  const handler: OperationHandler = {
    ...f.handler,
    description: { ...f.handler.description, pattern: "negotiate" },
    requiresRepresentation: true,
    agreementDelivery: challenge ? "acceptor" : "offeror",
    intentForProposal: intent,
    onProposal: (ctx) => (leaveOpen ? { type: "none" } : { type: "accept", intent: intent(ctx) }),
    ...(effect && {
      onAgreement: (ctx: HandlerContext) => ({
        requiredOutcomes: ["self" as const, "peer" as const],
        effects: [
          {
            adapter: effect.id,
            key: "effect:1",
            params: {},
            activityType: "example",
            intent: intent(ctx),
          },
        ],
      }),
    }),
  };
  const make = (trust?: TrustStore) =>
    f.make({
      ...(gates.authorityChains ? { recordPolicy: { period: "P30D" } } : {}),
      handlers: [handler, ...extraHandlers],
      ...(effect && { effects: [effect] }),
      gates: { sink: f.trace.sink("receiver"), ...gates },
      ...(trust ? { trust } : {}),
    });
  const runtime = await make();
  const representation = await signStatement(f.peer.ownerKey, TYP.representation, {
    type: "RepresentationStatement",
    id: "urn:representation:short",
    party: sender.party,
    actor: sender.actor,
    actorKid: f.peer.actorKey.kid,
    operations: [operation.id],
    issuedAt: f.now().toISOString(),
    validFrom: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 1000).toISOString(),
  });
  const offer: Message<"propose"> = {
    ...f.message(1),
    kind: "propose",
    body: {
      operation,
      terms: { purpose: "urn:purpose:quote" },
      termsDigest: digestOf({ purpose: "urn:purpose:quote" }),
      round: 1,
    },
    evidence: evidence ?? [
      { role: "representation", format: "jws-compact", value: representation },
    ],
  };
  const result = await runtime.receive(await craftSigned(f.peer, offer));
  expect(result, result.reason).toMatchObject({
    admitted: true,
    phase: leaveOpen ? "negotiating" : "agreed",
  });
  return { f, make, runtime, offer, result };
}

async function offered(...args: Parameters<typeof presentOffer>) {
  const { f, make, runtime, offer, result } = await presentOffer(...args);
  const accept = required(result.outbound[0]);
  const agreement = required(runtime.conversation(offer.conversation)?.agreement);
  return { f, make, runtime, offer, accept, agreement };
}

/** We open the negotiation, knowing only this about the peer. */
async function opened(peer: { actor: string; party?: string }, accepts = () => true) {
  const f = await controlsFixture();
  const intent = (ctx: HandlerContext) => required(f.handler.intentForInvoke?.(ctx, {}));
  const handler: OperationHandler = {
    ...f.handler,
    description: { ...f.handler.description, pattern: "negotiate" },
    intentForProposal: intent,
    onProposal: (ctx) => (accepts() ? { type: "accept", intent: intent(ctx) } : { type: "none" }),
  };
  const make = (identity: { name?: string; actor: string; party?: string } = principal) =>
    f.make({ handlers: [handler], identity });
  const runtime = await make();
  const start = await runtime.startNegotiation({
    peer,
    operation,
    terms: {},
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(start.outbound.length, start.reason ?? start.detail).toBe(1);
  return { f, make, runtime, offer: required(start.outbound[0]) };
}

async function acceptOpening(
  f: Awaited<ReturnType<typeof opened>>["f"],
  runtime: Awaited<ReturnType<typeof opened>>["runtime"],
  offer: { id: string; conversation: string },
  { party }: { party?: string } = {},
) {
  const termsDigest = digestOf({});
  const agreement = derivedUrn("agreement", { proposal: offer.id, termsDigest, selection: null });
  const accept: Message<"accept"> = {
    ...f.message(1),
    conversation: offer.conversation,
    kind: "accept",
    inReplyTo: offer.id,
    from: { actor: sender.actor, ...(party && { onBehalfOf: party }) },
    body: { proposal: offer.id, termsDigest, agreement },
  };
  const result = await runtime.receive(await craftSigned(f.peer, accept));
  expect(result, result.reason ?? result.detail).toMatchObject({ admitted: true });
  return agreement;
}

async function counterOpening(
  f: Awaited<ReturnType<typeof opened>>["f"],
  runtime: Awaited<ReturnType<typeof opened>>["runtime"],
  offer: { id: string; conversation: string },
  { party }: { party?: string } = {},
) {
  const terms = { purpose: "urn:purpose:quote" };
  const counter: Message<"propose"> = {
    ...f.message(1),
    conversation: offer.conversation,
    kind: "propose",
    inReplyTo: offer.id,
    from: { actor: sender.actor, ...(party && { onBehalfOf: party }) },
    body: { operation, terms, termsDigest: digestOf(terms), round: 2, counters: offer.id },
    ...(party && {
      evidence: [
        { role: "representation", format: "jws-compact", value: f.peer.representationJws },
      ],
    }),
  };
  const result = await runtime.receive(await craftSigned(f.peer, counter));
  expect(result, result.reason ?? result.detail).toMatchObject({ admitted: true });
  return required(runtime.conversation(offer.conversation)?.agreement);
}

it.each(
  [
    "receipt",
    "acceptance receipt from another principal",
    "deliver",
    "challenge",
    "withdrawal",
    "acceptance receipt",
  ].flatMap((kind) => [
    { kind, restart: false, early: false },
    { kind, restart: true, early: false },
    { kind, restart: false, early: true },
  ]),
)("checks the agreement principal for $kind (restart: $restart, conversation check: $early)", async ({
  kind,
  restart,
  early,
}) => {
  const acceptance = kind.startsWith("acceptance receipt");
  const wrongPrincipal = kind === "acceptance receipt from another principal";
  const gates = {
    ...((acceptance || early) && {
      configuration: fixingChecks(early ? "0.2" : "0.1", {
        ...BASELINE,
        ...(acceptance && { versions: { commitments: "0.2" } }),
      }),
    }),
    // Decision Semantics 5.2: with the conversation check the replies stay the same.
  };
  const {
    f,
    runtime: initial,
    make,
    offer,
    accept,
    agreement,
  } = await offered(kind === "challenge", gates);
  let runtime = initial;
  try {
    const conversation = offer.conversation;
    const receipt: Message<"receipt"> = {
      ...f.message(2),
      conversation,
      kind: "receipt",
      inReplyTo: accept.id,
      body: {
        ref: acceptance ? digestOf(accept.message) : agreement,
        activity: agreement,
        outcome: "completed",
        ...(!acceptance && { final: true }),
      },
    };
    const from = wrongPrincipal
      ? { actor: sender.actor, onBehalfOf: "urn:party:other" }
      : { actor: sender.actor };
    const envelope = { ...receipt, from };
    let message: AnyMessage = envelope;
    if (kind === "deliver")
      message = {
        ...envelope,
        kind,
        body: { ref: agreement, operation, basis: { kind: "agreement", agreement }, output: {} },
      };
    if (kind === "challenge") {
      const delivery = await runtime.sendMessage(conversation, {
        kind: "deliver",
        body: { ref: agreement, operation, basis: { kind: "agreement", agreement }, output: {} },
      });
      const ref = required(delivery.outbound[0]).id;
      message = {
        ...envelope,
        kind,
        inReplyTo: ref,
        body: {
          ref,
          reason: "structured-form-required",
          needs: {
            id: "urn:challenge:1",
            nonce: "urn:nonce:1",
            expiresAt: envelope.expiresAt,
            claim: "inspection",
          },
        },
      };
    }
    if (kind === "withdrawal")
      message = {
        ...envelope,
        kind: "refuse",
        body: { ref: offer.id, termsDigest: offer.body.termsDigest, reason: "not-authorised" },
      };
    const before = structuredClone(f.store.load().conversations[conversation]);
    if (restart) {
      runtime.close();
      runtime = await make();
    }

    const reason = wrongPrincipal ? "representation-invalid" : "representation-missing";
    const result = await runtime.receive(await craftSigned(f.peer, message));
    expect(result.reason).toBe(reason);
    expect(result.admitted).toBeUndefined();
    expect(result.outbound.map(({ message }) => message.kind)).toEqual(
      kind === "deliver" ? ["refuse"] : [],
    );
    expect(f.trace.events().findLast((e) => e.check === "authority")).toMatchObject({
      verdict: "fail",
      reason,
    });
    expect(
      f.ledger
        .entries()
        .findLast(({ record }) => record.type === "gate-check" && record.check === "authority")
        ?.record,
    ).toMatchObject({ verdict: "fail", reason, messageId: message.id });
    const after = f.store.load().conversations[conversation];
    if (kind === "deliver") {
      // A refused delivery ends the exchange for both sides, as any refused delivery does.
      expect(after).toMatchObject({
        phase: "refused",
        agreement,
        outcomes: required(before).outcomes,
      });
      return;
    }
    expect(after).toEqual(before);

    const corrected = { ...receipt, id: f.message(3).id };
    expect(await runtime.receive(await craftSigned(f.peer, corrected))).toMatchObject({
      admitted: true,
    });
    if (acceptance)
      expect(runtime.conversation(conversation)?.peerAcknowledgedAgreement).toBe(agreement);
    else expect(runtime.conversation(conversation)?.outcomes.peer).toBe("completed");
  } finally {
    runtime.close();
  }
});

it.each([
  { formed: "acceptance", principal: undefined, reason: "representation-missing" },
  { formed: "acceptance", principal: "urn:party:other", reason: "representation-invalid" },
  { formed: "counteroffer", principal: undefined, reason: "representation-missing" },
])("keeps the principal of the $formed when only the peer actor was known ($reason)", async (row) => {
  const { f, runtime, offer } = await opened({ actor: sender.actor });
  try {
    const { conversation } = offer;
    const form = row.formed === "acceptance" ? acceptOpening : counterOpening;
    const agreement = await form(f, runtime, offer, sender);
    const before = structuredClone(required(f.store.load().conversations[conversation]));
    expect(before.peer).toEqual({ actor: sender.actor });
    const saved = required(f.store.load().agreements[agreement]);
    const side = row.formed === "acceptance" ? saved.acceptor : saved.offeror;
    expect(side.onBehalfOf).toBe(sender.party);

    const receipt: Message<"receipt"> = {
      ...f.message(2),
      conversation,
      kind: "receipt",
      from: { actor: sender.actor, ...(row.principal && { onBehalfOf: row.principal }) },
      body: { ref: agreement, activity: agreement, outcome: "completed", final: true },
    };
    expect(await runtime.receive(await craftSigned(f.peer, receipt))).toMatchObject({
      reason: row.reason,
      outbound: [],
    });
    expect(f.store.load().conversations[conversation]).toEqual(before);
  } finally {
    runtime.close();
  }
});

it.each([
  { formed: "acceptance", form: acceptOpening },
  { formed: "counteroffer", form: counterOpening },
])("asks for no principal when the peer made the $formed for itself", async ({ form }) => {
  const { f, runtime, offer } = await opened({ actor: sender.actor, party: sender.party });
  try {
    const agreement = await form(f, runtime, offer);
    const saved = required(f.store.load().agreements[agreement]);
    const side = form === acceptOpening ? saved.acceptor : saved.offeror;
    expect(side).toEqual({ actor: sender.actor });
    const receipt: Message<"receipt"> = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "receipt",
      from: { actor: sender.actor },
      body: { ref: agreement, activity: agreement, outcome: "completed", final: true },
    };
    const result = await runtime.receive(await craftSigned(f.peer, receipt));
    expect(result, result.reason ?? result.detail).toMatchObject({ admitted: true });
  } finally {
    runtime.close();
  }
});

it("finds the peer's side by its actor when we reopen without a configured party", async () => {
  const { f, make, runtime: initial, offer } = await opened({ actor: sender.actor });
  let runtime = initial;
  try {
    const agreement = await acceptOpening(f, runtime, offer);
    expect(f.store.load().agreements[agreement]?.offeror.onBehalfOf).toBe(principal.party);
    runtime.close();
    runtime = await make({ actor: principal.actor });
    const receipt: Message<"receipt"> = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "receipt",
      from: { actor: sender.actor },
      to: { actor: principal.actor },
      body: { ref: agreement, activity: agreement, outcome: "completed", final: true },
    };
    const result = await runtime.receive(await craftSigned(f.peer, receipt));
    expect(result, result.reason ?? result.detail).toMatchObject({ admitted: true });
  } finally {
    runtime.close();
  }
});

it.each([
  { first: "us", made: undefined, by: sender.party, reason: undefined },
  { first: "us", made: undefined, by: sender.party, reason: undefined, sameId: true },
  { first: "us", made: undefined, by: undefined, reason: "representation-missing" },
  { first: "the peer", made: sender.party, by: undefined, reason: undefined },
  { first: "the peer", made: sender.party, by: undefined, reason: undefined, toOld: true },
])("checks a withdrawal against the new offer it names (first offer by $first, reason: $reason, same ID: $sameId, in reply to the old acceptance: $toOld)", async ({
  first,
  made,
  by,
  reason,
  sameId,
  toOld,
}) => {
  const offeredBy = reason ? sender.party : by;
  let accepts = true;
  const { f, runtime, offer } = await opened(
    { actor: sender.actor, party: sender.party },
    () => accepts,
  );
  try {
    const { conversation } = offer;
    const form = first === "us" ? acceptOpening : counterOpening;
    const agreement = await form(f, runtime, offer, { party: made });
    const offered = f.store.load().agreements[agreement]?.terms;
    const invoked = await runtime.invokeUnderAgreement({ conversation, operation, input: {} });
    expect(invoked.outbound.length, invoked.reason ?? invoked.detail).toBe(1);
    const ref = required(invoked.outbound[0]).id;
    const challenge: Message<"challenge"> = {
      ...f.message(2),
      conversation,
      kind: "challenge",
      from: { actor: sender.actor, ...(made && { onBehalfOf: made }) },
      inReplyTo: ref,
      body: {
        ref,
        reason: "structured-form-required",
        needs: {
          id: "urn:challenge:1",
          nonce: "urn:nonce:1",
          expiresAt: f.message(2).expiresAt,
          claim: "inspection",
        },
      },
    };
    const challenged = await runtime.receive(await craftSigned(f.peer, challenge));
    expect(challenged, `${challenged.reason} ${challenged.detail}`).toMatchObject({
      admitted: true,
    });
    accepts = false;
    const terms = { purpose: "urn:purpose:other" };
    const proposal: Message<"propose"> = {
      ...f.message(3),
      ...(sameId && { id: required(f.store.load().agreements[agreement]).offer }),
      conversation,
      kind: "propose",
      body: { operation, terms, termsDigest: digestOf(terms), round: 1 },
      from: { actor: sender.actor, ...(offeredBy && { onBehalfOf: offeredBy }) },
      ...(offeredBy && {
        evidence: [
          { role: "representation", format: "jws-compact", value: f.peer.representationJws },
        ],
      }),
    };
    const proposed = await runtime.receive(await craftSigned(f.peer, proposal));
    if (sameId) {
      // The identifier belongs to our first offer.
      expect(proposed).toMatchObject({ disposition: "rejected", reason: "replay-conflict" });
      expect(f.store.load().agreements[agreement]?.terms).toEqual(offered);
      return;
    }
    expect(proposed, `${proposed.reason} ${proposed.detail}`).toMatchObject({ admitted: true });
    const withdrawal: Message<"refuse"> = {
      ...f.message(4),
      conversation,
      kind: "refuse",
      from: { actor: sender.actor, ...(by && { onBehalfOf: by }) },
      inReplyTo: toOld ? required(f.store.load().agreements[agreement]).acceptance : proposal.id,
      body: { ref: proposal.id, termsDigest: digestOf(terms), reason: "not-authorised" },
    };
    const result = await runtime.receive(await craftSigned(f.peer, withdrawal));
    // The side that made the new offer says nothing about the acceptance of the old one.
    expect(runtime.conversation(conversation)?.peerAcknowledgedAgreement).toBeUndefined();
    if (reason) expect(result.reason).toBe(reason);
    else expect(result, result.reason ?? result.detail).toMatchObject({ admitted: true });
    expect(f.store.load().agreements[agreement]).toBeDefined();
    expect(f.ledger.entries().map(({ record }) => record.type)).not.toContain("agreement-voided");
  } finally {
    runtime.close();
  }
});

it("refuses a withdrawal for a principal when the offeror acted for itself", async () => {
  const { f, runtime, offer } = await opened({ actor: sender.actor, party: sender.party });
  try {
    const agreement = await counterOpening(f, runtime, offer);
    const saved = required(f.store.load().agreements[agreement]);
    const before = structuredClone(f.store.load().conversations[offer.conversation]);
    const withdrawal: Message<"refuse"> = {
      ...f.message(2),
      conversation: offer.conversation,
      from: { actor: sender.actor, onBehalfOf: "urn:party:other" },
      inReplyTo: saved.acceptance,
      kind: "refuse",
      body: { ref: saved.offer, termsDigest: saved.termsDigest, reason: "not-authorised" },
    };
    expect(await runtime.receive(await craftSigned(f.peer, withdrawal))).toMatchObject({
      reason: "representation-invalid",
    });
    expect(f.store.load().conversations[offer.conversation]).toEqual(before);
  } finally {
    runtime.close();
  }
});

it.each([
  {
    made: "itself",
    known: { actor: sender.actor, party: sender.party },
    party: undefined,
    kind: "receipt" as const,
  },
  {
    made: "its principal",
    known: { actor: sender.actor },
    party: sender.party,
    kind: "indeterminate" as const,
  },
  {
    made: "itself",
    known: { actor: sender.actor, party: sender.party },
    party: undefined,
    kind: "indeterminate" as const,
    other: "urn:party:other",
  },
])("checks who answered before a withdrawal: made for $made, $kind, other principal: $other", async (row) => {
  const { f, runtime, offer } = await opened(row.known);
  try {
    const agreement = await counterOpening(f, runtime, offer, { party: row.party });
    const saved = required(f.store.load().agreements[agreement]);
    const envelope = {
      conversation: offer.conversation,
      from: { actor: sender.actor },
      inReplyTo: saved.acceptance,
    };
    const answer: AnyMessage =
      row.kind === "receipt"
        ? {
            ...f.message(2),
            ...envelope,
            kind: "receipt",
            body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
          }
        : {
            ...f.message(2),
            ...envelope,
            from: { actor: sender.actor, ...(row.other && { onBehalfOf: row.other }) },
            kind: "indeterminate",
            body: { ref: saved.acceptance, reason: "unsupported-term" },
          };
    const answered = await runtime.receive(await craftSigned(f.peer, answer));
    expect(answered, answered.reason ?? answered.detail).toMatchObject({ admitted: true });
    const withdrawal: Message<"refuse"> = {
      ...f.message(3),
      ...envelope,
      from: { actor: sender.actor, ...(row.party && { onBehalfOf: row.party }) },
      kind: "refuse",
      body: { ref: saved.offer, termsDigest: saved.termsDigest, reason: "not-authorised" },
    };
    const result = await runtime.receive(await craftSigned(f.peer, withdrawal));
    // Only an answer for a principal of the exchange keeps the agreement.
    if (row.other) expect(result).toMatchObject({ admitted: true });
    else
      expect(result).toMatchObject({
        reason: "protocol-violation",
        detail: "the offeror already acknowledged the acceptance",
      });
  } finally {
    runtime.close();
  }
});

it.each([
  { by: undefined, admitted: true },
  { by: sender.party, admitted: false },
])("counts an answer for $by when the agreement is not installed", async ({ by, admitted }) => {
  const {
    f,
    make,
    runtime: first,
    offer,
  } = await opened({
    actor: sender.actor,
    party: sender.party,
  });
  let runtime = first;
  try {
    const agreement = await counterOpening(f, runtime, offer, { party: sender.party });
    runtime.close();
    const state = f.store.load();
    const saved = required(state.agreements[agreement]);
    delete state.agreements[agreement];
    f.store.save(state);
    runtime = await make();
    const { conversation } = offer;
    const answer: Message<"indeterminate"> = {
      ...f.message(2),
      conversation,
      kind: "indeterminate",
      from: { actor: sender.actor, ...(by && { onBehalfOf: by }) },
      inReplyTo: required(saved.acceptance),
      body: { ref: required(saved.acceptance), reason: "unsupported-term" },
    };
    const answered = await runtime.receive(await craftSigned(f.peer, answer));
    expect(answered, answered.reason ?? answered.detail).toMatchObject({ admitted: true });
    const withdrawal: Message<"refuse"> = {
      ...f.message(3),
      conversation,
      kind: "refuse",
      inReplyTo: required(saved.acceptance),
      body: { ref: saved.offer, termsDigest: saved.termsDigest, reason: "not-authorised" },
    };
    const result = await runtime.receive(await craftSigned(f.peer, withdrawal));
    if (admitted) expect(result, result.reason ?? result.detail).toMatchObject({ admitted });
    else
      expect(result).toMatchObject({
        detail: "the offeror already acknowledged the acceptance",
      });
  } finally {
    runtime.close();
  }
});

it.each([
  "no statement",
  "statement for another operation",
  "statement",
  "actor only",
  "unsigned",
])("checks representation for a public invocation with %s", async (mode) => {
  const f = await controlsFixture();
  const runtime = await f.make({ handlers: [{ ...f.handler, requiresRepresentation: true }] });
  try {
    const statement =
      mode === "statement"
        ? f.peer.representationJws
        : await signStatement(f.peer.ownerKey, TYP.representation, {
            type: "RepresentationStatement",
            id: "urn:representation:other",
            party: sender.party,
            actor: sender.actor,
            actorKid: f.peer.actorKey.kid,
            operations: ["urn:op:other"],
            issuedAt: f.now().toISOString(),
            validFrom: f.now().toISOString(),
            validUntil: new Date(f.now().getTime() + 1000).toISOString(),
          });
    const message = {
      ...f.message(1),
      ...(mode === "actor only" && { from: { actor: sender.actor } }),
      ...(mode.startsWith("statement") && {
        evidence: [{ role: "representation", format: "jws-compact", value: statement }],
      }),
    };
    const wire = mode === "unsigned" ? f.unsigned(1) : await craftSigned(f.peer, message);
    const result = await runtime.receive(wire);
    if (mode === "no statement" || mode === "statement for another operation") {
      expect(result.reason).toBe(
        mode === "no statement" ? "representation-missing" : "representation-out-of-scope",
      );
      expect(result.outbound[0]?.message.kind).toBe(
        mode === "no statement" ? "refuse" : "challenge",
      );
      expect(f.onInvoke).not.toHaveBeenCalled();
    } else {
      expect(result, result.reason ?? result.detail).toMatchObject({ admitted: true });
      expect(f.onInvoke).toHaveBeenCalledOnce();
    }
  } finally {
    runtime.close();
  }
});

it.each([
  "deliver",
  "receipt",
  "challenge",
  "withdrawal",
  "refuse",
  "unsupported",
  "indeterminate",
] as const)("checks the earlier representation for %s after expiry", async (kind) => {
  const { f, runtime, offer, accept, agreement } = await offered(kind === "challenge");
  try {
    const ref = accept.id;
    const envelope = { ...f.message(2), conversation: offer.conversation, inReplyTo: ref };
    const messages: Record<typeof kind, AnyMessage> = {
      deliver: {
        ...envelope,
        kind: "deliver",
        body: { ref: agreement, operation, basis: { kind: "agreement", agreement }, output: {} },
      },
      receipt: {
        ...envelope,
        kind: "receipt",
        body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
      },
      challenge: {
        ...envelope,
        kind: "challenge",
        body: {
          ref,
          reason: "structured-form-required",
          needs: {
            id: "urn:challenge:1",
            nonce: "urn:nonce:1",
            expiresAt: envelope.expiresAt,
            claim: "inspection",
          },
        },
      },
      withdrawal: {
        ...envelope,
        kind: "refuse",
        body: { ref: offer.id, termsDigest: offer.body.termsDigest, reason: "not-authorised" },
      },
      refuse: { ...envelope, kind: "refuse", body: { ref, reason: "not-authorised" } },
      unsupported: { ...envelope, kind: "unsupported", body: { ref, reason: "unsupported-term" } },
      indeterminate: {
        ...envelope,
        kind: "indeterminate",
        body: { ref, reason: "not-authorised" },
      },
    };
    if (kind === "challenge") {
      const request = await runtime.sendMessage(offer.conversation, {
        kind: "deliver",
        body: { ref: agreement, operation, output: {}, basis: { kind: "agreement", agreement } },
      });
      const id = required(request.outbound[0]).id;
      if (messages.challenge.kind !== "challenge") throw new Error("Expected challenge");
      messages.challenge = {
        ...messages.challenge,
        inReplyTo: id,
        body: { ...messages.challenge.body, ref: id },
      };
    }
    const before = structuredClone(runtime.conversation(offer.conversation));
    f.advance(1000);
    const start = f.trace.events().length;
    const result = await runtime.receive(await craftSigned(f.peer, messages[kind]));
    const authority = f.trace
      .events()
      .slice(start)
      .find((e) => e.check === "authority");
    if (kind === "refuse" || kind === "unsupported" || kind === "indeterminate") {
      expect(result).toMatchObject({ admitted: true });
      expect(authority).toMatchObject({ verdict: "not-applicable", reason: "no-action" });
    } else {
      expect({ authority, result }).toMatchObject({
        authority: { verdict: "fail", reason: "representation-expired" },
        result: { reason: "representation-expired" },
      });
      const saved = f.store.load().conversations[offer.conversation];
      if (kind === "deliver") {
        const reply = required(result.outbound[0]);
        expect(result.outbound.map((out) => out.message.kind)).toEqual(["refuse"]);
        expect(saved).toEqual({
          ...before,
          phase: "refused",
          closedReason: "representation-expired",
          updatedAt: f.now().toISOString(),
          messageCount: required(before).messageCount + 1,
          history: [
            ...required(before).history,
            { id: reply.id, direction: "out", kind: "refuse", phaseAfter: "refused" },
          ],
        });
      } else {
        expect(result.outbound).toEqual([]);
        expect(saved).toEqual(before);
      }
    }
  } finally {
    runtime.close();
  }
});

it.each([
  ["a valid replacement", {}, undefined],
  ["another operation", { operations: ["urn:op:other"] }, "representation-expired"],
  ["another agent", { actor: "urn:agent:other" }, "representation-expired"],
  ["another principal", { party: "urn:party:other" }, "representation-expired"],
  ["an expired replacement", { validUntil: "short" }, "representation-expired"],
] as const)("judges %s that a receipt shows after the first mandate expired (AU-7)", async (_, change, reason) => {
  const { f, runtime, make, offer, agreement } = await offered();
  const start = f.now().getTime();
  const receipt = async (nonce: number, evidence?: EvidenceItem[]) =>
    craftSigned(f.peer, {
      ...f.message(nonce),
      conversation: offer.conversation,
      kind: "receipt",
      body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
      ...(evidence ? { evidence } : {}),
    } as Message<"receipt">);
  f.advance(1000);
  const replacement = await signStatement(f.peer.ownerKey, TYP.representation, {
    type: "RepresentationStatement",
    id: "urn:representation:next",
    party: sender.party,
    actor: sender.actor,
    actorKid: f.peer.actorKey.kid,
    operations: [operation.id],
    issuedAt: new Date(start).toISOString(),
    validFrom: new Date(start).toISOString(),
    ...change,
    validUntil: new Date(start + ("validUntil" in change ? 500 : 60_000)).toISOString(),
  });
  const shown = await runtime.receive(
    await receipt(2, [{ role: "representation", format: "jws-compact", value: replacement }]),
  );
  runtime.close();
  if (reason) {
    expect(shown.admitted).toBeUndefined();
    expect(shown.reason).toBe(reason);
    return;
  }
  expect(shown, shown.reason).toMatchObject({ admitted: true });
  expect(f.trace.events().findLast((e) => e.check === "authority")).toMatchObject({
    verdict: "pass",
    rule: { id: "urn:representation:next" },
  });
  // It is now the mandate accepted earlier, also after a restart.
  f.store.save(stateFromRdf(stateDataset(f.store.load())));
  const reopened = await make();
  try {
    expect(await reopened.receive(await receipt(3))).toMatchObject({ admitted: true });
  } finally {
    reopened.close();
  }
});

it.each([
  ["the agreement names", "sender", "agreement"],
  ["the agreement names", "other", "agreement"],
  ["the earlier mandate names", "sender", "mandate"],
  ["the earlier mandate names", "other", "mandate"],
] as const)("holds a later mandate to the principal that %s, shown by %s (AU-7)", async (_, who, from) => {
  const f = await controlsFixture();
  const other = { name: "other", actor: "urn:agent:other", party: "urn:party:other" };
  const { ownerKey } = await f.cast.add(other, mandateOf("other", []), []);
  f.cast.introduce(principal.name, other.name);
  const second = { ...operation, id: "urn:op:second" };
  const { runtime, make, offer, agreement } = await offered(false, {}, f);
  runtime.close();
  // The receiver knows the agent's key, and not for whom it acts.
  const data = required(f.cast.trust.get(principal.name));
  f.cast.trust.set(principal.name, {
    ...data,
    keys: data.keys.map((key) =>
      key.kid === f.peer.actorKey.kid ? { ...key, party: undefined } : key,
    ),
  });
  const state = f.store.load();
  const conv = required(state.conversations[offer.conversation]);
  const ref = "urn:request:second";
  state.conversations[conv.id] = {
    ...conv,
    peer: { actor: sender.actor },
    requests: {
      [ref]: { by: "self", operation: second, basis: { kind: "agreement", agreement } },
    },
  };
  const formed = required(state.agreements[agreement]);
  // The mandate names the sender's principal, and the agreement, when it names one, the other.
  state.agreements[agreement] = {
    ...formed,
    offeror: {
      actor: sender.actor,
      ...(from === "agreement" ? { onBehalfOf: other.party } : {}),
    },
  };
  f.store.save(stateFromRdf(stateDataset(state)));
  const reopened = await make();
  const party = who === "other" ? other.party : sender.party;
  const shows = async (nonce: number, operations: string[]) =>
    reopened.receive(
      await craftSigned(f.peer, {
        ...f.message(nonce),
        conversation: conv.id,
        from: { actor: sender.actor, onBehalfOf: party },
        kind: "receipt",
        body: { ref, activity: ref, outcome: "completed", final: false },
        evidence: [
          {
            role: "representation",
            format: "jws-compact",
            value: await signStatement(
              who === "other" ? ownerKey : f.peer.ownerKey,
              TYP.representation,
              {
                type: "RepresentationStatement",
                id: `urn:representation:${nonce}`,
                party,
                actor: sender.actor,
                actorKid: f.peer.actorKey.kid,
                operations,
                issuedAt: f.now().toISOString(),
                validFrom: f.now().toISOString(),
                validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
              },
            ),
          },
        ],
      } as Message<"receipt">),
    );
  try {
    // One that covers only the message, or only the agreement, takes nobody's place.
    for (const [index, operations] of [[second.id], [operation.id]].entries())
      expect((await shows(index + 2, operations)).admitted).toBeUndefined();
    const both = await shows(4, [operation.id, second.id]);
    if ((who === "other") === (from === "agreement"))
      expect(both, both.reason).toMatchObject({ admitted: true });
    else {
      expect(both.admitted).toBeUndefined();
      expect(both.reason).toBe("representation-invalid");
    }
  } finally {
    reopened.close();
  }
});

it.each([
  ["no mandate", undefined, "representation-missing"],
  ["one for something else", ["urn:op:other"], "representation-out-of-scope"],
] as const)("needs a mandate with each invocation, whatever was shown earlier: %s", async (_, operations, reason) => {
  const { f, runtime, offer, agreement } = await offered();
  try {
    const result = await runtime.receive(
      await craftSigned(f.peer, {
        ...f.message(2),
        conversation: offer.conversation,
        kind: "invoke",
        body: { operation, input: {}, basis: { kind: "agreement", agreement } },
        ...(operations
          ? {
              evidence: [
                {
                  role: "representation",
                  format: "jws-compact",
                  value: await signStatement(f.peer.ownerKey, TYP.representation, {
                    type: "RepresentationStatement",
                    id: "urn:representation:else",
                    party: sender.party,
                    actor: sender.actor,
                    actorKid: f.peer.actorKey.kid,
                    operations,
                    issuedAt: f.now().toISOString(),
                    validFrom: f.now().toISOString(),
                    validUntil: new Date(f.now().getTime() + 60_000).toISOString(),
                  }),
                },
              ],
            }
          : {}),
      } as Message<"invoke">),
    );
    expect(result.admitted).toBeUndefined();
    expect(f.trace.events().findLast((e) => e.check === "authority")?.reason).toBe(reason);
    expect(f.onInvoke).not.toHaveBeenCalled();
  } finally {
    runtime.close();
  }
});

it("judges a later message by the offer's mandate after a stop before the offer was finished", async () => {
  const f = await controlsFixture();
  let saved: ReturnType<typeof f.store.load> | undefined;
  // The process stops while the agreed work runs: what is saved by then is all that is left.
  const execute = vi.fn(async () => {
    saved ??= structuredClone(f.store.load());
    return { conclusion: "completed" as const, observed: {} };
  });
  const { make, runtime, offer, agreement } = await offered(false, {}, f, undefined, false, [], {
    id: "urn:test:work",
    execute,
    reconcile: vi.fn(),
  });
  runtime.close();
  const partWay = required(saved);
  expect(partWay.seen[offer.id]).toMatchObject({ disposition: "processing" });
  expect(partWay.recordMessages[offer.id]).toMatchObject({ credentialsAdmitted: false });
  f.store.save(partWay);
  const reopened = await make();
  try {
    const receipt: Message<"receipt"> = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "receipt",
      body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
    };
    const result = await reopened.receive(await craftSigned(f.peer, receipt));
    expect(result, result.reason).toMatchObject({ admitted: true });
    f.advance(1000);
    const late: Message<"receipt"> = {
      ...receipt,
      ...f.message(3),
      kind: "receipt",
      conversation: offer.conversation,
      body: receipt.body,
    };
    expect(await reopened.receive(await craftSigned(f.peer, late))).toMatchObject({
      reason: "representation-expired",
    });
  } finally {
    reopened.close();
  }
});

it.each([
  "the operation fails",
  "the answer cannot be recorded",
])("keeps no mandate from an offer that is rejected after the gate admitted it: %s", async (cause) => {
  const f = await controlsFixture();
  let down = false;
  const intent = (ctx: HandlerContext) => required(f.handler.intentForInvoke?.(ctx, {}));
  const runtime = await f.make({
    gates: {
      sink: f.trace.sink("receiver"),
      recordMirror: {
        flush: async () => {
          if (down) throw new Error("mirror unavailable");
          return true;
        },
      },
    },
    handlers: [
      {
        ...f.handler,
        description: { ...f.handler.description, pattern: "negotiate" },
        requiresRepresentation: true,
        intentForProposal: intent,
        onProposal: (ctx) => {
          if (cause === "the operation fails") ctx.record({ type: "implementation-statement" });
          down = true;
          return { type: "accept", intent: intent(ctx) };
        },
      },
    ],
  });
  try {
    const terms = { purpose: "urn:purpose:quote" };
    const offer: Message<"propose"> = {
      ...f.message(1),
      kind: "propose",
      body: { operation, terms, termsDigest: digestOf(terms), round: 1 },
      evidence: [
        { role: "representation", format: "jws-compact", value: f.peer.representationJws },
      ],
    };
    const result = await runtime.receive(await craftSigned(f.peer, offer));
    expect(result).toMatchObject({ disposition: "rejected" });
    const saved = f.store.load();
    expect(
      f.ledger
        .entries()
        .some(({ record }) => record.type === "gate-decision" && record.outcome === "admit"),
    ).toBe(true);
    expect(saved.recordMessages[offer.id]).toMatchObject({ credentialsAdmitted: false });
    expect(saved.recordMessages[offer.id]).not.toHaveProperty("representationIndex");
  } finally {
    runtime.close();
  }
});

it("leaves the agreement open when the last required receipt is refused", async () => {
  const { f, runtime, make, offer, agreement } = await offered();
  runtime.close();
  const state = f.store.load();
  const before = {
    ...required(state.conversations[offer.conversation]),
    requiredOutcomes: ["peer" as const],
  };
  state.conversations[offer.conversation] = before;
  f.store.save(state);
  const reopened = await make();
  try {
    f.advance(1000);
    const result = await reopened.receive(
      await craftSigned(f.peer, {
        ...f.message(2),
        conversation: offer.conversation,
        kind: "receipt",
        body: { ref: agreement, activity: agreement, outcome: "completed", final: true },
      }),
    );
    expect(result.reason).toBe("representation-expired");
    expect(f.store.load().conversations[offer.conversation]).toEqual(before);
  } finally {
    reopened.close();
  }
});

it.each([
  "current",
  "expired",
  "missing",
  "blocked",
  "key-changed",
  "different-operation",
  "receipt-for-different-operation",
  "wrong-party",
] as const)("checks a %s representation after restart", async (status) => {
  const { f, offer, agreement, runtime, make } = await offered();
  runtime.close();
  const state = f.store.load();
  if (status === "missing") delete state.recordMessages[offer.id];
  const data = required(f.cast.trust.get("receiver"));
  const { key } = await generateSigningKey("EdDSA");
  const trust = await TrustStore.load({
    ...data,
    ...(status === "blocked" && {
      blockedKeys: [{ kid: f.peer.ownerKey.kid, from: f.now().toISOString() }],
    }),
    keys: [
      ...data.keys,
      {
        role: "actor",
        subject: sender.actor,
        party: sender.party,
        kid: key.kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
      },
    ],
  });
  if (status === "expired") f.advance(1000);
  const requested =
    status === "different-operation" || status === "receipt-for-different-operation"
      ? { ...operation, id: "urn:op:other" }
      : operation;
  const ref = "urn:request:later";
  const conv = required(state.conversations[offer.conversation]);
  state.conversations[conv.id] = {
    ...conv,
    requests: {
      ...conv.requests,
      [ref]: { by: "self", operation: requested, basis: { kind: "agreement", agreement } },
    },
  };
  f.store.save(stateFromRdf(stateDataset(state)));
  const reopened = await make(trust);
  try {
    const message: AnyMessage =
      status === "receipt-for-different-operation"
        ? {
            ...f.message(2),
            conversation: conv.id,
            kind: "receipt",
            body: { ref, activity: ref, outcome: "completed", final: false },
          }
        : {
            ...f.message(2),
            conversation: conv.id,
            ...(status === "wrong-party" && {
              from: { actor: sender.actor, onBehalfOf: "urn:party:other" },
            }),
            kind: "deliver",
            body: {
              ref,
              operation: requested,
              basis: { kind: "agreement", agreement },
              output: {},
            },
          };
    const peer = status === "key-changed" ? { ...f.peer, actorKey: key } : f.peer;
    const result = await reopened.receive(await craftSigned(peer, message));
    const authority = f.trace.events().findLast((e) => e.check === "authority");
    if (status === "current") {
      expect(result).toMatchObject({ admitted: true });
      expect(authority).toMatchObject({ verdict: "pass", reason: "established-earlier" });
    } else {
      const reason = {
        expired: "representation-expired",
        missing: "representation-missing",
        blocked: "representation-invalid",
        "key-changed": "representation-invalid",
        "different-operation": "representation-out-of-scope",
        "receipt-for-different-operation": "representation-out-of-scope",
        "wrong-party": "representation-invalid",
      }[status];
      expect({ authority, result }).toMatchObject({
        authority: { verdict: "fail", reason },
        result: { reason },
      });
      expect(result.admitted).toBeUndefined();
      expect(result.outbound.map((out) => out.message.kind)).toEqual(
        status === "receipt-for-different-operation" ? [] : ["refuse"],
      );
    }
  } finally {
    reopened.close();
  }
});

it("asks for current mandate status once per use and refuses a withdrawn mandate", async () => {
  const check = vi
    .fn<NonNullable<GateContext["mandateCredential"]>["check"]>()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce("mandate-withdrawn");
  const { f, runtime, offer, agreement } = await offered(false, {
    mandateCredential: { check, outbound: () => undefined },
  });
  try {
    const receipt: Message<"receipt"> = {
      ...f.message(2),
      kind: "receipt",
      conversation: offer.conversation,
      body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
    };
    const result = await runtime.receive(await craftSigned(f.peer, receipt));
    expect(check).toHaveBeenCalledTimes(2);
    expect(result.reason).toBe("mandate-withdrawn");
  } finally {
    runtime.close();
  }
});

it("does not switch to another statement that was never accepted in the offer", async () => {
  const f = await controlsFixture();
  const evidence: EvidenceItem[] = [
    { role: "representation", format: "jws-compact", value: f.peer.representationJws },
    { role: "representation", format: "jws-compact", value: f.receiver.representationJws },
  ];
  const { runtime, make, offer, agreement } = await offered(false, {}, f, evidence);
  runtime.close();
  const state = stateFromRdf(stateDataset(f.store.load()));
  f.store.save(state);
  const reopened = await make();
  try {
    const delivery: Message<"deliver"> = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "deliver",
      body: { ref: agreement, operation, basis: { kind: "agreement", agreement }, output: {} },
    };
    expect(await reopened.receive(await craftSigned(f.peer, delivery))).toMatchObject({
      admitted: true,
    });
  } finally {
    reopened.close();
  }
});

it.each([
  "mandate-chain+jws",
  "organization-mandate+jws",
] as const)("rechecks the original %s and its current status after restart", async (format) => {
  const f = await controlsFixture();
  const { actorKey, ownerKey } = f.peer;
  const validFrom = f.now().toISOString();
  const validUntil = f.message(1).expiresAt;
  const status = { id: "power", ref: "urn:status:power" };
  const documents: Record<string, string> = {};
  const resolver = new LocalDocumentResolver(documents);
  const publish = async (power: string) => {
    documents[status.ref] = await signStatement(ownerKey, "awp-status-list+jws", {
      type: "StatusList",
      issuer: sender.party,
      id: status.ref,
      issuedAt: validFrom,
      validUntil,
      entries: { power },
    });
  };
  await publish("active");
  const common = {
    id: "urn:mandate:power",
    issuer: sender.party,
    entity: sender.party,
    subjectKey: actorKey.kid,
    actions: ["propose", "receipt"],
    status,
    validFrom,
    validUntil,
  };
  let gates: GateContext;
  let value: string;
  if (format === "mandate-chain+jws") {
    const link = await signStatement(ownerKey, "awp-mandate-link+jws", {
      ...common,
      type: "MandateLink",
      subject: sender.actor,
      scope: {
        operations: [operation.id],
        subjects: [sender.party],
        purposes: ["urn:purpose:quote"],
      },
    });
    value = JSON.stringify([[link]]);
    gates = {
      authorityChains: {
        resolver,
        policy: {
          roots: [{ issuer: sender.party, entity: sender.party, operations: [operation.id] }],
          holders: "any",
          objectionRole: "approver",
          maxStatusAgeSeconds: 60,
        },
      },
    };
  } else {
    documents[sender.party] = await signStatement(
      f.receiver.ownerKey,
      "awp-organization-identifier+jws",
      {
        type: "OrganizationIdentifier",
        issuer: f.receiver.identity.party,
        subject: sender.party,
        id: sender.party,
        validFrom,
        validUntil,
        keys: [
          { kid: ownerKey.kid, subject: sender.party, role: "party" },
          { kid: actorKey.kid, subject: sender.actor, role: "actor" },
        ],
      },
    );
    value = await signStatement(ownerKey, "awp-organization-mandate+jws", {
      ...common,
      type: "OrganizationMandate",
      actor: sender.actor,
      roles: ["signatory"],
    });
    gates = {
      organizations: {
        resolver,
        policy: {
          registrar: f.receiver.identity.party,
          requiredRoles: { [operation.id]: ["signatory"] },
          maxStatusAgeSeconds: 60,
        },
      },
    };
  }
  const { runtime, make, offer, agreement } = await offered(false, gates, f, [
    { role: "representation", format, value },
  ]);
  runtime.close();
  await publish("withdrawn");
  const reopened = await make();
  try {
    const receipt: Message<"receipt"> = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "receipt",
      body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
    };
    const result = await reopened.receive(await craftSigned(f.peer, receipt));
    expect(result.reason).toBe("mandate-withdrawn");
  } finally {
    reopened.close();
  }
});

it.each([
  "refuse",
  "indeterminate",
  "challenge",
] as const)("admits an answer to an acceptance using the representation on the offer (%s)", async (kind) => {
  const f = await controlsFixture();
  const key = await newIssuer();
  const source = "urn:issuer:inspection";
  f.cast.pinIssuer(principal.name, source, key);
  f.cast.rule(principal.name, {
    id: "urn:rule:inspection",
    version: "1",
    source,
    claimTypes: ["inspection"],
    subjects: "any",
  });
  const { runtime, offer, accept } = await offered(
    false,
    {
      configuration: { ...BASELINE, versions: { commitments: "0.2" } },
    },
    f,
  );
  try {
    const answer = {
      ...f.message(2),
      conversation: offer.conversation,
      kind,
      inReplyTo: accept.id,
      body: {
        ref: accept.id,
        reason: kind === "refuse" ? "not-authorised" : "missing-context",
        ...(kind === "challenge" && {
          needs: {
            id: "urn:challenge:inspection",
            nonce: "urn:nonce:inspection",
            claim: "inspection",
            expiresAt: new Date(f.now().getTime() + 60_000).toISOString(),
          },
        }),
      },
      evidence: [
        {
          role: "credential",
          format: "jws-compact",
          value: await signClaim(key, {
            id: "urn:claim:inspection",
            claimType: "inspection",
            issuer: source,
            subject: sender.party,
            method: "recorded-by-authority",
            asOf: f.now().toISOString(),
          }),
        },
      ],
    } as Message<typeof kind>;
    const result = await runtime.receive(await craftSigned(f.peer, answer));
    expect(result, result.reason).toMatchObject({ disposition: "accepted", admitted: true });
    // Only a refusal is a final answer.
    expect(runtime.conversation(offer.conversation)?.phase).toBe(
      kind === "refuse" ? "refused" : "agreed",
    );
  } finally {
    runtime.close();
  }
});

it("needs no authority for a plain notice while the proof is current", async () => {
  const { f, runtime, offer, accept } = await offered();
  try {
    const notice: Message<"refuse"> = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "refuse",
      inReplyTo: accept.id,
      body: { ref: accept.id, reason: "not-authorised" },
    };
    expect(await runtime.receive(await craftSigned(f.peer, notice))).toMatchObject({
      admitted: true,
    });
    expect(f.trace.events().findLast((e) => e.check === "authority")).toMatchObject({
      verdict: "not-applicable",
      reason: "no-action",
    });
  } finally {
    runtime.close();
  }
});

it.each([
  "invoke",
  "deliver",
  "challenge",
] as const)("checks the named principal on a first %s", async (kind) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const envelope = {
    ...f.message(1, true, "represented"),
    from: { actor: sender.actor, onBehalfOf: "urn:party:unrepresented" },
  };
  let message: AnyMessage = {
    ...envelope,
    kind: "invoke",
    body: { ...envelope.body, basis: { kind: "represented" } },
  };
  if (kind !== "invoke") {
    const { conversation, id: ref } = required((await f.start(runtime)).outbound[0]);
    const reply = { ...envelope, conversation, inReplyTo: ref };
    message =
      kind === "deliver"
        ? {
            ...reply,
            kind,
            body: { ref, operation, basis: { kind: "invocation", invocation: ref }, output: {} },
            evidence: [
              {
                role: "credential",
                format: "jws-compact",
                value: await signClaim(f.peer.ownerKey, {
                  id: "urn:claim:one",
                  issuer: sender.party,
                  subject: principal.party,
                  claimType: "inspection",
                  method: "recorded-by-authority",
                  asOf: f.now().toISOString(),
                }),
              },
            ],
          }
        : {
            ...reply,
            kind,
            body: {
              ref,
              reason: "structured-form-required",
              needs: {
                id: "urn:challenge:one",
                nonce: "urn:nonce:one",
                expiresAt: reply.expiresAt,
                claim: "inspection",
              },
            },
          };
  }
  await runtime.receive(await craftSigned(f.peer, message));
  expect(f.trace.events().findLast((e) => e.check === "authority")).toMatchObject({
    verdict: "fail",
    reason: kind === "invoke" ? "representation-missing" : "representation-invalid",
  });
  runtime.close();
});

it.each([
  "missing",
  "unreadable",
] as const)("stops at the %s latest presentation after restart", async (failure) => {
  const f = await controlsFixture();
  const { runtime, make, offer, agreement } = await offered(false, {}, f, [
    { role: "representation", format: "jws-compact", value: f.peer.representationJws },
  ]);
  const invocation: Message<"invoke"> = {
    ...f.message(2),
    conversation: offer.conversation,
    kind: "invoke",
    body: { operation, input: {}, basis: { kind: "agreement", agreement } },
    evidence: [
      {
        role: "representation",
        format: "jws-compact",
        value: await signStatement(f.peer.ownerKey, TYP.representation, {
          type: "RepresentationStatement",
          id: "urn:representation:second",
          party: sender.party,
          actor: sender.actor,
          actorKid: f.peer.actorKey.kid,
          operations: [operation.id],
          issuedAt: f.now().toISOString(),
          validFrom: f.now().toISOString(),
          validUntil: new Date(f.now().getTime() + 1000).toISOString(),
        }),
      },
    ],
  };
  expect(await runtime.receive(await craftSigned(f.peer, invocation))).toMatchObject({
    admitted: true,
  });
  runtime.close();
  const state = f.store.load();
  if (failure === "missing") delete state.recordMessages[invocation.id];
  else
    state.recordMessages[invocation.id] = {
      ...required(state.recordMessages[invocation.id]),
      jws: "unreadable",
    };
  f.store.save(state);
  f.advance(1000);
  const reopened = await make();
  try {
    const result = await reopened.receive(
      await craftSigned(f.peer, {
        ...f.message(3),
        conversation: offer.conversation,
        kind: "receipt",
        body: { ref: invocation.id, activity: invocation.id, outcome: "completed", final: false },
      }),
    );
    expect(result.reason).toBe("representation-missing");
  } finally {
    reopened.close();
  }
});

it("checks the operation of the invocation a refusal carrying a claim answers", async () => {
  const f = await controlsFixture();
  const key = await newIssuer();
  const source = "urn:issuer:inspection";
  f.cast.pinIssuer(principal.name, source, key);
  f.cast.rule(principal.name, {
    id: "urn:rule:inspection",
    version: "1",
    source,
    claimTypes: ["inspection"],
    subjects: "any",
  });
  const other = { ...operation, id: "urn:op:other" };
  const { runtime, offer, agreement } = await offered(false, {}, f, undefined, false, [
    { ...f.handler, description: { ...f.handler.description, ...other } },
  ]);
  try {
    const sent = await runtime.sendMessage(offer.conversation, {
      kind: "invoke",
      body: { operation: other, input: {}, basis: { kind: "agreement", agreement } },
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: offer.conversation,
        recipient: sender.party,
        parameters: {},
      },
    });
    expect(sent.outbound.length, sent.reason ?? sent.detail).toBe(1);
    const request = required(sent.outbound[0]);
    const notice: Message<"refuse"> = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "refuse",
      inReplyTo: request.id,
      body: { ref: request.id, reason: "not-authorised" },
      evidence: [
        {
          role: "credential",
          format: "jws-compact",
          value: await signClaim(key, {
            id: "urn:claim:inspection",
            claimType: "inspection",
            issuer: source,
            subject: sender.party,
            method: "recorded-by-authority",
            asOf: f.now().toISOString(),
          }),
        },
      ],
    };
    const result = await runtime.receive(await craftSigned(f.peer, notice));
    expect(result.reason).toBe("representation-out-of-scope");
  } finally {
    runtime.close();
  }
});

async function chainOffer(leaveOpen: boolean) {
  const f = await controlsFixture();
  const { ownerKey, actorKey } = f.peer;
  const validFrom = f.now().toISOString();
  const validUntil = f.message(1).expiresAt;
  const documents: Record<string, string> = {};
  const status = { id: "power", ref: "urn:status:power" };
  const holderSet = "urn:holders";
  const publish = async (objections: string[]) => {
    documents[holderSet] = await signStatement(ownerKey, "awp-authority-holders+jws", {
      type: "AuthorityHolders",
      id: holderSet,
      issuer: sender.party,
      entity: sender.party,
      issuedAt: f.now().toISOString(),
      validUntil,
      holders: [sender.actor, "urn:other"],
      objections,
    });
  };
  await publish([]);
  documents[status.ref] = await signStatement(ownerKey, "awp-status-list+jws", {
    type: "StatusList",
    issuer: sender.party,
    id: status.ref,
    issuedAt: validFrom,
    validUntil,
    entries: { power: "active" },
  });
  const link = await signStatement(ownerKey, "awp-mandate-link+jws", {
    type: "MandateLink",
    id: "urn:mandate:power",
    issuer: sender.party,
    entity: sender.party,
    subject: sender.actor,
    subjectKey: actorKey.kid,
    actions: ["propose", "receipt", "refuse"],
    holderSet,
    status,
    validFrom,
    validUntil,
    scope: {
      operations: [operation.id],
      subjects: [sender.party],
      purposes: ["urn:purpose:quote"],
    },
  });
  const gates: GateContext = {
    authorityChains: {
      resolver: new LocalDocumentResolver(documents),
      policy: {
        roots: [{ issuer: sender.party, entity: sender.party, operations: [operation.id] }],
        holders: "any",
        objectionRole: "approver",
        maxStatusAgeSeconds: 60,
      },
    },
  };
  return {
    ...(await presentOffer(
      false,
      gates,
      f,
      [{ role: "representation", format: "mandate-chain+jws", value: JSON.stringify([[link]]) }],
      leaveOpen,
    )),
    publish,
  };
}

it("uses the signed proposal's purpose to withdraw an open offer", async () => {
  const { f, runtime, offer } = await chainOffer(true);
  try {
    const result = await runtime.receive(
      await craftSigned(f.peer, {
        ...f.message(2),
        conversation: offer.conversation,
        kind: "refuse",
        body: { ref: offer.id, termsDigest: offer.body.termsDigest, reason: "not-authorised" },
      }),
    );
    expect(result).toMatchObject({ admitted: true, phase: "refused" });
  } finally {
    runtime.close();
  }
});

it.each(["live", "restarted"])("keeps a receipt held over an objection (%s)", async (mode) => {
  const { f, runtime: initial, make, offer, publish } = await chainOffer(false);
  let runtime = initial;
  const agreement = required(runtime.conversation(offer.conversation)?.agreement);
  try {
    const before = structuredClone(runtime.conversation(offer.conversation));
    f.advance(1000);
    await publish(["urn:other"]);
    const receipt = {
      ...f.message(2),
      conversation: offer.conversation,
      kind: "receipt",
      body: { ref: agreement, activity: agreement, outcome: "completed", final: true },
    };
    const wire = await craftSigned(f.peer, receipt);
    const result = await runtime.receive(wire);
    expect(result).toMatchObject({
      disposition: "pending-approval",
      reason: "approval-required",
      outbound: [],
    });
    expect(f.trace.events().findLast((e) => e.check === "authority")).toMatchObject({
      verdict: "ask-principal",
      reason: "approval-required",
    });
    expect(f.store.load().conversations[offer.conversation]).toEqual(before);
    if (mode === "restarted") {
      runtime.close();
      f.store.save(stateFromRdf(stateDataset(f.store.load())));
      runtime = await make();
    }
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "duplicate", outbound: [] });
    await publish([]);
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "duplicate", outbound: [] });
    expect(f.store.load().conversations[offer.conversation]).toEqual(before);
    expect(
      f.ledger.entries().filter(({ record }) => record.type === "approval-requested"),
    ).toHaveLength(1);
    expect(f.store.load().seen[receipt.id]).toMatchObject({
      disposition: "pending-approval",
      responses: [],
    });
  } finally {
    runtime.close();
  }
});

it.each([
  "rotated",
  "blocked",
] as const)("uses the first receipt time of a mandate signed by a %s key", async (status) => {
  const f = await controlsFixture();
  const data = required(f.cast.trust.get(principal.name));
  const change = new Date(f.now().getTime() + 1000).toISOString();
  const kid = f.peer.ownerKey.kid;
  const keys = data.keys.map((key) => (key.kid === kid ? { ...key, validUntil: change } : key));
  f.cast.trust.set(principal.name, { ...data, keys });
  const evidence: EvidenceItem[] = [
    { role: "representation", format: "jws-compact", value: f.peer.representationJws },
  ];
  const { runtime, make, offer, agreement } = await offered(false, {}, f, evidence);
  runtime.close();
  f.advance(1000);
  const trust = await TrustStore.load({
    ...data,
    keys,
    ...(status === "blocked" && { blockedKeys: [{ kid, from: change }] }),
  });
  const reopened = await make(trust);
  try {
    const result = await reopened.receive(
      await craftSigned(f.peer, {
        ...f.message(2),
        conversation: offer.conversation,
        kind: "invoke",
        evidence,
        body: { operation, input: {}, basis: { kind: "agreement", agreement } },
      }),
    );
    if (status === "rotated") {
      expect(result).toMatchObject({ admitted: true });
      const receipt = await reopened.receive(
        await craftSigned(f.peer, {
          ...f.message(3),
          conversation: offer.conversation,
          kind: "receipt",
          body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
        }),
      );
      expect(receipt).toMatchObject({ admitted: true });
    } else expect(result.reason).toBe("representation-invalid");
  } finally {
    reopened.close();
  }
});
