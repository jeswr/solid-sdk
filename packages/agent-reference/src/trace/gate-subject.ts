// AUTHORED-BY GPT 6.2 Sol (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5 (digest basis, PR 885 review M2)
import { digestOf } from "../core/canonical.js";

/**
 * What the recorded digest is a digest of. An auditor holding the input needs this to know
 * which bytes to hash; the placeholder bases (`observation`, `attempt`) digest no message or
 * intent at all and say so.
 */
export const MESSAGE_DIGEST_BASES = [
  /** `digestOf` the message object: as verified on receipt, or as released. */
  "message-object",
  /** The bytes as carried: a compact JWS, an unsigned payload, `[jsonld, attachments]` or email text. */
  "wire-bytes",
  /** The bytes of the carriage frame that held the message. */
  "frame",
  /** The digest of the message's signed document under its configuration's suite. */
  "document",
  /** The bytes of one carried signed statement. */
  "statement",
  /** `digestOf` the list of the batch's statement byte digests. */
  "statement-batch",
  /** `digestOf` the access pointer that was read. */
  "access-pointer",
  /** Placeholder: no message bytes were available to digest. */
  "observation",
] as const;
export const ACTION_DIGEST_BASES = [
  /** `actionDigest` of the action intent. */
  "action-intent",
  /** `digestOf` a structured input that is not an action intent. */
  "action-input",
  /** Placeholder: the attempt had no intent; digests its kind and target only. */
  "attempt",
] as const;
export const DIGEST_BASES = [...MESSAGE_DIGEST_BASES, ...ACTION_DIGEST_BASES] as const;
export type MessageDigestBasis = (typeof MESSAGE_DIGEST_BASES)[number];
export type ActionDigestBasis = (typeof ACTION_DIGEST_BASES)[number];
export type DigestBasis = (typeof DIGEST_BASES)[number];

export type GateSubject = (
  | {
      readonly messageId: string;
      readonly messageDigest: string;
      readonly digestBasis: MessageDigestBasis;
    }
  | {
      readonly actionId: string;
      readonly actionDigest: string;
      readonly digestBasis: ActionDigestBasis;
    }
) & {
  readonly configuration?: string;
  /** The conversation known to the outbound gate, including before any message is queued. */
  readonly conversation?: string;
  /**
   * The one statement that a check is about, by the digest of its bytes. One that was held before
   * and is now superseded is named as its `statement-superseded` row does, by its content.
   */
  readonly statementDigest?: string;
  /** The offer whose terms a check read, by the digest of its terms (MG-8). */
  readonly termsDigest?: string;
};

export function messageSubject(
  messageDigest: string,
  digestBasis: MessageDigestBasis,
  messageId = `urn:awp:message:${messageDigest}`,
) {
  return { messageId, messageDigest, digestBasis };
}

/** Action intents have no separate identifier. Use the address of the exact intent. */
export function actionSubject(
  actionDigest: string,
  digestBasis: ActionDigestBasis = "action-intent",
  actionId = `urn:awp:action:${actionDigest}`,
) {
  return { actionId, actionDigest, digestBasis };
}

/** A gate can stop an attempt before an action intent exists. Bind its available inputs. */
export function attemptSubject(action: string, target: string, conversation?: string) {
  return actionSubject(digestOf({ action, target, conversation }), "attempt");
}

/** Whether a bound subject is the one a helper was asked about (by id or digest). */
export function subjectIs(bound: GateSubject | undefined, subject: string): boolean {
  if (!bound) return false;
  return "messageId" in bound
    ? bound.messageId === subject || bound.messageDigest === subject
    : bound.actionId === subject || bound.actionDigest === subject;
}
