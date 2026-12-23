// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useMemo } from "react";
import type { Row, Unreadable } from "./client";
import { collection, metadataOf } from "./collections";
import { type Query, useAgentQuery, useAgentTick, useAgentWorkspace, useSteady } from "./hooks";
import { type MemoryRequest, memoryRequests, readMemoryRequests } from "./memory";
import { type PendingApproval, pendingApprovals } from "./queue";
import { loadedRecords, readApprovals, readOutbox, readProposals } from "./readers";
import { createAgentVerifier } from "./verify";

export interface ApprovalWork {
  queue: Query<Row<PendingApproval>[]>;
  memories: Query<Row<MemoryRequest>[]>;
}
/** Everything the agent has asked the owner, from one read of the owner's decisions. */
export function useApprovalWork(): ApprovalWork {
  const { client, session } = useAgentWorkspace();
  // A stable tick: Date.now() per render would rebuild the queue and re-run its consumers'
  // effects on every render.
  const now = useAgentTick();
  // One query per container, so a change reloads only the affected reader.
  const proposals = useAgentQuery(client.paths.proposals, readProposals, 300);
  const approvals = useAgentQuery(
    client.paths.approvals,
    (c) => readApprovals(c, createAgentVerifier(session)),
    300,
  );
  const outbox = useAgentQuery(client.paths.outbox, readOutbox, 300);
  // A decision removes one of these, and the rest stay on screen while they are read again.
  const staged = useSteady(
    useAgentQuery(client.paths.memoryPending, (c) => readMemoryRequests(c, session.webId), 300),
    client.paths.memoryPending,
  );
  const reloadProposals = proposals.reload;
  const reloadApprovals = approvals.reload;
  const reloadOutbox = outbox.reload;
  const reload = useCallback(() => {
    reloadProposals();
    reloadApprovals();
    reloadOutbox();
  }, [reloadProposals, reloadApprovals, reloadOutbox]);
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
          ).map((record) => ({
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
  }, [proposals, approvals, outbox, reload, now]);
  const reloadStaged = staged.reload;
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
  return { queue, memories };
}
