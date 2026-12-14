// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import type { Features, StorageDescription } from "@jeswr/storage-capabilities";
import type { AuthFetch, StorageClient } from "@jeswr/storage-client";

/** Capability keys that can gate an operation (`protocol` is not a feature). */
export type FeatureName = Exclude<keyof Features, "protocol">;

/**
 * Harness facilities a target may provide. They are not storage features: discovery cannot
 * derive them, so each has its own absence witness (see `facilities.ts`).
 */
export type TargetFacility = "authentication" | "secondIdentity" | "restart" | "deployment";

/** An authenticated session the AUTH scenarios own and close. */
export interface AuthSessionHandle {
  fetch: typeof fetch;
  logout(): Promise<void>;
}

/** Real login against the target's identity provider or authorization server. */
export interface TargetAuth {
  /** A transport that never carries credentials. */
  anonymousFetch: typeof fetch;
  /** Log in afresh; `transport` is the wire the session must use, so scenarios can observe it. */
  login(transport: typeof fetch): Promise<AuthSessionHandle>;
  /**
   * Restore the session an earlier `login` persisted (for example a stored refresh token),
   * without repeating the login grant or any user interaction. Omit it when the SDK cannot
   * persist this target's sessions: SC-AUTH-restore then fails with `sdk-gap:session-restore`.
   * Never implement it as a second login.
   */
  restore?(transport: typeof fetch): Promise<AuthSessionHandle>;
  /** A URL outside the session's credential boundary (on the same server where possible). */
  foreignUrl: string;
  /** The raw wire sessions are built on; defaults to the global fetch. */
  transport?: typeof fetch;
}

/** A running, isolated target. Fixed-owner targets must refuse a second identity. */
export interface RunningTarget {
  root: string;
  webId: string;
  fetch: AuthFetch;
  /**
   * A transport that never carries credentials, used by absence witnesses. Fixed-owner
   * in-process targets have no credentials to omit and pass their own transport.
   */
  anonymousFetch: typeof fetch;
  authFetchFor(webId: string): Promise<AuthFetch>;
  storage: StorageClient;
  /** Retain the discovered storage id and sync room template for live clients. */
  description?: StorageDescription;
  /** Independent expectations; compare state and detail, ignoring explanatory evidence. */
  claims: Partial<Features>;
  /** @deprecated All backends serialize JSON-LD. This flag no longer selects a weaker assertion. */
  jsonLdWrites?: boolean;
  /** Smallest fixture size this target is configured to paginate, when known. */
  paginationWitnessSize?: number;
  /** Memory has no HTTP server; derive from its synthetic description instead. */
  resolveFeatures?(): Promise<Features>;
  /** Select a fresh fixture directory before each scenario; setup records separately. */
  recordScenario?(name: string): void;
  /** Count calls at the injected storage transport, for before-request refusals. */
  requestCount?(): number;
  /** Trusted fixture routes used to probe services independently of advertisements. */
  serviceEndpoints?: {
    trash: string;
    versioning: string;
    typeSearch?: string;
    /** Subscription route probed for notification absence. */
    notifications?: string;
    /** CRDT sync ticket route probed for realtimeCollab absence. */
    realtimeCollab?: string;
    /** SPARQL route probed for serverSearch absence. */
    sparql?: string;
  };
  /** Authentication facility; fixed-owner targets omit it and must not challenge. */
  auth?: TargetAuth;
  /** A second, distinct principal; fixed-owner targets omit it and refuse `authFetchFor`. */
  secondIdentity?(): Promise<{ webId: string; fetch: typeof fetch }>;
  /** Stop and start the server on the same durable data, keeping `root` and sessions. */
  restart?(): Promise<void>;
  /** Public deployment endpoints (remote targets only). */
  deployment?: { health: string };
  /** The memory Solid fixture can also exercise ACP without changing network targets. */
  accessModel?: "wac" | "acp";
  stop(): Promise<void>;
}

/** Start once per suite; each scenario creates a fresh container. */
export interface ConformanceTarget {
  name: string;
  /** Why this target cannot run in this environment (e.g. a missing binary), or null. */
  unavailable?(): string | null;
  start(): Promise<RunningTarget>;
}

/** A probe returns whether the operation works, and must propagate unexpected failures. */
export type SupportProbe = (
  target: RunningTarget,
  observeStatus?: (status: number) => void,
) => Promise<boolean>;

/** Shared scenarios run unchanged against every target. */
export interface ConformanceCase {
  id: string;
  requires: readonly FeatureName[];
  run(target: RunningTarget): Promise<void>;
  /** Required for every missing prerequisite; success without advertisement fails. */
  checks?: Partial<Record<FeatureName, SupportProbe>>;
  /** Harness facilities; a missing one skips with `target-lacks:<facility>` after its witness. */
  needs?: readonly TargetFacility[];
  /** `@sparq` scenarios run only on sparq targets (ADR-009 D4). */
  tags?: readonly "@sparq"[];
  /**
   * Protocols the ask is defined for. On another protocol the case can never apply, so it
   * reports `skip (not-applicable:<protocol>)` without running, rather than a failure.
   */
  appliesTo?: readonly ("solid" | "lws")[];
  /** A particular transport within an otherwise available liveUpdates feature. */
  channel?: "websocket" | "webhook" | "sse";
}

/** Credential-free, stable report row. Reasons never include exception text or URLs. */
export interface ReportRow {
  test: string;
  status: "pass" | "fail" | "skip";
  feature: FeatureName | TargetFacility | null;
  reason: string | null;
  /** Only the discovered state and observed status. No endpoints, request or error data. */
  evidence?: { state: Features[FeatureName]["state"]; httpStatus?: number };
}

/** One JSON document per target. */
export interface TargetReport {
  target: string;
  results: ReportRow[];
}
