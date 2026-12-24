// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account, ActionProposal } from "@jeswr/agent-model";
import { Button } from "@jeswr/suite-ui";
import { Brain, Check, CircleAlert, Clock, Mail, X } from "lucide-react";
import Link from "next/link";
import {
  approvalKind,
  failureLabel,
  type Outlook,
  proposalSentence,
} from "../lib/approval-details";
import { resourceSlug } from "../lib/paths";
import {
  DECIDABLE_STATES,
  PROPOSAL_STATE_LABELS,
  type ProposalCardState,
  type ProposalProgress,
} from "../lib/proposal-state";
import { ApprovedNote, useKeptPlace } from "./approved-note";
import { RequestPreview } from "./request-preview";

const STATE_ICONS = {
  pending: Clock,
  renew: Clock,
  approved: Check,
  sent: Check,
  denied: X,
  failed: CircleAlert,
  expired: Clock,
} satisfies Record<ProposalCardState, typeof Clock>;

/** One request in the conversation: what would happen, in what words, and the owner's choices. */
export function ProposalCard({
  proposal,
  accounts,
  progress: { state, problem, overdue },
  outlook,
  replaced,
  busy,
  decide,
  change,
}: {
  proposal: ActionProposal;
  accounts: Account[];
  progress: ProposalProgress;
  /** What decides when the agent can act on an approval. */
  outlook: Outlook;
  /** A newer version of this request stands further down. */
  replaced: boolean;
  busy: boolean;
  decide(decision: "approve" | "deny"): void;
  change(): void;
}) {
  const { title, detail } = proposalSentence(proposal, accounts);
  const kind = approvalKind(proposal.intent.action);
  const forbidden = proposal.intent.parameters.prohibited === true;
  const slug = resourceSlug(proposal.id);
  const decidable = DECIDABLE_STATES.includes(state) && !replaced;
  const kept = useKeptPlace<HTMLParagraphElement>(decidable);
  const act = (decision: "approve" | "deny") => {
    kept.act();
    decide(decision);
  };
  const Icon = kind === "remember" ? Brain : Mail;
  const StateIcon = STATE_ICONS[state];
  const label = replaced
    ? "Replaced by a newer version"
    : state === "approved"
      ? undefined
      : state === "failed"
        ? failureLabel(proposal.intent.action, problem)
        : state === "sent" && kind === "remember"
          ? "Remembered"
          : PROPOSAL_STATE_LABELS[state];
  return (
    <article className="agent-inline-proposal" data-state={replaced ? "expired" : state}>
      <header>
        <Icon size={18} aria-hidden="true" />
        <div>
          <h3>{title}</h3>
          {detail && <p>{detail}</p>}
        </div>
      </header>
      {/* In full, whatever it asks for: an approval signs all of it as shown. */}
      {!replaced && <RequestPreview proposal={proposal} accounts={accounts} />}
      {forbidden && (
        <p className="agent-proposal-never">
          Your permissions never allow this, so it can't be sent.
        </p>
      )}
      {decidable && (
        <div className="agent-proposal-actions">
          <Button size="sm" disabled={busy || forbidden} onClick={() => act("approve")}>
            Approve
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={change}>
            Change
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("deny")}>
            Decline
          </Button>
        </div>
      )}
      <footer>
        <p ref={kept.place} role="status" tabIndex={-1} className="agent-focus-target">
          <StateIcon size={14} aria-hidden="true" />
          {label ?? <ApprovedNote subject={proposal.intent} outlook={outlook} overdue={overdue} />}
        </p>
        {slug && (
          <Link
            className="agent-proposal-link"
            href={`/agent/approvals/${encodeURIComponent(slug)}`}
            aria-label={`Details: ${title}`}
          >
            Details
          </Link>
        )}
      </footer>
    </article>
  );
}
