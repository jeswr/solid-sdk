// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43d)
// AUTHORED-BY Codex GPT-6
/** Pre-action approval binds the intent and terms; release binds the eventual whole message. */
import { canonicalJson, digestOf } from "../core/canonical.js";
import type { ActionIntent } from "../core/types.js";
import { actionDigest } from "../mechanisms/mandate.js";
import { isClaimEvidence, unverifiedEvidenceClaim } from "../mechanisms/selective.js";
import type { ActionIntentNode, MessageNode } from "../model/message-nodes.js";
import type { PaymentTaskBudget } from "../settlement/types.js";
import { messageSubject } from "../trace/gate-subject.js";
import type { TraceSink } from "../trace/recorder.js";
import {
  type ApprovalEvidence,
  approvalEvidenceSchema,
  approvalPart,
  describeApprovalEvidence,
  intentEvidenceMatches,
} from "../wire/approval-release.js";

export interface ApprovalReleaseBinding {
  intentDigest: string;
  kind?: string;
  fields: Record<string, unknown>;
  termsDigest?: string;
  carriedIntent?: boolean;
  paymentBudget?: PaymentTaskBudget;
  evidence?: ApprovalEvidence;
  deliveryEvidence?: ApprovalEvidence;
}

export interface ReleaseEvidence {
  readonly supplied: ApprovalEvidence;
  readonly assembled: ApprovalEvidence;
}

export function evidenceMatches(saved: unknown, actual: ApprovalEvidence): boolean {
  const parsed = approvalEvidenceSchema.safeParse(saved);
  return (
    parsed.success &&
    canonicalJson(parsed.data.map(canonicalJson).sort()) ===
      canonicalJson(actual.map(canonicalJson).sort())
  );
}

/** Whether a delivery carries what was shown with its acceptance. An older answer has no list. */
export function deliveryEvidenceMatches(
  binding: ApprovalReleaseBinding | undefined,
  supplied: NonNullable<MessageNode["live"]["evidence"]>,
): boolean {
  return (
    binding?.deliveryEvidence === undefined ||
    evidenceMatches(binding.deliveryEvidence, describeApprovalEvidence(supplied))
  );
}

export function deliveryValuesMatch(
  intent: ActionIntent,
  output: unknown,
  evidence: NonNullable<MessageNode["live"]["evidence"]>,
): boolean {
  const items = intent.parameters.evidence;
  return (
    Array.isArray(items) &&
    intent.parameters.output != null &&
    digestOf(output ?? null) === digestOf(intent.parameters.output) &&
    digestOf([...items].sort()) ===
      digestOf(
        evidence
          .filter(isClaimEvidence)
          .map((item) => unverifiedEvidenceClaim(item).id)
          .sort(),
      )
  );
}

export function checkApprovalRelease(input: {
  message: Pick<MessageNode, "live">;
  intent: ActionIntentNode;
  binding: ApprovalReleaseBinding;
  termsDigest?: string;
  paymentMatches?: boolean;
  /** False for a document that is already bound. */
  evidence?: ReleaseEvidence | false;
  agreement?: import("../core/types.js").Agreement;
  /** The acceptance named by the completed release in this agent's record. */
  acceptanceRelease?: string;
  /** The digest of the message's signed document under its configuration's suite. */
  messageDigest?: string;
  sink?: TraceSink;
}): boolean {
  const m = input.message.live;
  const carried = (m.evidence ?? []).filter((e) => e.format === "awp-action-intent/0.1");
  const followingAcceptance = input.binding.kind === "accept" && m.kind === "deliver";
  const delivery = approvalPart(input.intent.live, "deliver");
  const sameDisclosure =
    followingAcceptance &&
    !!delivery &&
    !!input.agreement &&
    input.acceptanceRelease === input.agreement.acceptance &&
    input.agreement.conversation === m.conversation &&
    delivery.conversation === m.conversation &&
    (delivery.parameters.termsDigest === undefined ||
      delivery.parameters.termsDigest === input.agreement.termsDigest) &&
    (input.agreement.terms.purpose === undefined ||
      delivery.purpose === input.agreement.terms.purpose) &&
    m.body.basis.kind === "agreement" &&
    m.body.basis.agreement === input.agreement.id &&
    input.agreement.offer === input.binding.fields?.proposal &&
    input.agreement.termsDigest === input.binding.fields?.termsDigest &&
    digestOf(input.agreement.terms) === input.agreement.termsDigest &&
    (!("purpose" in m.body) || m.body.purpose === delivery.purpose) &&
    digestOf(input.agreement.selection ?? null) ===
      digestOf(input.binding.fields?.selection ?? null) &&
    deliveryValuesMatch(delivery, m.body.output, m.evidence ?? []) &&
    !m.content?.length &&
    m.body.operation.id === delivery.operation &&
    digestOf(m.body.operation) === digestOf(input.agreement.operation) &&
    (m.to?.party ?? m.to?.actor) === delivery.recipient;
  // A stored binding without its fields shows nothing about what was approved.
  const { fields } = input.binding as { fields: unknown };
  const savedEvidence = followingAcceptance
    ? input.binding.deliveryEvidence
    : input.binding.evidence;
  const evidence = input.evidence;
  const valid =
    !!fields &&
    typeof fields === "object" &&
    !Array.isArray(fields) &&
    actionDigest(input.intent.live) === input.binding.intentDigest &&
    (!input.binding.kind || m.kind === input.binding.kind || sameDisclosure) &&
    (!input.binding.termsDigest || input.binding.termsDigest === input.termsDigest) &&
    (sameDisclosure ||
      Object.entries(fields).every(
        ([field, value]) =>
          digestOf((m.body as Record<string, unknown>)[field] ?? null) === digestOf(value ?? null),
      )) &&
    (sameDisclosure || !input.binding.carriedIntent || carried.length === 1) &&
    carried.every((e) =>
      intentEvidenceMatches(
        e.value,
        sameDisclosure ? actionDigest(delivery) : input.binding.intentDigest,
      ),
    ) &&
    (savedEvidence === undefined ||
      evidence === false ||
      (evidenceMatches(
        savedEvidence,
        evidence?.supplied ?? describeApprovalEvidence(m.evidence ?? []),
      ) &&
        (!evidence ||
          evidenceMatches(evidence.assembled, describeApprovalEvidence(m.evidence ?? []))))) &&
    input.paymentMatches !== false;
  if (!valid) {
    const recordSubject = {
      ...(input.messageDigest
        ? messageSubject(input.messageDigest, "document", m.id)
        : messageSubject(digestOf(m), "message-object", m.id)),
      configuration: m.configuration,
    };
    input.sink?.emit({
      part: "outbound-gate",
      kind: "check",
      check: "limits-approval",
      verdict: "fail",
      reason: "approval-mismatch",
      recordSubject,
      caption: "The message differs from the intent or terms the principal approved.",
    });
    input.sink?.emit({
      part: "outbound-gate",
      kind: "decision",
      outcome: "stop",
      reason: "approval-mismatch",
      recordSubject,
      caption: "The gate stops the changed message before signing.",
    });
  }
  return valid;
}
