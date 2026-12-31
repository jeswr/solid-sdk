// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Claude Opus 5.6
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
import type { RecordPolicy } from "../mechanisms/record-policy.js";
import { CONFIG_ED25519 } from "./configurations.js";
import { configurationDefinition, type LocalConfigurations } from "./local-configurations.js";
import { AWP, PILOT_PROFILE, PILOT_PROFILE_VERSION, TERM_REGISTER } from "./vocabulary.js";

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

export const conformanceClaimSchema = z.strictObject({
  configuration: z.string().regex(/^[^\s]+\/[^/\s]+$/),
  scenarios: z
    .array(z.string().trim().min(1))
    .readonly()
    .refine(
      (scenarios) => new Set(scenarios).size === scenarios.length,
      "scenario ids must be unique",
    ),
  level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  commit: z.string().trim().min(1),
  evidence: z.string().trim().min(1),
});

export const legacyConformanceClaimSchema = z.strictObject({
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
  const name = id.startsWith(AWP + "config/") ? id.slice((AWP + "config/").length) : id;
  return id === CONFIG_ED25519 || name === "signed-ed25519/0.1" ? BASELINE_CONFIGURATION : name;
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

// Section 2 of 40-conformance.md names the scenarios that exercise these configurations.
const suiteScenarios: ReadonlyMap<string, readonly string[]> = new Map([
  ["transport-email/0.1", ["mortgage-main"]],
  ["transport-mcp/0.1", ["mortgage-main"]],
  ["transport-a2a/0.1", ["mortgage-main"]],
  ["data-access-by-reference-solid/0.1", ["mortgage-main"]],
  ["data-access-aggregate-mpc/0.1", ["mortgage-deposit", "mortgage-deposit-missing-attestation"]],
  ["accountability-regulator-claim/0.1", ["mortgage-claim"]],
  ["data-access-by-query/0.1", ["mortgage-income-answer"]],
  ["data-access-zk-query-proof/0.1", ["mortgage-deposit-proved", "mortgage-deposit-omitted"]],
]);

export function includesRequiredScenarios(claim: ConformanceClaim): boolean {
  const configuration = claimConfiguration(claim.configuration);
  const required =
    configuration === BASELINE_CONFIGURATION
      ? BASELINE_REQUIRED_SCENARIOS
      : (suiteScenarios.get(configuration) ?? []);
  return required.every((id) => claim.scenarios.includes(id));
}

export interface ScenarioRunManifest {
  readonly paths: readonly {
    readonly scenario: string;
    readonly status: string;
    readonly configuration?: string;
  }[];
}

const scenarioRunManifestSchema = z.object({
  paths: z.array(
    z.object({ scenario: z.string(), status: z.string(), configuration: z.string().optional() }),
  ),
});

export class ConformanceClaimError extends Error {
  override readonly name = "ConformanceClaimError";

  constructor(readonly detail: string) {
    super(`Conformance claim refused: ${detail}`);
  }
}

export function baselineClaim(manifest: ScenarioRunManifest, commit: string): ConformanceClaim {
  return requireConformanceClaim(
    {
      configuration: BASELINE_CONFIGURATION,
      scenarios: BASELINE_REQUIRED_SCENARIOS,
      level: 1,
      commit,
      evidence: "scenario-runs.json",
    },
    manifest,
  );
}

/** Validate the host's claim against its configuration's evidence before publishing it. */
export function requireConformanceClaim(
  claim: unknown,
  manifest?: ScenarioRunManifest,
): ConformanceClaim {
  const parsed = conformanceClaimSchema.or(legacyConformanceClaimSchema).safeParse(claim);
  if (!parsed.success) throw new ConformanceClaimError("expected a well-formed conformance claim");
  if ("claim" in parsed.data)
    throw new ConformanceClaimError(
      "a published claim needs a versioned configuration and scenario evidence",
    );

  const current = parsed.data;
  const configuration = claimConfiguration(current.configuration);
  if (!includesRequiredScenarios(current))
    throw new ConformanceClaimError("missing required scenarios");
  const evidence = scenarioRunManifestSchema.optional().safeParse(manifest);
  if (!evidence.success)
    throw new ConformanceClaimError("expected a well-formed scenario manifest");
  const runs = new Set<string>();
  const failures = new Set<string>();
  for (const row of evidence.data?.paths ?? []) {
    const id = row.configuration ?? "baseline";
    if (claimConfiguration(id.includes("/") ? id : `${id}/0.1`) !== configuration) continue;
    (row.status === "runs" ? runs : failures).add(row.scenario);
  }
  const unsupported = current.scenarios.filter((id) => !runs.has(id) || failures.has(id));
  if (unsupported.length)
    throw new ConformanceClaimError(`missing passing scenarios: ${unsupported.join(", ")}`);
  // Section 3: the manifest shows runs from one implementation (level 1).
  // It has no independent interoperability or deployment evidence (levels 2 and 3).
  const evidenceLevel = current.scenarios.length ? 1 : 0;
  if (current.level > evidenceLevel)
    throw new ConformanceClaimError(`manifest evidence only supports level ${evidenceLevel}`);
  if (current.level === 0 && current.scenarios.length)
    throw new ConformanceClaimError("level 0 specifies a configuration without scenario runs");
  return current;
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
  /**
   * Who may read this agent's record and how long each entry is kept (AC-4a). Present only
   * when the host opts in to `local-ledger` 0.2. Without it the description, and so the
   * digest sealed into every entry, is what it was under 0.1.
   */
  readonly recordPolicy?: RecordPolicy;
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
  recordPolicy?: RecordPolicy;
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
    ...(input.recordPolicy ? { recordPolicy: input.recordPolicy } : {}),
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
  /** The configurations that this host registered under ids of its own. */
  local?: LocalConfigurations;
}): SelectionResult {
  const { peer } = input;
  const executable = (id: string) =>
    configurationDefinition(id, input.local)?.status === "executable";
  if (peer.profile.id !== PILOT_PROFILE || !versionAccepted("0.1.x", peer.profile.version)) {
    return {
      ok: false,
      reason: "unsupported-profile",
      detail: `peer profile ${peer.profile.id}@${peer.profile.version}`,
    };
  }
  const configuration = input.localAccepted.find(
    (id) => executable(id) && peer.configurations.accepted.includes(id),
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
  if (!executable(configuration)) {
    return { ok: false, reason: "unsupported-configuration", detail: "not executable" };
  }
  return { ok: true, configuration, operation, model };
}
