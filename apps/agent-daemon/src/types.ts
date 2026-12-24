// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
import type { AuditRecord, LedgerEntry } from "@jeswr/agent-audit";
import type { Bounds, ChannelBinding, Cursor } from "@jeswr/agent-channels";
import type { createExecutor, OutboxEntry, ProposalRelease } from "@jeswr/agent-executor";
import type { AgentMemory } from "@jeswr/agent-memory";
import type { ActionProposal } from "@jeswr/agent-model";
import type { Gateway, ModelCall, ProposerContext } from "@jeswr/agent-model-gateway";
import type { AgentRuntimeOptions } from "@jeswr/agent-reference";
import type { Interpreter } from "@jeswr/agentic-legacy-bridge";
import type { PodAuth } from "@jeswr/pod-auth";
import type { NotificationsClient, Timers } from "@jeswr/pod-notifications";
import type { ConnectorsJob } from "./connectors.js";
import type { DaemonGatePort } from "./gate.js";
import type { PodWorkspace } from "./workspace.js";

export interface DaemonAccount {
  /** Opaque local identifier; never an address, WebID or path. */
  readonly id: string;
  readonly binding: Pick<ChannelBinding, "id" | "ingest">;
  readonly category: "email" | "chat" | "social";
  readonly enabled: boolean;
}
/** Commit only after inbox, triage, proposals and audit writes succeed. */
export interface Checkpoints {
  get(account: string): Promise<Cursor | undefined>;
  put(account: string, cursor: Cursor): Promise<void>;
}
export interface ProposalResult {
  readonly proposals: readonly ActionProposal[];
  readonly calls: readonly ModelCall[];
  readonly refused?: readonly { id: string; reason: string }[];
  /**
   * The agent turn answering an owner conversation turn (conversations only). `pending` until
   * the turn is written; `skipped` when it is never written (a newer owner turn superseded it,
   * or the turn needs no answer).
   */
  readonly reply?: ConversationReply;
}
export interface ConversationReply {
  readonly text: string;
  readonly state: "pending" | "written" | "skipped";
  /** The written agent turn. */
  readonly turn?: string;
}
/** Private, durable results keyed by account, source URL and inbound content digest. */
export interface ProposalResults {
  get(key: string): Promise<ProposalResult | undefined>;
  /** Persist atomically and fsync before resolving, before any proposal/audit effects. */
  put(key: string, result: ProposalResult): Promise<void>;
}
/** Hold through executor.drain(), including late sends. Never steal on age alone. */
export interface ProcessLease {
  acquire(): Promise<() => Promise<void>>;
}
export type ProposerImplementation = NonNullable<AgentRuntimeOptions["core"]> & {
  readonly kind: "model" | "program";
};

export interface DaemonOptions {
  readonly gate: DaemonGatePort;
  /** Trusted connector composition; runs independently of channel ingest. */
  readonly connectors?: ConnectorsJob;
  readonly accounts: readonly DaemonAccount[];
  readonly workspace: PodWorkspace;
  readonly notifications: NotificationsClient;
  readonly executor: ReturnType<typeof createExecutor>;
  readonly lease: ProcessLease;
  readonly checkpoints: Checkpoints;
  readonly proposalResults: ProposalResults;
  readonly gateway: Gateway;
  /** Trusted identity of the model or program that supplies proposals. */
  readonly proposerImplementation?: ProposerImplementation;
  readonly proposerContext: Omit<ProposerContext, "memoryRecall">;
  readonly memory: { recall(query: string): Promise<unknown> };
  /**
   * Pairs staged `remember` proposals with verified owner approvals (createRememberApprovals).
   * Settled on every maintenance pass under the lease, skipped while the agent is stopped;
   * `proceed` re-checks the stop fence right before each memory write. A failed or quarantined
   * record is logged as a count and never fences outbound effects.
   */
  readonly remember?: {
    settle(options: {
      proceed(): Promise<boolean>;
    }): Promise<readonly { readonly status: string }[]>;
  };
  /**
   * Owner memory used to stage `/remember <text>` from an owner conversation turn as a pending
   * remember proposal; its `queueApproval` is the host's approvals queue
   * (createRememberApprovals). Without it `/remember` is answered as unavailable.
   */
  readonly conversationMemory?: Pick<AgentMemory, "proposeRemember">;
  /** Read trusted owner selections, never flags supplied by channel content. */
  readonly isFlagged: (account: string, thread: string) => Promise<boolean>;
  /**
   * Render and idempotently project the audited release. The daemon can still refuse the
   * entry, so don't store it where the executor reads it: `enqueue` does that.
   * Use the supplied signer or the configured inbound gate factory's release.
   * Use createDaemonOutboxProjector to bind the gate summary and wire preview to the terms digest.
   * The daemon durably caches that finalized proposal before publishing it or its audit evidence.
   */
  readonly project: (
    proposal: ActionProposal,
    sign: () => Promise<ProposalRelease>,
  ) => Promise<OutboxEntry>;
  /**
   * Store a checked entry in the outbox the executor reads. Called once the proposal and its
   * audit record are published. Idempotent: a retried pass repeats it with the same entry.
   */
  readonly enqueue: (entry: OutboxEntry) => Promise<void>;
  readonly audit: {
    append(record: AuditRecord, at: string): Promise<unknown>;
    /** Read the same durable ledger used by append, including failed mirror writes. */
    entries(): readonly LedgerEntry[];
    /** Retry mirroring the existing ledger without appending another event. */
    sync(): Promise<void>;
  };
  readonly ownerWebId: string;
  readonly agentWebId: string;
  readonly interpreter?: Interpreter;
  readonly limits?: Bounds;
  readonly now?: () => number;
  readonly timers?: Timers;
  readonly log?: (message: string) => void;
}
export interface Daemon {
  /** Cancellation prevents outbox execution after ingest; drain retains the lease. */
  once(signal?: AbortSignal): Promise<void>;
  /** No ingress server. Shutdown drains before releasing the lease. */
  run(signal: AbortSignal): Promise<void>;
}
export interface AuthenticatedComposition {
  readonly auth: PodAuth;
  readonly daemon: Daemon;
  readonly connectors?: ConnectorsJob;
  close(): Promise<void>;
}
