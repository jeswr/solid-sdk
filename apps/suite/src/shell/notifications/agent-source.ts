// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { rememberSentence } from "../../apps/agent/lib/approval-details";
import { createAgentClient } from "../../apps/agent/lib/client";
import { memoryRequests, readMemoryRequests, waitingForOwner } from "../../apps/agent/lib/memory";
import { discoverWorkspace, resourceSlug } from "../../apps/agent/lib/paths";
import { pendingApprovals } from "../../apps/agent/lib/queue";
import {
  loadedRecords,
  readApprovals,
  readAudit,
  readOutbox,
  readProposals,
} from "../../apps/agent/lib/readers";
import { createAgentVerifier } from "../../apps/agent/lib/verify";
import type { NotificationSource, SuiteNotification } from "../lib/notifications-model";
import type { SuiteAccount } from "../session/types";

/** Reuses the agent's readers and conservative verified approval reducer; grants no authority. */
export function createAgentNotificationSource(
  account: SuiteAccount,
  fetch: typeof globalThis.fetch,
): NotificationSource {
  return {
    id: `agent:${account.id}`,
    optional: true,
    async list(signal) {
      const bounded: typeof fetch = (input, init) => {
        signal.throwIfAborted();
        return fetch(input, { ...init, signal });
      };
      try {
        const publicFetch: typeof fetch = (input, init) => {
          signal.throwIfAborted();
          return globalThis.fetch(input, { ...init, signal, credentials: "omit" });
        };
        const workspace = await discoverWorkspace(
          bounded,
          account.webId,
          account.storageUrl,
          publicFetch,
        );
        const client = createAgentClient({
          fetch: bounded,
          storage: account.storageUrl,
          workspace,
        });
        const session = {
          webId: account.webId,
          storageUrl: account.storageUrl,
          fetch: bounded,
          publicFetch,
        };
        const [audit, proposals, approvals, outbox, staged] = await Promise.all([
          readAudit(client, { limit: 100 }),
          readProposals(client),
          readApprovals(client, createAgentVerifier(session)),
          readOutbox(client),
          // A memory that can't be read must not hide the requests that can.
          readMemoryRequests(client, account.webId).catch(() => []),
        ]);
        signal.throwIfAborted();
        const actions = loadedRecords(audit).flatMap((entry): SuiteNotification[] => {
          const record = entry.record;
          if (record.type !== "transmission" || record.status !== "sent") return [];
          return [
            {
              id: `agent-action:${entry.hash}`,
              kind: "task",
              app: "agent",
              category: "agent-action",
              title: "Your agent sent a message",
              href: "/agent/activity",
              createdAt: new Date(entry.at),
              read: false,
              target: { id: record.proposal ?? entry.hash, title: "Agent activity" },
            },
          ];
        });
        const now = Date.now();
        const decisions = loadedRecords(approvals);
        // The same count as the badge beside Approvals.
        const waiting = waitingForOwner(
          pendingApprovals(
            loadedRecords(proposals),
            decisions,
            loadedRecords(outbox),
            now,
            approvals.complete && outbox.complete,
          ),
          memoryRequests(loadedRecords(staged), decisions, now, approvals.complete),
        );
        const ask = (
          id: string,
          termsDigest: string,
          title: string,
          at: string | undefined,
        ): SuiteNotification => ({
          id: `agent-approval:${id}:${termsDigest}`,
          kind: "task",
          app: "agent",
          category: "agent-approval",
          blocking: true,
          title,
          href: `/agent/approvals/${encodeURIComponent(resourceSlug(id) ?? "")}`,
          createdAt: new Date(at ?? now),
          read: false,
        });
        return [
          ...actions,
          ...waiting.requests.map(({ proposal }) =>
            ask(
              proposal.id,
              proposal.intent.termsDigest,
              String(proposal.intent.parameters.summary ?? "Your agent needs approval"),
              proposal.createdAt,
            ),
          ),
          ...waiting.memories.map(({ id, termsDigest, memory, at }) =>
            ask(
              id,
              termsDigest,
              memory
                ? rememberSentence(memory.fact).title
                : "Your agent wants to remember something",
              at,
            ),
          ),
        ];
      } catch {
        signal.throwIfAborted();
        // Agent discovery and reads are optional; an unavailable workspace is no agent.
        return [];
      }
    },
  };
}
