// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
/**
 * Provider transmission: the effect boundary for sending an already-signed outbound message
 * through an external provider (e.g. Gmail `users.messages.send`).
 *
 * A signed envelope proves only that this agent issued it in the past. Transmitting it is a
 * separate consequential act, so `AgentRuntime.transmit` re-decides at the moment of sending:
 *
 *  - the item must be an AUTHENTIC entry of this agent's own outbox (same wire bytes);
 *  - the message must not have expired;
 *  - a message whose emission was authorised as an action (it carries the `ActionIntent`
 *    recorded at emission — propose, accept, invoke, deliver under a mandate) is
 *    RE-AUTHORISED under the current mandate, persisted revocations and current approvals.
 *    Messages that carried no authorised action (describe, description, receipt, refuse,
 *    unsupported, indeterminate) follow the declared metadata rule: authentic + unexpired.
 *
 * Every provider send is recorded durably, keyed by the message id, with the stable RFC 5322
 * Message-ID derived from it: `attempting` is persisted BEFORE the provider is called, then
 * `sent`, `not-sent` (the provider definitively did not accept it) or `uncertain` (an error or
 * timeout after the request may have reached the provider). A repeated call for a `sent`
 * message transmits nothing. An `attempting`/`uncertain` record is never retried blindly:
 *
 *  - positive evidence (`found`, verified by the binding against the exact message) reconciles
 *    it as sent without another request;
 *  - `absent` permits another attempt ONLY when the I/O declares `finalAbsence` — the provider
 *    guarantees that an absent operation did not execute AND can no longer complete (for
 *    example, the lookup itself fences the operation key). A search miss is not that: a
 *    request that timed out may still be in flight, indexing may lag, and a copy may have
 *    been moved or deleted. Without the declaration `absent` is treated as `unknown`;
 *  - while a timed-out request from this process is still pending, nothing is re-attempted
 *    (a timeout does not cancel it); its late settlement is recorded when it arrives;
 *  - otherwise the record stays `uncertain` until positive evidence or an operator decision.
 *
 * A definitive provider rejection ends that attempt. A subsequent, authorised attempt
 * binds its own reviewed MIME. All attempts count toward the configured limit. It is not an
 * exactly-once delivery guarantee: a request whose outcome stays unknown may or may not have
 * been delivered, and delivery beyond the provider is outside this boundary. Peer-side replay
 * protection of the protocol is separate.
 */
import { digestOf } from "../core/canonical.js";
import { instantBefore } from "../core/schema.js";
import type { AnyMessage, Iri } from "../core/types.js";
import type { WireMessage } from "../store/state.js";
import type { AgentRuntime, OutboundMessage } from "./agent.js";

export function messageDeadline(message: AnyMessage): string {
  return message.kind === "challenge" &&
    instantBefore(message.body.needs.expiresAt, message.expiresAt)
    ? message.body.needs.expiresAt
    : message.expiresAt;
}

/** Digest identifying one wire unit (compared between the outbox and the send request). */
export function wireDigest(wire: WireMessage): string {
  return digestOf(wire as unknown as Parameters<typeof digestOf>[0]);
}

/** Default maximum provider attempts per message. */
export const MAX_TRANSMISSION_ATTEMPTS = 3;

export type TransmissionStatus = "attempting" | "sent" | "not-sent" | "uncertain";

export interface TransmissionRecord {
  readonly messageId: Iri;
  /** Retention metadata for attempts whose message has no outbox entry. */
  readonly conversation?: Iri;
  readonly expiresAt?: string;
  readonly binding: string;
  /** Stable provider-visible identifier (the RFC 5322 Message-ID). */
  readonly externalId: string;
  readonly wireDigest: string;
  /** Digest of the exact MIME submitted to Gmail. Absent on pre-digest attempts. */
  readonly mimeDigest?: string;
  readonly status: TransmissionStatus;
  /** The number of the latest attempt. It is never given twice. */
  readonly attempts: number;
  /** How many of these attempts ended before the provider call. The limit leaves them out. */
  readonly unsent?: number;
  /** The latest attempt among them. */
  readonly unsentAttempt?: number;
  readonly providerRef?: string;
  readonly detail?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** What the provider said about one send request. */
export type ProviderSendResult =
  | { readonly outcome: "accepted"; readonly providerRef: string }
  /** The provider definitively refused before accepting (no message was created). */
  | { readonly outcome: "rejected"; readonly detail: string }
  /**
   * The request surely never started, for example because the peer's name could not be resolved.
   * It counts only while `lastCheck` has not passed. A message that the engine keeps until it is
   * sent stays due; for any other it means the same as `rejected`.
   */
  | { readonly outcome: "unsent"; readonly detail: string };

/** What the provider says about an earlier request for this message. */
export type ProviderLookupResult =
  /** Positive evidence, already checked by the binding against the exact message sent. */
  | { readonly outcome: "found"; readonly providerRef: string }
  /** The operation did not execute; acted on only with `TransmissionIo.finalAbsence`. */
  | { readonly outcome: "absent" }
  | { readonly outcome: "unknown"; readonly detail: string };

export interface TransmissionIo {
  /**
   * Perform the provider request. A throw, a timeout (which does not cancel the request) or
   * a result that is not a well-formed `ProviderSendResult` is treated as `uncertain`.
   * Call lastCheck synchronously immediately before dispatch, after transport preparation,
   * with no await between the check and dispatch. A refusal before any successful check
   * establishes that this attempt did not leave, unless the provider accepts it.
   */
  send(outbound: OutboundMessage, lastCheck: () => void): Promise<ProviderSendResult>;
  /** Current binding validation can refuse a new send while permitting recovery by lookup. */
  readonly sendRefusal?: string;
  /** Why the binding cannot send yet. Nothing is sent, and the message stays due. */
  readonly notReady?: string;
  /** Look up an earlier request. Without it, an uncertain send stays uncertain. */
  lookup?(): Promise<ProviderLookupResult>;
  /**
   * Declares causal finality of `absent`: the provider guarantees that an operation it reports
   * absent did not execute and cannot subsequently complete. Only then does `absent` permit
   * another attempt; otherwise it is `unknown`. Do not set this for search-based lookups.
   */
  readonly finalAbsence?: true;
  /**
   * Declares that the RECEIVER deduplicates by the signed message id (the profile's replay
   * protection, within the message's validity), so re-sending the IDENTICAL signed message
   * after an unresolved attempt cannot duplicate a business effect. An unresolved record may
   * then be resolved by an identical resend — re-authorised like a first attempt — instead of
   * a lookup. A refused or failed resend leaves the record unresolved (never "not sent").
   * Direct peer bindings (A2A) only; never for provider mailboxes.
   * Under version 0.2 of the agreement rules the engine uses this in two cases only: for a send
   * that a stop of the process cut off, and for an acceptance or its answer that the protocol
   * repeats, also after an earlier send succeeded.
   */
  readonly idempotentResend?: true;
  /** Per-binding attempt bound (default MAX_TRANSMISSION_ATTEMPTS). */
  readonly maxAttempts?: number;
}

const PROVIDER_REF = /^[A-Za-z0-9._:-]{1,256}$/;
const has = (v: object, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));

/** Validate a send result at the provider boundary; undefined if malformed. */
export function providerSendResultOf(value: unknown): ProviderSendResult | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (v.outcome === "accepted" && has(v, ["outcome", "providerRef"]))
    return typeof v.providerRef === "string" && PROVIDER_REF.test(v.providerRef)
      ? { outcome: "accepted", providerRef: v.providerRef }
      : undefined;
  if ((v.outcome === "rejected" || v.outcome === "unsent") && has(v, ["outcome", "detail"]))
    return typeof v.detail === "string" ? { outcome: v.outcome, detail: v.detail } : undefined;
  return undefined;
}

/** Validate a lookup result at the provider boundary; undefined if malformed. */
export function providerLookupResultOf(value: unknown): ProviderLookupResult | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (v.outcome === "found" && has(v, ["outcome", "providerRef"]))
    return typeof v.providerRef === "string" && PROVIDER_REF.test(v.providerRef)
      ? { outcome: "found", providerRef: v.providerRef }
      : undefined;
  if (v.outcome === "absent" && has(v, ["outcome"])) return { outcome: "absent" };
  if (v.outcome === "unknown" && has(v, ["outcome", "detail"]))
    return typeof v.detail === "string" ? { outcome: "unknown", detail: v.detail } : undefined;
  return undefined;
}

export type TransmissionRefusal =
  | import("../trust/roots/question.js").RootReason
  | "unsupported-operation"
  | "unsupported-configuration"
  | "configuration-mismatch"
  | "stopped-by-principal"
  | "unknown-message"
  | "wire-mismatch"
  | "expired"
  | "no-agreement"
  | "protocol-violation"
  | "purpose-not-permitted"
  | "pending-agreement"
  | "not-authorised"
  | import("../mechanisms/mandate-status.js").MandateStatusFailure
  | "approval-required"
  | "approval-mismatch"
  | "attempt-limit"
  /** A protected disclosure's authorisation basis no longer holds (or cannot be checked). */
  | "condition-failed";

/** The runtime's synchronous dispatch fence refused this transmission. */
export class TransmissionLastCheckError extends Error {
  constructor(
    readonly reason: TransmissionRefusal,
    readonly detail: string,
  ) {
    super(detail);
    this.name = "TransmissionLastCheckError";
  }
}

export type TransmitResult =
  | {
      /** Nothing was sent, and the message stays with the engine. */
      readonly status: "waiting";
      readonly reason: "pending-agreement" | "not-ready";
      readonly detail: string;
    }
  | { readonly status: "sent"; readonly providerRef: string; readonly reconciled: boolean }
  | { readonly status: "duplicate"; readonly providerRef?: string }
  | { readonly status: "refused"; readonly reason: TransmissionRefusal; readonly detail: string }
  | { readonly status: "not-sent"; readonly detail: string }
  | { readonly status: "uncertain"; readonly detail: string };

export interface TransmitRequest {
  readonly messageId: Iri;
  readonly binding: string;
  readonly externalId: string;
  /** Digest of the wire unit the binding is about to send (must equal the outbox entry's). */
  readonly wireDigest: string;
  /** Correlates this immediate send with the HTTP receive that produced its reply. */
  readonly directHttpResponse?: object;
  /** Gmail sets this to the digest of the exact reviewed MIME used for send and lookup. */
  readonly mimeDigest?: string;
}

/** Transmission records that still need an authoritative resolution. */
export function unresolvedTransmissions(
  records: Readonly<Record<Iri, TransmissionRecord>>,
): TransmissionRecord[] {
  return Object.values(records).filter(
    (r) => r.status === "attempting" || r.status === "uncertain",
  );
}

/** One response item, with optional binding preparation inside its durable send attempt. */
export interface ResponseReply<T> {
  readonly request: TransmitRequest;
  readonly reply: T;
  readonly providerRef: string;
  readonly prepare?: (outbound: OutboundMessage) => { reply: T } | { rejected: string };
}

/**
 * The response write is the send. Wait until every transmission is ready or ended, then
 * fence and write synchronously, in input order. Only afterwards can sends be accepted.
 * An ended transmission is left out. A send that timed out but whose transmission has not
 * ended may still be written after its lastCheck; late settlement then records it as sent.
 */
export async function respondWithReplies<T>(
  runtime: Pick<AgentRuntime, "transmit" | "replyWithheld">,
  replies: readonly ResponseReply<T>[],
  write: (included: readonly T[]) => void,
): Promise<TransmitResult[]> {
  const slots = replies.map((item) => {
    let ready = () => {};
    const prepared = new Promise<void>((resolve) => {
      ready = resolve;
    });
    return {
      item,
      prepared,
      ready,
      ended: false,
      result: undefined as TransmitResult | undefined,
      error: undefined as { cause: unknown } | undefined,
      waiting: undefined as
        | {
            reply: T;
            lastCheck: () => void;
            resolve: (result: ProviderSendResult) => void;
            reject: (error: unknown) => void;
          }
        | undefined,
    };
  });
  const settlements = slots.map(async (slot) => {
    try {
      slot.result = await runtime.transmit(slot.item.request, {
        idempotentResend: true,
        send: (outbound, lastCheck) => {
          if (slot.ended) return Promise.reject(new Error("Reply transmission already ended"));
          const prepared = slot.item.prepare?.(outbound) ?? { reply: slot.item.reply };
          if ("rejected" in prepared)
            return Promise.resolve({ outcome: "rejected", detail: prepared.rejected });
          return new Promise<ProviderSendResult>((resolve, reject) => {
            slot.waiting = { reply: prepared.reply, lastCheck, resolve, reject };
            slot.ready();
          });
        },
      });
    } catch (cause) {
      slot.error = { cause };
    } finally {
      slot.ended = true;
      slot.waiting?.reject(new Error("Reply transmission ended before response writing"));
      slot.waiting = undefined;
      slot.ready();
    }
  });
  await Promise.all(slots.map((slot) => slot.prepared));
  let failure = slots.find((slot) => slot.error)?.error;
  const withheld: Promise<void>[] = [];
  const included: T[] = [];
  const accepted: typeof slots = [];
  if (!failure) {
    try {
      for (const slot of slots) {
        if (slot.waiting && !slot.ended) {
          try {
            slot.waiting.lastCheck();
            included.push(slot.waiting.reply);
            accepted.push(slot);
          } catch (error) {
            slot.waiting.reject(error);
          }
        } else if (slot.result?.status === "duplicate") {
          const recorded = runtime.replyWithheld(slot.item.request.messageId);
          if (!recorded) included.push(slot.item.reply);
          else
            withheld.push(
              recorded.catch((cause) => {
                slot.error = { cause };
              }),
            );
        }
      }
      write(included);
    } catch (cause) {
      failure = { cause };
    }
  }
  if (failure) {
    for (const slot of slots) slot.waiting?.reject(failure.cause);
  } else {
    for (const slot of accepted)
      slot.waiting?.resolve({ outcome: "accepted", providerRef: slot.item.providerRef });
  }
  await Promise.all([...settlements, ...withheld]);
  if (failure) throw failure.cause;
  const errored = slots.find((slot) => slot.error)?.error;
  if (errored) throw errored.cause;
  return slots.map((slot) => slot.result as TransmitResult);
}
