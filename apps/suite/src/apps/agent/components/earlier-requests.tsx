// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account } from "@jeswr/agent-model";
import { Button } from "@jeswr/suite-ui";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  type EarlierRequest,
  earlierRequests,
  proposalSentence,
  readApprovalHistory,
} from "../lib/approval-details";
import { formatWhen } from "../lib/format";
import { useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { shownProposalDigest } from "../lib/queue";
import { loadedRecords, readOutbox, readProposals } from "../lib/readers";
import { CollectionNotice } from "./states";
import { useAgentClock } from "./use-agent-clock";

const OUTCOMES: Record<EarlierRequest["outcome"], string> = {
  done: "Done",
  declined: "You declined",
  lapsed: "Lapsed without an answer",
  "not-done": "Not done",
  unsure: "May not have gone through",
};
const PAGE = 8;

/** Requests that are settled one way or another, kept quiet beneath the ones that aren't. */
export function EarlierRequests({
  accounts = [],
  hidden,
}: {
  accounts?: readonly Account[];
  /** Requests still shown above because they were decided on this visit. */
  hidden?: ReadonlySet<string>;
}) {
  const { client, session } = useAgentWorkspace();
  const { paths } = client;
  const proposals = useSteady(useAgentQuery(paths.proposals, readProposals), paths.proposals);
  const outbox = useSteady(useAgentQuery(paths.outbox, readOutbox), paths.outbox);
  const approvals = useSteady(
    useAgentQuery(paths.approvals, (c) => readApprovalHistory(c, session)),
    paths.approvals,
  );
  const [shown, setShown] = useState(PAGE);
  const records = useMemo(
    () => (proposals.status === "ready" ? loadedRecords(proposals.data) : []),
    [proposals],
  );
  const boundaries = useMemo(
    () => records.map((proposal) => Date.parse(proposal.validUntil)),
    [records],
  );
  const now = useAgentClock(boundaries);
  if (
    proposals.status === "loading" ||
    outbox.status === "loading" ||
    approvals.status === "loading"
  )
    return null;
  if (proposals.status === "error" || outbox.status === "error" || approvals.status === "error")
    return (
      <p role="alert" className="agent-notice">
        Couldn't check your earlier requests.
      </p>
    );
  const unreadable = [...proposals.data, ...outbox.data, ...approvals.data].some(
    (row) => "error" in row,
  );
  const rows = earlierRequests(
    records,
    loadedRecords(outbox.data),
    loadedRecords(approvals.data),
    now,
    outbox.data.complete && approvals.data.complete && !unreadable,
  ).filter(({ proposal }) => !hidden?.has(`${proposal.id} ${shownProposalDigest(proposal)}`));
  if (!rows.length && !unreadable) return null;
  return (
    <section className="agent-section" aria-labelledby="agent-earlier-requests">
      <h2 id="agent-earlier-requests">Earlier</h2>
      <CollectionNotice rows={proposals.data} />
      <CollectionNotice rows={outbox.data} />
      <CollectionNotice rows={approvals.data} />
      {unreadable && (
        <div role="alert" className="agent-notice">
          <p>Some earlier requests couldn't be checked.</p>
          <Button
            variant="outline"
            onClick={() => {
              proposals.reload();
              outbox.reload();
              approvals.reload();
            }}
          >
            Try again
          </Button>
        </div>
      )}
      <ul className="agent-earlier" aria-label="Earlier requests">
        {rows.slice(0, shown).map(({ proposal, outcome, at }) => {
          const { title, detail } = proposalSentence(proposal, accounts);
          return (
            <li key={proposal.id} data-outcome={outcome}>
              <div>
                <strong>{title}</strong>
                {detail && <span className="agent-muted">{detail}</span>}
              </div>
              <div className="agent-muted">
                <span>{OUTCOMES[outcome]}</span>
                <time dateTime={at}>{formatWhen(at, now)}</time>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > shown && (
        <Button variant="outline" onClick={() => setShown((count) => count + PAGE)}>
          Show more
        </Button>
      )}
      <p className="agent-muted">
        <Link href="/agent/activity">See everything your agent has done</Link>
      </p>
    </section>
  );
}
