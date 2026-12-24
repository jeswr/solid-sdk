// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account, ActionProposal } from "@jeswr/agent-model";
import { Button } from "@jeswr/suite-ui";
import { useState } from "react";
import {
  approvalKind,
  isEmailProposal,
  proposalSentence,
  readablePreview,
} from "../lib/approval-details";

/**
 * Exactly what would be sent or saved, as text, and the full address it goes to. The same in chat
 * and in Approvals, because the same approval is given in both. Anything left out of it is one
 * step away.
 */
export function RequestPreview({
  proposal,
  accounts,
}: {
  proposal: ActionProposal;
  accounts: readonly Account[];
}) {
  const [all, setAll] = useState(false);
  const preview = readablePreview(proposal.renderedPreview, isEmailProposal(proposal, accounts));
  const shown = proposalSentence(proposal, accounts).detail;
  const long = preview.text.length > 700 || preview.text.split("\n").length > 12;
  const unaddressed =
    approvalKind(proposal.intent.action) === "send" && !preview.to && !preview.destination.length;
  const facts = [
    ["To", preview.to],
    ["Goes to", preview.destination.join(", ")],
    ["Subject", preview.subject && !shown.includes(preview.subject) ? preview.subject : ""],
    ["Your agent's check", preview.gate],
  ].filter(([, value]) => value);
  return (
    <div className="agent-request-preview">
      <section aria-label="What your agent prepared" data-clamped={(long && !all) || undefined}>
        {facts.length > 0 && (
          <dl>
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {unaddressed && (
          <p className="agent-notice" data-tone="warn">
            Your agent didn't say which address this goes to. If you aren't sure who it is for,
            decline it.
          </p>
        )}
        <p className="agent-plaintext">{preview.text}</p>
        {preview.footer && <p className="agent-plaintext agent-preview-footer">{preview.footer}</p>}
      </section>
      {long && (
        <Button variant="link" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? "Show less" : "Show all of it"}
        </Button>
      )}
      {preview.partial && (
        <details>
          <summary>See everything your agent sent with this request</summary>
          <pre>{proposal.renderedPreview}</pre>
        </details>
      )}
    </div>
  );
}
