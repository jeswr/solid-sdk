// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6
/** Construction/persistence boundary: snapshot the fields the pending continuation will release. */
import { z } from "zod";
import { canonicalJson, digestBytes, digestOf } from "../core/canonical.js";
import { DEFAULT_LIMITS, parseBoundedJson } from "../core/limits.js";
import type {
  ActionIntent,
  EvidenceItem,
  Iri,
  Json,
  JsonObject,
  OperationRef,
} from "../core/types.js";
import type { ApprovalReleaseBinding } from "../gates/approval-release.js";
import { actionDigest, PILOT_ODRL_SUBSET } from "../mechanisms/mandate.js";
import { copyData } from "../model/copy.js";
import type { EffectPlan, HandlerReply, OutboundPlan } from "../runtime/operations.js";
import { actionSubject } from "../trace/gate-subject.js";

export const NAMED_APPROVAL_OPERATION = { id: "urn:op:awp:named-approval", version: "0.1" };

const digest = z.string().regex(/^sha-256:[0-9a-f]{64}$/);
export const approvalEvidenceSchema = z.array(
  z.strictObject({
    role: z.enum([
      "representation",
      "approval",
      "credential",
      "grant",
      "membership",
      "authorisation",
    ]),
    format: z.string().min(1).max(64),
    valueDigest: digest,
    termsDigest: digest.optional(),
  }),
);
export type ApprovalEvidence = z.infer<typeof approvalEvidenceSchema>;

export function describeApprovalEvidence(items: readonly EvidenceItem[]): ApprovalEvidence {
  return items.map(({ role, format, value, terms }) => ({
    role,
    format,
    valueDigest: digestBytes(value),
    ...(terms === undefined ? {} : { termsDigest: digestOf(terms) }),
  }));
}

export const namedApprovalInputSchema = z.strictObject({
  action: z.enum(PILOT_ODRL_SUBSET.actions),
  actionDigest: digest,
  count: z.number().int().min(1).max(16),
});

export type PendingNamedApproval = z.infer<typeof namedApprovalInputSchema> & {
  readonly requestId: Iri;
  readonly conversation: Iri;
  readonly requester: Iri;
  readonly expiresAt: string;
};

/** Pass a detached, canonical value to an adapter when an approval binds its input. */
export function effectAdapterParameters(plan: EffectPlan): JsonObject {
  return plan.intent.effectAdapter
    ? (JSON.parse(canonicalJson(plan.params)) as JsonObject)
    : copyData(plan.params);
}

/**
 * Tool input as text, for the person who approves it (CORE-OUT-7). A signed document that the
 * adapter check verified is named by its digest, because its bytes say nothing. Everything else is
 * shown as it is, also when it looks like a signed document.
 */
export function shownEffectInput(
  plan: EffectPlan,
  documents: readonly string[] = [],
): { readonly text: string; readonly fields: readonly string[] } {
  const params = effectAdapterParameters(plan);
  const named = (value: unknown) =>
    typeof value === "string" ? `signed document ${digestOf(value)}` : value;
  const text = JSON.stringify(
    Object.fromEntries(
      Object.entries(params).map(([field, value]) => [
        field,
        !documents.includes(field) ? value : Array.isArray(value) ? value.map(named) : named(value),
      ]),
    ),
  );
  return { text, fields: Object.keys(params) };
}

export function intentEvidenceMatches(value: string, digest: string): boolean {
  try {
    return (
      actionDigest(parseBoundedJson(value, DEFAULT_LIMITS) as unknown as ActionIntent) === digest
    );
  } catch {
    return false;
  }
}
export function identifiedAction(intent: ActionIntent) {
  const digest = actionDigest(intent);
  return { actionId: actionSubject(digest).actionId, actionDigest: digest };
}

/** Resolve either exact action covered by a two-part approval. */
export function approvalPart(intent: ActionIntent, kind: "accept" | "deliver") {
  const { acceptance, delivery, ...parameters } = intent.parameters;
  if (!acceptance || !delivery) return;
  const { actionId, actionDigest: digest, ...offer } = acceptance as JsonObject;
  const part = delivery as unknown as ReturnType<typeof identifiedAction> & {
    intent: ActionIntent;
  };
  const action =
    kind === "accept"
      ? { ...intent, parameters: { ...parameters, acceptance: offer } }
      : part.intent;
  if (!action) return;
  const expected = identifiedAction(action);
  const named = kind === "accept" ? { actionId, actionDigest: digest } : part;
  if (named.actionId === expected.actionId && named.actionDigest === expected.actionDigest)
    return action;
}

export function snapshotApprovalRelease(
  intent: ActionIntent,
  continuation: {
    type: string;
    operation?: OperationRef;
    terms?: JsonObject;
    input?: JsonObject;
    basis?: JsonObject | string;
    purpose?: string;
    reply?: HandlerReply;
    plan?: OutboundPlan | object;
  },
  proposal?: { id: string; termsDigest: string },
  terms?: Json,
): ApprovalReleaseBinding {
  const binding: ApprovalReleaseBinding = { intentDigest: actionDigest(intent), fields: {} };
  if (continuation.type === "propose" && continuation.terms) {
    binding.kind = "propose";
    binding.fields = {
      operation: continuation.operation,
      terms: continuation.terms,
      termsDigest: digestOf(continuation.terms),
    };
  } else if (continuation.type === "invoke") {
    binding.kind = "invoke";
    binding.fields = {
      operation: continuation.operation,
      basis: continuation.basis,
      purpose: continuation.purpose ?? intent.purpose ?? null,
      challenge: intent.parameters.challenge ?? null,
    };
    if (intent.action !== "pay") binding.fields.input = continuation.input;
  } else if (continuation.type === "message") {
    const plan = continuation.plan as OutboundPlan;
    binding.kind = plan.kind;
    binding.fields = plan.body as Record<string, unknown>;
  } else if (continuation.type === "reply") {
    const reply = continuation.reply;
    if (reply?.type === "accept") {
      binding.kind = "accept";
      binding.fields = {
        proposal: proposal?.id,
        termsDigest: proposal?.termsDigest,
        selection: reply.selection ?? null,
      };
      if (terms) {
        binding.termsDigest = digestOf(terms);
        binding.carriedIntent = !!(terms as JsonObject).compensation;
      }
    } else if (reply?.type === "deliver") {
      binding.kind = "deliver";
      binding.fields = { output: reply.output };
    } else if (reply?.type === "counter") {
      binding.kind = "propose";
      binding.fields = { terms: reply.terms, termsDigest: digestOf(reply.terms) };
    }
  }
  return copyData(binding);
}
