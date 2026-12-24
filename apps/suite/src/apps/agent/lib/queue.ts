// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { type ActionProposal, decisionCovers, type Transmission } from "@jeswr/agent-model";
import type { ApprovalExplanation } from "./approval-details";
import { type Problem, proposalProgress } from "./proposal-state";
import type { DisplayApproval } from "./readers";

export { shownProposalDigest } from "@jeswr/agent-model";

export interface PendingApproval {
  explanation?: ApprovalExplanation;
  similarAllowed?: boolean;
  proposal: ActionProposal;
  reason: string;
  expiresIn: number;
  approvedAwaitingSend: boolean;
  /** Approved a while ago and still not acted on, for example because the agent's copy differs. */
  overdue: boolean;
  needsNewApproval: boolean;
  /** `failed` is an approved request whose latest attempt didn't clearly succeed. */
  state: "pending" | "approved" | "denied" | "sent" | "failed";
  problem?: Problem;
  verification: DisplayApproval["verification"];
}
/** Display reducer. Only verified approvals may settle the queue; it never grants send authority. */
export function pendingApprovals(
  proposals: readonly ActionProposal[],
  approvals: readonly DisplayApproval[],
  transmissions: readonly Transmission[],
  now: number,
  complete = true,
): PendingApproval[] {
  // No decision or transmission may settle a proposal from incomplete evidence.
  approvals = complete ? approvals : [];
  transmissions = complete ? transmissions : [];
  return proposals
    .flatMap((proposal): PendingApproval[] => {
      if (["expired", "failed"].includes(proposal.state) || Date.parse(proposal.validUntil) <= now)
        return [];
      const decisions = approvals
        .filter(
          (a) =>
            a.approves === proposal.id &&
            a.verification === "verified" &&
            Date.parse(a.expires) > now &&
            Date.parse(a.createdAt) <= now,
        )
        .sort(
          (a, b) =>
            Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.decision === "deny" ? -1 : 1),
        );
      const current = decisions.find((a) => decisionCovers(a, proposal));
      // What was sent stays sent, even if the text in the pod changed since or the approval was
      // made before approvals carried it.
      const sent = transmissions.some(
        (t) =>
          t.proposal === proposal.id &&
          t.status === "sent" &&
          decisions.some(
            (a) =>
              a.id === t.underApproval &&
              a.decision === "approve" &&
              a.termsDigest === proposal.intent.termsDigest,
          ),
      );
      const needsNewApproval = !sent && !current && decisions.length > 0;
      const {
        state: reached,
        problem,
        overdue,
      } = proposalProgress(proposal, approvals, transmissions, now);
      const failed = reached === "failed" && current?.decision === "approve" && problem;
      const state = sent
        ? "sent"
        : failed
          ? "failed"
          : current?.decision === "approve"
            ? "approved"
            : current?.decision === "deny"
              ? "denied"
              : "pending";
      if (proposal.state !== "proposed" && state === "pending") return [];
      return [
        {
          proposal,
          state,
          ...(failed ? { problem: failed } : {}),
          reason:
            proposal.intent.parameters.prohibited === true
              ? "Never"
              : needsNewApproval
                ? "Needs a new approval"
                : "Ask first",
          expiresIn: Date.parse(proposal.validUntil) - now,
          approvedAwaitingSend: state === "approved",
          overdue: state === "approved" && overdue === true,
          needsNewApproval,
          verification:
            current?.verification ??
            approvals.find((a) => a.approves === proposal.id)?.verification ??
            "unchecked",
        },
      ];
    })
    .sort((a, b) => Date.parse(b.proposal.createdAt) - Date.parse(a.proposal.createdAt));
}
export function canBulkApprove(rows: readonly PendingApproval[]) {
  const first = rows[0];
  return (
    !!first &&
    rows.every(
      (row) =>
        row.state === "pending" &&
        row.reason !== "Never" &&
        row.proposal.intent.action === first.proposal.intent.action &&
        row.proposal.intent.recipientHash === first.proposal.intent.recipientHash,
    )
  );
}
const REASON_RANK = ["Allowed", "Ask first", "Needs a new approval", "Never"];
/** The more restrictive of two badges; unknown wording ranks as "Ask first". */
export function conservativeReason(a: string, b: string): string {
  const rank = (reason: string) => {
    const index = REASON_RANK.indexOf(reason);
    return index < 0 ? 1 : index;
  };
  return rank(b) > rank(a) ? b : a;
}
