// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useMemo } from "react";
import type { Row, Unreadable } from "./client";
import { collection, metadataOf } from "./collections";
import { type Query, useAgentQuery, useAgentTick, useAgentWorkspace, useSteady } from "./hooks";
import { type MemoryRequest, memoryRequests, readMemoryRequests } from "./memory";
import type { ProposalProgress } from "./proposal-state";
import { type PendingApproval, pendingApprovals } from "./queue";
import { loadedRecords } from "./readers";
import { type RequestRecords, useRequestRecords } from "./use-requests";
import { createAgentVerifier } from "./verify";

export interface ApprovalWork {
  queue: Query<Row<PendingApproval>[]>;
  memories: Query<Row<MemoryRequest>[]>;
  /** Keep a decision this screen has just saved on show until it has been read back. */
  hold: RequestRecords["hold"];
}
/** A decision saved here a moment ago counts, although the pod hasn't been read since. */
const settledHere = (row: PendingApproval, { state }: ProposalProgress): PendingApproval =>
  row.state === "pending" && (state === "approved" || state === "denied")
    ? { ...row, state, needsNewApproval: false, approvedAwaitingSend: state === "approved" }
    : row;
/**
 * Everything the agent has asked the owner, from one read of the owner's decisions. `follow` keeps
 * asking what came of the approved ones, for a screen that shows it.
 */
export function useApprovalWork({ follow = false } = {}): ApprovalWork {
  const { client, session } = useAgentWorkspace();
  // A stable tick: Date.now() per render would rebuild the queue and re-run its consumers'
  // effects on every render.
  const now = useAgentTick();
  // What is on screen stays there while any of it is read again.
  const { proposals, approvals, outbox, progress, hold, reload } = useRequestRecords({ follow });
  const staged = useSteady(
    useAgentQuery(
      client.paths.memoryPending,
      (c) => readMemoryRequests(c, session.webId, createAgentVerifier(session)),
      300,
    ),
    client.paths.memoryPending,
  );
  // Memoised so consumers can key effects on the result without re-running every render.
  const queue = useMemo((): Query<Row<PendingApproval>[]> => {
    if (proposals.status !== "ready") return { ...proposals, reload };
    if (approvals.status !== "ready") return { ...approvals, reload };
    if (outbox.status !== "ready") return { ...outbox, reload };
    const complete = approvals.data.complete && outbox.data.complete;
    const errors = [...proposals.data, ...approvals.data, ...outbox.data].filter(
      (row): row is Unreadable => "error" in row,
    );
    return {
      status: "ready",
      failed: proposals.failed || approvals.failed || outbox.failed,
      reload,
      data: collection(
        [
          ...errors,
          ...pendingApprovals(
            loadedRecords(proposals.data),
            loadedRecords(approvals.data),
            loadedRecords(outbox.data),
            now,
            complete,
          )
            .map((record) => settledHere(record, progress(record.proposal)))
            .map((record) => ({
              record,
              url: record.proposal.id,
              etag: null,
              verified: record.verification,
            })),
        ],
        {
          truncated: proposals.data.truncated,
          total: proposals.data.total,
          newest: proposals.data.newest,
          complete,
          incompleteMessage: "Too many approval records to check",
        },
      ),
    };
  }, [proposals, approvals, outbox, progress, reload, now]);
  const reloadStaged = staged.reload;
  const reloadApprovals = approvals.reload;
  const reloadMemories = useCallback(() => {
    reloadStaged();
    reloadApprovals();
  }, [reloadStaged, reloadApprovals]);
  const memories = useMemo((): Query<Row<MemoryRequest>[]> => {
    if (staged.status !== "ready") return { ...staged, reload: reloadMemories };
    if (approvals.status !== "ready") return { ...approvals, reload: reloadMemories };
    const { complete } = approvals.data;
    const decisions = loadedRecords(approvals.data);
    return {
      status: "ready",
      failed: staged.failed || approvals.failed,
      reload: reloadMemories,
      data: collection(
        staged.data.map((row) =>
          "record" in row
            ? {
                ...row,
                record: memoryRequests([row.record], decisions, now, complete)[0] as MemoryRequest,
              }
            : row,
        ),
        metadataOf(staged.data),
      ),
    };
  }, [staged, approvals, reloadMemories, now]);
  return { queue, memories, hold };
}
