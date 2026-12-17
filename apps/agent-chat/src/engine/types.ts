// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol

import type { Fact, Money, Outcome } from "@jeswr/agent-consent";
import type { TraceEvent } from "@jeswr/agent-reference/host";
import type { ApprovalView, LimitView, MandateRuleView } from "./engine.js";
import type { CounterStatus } from "./pod-counter.js";

export const SAVED_HISTORY = "Shown from saved history. Not re-checked on this device.";

export interface ProductView {
  readonly id: string;
  readonly name: string;
  readonly store: string;
  readonly storeId: string;
  readonly price: Money;
  readonly delivery: string;
  readonly returns: string;
  readonly variants: readonly string[];
  readonly color: string;
  readonly art: "sneaker" | "sock" | "jacket";
  readonly note?: string;
}

export type ProgressState = "pending" | "running" | "done" | "asked" | "stopped";

export type ChatMessage = { readonly id: string; readonly at: string } & (
  | {
      readonly type: "text";
      readonly role: "user" | "agent";
      readonly text: string;
      readonly streaming?: boolean;
    }
  | { readonly type: "products"; readonly items: readonly ProductView[]; readonly chosen?: string }
  | {
      readonly type: "comparison";
      readonly columns: readonly {
        readonly id: string;
        readonly title: string;
        readonly party: string;
        readonly best?: string;
      }[];
      readonly rows: readonly { readonly label: string; readonly values: readonly string[] }[];
      readonly footnote?: string;
    }
  | {
      readonly type: "offer";
      readonly party: string;
      readonly headline: string;
      readonly rows: readonly Fact[];
      readonly binding: boolean;
      readonly sourceLine: string;
      readonly recordId: string;
    }
  | {
      readonly type: "receipt";
      readonly store: string;
      readonly items: readonly { readonly name: string; readonly price: Money }[];
      readonly total: Money;
      readonly orderRef: string;
      readonly transaction?: string;
      readonly authority: string;
      readonly recordId: string;
      readonly savedHistory?: boolean;
    }
  | {
      readonly type: "limit-chip";
      readonly ruleId: string;
      readonly label: string;
      readonly used: Money;
      readonly limit: Money;
      readonly tone: "go" | "ask";
      readonly savedHistory?: boolean;
    }
  | {
      readonly type: "progress";
      readonly title: string;
      /** The current approval in this operation, retained across chat persistence. */
      readonly requestId?: string;
      readonly steps: readonly {
        readonly id: string;
        readonly label: string;
        readonly party?: string;
        readonly state: ProgressState;
      }[];
    }
  | {
      readonly type: "approval";
      readonly requestId: string;
      readonly summary: string;
      readonly state:
        | "pending"
        | "approved-once"
        | "standing-set"
        | "denied"
        | "expired"
        | "cancelled";
      readonly resolvedAt?: string;
      readonly savedHistory?: boolean;
    }
  | {
      readonly type: "blocked";
      readonly title: string;
      readonly quoted?: string;
      readonly source: string;
      readonly reason: string;
      readonly ruleText: string;
      readonly recordId: string;
    }
  | {
      readonly type: "rule-change";
      readonly rule: LimitView;
      readonly summary: string;
      readonly change: "created" | "raised" | "revoked";
      readonly undoUntil?: string;
      readonly savedHistory?: boolean;
    }
  | {
      readonly type: "sign-in";
      readonly site: string;
      readonly account: string;
      readonly method: string;
    }
  | { readonly type: "stopped" }
);

export interface Chat {
  readonly id: string;
  readonly title: string;
  readonly messages: readonly ChatMessage[];
}

export type ActivityCheck = Pick<TraceEvent, "seq" | "caption"> &
  Required<Pick<TraceEvent, "check" | "verdict" | "reason">> & { readonly savedHistory?: boolean };

export interface ActivityChecks {
  readonly outbound: readonly ActivityCheck[];
  readonly inbound: readonly ActivityCheck[];
}

export interface ActivityEntry {
  readonly id: string;
  readonly at: string;
  readonly outcome: Outcome;
  readonly filter: "purchases" | "shared" | "asked" | "blocked" | "sign-ins";
  readonly summary: string;
  readonly detail?: string;
  /** The recorded stop decision for a blocked card. */
  readonly traceSeq?: number;
  readonly digest?: string;
  readonly authority?: string;
  /** Compact JWS of the principal's consent record behind it, when there is one. */
  readonly consentJws?: string;
  /** Completed purchase evidence, committed with the ledger and chat receipt. */
  readonly orderRef?: string;
  readonly receiptJws?: string;
  readonly savedHistory?: boolean;
}

export interface PendingApproval {
  readonly chatId: string;
  readonly request: ApprovalView;
}

export interface EngineState {
  readonly chats: readonly Chat[];
  readonly activeChat: string;
  readonly pending?: PendingApproval;
  readonly rules: readonly LimitView[];
  readonly mandateRules: readonly MandateRuleView[];
  readonly needsSetup: boolean;
  readonly startupError?: string;
  readonly counterStatus?: CounterStatus;
  /** Test mode only: this browser has no saved session and may discard the pod's one. */
  readonly podSessionDiscardable?: boolean;
  readonly wallet?: import("./host/real-wallet.js").TestWalletView;
  readonly testSpend?: number;
  readonly testUnverifiedSpend?: number;
  readonly canReconcilePayment?: boolean;
  readonly abandonablePayments?: readonly (
    | { orderId: string; txHash: string; unverified?: never }
    | { orderId: string; unverified: true; txHash?: never }
  )[];
  readonly activity: readonly ActivityEntry[];
  readonly stopped: boolean;
  readonly readOnly: boolean;
  readonly working: boolean;
  readonly traceRevision: number;
  readonly core: "scripted" | "live";
  readonly liveAvailable: boolean;
  readonly usedLive?: boolean;
  readonly deviceKid?: string;
  readonly storageNotice?: string;
  readonly resumeBlocked?: boolean;
  readonly restoreNotice?: string;
  readonly savedHistoryNotice?: string;
  readonly handoverPending?: boolean;
  readonly resetting?: boolean;
}

/** A message before the engine stamps its id and time (distributes over the union). */
export type NewMessage = ChatMessage extends infer M
  ? M extends unknown
    ? Omit<M, "id" | "at"> & { id?: string }
    : never
  : never;
