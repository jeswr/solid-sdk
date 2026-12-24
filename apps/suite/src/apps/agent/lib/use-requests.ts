// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Approval } from "@jeswr/agent-mandate/approval";
import { type ActionProposal, decisionCovers, type Transmission } from "@jeswr/agent-model";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Collection, isComplete } from "./collections";
import {
  type Query,
  useAgentInvalidate,
  useAgentQuery,
  useAgentTick,
  useAgentWorkspace,
  useBackoffPoll,
  useSteady,
} from "./hooks";
import { type ProposalProgress, proposalProgress } from "./proposal-state";
import {
  type DisplayApproval,
  loadedRecords,
  readApprovals,
  readOutbox,
  readProposals,
} from "./readers";
import { createAgentVerifier } from "./verify";

/** A request that a message mentions: found, being looked for, gone, or not readable for now. */
export type Lookup = "found" | "loading" | "missing" | "unreadable";
export interface RequestRecords {
  proposals: Query<Collection<ActionProposal>>;
  approvals: Query<Collection<DisplayApproval>>;
  outbox: Query<Collection<Transmission>>;
  /** Where a request has got to, counting a decision saved here that hasn't been read back yet. */
  progress(proposal: ActionProposal): ProposalProgress;
  lookup(id: string): Lookup;
  /** Remember a decision this screen has just saved, until the pod's own copy has been read. */
  hold(
    claims: Pick<Approval, "id" | "approves" | "termsDigest" | "shownDigest" | "decision">,
  ): void;
  reload(): void;
}

/** The requests each reading of the pod looked for, so "missing" is only said after looking. */
const lookedFor = new WeakMap<object, readonly string[]>();
const NONE: readonly string[] = [];

/**
 * What the agent asked to do, what the owner decided and what came of it. Many pods never announce
 * a change made elsewhere, so a request that a message mentions is looked for once when it isn't
 * known, and the outcome of an approved one is asked for, ever more rarely, until it is known.
 */
export function useRequestRecords({
  refs = NONE,
  follow = true,
}: {
  /** The requests that messages on screen mention. */
  refs?: readonly string[];
  /** Whether to keep asking what came of approved requests. Off where nothing shows it. */
  follow?: boolean;
} = {}): RequestRecords {
  const { client, session } = useAgentWorkspace();
  const invalidate = useAgentInvalidate();
  const now = useAgentTick();
  const { paths } = client;
  const wanted = useRef(refs);
  wanted.current = refs;
  // One query per container, so a change reloads only the affected reader.
  const proposals = useSteady(
    useAgentQuery(
      paths.proposals,
      async (c, previous?: Collection<ActionProposal>) => {
        const looked = wanted.current;
        const rows = await readProposals(c, previous, looked);
        lookedFor.set(rows, looked);
        return rows;
      },
      300,
    ),
    paths.proposals,
  );
  const approvals = useSteady(
    useAgentQuery(paths.approvals, (c) => readApprovals(c, createAgentVerifier(session)), 300),
    paths.approvals,
  );
  const outbox = useSteady(useAgentQuery(paths.outbox, readOutbox, 300), paths.outbox);

  const looked = proposals.status === "ready" ? lookedFor.get(proposals.data) : undefined;
  const known = useMemo(
    () => new Set(proposals.status === "ready" ? proposals.data.map(({ url }) => url) : []),
    [proposals],
  );
  const unknown = looked && refs.filter((id) => !known.has(id) && !looked.includes(id)).join(" ");
  // Asked once for each new set of unknown requests: the read that answers has looked for them.
  useEffect(() => {
    if (!unknown) return;
    for (const url of [paths.proposals, paths.approvals, paths.outbox]) invalidate(url, true);
  }, [unknown, invalidate, paths]);

  const [held, setHeld] = useState<ReadonlyMap<string, Parameters<RequestRecords["hold"]>[0]>>(
    new Map(),
  );
  const hold = useCallback<RequestRecords["hold"]>(
    (claims) => setHeld((current) => new Map(current).set(claims.approves, claims)),
    [],
  );
  const progress = useMemo(() => {
    const complete =
      approvals.status === "ready" &&
      outbox.status === "ready" &&
      isComplete(approvals.data) &&
      isComplete(outbox.data);
    // No decision or attempt settles a request from incomplete evidence.
    const decisions = complete ? loadedRecords(approvals.data) : [];
    const attempts = complete ? loadedRecords(outbox.data) : [];
    return (proposal: ActionProposal): ProposalProgress => {
      const read = proposalProgress(proposal, decisions, attempts, now);
      const mine = held.get(proposal.id);
      const undecided = read.state === "pending" || read.state === "renew";
      if (!undecided || !mine || !decisionCovers(mine, proposal)) return read;
      // Read back, the pod's copy decides, whatever checking it says.
      if (decisions.some(({ id, createdAt }) => id === mine.id && Date.parse(createdAt) <= now))
        return read;
      return mine.decision === "approve"
        ? { state: "approved", unsettled: true }
        : { state: "denied", unsettled: false };
    };
  }, [approvals, outbox, held, now]);

  const unsettled = useMemo(
    () =>
      follow && proposals.status === "ready"
        ? loadedRecords(proposals.data)
            .filter((proposal) => progress(proposal).unsettled)
            .map(({ id }) => id)
            .sort()
            .join(" ")
        : "",
    [follow, proposals, progress],
  );
  useBackoffPoll(unsettled || undefined, () => invalidate(paths.outbox, true));

  const reloadProposals = proposals.reload;
  const reloadApprovals = approvals.reload;
  const reloadOutbox = outbox.reload;
  const reload = useCallback(() => {
    reloadProposals();
    reloadApprovals();
    reloadOutbox();
  }, [reloadProposals, reloadApprovals, reloadOutbox]);
  const lookup = useCallback(
    (id: string): Lookup => {
      const all = [proposals, approvals, outbox];
      if (all.some(({ status }) => status === "error")) return "unreadable";
      if (proposals.status !== "ready" || all.some(({ status }) => status === "loading"))
        return "loading";
      const row = proposals.data.find(({ url }) => url === id);
      if (row) return "record" in row ? "found" : "unreadable";
      if (looked?.includes(id)) return "missing";
      return proposals.failed ? "unreadable" : "loading";
    },
    [proposals, approvals, outbox, looked],
  );
  return { proposals, approvals, outbox, progress, lookup, hold, reload };
}
