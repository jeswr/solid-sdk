// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { type ActionProposal, decisionCovers, type Transmission } from "@jeswr/agent-model";
import type { DisplayApproval } from "./readers";

export type ProposalCardState =
  | "pending"
  | "renew"
  | "approved"
  | "sent"
  | "denied"
  | "failed"
  | "expired";
/** States in which the owner can still approve or deny. */
export const DECIDABLE_STATES: readonly ProposalCardState[] = ["pending", "renew"];
export const PROPOSAL_STATE_LABELS: Record<ProposalCardState, string> = {
  pending: "Awaiting your approval",
  renew: "Needs a new approval",
  // Chat and the queue show approvedLabel(action, agent) instead, which says when.
  approved: "Approved",
  sent: "Sent",
  denied: "Declined",
  // Shown when nothing says why. failureLabel(action, problem) names what is known.
  failed: "This didn't go through",
  expired: "This request has expired",
};

/** How an attempt ended when it didn't clearly succeed. */
export type Problem = "not-sent" | "refused" | "uncertain";
const isProblem = (status: string | undefined): status is Problem =>
  status === "not-sent" || status === "refused" || status === "uncertain";
export interface ProposalProgress {
  state: ProposalCardState;
  problem?: Problem;
  /** Approved a while ago and still not acted on, for example because the agent's copy differs. */
  overdue?: boolean;
  /** The agent may still act on it, so what it does next is worth asking about. */
  unsettled: boolean;
}
/** The agent acts within a minute of an approval it accepts; past this, say that it hasn't. */
const OVERDUE_MS = 5 * 60_000;
/** Display state only. Approval verification and send authorization remain in P2/the daemon. */
export function proposalProgress(
  proposal: ActionProposal,
  approvals: readonly DisplayApproval[],
  outbox: readonly Transmission[],
  now: number,
): ProposalProgress {
  const transmissions = outbox
    .filter((t) => t.proposal === proposal.id)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  if (proposal.state === "sent" || transmissions.some((t) => t.status === "sent"))
    return { state: "sent", unsettled: false };
  const latest = transmissions[0];
  const problem = isProblem(latest?.status) ? { problem: latest.status } : {};
  if (proposal.state === "failed") return { state: "failed", ...problem, unsettled: false };
  if (proposal.state === "denied") return { state: "denied", unsettled: false };
  const verified = approvals
    .filter(
      (a) =>
        a.approves === proposal.id &&
        a.verification === "verified" &&
        Date.parse(a.createdAt) <= now &&
        Date.parse(a.expires) > now,
    )
    .sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.decision === "deny" ? -1 : 1),
    );
  const approval = verified.find((a) => decisionCovers(a, proposal));
  // Approvals exist only for earlier terms: the owner changed the proposal after deciding.
  const renew = !approval && verified.length > 0;
  // A failed send stops counting once a newer decision or changed terms supersede it. The
  // daemon links a transmission to its approval; compare clocks only without that link.
  const superseded =
    renew ||
    (approval !== undefined &&
      (latest?.underApproval !== undefined
        ? latest.underApproval !== approval.id
        : Date.parse(approval.createdAt) > Date.parse(latest?.startedAt ?? "")));
  const open = Date.parse(proposal.validUntil) > now;
  if (problem.problem && !superseded)
    return { state: "failed", ...problem, unsettled: open && problem.problem !== "refused" };
  if (approval)
    return approval.decision === "approve"
      ? {
          state: "approved",
          unsettled: true,
          ...(now - Date.parse(approval.createdAt) > OVERDUE_MS ? { overdue: true } : {}),
        }
      : { state: "denied", unsettled: false };
  if (proposal.state === "approved") return { state: "approved", unsettled: open };
  if (proposal.state === "expired" || !open) return { state: "expired", unsettled: false };
  return { state: renew ? "renew" : "pending", unsettled: false };
}
export const proposalCardState = (
  ...args: Parameters<typeof proposalProgress>
): ProposalCardState => proposalProgress(...args).state;
