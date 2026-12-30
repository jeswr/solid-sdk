// AUTHORED-BY Claude Opus 5.6
/**
 * Runs the conversation that `formal/flows/conversation.ttl` describes. The graph says which
 * transitions there are, where they start and which guards and effects they have. This file
 * holds what each named guard and effect means, and nothing about which kind goes with which
 * state. A guard or effect without a meaning here, or the other way round, is a load error.
 */

import type { Store } from "n3";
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
  readonly configuration: string;
  /** The agent at the other end: who sent a received message, or whom a sent one is for. */
  readonly peer?: string;
  readonly inReplyTo?: string;
  readonly body: Fields;
  readonly at: string;
  /** This side answers a message that it did not admit. */
  readonly answersRefused?: string;
  /** The request a sent challenge is about, when this side has not admitted it. */
  readonly challenged?: { readonly id: string; readonly delivery: boolean; readonly body: Fields };
}
export interface LocalEvent {
  readonly event: string;
  readonly at: string;
}

/** What a side knows beside the conversation. `undefined` means that it is not known. */
export interface Setting {
  readonly maxMessages: number;
  readonly maxRounds: number;
  /** Whether the first configuration is the second or a stronger one. */
  readonly atLeast: (offered: string, inForce: string) => boolean;
  readonly sameValue: (a: unknown, b: unknown) => boolean;
  /** Who owes a delivery under an agreement, by operation. */
  readonly deliveryBy?: "offeror" | "acceptor";
  readonly agreementByDigest?: boolean;
}

interface Request {
  readonly by: Side;
  readonly operation: Fields;
  readonly basis: Fields;
  readonly body?: Fields;
  readonly delivered?: boolean;
  readonly delivery?: string;
  readonly replacementUntil?: string;
}
export interface Memory {
  readonly conversation: string;
  readonly state: string;
  readonly configuration?: string;
  readonly peer?: string;
  readonly messages: readonly { readonly id: string; readonly direction: Direction }[];
  readonly operation?: Fields;
  readonly offer?: {
    readonly id: string;
    readonly by: Side;
    readonly digest: unknown;
    readonly round: number;
  };
  /** The offer this side accepted, until the other side acknowledges. */
  readonly crossing?: {
    readonly offer: string;
    readonly digest: unknown;
    readonly acceptance: string;
  };
  readonly agreement?: { readonly id: string; readonly name: string };
  readonly invocation?: string;
  readonly challenge?: {
    readonly id: unknown;
    readonly nonce: unknown;
    readonly expiresAt: string;
    readonly by: Side;
    readonly body?: Fields;
  };
  readonly requests: Readonly<Record<string, Request>>;
  readonly required: readonly Side[];
  readonly outcomes: Readonly<Partial<Record<Side, string>>>;
}

export interface Transition {
  readonly name: string;
  readonly kind?: string;
  readonly event?: string;
  readonly directions: readonly Direction[];
  readonly from: ReadonlySet<string>;
  readonly to?: string;
  readonly guards: readonly string[];
  readonly effects: readonly string[];
  /** The reason for a message that meant this transition in a state where it does not start. */
  readonly elsewhere?: string;
}
export interface Conversation {
  readonly states: ReadonlyMap<string, boolean>;
  readonly transitions: readonly Transition[];
  readonly always: readonly string[];
  /** The reason code of each guard that has one. */
  readonly reasons: ReadonlyMap<string, string>;
}
export type StepResult =
  | { readonly ok: true; readonly memory: Memory; readonly transition: string }
  | {
      readonly ok: false;
      readonly reasons: readonly string[];
      /** The guards that failed. None means that nothing of this kind can come now. */
      readonly broken: readonly string[];
    };

interface Context {
  /** Whether the state of this side is one that the graph calls terminal. */
  readonly closed: boolean;
  readonly memory: Memory;
  readonly message?: MessageEvent;
  readonly by: Side;
  readonly setting: Setting;
}

const object = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const before = (a: string, b: string | undefined) =>
  b !== undefined && Date.parse(a) < Date.parse(b);

/** The request a message names, with the fields that the next guards compare. */
const request = ({ memory, message }: Context) => memory.requests[text(message?.body.ref) ?? ""];
const invocationOf = (body: Fields) => ({
  operation: body.operation,
  input: body.input,
  basis: body.basis,
  purpose: body.purpose ?? null,
});
const isNotice = (message: MessageEvent) =>
  message.kind === "unsupported" &&
  (message.body.reason === "unsupported-configuration" ||
    message.body.reason === "unsupported-profile");
const crosses = ({ memory, message }: Context) =>
  message?.kind === "refuse" &&
  message.direction === "received" &&
  message.body.termsDigest !== undefined &&
  memory.agreement !== undefined &&
  memory.crossing?.offer === message.body.ref &&
  memory.crossing?.digest === message.body.termsDigest;
/** The outcomes of the sides that must report one, with this receipt counted. */
const outcomes = ({ memory, message, by }: Context) => {
  const known = { ...memory.outcomes, [by]: message?.body.outcome };
  return memory.required.map((side) => known[side]);
};
const agreedDelivery = ({ memory, message, by }: Context) => {
  const id = memory.agreement?.id;
  const open = id === undefined ? undefined : memory.requests[id];
  if (
    memory.state !== "agreed" ||
    open?.by !== by ||
    !message ||
    message.inReplyTo !== message.body.ref
  )
    return undefined;
  const replaceable = message.challenged
    ? message.challenged.delivery && object(open.basis).kind === "agreement" && !open.delivered
    : open.delivered && open.delivery === message.body.ref;
  return replaceable && "claim" in object(message.body.needs) ? id : undefined;
};
const agreementGoverns = (memory: Memory, basis: Fields) =>
  basis.kind === "agreement" && basis.agreement === memory.agreement?.name;

const guards: Readonly<Record<string, (context: Context) => boolean>> = {
  "same-conversation": ({ memory, message }) => message?.conversation === memory.conversation,
  "from-the-peer": ({ memory, message }) =>
    message?.direction !== "received" || memory.peer === undefined || message.peer === memory.peer,
  "not-closed": (context) => !context.closed || crosses(context),
  "message-limit": (context) =>
    crosses(context) || context.memory.messages.length < context.setting.maxMessages,
  "configuration-held": ({ memory, message, setting }) =>
    memory.configuration === undefined ||
    message === undefined ||
    isNotice(message) ||
    setting.atLeast(message.configuration, memory.configuration),
  "opening-round": ({ message }) => message?.body.round === 1 && !message.body.counters,
  "counters-open-offer": ({ memory, message, by }) =>
    memory.offer !== undefined &&
    message?.body.counters === memory.offer.id &&
    memory.offer.by !== by,
  "next-round": ({ memory, message }) => message?.body.round === (memory.offer?.round ?? 0) + 1,
  "round-limit": ({ message, setting }) => Number(message?.body.round) <= setting.maxRounds,
  "same-operation": ({ memory, message }) =>
    memory.operation === undefined || object(message?.body.operation).id === memory.operation.id,
  "names-open-offer": ({ memory, message }) =>
    memory.offer !== undefined && message?.body.proposal === memory.offer.id,
  "offer-of-other-side": ({ memory, by }) => memory.offer !== undefined && memory.offer.by !== by,
  "terms-digest-matches": ({ memory, message }) =>
    memory.offer !== undefined && message?.body.termsDigest === memory.offer.digest,
  "names-request": ({ memory, message }) =>
    message?.challenged
      ? !message.challenged.delivery &&
        message.body.ref === message.challenged.id &&
        message.inReplyTo === message.challenged.id
      : memory.invocation !== undefined && message?.body.ref === memory.invocation,
  "challenge-open": ({ memory, message }) => {
    if (!message) return false;
    const expiry =
      message.kind === "challenge"
        ? text(object(message.body.needs).expiresAt)
        : memory.challenge?.expiresAt;
    return before(message.at, expiry);
  },
  "asks-to-replace-delivery": (context) => agreedDelivery(context) !== undefined,
  "is-withdrawal": ({ message }) => message?.body.termsDigest !== undefined,
  "no-withdrawal": ({ message }) => message?.body.termsDigest === undefined,
  "withdraws-own-open-offer": ({ memory, message, by }) =>
    memory.offer !== undefined &&
    memory.offer.by === by &&
    memory.offer.id === message?.body.ref &&
    memory.offer.digest === message?.body.termsDigest,
  "crosses-acceptance": crosses,
  "names-message-of-recipient": ({ memory, message }) =>
    memory.messages.some(
      (entry) => entry.id === message?.body.ref && entry.direction !== message?.direction,
    ),
  "answers-refused-message": ({ message }) =>
    message?.direction === "sent" &&
    message.answersRefused !== undefined &&
    message.answersRefused === message.body.ref &&
    message.inReplyTo === message.body.ref,
  "under-agreement": ({ message }) => object(message?.body.basis).kind === "agreement",
  "not-under-agreement": ({ message }) => object(message?.body.basis).kind !== "agreement",
  "repeats-no-agreed-request": ({ message }) => object(message?.body.basis).kind !== "agreement",
  "names-agreement": ({ memory, message }) => agreementGoverns(memory, object(message?.body.basis)),
  "no-challenge-named": ({ message }) => !message?.body.challenge,
  "answers-challenge": ({ memory, message, by }) => {
    const named = object(message?.body.challenge);
    return (
      memory.challenge !== undefined &&
      memory.challenge.by !== by &&
      named.id === memory.challenge.id &&
      named.nonce === memory.challenge.nonce
    );
  },
  "same-request": ({ memory, message, setting }) =>
    memory.challenge?.body !== undefined &&
    message !== undefined &&
    setting.sameValue(invocationOf(memory.challenge.body), invocationOf(message.body)),
  "answers-open-request": (context) => {
    const open = request(context);
    return open !== undefined && open.by !== context.by && !open.delivered;
  },
  "replacement-open": (context) => {
    const until = request(context)?.replacementUntil;
    return (
      until === undefined || (context.message !== undefined && before(context.message.at, until))
    );
  },
  "same-operation-as-request": (context) => {
    const asked = object(request(context)?.operation);
    const given = object(context.message?.body.operation);
    return asked.id === given.id && asked.version === given.version;
  },
  "same-basis-as-request": (context) => {
    const asked = object(request(context)?.basis);
    const given = object(context.message?.body.basis);
    return asked.kind === "agreement"
      ? given.kind === "agreement" &&
          given.agreement === asked.agreement &&
          agreementGoverns(context.memory, given)
      : given.kind === "invocation" && given.invocation === context.message?.body.ref;
  },
  "answers-the-invocation": ({ memory, message }) => message?.body.ref === memory.invocation,
  "informs-only": ({ message }) => !message?.body.final && message?.body.outcome !== "uncertain",
  "states-outcome": ({ message }) => !!message?.body.final || message?.body.outcome === "uncertain",
  "some-required-not-executed": (context) => outcomes(context).includes("not-executed"),
  "some-required-uncertain": (context) =>
    outcomes(context).includes("uncertain") && !outcomes(context).includes("not-executed"),
  "all-required-completed": (context) =>
    outcomes(context).length > 0 && outcomes(context).every((value) => value === "completed"),
  "required-outcomes-missing": (context) =>
    !outcomes(context).some((value) => value === "not-executed" || value === "uncertain") &&
    (outcomes(context).length === 0 || outcomes(context).some((value) => value !== "completed")),
  "holds-agreement": ({ memory }) => memory.agreement !== undefined,
  "holds-request-only": ({ memory }) =>
    memory.agreement === undefined && memory.invocation !== undefined,
  "holds-neither": ({ memory }) =>
    memory.agreement === undefined && memory.invocation === undefined,
};

const effects: Readonly<Record<string, (context: Context) => Partial<Memory>>> = {
  "opens-offer": ({ message, by }) => ({
    operation: object(message?.body.operation),
    offer: {
      id: message?.id ?? "",
      by,
      digest: message?.body.termsDigest,
      round: Number(message?.body.round),
    },
  }),
  "forms-agreement": ({ memory, message, setting }) => ({
    offer: undefined,
    agreement: {
      id: text(message?.body.agreement) ?? "",
      name: String(setting.agreementByDigest ? memory.offer?.digest : message?.body.agreement),
    },
    ...(message?.direction === "sent" &&
      memory.offer && {
        crossing: { offer: memory.offer.id, digest: memory.offer.digest, acceptance: message.id },
      }),
  }),
  "records-delivery-duty": ({ memory, message, by, setting }) => {
    const id = text(message?.body.agreement);
    if (!setting.deliveryBy || !memory.offer || !memory.operation || !id) return {};
    const agreement = setting.agreementByDigest ? memory.offer.digest : id;
    const owed: Request = {
      operation: memory.operation,
      basis: { kind: "agreement", agreement },
      // The side that does not deliver is the one that asks.
      by: setting.deliveryBy === "offeror" ? by : memory.offer.by,
    };
    return { requests: { ...memory.requests, [id]: owed } };
  },
  "drops-agreement": ({ memory }) => ({
    offer: undefined,
    agreement: undefined,
    crossing: undefined,
    requests: Object.fromEntries(
      Object.entries(memory.requests).filter(([, open]) => !agreementGoverns(memory, open.basis)),
    ),
  }),
  "opens-challenge": ({ memory, message, by }) => {
    const needs = object(message?.body.needs);
    const about = message?.challenged?.body ?? memory.requests[text(message?.body.ref) ?? ""]?.body;
    return {
      ...(message?.challenged && { operation: object(message.challenged.body.operation) }),
      challenge: {
        id: needs.id,
        nonce: needs.nonce,
        expiresAt: text(needs.expiresAt) ?? "",
        by,
        ...(about && { body: about }),
      },
    };
  },
  "reopens-delivery": (context) => {
    const id = agreedDelivery(context);
    const open = id === undefined ? undefined : context.memory.requests[id];
    if (id === undefined || !open) return {};
    const until = text(object(context.message?.body.needs).expiresAt);
    return {
      requests: {
        ...context.memory.requests,
        [id]: { ...open, delivered: false, ...(until && { replacementUntil: until }) },
      },
    };
  },
  "records-request": ({ memory, message, by }) => {
    if (!message) return {};
    const { operation, basis } = message.body;
    return {
      invocation: message.id,
      ...(object(basis).kind !== "agreement" && { operation: object(operation) }),
      requests: {
        ...memory.requests,
        [message.id]: {
          by,
          operation: object(operation),
          basis: object(basis),
          body: message.body,
        },
      },
    };
  },
  "closes-request": (context) => {
    const id = text(context.message?.body.ref) ?? "";
    const open = context.memory.requests[id];
    if (!open) return {};
    const { replacementUntil: _closed, ...rest } = open;
    return {
      requests: {
        ...context.memory.requests,
        [id]: { ...rest, delivered: true, delivery: context.message?.id ?? "" },
      },
    };
  },
  "acknowledges-acceptance": ({ memory, message }) =>
    message?.direction === "received" && acknowledged(memory, message)
      ? { crossing: undefined }
      : {},
  "records-outcome": ({ memory, message, by }) => ({
    outcomes: { ...memory.outcomes, [by]: String(message?.body.outcome) },
  }),
};

/** A receipt can name the acceptance itself, or the agreement that it made. */
const acknowledged = (memory: Memory, message: MessageEvent) =>
  message.body.ref === memory.crossing?.acceptance || message.body.ref === memory.agreement?.id;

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
  const transitions = graph.all("Transition").map((node): Transition => {
    const directions = node.names("direction").map((name) => name.toLowerCase() as Direction);
    return {
      name: localName(node.value),
      kind: node.optional("onKind"),
      event: node.optional("onEvent"),
      directions,
      from: new Set(node.names("from")),
      to: node.optional("to"),
      guards: node.names("guard"),
      effects: node.names("effect"),
      elsewhere: node.optional("elsewhereReason"),
    };
  });
  const reasons = new Map(
    guardNodes.flatMap((node) => {
      const reason = node.optional("refusalReason");
      return reason ? [[localName(node.value), reason] as const] : [];
    }),
  );
  const always = guardNodes.find((node) => localName(node.value) === every)?.names("guard") ?? [];
  return { states, transitions, always, reasons };
}

export function openConversation(conversation: string): Memory {
  return { conversation, state: "open", messages: [], requests: {}, required: [], outcomes: {} };
}

const isMessage = (event: MessageEvent | LocalEvent): event is MessageEvent => "kind" in event;

/** Every transition that the event is allowed to cause. More than one is a fault of the model. */
export function allowed(
  model: Conversation,
  memory: Memory,
  event: MessageEvent | LocalEvent,
  setting: Setting,
): {
  readonly transitions: readonly Transition[];
  readonly reasons: readonly string[];
  readonly broken: readonly string[];
} {
  const message = isMessage(event) ? event : undefined;
  const context: Context = {
    memory,
    ...(message && { message }),
    by: message?.direction === "received" ? "peer" : "self",
    setting,
    closed: model.states.get(memory.state) ?? false,
  };
  const failing = (names: readonly string[]) => names.filter((name) => !guards[name]?.(context));
  const reasonsOf = (names: readonly string[]) =>
    names.flatMap((name) => model.reasons.get(name) ?? []);
  const broken = message ? failing(model.always) : [];
  const caused = model.transitions.filter((transition) =>
    isMessage(event)
      ? transition.kind === event.kind && transition.directions.includes(event.direction)
      : transition.event === event.event,
  );
  const here = caused.filter((transition) => transition.from.has(memory.state));
  const possible = here.filter((transition) => failing(transition.guards).length === 0);
  if (possible.length > 0 && broken.length === 0)
    return { transitions: possible, reasons: [], broken };
  // A transition whose guards without a reason fail was not the one that the message meant.
  const isMeant = (transition: Transition) =>
    failing(transition.guards).every((name) => model.reasons.has(name));
  const meant = here.filter(isMeant);
  const elsewhere = caused.filter((entry) => !here.includes(entry) && isMeant(entry));
  const misfit =
    meant.length > 0
      ? meant.flatMap((transition) => reasonsOf(failing(transition.guards)))
      : possible.length > 0
        ? []
        : [MISFIT, ...elsewhere.flatMap((transition) => transition.elsewhere ?? [])];
  // Any of these reasons may be given (CORE-E-9).
  return {
    transitions: [],
    reasons: [...new Set([...reasonsOf(broken), ...misfit])],
    broken: [...broken, ...meant.flatMap((transition) => failing(transition.guards))],
  };
}
/** Section 5.2 of Decision Semantics gives this code to a kind that cannot come next. */
const MISFIT = "protocol-violation";

export function step(
  model: Conversation,
  memory: Memory,
  event: MessageEvent | LocalEvent,
  setting: Setting,
): StepResult {
  const { transitions, reasons, broken } = allowed(model, memory, event, setting);
  const [transition] = transitions;
  if (!transition) return { ok: false, reasons, broken };
  const message = isMessage(event) ? event : undefined;
  const by: Side = message?.direction === "received" ? "peer" : "self";
  // Every effect reads the memory as it was, so their order does not matter.
  const context = { memory, ...(message && { message }), by, setting, closed: false };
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
      ...(message && {
        messages: [...memory.messages, { id: message.id, direction: message.direction }],
        ...(message.peer !== undefined && { peer: message.peer }),
        ...(!isNotice(message) && { configuration: message.configuration }),
      }),
    },
  };
}
