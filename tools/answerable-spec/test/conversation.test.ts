// AUTHORED-BY Claude Opus 5.6

import {
  type ConversationEvent,
  type ConversationState,
  challengeState,
  challengeTarget,
  openConversation as engineOpen,
  transition as engineStep,
} from "@jeswr/agent-reference/core/conversation";
import type { AnyMessage } from "@jeswr/agent-reference/core/types";
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import {
  type Conversation,
  decidedBefore,
  loadConversation,
  type Memory,
  type MessageEvent,
  openConversation,
  type Setting,
  step,
  type Transition,
} from "../src/flows/conversation.ts";
import { SETTING } from "../src/flows/traces.ts";
import { FORMAL } from "../src/names.ts";

const FILE = `${FORMAL}/flows/conversation.ttl`;
const model = loadConversation(openContext().data);
const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();

// ---- Examples ----

type Extra = Partial<MessageEvent>;
const message = (
  direction: "sent" | "received",
  kind: string,
  id: string,
  body: MessageEvent["body"] = {},
  extra: Extra = {},
): MessageEvent => ({
  kind,
  direction,
  id,
  conversation: "conversation:1",
  peer: "agent:peer",
  body,
  at: minute(1),
  ...(kind === "propose" && { proposes: "terms" as const }),
  ...extra,
});
const sent = (kind: string, id: string, body?: MessageEvent["body"], extra?: Extra) =>
  message("sent", kind, id, body, extra);
const received = (kind: string, id: string, body?: MessageEvent["body"], extra?: Extra) =>
  message("received", kind, id, body, extra);

const operation = { id: "op:a", version: "1" };
const OFFER = { operation, round: 1, termsDigest: "digest:1" };
const COUNTER = { operation, round: 2, counters: "o1", termsDigest: "digest:2" };
const ACCEPT = { proposal: "o1", termsDigest: "digest:1", agreement: "agreement:1" };
const WITHDRAWAL = { ref: "o1", reason: "status-withdrawn", termsDigest: "digest:1" };
const AGREED = { kind: "agreement", agreement: "agreement:1" };
const PLAIN = { operation, input: { amount: 1 }, basis: { kind: "represented" } };
const UNDER = { operation, input: { amount: 1 }, basis: AGREED };
const needs = (more: object = {}) => ({
  id: "needs:1",
  nonce: "nonce:1",
  expiresAt: minute(9),
  approval: "face check",
  ...more,
});
const ask = (ref: string, more?: object) => ({ ref, reason: "x", needs: needs(more) });
const answer = { id: "needs:1", nonce: "nonce:1" };
/** The gate asked for a stronger approval of the mandate. */
const STRONGER = { challengeFor: "mandate-approval" } as const;
const ACKNOWLEDGES = { acknowledges: { agreement: "agreement:1", acceptance: "a1" } };

/** This side is the offeree: it holds an offer of the peer that stands until minute 5. */
const offered = [received("propose", "o1", OFFER, { standsUntil: minute(5) })];
const accepted = [...offered, sent("accept", "a1", ACCEPT)];
const acknowledged = [...accepted, received("receipt", "r1", { ref: "a1" }, ACKNOWLEDGES)];
/** This side is the offeror, and admitted the acceptance. */
const admitted = [sent("propose", "o1", OFFER), received("accept", "a1", ACCEPT)];
const asked = [sent("invoke", "i1", PLAIN)];
const delivered = [...asked, received("deliver", "d1", { ref: "i1" }, { inReplyTo: "i1" })];
const FOR_I1 = { ref: "i1", basis: { kind: "invocation", invocation: "i1" } };
const owing = { deliveryBy: "acceptor" } as const;

interface Example {
  readonly what: string;
  readonly history: readonly MessageEvent[];
  readonly event: MessageEvent;
  readonly setting?: Partial<Setting>;
  /** The transition, or nothing where the model has no such event. */
  readonly gives?: string;
  readonly state?: string;
}
const EXAMPLES: readonly Example[] = [
  {
    what: "a description that answers the question",
    history: [sent("describe", "q1")],
    event: received("description", "x1", {}, { inReplyTo: "q1" }),
    gives: "description-received",
    state: "described",
  },
  {
    what: "a description that answers nothing",
    history: [sent("describe", "q1")],
    event: received("description", "x1", {}, { inReplyTo: "q2" }),
  },
  {
    what: "a description for a question that nobody asked",
    history: [received("describe", "q1")],
    event: sent("description", "x1", {}, { inReplyTo: "q2" }),
  },
  { what: "an offer", history: [], event: sent("propose", "o1", OFFER), gives: "propose-first" },
  {
    what: "a first offer that counters another",
    history: [],
    event: sent("propose", "o2", { ...COUNTER, round: 1 }),
  },
  {
    what: "a counter-offer",
    history: offered,
    event: sent("propose", "o2", COUNTER),
    gives: "propose-counter",
  },
  {
    what: "a counter to one's own offer",
    history: offered,
    event: received("propose", "o2", COUNTER),
  },
  {
    what: "a counter-offer that skips a round",
    history: offered,
    event: sent("propose", "o2", { ...COUNTER, round: 3 }),
  },
  {
    what: "a proposal of a configuration",
    history: [],
    event: sent("propose", "o1", OFFER, { proposes: "configuration" }),
  },
  {
    what: "a proposal of a configuration that counters an offer",
    history: offered,
    event: sent("propose", "o2", COUNTER, { proposes: "configuration" }),
  },
  // Offer and acceptance.
  {
    what: "a sent acceptance, which does not make the agreement known yet",
    history: offered,
    event: sent("accept", "a1", ACCEPT),
    gives: "accept-sent",
    state: "acceptance-sent",
  },
  {
    what: "an acceptance that the offeror admits",
    history: [sent("propose", "o1", OFFER)],
    event: received("accept", "a1", ACCEPT),
    gives: "accept-admitted",
    state: "agreed",
  },
  ...(["sent", "received"] as const).flatMap((direction): Example[] => {
    const other = direction === "sent" ? "received" : "sent";
    const offer = [message(other, "propose", "o1", OFFER, { standsUntil: minute(5) })];
    const accept = (body: object, extra?: Extra) =>
      message(direction, "accept", "a1", { ...ACCEPT, ...body }, extra);
    return [
      {
        what: `an acceptance after the deadline of the offer, ${direction}`,
        history: offer,
        event: accept({}, { at: minute(5) }),
      },
      {
        what: `an acceptance of other terms, ${direction}`,
        history: offer,
        event: accept({ termsDigest: "digest:2" }),
      },
      {
        what: `an acceptance of an offer that was superseded, ${direction}`,
        history: [...offer, message(direction, "propose", "o2", { ...COUNTER })],
        event: message(other, "accept", "a1", ACCEPT),
      },
      {
        what: `an acceptance that names another offer with the same terms, ${direction}`,
        history: offer,
        event: accept({ proposal: "o0" }),
      },
      {
        what: `an acceptance of one's own offer, ${direction}`,
        history: [message(direction, "propose", "o1", OFFER)],
        event: accept({}),
      },
    ];
  }),
  // Withdrawal.
  {
    what: "a withdrawal of an open offer",
    history: offered,
    event: received("refuse", "w1", WITHDRAWAL),
    gives: "withdraw-offer",
    state: "refused",
  },
  {
    what: "a withdrawal after the deadline of the offer",
    history: offered,
    event: received("refuse", "w1", WITHDRAWAL, { at: minute(6) }),
  },
  {
    what: "a withdrawal of the other side's offer",
    history: offered,
    event: sent("refuse", "w1", WITHDRAWAL),
  },
  {
    what: "a withdrawal that crosses the acceptance",
    history: accepted,
    event: received("refuse", "w1", WITHDRAWAL),
    gives: "withdraw-crossing",
    state: "refused",
  },
  {
    what: "a withdrawal that crosses the acceptance and comes after the deadline",
    history: accepted,
    event: received("refuse", "w1", WITHDRAWAL, { at: minute(6), validAtReceipt: true }),
    gives: "withdraw-crossing",
  },
  {
    what: "a late withdrawal whose envelope was not valid when it came",
    history: accepted,
    event: received("refuse", "w1", WITHDRAWAL, { at: minute(6) }),
  },
  {
    what: "a withdrawal with other terms than the accepted ones",
    history: accepted,
    event: received("refuse", "w1", { ...WITHDRAWAL, termsDigest: "digest:2" }),
  },
  {
    what: "a withdrawal after the acknowledgement",
    history: acknowledged,
    event: received("refuse", "w1", WITHDRAWAL),
  },
  ...["refuse", "unsupported", "indeterminate"].map(
    (kind): Example => ({
      what: `a crossing withdrawal after a notice of the kind ${kind}`,
      history: [...accepted, received(kind, "n1", { ref: "a1", reason: "x" })],
      event: received("refuse", "w1", WITHDRAWAL),
      gives: "withdraw-crossing",
    }),
  ),
  // Notices.
  {
    what: "a notice about a message that nobody sent",
    history: offered,
    event: received("refuse", "n1", { ref: "m0", reason: "x" }),
  },
  {
    what: "a notice about a message of its own sender",
    history: offered,
    event: received("refuse", "n1", { ref: "o1", reason: "x" }),
  },
  ...["refuse", "unsupported", "indeterminate"].flatMap((kind): Example[] => [
    {
      what: `an answer of the kind ${kind} to a message that was not admitted`,
      history: [],
      event: sent(
        kind,
        "n1",
        { ref: "m1", reason: "x" },
        { inReplyTo: "m1", unadmitted: { id: "m1", kind: "invoke", body: PLAIN } },
      ),
      gives: `${kind}-unadmitted`,
      state: kind === "refuse" ? "refused" : kind,
    },
    {
      what: `an answer of the kind ${kind} that names another message than it answers`,
      history: offered,
      event: sent(
        kind,
        "n1",
        { ref: "o1", reason: "x" },
        { inReplyTo: "o1", unadmitted: { id: "m1", kind: "invoke", body: PLAIN } },
      ),
    },
    {
      what: `a notice of the kind ${kind} after the acceptance`,
      history: accepted,
      event: received(kind, "n1", { ref: "a1", reason: "x" }),
      gives: kind,
    },
    {
      what: `a notice of the kind ${kind} about a message of its own sender`,
      history: accepted,
      event: received(kind, "n1", { ref: "o1", reason: "x" }),
    },
  ]),
  {
    what: "a refusal of an unadmitted message that carries a digest of terms",
    history: [],
    event: sent(
      "refuse",
      "n1",
      { ref: "a1", reason: "x", termsDigest: "digest:1" },
      { inReplyTo: "a1", unadmitted: { id: "a1", kind: "accept", body: ACCEPT } },
    ),
  },
  // Requests.
  {
    what: "a request under another agreement",
    history: admitted,
    event: received("invoke", "i1", { ...UNDER, basis: { ...AGREED, agreement: "agreement:2" } }),
  },
  {
    what: "a request under the agreement before the acknowledgement",
    history: accepted,
    event: sent("invoke", "i1", UNDER),
    gives: "invoke-under-agreement",
    state: "acceptance-sent",
  },
  {
    what: "a request under an agreement where there is none",
    history: [],
    event: sent("invoke", "i1", UNDER),
  },
  {
    what: "a request that names a challenge nobody made",
    history: [],
    event: sent("invoke", "i1", { ...PLAIN, challenge: answer }),
  },
  {
    what: "a request under an agreement that names a challenge nobody made",
    history: admitted,
    event: sent("invoke", "i1", { ...UNDER, challenge: answer }),
  },
  {
    what: "a request on another basis while there is an agreement",
    history: admitted,
    event: sent("invoke", "i1", PLAIN),
  },
  // Challenge and retry.
  {
    what: "a challenge of a request that was admitted",
    history: [received("invoke", "i1", PLAIN)],
    event: sent("challenge", "c1", ask("i1")),
    gives: "challenge-request",
    state: "challenged",
  },
  {
    what: "a challenge of a request that was evaluated and not admitted",
    history: [],
    event: sent("challenge", "c1", ask("i1"), {
      unadmitted: { id: "i1", kind: "invoke", body: PLAIN },
    }),
    gives: "challenge-request",
  },
  {
    what: "a challenge of the challenger's own request",
    history: asked,
    event: sent("challenge", "c1", ask("i1")),
  },
  {
    what: "a challenge that has expired",
    history: asked,
    event: received("challenge", "c1", ask("i1"), { at: minute(9) }),
  },
  {
    what: "a challenge of a request under the agreement, which keeps the agreement",
    history: [...accepted, sent("invoke", "i1", UNDER)],
    event: received("challenge", "c1", ask("i1")),
    gives: "challenge-request-under-agreement",
    state: "acceptance-sent",
  },
  {
    what: "a challenge of an unadmitted request on another basis while there is an agreement",
    history: admitted,
    event: sent("challenge", "c1", ask("i1"), {
      unadmitted: { id: "i1", kind: "invoke", body: PLAIN },
    }),
  },
  {
    what: "a challenge of an unadmitted request under an agreement where there is none",
    history: [],
    event: sent("challenge", "c1", ask("i1"), {
      unadmitted: { id: "i1", kind: "invoke", body: UNDER },
    }),
  },
  {
    what: "an expired challenge of a request under the agreement",
    history: [...admitted, received("invoke", "i1", UNDER)],
    event: sent("challenge", "c1", ask("i1"), { at: minute(9) }),
  },
  ...(
    [
      ["on its own", asked, PLAIN, "invoke-again"],
      [
        "under an agreement",
        [...admitted, sent("invoke", "i1", UNDER)],
        UNDER,
        "invoke-again-under-agreement",
      ],
    ] as const
  ).flatMap(([where, history, body, gives]): Example[] => {
    const challenged = [...history, received("challenge", "c1", ask("i1"), STRONGER)];
    const retry = (id: string, more: object, extra?: Extra) =>
      sent("invoke", id, { ...body, challenge: answer, ...more }, extra);
    return [
      {
        what: `the same request again after a challenge, ${where}`,
        history: challenged,
        event: retry("i2", {}),
        gives,
      },
      {
        what: `another request after a challenge for a stronger approval, ${where}`,
        history: challenged,
        event: retry("i2", { input: { amount: 2 } }),
      },
      {
        what: `a retry under the identifier of the first request, ${where}`,
        history: challenged,
        event: retry("i1", {}),
      },
      {
        what: `a corrected request after a challenge for a claim, ${where}`,
        history: [...history, received("challenge", "c1", ask("i1"), { challengeFor: "claim" })],
        event: retry("i2", { input: { amount: 2 } }),
        gives,
      },
      {
        what: `another request after a challenge that nobody classified, ${where}`,
        history: [...history, received("challenge", "c1", ask("i1"))],
        event: retry("i2", { input: { amount: 2 } }),
        gives,
      },
      {
        what: `a retry that names other needs with the same nonce, ${where}`,
        history: challenged,
        event: retry("i2", { challenge: { ...answer, id: "needs:2" } }),
      },
      {
        what: `a retry with the nonce alone, where the recorded convention does not count, ${where}`,
        setting: { requireNeedsId: false },
        history: challenged,
        event: retry("i2", { challenge: { nonce: "nonce:1" } }),
        gives,
      },
      {
        what: `a retry with another nonce, ${where}`,
        history: challenged,
        event: retry("i2", { challenge: { ...answer, nonce: "nonce:2" } }),
      },
      {
        what: `a retry after the time of the challenge, ${where}`,
        history: challenged,
        event: retry("i2", {}, { at: minute(9) }),
      },
      {
        what: `a second answer to one challenge, ${where}`,
        history: [...challenged, retry("i2", {})],
        event: retry("i3", {}),
      },
    ];
  }),
  {
    what: "a retry under the identifier of a request that this side did not admit",
    history: [
      sent("challenge", "c1", ask("i1"), {
        ...STRONGER,
        unadmitted: { id: "i1", kind: "invoke", body: PLAIN },
      }),
    ],
    event: received("invoke", "i1", { ...PLAIN, challenge: answer }),
  },
  {
    what: "a retry under the agreement before the acknowledgement",
    history: [...accepted, sent("invoke", "i1", UNDER), received("challenge", "c1", ask("i1"))],
    event: sent("invoke", "i2", { ...UNDER, challenge: answer }),
    gives: "invoke-again-under-agreement",
    state: "acceptance-sent",
  },
  {
    what: "a retry that turns to an agreement nobody made",
    history: [...asked, received("challenge", "c1", { ref: "i1", needs: answer })],
    event: sent("invoke", "i2", { ...UNDER, challenge: answer }),
  },
  {
    what: "a retry under another agreement",
    history: [
      ...admitted,
      sent("invoke", "i1", UNDER),
      received("challenge", "c1", { ref: "i1", needs: answer }),
    ],
    event: sent("invoke", "i2", {
      ...UNDER,
      basis: { ...AGREED, agreement: "agreement:2" },
      challenge: answer,
    }),
  },
  // Delivery.
  {
    what: "a delivery, which leaves the request open to a challenge",
    history: asked,
    event: received("deliver", "d1", { ref: "i1" }),
    gives: "deliver",
    state: "invoked",
  },
  {
    what: "a second delivery that nobody asked for",
    history: delivered,
    event: received("deliver", "d2", { ref: "i1" }),
  },
  {
    what: "a delivery by the side that asked",
    history: asked,
    event: sent("deliver", "d1", { ref: "i1" }),
  },
  {
    what: "prose that names the request in its header",
    history: asked,
    event: received("deliver", "d1", FOR_I1, { prose: true, inReplyTo: "i1" }),
    gives: "deliver",
  },
  {
    what: "prose whose body names another request as its basis",
    history: asked,
    event: received(
      "deliver",
      "d1",
      { ref: "i1", basis: { kind: "invocation", invocation: "i0" } },
      { prose: true, inReplyTo: "i1" },
    ),
  },
  {
    what: "prose under an agreement",
    history: [...admitted, sent("invoke", "i1", UNDER)],
    event: received(
      "deliver",
      "d1",
      { ref: "i1", basis: AGREED },
      { prose: true, inReplyTo: "i1" },
    ),
    gives: "deliver-under-agreement",
  },
  {
    what: "prose whose body names another agreement as its basis",
    history: [...admitted, sent("invoke", "i1", UNDER)],
    event: received(
      "deliver",
      "d1",
      { ref: "i1", basis: { ...AGREED, agreement: "agreement:2" } },
      { prose: true, inReplyTo: "i1" },
    ),
  },
  {
    what: "a replacement in prose whose body names another request as its basis",
    history: [...delivered, sent("challenge", "c1", ask("d1"))],
    event: received(
      "deliver",
      "d2",
      { ref: "i1", basis: { kind: "invocation", invocation: "i0" } },
      { prose: true, inReplyTo: "c1" },
    ),
  },
  {
    what: "prose that names another message in its header",
    history: asked,
    event: received("deliver", "d1", FOR_I1, { prose: true, inReplyTo: "i0" }),
  },
  {
    what: "a challenge of a delivery",
    history: delivered,
    event: sent("challenge", "c1", ask("d1")),
    gives: "challenge-delivery",
    state: "invoked",
  },
  {
    what: "a challenge of a delivery by the side that delivered",
    history: delivered,
    event: received("challenge", "c1", ask("d1")),
  },
  {
    what: "an expired challenge of a delivery",
    history: delivered,
    event: sent("challenge", "c1", ask("d1"), { at: minute(9) }),
  },
  {
    what: "a challenge of a delivery that was not admitted",
    history: asked,
    event: sent("challenge", "c1", ask("d1"), {
      unadmitted: { id: "d1", kind: "deliver", body: { ref: "i1" } },
    }),
    gives: "challenge-delivery",
  },
  {
    what: "a replacement in prose that names the challenge",
    history: [...delivered, sent("challenge", "c1", ask("d1"))],
    event: received("deliver", "d2", FOR_I1, { prose: true, inReplyTo: "c1" }),
    gives: "deliver",
  },
  {
    what: "a replacement in prose that names the request",
    history: [...delivered, sent("challenge", "c1", ask("d1"))],
    event: received("deliver", "d2", FOR_I1, { prose: true, inReplyTo: "i1" }),
  },
  {
    what: "a delivery that the agreement asks for, before the acknowledgement",
    setting: owing,
    history: accepted,
    event: sent("deliver", "d1", { ref: "agreement:1", basis: AGREED }),
    gives: "deliver-under-agreement",
    state: "acceptance-sent",
  },
  {
    what: "a delivery that the agreement asks of the other side",
    setting: owing,
    history: admitted,
    event: sent("deliver", "d1", { ref: "agreement:1", basis: AGREED }),
  },
  {
    what: "prose under an agreement that names another message in its header",
    history: [...admitted, sent("invoke", "i1", UNDER)],
    event: received(
      "deliver",
      "d1",
      { ref: "i1", basis: AGREED },
      { prose: true, inReplyTo: "i0" },
    ),
  },
  {
    what: "a delivery of what is void after a crossing withdrawal",
    setting: owing,
    history: [...accepted, received("refuse", "w1", WITHDRAWAL)],
    event: sent("deliver", "d1", { ref: "agreement:1", basis: AGREED }),
  },
  // Receipts.
  {
    what: "the acknowledgement of the acceptance",
    history: accepted,
    event: received("receipt", "r1", { ref: "a1" }, ACKNOWLEDGES),
    gives: "receipt-acknowledges-acceptance",
    state: "agreed",
  },
  {
    what: "a report about the agreement that points back to the acceptance",
    history: accepted,
    event: received("receipt", "r1", { ref: "agreement:1" }, { inReplyTo: "a1" }),
    gives: "receipt",
    state: "acceptance-sent",
  },
  ...[
    { agreement: "agreement:2", acceptance: "a1" },
    { agreement: "agreement:1", acceptance: "a2" },
  ].map(
    (acknowledges): Example => ({
      what: `the acknowledgement of ${acknowledges.acceptance} for ${acknowledges.agreement}`,
      history: accepted,
      event: received("receipt", "r1", { ref: "a1" }, { acknowledges }),
      gives: "receipt",
      state: "acceptance-sent",
    }),
  ),
  {
    what: "a receipt about something else, which acknowledges nothing",
    history: [...accepted, sent("invoke", "i1", UNDER)],
    event: received("receipt", "r1", { ref: "i1", outcome: "completed", final: true }),
    gives: "receipt",
    state: "acceptance-sent",
  },
  {
    what: "a receipt that the acceptor sends",
    history: accepted,
    event: sent("receipt", "r1", { ref: "o1", outcome: "completed" }),
    gives: "receipt",
    state: "acceptance-sent",
  },
  {
    what: "a receipt for a request on its own",
    history: asked,
    event: received("receipt", "r1", { ref: "i1", outcome: "not-executed", final: true }),
    gives: "receipt",
    state: "invoked",
  },
  {
    what: "a receipt about nothing in this conversation",
    history: admitted,
    event: received("receipt", "r1", { ref: "agreement:2", outcome: "completed", final: true }),
  },
  // The record itself.
  {
    what: "a message of another conversation",
    history: [],
    event: sent("propose", "o1", OFFER, { conversation: "conversation:2" }),
  },
  {
    what: "a message of someone else",
    history: offered,
    event: received("refuse", "w1", WITHDRAWAL, { peer: "agent:other" }),
  },
];

function follow(conversation: Conversation, { history, event, setting }: Example) {
  const side: Setting = { ...SETTING, ...setting };
  let memory = openConversation("conversation:1");
  for (const before of history) {
    const result = step(conversation, memory, before, side);
    if (!result.ok) return { before: before.id, result, memory };
    memory = result.memory;
  }
  return { result: step(conversation, memory, event, side), memory };
}
const outcome = (conversation: Conversation, example: Example) => {
  const { before, result } = follow(conversation, example);
  return JSON.stringify([before, result.ok ? result.transition : result.matching]);
};
const changed = (entry: Transition, change: Partial<Transition>): Conversation => ({
  ...model,
  transitions: model.transitions.map((other) =>
    other === entry ? { ...entry, ...change } : other,
  ),
});

describe("the conversation in RDF", () => {
  it.each(EXAMPLES.map((example) => [example.what, example] as const))("%s", (_, example) => {
    const { before, result } = follow(model, example);
    expect(before).toBeUndefined();
    if (example.gives) {
      expect(result.ok && result.transition).toBe(example.gives);
      if (example.state) expect(result.ok && result.memory.state).toBe(example.state);
    } else expect(result).toMatchObject({ ok: false, matching: [] });
  });

  it("needs every guard for one of the examples", () => {
    const idle = model.transitions.flatMap((entry) =>
      entry.guards
        .filter((guard) => {
          const without = changed(entry, { guards: entry.guards.filter((one) => one !== guard) });
          return EXAMPLES.every((one) => outcome(model, one) === outcome(without, one));
        })
        .map((guard) => `${entry.name}: ${guard}`),
    );
    // Another guard of the same transition implies each of these. They say what it is about.
    expect(idle.sort()).toEqual([
      "challenge-request-under-agreement: names-request",
      "invoke-again-under-agreement: under-agreement",
      "invoke-under-agreement: under-agreement",
      "receipt-acknowledges-acceptance: receipt-reference",
      "withdraw-crossing: is-withdrawal",
      "withdraw-offer: is-withdrawal",
    ]);
    for (const guard of model.always) {
      const without = { ...model, always: model.always.filter((one) => one !== guard) };
      expect(EXAMPLES.some((one) => outcome(model, one) !== outcome(without, one))).toBe(true);
    }
  });

  it("takes two transitions that match for a fault of the model", () => {
    const [entry] = model.transitions.filter((one) => one.name === "propose-first");
    const twice = {
      ...model,
      transitions: [...model.transitions, { ...(entry as Transition), name: "again" }],
    };
    const result = step(
      twice,
      openConversation("conversation:1"),
      sent("propose", "o1", OFFER),
      SETTING,
    );
    expect(result).toMatchObject({ ok: false, matching: ["propose-first", "again"] });
  });

  it("keeps what later messages need", () => {
    const memoryOf = (example: Omit<Example, "what">) => {
      const { result } = follow(model, { what: "", ...example });
      if (!result.ok) throw new Error(result.broken.join());
      return result.memory;
    };
    const crossing = { ...owing };
    const sentAcceptance = memoryOf({
      history: offered,
      event: sent("accept", "a1", ACCEPT),
      setting: crossing,
    });
    expect(sentAcceptance.offer).toBeUndefined();
    expect(sentAcceptance.agreement).toBeUndefined();
    expect(sentAcceptance.acceptance).toMatchObject({ message: "a1", crossingEligible: true });
    expect(sentAcceptance.requests).toHaveLength(1);
    const voided = memoryOf({
      history: accepted,
      event: received("refuse", "w1", WITHDRAWAL),
      setting: crossing,
    });
    expect(voided).toMatchObject({ requests: [], withdrawn: ["o1"] });
    expect(voided.acceptance).toBeUndefined();
    const known = memoryOf({
      history: accepted,
      event: received("receipt", "r1", { ref: "a1" }, ACKNOWLEDGES),
    });
    expect(known.agreement).toMatchObject({ id: "agreement:1" });
    expect(known.receipts).toHaveLength(1);
    const reopened = memoryOf({ history: delivered, event: sent("challenge", "c1", ask("d1")) });
    expect(reopened.requests).toMatchObject([{ id: "i1", delivery: "d1", reopenedBy: "c1" }]);
  });

  it("judges a deadline only where the time of the event is known", () => {
    const { at: _late, ...unknown } = sent("accept", "a1", ACCEPT, { at: minute(6) });
    const late = {
      what: "",
      history: offered,
      event: sent("accept", "a1", ACCEPT, { at: minute(6) }),
    };
    expect(follow(model, late).result.ok).toBe(false);
    expect(follow(model, { ...late, event: unknown }).result.ok).toBe(true);
  });

  it("refuses to load a guard that no code decides", () => {
    const text = openContext().read(FILE);
    const context = openContext(undefined, {
      [FILE]: text.replace("g:next-round a ans:Guard", "g:round-count a ans:Guard"),
    });
    expect(() => loadConversation(context.data)).toThrow("round-count, next-round");
  });

  it("notices a rule that is decided before and does not exist", () => {
    expect(decidedBefore(openContext().data).unknown).toEqual([]);
    const text = openContext().read(FILE);
    const { data } = openContext(undefined, {
      [FILE]: text.replace("rule:window-closed", "rule:window-shut"),
    });
    expect(decidedBefore(data).unknown).toEqual([
      "https://answerableagents.org/ns/rule/window-shut",
    ]);
  });
});

// ---- The reference engine ----

const LIMITS = { maxMessagesPerConversation: 99, maxProposalRounds: 9 };
const CONFIGURATION = "https://w3id.org/jeswr/awp#config/signed-ed25519/0.1";

/** A small generator with a seed, so that a failure can be repeated (mulberry32). */
function generator(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}
type Random = ReturnType<typeof generator>;

/** A message that can come next, from either side, unless it has nothing to refer to. */
function nextMessage(random: Random, memory: Memory, turn: number): MessageEvent | undefined {
  const direction = random.pick(["sent", "received"] as const);
  const by = direction === "sent" ? "self" : "peer";
  const id = `m:${turn}`;
  const of = (kind: string, body: MessageEvent["body"], extra: Extra = {}) =>
    message(direction, kind, id, body, { at: minute(turn), ...extra });
  const theirs = memory.messages.filter((one) => one.by !== by).map((one) => one.id);
  const agreement = memory.agreement ?? memory.acceptance;
  const basis = agreement ? { kind: "agreement", agreement: agreement.name } : PLAIN.basis;
  const plain = { operation, input: { amount: random.pick([1, 2]) }, basis };
  const kinds = ["describe", "description", "propose", "accept", "refuse", "notice", "withdraw"];
  switch (random.pick([...kinds, "invoke", "challenge", "deliver", "receipt"])) {
    case "describe":
      return of("describe", {});
    case "description": {
      const question = memory.messages.find((one) => one.by !== by && one.kind === "describe");
      return question && of("description", {}, { inReplyTo: question.id });
    }
    case "propose":
      return of("propose", {
        operation,
        round: (memory.offer?.round ?? 0) + 1,
        termsDigest: `digest:${turn}`,
        ...(memory.offer && { counters: memory.offer.id }),
      });
    case "accept":
      return of("accept", {
        proposal: memory.offer?.id,
        termsDigest: memory.offer?.digest,
        agreement: `agreement:${turn}`,
      });
    case "refuse":
    case "notice": {
      const unadmitted =
        direction === "sent" && random.chance(0.3)
          ? { id: `m:refused:${turn}`, kind: "invoke", body: plain }
          : undefined;
      const ref = unadmitted?.id ?? random.pick(theirs);
      if (!ref) return undefined;
      return of(
        random.pick(["refuse", "unsupported", "indeterminate"]),
        { ref, reason: "prohibited" },
        { inReplyTo: ref, ...(unadmitted && { unadmitted }) },
      );
    }
    case "withdraw": {
      const offer = memory.offer ?? memory.acceptance?.offer;
      if (!offer) return undefined;
      return of("refuse", { ref: offer.id, termsDigest: offer.digest, reason: "x" });
    }
    case "invoke": {
      const open = memory.challenges.at(-1);
      return of("invoke", {
        ...(open?.body ?? plain),
        ...(open && { challenge: { id: open.id, nonce: open.nonce } }),
      });
    }
    case "challenge": {
      const unadmitted =
        direction === "sent" && random.chance(0.5)
          ? memory.state === "agreed" && random.chance(0.8)
            ? {
                id: `m:refused:${turn}`,
                kind: "deliver",
                body: { ref: agreement?.id, basis, operation },
              }
            : { id: `m:refused:${turn}`, kind: "invoke", body: plain }
          : undefined;
      const own = memory.requests.filter((one) => one.by === by && one.delivery);
      const ref = unadmitted?.id ?? own.at(-1)?.delivery ?? random.pick(theirs);
      if (!ref) return undefined;
      // The conversation leaves out a request on its own beside an offer or an agreement.
      const target = unadmitted?.body ?? memory.requests.find((one) => one.id === ref);
      if ((memory.offer || agreement) && target && target.basis.kind !== "agreement")
        return undefined;
      const needs = { id: `needs:${turn}`, nonce: `nonce:${turn}`, expiresAt: minute(900) };
      const claim = random.chance(0.6);
      const more = claim ? { claim: "income" } : { approval: "face check" };
      return of(
        "challenge",
        { ref, reason: "x", needs: { ...needs, ...more } },
        {
          inReplyTo: ref,
          challengeFor: claim ? "claim" : "mandate-approval",
          ...(unadmitted && { unadmitted }),
        },
      );
    }
    case "deliver": {
      const open = memory.requests.find(
        (one) => one.by !== by && (!one.delivery || one.reopenedBy),
      );
      const answered = open?.basis.kind === "agreement" ? open.basis : undefined;
      return of("deliver", {
        ref: open?.id,
        operation,
        basis: answered ?? { kind: "invocation", invocation: open?.id },
      });
    }
    default: {
      if (!agreement) return undefined;
      const { acceptance } = memory;
      return of(
        "receipt",
        {
          ref: agreement.id,
          activity: "activity:1",
          outcome: random.pick(["completed", "completed", "not-executed", "uncertain"]),
          final: random.chance(0.3),
        },
        acceptance && random.chance(0.3)
          ? {
              inReplyTo: acceptance.message,
              acknowledges: { agreement: acceptance.id, acceptance: acceptance.message },
            }
          : {},
      );
    }
  }
}

const inModel = (memory: Memory, deep: boolean) =>
  JSON.stringify([
    memory.offer?.id,
    (memory.agreement ?? memory.acceptance)?.id,
    memory.requests.map((one) => [one.id, one.by, !!one.delivery && !one.reopenedBy]),
    deep && [
      // The engine has one phase for an acceptance that was sent and one that was admitted.
      memory.state === "acceptance-sent" ? "agreed" : memory.state,
      memory.state === "challenged" && memory.challenges.at(-1)?.nonce,
    ],
  ]);
const inEngine = (state: ConversationState, deep: boolean) =>
  JSON.stringify([
    state.openProposal?.id,
    state.agreement,
    Object.entries(state.requests ?? {}).map(([id, one]) => [id, one.by, !!one.delivered]),
    deep && [state.phase, state.phase === "challenged" && state.challenge?.nonce],
  ]);

/** The event as the engine takes it, with what its runtime knows beside the message. */
function engineEvent(
  engine: ConversationState,
  memory: Memory,
  event: MessageEvent,
  setting: Setting,
) {
  const at = event.at ?? minute(0);
  const asMessage = (one: { kind: string; id: string; body: object }) =>
    ({
      ...one,
      conversation: "conversation:1",
      configuration: CONFIGURATION,
    }) as unknown as AnyMessage;
  const beside = {
    agreementByDigest: !setting.agreementById,
    ...(setting.deliveryBy && { agreementDelivery: setting.deliveryBy }),
  };
  const candidate = event.unadmitted && asMessage(event.unadmitted);
  let target: ReturnType<typeof challengeTarget>;
  if (candidate && event.kind === "challenge") {
    const after = engineStep(
      engine,
      { type: "message", direction: "in", message: candidate, at, ...beside },
      LIMITS,
    );
    if (after.ok || candidate.kind === "invoke")
      target = challengeTarget(after.ok ? after.state : engine, candidate);
  }
  const offer = memory.acceptance?.offer;
  return {
    type: "message",
    direction: event.direction === "sent" ? "out" : "in",
    message: { ...asMessage(event), inReplyTo: event.inReplyTo, createdAt: at },
    at,
    ...beside,
    ...(event.unadmitted && { refusedInbound: event.unadmitted.id }),
    ...(target && { challengedRequest: { ...target, expected: challengeState(engine) } }),
    ...(offer && { withdrawalAgreement: { offer: offer.id, termsDigest: offer.digest } }),
  } as unknown as ConversationEvent;
}

/** Where the phase of the engine holds more than that of the model, and the comparison stops. */
function stops(
  engine: ConversationState,
  before: Memory,
  transition: string,
  event: MessageEvent,
): string | undefined {
  if (event.kind === "receipt" && ["uncertain", "completed", "failed"].includes(engine.phase))
    return `a receipt gives the engine the outcome ${engine.phase}`;
  if (transition === "deliver" && before.state === "invoked" && engine.phase === "completed")
    return "a standalone delivery completes the work in the engine";
  if (
    transition === "challenge-request-under-agreement" &&
    ["agreed", "acceptance-sent"].includes(before.state) &&
    engine.phase === "challenged"
  )
    return "a challenge under an agreement";
  return undefined;
}

/**
 * One random conversation. Messages that the core of the engine takes are given to the model, and
 * selected fields are compared. What the engine refuses is no event. The other direction is not
 * compared.
 */
function compare(
  seed: number,
  used: Set<string>,
  stopped: Map<string, number>,
): string | undefined {
  const random = generator(seed);
  const deliveryBy = random.pick(["offeror", "acceptor", undefined] as const);
  const setting: Setting = {
    ...SETTING,
    agreementById: random.chance(0.7),
    ...(deliveryBy && { deliveryBy }),
  };
  let memory = openConversation("conversation:1");
  let engine: ConversationState = {
    ...engineOpen({
      id: "conversation:1",
      role: "initiator",
      peer: {},
      configuration: CONFIGURATION,
      at: minute(0),
    }),
    requiredOutcomes: random.pick([[], ["peer"]] as const),
  };
  for (let turn = 1; turn < 40; turn++) {
    const event = nextMessage(random, memory, turn);
    if (!event) continue;
    const theirs = engineStep(engine, engineEvent(engine, memory, event, setting), LIMITS);
    if (!theirs.ok) continue;
    const mine = step(model, memory, event, setting);
    const where = `${seed}/${turn} ${event.direction} ${event.kind} in ${memory.state}`;
    if (!mine.ok) return `${where}: ${mine.matching} ${mine.broken}`;
    used.add(`${mine.transition} from ${memory.state}`);
    engine = theirs.state;
    const stop = stops(engine, memory, mine.transition, event);
    memory = mine.memory;
    const deep = !stop;
    if (inModel(memory, deep) !== inEngine(engine, deep))
      return `${where}: ${inModel(memory, deep)}, engine ${inEngine(engine, deep)}`;
    if (stop) {
      stopped.set(stop, (stopped.get(stop) ?? 0) + 1);
      return undefined;
    }
  }
  return undefined;
}

describe("the conversation and the reference engine", () => {
  it("agree on each message that the engine admits", () => {
    const used = new Set<string>();
    const stopped = new Map<string, number>();
    for (let seed = 1; seed <= 20_000; seed++) expect(compare(seed, used, stopped)).toBeUndefined();
    // Each reason to stop occurs, and there is no other.
    expect([...stopped.keys()].sort()).toEqual([
      "a challenge under an agreement",
      "a receipt gives the engine the outcome completed",
      "a receipt gives the engine the outcome failed",
      "a receipt gives the engine the outcome uncertain",
      "a standalone delivery completes the work in the engine",
    ]);
    const reached = [...used];
    for (const example of EXAMPLES)
      if (example.gives) used.add(`${example.gives} from ${follow(model, example).memory.state}`);
    const missing = (seen: Iterable<string>) => {
      const all = model.transitions.flatMap(({ name, from }) =>
        [...from].map((state) => `${name} from ${state}`),
      );
      return all.filter((one) => ![...seen].includes(one)).sort();
    };
    // The examples hold the text to these alone.
    expect(missing(reached)).toEqual([
      "challenge-delivery from invoked",
      "invoke-again-under-agreement from acceptance-sent",
      "invoke-again-under-agreement from agreed",
      "receipt from invoked",
    ]);
    expect(missing(used)).toEqual([]);
  });
});
