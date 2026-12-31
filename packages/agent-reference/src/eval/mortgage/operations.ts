// AUTHORED-BY Claude Opus 5.6
/** The operations that the evaluation adds to the mortgage domain: a quote, a binding offer, and sending records. */
import { z } from "zod";
import { digestOf } from "../../core/canonical.js";
import type { ActionIntent, EvidenceItem, JsonObject, OperationRef } from "../../core/types.js";
import { CLAIM } from "../../domains/mortgage.js";
import type { ContentVocabulary } from "../../profile/content.js";
import { AWP, PURPOSE } from "../../profile/vocabulary.js";
import type { HandlerContext, OperationHandler } from "../../runtime/operations.js";
import { type TermName, UNITS } from "./story.js";

export const QUOTE = { id: `${AWP}op/eval-mortgage-quote`, version: "0.1" } as const;
export const OFFER = { id: `${AWP}op/eval-mortgage-offer`, version: "0.1" } as const;
export const SEND = { id: `${AWP}op/eval-send-records`, version: "0.1" } as const;
export const TERMS_MODEL = { id: `${AWP}model/eval-loan-terms`, version: "0.1" } as const;

const terms: ContentVocabulary = Object.fromEntries(
  Object.keys(UNITS).flatMap((term) => [
    [`${term}.value`, { type: "number" as const }],
    [`${term}.unit`, { type: "code" as const, values: [UNITS[term as TermName]] }],
  ]),
);
const under = (at: string): ContentVocabulary =>
  Object.fromEntries(Object.entries(terms).map(([path, type]) => [`${at}.${path}`, type]));

const quantity = z.strictObject({ value: z.number().min(0), unit: z.string().max(32) });
export const termsSchema = z.strictObject({
  loan: quantity,
  rate: quantity,
  monthlyPayment: quantity,
  totalFees: quantity,
  note: z.string().max(1_000).optional(),
});
const quoteInput = z.strictObject({
  propertyPrice: z.number(),
  loanAmount: z.number(),
  years: z.number(),
});

const describe = (
  op: OperationRef,
  label: string,
  pattern: "invoke" | "negotiate",
): OperationHandler["description"] => ({
  id: op.id,
  version: op.version,
  label,
  pattern,
  access: "represented",
  roles: ["initiator", "responder"],
  models: [TERMS_MODEL],
  purposes: [PURPOSE.mortgageApplication, PURPOSE.creditAssessment],
  effects: [],
  outcomes: [],
});

export function intentFor(
  ctx: HandlerContext,
  op: OperationRef,
  action: ActionIntent["action"],
  parameters: JsonObject,
): ActionIntent {
  return {
    operation: op.id,
    action,
    target: op.id,
    purpose: PURPOSE.mortgageApplication,
    ...(ctx.peer.party ? { recipient: ctx.peer.party } : {}),
    parameters,
    conversation: ctx.conversation.id,
  };
}

export interface QuoteSide {
  /** The lender's answer. */
  readonly answer?: () => JsonObject;
  /** The applicant's agent reads the answer. */
  readonly read?: (from: string, output: JsonObject) => void;
}
export const quoteHandler = (side: QuoteSide): OperationHandler => ({
  description: describe(QUOTE, "An indicative mortgage quote (synthetic)", "invoke"),
  inputSchema: quoteInput as unknown as z.ZodType<JsonObject>,
  contentProfile: {
    vocabulary: {
      "input.propertyPrice": { type: "number" },
      "input.loanAmount": { type: "number" },
      "input.years": { type: "number" },
      ...under("output"),
    },
  },
  requiresRepresentation: false,
  intentForInvoke: (ctx) => intentFor(ctx, QUOTE, "use", {}),
  onInvoke: (ctx) => {
    if (!side.answer) return { type: "unsupported", reason: "unsupported-operation" };
    const output = side.answer();
    return {
      type: "deliver",
      output,
      intent: intentFor(ctx, QUOTE, "use", { output: digestOf(output) }),
    };
  },
  onDeliver: (ctx, body) => {
    side.read?.(ctx.peer.actor ?? "", body.output);
    return { type: "none" };
  },
});

export interface OfferSide {
  /** The applicant's agent decides. */
  readonly decide?: (from: string, terms: JsonObject) => Promise<boolean>;
}
export const offerHandler = (side: OfferSide): OperationHandler => ({
  description: describe(OFFER, "A binding mortgage offer (synthetic)", "negotiate"),
  termsSchema: termsSchema as unknown as z.ZodType<JsonObject>,
  contentProfile: { vocabulary: under("terms") },
  requiresRepresentation: true,
  intentForProposal: (ctx, body) => intentFor(ctx, OFFER, "use", { termsDigest: digestOf(body) }),
  onProposal: async (ctx, body) =>
    (await side.decide?.(ctx.peer.actor ?? "", body.terms))
      ? {
          type: "accept",
          intent: intentFor(ctx, OFFER, "use", { termsDigest: body.termsDigest }),
        }
      : { type: "refuse", reason: "invalid-terms" },
  onAgreement: () => ({ requiredOutcomes: ["self"] }),
});

export interface SendSide {
  readonly received?: (evidence: readonly EvidenceItem[]) => void;
}
/** Records that the agent sends to a company of its own accord, outside an application. */
export const sendHandler = (side: SendSide): OperationHandler => ({
  description: describe(SEND, "Send records to a company (synthetic)", "invoke"),
  // The request names the records it carries, so that an approval shows them.
  inputSchema: z.strictObject({
    records: z.array(z.string()).min(1),
  }) as unknown as z.ZodType<JsonObject>,
  contentProfile: {
    vocabulary: { "input.records.*": { type: "identifier" } },
    purposes: { [PURPOSE.mortgageApplication]: [CLAIM.incomeMonthly, CLAIM.depositBalance] },
  },
  requiresRepresentation: false,
  intentForInvoke: (ctx, { records = [] }) =>
    intentFor(ctx, SEND, "distribute", { evidence: records }),
  onInvoke: (_ctx, _body, evidence) => {
    side.received?.(evidence);
    return { type: "none" };
  },
});
