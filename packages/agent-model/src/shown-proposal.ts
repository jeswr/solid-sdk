// AUTHORED-BY Claude Opus 5.6
import { digestOf } from "./core/canonical.js";
import type { ActionProposal } from "./records.js";

/**
 * Digest of what a person is shown of a proposal and decides on: its identity, terms, preview and
 * end of validity. An approval carries it, so that it covers the text itself and not only
 * `termsDigest`, which is one of the values shown and can't be recomputed from the others.
 */
export function shownProposalDigest({
  id,
  intent,
  renderedPreview,
  validUntil,
}: Pick<ActionProposal, "id" | "intent" | "renderedPreview" | "validUntil">): string {
  return digestOf({ id, intent, renderedPreview, validUntil });
}

/**
 * Whether a verified decision is about this proposal as it is. A denial counts for the terms
 * alone; an approval must also be of the same text.
 */
export function decisionCovers(
  decision: {
    readonly approves: string;
    readonly termsDigest: string;
    readonly shownDigest?: string | undefined;
    readonly decision: "approve" | "deny";
  },
  proposal: ActionProposal,
): boolean {
  return (
    decision.approves === proposal.id &&
    decision.termsDigest === proposal.intent.termsDigest &&
    (decision.decision === "deny" ||
      (decision.decision === "approve" && decision.shownDigest === shownProposalDigest(proposal)))
  );
}
