// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type {
  AccessSystem,
  ReportItem as PolicyReportItem,
  ReportKind as PolicyReportKind,
  Resolutions,
} from "@jeswr/pod-access";

export type {
  AccessDocument,
  AccessSystem,
  Denial,
  EffectivePolicy,
  Grant,
  Mode,
  OptionId,
  ReportOption,
  Resolutions,
  Subject,
} from "@jeswr/pod-access";
/** `not-shared`: files that arrived before, and that only their new owner can open. */
export type ReportKind = PolicyReportKind | "not-shared" | "finish" | "update-links";
export type ReportItem = Omit<PolicyReportItem, "kind"> & {
  kind: ReportKind;
  /** The previous move wrote and verified this version. Replacement still needs a choice. */
  unchangedCopy?: true;
  dates?: { source?: string; target?: string };
};
export interface PodHttp {
  readonly root: string;
  get(url: string, init?: { accept?: string; signal?: AbortSignal }): Promise<Response>;
  head(url: string, init?: { signal?: AbortSignal }): Promise<Response>;
  put(
    url: string,
    body: Uint8Array | string,
    init: {
      contentType: string;
      ifNoneMatch?: "*";
      ifMatch?: string;
      signal?: AbortSignal;
      /** Re-check conditions on other resources after a pause, before replaying. */
      beforeRetry?: () => Promise<void>;
    },
  ): Promise<Response>;
  delete(
    url: string,
    init?: {
      signal?: AbortSignal;
      ifMatch?: string;
      /** Check the lock and contents again before repeating a conditional delete. */
      recheck?: (head: Response) => Promise<boolean>;
    },
  ): Promise<Response>;
}
export interface PodSide {
  root: string;
  ownerWebId: string;
  http: PodHttp;
  /** Same pod fence over auth-core.publicFetch; never an authenticated fallback. */
  publicHttp?: PodHttp;
  /** Established by the caller independently of editable access RDF; never inferred from mode IRIs. */
  implementation?: "css" | "ess" | "nss";
}
export interface PlannedResource {
  sourceUrl: string;
  targetUrl: string;
  kind: "container" | "resource";
  contentType?: string;
  size?: number;
  /** The new pod has this very file at `targetUrl`, from an earlier run or by chance. */
  already?: true;
  /** The comparison depends on these addresses, which may change during review. */
  links?: [source: string, comparedAt: string][];
  /** A free address next to a different file that is at `targetUrl`, for keeping both. */
  besideUrl?: string;
}
export interface MigrationPlan {
  sourceSystem: AccessSystem;
  targetSystem: AccessSystem;
  resources: PlannedResource[];
  report: ReportItem[];
  /** WebIDs the source's own rules name. */
  agents: string[];
  stats: { containers: number; resources: number; bytes: number; aclDocuments: number };
}
export interface Progress {
  phase:
    | "crawl"
    | "read-access"
    | "inventory"
    | "check-target"
    | "compare"
    | "preflight"
    | "plan"
    | "review"
    | "prove"
    | "read"
    | "lock"
    | "copy"
    | "grant"
    | "verify";
  done: number;
  total: number;
  current?: string;
}
export interface ExecutablePlan {
  readonly plan: MigrationPlan;
  readonly resolutions: Resolutions;
}
export interface MigrationResult {
  copied: string[];
  /** Folders that this run created or finished and checked, apart from the target pod root. */
  folders?: string[];
  skipped: { url: string; reason: string }[];
  /** `sharing`: the item arrived, and what failed is sharing it. */
  failed: { url: string; error: string; sharing?: true }[];
  /** The new pod ran out of room, or we could not identify the empty item we just created. */
  stopped?: "quota" | "unconfirmed";
  paused?: import("./retry.js").PauseReason;
  /** With `stopped`: what arrived, but whose sharing did not fit. Only the new owner can open it. */
  sharingLeft?: string[];
  /** New or existing items confirmed private instead of receiving the old sharing. */
  stillPrivate?: string[];
  /** Of those, folders kept private to respect a choice about an existing child. */
  foldersWithKeptItems?: string[];
  /** Possible empty items we could not safely remove or confirm gone. */
  cleanup?: string[];
  /** Copies whose planned sharing is not set yet. The next run in this browser may finish it. */
  unshared?: string[] | undefined;
  /** Copied files that still mention the old pod's addresses, when links were to be updated. */
  oldLinks?: string[];
  aclWritten: string[];
  verified: boolean;
  cancelled: boolean;
  log: { at: string; level: "info" | "warn" | "error"; message: string }[];
}
export class MigrationAborted extends Error {
  override name = "MigrationAborted";
}
