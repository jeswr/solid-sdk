// AUTHORED-BY Codex GPT-6.2 Sol

import type { ReceiptBody } from "@jeswr/agent-reference/core/types";
import {
  applicationTermsFor,
  ConsumerMortgageHandler,
  MODEL_MONTHLY,
  PREQUAL_OP,
} from "@jeswr/agent-reference/domains/mortgage";
import { PURPOSE } from "@jeswr/agent-reference/profile/vocabulary";
import type { AgentRuntime, StepResult } from "@jeswr/agent-reference/runtime/agent";
import type { HandlerContext } from "@jeswr/agent-reference/runtime/operations";
import type { InboxReceipt, Operation } from "./adapter.js";

export function refused(reason: string): StepResult {
  return { disposition: "rejected", reason, decisions: [], outbound: [] };
}

/** The runtime invokes this hook after admitting a receipt. Never copy envelope parts. */
export class MortgageHandler extends ConsumerMortgageHandler {
  readonly receipts = new Map<string, InboxReceipt>();

  override onReceipt(context: HandlerContext, body: ReceiptBody) {
    const message = context.message;
    if (message && context.peer.actor) {
      const { stage, note } = body.observed ?? {};
      this.receipts.set(message.id, {
        id: message.id,
        claimType: "message:receipt",
        source: context.peer.actor,
        terms: { agreement: context.conversation.agreement ?? null },
        quality: { method: "reported-by-peer", asOf: message.createdAt },
        content: {
          outcome: body.outcome,
          final: body.final ?? false,
          ...(typeof stage === "string" ? { stage } : {}),
          ...(typeof note === "string" ? { note } : {}),
        },
      });
    }
    return super.onReceipt(context, body);
  }
}

export function mortgageOperations(
  runtime: AgentRuntime,
  peer: { actor: string; party: string },
  configuration: string,
): Map<string, Operation> {
  const applicant = runtime.identity.party;
  if (!applicant) throw new Error("The mortgage operation needs a named applicant");
  return new Map([
    [
      "mortgage.apply",
      (input, id) => {
        const { propertyPrice, loanAmount } = input;
        if (
          Object.keys(input).length !== 2 ||
          typeof propertyPrice !== "number" ||
          typeof loanAmount !== "number"
        )
          return Promise.resolve(refused("malformed"));
        return runtime.startNegotiation({
          conversation: id,
          peer,
          operation: PREQUAL_OP,
          models: [MODEL_MONTHLY],
          terms: applicationTermsFor(applicant, propertyPrice, loanAmount),
          discover: false,
          configuration,
        });
      },
    ],
    [
      "mortgage.decision",
      (input, _id, earlier) => {
        const conversation =
          typeof input.proposalId === "string" ? earlier(input.proposalId) : undefined;
        if (
          Object.keys(input).length !== 1 ||
          !conversation ||
          !runtime.conversation(conversation)?.agreement
        )
          return Promise.resolve(refused("no-agreement"));
        return runtime.invokeUnderAgreement({
          conversation,
          operation: PREQUAL_OP,
          input: { request: "decision-in-principle" },
          purpose: PURPOSE.mortgageApplication,
        });
      },
    ],
  ]);
}
