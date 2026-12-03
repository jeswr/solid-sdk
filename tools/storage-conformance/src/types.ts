// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import type { PodAuth } from "@jeswr/pod-auth";
import type { Features } from "@jeswr/storage-capabilities";
import type { AuthFetch, StorageClient } from "@jeswr/storage-client";

/** Capability keys that can gate an operation (`protocol` is not a feature). */
export type FeatureName = Exclude<keyof Features, "protocol">;

/** Harness fixtures that are not storage features; a target without one skips, visibly. */
export type FixtureName = "auth" | "second-identity" | "outbound-network" | "restart";

/** One browser profile: persistent session stores shared by every PodAuth it opens. */
export interface AuthProfile {
  /** A new signed-out PodAuth over the profile's stores, like a page reload. */
  open(): PodAuth;
  /** Interactive authorization round-trips completed in this profile. */
  interactions(): number;
}

/** Sign-in fixture for SC-AUTH: a protected resource, its identity and an observed transport. */
export interface AuthFixture {
  /** Answers 401 without credentials and 2xx with the fixture account's. */
  protectedUrl: string;
  /** Another host, outside the credential boundary; it must answer without credentials. */
  foreignUrl: string;
  expected: { webId: string | null; protocol: "solid-oidc" | "lws" };
  /**
   * The first request after a restore needs one more authorization round-trip. True for the LWS
   * ID-token subject when the provider's refresh grant returns no ID token to exchange.
   */
  reauthorizesAfterRestore?: boolean;
  /** Route PodAuth's transport through the fixture for the duration; returns the undo. */
  install(): () => void;
  /** Unauthenticated request through the same transport. */
  anonymous: typeof fetch;
  profile(): AuthProfile;
  /** Requests carrying Authorization or DPoP that reached the given origin. */
  credentialed(origin: string): number;
}

/** A running, isolated target. Fixed-owner targets must refuse a second identity. */
export interface RunningTarget {
  root: string;
  webId: string;
  fetch: AuthFetch;
  authFetchFor(webId: string): Promise<AuthFetch>;
  storage: StorageClient;
  /** Independent expectations; compare state and detail, ignoring explanatory evidence. */
  claims: Partial<Features>;
  /** SDK backend serialization support, independent of server RDF content negotiation. */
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
    accessRequests?: string;
  };
  /** Present when the target can run interactive sign-in against its own challenge. */
  auth?: AuthFixture;
  /** A distinct principal that `authFetchFor` really authenticates, never the owner again. */
  secondIdentity?: { webId: string };
  /**
   * False when the server process cannot reach the public network it needs. CSS dereferences
   * the W3C notifications JSON-LD context for every subscription request.
   */
  outboundNetwork?: boolean;
  /** Stop the server process and start it again over the same data (SQ-1). */
  restart?(): Promise<void>;
  /** HTTP/WS is acceptable only for a literal-loopback fixture server. */
  allowInsecureLoopback?: boolean;
  /** The memory Solid fixture can also exercise ACP without changing network targets. */
  accessModel?: "wac" | "acp";
  stop(): Promise<void>;
}

/** Start once per suite; each scenario creates a fresh container. */
export interface ConformanceTarget {
  name: string;
  start(): Promise<RunningTarget>;
}

/** A probe returns whether the operation works, and must propagate unexpected failures. */
export type SupportProbe = (target: RunningTarget) => Promise<boolean>;

/** Shared scenarios run unchanged against every target. */
export interface ConformanceCase {
  id: string;
  requires: readonly FeatureName[];
  /** Fixtures the scenario cannot run without; a target lacking one skips with a reason. */
  needs?: readonly FixtureName[];
  /** A sparq ask (ADR-008 Part B) the scenario waits for; it is reported, never run. */
  pending?: string;
  run(target: RunningTarget): Promise<void>;
  /** Required for every missing prerequisite; success without advertisement fails. */
  checks?: Partial<Record<FeatureName, SupportProbe>>;
}

/** Credential-free, stable report row. Reasons never include exception text or URLs. */
export interface ReportRow {
  test: string;
  status: "pass" | "fail" | "skip";
  feature: FeatureName | null;
  reason: string | null;
}

/** One JSON document per target. */
export interface TargetReport {
  target: string;
  results: ReportRow[];
}
