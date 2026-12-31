// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-25b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
/**
 * The deterministic conversation state machine (one instance per conversation per side).
 *
 * `transition` is PURE: same state + same event = same result, no clock, no I/O. The
 * runtime consults it before accepting an inbound message and before emitting an
 * outbound one, so a message that is authentic but out of order (an accept for a
 * proposal nobody made, a counter after the round limit, anything after a terminal state)
 * is refused as a protocol violation rather than acted on.
 *
 * Phases keep request, agreement and performance distinct: `negotiating` (an offer is
 * open) → `agreed` (an accept referenced the exact offer digest) → per-side outcomes
 * recorded from receipts → `completed` / `failed` / `uncertain`.
 */

import { configurationAtLeast } from "../profile/configurations.js";
import { digestOf } from "./canonical.js";
import type { PilotLimits } from "./limits.js";
import { instantBefore } from "./schema.js";
import type {
  AnyMessage,
  Basis,
  Iri,
  Message,
  MessageKind,
  OperationRef,
  OutcomeConclusion,
  ReasonCode,
} from "./types.js";

export const TERMINAL_PHASES = [
  "completed",
  "refused",
  "unsupported",
  "indeterminate",
  "failed",
  "expired",
] as const;

export type Phase =
  | "open"
  | "discovering"
  | "described"
  | "negotiating"
  | "awaiting-approval"
  | "agreed"
  | "invoked"
  | "challenged"
  | "uncertain"
  | (typeof TERMINAL_PHASES)[number];

export type Side = "self" | "peer";

export interface ConversationState {
  readonly id: Iri;
  readonly role: "initiator" | "responder";
  readonly peer: { readonly actor?: Iri; readonly party?: Iri };
  readonly configuration?: string;
  readonly operation?: OperationRef;
  readonly phase: Phase;
  readonly rounds: number;
  readonly messageCount: number;
  readonly openProposal?: {
    readonly id: Iri;
    readonly termsDigest: string;
    readonly by: Side;
    readonly round: number;
  };
  readonly agreement?: Iri;
  /** Signed-offer-acceptance 0.2 names the terms on the wire. The local id still keys the record. */
  readonly agreementDigest?: string;
  /** The offeror sent a signed acknowledgement of our outgoing acceptance. */
  readonly peerAcknowledgedAgreement?: Iri;
  readonly invocation?: Iri;
  readonly challenge?: {
    readonly id: Iri;
    readonly nonce: Iri;
    readonly expiresAt: string;
    readonly by: Side;
    readonly requestDigest: string;
    readonly ref?: Iri;
    readonly purpose?: Iri;
  };
  /** Recorded requests, including operations invoked under a different negotiated operation. */
  readonly requests?: Readonly<
    Record<
      Iri,
      {
        readonly operation: OperationRef;
        readonly basis: Basis;
        /** A public request that named no principal. Requests saved earlier don't say so. */
        readonly named?: false;
        readonly by: Side;
        readonly delivered?: boolean;
        readonly delivery?: Iri;
        readonly replacementUntil?: string;
        readonly replacementChallenge?: Iri;
        readonly digest?: string;
      }
    >
  >;
  readonly requiredOutcomes: readonly Side[];
  readonly outcomes: { readonly self?: OutcomeConclusion; readonly peer?: OutcomeConclusion };
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly closedReason?: string;
  readonly history: ReadonlyArray<{
    readonly direction: "in" | "out";
    readonly kind: MessageKind;
    readonly id: Iri;
    readonly phaseAfter: Phase;
    /** Erasure removed a released outbox payload; retain HTTP reply binding without its bytes. */
    readonly released?: true;
  }>;
}

/** The part of the saved conversation that determines whether a challenge still applies. */
export function challengeState(state: ConversationState) {
  const request = state.agreement && state.requests?.[state.agreement];
  return {
    phase: state.phase,
    ...(state.invocation && { invocation: state.invocation }),
    ...(state.challenge && { challenge: state.challenge.id }),
    ...(state.agreement && { agreement: state.agreement }),
    ...(request && { agreementRequest: request }),
  };
}

type ChallengeTarget = {
  readonly ref: Iri;
  readonly requestDigest: string;
  readonly operation: OperationRef;
} & ({ readonly kind: "invoke" } | { readonly kind: "deliver"; readonly agreement: Iri });

export type ChallengedRequest = ChallengeTarget & {
  readonly purpose?: Iri;
  readonly expected: ReturnType<typeof challengeState>;
};

/** Only an invocation or a negotiated delivery can be replaced. The gate sees the candidate. */
export function challengeTarget(
  candidate: ConversationState,
  msg: AnyMessage,
): ChallengeTarget | undefined {
  if (msg.kind === "invoke")
    return {
      kind: "invoke",
      ref: msg.id,
      requestDigest: invocationDigest(msg),
      operation: msg.body.operation,
    };
  if (msg.kind !== "deliver" || candidate.phase !== "agreed" || msg.body.basis.kind !== "agreement")
    return;
  const agreement = msg.body.ref;
  const request = candidate.requests?.[agreement];
  const basis = candidate.agreementDigest ?? candidate.agreement;
  if (
    agreement !== candidate.agreement ||
    basis !== msg.body.basis.agreement ||
    request?.basis.kind !== "agreement" ||
    request.basis.agreement !== basis ||
    request.by !== "self" ||
    request.delivery !== msg.id ||
    !request.delivered
  )
    return;
  return {
    kind: "deliver",
    ref: msg.id,
    requestDigest: digestOf(msg),
    operation: request.operation,
    agreement,
  };
}

function invocationDigest(message: Message<"invoke">) {
  const { operation, input, basis, purpose } = message.body;
  return digestOf({ operation, input, basis, purpose: purpose ?? null });
}

export type ConversationEvent =
  | {
      readonly type: "message";
      readonly direction: "in" | "out";
      readonly message: AnyMessage;
      readonly at: string;
      /** Local agreement formed by our outgoing acceptance, if a withdrawal arrives. */
      readonly withdrawalAgreement?: { readonly offer: Iri; readonly termsDigest: string };
      /** Local operation obligation, never taken from the peer's message. */
      readonly agreementDelivery?: "offeror" | "acceptor";
      /** An outbound challenge can answer a request that has yet to be admitted. */
      readonly challengedRequest?: ChallengedRequest;
      readonly agreementByDigest?: boolean;
      /** A gate-built closing reply can answer an authenticated but unadmitted message. */
      readonly refusedInbound?: Iri;
    }
  | { readonly type: "approval-pending"; readonly at: string }
  | { readonly type: "approval-resolved"; readonly at: string }
  | {
      readonly type: "agreement-requirements";
      readonly requiredOutcomes: readonly Side[];
      readonly at: string;
    }
  | { readonly type: "expire"; readonly at: string };

export type TransitionResult =
  | { readonly ok: true; readonly state: ConversationState }
  | { readonly ok: false; readonly reason: ReasonCode; readonly detail: string };

export function isTerminal(phase: Phase): boolean {
  return (TERMINAL_PHASES as readonly string[]).includes(phase);
}

/** Create the state for a new conversation. */
export function openConversation(input: {
  id: Iri;
  role: "initiator" | "responder";
  peer: { actor?: Iri; party?: Iri };
  configuration?: string;
  at: string;
}): ConversationState {
  return {
    id: input.id,
    role: input.role,
    peer: input.peer,
    ...(input.configuration ? { configuration: input.configuration } : {}),
    phase: "open",
    rounds: 0,
    messageCount: 0,
    requiredOutcomes: [],
    outcomes: {},
    openedAt: input.at,
    updatedAt: input.at,
    history: [],
  };
}

function fail(reason: ReasonCode, detail: string): TransitionResult {
  return { ok: false, reason, detail };
}

export const WITHDRAWAL_MISFIT =
  "a withdrawal must name the sender's own open offer and its terms digest";

/** Whether a withdrawal names the open offer of its own side, with the digest of its terms. */
export function withdrawsOpenOffer(
  { phase, openProposal: open }: ConversationState,
  { ref, termsDigest }: { ref: Iri; termsDigest?: string },
  by: Side,
): boolean {
  return (
    (phase === "negotiating" || phase === "awaiting-approval") &&
    open?.id === ref &&
    open.by === by &&
    open.termsDigest === termsDigest
  );
}

/** Whether this is the agreement that is in force, or uncertain, in the conversation. */
export function holdsAgreement(
  { phase, agreementDigest, agreement }: ConversationState,
  named: string,
): boolean {
  return (phase === "agreed" || phase === "uncertain") && (agreementDigest ?? agreement) === named;
}

export const CONVERSATION_MESSAGE_LIMIT = "message limit for conversation reached";

/** Apply one event. Pure and deterministic. */
export function transition(
  state: ConversationState,
  event: ConversationEvent,
  limits: Pick<PilotLimits, "maxMessagesPerConversation" | "maxProposalRounds">,
): TransitionResult {
  if (event.type === "expire") {
    if (isTerminal(state.phase)) return { ok: true, state };
    return {
      ok: true,
      state: { ...state, phase: "expired", closedReason: "ttl", updatedAt: event.at },
    };
  }
  if (event.type === "approval-pending") {
    if (state.phase !== "negotiating" && state.phase !== "agreed" && state.phase !== "invoked") {
      return fail("protocol-violation", `cannot await approval in phase ${state.phase}`);
    }
    return { ok: true, state: { ...state, phase: "awaiting-approval", updatedAt: event.at } };
  }
  if (event.type === "approval-resolved") {
    if (state.phase !== "awaiting-approval") return { ok: true, state };
    const back = state.agreement ? "agreed" : state.invocation ? "invoked" : "negotiating";
    return { ok: true, state: { ...state, phase: back, updatedAt: event.at } };
  }
  if (event.type === "agreement-requirements") {
    return {
      ok: true,
      state: { ...state, requiredOutcomes: [...event.requiredOutcomes], updatedAt: event.at },
    };
  }

  const { direction, message, at } = event;
  if (message.conversation !== state.id) {
    return fail("protocol-violation", "message belongs to another conversation");
  }
  const by: Side = direction === "out" ? "self" : "peer";
  const withdrawal = message.kind === "refuse" && message.body.termsDigest !== undefined;
  const crossing =
    withdrawal &&
    direction === "in" &&
    state.agreement !== undefined &&
    event.withdrawalAgreement?.offer === message.body.ref &&
    event.withdrawalAgreement.termsDigest === message.body.termsDigest;
  if (withdrawal && !crossing && !withdrawsOpenOffer(state, message.body, by))
    return fail("protocol-violation", WITHDRAWAL_MISFIT);
  const binding =
    direction === "out" && message.kind === "challenge" ? event.challengedRequest : undefined;
  if (
    binding &&
    (!binding.expected ||
      digestOf(binding.expected) !== digestOf(challengeState(state)) ||
      message.kind !== "challenge" ||
      message.body.ref !== binding.ref ||
      message.inReplyTo !== binding.ref)
  )
    return fail("protocol-violation", "the conversation has moved on from the challenged request");
  if (isTerminal(state.phase) && !crossing) {
    return fail("conversation-closed", `conversation is ${state.phase}`);
  }
  // A refusal that ends the exchange is its last message, so both sides can close at the limit.
  const ends = message.kind === "refuse" && !withdrawal;
  if (!crossing && !ends && state.messageCount + 1 > limits.maxMessagesPerConversation) {
    return fail("protocol-violation", CONVERSATION_MESSAGE_LIMIT);
  }
  // A peer that does not accept our configuration can only say so under one of its own;
  // that notice may only close the conversation, so it is exempt from the equality rule.
  const configurationNotice =
    message.kind === "unsupported" &&
    (message.body.reason === "unsupported-configuration" ||
      message.body.reason === "unsupported-profile");
  if (
    state.configuration &&
    !configurationAtLeast(message.configuration, state.configuration) &&
    !configurationNotice
  ) {
    return fail("configuration-mismatch", "configuration changed within a conversation");
  }

  const base = {
    ...state,
    ...(!configurationNotice && state.configuration
      ? { configuration: message.configuration }
      : {}),
    messageCount: state.messageCount + 1,
    updatedAt: at,
  };
  let next: ConversationState;
  const phase = state.phase;

  switch (message.kind) {
    case "describe": {
      if (phase !== "open") return fail("protocol-violation", "describe only opens a conversation");
      next = { ...base, phase: direction === "out" ? "discovering" : "described" };
      break;
    }
    case "description": {
      const ok =
        (direction === "in" && phase === "discovering") ||
        (direction === "out" && phase === "described");
      if (!ok) return fail("protocol-violation", `unexpected description in ${phase}`);
      next = { ...base, phase: "described" };
      break;
    }
    case "propose": {
      const body = message.body;
      if (
        phase === "open" ||
        phase === "described" ||
        phase === "challenged" ||
        phase === "discovering"
      ) {
        if (body.round !== 1 || body.counters) {
          return fail("protocol-violation", "an opening proposal must be round 1");
        }
      } else if (phase === "negotiating" || phase === "awaiting-approval") {
        const open = state.openProposal;
        if (!open || body.counters !== open.id || open.by === by) {
          return fail("protocol-violation", "a counter-proposal must counter the peer's offer");
        }
        if (body.round !== open.round + 1) {
          return fail("protocol-violation", "counter-proposal round must increment");
        }
      } else {
        return fail("protocol-violation", `cannot propose in ${phase}`);
      }
      if (body.round > limits.maxProposalRounds) {
        return fail("round-limit", `more than ${limits.maxProposalRounds} proposal rounds`);
      }
      if (state.operation && state.operation.id !== body.operation.id) {
        return fail("protocol-violation", "operation changed within a conversation");
      }
      next = {
        ...base,
        phase: "negotiating",
        operation: body.operation,
        rounds: body.round,
        openProposal: { id: message.id, termsDigest: body.termsDigest, by, round: body.round },
      };
      break;
    }
    case "accept": {
      const open = state.openProposal;
      if ((phase !== "negotiating" && phase !== "awaiting-approval") || !open) {
        return fail("protocol-violation", `nothing to accept in ${phase}`);
      }
      if (message.body.proposal !== open.id) {
        return fail("protocol-violation", "accept does not reference the open proposal");
      }
      if (open.by === by) return fail("protocol-violation", "a party cannot accept its own offer");
      if (message.body.termsDigest !== open.termsDigest) {
        return fail("terms-digest-mismatch", "accepted terms digest differs from the offer");
      }
      const { openProposal: _closed, ...rest } = base;
      // An offer can request data or promise a result. The local operation's
      // obligation chooses the supplier; the opposite side is the requester.
      next = {
        ...rest,
        phase: "agreed",
        agreement: message.body.agreement,
        ...(event.agreementByDigest ? { agreementDigest: open.termsDigest } : {}),
        ...(state.operation && event.agreementDelivery
          ? {
              requests: {
                ...state.requests,
                [message.body.agreement]: {
                  operation: state.operation,
                  basis: {
                    kind: "agreement",
                    agreement: event.agreementByDigest ? open.termsDigest : message.body.agreement,
                  },
                  by: event.agreementDelivery === "offeror" ? by : open.by,
                },
              },
            }
          : {}),
      };
      break;
    }
    case "challenge": {
      if (phase === "agreed" && state.agreement && "claim" in message.body.needs) {
        const id = state.agreement;
        const request = state.requests?.[id];
        // A peer challenges an admitted delivery. Our own challenge answers a candidate
        // that never fulfilled the request, so only its replacement window is opened.
        if (
          request?.by === by &&
          message.inReplyTo === message.body.ref &&
          (binding?.kind === "deliver"
            ? binding.agreement === id && request.basis.kind === "agreement" && !request.delivered
            : !binding && request.delivered && request.delivery === message.body.ref)
        ) {
          if (!instantBefore(event.at, message.body.needs.expiresAt))
            return fail("expired", "challenge expired");
          next = {
            ...base,
            requests: {
              ...state.requests,
              [id]: {
                ...request,
                delivered: false,
                replacementUntil: message.body.needs.expiresAt,
                ...(binding && { replacementChallenge: message.id }),
              },
            },
          };
          break;
        }
      }
      if (binding?.kind === "deliver")
        return fail("protocol-violation", "the agreement delivery is no longer outstanding");
      if (message.body.ref !== (binding?.ref ?? state.invocation))
        return fail("protocol-violation", "challenge must refer to the current invocation");
      if (!instantBefore(event.at, message.body.needs.expiresAt))
        return fail("expired", "challenge expired");
      next = {
        ...base,
        phase: "challenged",
        ...(binding && { operation: binding.operation }),
        challenge: {
          ...(binding && {
            ref: binding.ref,
            ...(binding.purpose && { purpose: binding.purpose }),
          }),
          id: message.body.needs.id,
          nonce: message.body.needs.nonce,
          expiresAt: message.body.needs.expiresAt,
          by,
          requestDigest: binding?.requestDigest ?? state.requests?.[message.body.ref]?.digest ?? "",
        },
      };
      break;
    }
    case "refuse":
    case "unsupported":
    case "indeterminate": {
      const answersRefused =
        direction === "out" &&
        event.refusedInbound === message.body.ref &&
        message.inReplyTo === message.body.ref;
      if (message.kind === "refuse" && phase === "open" && !answersRefused) {
        return fail("protocol-violation", `nothing to refuse in ${phase}`);
      }
      if (withdrawal) {
        const { openProposal: _withdrawn, agreement, agreementDigest, requests, ...rest } = base;
        const remaining =
          requests &&
          Object.fromEntries(
            Object.entries(requests).filter(
              ([, request]) =>
                request.basis.kind !== "agreement" ||
                request.basis.agreement !== (agreementDigest ?? agreement),
            ),
          );
        next = {
          ...rest,
          ...(remaining ? { requests: remaining } : {}),
          phase: "refused",
          closedReason: message.body.reason,
        };
        break;
      }
      // CORE-M-12 requires a message sent by the recipient, except for the withdrawal above.
      if (
        !answersRefused &&
        !state.history.some(
          (entry) => entry.id === message.body.ref && entry.direction !== direction,
        )
      ) {
        return fail(
          "protocol-violation",
          direction === "in"
            ? "closing notice must refer to a message we sent in this conversation"
            : "closing notice must refer to a message the peer sent in this conversation",
        );
      }
      next = {
        ...base,
        phase: message.kind === "refuse" ? "refused" : message.kind,
        closedReason: message.body.reason,
      };
      break;
    }
    case "invoke": {
      if (phase === "challenged") {
        const challenge = state.challenge;
        if (
          !challenge ||
          challenge.by === by ||
          message.body.challenge?.id !== challenge.id ||
          message.body.challenge.nonce !== challenge.nonce
        )
          return fail(
            "protocol-violation",
            "retry does not cite this conversation's challenge and nonce",
          );
        if (challenge.requestDigest !== invocationDigest(message))
          return fail("protocol-violation", "retry changed the challenged request");
        if (!instantBefore(event.at, challenge.expiresAt))
          return fail("expired", "challenge expired");
      } else if (message.body.challenge)
        return fail("protocol-violation", "no challenge is pending in this conversation");
      const basis = message.body.basis;
      if (basis.kind === "agreement") {
        if (!holdsAgreement(state, basis.agreement))
          return fail("no-agreement", "the conversation does not hold the agreement it names");
        next = { ...base, invocation: message.id };
      } else {
        if (phase !== "open" && phase !== "described" && phase !== "challenged") {
          return fail("protocol-violation", `cannot invoke in ${phase}`);
        }
        next = {
          ...base,
          phase: "invoked",
          invocation: message.id,
          operation: message.body.operation,
        };
      }
      next = {
        ...next,
        requests: {
          ...state.requests,
          [message.id]: {
            operation: message.body.operation,
            basis,
            ...(basis.kind === "public" && !message.from.onBehalfOf && { named: false as const }),
            by,
            digest: invocationDigest(message),
          },
        },
      };
      break;
    }
    case "deliver": {
      const request = state.requests?.[message.body.ref];
      if (!request || request.by === by || request.delivered) {
        return fail("protocol-violation", "delivery does not answer an outstanding peer request");
      }
      if (
        request.operation.id !== message.body.operation.id ||
        request.operation.version !== message.body.operation.version
      ) {
        return fail("protocol-violation", "delivery operation differs from the recorded request");
      }
      const basis = message.body.basis;
      const basisMatches =
        request.basis.kind === "agreement"
          ? basis.kind === "agreement" &&
            basis.agreement === request.basis.agreement &&
            basis.agreement === (state.agreementDigest ?? state.agreement)
          : basis.kind === "invocation" && basis.invocation === message.body.ref;
      if (!basisMatches)
        return fail("protocol-violation", "delivery basis differs from the recorded request");
      // A correction answers the challenge that opened the request again (CORE-M-11).
      if (request.replacementChallenge && message.inReplyTo !== request.replacementChallenge)
        return fail("protocol-violation", "the correction does not answer the challenge");
      if (request.replacementUntil && Date.parse(request.replacementUntil) <= Date.parse(event.at))
        return fail("expired", "delivery replacement window expired");
      if (phase === "invoked") {
        if (message.body.ref !== state.invocation) {
          return fail("protocol-violation", "delivery does not answer the invocation");
        }
        next = { ...base, phase: "completed", closedReason: "delivered" };
      } else if (phase === "agreed" || phase === "uncertain") {
        next = base;
      } else {
        return fail("protocol-violation", `cannot deliver in ${phase}`);
      }
      const {
        replacementUntil: _replacementUntil,
        replacementChallenge: _replacementChallenge,
        ...fulfilled
      } = request;
      next = {
        ...next,
        requests: {
          ...state.requests,
          [message.body.ref]: {
            ...fulfilled,
            delivered: true,
            ...(message.body.ref === state.agreement ? { delivery: message.id } : {}),
          },
        },
      };
      break;
    }
    case "receipt": {
      if (phase !== "agreed" && phase !== "uncertain" && phase !== "awaiting-approval") {
        return fail("protocol-violation", `receipt not expected in ${phase}`);
      }
      // A non-final receipt is informational unless it reports uncertainty, which must be
      // visible in the state (it blocks completion until reconciled).
      if (!message.body.final && message.body.outcome !== "uncertain") {
        next = base;
        break;
      }
      const outcomes = { ...state.outcomes, [by]: message.body.outcome };
      next = { ...base, outcomes, phase: settle(state.requiredOutcomes, outcomes, phase) };
      if (next.phase === "failed") next = { ...next, closedReason: "not-executed" };
      break;
    }
  }

  return {
    ok: true,
    state: {
      ...next,
      history: [
        ...state.history,
        { direction, kind: message.kind, id: message.id, phaseAfter: next.phase },
      ],
    },
  };
}

function settle(
  required: readonly Side[],
  outcomes: { self?: OutcomeConclusion; peer?: OutcomeConclusion },
  current: Phase,
): Phase {
  const values = required.map((side) => outcomes[side]);
  if (values.some((v) => v === "not-executed")) return "failed";
  if (values.some((v) => v === "uncertain")) return "uncertain";
  if (required.length > 0 && values.every((v) => v === "completed")) return "completed";
  return current === "uncertain" ? "agreed" : current;
}
