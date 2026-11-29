// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
/**
 * Implementation descriptions and configuration selection (framework A3, A9, D).
 *
 * A description separates (a) vocabularies the agent can interpret, (b) configurations it
 * implements, (c) configurations it ACCEPTS for interaction, and (d) conformance claims
 * with the evidence level behind them. A peer's description is untrusted input: only
 * the fields needed for selection are read, and nothing in it (keys, endpoints, links)
 * is ever added to local trust — descriptions advertise, they do not authorise.
 */
import { z } from "zod";
import type { Iri, JsonObject } from "../core/types.js";
import { CONFIG_ED25519, configurationById, isExecutable } from "./configurations.js";
import { PILOT_PROFILE, PILOT_PROFILE_VERSION, TERM_REGISTER } from "./vocabulary.js";

export interface OperationDescription {
  readonly id: Iri;
  readonly version: string;
  readonly label: string;
  /** `negotiate` = propose/accept then perform; `invoke` = invoke/deliver. */
  readonly pattern: "negotiate" | "invoke";
  /** `public` operations accept anonymous requests under the public configuration. */
  readonly access: "public" | "represented";
  /** Which side this agent plays for the operation. */
  readonly roles: readonly ("initiator" | "responder")[];
  /** Domain schema/model versions accepted for terms/inputs/outputs. */
  readonly models: readonly { readonly id: Iri; readonly version: string }[];
  /** Exact versioned vocabulary IRIs whose behaviour this operation implements. */
  readonly vocabularies?: readonly { readonly iri: string; readonly relation: string }[];
  readonly purposes?: readonly Iri[];
  readonly effects: readonly string[];
  readonly outcomes: readonly string[];
  readonly limitations?: readonly string[];
}

export const conformanceClaimSchema = z.object({
  configuration: z.string().regex(/^[^\s]+\/[^/\s]+$/),
  scenarios: z.array(z.string().trim().min(1)).readonly(),
  level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  commit: z.string().trim().min(1),
  evidence: z.string().trim().min(1),
});

export const legacyConformanceClaimSchema = z.object({
  claim: z.string().trim().min(1),
  level: z.enum([
    "representation-test",
    "self-test-real-crypto",
    "integration-fixture",
    "live-local-service",
    "live-provider-round-trip",
    "independent-interop",
  ]),
  evidence: z.string().trim().min(1),
});

export type ConformanceClaim = Readonly<z.infer<typeof conformanceClaimSchema>>;
export type DescriptionClaim =
  | ConformanceClaim
  | Readonly<z.infer<typeof legacyConformanceClaimSchema>>;

export const BASELINE_CONFIGURATION = "baseline/0.1";

/** The baseline uses the pilot's signed Ed25519 configuration on the wire. */
export function claimConfiguration(id: string): string {
  return id === CONFIG_ED25519 ? BASELINE_CONFIGURATION : id;
}
export const BASELINE_REQUIRED_SCENARIOS = Object.freeze([
  "mortgage-core",
  "mortgage-main",
  "mortgage-over-ask",
  "mortgage-out-of-limit",
  "mortgage-injected-fee",
  "mortgage-stale-evidence",
  "mortgage-forged-source",
  "mortgage-withdrawn-mandate",
  "mortgage-replay",
] as const);

export interface ScenarioRunManifest {
  readonly paths: readonly {
    readonly scenario: string;
    readonly status: string;
    readonly configuration?: string;
  }[];
}

export class ConformanceClaimError extends Error {
  override readonly name = "ConformanceClaimError";

  constructor(readonly detail: string) {
    super(`${BASELINE_CONFIGURATION} conformance claim refused: ${detail}`);
  }
}

function requireBaselineRuns(
  manifest: ScenarioRunManifest | undefined,
  scenarios: readonly string[],
): void {
  const runs = new Set<string>();
  const failures = new Set<string>();
  for (const { scenario, status, configuration } of manifest?.paths ?? []) {
    if (
      configuration !== undefined &&
      configuration !== "baseline" &&
      claimConfiguration(configuration) !== BASELINE_CONFIGURATION
    )
      continue;
    (status === "runs" ? runs : failures).add(scenario);
  }
  const claimed = new Set(scenarios);
  const missing = BASELINE_REQUIRED_SCENARIOS.filter(
    (id) => !runs.has(id) || !claimed.has(id) || failures.has(id),
  );
  if (missing.length)
    throw new ConformanceClaimError(`missing passing scenarios: ${missing.join(", ")}`);
}

export function baselineClaim(manifest: ScenarioRunManifest, commit: string): ConformanceClaim {
  requireBaselineRuns(manifest, BASELINE_REQUIRED_SCENARIOS);
  return conformanceClaimSchema.parse({
    configuration: BASELINE_CONFIGURATION,
    scenarios: BASELINE_REQUIRED_SCENARIOS,
    level: 1,
    commit,
    evidence: "scenario-runs.json",
  });
}

/** Validate the host's own baseline claim against evidence before publishing it. */
export function requireBaselineClaim(
  claim: DescriptionClaim,
  manifest?: ScenarioRunManifest,
): void {
  if (
    (!("configuration" in claim) ||
      claimConfiguration(claim.configuration) !== BASELINE_CONFIGURATION) &&
    (!("claim" in claim) ||
      typeof claim.claim !== "string" ||
      claimConfiguration(claim.claim.trim()) !== BASELINE_CONFIGURATION)
  )
    return;
  const parsed = conformanceClaimSchema.safeParse(claim);
  if (!parsed.success || parsed.data.level === 0)
    throw new ConformanceClaimError("expected a CF-10 claim with evidence of a run");
  requireBaselineRuns(manifest, parsed.data.scenarios);
}

export interface ImplementationDescription {
  readonly type: "ImplementationDescription";
  readonly describes: Iri;
  readonly onBehalfOf?: Iri;
  readonly operator?: Iri;
  readonly profile: { readonly id: string; readonly version: string };
  readonly acceptedProfiles: readonly { readonly id: string; readonly versions: string }[];
  readonly vocabularies: readonly { readonly iri: string; readonly relation: string }[];
  readonly configurations: {
    readonly implemented: readonly string[];
    /** In preference order. A subset of `implemented`. */
    readonly accepted: readonly string[];
  };
  readonly operations: readonly OperationDescription[];
  readonly bindings: readonly { readonly id: string; readonly endpoint?: string }[];
  /**
   * The policy module actually selected by this agent: which policy profile it evaluates,
   * which evaluator implements it (name/version/interface — never a local path or digest) and
   * whether it is currently available. Informative: peers do not select on it.
   */
  readonly policyModule?: DescribedPolicyModule;
  readonly conformance: readonly DescriptionClaim[];
  readonly notice: string;
  readonly extensions?: JsonObject;
}

export interface DescribedPolicyModule {
  readonly policyProfile: string;
  readonly evaluator: {
    readonly name: string;
    readonly version: string;
    readonly interface: string;
  };
  readonly status: "ready" | "unavailable";
}

export const DESCRIPTION_NOTICE =
  "This description advertises supported and accepted behaviour. It grants no authority, " +
  "carries no trusted verification material, and is not evidence of conformance beyond the " +
  "listed claims at their stated evidence level.";

export function buildDescription(input: {
  actor: Iri;
  party?: Iri;
  operator?: Iri;
  implemented: readonly string[];
  accepted: readonly string[];
  operations: readonly OperationDescription[];
  bindings: readonly { id: string; endpoint?: string }[];
  policyModule?: DescribedPolicyModule;
  conformance?: readonly DescriptionClaim[];
  extensions?: JsonObject;
}): ImplementationDescription {
  for (const id of input.accepted) {
    if (!input.implemented.includes(id)) {
      throw new Error(`accepted configuration ${id} is not implemented`);
    }
  }
  const vocabularies: { iri: string; relation: string }[] = TERM_REGISTER.filter(
    (t) => t.relation !== "minted",
  ).map((t) => ({
    iri: t.iri,
    relation: t.relation,
  }));
  for (const operation of input.operations)
    for (const vocabulary of operation.vocabularies ?? [])
      if (!vocabularies.some((v) => v.iri === vocabulary.iri && v.relation === vocabulary.relation))
        vocabularies.push(vocabulary);
  return {
    type: "ImplementationDescription",
    describes: input.actor,
    ...(input.party ? { onBehalfOf: input.party } : {}),
    ...(input.operator ? { operator: input.operator } : {}),
    profile: { id: PILOT_PROFILE, version: PILOT_PROFILE_VERSION },
    acceptedProfiles: [{ id: PILOT_PROFILE, versions: "0.1.x" }],
    vocabularies,
    configurations: { implemented: [...input.implemented], accepted: [...input.accepted] },
    operations: input.operations,
    bindings: input.bindings,
    ...(input.policyModule ? { policyModule: input.policyModule } : {}),
    conformance: input.conformance ?? [],
    notice: DESCRIPTION_NOTICE,
    ...(input.extensions ? { extensions: input.extensions } : {}),
  };
}

/** Accept `0.1.x` style version ranges only (exact major.minor, any patch). */
export function versionAccepted(range: string, version: string): boolean {
  const m = /^(\d+)\.(\d+)\.x$/.exec(range);
  if (!m) return range === version;
  return version === `${m[1]}.${m[2]}` || version.startsWith(`${m[1]}.${m[2]}.`);
}

const peerDescriptionSchema = z.object({
  type: z.literal("ImplementationDescription"),
  describes: z.string().max(512),
  profile: z.object({ id: z.string().max(512), version: z.string().max(32) }),
  configurations: z.object({
    implemented: z.array(z.string().max(512)).max(32),
    accepted: z.array(z.string().max(512)).max(32),
  }),
  operations: z
    .array(
      z.object({
        id: z.string().max(512),
        version: z.string().max(32),
        pattern: z.enum(["negotiate", "invoke"]),
        access: z.enum(["public", "represented"]),
        roles: z.array(z.enum(["initiator", "responder"])).max(2),
        models: z.array(z.object({ id: z.string().max(512), version: z.string().max(32) })).max(16),
        purposes: z.array(z.string().max(512)).max(32).optional(),
      }),
    )
    .max(64),
});

export type PeerDescription = z.infer<typeof peerDescriptionSchema>;

/** Read the selection-relevant subset of an untrusted peer description. */
export function readPeerDescription(value: unknown): PeerDescription | undefined {
  const parsed = peerDescriptionSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export type SelectionResult =
  | {
      readonly ok: true;
      readonly configuration: string;
      readonly operation: PeerDescription["operations"][number];
      readonly model: { readonly id: string; readonly version: string };
    }
  | {
      readonly ok: false;
      readonly reason:
        | "unsupported-profile"
        | "unsupported-configuration"
        | "unsupported-operation"
        | "unsupported-term";
      readonly detail: string;
    };

/**
 * Select ONE configuration + operation + model version acceptable to both sides.
 * Local preference order wins; only executable configurations the local side itself
 * accepts are candidates, so a peer cannot steer selection to something weaker than
 * local policy allows (downgrade resistance).
 */
export function selectConfiguration(input: {
  localAccepted: readonly string[];
  peer: PeerDescription;
  operation: { id: Iri; version: string };
  acceptedModels: readonly { id: string; version: string }[];
}): SelectionResult {
  const { peer } = input;
  if (peer.profile.id !== PILOT_PROFILE || !versionAccepted("0.1.x", peer.profile.version)) {
    return {
      ok: false,
      reason: "unsupported-profile",
      detail: `peer profile ${peer.profile.id}@${peer.profile.version}`,
    };
  }
  const configuration = input.localAccepted.find(
    (id) => isExecutable(id) && peer.configurations.accepted.includes(id),
  );
  if (!configuration) {
    return {
      ok: false,
      reason: "unsupported-configuration",
      detail: `no common executable configuration (local ${input.localAccepted.join(", ")}; peer ${peer.configurations.accepted.join(", ")})`,
    };
  }
  const operation = peer.operations.find(
    (op) =>
      op.id === input.operation.id &&
      op.version === input.operation.version &&
      op.roles.includes("responder"),
  );
  if (!operation) {
    return {
      ok: false,
      reason: "unsupported-operation",
      detail: `peer does not offer ${input.operation.id}@${input.operation.version} as responder`,
    };
  }
  const model = input.acceptedModels.find((m) =>
    operation.models.some((pm) => pm.id === m.id && pm.version === m.version),
  );
  if (!model) {
    return {
      ok: false,
      reason: "unsupported-term",
      detail: `no common domain model version for ${operation.id}`,
    };
  }
  if (configurationById(configuration)?.status !== "executable") {
    return { ok: false, reason: "unsupported-configuration", detail: "not executable" };
  }
  return { ok: true, configuration, operation, model };
}
