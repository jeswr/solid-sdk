// AUTHORED-BY Claude Opus 5.6
/**
 * Which entries of an agent's record belong to a conversation (`local-ledger` 0.2, "Period").
 *
 * An entry that names its conversation is placed there whatever its kind. This table says what
 * it means when an entry names none:
 *
 * - `conversation`: it should have named one, so it is kept with every conversation it could
 *   belong to, and carries those on.
 * - `sometimes`: the same kind is written inside and outside a conversation. An agent under a
 *   record policy names the conversation when there is one, so an entry without one belongs to
 *   none. One written before there was a policy is treated as `conversation`.
 * - `arrival`: something from outside caused it, and its conversation was not known, because it
 *   was still being examined or was never let in. It is kept with every conversation it could
 *   belong to and carries none on. Otherwise a sender that was never admitted could stop
 *   anything from being removed.
 * - `none`: it is about the agent itself, or a service that has no conversations wrote it.
 *
 * `test/record-kinds.test.ts` fails when the code writes a kind that is not listed here.
 */
export type RecordKind = "conversation" | "sometimes" | "arrival" | "none";

const KINDS: Readonly<Record<RecordKind, readonly string[]>> = {
  conversation: [
    "activity",
    "agreement",
    "agreement-pending",
    "agreement-settled",
    "agreement-voided",
    "approval",
    "approval-consumed",
    "approval-handoff-held",
    "approval-message-binding",
    "approval-requested",
    "question-dropped",
    "authorisation-decision",
    "challenge",
    "challenged-by-peer",
    "closed-by-peer",
    "closed-locally",
    "configuration-approval-requested",
    "configuration-selection",
    "content-appraisal",
    "disclosure-condition",
    "duty-acknowledged",
    "duty-late-acknowledgement",
    "duty-late-notification",
    "fulfilment-assessment",
    "item-received",
    "item-release-aborted",
    "item-released",
    "joint-message-evidence",
    "local-refusal",
    "message-held",
    "message-in",
    "message-out",
    "message-release-aborted",
    "message-release-intended",
    "message-release-sealed",
    "offer-withdrawn",
    "organisation-approval",
    "outcome",
    "path-evidence",
    "payment-reservation-released",
    "payment-reserved",
    "peer-outcome-report",
    "plan-message-blocked",
    "receipt-undeliverable",
    "reconciliation",
    "record-range-filed",
    "reference-copy-stored",
    "reference-read",
    "reference-read-refused",
    "refusal",
    "rule-evaluation",
    "settlement-message-admitted",
    "single-use-answer",
    "single-use-effect-refusal",
    "transmission",
    "transmission-duplicate",
    "transmission-late-response",
    "transmission-refused",
    "transmission-repeated",
  ],
  sometimes: [
    "access-decision",
    "access-grant-failed",
    "access-grant-intended",
    "access-granted",
    "access-recheck",
    "access-withdrawal-failed",
    "access-withdrawn",
    "action-stopped",
    "agreement-ended",
    "assessment-receipt",
    "certified-index-quality",
    "check-verdict",
    "code-mapping-derivation",
    "data-erased",
    "data-stored",
    "derivation",
    "derivation-evidence",
    "derivation-proof",
    "description-unusable",
    "description-vetting",
    "duty-cancelled",
    "duty-created",
    "duty-discharged",
    "duty-failed",
    "duty-missed",
    "duty-undischargeable",
    "duty-unroutable",
    "email-content",
    "employment-status-interpretation",
    "income-corroboration",
    "index-history-check",
    "items-deleted",
    "joint-derivation",
    "joint-message",
    "origin-fetch",
    "original-reference-read",
    "payment-receipt-recorded",
    "pod-store",
    "proof-derivation",
    "quality-certificate-fallback",
    "reading",
    "record-wait",
    "reference-statement-deleted",
    "reputation-checked",
    "reputation-refused",
    "requester-role-unknown",
    "resource-read-result",
    "structured-form-request",
    "unstructured-content",
    "usage-model-opinion",
  ],
  arrival: [
    "approval-refused",
    "duplicate",
    "federation-chain-check",
    "gate-check",
    "gate-decision",
    "mandate-status-answer",
    "mapping-original",
    "payment-agreement-proofs-verified",
    "precedence-unresolved",
    "public-access-served",
    "rejection",
    "representation-assessment",
    "source-authority",
    "statement-superseded",
    "trust-requested",
    "verification",
  ],
  none: [
    // About the agent: its keys, configuration, mandate, instructions and the record itself.
    "configuration-eviction-burst",
    "configuration-memory-evicted",
    "forum-claim-closed",
    "grant",
    "implementation-statement",
    "ledger-checkpoint",
    "mandate-revoked",
    "principal-instruction",
    "record-anchor-receipt",
    "record-audit",
    "record-range-released",
    "recovery",
    "retention-compaction",
    "trust-pinned",
    "witness-receipt-held",
    // Written by a forum, a register, an agreement coordinator, a data holder or a query service.
    "agreement-condition-terms",
    "agreement-transition",
    "escrow-hold-statement",
    "forum-decision",
    "forum-record-requested",
    "query-answer",
    "query-counted",
    "query-refusal",
    "query-release-check",
    "query-release-decision",
    "query-trace-sink-failed",
    "resource-read",
    "service-check",
    "service-decision",
    "single-use-refusal",
    "single-use-transition",
    "single-use-withdrawn",
    "subject-query-consent",
  ],
};

const kindOf = new Map(
  (Object.keys(KINDS) as RecordKind[]).flatMap((kind) =>
    KINDS[kind].map((type) => [type, kind] as const),
  ),
);

/** Undefined for a kind this version doesn't know, which is then treated as `conversation`. */
export function recordKind(type: string): RecordKind | undefined {
  return kindOf.get(type);
}

/**
 * Kinds that place, hold or let go of other entries. Under a record policy the part of the agent
 * that proposes actions can't write them. Its entries of these kinds in an older record decide
 * nothing.
 */
const GATE_OWNED: ReadonlySet<string> = new Set([
  "agreement",
  "agreement-condition-terms",
  "agreement-ended",
  "agreement-pending",
  "agreement-settled",
  "agreement-transition",
  "agreement-voided",
  "approval-message-binding",
  "authorisation-decision",
  "closed-by-peer",
  "closed-locally",
  "forum-claim-closed",
  "implementation-statement",
  "ledger-checkpoint",
  "message-in",
  "message-out",
  "question-dropped",
  "record-range-filed",
  "record-range-released",
  "witness-receipt-held",
]);

export function isGateOwned(type: string): boolean {
  return GATE_OWNED.has(type);
}
