// AUTHORED-BY Claude Opus 5.6
/**
 * Follows the phase that `formal/flows/conversation.ttl` describes, for one side of one
 * conversation. An event is a message that this side has released or admitted: whether it may be
 * is decided earlier, at a gate. The graph says which transitions there are, where they start and
 * which guards and effects they have. This file holds what each named guard and effect means. A
 * guard or effect without a meaning here, or the other way round, is a load error.
 */

import type { Store } from "n3";
import { ANS, RDF } from "../names.ts";
import { graphOf, localName } from "./graph.ts";

export type Side = "self" | "peer";
export type Direction = "sent" | "received";
/** A field of a recorded message. The recordings are JSON, so its shape is not known here. */
export type Fields = Readonly<Record<string, unknown>>;

export interface MessageEvent {
  readonly kind: string;
  readonly direction: Direction;
  readonly id: string;
  readonly conversation: string;
  /** The agent at the other end: who sent a received message, or whom a sent one is for. */
  readonly peer?: string;
  readonly inReplyTo?: string;
  readonly body: Fields;
  /**
   * When this side released the message, or admitted it. Without it no deadline is judged: the
   * recordings have only the time when a message was made.
   */
  readonly at?: string;
  /** The body is free text beside the fields that identify what it answers. */
  readonly prose?: boolean;
  /** The time until which an offer stands. */
  readonly standsUntil?: string;
  /** For a withdrawal: the signed envelope was valid when it arrived. */
  readonly validAtReceipt?: boolean;
  /** Whether an offer proposes terms. The model does not follow a proposal of a configuration. */
  readonly proposes?: "terms" | "configuration";
  /** What a challenge of a request asks for, as the gate that sent it classified it. */
  readonly challengeFor?: "mandate-approval" | "action-approval" | "claim";
  /** The acceptance that a receipt acknowledges, as the profile binds the two. */
  readonly acknowledges?: { readonly agreement: string; readonly acceptance: string };
  /** The message that a sent reply is about, when this side evaluated it and did not admit it. */
  readonly unadmitted?: { readonly id: string; readonly kind: string; readonly body: Fields };
}

/** What a side knows beside the conversation. `undefined` means that it is not known. */
export interface Setting {
  readonly sameValue: (a: unknown, b: unknown) => boolean;
  /** Who owes a delivery under an agreement, by operation. */
  readonly deliveryBy?: "offeror" | "acceptor";
  /** Messages name an agreement by the identifier in the acceptance, not by the digest of its terms. */
  readonly agreementById?: boolean;
  /** An answer to a challenge names the identifier of the needs too, beside the nonce. */
  readonly requireNeedsId?: boolean;
}

interface Offer {
  readonly id: string;
  readonly by: Side;
  readonly digest: unknown;
  readonly round: number;
  readonly standsUntil?: string;
}
interface Agreement {
  readonly id: string;
  readonly name: string;
  readonly offer: Offer;
}
interface Request {
  readonly id: string;
  readonly by: Side;
  readonly basis: Fields;
  readonly body?: Fields;
  /** The delivery that answers it. */
  readonly delivery?: string;
  /** The challenge that asked for another delivery. */
  readonly reopenedBy?: string;
}
interface Challenge {
  readonly message: string;
  readonly by: Side;
  /** The identifier of the request that it is about. */
  readonly request: unknown;
  readonly id: unknown;
  readonly nonce: unknown;
  readonly expiresAt?: string;
  /** Whether the answer has to be the same request: a stronger approval of the mandate (document 14). */
  readonly sameRequest: boolean;
  readonly body?: Fields;
}
export interface Memory {
  readonly conversation: string;
  readonly state: string;
  readonly peer?: string;
  readonly messages: readonly { readonly id: string; readonly by: Side; readonly kind: string }[];
  readonly offer?: Offer;
  readonly withdrawn: readonly string[];
  /** The acceptance that this side sent, until the offeror acknowledges it. */
  readonly acceptance?: Agreement & {
    readonly message: string;
    readonly crossingEligible: boolean;
  };
  readonly agreement?: Agreement;
  readonly requests: readonly Request[];
  readonly challenges: readonly Challenge[];
  readonly receipts: readonly {
    readonly by: Side;
    readonly ref: unknown;
    readonly activity: unknown;
    readonly outcome: unknown;
    readonly final: boolean;
  }[];
}

export interface Transition {
  readonly name: string;
  readonly kind?: string;
  readonly directions: readonly Direction[];
  readonly from: ReadonlySet<string>;
  readonly to?: string;
  readonly guards: readonly string[];
  readonly effects: readonly string[];
}
export interface Conversation {
  /** Each state, and whether the conversation is closed in it. */
  readonly states: ReadonlyMap<string, boolean>;
  readonly transitions: readonly Transition[];
  readonly always: readonly string[];
}

interface Context {
  readonly memory: Memory;
  readonly message: MessageEvent;
  readonly by: Side;
  readonly setting: Setting;
}

const object = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
/** Whether a time has not come yet, as far as the deadline and the time of the event are known. */
const ahead = (time: string | undefined, at: string | undefined) =>
  time === undefined || at === undefined || Date.parse(at) < Date.parse(time);

const invocationOf = (body: Fields) => ({
  operation: body.operation,
  input: body.input,
  basis: body.basis,
  purpose: body.purpose ?? null,
});
const underAgreement = (basis: unknown) => object(basis).kind === "agreement";
const governs = (agreement: Agreement | undefined, basis: unknown) =>
  underAgreement(basis) && agreement !== undefined && object(basis).agreement === agreement.name;
/** The challenge that a message names in its body. */
const namedChallenge = ({ memory, message, by, setting }: Context) => {
  const { id, nonce } = object(message.body.challenge);
  return memory.challenges.find(
    (one) =>
      one.by !== by &&
      nonce !== undefined &&
      one.nonce === nonce &&
      (!setting.requireNeedsId || one.id === id),
  );
};
/** The invocation that a challenge targets. One sender never gives two messages one identifier. */
const challengedRequest = ({ memory, message, by }: Context): Fields | undefined =>
  message.unadmitted
    ? message.unadmitted.kind === "invoke" && message.unadmitted.id === message.body.ref
      ? message.unadmitted.body
      : undefined
    : memory.requests.find((one) => one.by !== by && one.id === message.body.ref)?.body;
/** The request whose delivery a challenge targets. */
const challengedDelivery = ({ memory, message, by }: Context) =>
  message.unadmitted
    ? message.unadmitted.kind === "deliver" && message.unadmitted.id === message.body.ref
      ? memory.requests.find((one) => one.by === by && one.id === message.unadmitted?.body.ref)
      : undefined
    : memory.requests.find((one) => one.by === by && one.delivery === message.body.ref);
/** The request that a delivery answers, while it waits for one. */
const openRequest = ({ memory, message, by }: Context) =>
  memory.requests.find(
    (one) => one.by !== by && one.id === message.body.ref && (!one.delivery || one.reopenedBy),
  );
const acknowledges = ({ memory, message }: Context) =>
  memory.state === "acceptance-sent" &&
  message.direction === "received" &&
  memory.acceptance !== undefined &&
  message.acknowledges?.agreement === memory.acceptance.id &&
  message.acknowledges.acceptance === memory.acceptance.message;
const replaced = (requests: readonly Request[], next: Request) =>
  requests.map((one) => (one.by === next.by && one.id === next.id ? next : one));

/** Whether a receipt names an agreement or a message that this side knows. */
export function knowsSubject(memory: Memory, message: MessageEvent): boolean {
  const { ref } = message.body;
  const agreements = [memory.agreement, memory.acceptance, memory.acceptance?.message];
  return (
    agreements.some((one) => (typeof one === "object" ? one.id : one) === ref) ||
    memory.messages.some((one) => one.id === ref)
  );
}

const guards: Readonly<Record<string, (context: Context) => boolean>> = {
  "same-conversation": ({ memory, message }) => message.conversation === memory.conversation,
  "from-the-peer": ({ memory, message }) =>
    message.direction !== "received" || memory.peer === undefined || message.peer === memory.peer,
  "answers-describe": ({ memory, message, by }) =>
    memory.messages.some(
      (one) => one.by !== by && one.kind === "describe" && one.id === message.inReplyTo,
    ),
  "is-terms-offer": ({ message }) => message.proposes === "terms",
  "opening-round": ({ message }) => message.body.round === 1 && !message.body.counters,
  "counters-open-offer": ({ memory, message, by }) =>
    memory.offer !== undefined &&
    message.body.counters === memory.offer.id &&
    memory.offer.by !== by,
  "next-round": ({ memory, message }) => message.body.round === (memory.offer?.round ?? 0) + 1,
  "names-open-offer": ({ memory, message }) =>
    memory.offer !== undefined && message.body.proposal === memory.offer.id,
  "offer-of-other-side": ({ memory, by }) => memory.offer !== undefined && memory.offer.by !== by,
  "terms-digest-matches": ({ memory, message }) =>
    memory.offer !== undefined && message.body.termsDigest === memory.offer.digest,
  "offer-in-time": ({ memory, message }) => ahead(memory.offer?.standsUntil, message.at),
  "names-request": (context) => challengedRequest(context) !== undefined,
  "request-under-agreement": (context) => underAgreement(challengedRequest(context)?.basis),
  "request-without-agreement": (context) => !underAgreement(challengedRequest(context)?.basis),
  "challenge-open": (context) => {
    const { message } = context;
    return ahead(
      message.kind === "challenge"
        ? text(object(message.body.needs).expiresAt)
        : namedChallenge(context)?.expiresAt,
      message.at,
    );
  },
  "asks-to-replace-delivery": (context) => challengedDelivery(context) !== undefined,
  "is-withdrawal": ({ message }) => message.body.termsDigest !== undefined,
  "no-withdrawal": ({ message }) => message.body.termsDigest === undefined,
  "withdraws-own-open-offer": ({ memory, message, by }) =>
    memory.offer !== undefined &&
    memory.offer.by === by &&
    memory.offer.id === message.body.ref &&
    memory.offer.digest === message.body.termsDigest &&
    ahead(memory.offer.standsUntil, message.at),
  "crosses-acceptance": ({ memory: { acceptance }, message }) =>
    acceptance !== undefined &&
    acceptance.offer.id === message.body.ref &&
    acceptance.offer.digest === message.body.termsDigest &&
    (ahead(acceptance.offer.standsUntil, message.at) ||
      (acceptance.crossingEligible && message.validAtReceipt === true)),
  "names-message-of-recipient": ({ memory, message, by }) =>
    message.unadmitted === undefined &&
    memory.messages.some((one) => one.id === message.body.ref && one.by !== by),
  "answers-refused-message": ({ message }) =>
    message.unadmitted !== undefined &&
    message.unadmitted.id === message.body.ref &&
    message.inReplyTo === message.body.ref,
  "under-agreement": ({ message }) => underAgreement(message.body.basis),
  "not-under-agreement": ({ message }) => !underAgreement(message.body.basis),
  "names-agreement": ({ memory, message }) =>
    governs(memory.agreement ?? memory.acceptance, message.body.basis),
  "no-challenge-named": ({ message }) => !message.body.challenge,
  "answers-challenge": (context) => namedChallenge(context) !== undefined,
  "same-request": (context) => {
    const challenge = namedChallenge(context);
    if (!challenge?.sameRequest) return true;
    const { message, setting } = context;
    return (
      challenge.body !== undefined &&
      message.id !== challenge.request &&
      setting.sameValue(invocationOf(challenge.body), invocationOf(message.body))
    );
  },
  "answers-open-request": (context) => openRequest(context) !== undefined,
  "prose-reply-binding": (context) => {
    const { message } = context;
    if (!message.prose) return true;
    const open = openRequest(context);
    if (!open) return false;
    const basis = object(message.body.basis);
    const sameBasis = underAgreement(open.basis)
      ? underAgreement(basis) && basis.agreement === open.basis.agreement
      : basis.kind === "invocation" && basis.invocation === open.id;
    return sameBasis && message.inReplyTo === (open.reopenedBy ?? open.id);
  },
  "receipt-reference": ({ memory, message }) => knowsSubject(memory, message),
  "acknowledges-sent-acceptance": acknowledges,
  "other-receipt": (context) => !acknowledges(context),
};

/** The agreement that an acceptance names, if the offeror admits it. */
const agreementOf = ({ memory, message, setting }: Context): Agreement | undefined => {
  const id = text(message.body.agreement);
  return id === undefined || !memory.offer
    ? undefined
    : {
        id,
        name: setting.agreementById ? id : String(memory.offer.digest),
        offer: memory.offer,
      };
};
const withDuty = (context: Context): Partial<Memory> => {
  const { memory, by, setting } = context;
  const agreement = agreementOf(context);
  if (!setting.deliveryBy || !agreement) return {};
  const owed: Request = {
    id: agreement.id,
    // The side that does not deliver is the one that asks.
    by: setting.deliveryBy === "offeror" ? by : agreement.offer.by,
    basis: { kind: "agreement", agreement: agreement.name },
  };
  return { requests: [...memory.requests, owed] };
};

const effects: Readonly<Record<string, (context: Context) => Partial<Memory>>> = {
  "opens-offer": ({ message, by }) => ({
    offer: {
      id: message.id,
      by,
      digest: message.body.termsDigest,
      round: Number(message.body.round),
      ...(message.standsUntil && { standsUntil: message.standsUntil }),
    },
  }),
  "records-sent-acceptance": (context) => {
    const agreement = agreementOf(context);
    return {
      offer: undefined,
      ...(agreement && {
        acceptance: { ...agreement, message: context.message.id, crossingEligible: true },
      }),
      ...withDuty(context),
    };
  },
  "forms-agreement": (context) => {
    const agreement = agreementOf(context);
    return { offer: undefined, ...(agreement && { agreement }) };
  },
  "records-delivery-duty": withDuty,
  "withdraws-offer": ({ memory, message }) => ({
    ...(memory.offer?.id === message.body.ref && { offer: undefined }),
    withdrawn: [...memory.withdrawn, String(message.body.ref)],
  }),
  "voids-crossing-agreement": ({ memory }) => ({
    acceptance: undefined,
    requests: memory.requests.filter((one) => !governs(memory.acceptance, one.basis)),
  }),
  "opens-challenge": (context) => {
    const needs = object(context.message.body.needs);
    const expiresAt = text(needs.expiresAt);
    const body = challengedRequest(context);
    const challenge: Challenge = {
      message: context.message.id,
      by: context.by,
      request: context.message.body.ref,
      id: needs.id,
      nonce: needs.nonce,
      sameRequest: context.message.challengeFor === "mandate-approval",
      ...(expiresAt && { expiresAt }),
      ...(body && { body }),
    };
    return { challenges: [...context.memory.challenges, challenge] };
  },
  "reopens-delivery": (context) => {
    const request = challengedDelivery(context);
    if (!request) return {};
    const next = { ...request, reopenedBy: context.message.id };
    return { requests: replaced(context.memory.requests, next) };
  },
  "records-request": (context) => {
    const { memory, message, by } = context;
    const answered = namedChallenge(context);
    const { body } = message;
    return {
      challenges: memory.challenges.filter((one) => one !== answered),
      requests: [...memory.requests, { id: message.id, by, basis: object(body.basis), body }],
    };
  },
  "closes-request": (context) => {
    const open = openRequest(context);
    if (!open) return {};
    const { reopenedBy: _answered, ...rest } = open;
    return {
      requests: replaced(context.memory.requests, { ...rest, delivery: context.message.id }),
    };
  },
  "acknowledges-acceptance": ({ memory }) => {
    if (!memory.acceptance) return {};
    const { message: _message, crossingEligible: _eligible, ...agreement } = memory.acceptance;
    return { acceptance: undefined, agreement };
  },
  "records-outcome": ({ memory, message, by }) => {
    const { ref, activity, outcome, final } = message.body;
    return { receipts: [...memory.receipts, { by, ref, activity, outcome, final: !!final }] };
  },
};

/** Reads the conversation and refuses a graph whose guards or effects this file cannot decide. */
export function loadConversation(data: Store): Conversation {
  const graph = graphOf(data);
  const states = new Map(
    graph.all("ConversationState").map((s) => [localName(s.value), s.flag("terminal")]),
  );
  const every = "every-message";
  const guardNodes = graph.all("Guard");
  const compare = (what: string, declared: string[], known: string[]) => {
    const odd = [
      ...declared.filter((name) => !known.includes(name)),
      ...known.filter((name) => !declared.includes(name)),
    ];
    if (odd.length > 0)
      throw new Error(`${what} described on one side only: ${[...new Set(odd)].join(", ")}`);
  };
  const guardNames = guardNodes.map((node) => localName(node.value)).filter((n) => n !== every);
  compare("Guards", guardNames, Object.keys(guards));
  compare(
    "Effects",
    graph.all("Effect").map((node) => localName(node.value)),
    Object.keys(effects),
  );
  const transitions = graph.all("Transition").map(
    (node): Transition => ({
      name: localName(node.value),
      kind: node.optional("onKind"),
      directions: node.names("direction").map((name) => name.toLowerCase() as Direction),
      from: new Set(node.names("from")),
      to: node.optional("to"),
      guards: node.names("guard"),
      effects: node.names("effect"),
    }),
  );
  const always = guardNodes.find((node) => localName(node.value) === every)?.names("guard") ?? [];
  return { states, transitions, always };
}

/** The rules that a gate applies before a message is an event here, and those that are no rule. */
export function decidedBefore(data: Store) {
  const rules = graphOf(data)
    .all("Guard")
    .flatMap((node) => node.nodes("decidedBefore"))
    .map((node) => node.value);
  const isRule = (rule: string) => data.countQuads(rule, `${RDF}type`, `${ANS}CheckRule`, null) > 0;
  return { rules, unknown: rules.filter((rule) => !isRule(rule)) };
}

export function openConversation(conversation: string): Memory {
  return {
    conversation,
    state: "open",
    messages: [],
    withdrawn: [],
    requests: [],
    challenges: [],
    receipts: [],
  };
}

export type StepResult =
  | { readonly ok: true; readonly memory: Memory; readonly transition: string }
  | {
      readonly ok: false;
      /** None matches: a gap in the model. More than one matches: a fault of the model. */
      readonly matching: readonly string[];
      /** The guards that fail in the transitions for this kind that start in this state. */
      readonly broken: readonly string[];
    };

/** Follows one event. It says nothing about whether a gate should have let the message through. */
export function step(
  model: Conversation,
  memory: Memory,
  message: MessageEvent,
  setting: Setting,
): StepResult {
  const by: Side = message.direction === "received" ? "peer" : "self";
  const context: Context = { memory, message, by, setting };
  const failing = (names: readonly string[]) => names.filter((name) => !guards[name]?.(context));
  const here = model.transitions.filter(
    (one) =>
      one.kind === message.kind &&
      one.directions.includes(message.direction) &&
      one.from.has(memory.state),
  );
  const always = failing(model.always);
  const matching = always.length ? [] : here.filter((one) => failing(one.guards).length === 0);
  const [transition] = matching;
  if (!transition || matching.length > 1)
    return {
      ok: false,
      matching: matching.map((one) => one.name),
      broken: [...new Set([...always, ...here.flatMap((one) => failing(one.guards))])],
    };
  // Every effect reads the memory as it was, so their order does not matter.
  const next: Memory = Object.assign(
    { ...memory },
    ...transition.effects.map((name) => effects[name]?.(context)),
  );
  return {
    ok: true,
    transition: transition.name,
    memory: {
      ...next,
      state: transition.to ?? memory.state,
      messages: [...memory.messages, { id: message.id, by, kind: message.kind }],
      ...(message.peer !== undefined && { peer: message.peer }),
    },
  };
}
