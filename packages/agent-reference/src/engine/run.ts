// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29o)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29l)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29k)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
/** Data drives cores and the synthetic world. Only the real runtime/gates emit events. */

import type { OdrlRule } from "@jeswr/solid-odrl";
import { Store } from "n3";
import { ScriptedMailbox } from "../bindings/email.js";
import { digestBytes, digestContent, digestOf, scopedUrn } from "../core/canonical.js";
import { DEFAULT_LIMITS } from "../core/limits.js";
import { instantBefore } from "../core/schema.js";
import type { ActionIntent, EvidenceItem, Iri, Json, JsonObject } from "../core/types.js";
import { SPARQ_AGGREGATE } from "../derive/adapters/aggregate-metadata.js";
import { availableAdapters } from "../derive/adapters/index.js";
import { SPARQ_ZK_QUERY, SparqZkQuery } from "../derive/adapters/sparq-zk-query.js";
import {
  legacyStatusRef,
  resultPublicKey,
  resultVerificationMethod,
  SPARQ_ZK_RESULT,
} from "../derive/adapters/sparq-zk-result.js";
import type { ProofCache } from "../derive/cache.js";
import { queryFor, ruleInputs } from "../derive/rules.js";
import type { DerivedRequest, FixedJointSession, VerifierRegistry } from "../derive/verifiers.js";
import { DERIVATION_LIMITS, registryForRun, verifierRegistry } from "../derive/verifiers.js";
import { SyntheticPaymentRail, underwritingTermsFor } from "../domains/mortgage.js";
import {
  PURPOSE_STORE_RELEASE_CONDITION,
  PurposeBoundStore,
  purposeStoreReleaseCheck,
} from "../domains/purpose-store.js";
import { type GateContext, resolutionTrace } from "../gates/common.js";
import { FictionalAgentRegistry } from "../mechanisms/agent-registry.js";
import {
  type AgreementCredential,
  LocalAgreementCoordinator,
  verifyAgreementCredential,
} from "../mechanisms/agreements.js";
import { FictionalAuthorizationServer } from "../mechanisms/authorization-server.js";
import { issueMappingAttestation } from "../mechanisms/code-mapping.js";
import { DatasetHolderState, LocalDatasetHolder } from "../mechanisms/dataset-query.js";
import {
  LocalForum,
  RECORD_LIMITS,
  RECORD_PROOF_GRANT_TYP,
  recordSegmentSchema,
} from "../mechanisms/forum.js";
import { JOINT_OPERATIONS, JointParty, jointPayloadSchema } from "../mechanisms/joint.js";
import type { PublicKeyRecord, SigningKey } from "../mechanisms/jws.js";
import {
  actionDigest,
  mandateSchema,
  type OwnerMandate,
  signMandate,
} from "../mechanisms/mandate.js";
import { MandateStatusLists } from "../mechanisms/mandate-status.js";
import { LocalDocumentResolver } from "../mechanisms/organizations.js";
import { LocalResourceHolder, type ResourceReference } from "../mechanisms/references.js";
import {
  issueSelectiveCredential,
  presentSelective,
  unverifiedEvidenceClaim,
} from "../mechanisms/selective.js";
import { LocalSingleUseRegister, type SingleUseItem } from "../mechanisms/single-use.js";
import {
  representationSchema,
  signPrincipalInstruction,
  signStatement,
  TYP,
  verifyStatement,
} from "../mechanisms/statements.js";
import { TrustStore } from "../mechanisms/trust.js";
import { EmbeddedCredentialNode } from "../model/evidence-item.js";
import { LabelIndex } from "../model/labels.js";
import { MessageNode } from "../model/message-nodes.js";
import { PaymentFacts } from "../model/payment.js";
import { queryVerificationMethod } from "../model/sparq-query.js";
import { Buffer, isDeepStrictEqual } from "../platform/index.js";
import {
  alternativeWireId,
  CONFIG_AGREEMENT,
  CONFIG_CORROBORATION,
  CONFIG_EMAIL,
  CONFIG_FORUM,
  CONFIG_MAPPING,
  CONFIG_ORGANIZATIONS,
  CONFIG_PAYMENT,
  CONFIG_PINNED_LIST,
  CONFIG_PLAIN_LANGUAGE,
  CONFIG_PUBLIC,
  CONFIG_QUERY,
  CONFIG_REFERENCE_LOCAL,
  CONFIG_SELECTIVE_LOCAL,
  configurationById,
  TRANSPORT_DIRECT_HTTP_LIVE,
} from "../profile/configurations.js";
import { idSource, testKey } from "../reference/keys.js";
import type { AgentRuntime, OutboundMessage, StepResult } from "../runtime/agent.js";
import type {
  AgreementPlan,
  EffectResult,
  HandlerContext,
  HandlerReply,
  OperationHandler,
  OutboundPlan,
} from "../runtime/operations.js";
import { Cast, mandateOf, signClaim } from "../scenarios/common.js";
import { HTTP_STAND_IN } from "../settlement/adapter.js";
import { carry } from "../settlement/carried.js";
import { selectedSettlement } from "../settlement/configurations.js";
import { Ledger as PaymentLedger } from "../settlement/ledger.js";
import { FictionalDeliberationPlatform } from "../standins/deliberation.js";
import { FictionalDidDirectory } from "../standins/did.js";
import { presentFederation } from "../standins/federation.js";
import { FictionalOriginDirectory } from "../standins/origin-hosted.js";
import { EvidencePod } from "../standins/pod-access.js";
import { PodRecordMirror } from "../standins/pod-mirror.js";
import { issueAgentRating } from "../standins/reputation.js";
import { FictionalSolidStorage } from "../standins/storage.js";
import { buildIndexLog, withIndexReceipts } from "../standins/trusted-index.js";
import { FixedUsageModel } from "../standins/usage-model.js";
import { FictionalWebIdDirectory } from "../standins/webid.js";
import {
  LEDGER_GENESIS,
  type LedgerEntry,
  type LedgerHead,
  MemoryLedger,
} from "../store/ledger.js";
import { MemoryStateStore } from "../store/state.js";
import { OriginHostedVerifier } from "../suites/authenticity-origin.js";
import { BASELINE } from "../suites/baseline.js";
import { withNegotiatedRequirement } from "../suites/meaning-negotiated.js";
import { withEmploymentRequirement, withMappingVocabulary } from "../suites/meaning-registry.js";
import { PUBLIC_READ } from "../suites/public-read.js";
import { scenarioRegistry } from "../suites/scenario.js";
import { PresentedFederationResolver } from "../suites/trust-federation.js";
import { ReputationResolver } from "../suites/trust-reputation.js";
import { paymentTransferLink, recordLink } from "../trace/linked.js";
import { type TraceObservation, TraceRecorder } from "../trace/recorder.js";
import {
  type OutlineEntry,
  outlineOf,
  TRACE_SCHEMA,
  type TraceEvent,
  type TraceFile,
} from "../trace/types.js";
import { TrustResolver, unblockedEntries } from "../trust/resolver.js";
import { AgreementCredentialProtocol } from "../wire/agreement-credential.js";
import { alterDocumentForTest, changeSelectiveSalt } from "../wire/document-faults.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import { writeMessagePacket } from "../wire/message-packet.js";
import { paymentObjects, paymentTrace } from "../wire/payment.js";
import { directHttpAdvertisement, ScenarioCarriage, ScenarioDirectHttp } from "./carriage.js";
import {
  type ComparisonRun,
  type ComparisonStep,
  compareBranch,
  comparisonOutcome,
  continuedReleaseProblem,
  decisionsOf,
  describeStep,
  type RefusedStatement,
  stoppedReleaseProblem,
  witnessedDecision,
  witnessedStatementWithholding,
} from "./compare.js";
import { patchDifferences } from "./confinement.js";
import { identityNameDifferences, ratingId } from "./confinement-policy.js";
import {
  FAULTY_GATE_CAPTION,
  FAULTY_GATE_STAND_IN,
  VENDOR_FAULT_CONFIGURATION,
  writeFaultyRelease,
} from "./faulty-gate.js";
import { installHandler } from "./handlers.js";
import { applyIdentityNames } from "./identity-names.js";
import { scenarioProfile, validateReferences } from "./load.js";
import { MandateStatusPlaces } from "./mandate-status.js";
import {
  advertisedConfigurations,
  directHttpTrace,
  matrixConfiguration,
  matrixExtended,
  matrixPrerequisite,
  matrixProfileChanges,
  matrixSink,
  matrixWorld,
  preferredConfiguration,
} from "./matrix.js";
import { assertOutline, outlineDifference, readExpectedOutline } from "./outline.js";
import { patch } from "./patch-fixture.js";
import { profileDifference } from "./profile-changes.js";
import {
  type DomainProfile,
  domainProfileSchema,
  type Scenario,
  scenarioSchema,
} from "./schema.js";
import { withScriptedReplies } from "./scripted-replies.js";
import { liveSettlement, PROCESSOR, settlementWorld } from "./settlement.js";

export { patch };

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("a validated scenario reference is missing");
  return value;
}

export interface PathResult {
  readonly pathKind: "main" | "branch";
  readonly usedTestDouble?: boolean;
  readonly path: string;
  readonly configuration?: string;
  readonly what?: string;
  readonly trace?: TraceFile;
  readonly blocked?: string;
  /**
   * Set on a blocked path when the block is only that an optional proof or joint-computation
   * adapter is not installed: the method it needs (`sparq-zk-result/5`, ...). The scenario
   * CLI fails such a path when its outline was reviewed, unless told to allow it.
   */
  readonly missingAdapter?: string;
  readonly actual?: { outcome: string; reason?: string; check?: string };
  readonly expected?: { outcome: string; reason: string };
  readonly consequences?: readonly ManifestDecision[];
  readonly notReached?: readonly ManifestDecision[];
  readonly setup?: readonly ManifestDecision[];
  readonly disagrees?: boolean;
  readonly note?: string;
  readonly matches?: boolean;
  readonly difference?: { index: number; expected?: OutlineEntry; actual?: OutlineEntry };
  /** Each agent's whole record by trace agent id, with `collectRecords`. Never published. */
  readonly records?: ReadonlyMap<string, AgentRecord>;
}

/** One agent's record and the head its writer kept, for the record verifier. */
export interface AgentRecord {
  readonly entries: readonly LedgerEntry[];
  readonly head: LedgerHead;
}

interface ManifestDecision {
  readonly seq: number;
  readonly agent: string;
  readonly outcome: string;
  readonly reason?: string;
}

function manifestDecision(event: TraceEvent): ManifestDecision {
  return {
    seq: event.seq,
    agent: event.agent,
    outcome: required(event.outcome),
    ...(event.reason ? { reason: event.reason } : {}),
  };
}

function atPath(value: unknown, path: string): unknown {
  let at = value;
  for (const key of path.split(".")) {
    if (
      !key ||
      ["__proto__", "prototype", "constructor"].includes(key) ||
      !at ||
      typeof at !== "object" ||
      !Object.hasOwn(at, key)
    )
      throw new Error(`unresolved reference ${path}`);
    at = (at as Record<string, unknown>)[key];
  }
  return structuredClone(at);
}
export function resolveTemplate(value: unknown, context: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveTemplate(v, context));
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (Object.keys(obj).length === 1 && typeof obj.$ref === "string")
      return atPath(context, obj.$ref);
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, resolveTemplate(v, context)]),
    );
  }
  return value;
}
/** The first proof or joint-computation method the world needs and the registry lacks. */
function missingMethod(scenario: Scenario, verifiers: VerifierRegistry): string | undefined {
  return scenario.requiredMethods.find(
    (method) => !verifiers.proofSystems.has(method) && !verifiers.jointProtocols.has(method),
  );
}
function unsupported(
  profile: DomainProfile,
  scenario: Scenario,
  path: string,
  verifiers: VerifierRegistry,
): string | undefined {
  const method = missingMethod(scenario, verifiers);
  if (method === "sparq-noir-closed-world/0")
    return "Blocked: needs a Noir circuit for absence and totals, not yet delivered.";
  if (method)
    return `${method === "sparq-aggregate/1" ? "needs joint computation" : "needs a proof system"}: needs the ${method} package, which is not installed`;
  const named = scenario.blocked.find((b) => b.path === path || b.path === "*");
  if (named) return named.reason;
  if (
    scenario.assurance &&
    !scenario.requiredMethods.length &&
    !(
      scenario.assurance === "attested" &&
      (profile.rules.some((r) => r.assurances.includes("attested")) ||
        profile.codeMappings?.assurance === "attested")
    )
  )
    return scenario.assurance === "proved"
      ? "needs a proof system"
      : scenario.assurance === "joint"
        ? "needs joint computation"
        : "needs attestation";
  if (scenario.requiredMethods.length) return undefined;
  for (const [layer, suite] of Object.entries(scenario.suites))
    if (
      BASELINE.layers[layer as keyof typeof BASELINE.layers] !== suite &&
      (
        {
          accountability: "regulator-claim",
          commitments: "agreement-credential",
          reliance: "corroboration",
          trust: "pinned-list",
          meaning: "plain-language-upgrade",
          "data-access": "by-reference-local-holder",
          authority: "mandate-credential",
          identity: "organization-document-local",
          authenticity: "selective-disclosure",
          transport: "email",
          "usage-control": "human-approval",
        } as Record<string, string>
      )[layer] !== suite &&
      !(
        (
          {
            commitments: ["agreement-credential"],
            "data-access": ["by-query", "by-reference-local-holder"],
            identity: ["organization-document-local", "email-endpoint"],
            meaning: ["plain-language-upgrade", "registry-lookup"],
          } as Record<string, string[]>
        )[layer] ?? []
      ).includes(suite) &&
      !(layer === "usage-control" && suite === "odrl-model-tighten")
    )
      return `suite ${layer}/${suite} is not implemented by this engine`;
  if (
    Object.keys(scenario.suites).filter(
      (layer) => BASELINE.layers[layer as keyof typeof BASELINE.layers] !== scenario.suites[layer],
    ).length > 1 &&
    !(
      scenario.suites.transport === "email" &&
      scenario.suites.identity === "email-endpoint" &&
      scenario.suites.meaning === "plain-language-upgrade" &&
      scenario.suites["usage-control"] === "human-approval" &&
      scenario.suites.trust === "pinned-list" &&
      Object.keys(scenario.suites).length === 5
    ) &&
    !(
      scenario.suites.authority === "mandate-credential" &&
      scenario.suites.identity === "organization-document-local" &&
      Object.keys(scenario.suites).length === 2
    )
  )
    return "combined local capability configurations are not implemented";
  // These are declared for inspection, never silently interpreted as a weaker baseline rule.
  if (profile.rules.some((r) => !("template" in r)))
    return "legacy DER declaration needs an executable template";

  return undefined;
}

interface SolidStepFixture {
  readonly path: string;
  readonly step: Scenario["script"][number];
  readonly pod: EvidencePod;
  readonly ledgers: ReadonlyMap<string, MemoryLedger>;
  readonly runtimes: ReadonlyMap<string, AgentRuntime>;
  readonly stores: ReadonlyMap<string, PurposeBoundStore>;
  readonly queued: readonly OutboundMessage[];
  advance(milliseconds: number): void;
}

const endsWithoutRelease = (outcome: string | undefined) =>
  outcome === "refuse" || outcome === "stop";

function refusalKeys(
  events: readonly TraceEvent[],
  decision: TraceEvent,
  standalone?: Pick<RefusedStatement, "id">,
) {
  if (standalone)
    return { statementIds: new Set([standalone.id]), content: undefined, message: undefined };
  const received =
    decision.part === "inbound-gate" && decision.messageId !== undefined
      ? events.findLast(
          (event) =>
            event.seq < decision.seq &&
            event.agent === decision.agent &&
            event.kind === "message-in" &&
            event.messageId === decision.messageId &&
            (decision.gateRun === undefined || event.gateRun === decision.gateRun),
        )?.packet
      : undefined;
  const packet = decision.packet ?? received;
  const content = packet?.layers.content.digest;
  const message = decision.messageDigest ?? packet?.layers.header.digest;
  const statementIds = new Set(evidenceIds(packet));
  return { content, message, statementIds };
}

export function hasRefusalCorrelation(
  events: readonly TraceEvent[],
  decision: TraceEvent,
  statement?: Pick<RefusedStatement, "id">,
): boolean {
  const { content, message, statementIds } = refusalKeys(events, decision, statement);
  return Boolean(decision.actionDigest || content || message || statementIds.size);
}

/**
 * CF-8 checks whole digests and statement IDs. Digest correlation cannot catch
 * a stored field of refused content or a re-wrapped forward.
 */
export function afterRefusalProblem(
  events: readonly TraceEvent[],
  decision: TraceEvent,
  statement?: Pick<RefusedStatement, "id">,
): string | undefined {
  const { content, message, statementIds } = refusalKeys(events, decision, statement);
  const keyless = !decision.actionDigest && !content && !message && !statementIds.size;
  for (const event of events) {
    if (event.seq <= decision.seq) continue;
    const sameAgent = event.agent === decision.agent;
    const sameAction = decision.actionDigest && event.actionDigest === decision.actionDigest;
    if (sameAgent && event.effectRelease && (keyless || sameAction))
      return `CF-8: effectRelease at event ${event.seq} follows the refusal at event ${decision.seq}`;
    if (
      event.kind === "message-out" &&
      sameAgent &&
      ((keyless && !refusalReply(event, decision, events)) ||
        sameAction ||
        (message && (event.messageDigest ?? event.packet?.layers.header.digest) === message) ||
        (content && event.packet?.layers.content.digest === content) ||
        evidenceIds(event.packet).some((id) => statementIds.has(id)))
    )
      return `CF-8: message-out at event ${event.seq} carries material refused at event ${decision.seq}`;
    if (
      event.kind === "store" &&
      ((keyless && sameAgent) ||
        (content && event.fact && digestOf(event.fact.value) === content) ||
        (event.fact && statementIds.has(event.fact.id)))
    )
      return `CF-8: store at event ${event.seq} holds content refused at event ${decision.seq}`;
  }
  return undefined;
}

/** The runtime options of an agent that opts in to a record policy. */
function recordPolicyOptions(policy: Scenario["parties"][number]["recordPolicy"]) {
  if (!policy) return {};
  const { period, timeForClaims, segmentEntries } = policy;
  return {
    recordPolicy: { period, ...(timeForClaims === undefined ? {} : { timeForClaims }) },
    ...(segmentEntries === undefined ? {} : { segmentMaxEntries: segmentEntries }),
  };
}

function evidenceIds(packet: TraceEvent["packet"]): string[] {
  const evidence = packet?.layers.evidence.raw;
  return Array.isArray(evidence)
    ? evidence.flatMap((claim) => (typeof claim?.id === "string" ? [claim.id] : []))
    : [];
}

function refusalReply(
  event: TraceEvent,
  decision: TraceEvent,
  events: readonly TraceEvent[],
): boolean {
  const packet = event.packet;
  if (packet?.kind === "invoke") return jointRefusalReply(packet, decision, events);
  if (!packet || !["refuse", "challenge", "unsupported", "indeterminate"].includes(packet.kind))
    return false;
  const body = packet.layers.content.raw as JsonObject | undefined;
  const provenance = packet.layers.provenance.raw as JsonObject | undefined;
  return (
    decision.messageId !== undefined &&
    (body?.ref === decision.messageId || provenance?.inReplyTo === decision.messageId)
  );
}

function jointInvocation(packet: TraceEvent["packet"], operation: "open" | "outcome") {
  if (packet?.kind !== "invoke") return;
  const body = packet.layers.content.raw as JsonObject | undefined;
  const evidence = packet.layers.evidence.raw;
  if (
    (body?.operation as JsonObject | undefined)?.id !== `urn:op:joint:${operation}` ||
    !Array.isArray(evidence) ||
    evidence.length !== 1 ||
    evidence[0]?.claimType !== "joint.message"
  )
    return;
  const parsed = jointPayloadSchema.safeParse(evidence[0].value);
  if (parsed.success) return { body, claim: evidence[0], payload: parsed.data };
}

function jointRefusalReply(
  packet: NonNullable<TraceEvent["packet"]>,
  stop: TraceEvent,
  events: readonly TraceEvent[],
): boolean {
  if (stop.part !== "outbound-gate" || stop.outcome !== "stop" || stop.reason !== "prohibited")
    return false;
  const check = events.findLast(
    (event) =>
      event.seq < stop.seq &&
      event.step === stop.step &&
      event.agent === stop.agent &&
      event.part === stop.part &&
      event.kind === "check",
  );
  // Archived stops identify the minimum-group check by its rule and carry no action digest.
  if (
    check?.verdict !== "fail" ||
    check.check !== "data-terms" ||
    check.rule?.id !== "DER-22" ||
    check.rule.text !== "Minimum group size is a term of the data."
  )
    return false;
  const reply = jointInvocation(packet, "outcome");
  if (
    !reply ||
    !("outcome" in reply.payload) ||
    !["below-minimum-group", "too-few-contributors"].includes(reply.payload.outcome.type)
  )
    return false;

  const opens = events.filter(
    (event) =>
      event.seq < stop.seq &&
      event.agent === stop.agent &&
      event.kind === "message-in" &&
      jointInvocation(event.packet, "open") !== undefined,
  );
  // A keyless stop cannot disambiguate multiple sessions. Require one observed opening.
  const openingPacket = opens.length === 1 ? opens[0]?.packet : undefined;
  const opening = jointInvocation(openingPacket, "open");
  if (
    !opening ||
    !("session" in opening.payload) ||
    opening.payload.sessionId !== reply.payload.sessionId
  )
    return false;
  const original = openingPacket?.layers.header.raw as JsonObject | undefined;
  const header = packet.layers.header.raw as JsonObject | undefined;
  const requester = original?.from as JsonObject | undefined;
  const recipient = header?.to as JsonObject | undefined;
  const computer = original?.to as JsonObject | undefined;
  const sender = header?.from as JsonObject | undefined;
  if (
    typeof requester?.actor !== "string" ||
    recipient?.actor !== requester.actor ||
    typeof requester.onBehalfOf !== "string" ||
    recipient.party !== requester.onBehalfOf ||
    typeof computer?.actor !== "string" ||
    sender?.actor !== computer.actor ||
    typeof computer.party !== "string" ||
    sender.onBehalfOf !== computer.party
  )
    return false;

  return (
    typeof opening.body?.purpose === "string" &&
    typeof reply.claim.id === "string" &&
    digestOf(reply.body) ===
      digestOf({
        operation: { id: "urn:op:joint:outcome", version: "0.1" },
        input: { items: [reply.claim.id] },
        basis: { kind: "represented" },
        purpose: opening.body.purpose,
      })
  );
}

const FAILING_ADAPTERS: Readonly<Record<string, EffectResult>> = {
  "urn:scenario:failing-effect": { conclusion: "not-executed", reason: "execution-failed" },
  "urn:scenario:silent-effect": { conclusion: "uncertain", reason: "result-uncertain" },
};
const ACCEPT_ROOT_ADAPTER = "urn:scenario:accept-trust-root";

/** Run every path independently, including branches whose world changes affect setup. */
export async function runScenario(
  profileInput: unknown,
  scenarioInput: unknown,
  options: {
    configuration?: string;
    commit?: string;
    compare?: boolean;
    expectedOutline?: typeof readExpectedOutline;
    reportExpectationFailures?: boolean;
    registry?: VerifierRegistry;
    testOnly?: boolean;
    beforeSolidStep?: (fixture: SolidStepFixture) => void | Promise<void>;
    proofCache?: ProofCache;
    generateProofs?: boolean;
    linked?: boolean;
    directHttpListen?: boolean;
    collectRecords?: boolean;
  } = {},
): Promise<PathResult[]> {
  if (options.beforeSolidStep && !options.testOnly)
    throw new Error("Solid step fixtures are restricted to in-memory tests");
  if (options.directHttpListen && !options.testOnly)
    throw new Error("Loopback scenario hosting is restricted to tests");
  const scenario = scenarioSchema.parse(scenarioInput);
  const profile = scenarioProfile(domainProfileSchema.parse(profileInput), scenario);
  let optionalVerifiers: VerifierRegistry | undefined;
  const emptyVerifiers = verifierRegistry();
  if (profile.id !== scenario.profile) throw new Error("profile/scenario id mismatch");
  validateReferences(profile, scenario);
  if (options.configuration === "all") {
    const results = await runScenario(profile, scenario, { ...options, configuration: undefined });
    for (const entry of scenario.configurations)
      results.push(
        ...(await runScenario(profile, scenario, { ...options, configuration: entry.id })),
      );
    return results;
  }
  const alternative = options.configuration
    ? scenario.configurations.find((c) => c.id === options.configuration)
    : undefined;
  if (options.configuration && !alternative) throw new Error("unknown scenario configuration");
  if (alternative) {
    const dependencies = [
      matrixPrerequisite(scenario, alternative),
      matrixExtended(scenario, alternative),
    ];
    for (const entry of [...dependencies, alternative]) {
      if (!entry) continue;
      const differences = patchDifferences(scenario, entry, profile);
      if (differences.length) throw new Error(`${entry.id}: C3 refused: ${differences.join("; ")}`);
    }
  }
  const configured = alternative
    ? scenarioSchema.parse(matrixWorld(scenario, alternative))
    : scenario;
  // A prerequisite's profile entries apply first, then an extended configuration's (brief 31
  // §2.9), then the configuration's own.
  const profileChanges = alternative ? matrixProfileChanges(scenario, alternative) : [];
  const configuredProfile = profileChanges.length
    ? domainProfileSchema.parse(profileChanges.reduce((at, change) => patch(at, change), profile))
    : profile;
  const paths = [
    {
      id: "main",
      kind: "main" as const,
      change: {},
      outline: scenario.expect,
      blocked: undefined as string | undefined,
      expect: scenario.result,
      catalogueExpected: scenario.catalogueExpected,
    },
    ...configured.branches
      .filter((b) => !b.onlyUnder || b.onlyUnder === alternative?.id)
      .map((branch) => ({ ...branch, kind: "branch" as const })),
  ];
  const results: PathResult[] = [];
  let mainRun: ComparisonRun | undefined;
  const anyPermissiveBranch = paths.some(
    (path) => path.kind === "branch" && ["go", "admit"].includes(path.expect?.outcome ?? ""),
  );
  const exercisedStress = new Set<Scenario["stress"][number]>();
  for (const path of paths) {
    const world = scenarioSchema.parse(patch(configured, path.change));
    const witness = path.expect;
    const guarded = path.kind === "branch" && (!!path.onlyUnder || !!witness?.continues);
    const mainSteps =
      guarded && path.change.script !== undefined
        ? new Map(configured.script.map((step) => [step.id, step]))
        : undefined;
    // Compare authored steps before either identity or settlement materialization.
    const changedSteps = guarded
      ? new Set(
          world.script
            .filter((step) => mainSteps && !isDeepStrictEqual(mainSteps.get(step.id), step))
            .map((step) => step.id),
        )
      : undefined;
    if (configuredProfile.id !== world.profile) throw new Error("branch profile mismatch");
    validateReferences(configuredProfile, world, { pathWorld: true });
    const pathProfile = domainProfileSchema.parse(
      patch(
        configuredProfile,
        "profileChange" in path && path.profileChange ? path.profileChange : {},
      ),
    );
    const authoredProfile = structuredClone(pathProfile);
    if (alternative?.change.settlement)
      settlementWorld(world, pathProfile, alternative.change.settlement);
    if (alternative?.change.identity === "did") {
      const differences = identityNameDifferences(scenario, world, pathProfile);
      if (differences.length)
        throw new Error(`${alternative.id}: C3 refused: ${differences.join("; ")}`);
      applyIdentityNames(pathProfile, world);
    }
    validateReferences(pathProfile, world, { pathWorld: true });
    let verifiers = options.registry ?? emptyVerifiers;
    if (!options.registry && world.requiredMethods.length) {
      optionalVerifiers ??= await availableAdapters();
      verifiers = optionalVerifiers;
    }
    const combinationProblems = alternative
      ? scenarioRegistry().check({
          layers: {
            ...BASELINE.layers,
            ...matrixPrerequisite(scenario, alternative)?.change,
            ...alternative.change,
          },
        })
      : [];
    const otherBlocker =
      path.blocked ??
      (combinationProblems.length
        ? `A registered suite constraint excludes this single-layer combination: ${combinationProblems.map((problem) => ("detail" in problem ? problem.detail : problem.problem)).join("; ")}`
        : undefined) ??
      (alternative &&
      "transport" in alternative.change &&
      !world.carriage &&
      world.parties.filter((party) => party.runs === "agent").length !== 2
        ? "This transport needs an explicit pair of agents in its world carriage scope."
        : undefined) ??
      (alternative?.change.transport === "mcp" &&
      !world.parties.some(
        (party) => party.id === "channel-authority" && party.runs === "issuer-only",
      )
        ? "The MCP channel needs a separately keyed fictional authorization-server party in its world."
        : undefined) ??
      (alternative && configurationById(alternativeWireId(alternative.id))?.status !== "executable"
        ? `The selected suite has no executable runtime configuration installed. ${configurationById(alternativeWireId(alternative.id))?.unresolved.join(" ") ?? "The wire implementation alone is insufficient."}`
        : undefined);
    const blocker = otherBlocker ?? unsupported(pathProfile, world, path.id, verifiers);
    if (blocker) {
      const missingAdapter = otherBlocker ? undefined : missingMethod(world, verifiers);
      results.push({
        path: path.id,
        pathKind: path.kind,
        ...("what" in path ? { what: path.what } : {}),
        ...(alternative ? { configuration: alternative.id } : {}),
        blocked: blocker,
        ...(missingAdapter ? { missingAdapter } : {}),
      });
      continue;
    }
    const usedTestDouble = world.requiredMethods.some(
      (method) =>
        (verifiers.proofSystems.get(method) ?? verifiers.jointProtocols.get(method))?.kind ===
        "test-double",
    );
    if (usedTestDouble && !options.testOnly)
      throw new Error(
        "The engine refuses test-double verifiers outside an explicit in-memory test run; no runs row or trace may be written.",
      );
    const outlineLabel = `${scenario.id}/${path.id} (${alternative?.id ?? "baseline"})`;
    const expectedOutline =
      options.compare === false
        ? path.outline
        : options.expectedOutline
          ? options.expectedOutline(scenario.id, path.id, alternative?.id ?? "baseline")
          : alternative
            ? readExpectedOutline(scenario.id, path.id, alternative.id)
            : path.outline;
    for (const check of world.stress) exercisedStress.add(check);
    const judgedAgentId = "judgedAgent" in path ? path.judgedAgent : undefined;
    const judgedParty = judgedAgentId
      ? world.parties.find((party) => party.id === judgedAgentId && party.runs === "agent")
      : undefined;
    if (judgedAgentId && !judgedParty)
      throw new Error(
        `${scenario.id}/${path.id}: judgedAgent ${judgedAgentId} does not run an agent`,
      );
    const judgedAgent = judgedParty?.traceId ?? judgedParty?.id;
    const tracked = registryForRun(verifiers, options.testOnly);
    const run = await withDatasetHolders(world, (holderStates) =>
      runPath(
        pathProfile,
        world,
        path.id,
        options.commit ?? "unknown",
        tracked.registry,
        holderStates,
        {
          ...options,
          alternative,
          pathKind: path.kind,
          profileChanges: [
            scenario.profileChange,
            ...profileChanges,
            "profileChange" in path ? path.profileChange : undefined,
            profileDifference(authoredProfile, pathProfile),
          ].filter((change) => change !== undefined) as JsonObject[],
          judgedAgent,
          collectEffects:
            path.kind === "main"
              ? anyPermissiveBranch || path.expect?.outcome === "go"
              : ["go", "admit"].includes(path.expect?.outcome ?? ""),
          ...("onlyUnder" in path && path.onlyUnder ? { onlyUnder: path.onlyUnder } : {}),
        },
      ),
    );
    const { trace } = run;
    if (path.kind === "main") mainRun = run;
    if (tracked.usedTestDouble() && !options.testOnly)
      throw new Error(
        "The engine refuses a test-double verification attempt, including one caught as a verifier failure; no artifact may be written.",
      );
    const proofVariant =
      path.kind === "branch" &&
      world.requiredMethods.some((method) => !configured.requiredMethods.includes(method));
    const expected =
      path.catalogueExpected ??
      (path.expect && (path.kind === "branch" || endsWithoutRelease(path.expect.outcome))
        ? { outcome: path.expect.outcome, reason: path.expect.reason }
        : undefined);
    const comparison =
      path.kind === "branch"
        ? compareBranch(proofVariant ? undefined : mainRun, run, {
            judgedAgent,
            witness,
            expectedOutcome: expected?.outcome,
            changedSteps,
          })
        : undefined;
    const statement = comparison?.judged?.kind === "check" ? comparison.judged : undefined;
    const withholding =
      path.kind === "main" && witness?.outcome === "admit"
        ? witnessedStatementWithholding(run, witness)
        : undefined;
    const withheldDecision = withholding && {
      ...withholding.check,
      seq: withholding.admission.seq,
      outcome: "admit" as const,
    };
    // A2 can witness admission with a withheld statement. A go still needs W's release evidence.
    const witnessed =
      witness &&
      (withheldDecision ??
        (witness.outcome === "admit" &&
        statement?.outcome === "admit" &&
        statement.check === witness.check &&
        statement.reason === witness.reason
          ? statement
          : witnessedDecision(run, witness, judgedAgent)));
    let expectationProblem: string | undefined;
    if (witness && !witnessed) {
      const expectedCheck = witness.check ? `${witness.check}/` : "";
      expectationProblem = `expected ${expectedCheck}${witness.reason} -> ${witness.outcome}`;
    }
    // Protocol-specific outbound stops keep their checks. Inbound refusals always
    // protect the rejected data, including on proof and joint paths.
    if (witness && witnessed && (!world.requiredMethods.length || witnessed.outcome === "refuse")) {
      const later = trace.events.slice(witnessed.seq);
      if (
        witness.outcome === "stop" &&
        witness.continues &&
        continuedReleaseProblem(witnessed, later)
      ) {
        expectationProblem = "a release after the stop lacks a narrower authorised proposal";
      } else if (
        ((witness.outcome === "stop" && !witness.continues) || witness.outcome === "refuse") &&
        stoppedReleaseProblem(run, witnessed, witness.outcome, world)
      ) {
        expectationProblem = "an effect followed a stop";
      }
    }
    const decisions = decisionsOf(trace.events);
    if (expected && endsWithoutRelease(expected.outcome)) {
      const decision =
        witnessed && endsWithoutRelease(witnessed.outcome) && witness?.reason === expected.reason
          ? witnessed
          : decisions.find(
              (event) =>
                (!judgedAgent || event.agent === judgedAgent) &&
                endsWithoutRelease(event.outcome) &&
                event.reason === expected.reason,
            );
      expectationProblem = decision
        ? (afterRefusalProblem(trace.events, decision, run.standaloneRefusals?.get(decision.seq)) ??
          expectationProblem)
        : (expectationProblem ??
          `CF-8: no deciding event for ${expected.outcome}/${expected.reason}`);
    }
    if (withholding) {
      const refused = required(run.withheldStatements?.get(withholding.check.seq));
      expectationProblem =
        afterRefusalProblem(trace.events, withholding.check, refused) ?? expectationProblem;
    }
    if (expectationProblem && !options.reportExpectationFailures)
      throw new Error(`${scenario.id}/${path.id}: ${expectationProblem}`);
    const outline = outlineOf(trace);
    if (options.compare !== false) assertOutline(outlineLabel, expectedOutline, outline);
    // The default selection keeps an inline expectation in the scenario file as well; when the
    // committed outline file is the reference, both must still agree with the run.
    if (options.compare !== false && options.expectedOutline && !alternative)
      assertOutline(`${outlineLabel} (scenario)`, path.outline, outline);
    const diff = expectedOutline?.length ? outlineDifference(expectedOutline, outline) : undefined;
    const firstDifference =
      path.kind === "main"
        ? (withheldDecision ??
          (witness && (endsWithoutRelease(witness.outcome) || witness.outcome === "ask-more")
            ? witnessed
            : undefined) ??
          decisions.find((e) => !["pass", "admit", "go"].includes(e.outcome ?? "")))
        : comparison?.judged;
    const guardFailure = comparison?.failure;
    const noDivergence = !proofVariant && !!mainRun && comparison?.diverges === false;
    const judged =
      guardFailure ??
      firstDifference ??
      decisions.findLast((e) => !judgedAgent || e.agent === judgedAgent);
    const proofCheck =
      world.requiredMethods.length && judged?.reason === undefined && judged?.gateRun !== undefined
        ? trace.events.findLast(
            (e) =>
              e.seq < judged.seq &&
              e.kind === "check" &&
              e.agent === judged.agent &&
              e.part === judged.part &&
              e.gateRun === judged.gateRun &&
              e.reason,
          )
        : undefined;
    const judgedReason = judged?.reason ?? proofCheck?.reason;
    const check =
      judged?.check ??
      (witnessed && judged?.seq === witnessed.seq ? witness?.check : proofCheck?.check);
    const actual =
      !guardFailure && !firstDifference && witness && witnessed
        ? {
            outcome: witness.outcome,
            reason: witness.reason,
            ...(witness.check ? { check: witness.check } : {}),
          }
        : judged?.outcome && (guardFailure || judgedReason)
          ? {
              outcome: judged.outcome,
              ...(judgedReason ? { reason: judgedReason } : {}),
              ...(check ? { check } : {}),
            }
          : undefined;
    const setup = comparison?.setup.map(manifestDecision);
    const notReached = comparison?.notReached?.map(manifestDecision);
    const denial = comparison?.denial;
    const consequences = firstDifference
      ? [
          ...(denial ? [denial] : []),
          ...decisions.filter(
            (e) =>
              e.seq > firstDifference.seq &&
              e.seq !== denial?.seq &&
              (!judgedAgent || e.agent === judgedAgent),
          ),
        ].map(manifestDecision)
      : [];
    results.push({
      path: path.id,
      pathKind: path.kind,
      ...("what" in path ? { what: path.what } : {}),
      ...(alternative ? { configuration: alternative.id } : {}),
      ...(tracked.usedTestDouble() ? { usedTestDouble: true } : {}),
      trace,
      actual,
      expected,
      consequences,
      ...(notReached?.length ? { notReached } : {}),
      ...(setup?.length ? { setup } : {}),
      ...(guardFailure
        ? { note: "changed before the judged decision" }
        : noDivergence
          ? { note: "branch does not diverge from the main path" }
          : expectationProblem
            ? { note: expectationProblem }
            : {}),
      disagrees:
        !!guardFailure ||
        !!expectationProblem ||
        noDivergence ||
        (!!expected &&
          (comparisonOutcome(actual?.outcome) !== comparisonOutcome(expected.outcome) ||
            actual?.reason !== expected.reason)),
      matches: !!expectedOutline?.length && !diff,
      ...(diff ? { difference: diff } : {}),
      ...(options.collectRecords ? { records: run.records } : {}),
    });
  }
  const events = results.flatMap((result) => result.trace?.events ?? []);
  if (events.length)
    for (const check of exercisedStress) {
      if (!events.some((event) => event.check === check))
        throw new Error(`${scenario.id}: stress check ${check} was not exercised`);
    }
  return results;
}

// Each scenario path has its own fictional world, including any reused holder identity.
let datasetRun = Promise.resolve();
function withDatasetHolders<T>(
  scenario: Scenario,
  run: (holderStates: Map<string, DatasetHolderState>) => Promise<T>,
): Promise<T> {
  const holderStates = new Map<string, DatasetHolderState>();
  if (!scenario.datasets.length) return run(holderStates);
  const result = datasetRun
    .then(() => run(holderStates))
    .finally(() => {
      for (const state of holderStates.values()) state.close();
    });
  datasetRun = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function runPath(
  profile: DomainProfile,
  scenario: Scenario,
  path: string,
  commit: string,
  verifiers: VerifierRegistry,
  holderStates: Map<string, DatasetHolderState>,
  options: {
    proofCache?: ProofCache;
    generateProofs?: boolean;
    linked?: boolean;
    directHttpListen?: boolean;
    alternative?: Scenario["configurations"][number];
    onlyUnder?: string;
    pathKind: PathResult["pathKind"];
    profileChanges?: readonly JsonObject[];
    beforeSolidStep?: (fixture: SolidStepFixture) => void | Promise<void>;
    judgedAgent?: string;
    collectEffects?: boolean;
  },
): Promise<ComparisonRun & { trace: TraceFile; records: PathResult["records"] }> {
  // Brief 32: the faulty-gate stand-in runs only on a branch under accountability-vendor-fault
  // while that configuration is active.
  if (
    scenario.gateFault &&
    (options.pathKind !== "branch" ||
      options.onlyUnder !== VENDOR_FAULT_CONFIGURATION ||
      options.alternative?.id !== VENDOR_FAULT_CONFIGURATION)
  )
    throw new Error(
      `${scenario.id}/${path}: the faulty-gate stand-in runs only on a branch under ${VENDOR_FAULT_CONFIGURATION}`,
    );
  const registry = scenarioRegistry();
  const local =
    scenario.suites.meaning === "registry-lookup"
      ? CONFIG_MAPPING
      : scenario.suites.transport === "email"
        ? CONFIG_EMAIL
        : scenario.suites["data-access"] === "by-query"
          ? CONFIG_QUERY
          : scenario.suites.commitments === "agreement-credential"
            ? CONFIG_AGREEMENT
            : scenario.suites.accountability === "regulator-claim"
              ? CONFIG_FORUM
              : scenario.suites.authenticity === "selective-disclosure"
                ? CONFIG_SELECTIVE_LOCAL
                : scenario.suites.authority === "mandate-credential"
                  ? CONFIG_ORGANIZATIONS
                  : scenario.suites["data-access"] === "by-reference-local-holder"
                    ? CONFIG_REFERENCE_LOCAL
                    : scenario.suites.meaning === "plain-language-upgrade"
                      ? CONFIG_PLAIN_LANGUAGE
                      : scenario.suites.settlement === "rdf-order"
                        ? CONFIG_PAYMENT
                        : scenario.suites.reliance === "corroboration"
                          ? CONFIG_CORROBORATION
                          : scenario.suites.trust === "pinned-list"
                            ? CONFIG_PINNED_LIST
                            : undefined;
  const configuration = options.alternative
    ? matrixConfiguration(
        options.alternative,
        registry,
        matrixPrerequisite(scenario, options.alternative),
      )
    : local
      ? {
          id: `${scenario.id}-local`,
          pilotConfiguration: local,
          layers: { ...BASELINE.layers, ...scenario.suites },
        }
      : BASELINE;
  if (local && !options.alternative) registry.configure(configuration);
  let clock = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(clock);
  const ids = idSource(`engine-${scenario.id}-${path}`);
  const standaloneRefusals = new Map<number, RefusedStatement>();
  const withheldStatements = new Map<number, RefusedStatement>();
  const admissions = new Map<number, Extract<TraceObservation, { kind: "admitted-statements" }>>();
  const payloads = new Map<number, unknown>();
  const releaseSupport = new Map<number, readonly string[]>();
  const recorder = new TraceRecorder((seq, observation) => {
    if (observation.kind === "payload") {
      if (standaloneRefusals.size) {
        payloads.set(seq, observation.value);
        if (observation.support) releaseSupport.set(seq, observation.support);
      }
      return;
    }
    if (observation.kind === "admitted-statements") {
      admissions.set(seq, observation);
      return;
    }
    const { evidence } = observation;
    let statement = observation.claim as JsonObject | undefined;
    // A failed signature may leave only the original carriage to inspect.
    if (!statement) {
      try {
        statement = unverifiedEvidenceClaim(evidence);
      } catch {
        return; // The blanket check applies to an unidentifiable refusal.
      }
    }
    if (typeof statement.id === "string")
      (observation.kind === "withheld-statement" ? withheldStatements : standaloneRefusals).set(
        seq,
        {
          id: statement.id,
          claimDigest: digestOf(statement),
          wireDigest: digestBytes(evidence.value),
          wire: evidence.value,
          statement,
        },
      );
  }, options.linked);
  const cast = new Cast(now, {
    keys: async (id) => ({
      owner: await testKey(`engine/${id}/owner`),
      actor: await testKey(`engine/${id}/actor`),
    }),
    ids,
  });
  const parties = new Map(scenario.parties.map((p) => [p.id, p]));
  const agents = scenario.parties.filter((p) => p.runs === "agent");
  const runtimes = new Map<string, AgentRuntime>();
  await using directHttp =
    configuration.id === TRANSPORT_DIRECT_HTTP_LIVE ? new ScenarioDirectHttp() : undefined;
  for (const party of agents) {
    const principal = required(parties.get(required(party.actsFor)));
    const mandate = scenario.mandates.find((m) => m.agent === party.id);
    if (!mandate) throw new Error(`missing mandate for ${party.id}`);
    await cast.add(
      {
        name: party.id,
        actor: required(party.actor),
        party: principal.identity,
        ...(party.operator ? { operator: party.operator } : {}),
      },
      mandateOf(
        scenario.id,
        mandate.autonomous as unknown as OdrlRule[],
        mandate.withApproval as unknown as OdrlRule[],
        mandate.prohibitions as unknown as OdrlRule[],
        mandate.standingRules as unknown as import("../mechanisms/mandate.js").StandingRule[],
        mandate.duties ?? [],
      ),
      party.representationOperations ?? profile.operations.map((o) => o.id),
      {
        ownerKey: [...cast.agents.values()].find((a) => a.identity.party === principal.identity)
          ?.ownerKey,
      },
    );
    if (directHttp) {
      await directHttp.host(
        party.id,
        () => required(runtimes.get(party.id)),
        options.directHttpListen ?? false,
      );
      const agent = cast.get(party.id);
      cast.agents.set(party.id, {
        ...agent,
        card: {
          ...agent.card,
          endpoints: [...agent.card.endpoints, required(directHttp.endpoint(party.id))],
        },
      });
    }
  }
  for (const [a, b] of scenario.trust.introductions) {
    if (!cast.agents.has(a) || !cast.agents.has(b)) throw new Error("introductions require agents");
    cast.introduce(a, b);
  }
  for (const [a, b] of scenario.trust.pins) cast.pin(a, b);
  const sourceKeys = new Map<string, Awaited<ReturnType<typeof testKey>>>();
  for (const party of scenario.parties.filter((p) => p.runs === "issuer-only")) {
    const representative = agents.find((a) => a.actsFor === party.id);
    const key = representative
      ? cast.get(representative.id).ownerKey
      : await testKey(`engine/${party.id}/issuer`);
    sourceKeys.set(party.id, key);
    for (const agent of agents)
      if (!required(cast.trust.get(agent.id)).keys.some((k) => k.kid === key.kid))
        cast.pinIssuer(agent.id, party.identity, key);
  }
  const keyChanges = new Map<
    string,
    { at: string; until: string; lost: boolean; next: SigningKey }
  >();
  for (const { party, at, until, lost } of scenario.trust.keyChanges ?? []) {
    if (!sourceKeys.has(party) || agents.some((a) => a.actsFor === party) || keyChanges.has(party))
      throw new Error("A key change needs one source that no agent acts for");
    const next = await testKey(`engine/${party}/issuer/next`);
    keyChanges.set(party, { at, until, lost: lost === true, next });
  }
  // The source signs with the key it holds when it issues the statement.
  const sourceKeyAt = (party: string, issuedAt: unknown): SigningKey => {
    const change = keyChanges.get(party);
    return change && typeof issuedAt === "string" && !instantBefore(issuedAt, change.at)
      ? change.next
      : required(sourceKeys.get(party));
  };
  let mandateLists: MandateStatusLists | undefined;
  let agreementStatus: MandateStatusLists | undefined;
  if (configuration.id === "commitments-agreement-credential") {
    const valuer = cast.get("valuer-agent");
    agreementStatus = new MandateStatusLists(valuer.identity.party, valuer.ownerKey, () =>
      now().toISOString(),
    );
    await agreementStatus.setup();
  }
  if (
    configuration.id === "authority-mandate-credential" ||
    (configuration.layers.authority === BASELINE.layers.authority &&
      scenario.mandateStatusFault?.purpose === "revocation")
  ) {
    const sam = cast.get("sam-agent");
    mandateLists = new MandateStatusLists(sam.identity.party, sam.ownerKey, () =>
      now().toISOString(),
    );
    await mandateLists.setup();
    const payload = mandateSchema.parse(decodeCompactPayload(sam.mandateJws)) as OwnerMandate;
    const mandateJws = await signMandate(sam.ownerKey, {
      ...payload,
      actorKid: sam.actorKey.kid,
      credentialStatus: mandateLists.entries,
    });
    const rep = representationSchema.parse(decodeCompactPayload(sam.representationJws));
    cast.agents.set("sam-agent", {
      ...sam,
      mandateJws,
      representationJws: await signStatement(sam.ownerKey, TYP.representation, {
        ...rep,
        mandate: mandateJws,
      }),
    });
  }
  let statusPlaces: MandateStatusPlaces | undefined;
  if (scenario.mandateStatusAnswers) {
    statusPlaces = new MandateStatusPlaces(cast, now);
    await statusPlaces.install(scenario.mandateStatusAnswers);
  }
  let authorizationServer: FictionalAuthorizationServer | undefined;
  let authorizationGrant: string | undefined;
  if (configuration.id === "authority-authorization-server") {
    const server = required(parties.get("authorization-server")),
      sam = cast.get("sam-agent");
    authorizationServer = new FictionalAuthorizationServer(
      server.identity,
      required(sourceKeys.get(server.id)),
      () => now().toISOString(),
    );
    const m = mandateSchema.parse(decodeCompactPayload(sam.mandateJws)) as OwnerMandate;
    const consent = await signStatement(sam.ownerKey, "awp-grant-consent+jws", {
      issuer: sam.identity.party,
      actor: sam.identity.actor,
      kid: sam.actorKey.kid,
      mandateDigest: digestOf(m),
      validUntil: m.validUntil,
    });
    const approvalTrust = await TrustStore.load(required(cast.trust.get("sam-agent")));
    const audiences = [
      ...new Set([sam.identity.actor, ...[...cast.agents.values()].map((p) => p.identity.party)]),
    ];
    authorizationGrant = await authorizationServer.issue(
      m,
      sam.actorKey.kid,
      audiences,
      consent,
      approvalTrust,
    );
    const presented =
      scenario.authorityFault === "token-as-the-person"
        ? await authorizationServer.issue(
            m,
            sam.actorKey.kid,
            audiences,
            consent,
            approvalTrust,
            true,
          )
        : authorizationGrant;
    const rep = representationSchema.parse(decodeCompactPayload(sam.representationJws));
    cast.agents.set("sam-agent", {
      ...sam,
      representationJws: await signStatement(sam.ownerKey, TYP.representation, {
        ...rep,
        authorityGrant: presented,
      }),
    });
  }
  let agentRegistry: FictionalAgentRegistry | undefined;
  if (configuration.id === "authority-agent-registry") {
    const service = required(parties.get("agent-registry")),
      sam = cast.get("sam-agent");
    agentRegistry = new FictionalAgentRegistry(
      service.identity,
      required(sourceKeys.get(service.id)),
      () => now().toISOString(),
    );
    const m = mandateSchema.parse(decodeCompactPayload(sam.mandateJws));
    const operations = [
      ...new Set(
        [...(m.autonomous.permissions ?? []), ...(m.withApproval.permissions ?? [])].flatMap((r) =>
          r.target && profile.operations.some((op) => op.id === r.target) ? [r.target] : [],
        ),
      ),
    ];
    agentRegistry.register({
      actor: sam.identity.actor,
      principal: sam.identity.party,
      actorKid: sam.actorKey.kid,
      status: "active",
      operations:
        scenario.authorityFault === "registered-for-something-else"
          ? ["https://w3id.org/jeswr/awp#op/mortgage-product-search"]
          : operations,
    });
  }
  const signed: Record<
    string,
    {
      jws: string;
      format?: string;
      wireDigest: string;
      statement: JsonObject;
      evidence: EvidenceItem;
    }
  > = {};
  const negotiated =
    configuration.layers.meaning === "negotiated" ? scenario.negotiatedMeaning : undefined;
  const publicPart = (key: SigningKey) => ({
    kid: key.kid,
    alg: key.alg,
    publicJwk: key.publicJwk,
  });
  const deliberation = negotiated
    ? new FictionalDeliberationPlatform(
        required(parties.get(negotiated.platform)).identity,
        required(sourceKeys.get(negotiated.platform)),
        {
          identity: cast.get(negotiated.proposer).identity.actor,
          key: publicPart(cast.get(negotiated.proposer).actorKey),
        },
        Object.fromEntries(
          [negotiated.proposer, negotiated.peer].map((id) => [
            cast.get(id).identity.party!,
            publicPart(cast.get(id).ownerKey),
          ]),
        ),
        {
          identity: cast.get(negotiated.peer).identity.actor,
          key: publicPart(cast.get(negotiated.peer).actorKey),
        },
        negotiated,
        recorder.sink(negotiated.platform),
      )
    : undefined;
  for (const statement of scenario.statements) {
    const issuer = required(parties.get(statement.issuer));
    const key = cast.agents.has(issuer.id)
      ? cast.get(issuer.id).ownerKey
      : sourceKeyAt(issuer.id, statement.value.issuedAt);
    const issuerIdentity = issuer.actsFor
      ? required(parties.get(issuer.actsFor)).identity
      : issuer.identity;
    const payload: JsonObject = {
      ...(statement.value as JsonObject),
      ...(typeof statement.value.subjectKeyOf === "string"
        ? { subjectKey: required(sourceKeys.get(statement.value.subjectKeyOf)).kid }
        : {}),
      id: statement.identifier ?? `urn:scenario:${scenario.id}:${statement.id}`,
      issuer: issuerIdentity,
      ...(statement.subject ? { subject: statement.subject } : {}),
      claimType: statement.kind,
      method: statement.method,
      ...(statement.asOf ? { asOf: statement.asOf } : {}),
      ...(statement.terms ? { terms: statement.terms as JsonObject } : {}),
    };
    if (typeof statement.value.actorKeyOf === "string")
      payload.subjectKey = cast.get(statement.value.actorKeyOf).actorKey.kid;
    delete payload.actorKeyOf;
    delete payload.subjectKeyOf;
    const isOrigin =
      configuration.id === "authenticity-origin-hosted" &&
      scenario.originHosted?.records.some((record) => record.statement === statement.id);
    const jws = isOrigin ? "" : await signClaim(key, payload);
    signed[statement.id] = {
      jws,
      wireDigest: digestBytes(jws),
      statement: payload,
      evidence: { role: "credential", format: "jws-compact", value: jws },
    };
    for (const agent of agents) {
      // Local scenario setup is the reviewed pinning step, never a key supplied by a packet.
      if (!required(cast.trust.get(agent.id)).keys.some((k) => k.kid === key.kid))
        cast.pinIssuer(agent.id, issuerIdentity, key);
    }
  }
  for (const [party, change] of keyChanges) {
    const old = required(sourceKeys.get(party));
    for (const agent of agents) {
      cast.pinIssuer(agent.id, required(parties.get(party)).identity, change.next);
      const trust = required(cast.trust.get(agent.id));
      cast.trust.set(agent.id, {
        ...trust,
        keys: trust.keys.map((key) =>
          key.kid === old.kid
            ? { ...key, validUntil: change.at }
            : key.kid === change.next.kid
              ? { ...key, validFrom: change.at, validUntil: change.until }
              : key,
        ),
        ...(change.lost
          ? { blockedKeys: [...(trust.blockedKeys ?? []), { kid: old.kid, from: change.at }] }
          : {}),
      });
    }
  }
  for (const agent of agents)
    for (const rule of scenario.trust.sources[agent.id] ?? []) cast.rule(agent.id, rule);
  const proofIssuerKeys: NonNullable<GateContext["proofIssuerKeys"]>[number][] = [];
  const proofCredentials: (NonNullable<GateContext["proofCredentials"]>[number] & {
    holder?: string;
  })[] = [];
  const queryFixtures: {
    credential: JsonObject;
    subject: string;
    source: NonNullable<GateContext["proofIssuerKeys"]>[number];
  }[] = [];
  const resultFixtures = new Map<
    string,
    {
      issuer: string;
      issuerId: string;
      publicKey: string;
      status: { status_list: string; version: number; bits: number[] };
    }
  >();
  for (const spec of scenario.proofCredentials) {
    const system = verifiers.proofSystems.get(spec.method);
    if (!system || !scenario.requiredMethods.includes(spec.method)) continue;
    const issuer = required(parties.get(spec.issuer));
    const keys = await system.issuerKeygen(
      new TextEncoder().encode(`engine/${issuer.identity}/${spec.method}`),
    );
    const statements = spec.statements.map((id) => required(signed[id]).statement);
    const credential = await system.issue({
      issuerKey: keys.secretKey,
      subject: spec.subject,
      claims: { statements },
      ...(spec.status ? { status: spec.status } : {}),
    });
    if (system.method === SPARQ_ZK_QUERY.method && system.kind === "real") {
      if (statements.some((statement) => statement.issuer !== issuer.identity))
        throw new Error("Query fixture statements must come from the credential issuer");
      queryFixtures.push({
        credential,
        subject: spec.subject,
        source: {
          issuer: issuer.identity,
          key: keys.publicKey,
          claimTypes: [...new Set(statements.map((statement) => String(statement.claimType)))],
        },
      });
    }
    if (system.method === SPARQ_ZK_RESULT.method && system.kind === "real") {
      const ref = legacyStatusRef.parse(spec.status);
      if (ref.index >= 2 ** 20)
        throw new Error("Result fixture status index exceeds member bounds");
      const fixture = resultFixtures.get(ref.list) ?? {
        issuer: issuer.identity,
        issuerId: issuer.id,
        publicKey: resultPublicKey.parse(keys.publicKey).publicKey,
        status: { status_list: ref.list, version: ref.version, bits: [] },
      };
      if (fixture.issuer !== issuer.identity || fixture.status.version !== ref.version)
        throw new Error("Conflicting result fixture status list");
      const offset = Math.floor(ref.index / 8);
      while (fixture.status.bits.length <= offset) fixture.status.bits.push(255);
      if (ref.active)
        fixture.status.bits[offset] =
          required(fixture.status.bits[offset]) & ~(1 << (ref.index % 8));
      resultFixtures.set(ref.list, fixture);
    }
    const knownKey = proofIssuerKeys.find(
      (k) => k.issuer === issuer.identity && digestOf(k.key) === digestOf(keys.publicKey),
    );
    if (knownKey)
      knownKey.claimTypes = [
        ...new Set([...knownKey.claimTypes, ...statements.map((s) => String(s.claimType))]),
      ];
    else
      proofIssuerKeys.push({
        issuer: issuer.identity,
        key: keys.publicKey,
        claimTypes: statements.map((s) => String(s.claimType)),
      });
    for (const statement of statements)
      proofCredentials.push({
        credential,
        statement: String(statement.id),
        digest: digestOf(statement),
        ...(system.method === SPARQ_ZK_RESULT.method && system.kind === "real"
          ? { holder: spec.subject }
          : {}),
      });
  }
  const queryPresentationSalts = new Map<string, string>();
  const queryProofPolicies: NonNullable<GateContext["queryProofPolicies"]>[number][] = [];
  const querySystem = verifiers.proofSystems.get(SPARQ_ZK_QUERY.method);
  if (querySystem instanceof SparqZkQuery && scenario.queryProofOptions) {
    for (const step of scenario.script) {
      if (step.type !== "proof-request") continue;
      const options = scenario.queryProofOptions[step.rule];
      const rule = profile.rules.find((rule) => rule.id === step.rule);
      if (!options || !rule || !("template" in rule)) continue;
      const scope = digestOf([rule.id, step.subject]);
      if (queryPresentationSalts.has(scope)) continue;
      const kinds = ruleInputs(rule);
      const sources = rule.inputsFrom.map((source) => profile.sources[source] ?? source);
      const fixtures = queryFixtures.filter(
        ({ subject, source }) =>
          subject === step.subject &&
          sources.includes(source.issuer) &&
          source.claimTypes.some((kind) => kinds.includes(kind)),
      );
      const coverage = fixtures.map(({ source }) => ({
        ...source,
        claimTypes: source.claimTypes.filter((kind) => kinds.includes(kind)),
      }));
      const trustMembers = [
        ...new Map(
          coverage.map(({ issuer, key }) => [
            digestOf([issuer, key]),
            {
              issuer,
              verificationMethod: queryVerificationMethod(issuer),
              ...resultPublicKey.parse(key),
            },
          ]),
        ).values(),
      ];
      const trustedIssuers = [...new Set(trustMembers.map(({ publicKey }) => publicKey))];
      // Fixture-only salt, held outside the signed request and proof record.
      const salt = digestOf(["query fixture salt", scenario.id, path, scope]).slice(
        "sha-256:".length,
      );
      const credentialByDigest = new Map(
        fixtures.map(({ credential }) => [digestOf(credential), credential]),
      );
      const credentials = [...credentialByDigest.keys()]
        .sort()
        .map((digest) => required(credentialByDigest.get(digest)));
      const inputCommitment = querySystem.fixtureInputCommitment({
        query: queryFor(rule),
        policy: { ...options, trustMembers, trustedIssuers },
        nonce: scope,
        credentials,
        presentationSaltHex: salt,
      });
      queryProofPolicies.push({
        rule: rule.id,
        subject: step.subject,
        policy: { ...options, inputCommitment },
        coverage,
      });
      queryPresentationSalts.set(scope, salt);
    }
  }
  const resultBindings = new Map<string, { jws: string }[]>();
  for (const issuer of new Set([...resultFixtures.values()].map((fixture) => fixture.issuer))) {
    const fixtures = [...resultFixtures.values()].filter((fixture) => fixture.issuer === issuer);
    const keyFixture = required(fixtures[0]);
    const key = required(sourceKeys.get(keyFixture.issuerId));
    const issue = (claimType: string, id: string, value: JsonObject) =>
      signClaim(key, {
        id: scopedUrn("proof-metadata", id, claimType.replace(".", "-")),
        issuer,
        subject: issuer,
        claimType,
        method: "recorded-by-authority",
        asOf: now().toISOString(),
        value: { method: SPARQ_ZK_RESULT.method, ...value },
      });
    const statements = await Promise.all([
      issue("proof.issuer-key", issuer, {
        publicKey: keyFixture.publicKey,
        verificationMethod: resultVerificationMethod(issuer),
        statusLists: fixtures.map(({ status }) => status.status_list),
      }),
      ...fixtures.map(({ status }) => issue("proof.status", status.status_list, status)),
    ]);
    resultBindings.set(
      issuer,
      statements.map((jws) => ({ jws })),
    );
    for (const agent of agents) {
      if (!(scenario.trust.sources[agent.id] ?? []).some((rule) => rule.source === issuer))
        continue;
      cast.rule(agent.id, {
        id: scopedUrn("proof-metadata", issuer, "fixture-authority"),
        version: "1",
        source: issuer,
        subjects: [issuer],
        claimTypes: ["proof.issuer-key", "proof.status"],
      });
    }
  }
  const proofDatasets = profile.acceptedProofs
    .filter((a) => a.binds.includes("complete"))
    .map((a) => {
      const credentialDigests = [
        ...new Set(proofCredentials.map((c) => digestOf(c.credential))),
      ].sort();
      return {
        format: "engine-credential-digests/1" as const,
        rule: a.rule,
        credentialDigests,
        commitment: digestOf({ rule: a.rule, credentialDigests }),
      };
    });
  const proofStatusPolicy: JsonObject = {
    snapshots: scenario.proofCredentials
      .filter((c) => c.status)
      .map((c) => ({
        issuer: required(parties.get(c.issuer)).identity,
        status: c.status as JsonObject,
      })),
    ...(resultFixtures.size
      ? {
          resultSnapshots: [...resultFixtures.values()].map(({ issuer, status }) => ({
            issuer,
            snapshot: status,
          })),
        }
      : {}),
  };
  for (const credential of scenario.selectiveCredentials) {
    const issuer = required(parties.get(credential.issuer));
    const first = required(signed[required(credential.statements[0])]).statement;
    const statements = credential.statements.map((id) => required(signed[id]).statement);
    const issued = await issueSelectiveCredential(
      required(sourceKeys.get(issuer.id)),
      {
        id: `urn:selective:${scenario.id}:${credential.id}`,
        issuer: issuer.identity,
        subject: credential.subject,
        method: String(first.method),
        asOf: String(first.asOf),
      },
      statements.map((s) => ({
        id: String(s.id),
        claimType: String(s.claimType),
        value: required(s.value),
        ...(s.terms ? { terms: s.terms } : {}),
      })),
      statements.map((s) => digestOf({ fixtureSalt: scenario.id, claim: s.id })),
    );
    for (const id of credential.statements) {
      const evidence = required(
        presentSelective(issued, [String(required(signed[id]).statement.id)])[0],
      );
      signed[id] = {
        jws: evidence.value,
        format: evidence.format,
        wireDigest: digestBytes(evidence.value),
        statement: unverifiedEvidenceClaim(evidence),
        evidence,
      };
    }
  }
  const indexSettings =
    configuration.layers.trust === "trusted-index" ? scenario.trustedIndex : undefined;
  const indexLog = indexSettings
    ? await buildIndexLog({
        key: required(sourceKeys.get(indexSettings.index)),
        source: required(parties.get(indexSettings.index)).identity,
        records: indexSettings.records.map((id) => required(signed[id]).jws),
        sources: indexSettings.records.map((id) => String(required(signed[id]).statement.issuer)),
        register: indexSettings.register,
        at: now().toISOString(),
        fork: indexSettings.fork,
      })
    : undefined;
  const federationSettings =
    configuration.layers.trust === "federation" ? scenario.federation : undefined;
  const federationPresentation = federationSettings
    ? await presentFederation({
        anchor: {
          id: required(parties.get(federationSettings.anchor)).identity,
          key: required(sourceKeys.get(federationSettings.anchor)),
        },
        superior: {
          id: required(parties.get(federationSettings.superior)).identity,
          key: required(sourceKeys.get(federationSettings.superior)),
        },
        subject: {
          id: required(parties.get(federationSettings.subject)).identity,
          key: required(sourceKeys.get(federationSettings.subject)),
          actorKey: cast.get(
            required(agents.find((a) => a.actsFor === federationSettings.subject)).id,
          ).actorKey,
        },
        purpose: federationSettings.purpose,
        claimTypes: federationSettings.claimTypes,
        at: now().toISOString(),
        expired: federationSettings.expired,
        businessOnly: federationSettings.businessOnly,
      })
    : undefined;
  const acceptedRootKeys: PublicKeyRecord[] = [];
  const acceptsRoot = (agent: string) =>
    federationSettings?.reader === agent &&
    scenario.script.some(
      (step) =>
        step.type === "effect" && step.agent === agent && step.adapter === ACCEPT_ROOT_ADAPTER,
    );
  const reputationSettings =
    configuration.layers.trust === "reputation" ? scenario.reputation : undefined;
  const ratingEvidence = reputationSettings
    ? await Promise.all(
        reputationSettings.ratings.map((rating) =>
          issueAgentRating(required(sourceKeys.get(reputationSettings.service)), {
            id: ratingId(scenario, rating),
            service: required(parties.get(reputationSettings.service)).identity,
            party: required(parties.get(rating.party)).identity,
            actor: cast.get(rating.agent).identity.actor,
            kid: cast.get(rating.agent).actorKey.kid,
            score: rating.score,
            at: now().toISOString(),
          }),
        ),
      )
    : [];
  const originSettings =
    configuration.id === "authenticity-origin-hosted" ? scenario.originHosted : undefined;
  const originDirectory = originSettings
    ? new FictionalOriginDirectory(
        {
          identity: required(parties.get(originSettings.register)).identity,
          key: required(sourceKeys.get(originSettings.register)),
        },
        now().toISOString(),
      )
    : undefined;
  if (originSettings && originDirectory)
    for (const entry of originSettings.records) {
      const record = required(signed[entry.statement]);
      await originDirectory.publish(entry.address, record.statement);
      const locator = originDirectory.locator(
        String(record.statement.id),
        originSettings.pointerFault,
      );
      signed[entry.statement] = {
        ...record,
        jws: locator,
        format: "origin-hosted",
        wireDigest: digestBytes(locator),
        evidence: { role: "credential", format: "origin-hosted", value: locator },
      };
    }
  const documents: Record<string, string> = {};
  const documentPayload = (value: JsonObject): JsonObject => {
    const keys = Array.isArray(value.keys)
      ? value.keys.map((entry) => {
          const key = entry as JsonObject;
          const agent = typeof key.agent === "string" ? cast.get(key.agent) : undefined;
          const issuer = typeof key.issuer === "string" ? sourceKeys.get(key.issuer) : undefined;
          const signer = agent
            ? key.role === "actor"
              ? agent.actorKey
              : agent.ownerKey
            : required(issuer);
          return { kid: signer.kid, subject: required(key.subject), role: required(key.role) };
        })
      : undefined;
    return { ...value, ...(keys ? { keys } : {}) };
  };
  for (const doc of scenario.documents)
    documents[doc.id] = await signStatement(
      required(sourceKeys.get(doc.issuer)),
      doc.typ,
      documentPayload(doc.value),
    );
  for (const mapping of scenario.mappingTables) {
    let jws = await signStatement(
      required(sourceKeys.get(mapping.issuer)),
      "awp-code-mapping-table+jws",
      mapping.value,
    );
    if (mapping.tamper) jws = `${jws.slice(0, -4)}AAAA`;
    documents[mapping.value.id] = jws;
  }
  const resolver = new LocalDocumentResolver(documents);
  const organizationCredentials: Record<string, string> = {};
  for (const credential of scenario.organizationCredentials) {
    const agent = cast.get(credential.agent);
    const payload = {
      type: "OrganizationMandate",
      id: `urn:credential:${scenario.id}:${credential.agent}`,
      issuer: required(parties.get(credential.issuer)).identity,
      actor: agent.identity.actor,
      subjectKey: agent.actorKey.kid,
      entity: credential.entity,
      roles: credential.roles,
      actions: credential.actions,
      validFrom: credential.validFrom,
      validUntil: credential.validUntil,
      status: credential.status,
    };
    organizationCredentials[credential.agent] = await signStatement(
      required(sourceKeys.get(credential.issuer)),
      "awp-organization-mandate+jws",
      payload,
    );
  }
  const authorityLinks: Record<string, string> = {};
  for (const link of scenario.authorityLinks) {
    const subject = required(parties.get(link.subject));
    const agent = cast.agents.get(link.subject);
    const issuer = cast.agents.get(link.issuer);
    const key = issuer ? issuer.ownerKey : required(sourceKeys.get(link.issuer));
    authorityLinks[link.id] = await signStatement(key, "awp-mandate-link+jws", {
      ...link,
      type: "MandateLink",
      issuer: required(parties.get(link.issuer)).identity,
      subject: agent ? agent.identity.actor : subject.identity,
      subjectKey: agent ? agent.actorKey.kid : required(sourceKeys.get(link.subject)).kid,
    });
  }
  const capabilityTrust = async (identity: string, subjectPins: readonly string[] = []) =>
    TrustStore.load({
      version: 1,
      owner: identity,
      keys: [
        ...agents.map((a) => {
          const k = cast.get(a.id).actorKey;
          return {
            kid: k.kid,
            alg: k.alg,
            publicJwk: k.publicJwk,
            role: "actor" as const,
            subject: required(a.actor),
            party: required(parties.get(required(a.actsFor))).identity,
          };
        }),
        ...[...sourceKeys].map(([id, k]) => ({
          kid: k.kid,
          alg: k.alg,
          publicJwk: k.publicJwk,
          role:
            subjectPins.includes(id) || agents.some((a) => a.actsFor === id)
              ? ("party" as const)
              : ("issuer" as const),
          subject: required(parties.get(id)).identity,
        })),
      ],
      sourceAuthority: profile.claims.flatMap((c) =>
        c.sources.map((source) => ({
          id: `urn:authority:${scenario.id}:${digestOf({ source, kind: c.kind }).slice(8)}`,
          version: "1",
          source,
          claimTypes: [c.kind],
          subjects: "any" as const,
        })),
      ),
    });
  if (profile.codeMappings?.assurance === "attested") {
    for (const mapping of scenario.mappingTables)
      for (const original of Object.values(signed)) {
        if (original.statement.codeList !== mapping.value.fromList) continue;
        const identity = required(parties.get(mapping.issuer)).identity;
        const issued = await issueMappingAttestation(original.jws, {
          identity,
          key: required(sourceKeys.get(mapping.issuer)),
          policy: profile.codeMappings,
          trust: await capabilityTrust(identity),
          resolver,
          at: now().toISOString(),
          verifier: identity,
          record: () => {},
        });
        if (issued) documents[issued.ref] = issued.jws;
      }
  }
  const agreementServices = new Map<string, LocalAgreementCoordinator>();
  const capabilityAnswers: Record<string, unknown> = {};
  for (const declaration of scenario.agreements) {
    const identity = required(parties.get(declaration.service)).identity;
    agreementServices.set(
      declaration.service,
      new LocalAgreementCoordinator({
        identity,
        key: required(sourceKeys.get(declaration.service)),
        trust: await capabilityTrust(identity),
        store: new MemoryStateStore(),
        ledger: new MemoryLedger(),
        now: () => now().toISOString(),
        definition: declaration.definition,
        mandateActive: (actor) => {
          const a = agents.find((a) => a.actor === actor);
          const status = a ? runtimes.get(a.id)?.mandateStatus() : undefined;
          return !!status?.loaded && !status.revoked;
        },
        sink: (e) => recorder.sink(declaration.service).emit(e),
      }),
    );
  }
  const mailboxes = new Map(
    scenario.mailboxes.map((m) => [
      m.party,
      new ScriptedMailbox(m.address, new MemoryStateStore(), m.replies),
    ]),
  );
  const emailChallenges = new Map<string, string>();
  let fixtureEmailNonce: string | undefined;
  const datasets = new Map<string, Map<string, LocalDatasetHolder>>();
  for (const d of scenario.datasets) {
    const identity = required(parties.get(d.holder)).identity;
    const holderState =
      holderStates.get(identity) ?? new DatasetHolderState(identity, new MemoryStateStore());
    holderStates.set(identity, holderState);
    const services = datasets.get(d.holder) ?? new Map<string, LocalDatasetHolder>();
    datasets.set(d.holder, services);
    services.set(
      d.id,
      new LocalDatasetHolder({
        identity,
        key: required(sourceKeys.get(d.holder)),
        trust: await capabilityTrust(identity, d.subjectPins),
        holderState,
        ledger: new MemoryLedger(),
        dataset: d.id,
        inputSources: d.inputSources,
        rows: d.rows,
        ruleCatalogue: scenario.queryGrants
          .filter((grant) => parties.get(grant.holder)?.identity === identity)
          .flatMap((grant) => grant.value.protocol.map(({ rules }) => rules)),
        nonce: `fictional-public-fixture:${scenario.id}`,
        now: () => now().toISOString(),
        sink: (e) => recorder.sink(d.holder).emit(e),
      }),
    );
  }
  const subjectConsents = new Map<string, string>();
  for (const consent of scenario.subjectConsents ?? []) {
    subjectConsents.set(
      consent.id,
      await signStatement(required(sourceKeys.get(consent.signer)), TYP.subjectQueryConsent, {
        ...consent.value,
        type: "SubjectQueryConsent",
      }),
    );
  }
  const queryGrants: Record<string, string> = {};
  const queryDatasets = new Map<string, string>();
  for (const grant of scenario.queryGrants) {
    const value = grant.value;
    const reader = cast.get(value.reader);
    const common = {
      issuer: required(parties.get(grant.holder)).identity,
      reader: { actor: reader.identity.actor, party: reader.identity.party },
    };
    queryGrants[grant.id] =
      "consent" in value
        ? await required(datasets.get(grant.holder)?.get(value.dataset)).issueSubjectGrant({
            ...value,
            ...common,
            type: "SubjectQueryGrant",
            consent: required(subjectConsents.get(value.consent)),
          })
        : await signStatement(required(sourceKeys.get(grant.holder)), "awp-query-grant+jws", {
            ...value,
            type: "QueryGrant",
            ...common,
          });
    queryDatasets.set(required(queryGrants[grant.id]), value.dataset);
  }
  const datasetFor = (holder: string, grant?: string) => {
    const services = required(datasets.get(holder));
    const id = grant === undefined ? undefined : queryDatasets.get(grant);
    // Deliver a mismatched grant to the named holder, whose gate must refuse it.
    return required((id && services.get(id)) || services.values().next().value);
  };
  const singleUseRegisters: Record<string, LocalSingleUseRegister> = {};
  const escrowAcceptances: string[] = [];
  for (const declaration of scenario.singleUseRegisters) {
    const identity = required(parties.get(declaration.party)).identity;
    const acceptanceParties = new Set(declaration.acceptances.map((a) => a.party));
    const registerTrust = await TrustStore.load({
      version: 1,
      owner: identity,
      sourceAuthority: [],
      keys: [
        ...agents.map((a) => {
          const key = cast.get(a.id).actorKey;
          return {
            kid: key.kid,
            alg: key.alg,
            publicJwk: key.publicJwk,
            role: "actor",
            subject: a.actor,
            party: required(parties.get(required(a.actsFor))).identity,
          };
        }),
        ...[...sourceKeys].map(([id, key]) => ({
          kid: key.kid,
          alg: key.alg,
          publicJwk: key.publicJwk,
          role: acceptanceParties.has(id) ? "party" : "issuer",
          subject: required(parties.get(id)).identity,
        })),
      ],
    });
    const items: SingleUseItem[] = declaration.items.map((i) => ({
      id: i.id,
      issuer: required(parties.get(i.issuer)).identity,
      state: i.state,
      redeemers: i.redeemers,
      purposes: i.purposes,
      ...(i.roleStatement
        ? {
            role: {
              jws: required(signed[i.roleStatement]).jws,
              source: required(i.roleSource),
              claimType: required(i.roleClaim),
            },
          }
        : {}),
      ...(i.escrow ? { escrow: i.escrow } : {}),
    }));
    singleUseRegisters[identity] = new LocalSingleUseRegister({
      identity,
      key: required(sourceKeys.get(declaration.party)),
      trust: registerTrust,
      store: new MemoryStateStore(),
      ledger: new MemoryLedger(),
      items,
      now: () => now().toISOString(),
      maxAgeSeconds: declaration.maxAgeSeconds,
      resolver,
      sink: (event) => recorder.sink(declaration.party).emit(event),
    });
    for (const acceptance of declaration.acceptances)
      escrowAcceptances.push(
        await signStatement(
          required(sourceKeys.get(acceptance.party)),
          "awp-escrow-acceptance+jws",
          {
            type: "EscrowAcceptance",
            issuer: required(parties.get(acceptance.party)).identity,
            item: acceptance.item,
            termsDigest: acceptance.termsDigest,
            issuedAt: now().toISOString(),
            validUntil: "2026-12-01T00:00:00.000Z",
          },
        ),
      );
  }
  let forum: LocalForum | undefined;
  /** Brief 31 §2.9: what each gateless host holds, by host party and effect key. */
  const hosted = new Map<string, Map<string, string[]>>();
  if (profile.forum) {
    const declaration = profile.forum;
    const identity = required(parties.get(declaration.party)).identity;
    const trust = await TrustStore.load({
      version: 1,
      owner: identity,
      sourceAuthority: [],
      keys: [
        ...agents.map((a) => {
          const key = cast.get(a.id).actorKey;
          return {
            kid: key.kid,
            alg: key.alg,
            publicJwk: key.publicJwk,
            role: "actor",
            subject: a.actor,
            party: required(parties.get(required(a.actsFor))).identity,
          };
        }),
        ...[...sourceKeys].map(([id, key]) => ({
          kid: key.kid,
          alg: key.alg,
          publicJwk: key.publicJwk,
          role: "issuer",
          subject: required(parties.get(id)).identity,
        })),
      ],
    });
    forum = new LocalForum({
      identity,
      key: required(sourceKeys.get(declaration.party)),
      trust,
      store: new MemoryStateStore(),
      ledger: new MemoryLedger(),
      now: () => now().toISOString(),
      responseSeconds: declaration.responseSeconds,
      observers: declaration.observers,
      ...(declaration.publication
        ? { publication: required(parties.get(declaration.publication)).identity }
        : {}),
      sink: (e) => recorder.sink(declaration.party).emit(e),
    });
  }
  const grants: Record<string, ResourceReference> = {};
  const holders = new Map<string, LocalResourceHolder>();
  for (const resource of scenario.resources) {
    const holder = required(parties.get(resource.holder));
    const key = required(sourceKeys.get(holder.id));
    const readerKeys = agents.map((a) => ({
      kid: cast.get(a.id).actorKey.kid,
      alg: cast.get(a.id).actorKey.alg,
      publicJwk: cast.get(a.id).actorKey.publicJwk,
      role: "actor" as const,
      subject: required(a.actor),
      party: required(parties.get(required(a.actsFor))).identity,
    }));
    const trust = await TrustStore.load({
      version: 1,
      owner: holder.identity,
      keys: [
        {
          kid: key.kid,
          alg: key.alg,
          publicJwk: key.publicJwk,
          role: "issuer",
          subject: holder.identity,
        },
        ...readerKeys,
      ],
      sourceAuthority: [],
    });
    const ledger = new MemoryLedger();
    const resources = Object.fromEntries(
      scenario.resources
        .filter((r) => r.holder === holder.id)
        .map((r) => [r.ref, r.statements.map((id) => required(signed[id]).statement)]),
    );
    holders.set(
      resource.ref,
      new LocalResourceHolder({
        identity: holder.identity,
        key,
        trust,
        resources,
        ...(resource.originals
          ? {
              originals: Object.fromEntries(
                resource.statements.map((id) => [
                  String(required(signed[id]).statement.id),
                  required(signed[id]).jws,
                ]),
              ),
            }
          : {}),
        ledger,
        now: () => now().toISOString(),
      }),
    );
  }
  for (const grant of scenario.grants) {
    const holder = required(parties.get(grant.holder));
    const reader = required(parties.get(grant.reader));
    const payload = {
      type: "ResourceGrant",
      id: `urn:grant:${scenario.id}:${grant.id}`,
      issuer: holder.identity,
      ref: grant.ref,
      reader: {
        actor: required(reader.actor),
        party: required(parties.get(required(reader.actsFor))).identity,
      },
      items: grant.statements.map((id) => ({
        id: String(required(signed[id]).statement.id),
        claimType: String(required(signed[id]).statement.claimType),
      })),
      purpose: grant.purpose,
      validUntil: grant.validUntil,
    };
    grants[grant.id] = {
      ref: grant.ref,
      claimTypes: [...new Set(payload.items.map((i) => i.claimType))],
      grant: await signStatement(
        required(sourceKeys.get(holder.id)),
        "awp-resource-grant+jws",
        payload,
      ),
    };
  }
  const stores = new Map(
    scenario.stores.map((s) => [s.id, new PurposeBoundStore(s.organization, s.roles, now)]),
  );
  const jointParties = new Map<string, JointParty>();
  const jointKeys = new Map<
    string,
    Awaited<ReturnType<import("../derive/verifiers.js").JointProtocol["generateKeys"]>>
  >();
  let jointFixed: FixedJointSession | undefined;
  let jointParams: import("../derive/verifiers.js").SessionParams | undefined;
  if (scenario.jointSession && scenario.requiredMethods.includes(scenario.jointSession.method)) {
    const spec = scenario.jointSession,
      protocol = required(verifiers.jointProtocols.get(spec.method));
    for (const id of [...spec.contributors, ...spec.computeOnly])
      jointKeys.set(
        id,
        await protocol.generateKeys(new TextEncoder().encode(`engine/${scenario.id}/${id}`)),
      );
    jointParams = {
      sessionId: `urn:session:${scenario.id}:${path}`,
      statistic: spec.statistic,
      minimumGroup: spec.minimumGroup,
      minimumContributors: spec.minimumContributors,
      ...(spec.threshold ? { threshold: spec.threshold } : {}),
      roster: await Promise.all(
        [...spec.contributors, ...spec.computeOnly].map(async (id) => ({
          party: cast.get(id).identity.party ?? cast.get(id).identity.actor,
          publicKeys: required(jointKeys.get(id)).publicKeys,
          ...(spec.computeOnly.includes(id) ? { computeOnly: true } : {}),
          ...(protocol.kind === "real"
            ? {
                keyBinding: await signClaim(cast.get(id).ownerKey, {
                  id: `urn:binding:${scenario.id}:${id}`,
                  issuer: cast.get(id).identity.party,
                  subject: cast.get(id).identity.party,
                  claimType: "joint.keys",
                  method: "recorded-by-authority",
                  asOf: now().toISOString(),
                  value: {
                    publicKeys: required(jointKeys.get(id)).publicKeys,
                    computeOnly: spec.computeOnly.includes(id),
                  },
                }),
              }
            : {}),
        })),
      ),
    };
  }
  const ledgers = new Map<string, MemoryLedger>();
  let solidStep = "";
  let mirrorFault = false;
  let webIdDirectory: FictionalWebIdDirectory | FictionalDidDirectory | undefined;
  if (configuration.layers.identity === "did") {
    const provider = required(parties.get("did-resolver")),
      register = required(parties.get("did-register"));
    webIdDirectory = new FictionalDidDirectory(
      { identity: provider.identity, key: required(sourceKeys.get(provider.id)) },
      { identity: register.identity, key: required(sourceKeys.get(register.id)) },
      [...cast.agents.values()].map((p) => ({
        actor: p.identity.actor,
        party: p.identity.party,
        actorKey: p.actorKey,
        partyKey: p.ownerKey,
      })),
      () => now().toISOString(),
      { from: now().toISOString(), until: new Date(clock + 60 * 86400000).toISOString() },
    );
    await webIdDirectory.setup();
  }
  if (configuration.layers.identity === "webid") {
    const provider = required(parties.get("solid-provider")),
      register = required(parties.get("webid-register"));
    webIdDirectory = new FictionalWebIdDirectory(
      { identity: provider.identity, key: required(sourceKeys.get(provider.id)) },
      { identity: register.identity, key: required(sourceKeys.get(register.id)) },
      ["sam-agent", "north-agent"].map((id) => {
        const party = cast.get(id);
        return {
          actor: party.identity.actor,
          party: required(party.identity.party),
          actorKey: party.actorKey,
          partyKey: party.ownerKey,
        };
      }),
      () => now().toISOString(),
      { from: now().toISOString(), until: new Date(clock + 60 * 86400000).toISOString() },
    );
    await webIdDirectory.setup();
  }
  let recordMirror: PodRecordMirror | undefined;
  if (configuration.layers.accountability === "pod-mirror") {
    const provider = required(parties.get("solid-provider"));
    const owner = cast.get("sam-agent");
    recordMirror = new PodRecordMirror(
      new FictionalSolidStorage(
        new URL(provider.identity).origin,
        provider.identity,
        required(sourceKeys.get(provider.id)),
        () => now().toISOString(),
      ),
      owner.identity.actor,
      required(owner.identity.party),
      owner.actorKey,
      owner.ownerKey,
      () => required(ledgers.get("sam-agent")),
    );
    await recordMirror.setup();
  }
  let accessPod: EvidencePod | undefined;
  if (configuration.layers["data-access"] === "by-reference-solid") {
    const provider = required(parties.get("solid-provider"));
    const owner = cast.get("sam-agent");
    const storage = new FictionalSolidStorage(
      new URL(provider.identity).origin,
      provider.identity,
      required(sourceKeys.get(provider.id)),
      () => now().toISOString(),
    );
    for (const agent of cast.agents.values()) {
      storage.introduce(agent.identity.actor, agent.actorKey);
      if (agent.identity.party) storage.introduce(agent.identity.party, agent.ownerKey);
    }
    accessPod = new EvidencePod(
      storage,
      required(owner.identity.party),
      owner.identity.actor,
      owner.actorKey,
    );
    await accessPod.setup();
  }
  const outputs: Record<string, unknown> = {};
  const approvalReferences = new Map<
    string,
    {
      agent: string;
      pending: ReturnType<AgentRuntime["pendingApprovals"]>[number];
      payment: ReturnType<AgentRuntime["paymentApprovalBinding"]>;
    }
  >();
  const queue: Array<{ from: string; out: OutboundMessage }> = [];
  const redeliverySources = new Set(
    scenario.script.flatMap((step) =>
      step.type === "receive" && step.redeliver ? [step.redeliver] : [],
    ),
  );
  const deliveries = new Map<string, { from: string; out: OutboundMessage; to: string }>();
  const openings = new Map<string, unknown>();
  const responses = new Map<string, { reply?: unknown; agreementPlan?: unknown }>();
  const partyName = (party: Scenario["parties"][number]) => profile.parties[party.id] ?? party.name;
  /** The name of the party an agent acts for. */
  const principalName = (agent: string) =>
    partyName(required(parties.get(required(parties.get(agent)?.actsFor))));
  const labels = new LabelIndex();
  for (const [iri, label] of Object.entries(profile.labels)) labels.add(iri, label);
  for (const operation of profile.operations) labels.add(operation.id, operation.label);
  for (const party of scenario.parties) {
    labels.add(party.identity, partyName(party));
    if (party.actor) labels.add(party.actor, partyName(party));
  }
  labels.add(`urn:scenario:${scenario.id}:task`, scenario.title);
  recorder.labels(labels, configuration.layers.meaning);
  const name = (iri: string | undefined) => {
    const party = scenario.parties.find((p) => p.identity === iri || p.actor === iri);
    return party ? partyName(party) : labels.name(iri);
  };
  const carriage = new ScenarioCarriage(
    scenario,
    configuration.layers.transport,
    (party) =>
      cast.agents.has(party) ? cast.get(party).actorKey : required(sourceKeys.get(party)),
    name,
    () => now().toISOString(),
    (party) => recorder.sink(parties.get(party)?.traceId ?? party),
  );
  const task = `urn:scenario:${scenario.id}:task`;
  const queryTasks = new Map<string, string>();
  const variables = (current?: HandlerContext) => ({
    steps: outputs,
    statements: Object.fromEntries(
      Object.entries(signed).map(([id, value]) => [
        id,
        { ...value, claimDigest: digestOf(value.statement) },
      ]),
    ),
    representations: Object.fromEntries(
      [...cast.agents].map(([id, agent]) => [id, agent.representationJws]),
    ),
    grants,
    grantDigests: Object.fromEntries(
      Object.entries(grants).map(([id, reference]) => [id, digestBytes(reference.grant)]),
    ),
    current,
    now: now().toISOString(),
  });
  const paymentLedgers = new Map(
    scenario.paymentProviders.map((provider) => {
      const ledger = new PaymentLedger();
      for (const account of provider.accounts) ledger.createAccount(account.id, account.balances);
      return [provider.agent, ledger] as const;
    }),
  );
  const settlement =
    configuration.layers.settlement === "rdf-order"
      ? selectedSettlement("rdf-order")
      : await liveSettlement({
          suite: configuration.layers.settlement,
          fault: scenario.settlementFault,
          cast,
          runtimes,
          ledger: required(paymentLedgers.get("payment-provider-agent")),
          now: () => now().toISOString(),
          recorder,
          configuration: configuration.pilotConfiguration,
        });
  recorder.settlement(settlement);
  const fixtureLimits = scenario.requiredMethods.length
    ? DERIVATION_LIMITS
    : profile.forum
      ? RECORD_LIMITS
      : undefined;
  for (const agent of agents) {
    const limits =
      agent.maxStepsPerTask === undefined
        ? fixtureLimits
        : { ...fixtureLimits, maxStepsPerTask: agent.maxStepsPerTask };
    cast.trust.set(agent.id, {
      ...required(cast.trust.get(agent.id)),
      controllers: scenario.trust.controllers,
    });
    const trust = await TrustStore.load(cast.trust.get(agent.id));
    const mandate = required(scenario.mandates.find((m) => m.agent === agent.id));
    const emailPins = profile.email
      ? await Promise.all(
          profile.email.pins.map((pin) =>
            signStatement(cast.get(agent.id).ownerKey, "awp-email-endpoint-pin+jws", {
              type: "EmailEndpointPin",
              issuer: cast.get(agent.id).identity.party,
              ...pin,
            }),
          ),
        )
      : [];
    const ownList = scenario.trust.ownLists[agent.id];
    const pinnedOnly = configuration.id === "trust-pinned-list";
    const gate: GateContext = {
      ...(accessPod
        ? {
            accessPod,
            ...(scenario.solid?.fault === "grant-wider-than-terms"
              ? {
                  referenceResource: () => accessPod!.folder,
                }
              : {}),
            ...(scenario.solid?.fault === "translation-grants-more"
              ? {
                  translateAccess: (rule) => ({ ...rule, modes: ["Read", "Write"] }),
                }
              : {}),
          }
        : {}),
      ...(agentRegistry
        ? {
            agentRegistry: {
              check: async (actor, principal, kid, operation, recheck) => {
                if (actor !== cast.get("sam-agent").identity.actor) return undefined;
                const accepted = gate.resolver?.resolveSource({
                  evaluator: cast.get(agent.id).identity.actor,
                  source: agentRegistry.identity,
                  claimType: "authority.registration",
                  subject: principal,
                  at: now().toISOString(),
                });
                const checked = await agentRegistry.check({
                  actor,
                  principal,
                  kid,
                  operation,
                  trust,
                  accepted: accepted?.outcome === "accepted",
                });
                if (!recheck)
                  recorder.sink(agent.traceId ?? agent.id).emit({
                    part: "inbound-gate",
                    kind: "record",
                    caption: checked.ok
                      ? "The accepted registry's current signed entry names Sam as principal, binds the agent key and covers this operation."
                      : "The current registry entry does not establish authority for this operation.",
                    ...(accepted ? resolutionTrace(accepted, gate) : {}),
                    ...(checked.ok
                      ? {
                          fact: {
                            id: checked.entry.id,
                            label: "Current signed agent registration",
                            source: agentRegistry.identity,
                            subject: principal,
                            claimType: "authority.registration",
                            value: {
                              entry: checked.entry,
                              credential: checked.credential,
                              digest: checked.digest,
                            },
                          },
                        }
                      : {}),
                  });
                return checked.ok ? undefined : checked.reason;
              },
            },
          }
        : {}),
      ...(authorizationServer && authorizationGrant
        ? {
            authorizationGrant: {
              outbound: () =>
                agent.id === "sam-agent" ? authorizationServer.current() : undefined,
              ...(agent.id === "sam-agent"
                ? {
                    load: (source: string) =>
                      authorizationServer.verify(authorizationGrant, {
                        trust,
                        actor: cast.get(agent.id).identity.actor,
                        party: cast.get(agent.id).identity.party,
                        kid: cast.get(agent.id).actorKey.kid,
                        audience: cast.get(agent.id).identity.actor,
                        accepted:
                          source === cast.get(agent.id).mandateJws &&
                          gate.resolver?.resolveSource({
                            evaluator: cast.get(agent.id).identity.actor,
                            source: authorizationServer.identity,
                            claimType: "authority.grant",
                            subject: cast.get(agent.id).identity.party,
                            at: now().toISOString(),
                          }).outcome === "accepted",
                      }),
                    onGrantRecorded: ({ mandate }, entry) => {
                      const sink = recorder.sink(agent.traceId ?? agent.id);
                      sink.emit({
                        part: "record",
                        kind: "record",
                        caption:
                          "Sam approved at the fictional bank authorization server. Its signed authorization details are lifted into the autonomous and with-approval ODRL policies read by the gate.",
                        fact: {
                          id: mandate.id,
                          label: "ODRL mandate lifted from the server grant",
                          claimType: "authority.grant-lift",
                          subject: cast.get(agent.id).identity.party,
                          source: authorizationServer.identity,
                          value: {
                            grantDigest: digestOf(authorizationGrant),
                            autonomous: mandate.autonomous,
                            withApproval: mandate.withApproval,
                          },
                        },
                        ...(sink.linked ? { linkedInputs: [recordLink(entry)] } : {}),
                      });
                    },
                  }
                : {}),
              check: async (jws, actor, party, kid, operation, recheck) => {
                if (actor !== cast.get("sam-agent").identity.actor) return undefined;
                if (!jws) return "representation-invalid" as const;
                const accepted = gate.resolver?.resolveSource({
                  evaluator: cast.get(agent.id).identity.actor,
                  source: authorizationServer.identity,
                  claimType: "authority.grant",
                  subject: party,
                  at: now().toISOString(),
                });
                const checked = await authorizationServer.verify(jws, {
                  trust,
                  actor,
                  party,
                  kid,
                  audience: cast.get(agent.id).identity.party,
                  accepted: accepted?.outcome === "accepted",
                });
                if (!recheck)
                  recorder.sink(agent.traceId ?? agent.id).emit({
                    part: "inbound-gate",
                    kind: "record",
                    caption: checked.ok
                      ? "The accepted authorization server binds the principal, the explicit actor and the actor key to the lifted permissions."
                      : "The authorization grant does not establish the required principal, actor and key binding.",
                    ...(accepted ? resolutionTrace(accepted, gate) : {}),
                  });
                if (!checked.ok) return checked.reason;
                return [
                  checked.loaded.mandate.autonomous,
                  checked.loaded.mandate.withApproval,
                ].some((p) => p.permissions?.some((r) => r.target === operation))
                  ? undefined
                  : ("representation-invalid" as const);
              },
            },
          }
        : {}),
      ...(mandateLists
        ? {
            mandateCredential: {
              outbound: () => (agent.id === "sam-agent" ? mandateLists.current() : undefined),
              check: async (jws, actor, party, kid, recheck) => {
                if (actor !== cast.get("sam-agent").identity.actor) return undefined;
                if (!jws) return "representation-invalid";
                const checked = await verifyStatement(jws, {
                  trust,
                  typ: TYP.mandate,
                  role: "party",
                  schema: mandateSchema,
                  limits: DEFAULT_LIMITS,
                  verifier: agent.actor ?? agent.identity,
                  at: now().toISOString(),
                });
                const m = checked.payload
                  ? (EmbeddedCredentialNode.fromJws(jws, "urn:awp:checked-mandate", new Store())
                      .payload as unknown as OwnerMandate)
                  : undefined;
                if (
                  !m ||
                  checked.verification.outcome !== "valid" ||
                  checked.signer?.subject !== party ||
                  m.issuer !== party ||
                  m.subject !== actor ||
                  m.actorKid !== kid ||
                  !m.credentialStatus ||
                  Date.parse(m.validFrom) > clock ||
                  Date.parse(m.validUntil) <= clock
                )
                  return "representation-invalid";
                const failure = await mandateLists.check(m.credentialStatus);
                if (!recheck)
                  recorder.sink(agent.traceId ?? agent.id).emit({
                    part: "inbound-gate",
                    kind: "record",
                    caption: failure
                      ? "The principal-signed mandate status list does not authorize this action."
                      : "Both principal-signed mandate status lists are current and clear before this action takes effect.",
                  });
                return failure;
              },
            },
          }
        : {}),
      ...(statusPlaces
        ? {
            mandateStatusAnswers: {
              resolver: statusPlaces.resolver(
                (about, says) =>
                  recorder.sink(agent.traceId ?? agent.id).emit({
                    part: "transport",
                    kind: "record",
                    caption: `The place that ${principalName(about)}'s mandate names ${says}.`,
                  }),
                {
                  principal: principalName,
                  holder: (party) => partyName(required(parties.get(party))),
                },
              ),
            },
          }
        : {}),
      ...(webIdDirectory ? { webId: webIdDirectory } : {}),
      ...(agent.id === "sam-agent" && recordMirror
        ? {
            recordMirror: {
              flush: async () => {
                if (
                  scenario.solid?.fault === "mirror-unreachable" &&
                  solidStep === scenario.solid.at &&
                  !mirrorFault
                ) {
                  recordMirror.storage.available = false;
                  mirrorFault = true;
                }
                return recordMirror.flush();
              },
              ...(scenario.solid?.fault === "mirror-unreachable"
                ? {
                    maxWaitMs: 60_000,
                    recover: async () => {
                      recordMirror.storage.available = true;
                      recorder.sink(agent.traceId ?? agent.id).emit({
                        part: "transport",
                        kind: "record",
                        fault: scenario.solid?.fault,
                        caption:
                          "The fictional independent storage provider returns. The record is written, and the waiting action is evaluated again.",
                      });
                    },
                  }
                : {}),
            },
          }
        : {}),
      ...(indexLog && agent.id === indexSettings?.reader ? { trustedIndex: indexLog.policy } : {}),
      ...(configuration.id === "authenticity-selective-disclosure"
        ? { selectiveAnnual: true }
        : {}),
      ...(originDirectory
        ? {
            originHosted: new OriginHostedVerifier(
              originDirectory.register.identity,
              originDirectory.fetch,
              recorder.sink(agent.traceId ?? agent.id),
            ),
          }
        : {}),
      ...verifiers,
      acceptedProofs: profile.acceptedProofs,
      acceptedJoint: profile.acceptedJoint,
      ...(jointParams
        ? {
            jointOpeningFailure: (sender, opening) =>
              required(jointParties.get(agent.id)).openingFailure(sender, opening),
          }
        : {}),
      proofIssuerKeys,
      proofCredentials: proofCredentials.filter(
        ({ holder }) => !holder || holder === cast.get(agent.id).identity.party,
      ),
      proofDatasets,
      proofStatusPolicy,
      queryProofPolicies,
      proofCache: options.proofCache,
      generateProofs: options.generateProofs,
      ...(profile.codeMappings?.receivers.includes(agent.actor ?? "")
        ? { codeMappings: { policy: profile.codeMappings, resolver } }
        : {}),
      ...(configuration.layers.meaning === "registry-lookup" &&
      scenario.registryMeaning?.policy.receivers.includes(agent.actor ?? "")
        ? { registryMeaning: { settings: scenario.registryMeaning, resolver } }
        : {}),
      ...(profile.email
        ? {
            email: {
              from: profile.email.from,
              structuredReply: profile.email.structuredReply,
              ...(profile.email.structuredOnly
                ? { structuredOnly: profile.email.structuredOnly }
                : {}),
              pins: emailPins,
            },
          }
        : {}),
      configuration: agent.configurations[0] === "public-read" ? PUBLIC_READ : configuration,
      ...(agreementStatus
        ? {
            agreementCredential: new AgreementCredentialProtocol(
              agreementStatus,
              scenario.agreementCredentialFault === "one-proof-missing",
            ),
          }
        : {}),
      ...(configuration.layers["usage-control"] === "odrl-model-tighten"
        ? { usageModel: new FixedUsageModel() }
        : {}),
      configurations: {
        [CONFIG_PUBLIC]: PUBLIC_READ,
        [BASELINE.pilotConfiguration]: BASELINE,
        [configuration.pilotConfiguration]: configuration,
      },
      ...(profile.authorityChains
        ? { authorityChains: { policy: profile.authorityChains, resolver } }
        : {}),
      ...(profile.singleUse.length
        ? {
            singleUse: {
              actions: profile.singleUse.map(({ parameters, ...rule }) => ({
                ...rule,
                ...(parameters ? { parametersDigest: digestOf(parameters) } : {}),
              })),
              registers: singleUseRegisters,
              evidence: Object.values(signed).map((s) => s.jws),
              acceptances: escrowAcceptances,
            },
          }
        : {}),
      ...(profile.organizations
        ? { organizations: { policy: profile.organizations, resolver } }
        : {}),
      sink: matrixSink(recorder.sink(agent.traceId ?? agent.id), configuration, name),
      taskId: task,
      name,
      taskLabel: (operation) =>
        profile.operations.find((op) => op.id === operation)?.label ?? labels.name(operation),
      vocabulary:
        configuration.id === "authenticity-selective-disclosure"
          ? {
              ...Object.fromEntries(
                Object.entries(profile.vocabulary).map(([key, value]) => [
                  key,
                  value.values?.includes("income.gross.monthly-series")
                    ? {
                        ...value,
                        values: [
                          ...value.values,
                          "income.gross.annual",
                          "income.national-insurance",
                        ],
                      }
                    : value,
                ]),
              ),
              "terms.evidenceRequest.*.optional": { type: "code", values: [true] },
            }
          : profile.vocabulary,
      identifiers: profile.identifiers,
      sourceAliases: profile.sources,
      attestedDerivers: profile.attestedDerivers,
      rules: profile.rules.filter((r) => "template" in r),
      assessments: profile.assessments,
      personDecisions: profile.personDecisions,
      readings: profile.readings,
      actionClaims: profile.actionClaims,
      termsAcceptance: profile.termsAcceptance[agent.actor ?? ""],
      personMayRelyOn: profile.personMayRelyOn,
      requester: scenario.requester[agent.id],
      referenceAction: profile.referenceAction,
      agreementDeadlineSeconds: profile.agreementDeadlineSeconds,
      notificationRecipients: profile.notificationRecipients,
      trust: profile.trust,
      // CORE-K-3: filtered by party, so a block listed after an accepting entry removes the pin.
      pins: unblockedEntries(scenario.trust.ownLists[agent.id], now().toISOString()).flatMap(
        (entry) => {
          const peer = agents.find((p) => parties.get(p.actsFor ?? "")?.identity === entry.party);
          if (!peer) return [];
          return (entry.purposes ?? []).map((purpose) => ({
            party: entry.party,
            purpose,
            kid: cast.get(peer.id).actorKey.kid,
            expiresAt: entry.expiresAt ?? "1970-01-01T00:00:00Z",
          }));
        },
      ),
      claimSources: Object.fromEntries(profile.claims.map((c) => [c.kind, c.sources])),
      recordBackedClaims: profile.claims.filter((c) => c.recordBacked).map((c) => c.kind),
      ...(negotiated && deliberation && agent.id === negotiated.proposer
        ? {
            negotiatedMeaning: {
              operation: negotiated.operation,
              term: negotiated.term,
              platform: deliberation.identity,
              approved: (
                exchange: string,
                principal: string | undefined,
                peer: string | undefined,
                at: string,
              ) =>
                deliberation.approved(
                  exchange,
                  principal,
                  peer,
                  at,
                  trust,
                  cast.get(agent.id).identity.actor,
                ),
            },
          }
        : {}),
      ...(configuration.layers.reliance === "quality-certificate" &&
      scenario.qualityCertificate?.references[agent.actor ?? ""]
        ? {
            qualityCertificate: {
              policy: scenario.qualityCertificate,
              reference: scenario.qualityCertificate.references[agent.actor ?? ""]!,
              resolver,
            },
          }
        : {}),
      ...(configuration.layers.reliance === "stated-confidence" &&
      scenario.statedConfidence?.receivers.includes(agent.actor ?? "")
        ? { statedConfidence: scenario.statedConfidence }
        : {}),
      ...(configuration.layers.reliance === "corroboration" &&
      scenario.relianceCorroboration?.receivers.includes(agent.actor ?? "")
        ? { incomeCorroboration: scenario.relianceCorroboration }
        : {}),
      purposes: Object.fromEntries(
        profile.purposes.map((p) => [
          p.id,
          configuration.id === "authenticity-selective-disclosure" &&
          p.claims.includes("income.gross.monthly-series")
            ? [
                ...p.claims.filter((kind) => kind !== "income.gross.monthly-series"),
                "income.gross.annual",
              ]
            : p.claims,
        ]),
      ),
      reliance: {
        id: `urn:profile:${profile.id}`,
        rules: [
          ...profile.claims.map((c) => ({
            id: `urn:profile:${profile.id}:${c.kind}`,
            claimType: c.kind,
            methods: c.methods,
            maxAgeDays: c.maxAgeDays,
            ...(c.precedence ? { precedence: c.precedence } : {}),
            ...(c.corroboration ? { corroboration: c.corroboration } : {}),
            ...(c.completeness ? { completeness: c.completeness } : {}),
            text: `Accept ${c.kind} from ${c.sources.join(", ")} by ${c.methods.join(", ")}, at most ${c.maxAgeDays} days old.`,
          })),
          ...(resultFixtures.size
            ? ["proof.issuer-key", "proof.status"].map((claimType) => ({
                id: `urn:profile:${profile.id}:${claimType}`,
                claimType,
                methods: ["recorded-by-authority"],
                maxAgeDays: 1,
                text: "Use current identity-signed proof metadata from this fixture's accepted sources.",
              }))
            : []),
        ],
      },
      resolver: new TrustResolver({
        principal: name(cast.get(agent.id).identity.party),
        traceLinked: options.linked,
        trust,
        ownList,
        root: scenario.trust.root,
        ownListOnly: pinnedOnly,
        ...(pinnedOnly ? { pinRegistrationsAt: now().toISOString() } : {}),
        name,
        ...(scenario.trust.answeredRegisters?.[agent.id]
          ? { answeredRegisters: scenario.trust.answeredRegisters[agent.id] }
          : {}),
      }),
      ...(mandate.limits
        ? {
            principalLimits: {
              id: `urn:scenario:${scenario.id}:${agent.id}:limits`,
              ...mandate.limits,
            },
          }
        : {}),
    };
    if (federationSettings && federationPresentation) {
      if (agent.actsFor === federationSettings.subject || agent.id === federationSettings.index)
        Object.assign(gate, { supplementaryEvidence: federationPresentation });
      if (agent.id === federationSettings.reader) {
        const anchor = required(sourceKeys.get(federationSettings.anchor));
        const federationResolver = new PresentedFederationResolver(
          {
            principal: name(cast.get(agent.id).identity.party),
            trust,
            ownList: scenario.trust.ownLists[agent.id],
            traceLinked: options.linked,
            root: scenario.trust.root,
            name,
          },
          {
            anchor: required(parties.get(federationSettings.anchor)).identity,
            // TF-3: a root the script asks about has no key here until the principal accepts it.
            keys: acceptsRoot(agent.id) ? acceptedRootKeys : [publicPart(anchor)],
            maxHops: federationSettings.maxHops,
            subject: required(parties.get(federationSettings.subject)).identity,
            purpose: federationSettings.purpose,
            claimTypes: federationSettings.claimTypes,
            expectedSubjectKey: required(sourceKeys.get(federationSettings.subject)).kid,
          },
        );
        Object.assign(gate, { federation: federationResolver, resolver: federationResolver });
      }
    }
    if (reputationSettings) {
      if (
        agent.id === reputationSettings.index ||
        reputationSettings.ratings.some((rating) => rating.agent === agent.id)
      )
        Object.assign(gate, { supplementaryEvidence: ratingEvidence });
      if (agent.id === reputationSettings.reader) {
        const reputationResolver = new ReputationResolver(
          {
            principal: name(cast.get(agent.id).identity.party),
            trust,
            ownList: scenario.trust.ownLists[agent.id],
            traceLinked: options.linked,
            root: scenario.trust.root,
            name,
          },
          {
            service: required(parties.get(reputationSettings.service)).identity,
            minimum: reputationSettings.minimum,
            targets: reputationSettings.ratings.map((rating) => ({
              party: required(parties.get(rating.party)).identity,
              actor: cast.get(rating.agent).identity.actor,
              kid: cast.get(rating.agent).actorKey.kid,
            })),
          },
          trust,
          cast.get(agent.id).identity.actor,
        );
        Object.assign(gate, { reputation: reputationResolver, resolver: reputationResolver });
      }
    }
    const specialised: OperationHandler[] = agent.handlers.length
      ? agent.handlers.map((id) => {
          const handler = withNegotiatedRequirement(
            withEmploymentRequirement(
              indexLog && agent.actsFor === indexSettings?.index
                ? withIndexReceipts(
                    installHandler(required(scenario.handlerImplementations[id]), signed, stores),
                    indexLog.receipts,
                  )
                : installHandler(required(scenario.handlerImplementations[id]), signed, stores),
              configuration.layers.meaning === "registry-lookup" && agent.id === "north-agent"
                ? scenario.registryMeaning
                : undefined,
            ),
            agent.id === negotiated?.peer ? negotiated : undefined,
          );
          return options.alternative
            ? withScriptedReplies(handler, (context) => {
                const proposal = responses.get(agent.id)?.reply;
                return proposal
                  ? (resolveTemplate(proposal, variables(context)) as HandlerReply)
                  : undefined;
              })
            : handler;
        })
      : [];
    const handlers: OperationHandler[] = [
      ...specialised,
      ...profile.operations
        .filter(
          (op) =>
            !specialised.some(
              (h) => h.description.id === op.id && h.description.version === op.version,
            ),
        )
        .map<OperationHandler>(({ proseReply, ...op }) => {
          const reply = (ctx: HandlerContext): HandlerReply =>
            resolveTemplate(
              responses.get(agent.id)?.reply ?? { type: "none" },
              variables(ctx),
            ) as HandlerReply;
          const intent = (ctx: HandlerContext, contents: JsonObject): ActionIntent => {
            if (["urn:op:erasure-request", "urn:op:general-notice"].includes(op.id))
              return {
                action: "use",
                operation: op.id,
                target: op.id,
                recipient: ctx.peer.party,
                purpose: "urn:purpose:duties",
                parameters: contents,
                conversation: ctx.conversation.id,
              };
            if (op.id === "urn:op:duty-notification")
              return {
                action: "use",
                operation: op.id,
                target: op.id,
                recipient: ctx.peer.party,
                purpose: "urn:purpose:emergency-notification",
                parameters: contents,
                conversation: ctx.conversation.id,
              };
            if (op.id === "urn:op:payment-request")
              return {
                action: "use",
                operation: op.id,
                target: op.id,
                recipient: ctx.peer.party,
                purpose: typeof contents.purpose === "string" ? contents.purpose : op.purposes[0],
                conversation: ctx.conversation.id,
                parameters: contents,
              };
            const proposed = openings.get(agent.id);
            void contents;
            if (!proposed || typeof proposed !== "object" || Array.isArray(proposed))
              throw new Error("a scripted opening must carry its proposed intent");
            return {
              ...(resolveTemplate(proposed, variables(ctx)) as ActionIntent),
              conversation: ctx.conversation.id,
            };
          };
          return {
            description: { ...op, roles: ["initiator", "responder"], effects: [], outcomes: [] },
            requiresRepresentation: op.requiresRepresentation,
            agreementDelivery: op.agreementDelivery,
            requiredApproval: op.requiredApproval,
            // The profile says which operations a prose answer may answer (UNS-13a).
            ...(proseReply ? { contentProfile: { vocabulary: {}, proseReply } } : {}),
            intentForProposal: intent,
            intentForInvoke: intent,
            onProposal: reply,
            onInvoke: async (ctx, _body, evidence) => {
              if (JOINT_OPERATIONS.includes(op.id) && jointParties.has(agent.id)) {
                const envelope = evidence
                  .map(unverifiedEvidenceClaim)
                  .find((c) => c.claimType === "joint.message");
                if (!envelope || envelope.issuer !== ctx.peer.party)
                  return { type: "refuse", reason: "derivation-not-verified" };
                const accepted = await required(jointParties.get(agent.id)).receive(
                  ctx,
                  op.id,
                  envelope.value as JsonObject,
                );
                return accepted.ok
                  ? { type: "none" }
                  : {
                      type: "refuse",
                      reason: (accepted.reason ??
                        "derivation-not-verified") as import("../core/types.js").ReasonCode,
                    };
              }
              return reply(ctx);
            },
            onDeliver: reply,
            onReceipt: reply,
            onAgreement: (ctx, agreement) =>
              resolveTemplate(responses.get(agent.id)?.agreementPlan ?? { requiredOutcomes: [] }, {
                ...variables(ctx),
                agreement,
              }) as AgreementPlan,
          };
        }),
    ];
    const agentState = new MemoryStateStore();
    const created = await cast.runtime(
      agent.id,
      handlers.map((handler) =>
        withMappingVocabulary(
          handler,
          configuration.layers.meaning === "registry-lookup" &&
            scenario.registryMeaning?.policy.receivers.includes(agent.actor ?? "")
            ? scenario.registryMeaning
            : undefined,
        ),
      ),
      [
        new SyntheticPaymentRail(),
        ...(scenario.paymentProviders.some((p) => p.agent === agent.id)
          ? [
              {
                id: "urn:adapter:rdf-order",
                bindsParameters: true,
                execute: async (_key: string, params: JsonObject) => {
                  const provider = required(
                    scenario.paymentProviders.find((p) => p.agent === agent.id),
                  );
                  const admitted = await required(runtimes.get(agent.id)).receivedPaymentOrder(
                    String(params.message),
                  );
                  const account = required(
                    provider.accounts.find((a) => a.party === admitted.payer),
                  );
                  const suite = selectedSettlement(configuration.layers.settlement, settlement);
                  const ledger = required(paymentLedgers.get(agent.id));
                  const settled = await suite.settle(admitted.objects, {
                    party: cast.get(agent.id).identity.party ?? "",
                    payerAccount: account.id,
                    ledger,
                    now: now().toISOString(),
                  });
                  const receipt = suite.lift(settled);
                  const trace = suite.trace
                    ? await suite.trace(settled)
                    : await paymentTrace(receipt);
                  const sink = recorder.sink(agent.traceId ?? agent.id);
                  const entry = sink.linked
                    ? ledger.entries.find((entry) => entry.digest === receipt.ledgerReference)
                    : undefined;
                  sink.emit({
                    part: "record",
                    kind: "record",
                    caption: "The fictional provider records the ledger transfer and its receipt.",
                    settlement: trace,
                    ...(entry ? { linkedInputs: [paymentTransferLink(entry)] } : {}),
                  });
                  return {
                    conclusion: "completed" as const,
                    observed: {
                      payment: suite.id === "rdf-order" ? trace.facts : carry(settled),
                      reference: receipt.ledgerReference ?? "",
                      status: "settled",
                    } as JsonObject,
                  };
                },
                reconcile: async () => ({
                  conclusion: "not-executed" as const,
                  reason: "No provider order was attempted.",
                }),
              },
            ]
          : []),
        {
          id: "urn:scenario:email",
          plainTextEmail: true,
          bindsParameters: true,
          execute: async (key: string, params: JsonObject) => {
            const mailbox = required([...mailboxes.values()].find((m) => m.address === params.to));
            return { conclusion: "completed" as const, observed: mailbox.deliver(key, params) };
          },
          reconcile: async (key: string) => {
            const message = [...mailboxes.values()]
              .flatMap((m) => m.inbox())
              .find((m) => m.id === key);
            return message
              ? { conclusion: "completed" as const, observed: { digest: digestOf(message) } }
              : {
                  conclusion: "not-executed" as const,
                  reason: "the local mailbox has no such message",
                };
          },
        },
        {
          id: "urn:scenario:dataset",
          bindsParameters: true,
          execute: async (_key: string, params: JsonObject) => {
            const request = String(params.request);
            let grant: string | undefined;
            try {
              grant = String(decodeCompactPayload(request).grant);
            } catch {
              // The selected holder handles malformed requests through its request gate.
            }
            const answer = await datasetFor(String(params.holder), grant).query(request);
            capabilityAnswers[String(params.request)] = answer;
            return {
              conclusion: "completed" as const,
              observed: JSON.parse(JSON.stringify(answer)) as JsonObject,
            };
          },
          reconcile: async () => ({
            conclusion: "uncertain" as const,
            reason: "a saved query counter is never rolled back",
          }),
        },
        {
          id: "urn:scenario:agreement-presentation",
          bindsParameters: true,
          execute: async (_key: string, params: JsonObject) => {
            const service = required(agreementServices.get(String(params.service))),
              receiver = String(params.receiver),
              receiverActor = cast.get(receiver).identity.actor;
            const answer = await verifyAgreementCredential(
              params.credential as unknown as AgreementCredential,
              {
                identity: receiverActor,
                trust: await capabilityTrust(receiverActor),
                ledger: required(ledgers.get(receiver)),
                now: () => now().toISOString(),
                sink: (e) => recorder.sink(receiver).emit(e),
                presenter: String(params.presenter),
                presentation: String(params.presentation),
                request: params.request as { asset: string; purpose: string; at: string },
                resolve: async (ref) =>
                  ref === service.options.identity ? service.status() : undefined,
              },
            );
            capabilityAnswers[String(params.presentation)] = answer;
            return {
              conclusion: "completed" as const,
              observed: JSON.parse(JSON.stringify(answer)) as JsonObject,
            };
          },
          reconcile: async () => ({
            conclusion: "uncertain" as const,
            reason: "verify credential status again",
          }),
        },
        {
          id: "urn:scenario:agreement",
          bindsParameters: true,
          execute: async (_key: string, params: JsonObject) => {
            const service = required(agreementServices.get(String(params.service)));
            const answer = await service.request(String(params.request));
            capabilityAnswers[String(params.request)] = answer;
            return {
              conclusion: "completed" as const,
              observed: JSON.parse(JSON.stringify(answer)) as JsonObject,
            };
          },
          reconcile: async () => ({
            conclusion: "uncertain" as const,
            reason: "consult agreement state",
          }),
        },
        ...(forum
          ? [
              {
                id: "urn:scenario:forum",
                releasesRecord: true,
                recordRecipient: forum.identity,
                recordRangeOnly: !!options.alternative,
                execute: async (_key: string, params: JsonObject) => {
                  const result =
                    params.operation === "submit"
                      ? await required(forum).submit(String(params.request))
                      : await required(forum).answer(String(params.request));
                  if ("noClaim" in result && "reason" in result)
                    return {
                      conclusion: "not-executed" as const,
                      reason: `the forum took no claim: ${result.reason}`,
                    };
                  return {
                    conclusion: "completed" as const,
                    observed: JSON.parse(JSON.stringify(result)) as JsonObject,
                  };
                },
                reconcile: async () => ({
                  conclusion: "uncertain" as const,
                  reason: "consult the durable forum case before another submission",
                }),
              },
            ]
          : []),
        {
          // Brief 31 §2.9: a host with no gate (a public web page or pod resource). It stores
          // exactly the signed items it is sent and checks nothing; readers check each item.
          id: "urn:scenario:host",
          bindsParameters: true,
          purposeScoped: true,
          publicationRecipient: (params) => parties.get(String(params.toObject().host))?.identity,
          execute: async (key: string, params: JsonObject) => {
            const items = Array.isArray(params.items) ? params.items.map(String) : [];
            const shelf = hosted.get(String(params.host)) ?? new Map<string, string[]>();
            shelf.set(key, items);
            hosted.set(String(params.host), shelf);
            return {
              conclusion: "completed" as const,
              observed: { host: String(params.host), stored: items.length },
            };
          },
          reconcile: async (key: string, params?: JsonObject) =>
            hosted.get(String(params?.host))?.has(key)
              ? { conclusion: "completed" as const, observed: { host: String(params?.host) } }
              : {
                  conclusion: "not-executed" as const,
                  reason: "the host holds nothing for this key",
                },
        },
        // The principal's decision on a trust root (TF-3). The gate asks about the root and the
        // thumbprint the principal received from its operator. The key is taken up only when
        // the principal approved this exact action, whatever the mandate allows the agent alone,
        // and the published key has that thumbprint.
        ...(federationSettings && acceptsRoot(agent.id)
          ? [
              {
                id: ACCEPT_ROOT_ADAPTER,
                bindsParameters: true,
                execute: async (effect: string, params: JsonObject) => {
                  const digest = agentState.load().effects[effect]?.intentDigest;
                  const records = (type: string) =>
                    required(ledgers.get(agent.id))
                      .entries()
                      .flatMap(({ record }) =>
                        record.type === type && digest && record.actionDigest === digest
                          ? record
                          : [],
                      );
                  const used = records("approval-consumed").at(-1);
                  if (
                    !records("approval").some((a) => a.id === used?.id && a.decision === "approve")
                  )
                    return {
                      conclusion: "not-executed" as const,
                      reason: "The principal did not approve this exact root.",
                    };
                  const key = publicPart(required(sourceKeys.get(federationSettings.anchor)));
                  const root = required(parties.get(federationSettings.anchor)).identity;
                  if (params.root !== root || params.thumbprint !== key.kid)
                    return {
                      conclusion: "not-executed" as const,
                      reason: "The published root key does not have the approved thumbprint.",
                    };
                  acceptedRootKeys.push(key);
                  return { conclusion: "completed" as const, observed: params };
                },
                reconcile: async () =>
                  acceptedRootKeys.length
                    ? { conclusion: "completed" as const, observed: {} }
                    : { conclusion: "not-executed" as const, reason: "The root is not accepted." },
              },
            ]
          : []),
        // Outside systems that refuse the work, or never say what they did. Each is installed only
        // where a step names it, so no other agent's implementation statement lists it.
        ...Object.entries(FAILING_ADAPTERS)
          .filter(([id]) =>
            scenario.script.some(
              (step) => step.type === "effect" && step.agent === agent.id && step.adapter === id,
            ),
          )
          .map(([id, result]) => ({
            id,
            bindsParameters: true,
            execute: async () => result,
            reconcile: async () => result,
          })),
        {
          id: "urn:scenario:effect",
          execute: async (_key, params) => ({ conclusion: "completed", observed: params }),
          reconcile: async () => ({
            conclusion: "not-executed",
            reason: "no synthetic effect recorded",
          }),
        },
      ],
      advertisedConfigurations(agent.configurations, configuration),
      {
        gates: gate,
        store: agentState,
        emailChallengeNonce: () => required(fixtureEmailNonce),
        settlement,
        ...(settlement.id !== "rdf-order"
          ? {
              settlementReceiptSource:
                settlement.id === "ap2"
                  ? PROCESSOR
                  : cast.get("payment-provider-agent").identity.party,
            }
          : {}),
        ...(directHttp
          ? { bindings: directHttpAdvertisement(required(directHttp.endpoint(agent.id))) }
          : options.alternative && "transport" in options.alternative.change
            ? { bindings: carriage.advertisements(agent.id) }
            : {}),
        ...(limits ? { limits } : {}),
        disclosureChecks: Object.fromEntries(
          scenario.stores.map((store) => [
            `${PURPOSE_STORE_RELEASE_CONDITION}/${store.id}`,
            purposeStoreReleaseCheck(required(stores.get(store.id))),
          ]),
        ),
        ...(scenario.authorityChains[agent.id]
          ? {
              authorityChainJws: JSON.stringify(
                required(scenario.authorityChains[agent.id]).map((chain) =>
                  chain.map((id) => required(authorityLinks[id])),
                ),
              ),
            }
          : {}),
        ...(organizationCredentials[agent.id]
          ? { organizationMandateJws: organizationCredentials[agent.id] }
          : {}),
        ...(profile.rules.some(
          (r) =>
            "template" in r &&
            (r.assurances.includes("by-source") ||
              r.assurances.includes("attested") ||
              r.assurances.includes("joint")),
        )
          ? { sourceKey: cast.get(agent.id).ownerKey }
          : {}),
        ...recordPolicyOptions(agent.recordPolicy),
        core: {
          id: "urn:agent-reference:scripted-core",
          version: digestOf(scenario),
          kind: "scripted",
        },
      },
    );
    runtimes.set(agent.id, created.runtime);
    ledgers.set(agent.id, created.ledger);
  }
  if (jointParams && scenario.jointSession) {
    const spec = scenario.jointSession,
      protocol = required(verifiers.jointProtocols.get(spec.method));
    const { sessionId, ...params } = jointParams;
    const made =
      protocol.kind === "real"
        ? await required(runtimes.get(spec.requester)).newJointSession(spec.method, params)
        : await protocol.newSession({ ...params, sessionId });
    jointFixed = {
      method: spec.method,
      rule: spec.rule,
      session: made.session,
      ruleDigest: made.ruleDigest,
      purpose: spec.purpose,
      assurances: ["joint"],
      question: {
        rule: spec.rule,
        receiver: required(cast.get(spec.requester).identity.party),
        purpose: spec.purpose,
        subject: spec.subject,
        item: spec.item,
        ...(spec.notBefore ? { notBefore: spec.notBefore } : {}),
      },
      ...(spec.completeness ? { completeness: spec.completeness } : {}),
    };
    for (const agent of agents) {
      if (!(await required(runtimes.get(agent.id)).acceptJointSession(jointFixed)))
        throw new Error("source-not-accepted: aggregate roster key binding");
      const spec = scenario.jointSession;
      jointParties.set(
        agent.id,
        new JointParty({
          party: cast.get(agent.id).identity.party ?? "",
          requester: cast.get(spec.requester).identity.party ?? "",
          protocol: required(verifiers.jointProtocols.get(spec.method)),
          secretKeys: jointKeys.get(agent.id)?.secretKeys ?? {},
          fixed: jointFixed,
          runtime: () => required(runtimes.get(agent.id)),
          store: new MemoryStateStore(),
          inputs: (spec.inputs[agent.id] ?? []).map((id) =>
            String(required(signed[id]).statement.id),
          ),
          purpose: spec.purpose,
          recipient: cast.get(spec.requester).identity.party ?? "",
        }),
      );
    }
  }
  const outsideSystems = new Map<string, Map<string, JsonObject>>();
  const enqueue = (from: string, result: StepResult) => {
    for (const out of result.outbound) queue.push({ from, out });
  };
  const steps = new Map<number, ComparisonStep>();
  const effectReleases = new Set<number>();
  const effectSupport = new Map<number, readonly string[]>();
  const approvedAsks = new Set<number>();
  const pendingAsks = new Map<string, number>();
  for (const [index, step] of scenario.script.entries()) {
    const firstEvent = recorder.events().length;
    if (scenario.gateFault?.at === step.id) {
      const fault = scenario.gateFault;
      const faulty = cast.get(fault.agent);
      writeFaultyRelease({
        ledger: required(ledgers.get(fault.agent)),
        actor: faulty.identity.actor,
        ...(faulty.identity.party ? { party: faulty.identity.party } : {}),
        intent: resolveTemplate(fault.intent, variables()) as ActionIntent,
        activityType: fault.activityType,
        activity: `urn:scenario:${scenario.id}:faulty-gate-release`,
        at: now().toISOString(),
      });
      recorder
        .sink(parties.get(fault.agent)?.traceId ?? fault.agent)
        .emit({ part: "outbound-gate", kind: "record", caption: FAULTY_GATE_CAPTION });
    }
    if (agreementStatus) await agreementStatus.refresh();
    for (const { at, agent, kind } of scenario.mandateStatusAnswers?.changes ?? []) {
      if (at !== step.id) continue;
      required(statusPlaces).change(agent, kind);
      recorder.sink(parties.get(agent)?.traceId ?? agent).emit({
        part: "principal",
        kind: "record",
        caption: {
          withdrawn: `${principalName(agent)} withdraws the mandate and signs that at the place it names.`,
          "key-lost": `${principalName(agent)} has lost the signing key and asks for the mandate to be withdrawn. Whoever holds its status key does that.`,
          unreachable: `The place that ${principalName(agent)}'s mandate names stops answering.`,
          earlier: `The place that ${principalName(agent)}'s mandate names starts to repeat an earlier answer.`,
        }[kind],
      });
    }
    solidStep = step.id;
    if (authorizationServer) await authorizationServer.refreshStatus();
    if (mandateLists) {
      if (scenario.mandateStatusFault?.at === step.id) {
        await mandateLists.set(scenario.mandateStatusFault.purpose, true);
        recorder.sink(parties.get("sam-agent")?.traceId ?? "sam-agent").emit({
          part: "principal",
          kind: "record",
          caption: `Sam ${scenario.mandateStatusFault.purpose === "revocation" ? "withdraws" : "suspends"} the mandate. The principal signs and republishes the status list before the next action.`,
        });
        if (scenario.mandateStatusFault.attempt) {
          const attempted = resolveTemplate(
            scenario.mandateStatusFault.attempt,
            variables(),
          ) as ActionIntent;
          await required(runtimes.get("sam-agent")).runTask({
            taskId: `urn:scenario:${scenario.id}:suspended-action`,
            kind: "application",
            plan: {
              adapter: "urn:scenario:effect",
              key: `urn:scenario:${scenario.id}:suspended-action`,
              activityType: "urn:activity:application",
              intent: attempted,
              params: {},
            },
          });
        }
      }
      await mandateLists.refresh();
    }
    if (
      webIdDirectory &&
      scenario.solid?.fault === "profile-key-swapped" &&
      step.id === scenario.solid.at
    ) {
      if (!(webIdDirectory instanceof FictionalWebIdDirectory))
        throw new Error("Wrong profile resolver");
      await webIdDirectory.swapProfile(
        cast.get("north-agent").identity.actor,
        await testKey("fictional-profile-takeover"),
      );
      recorder.sink(parties.get(step.agent)?.traceId ?? step.agent).emit({
        part: "transport",
        kind: "record",
        caption:
          "The fictional profile host was taken over and now publishes a different lender key. The register commitment remains unchanged.",
      });
    }
    recorder.step(step.atStep ?? index + 1);
    if (step.segment === "added") {
      // Brief 31: only a configuration's own patch opens an added segment.
      if (!options.alternative)
        throw new Error(`step ${step.id}: an added segment needs a configuration`);
      recorder.segment("added", options.alternative.id);
    } else if (step.segment) recorder.segment("payment");
    const runtime = runtimes.get(step.agent);
    if (!runtime) throw new Error(`step ${step.id}: ${step.agent} does not run an agent`);
    const traceAgent = parties.get(step.agent)?.traceId ?? step.agent;
    const trackApprovals = options.judgedAgent && traceAgent !== options.judgedAgent;
    const previousPending = trackApprovals ? runtime.pendingApprovals() : [];
    const trackRefusedEffect =
      standaloneRefusals.size > 0 &&
      (step.type === "effect" || step.type === "approve" || step.type === "organisation-approve");
    const previouslyCompleted =
      options.collectEffects || trackRefusedEffect
        ? new Set(
            runtime
              .effectStates()
              .filter((effect) => effect.conclusion === "completed")
              .map((effect) => effect.key),
          )
        : undefined;
    let approvedDigest: string | undefined;
    let effectIntent: ActionIntent | undefined;
    const template = <T>(v: unknown) => resolveTemplate(v, variables()) as T;
    if (accessPod && options.beforeSolidStep)
      await options.beforeSolidStep({
        path,
        step,
        pod: accessPod,
        ledgers,
        runtimes,
        stores,
        queued: queue.map(({ out }) => out),
        advance: (milliseconds) => {
          clock += milliseconds;
        },
      });
    let result: unknown;
    switch (step.type) {
      case "term-deliberation": {
        if (!negotiated || !deliberation || step.agent !== negotiated.proposer)
          throw new Error("No negotiated meaning platform is installed for this proposer.");
        const exchange = template<string>(step.exchange);
        const proposer = cast.get(negotiated.proposer),
          peer = cast.get(negotiated.peer);
        const proposal = {
          type: "TermProposal",
          issuer: proposer.identity.actor,
          term: negotiated.term,
          definition: negotiated.definition,
          version: negotiated.version,
          exchange,
          principals: [proposer.identity.party!, peer.identity.party!],
        };
        const proposalJws = await signStatement(
          proposer.actorKey,
          "awp-term-proposal+jws",
          proposal,
        );
        const acceptanceJws = await signStatement(peer.actorKey, "awp-term-agent-acceptance+jws", {
          type: "TermAgentAcceptance",
          issuer: peer.identity.actor,
          proposalDigest: digestOf(proposal),
          exchange,
        });
        const approvals =
          step.decision === "approve"
            ? await Promise.all(
                [proposer, peer].map((party) =>
                  signStatement(party.ownerKey, "awp-term-approval+jws", {
                    type: "TermApproval",
                    issuer: party.identity.party!,
                    proposalDigest: digestOf(proposal),
                    exchange,
                    term: negotiated.term,
                    decision: "approve",
                    validUntil: step.validUntil,
                  }),
                ),
              )
            : [];
        result = {
          receipt: await deliberation.record(proposalJws, acceptanceJws, approvals),
          proposalDigest: digestOf(proposal),
        };
        break;
      }
      case "payment-invoice": {
        const digest = template<string>(step.agreement);
        const agreement = required(runtime.heldPaymentAgreement(digest));
        const suite = selectedSettlement(configuration.layers.settlement, settlement);
        const invoiceId = await runtime.mintIdentifier();
        let objects = await suite.request(
          {
            agreement,
            invoice: invoiceId,
            account: step.account,
            dueDate: step.dueDate,
            ...(suite.id !== "rdf-order" && step.amount ? { amount: step.amount } : {}),
          },
          { party: cast.get(step.agent).identity.party ?? "" },
        );
        let facts = suite.lift(objects);
        if (suite.id === "rdf-order" && (step.amount || step.payee)) {
          facts = PaymentFacts.invoiceFor({
            id: invoiceId,
            agreement: digest,
            account: step.account,
            amount: step.amount ?? required(facts.amount),
            currency: required(facts.currency),
            payee: step.payee ?? required(facts.payee),
            dueDate: step.dueDate,
          });
          objects = await paymentObjects(facts, "Invoice");
        }
        const trace = suite.trace ? await suite.trace(objects) : await paymentTrace(facts);
        recorder.sink(parties.get(step.agent)?.traceId ?? step.agent).emit({
          part: "core",
          kind: "propose",
          caption: "The payee proposes the invoice under the accepted agreement.",
          settlement: trace,
        });
        result = {
          document: suite.id === "rdf-order" ? objects.objects[0]?.shown : carry(objects),
          agreement: digest,
          amount: facts.amount,
          currency: facts.currency,
          payee: facts.payee,
          account: facts.account,
          reference: facts.id,
        };
        break;
      }
      case "answer-price":
        result = await runtime.reportPrice(step.statement);
        break;
      case "facts":
        result = runtime.admittedStatements();
        break;
      case "email-send": {
        // A fresh nonce per path and step; derived so that traces stay reproducible.
        const nonce = step.challenge
          ? digestOf({ scenario: scenario.id, path, step: step.id })
              .replace(/^sha-256:/, "")
              .slice(0, 16)
          : undefined;
        fixtureEmailNonce = nonce;
        if (nonce) emailChallenges.set(step.mailbox, nonce);
        result = await runtime.sendEmail({
          taskId: `urn:scenario:${scenario.id}:${step.id}`,
          adapter: "urn:scenario:email",
          to: required(mailboxes.get(step.mailbox)).address,
          text: step.text,
          purpose: step.purpose,
          challenge: step.challenge,
        });
        break;
      }
      case "email-receive": {
        const reply = required(mailboxes.get(step.mailbox)).reply(step.index);
        const challenge = step.challenge ? emailChallenges.get(step.mailbox) : undefined;
        if (step.challenge && !challenge)
          throw new Error(`step ${step.id}: no challenge was sent to ${step.mailbox}`);
        const received = await runtime.receiveEmail({
          ...reply,
          ...(step.from ? { from: step.from } : {}),
          purpose: step.purpose,
          ...(challenge ? { challenge } : {}),
        });
        result = received;
        if (step.attachments?.length && received.ok) {
          // Brief 31 §2.5: the mailbox answers for an agent; what its reply attaches must be
          // signed by that agent's principal, and goes through the ordinary inbound checks.
          const bound = scenario.mailboxes.find((m) => m.party === step.mailbox)?.agent;
          const principal = bound ? parties.get(bound)?.actsFor : undefined;
          for (const id of step.attachments)
            if (!principal || scenario.statements.find((s) => s.id === id)?.issuer !== principal)
              throw new Error(
                `step ${step.id}: ${id} is not signed by the mailbox's agent's principal`,
              );
          result = {
            email: received,
            attachments: await runtime.admitStatements(
              step.attachments.map((id) => required(signed[id])),
              { task, taskId: task, purpose: step.purpose },
            ),
          };
        }
        break;
      }
      case "email-inbox":
        result = required(mailboxes.get(step.mailbox)).inbox();
        break;
      case "dataset-query": {
        const actor = cast.get(step.agent),
          grant = required(queryGrants[step.grant]),
          holder = datasetFor(step.holder, grant);
        const request = await signStatement(actor.actorKey, "awp-dataset-query+jws", {
          type: "DatasetQuery",
          id: `urn:query:${scenario.id}:${step.id}`,
          actor: actor.identity.actor,
          party: actor.identity.party,
          representation: actor.representationJws,
          at: now().toISOString(),
          grant,
          purpose: step.purpose,
          protocol: step.protocol,
          ...(step.subject === undefined ? {} : { subject: step.subject }),
          ...(step.coConsents === undefined
            ? {}
            : { coConsents: step.coConsents.map((id) => required(subjectConsents.get(id))) }),
        });
        const params = {
          holder: step.holder,
          request,
          ...(step.subject === undefined ? {} : { subject: step.subject }),
        };
        const taskId = `urn:scenario:${scenario.id}:${step.id}`;
        if (step.subject !== undefined) queryTasks.set(step.id, taskId);
        await runtime.runTask({
          taskId,
          kind: "dataset-query",
          plan: {
            adapter: "urn:scenario:dataset",
            key: `urn:scenario:${scenario.id}:${step.id}`,
            params,
            activityType: "urn:activity:dataset-query",
            intent: {
              action: "use",
              target: "urn:op:dataset-query",
              operation: "urn:op:dataset-query",
              recipient: holder.options.identity,
              purpose: step.purpose,
              conversation: `urn:scenario:${scenario.id}:${step.id}`,
              parameters: params,
            },
          },
        });
        const answer = capabilityAnswers[request] as
          | Awaited<ReturnType<LocalDatasetHolder["query"]>>
          | undefined;
        if (answer?.ok && step.subject !== undefined) {
          result = { ...answer, statement: decodeCompactPayload(answer.jws) };
        } else result = answer ?? null;
        break;
      }
      case "withdraw-subject-consent": {
        const consent = required(
          scenario.subjectConsents?.find((entry) => entry.id === step.consent),
        );
        const dataset = required(
          scenario.datasets.find(
            (d) => d.holder === step.holder && d.subjectPins?.includes(consent.signer),
          ),
        );
        const holder = required(datasets.get(step.holder)?.get(dataset.id));
        await holder.withdrawConsent(required(subjectConsents.get(step.consent)));
        result = { ok: true };
        break;
      }
      case "proof-request":
        {
          const rule = profile.rules.find((entry) => entry.id === step.rule);
          if (rule && "template" in rule && resultBindings.size) {
            const kinds = ruleInputs(rule);
            for (const [issuer, evidence] of resultBindings) {
              if (
                !rule.inputsFrom.includes(issuer) ||
                !kinds.every((kind) =>
                  profile.claims.some(
                    (claim) => claim.kind === kind && claim.sources.includes(issuer),
                  ),
                )
              )
                continue;
              await runtime.admitStatements(evidence, {
                task,
                taskId: task,
                purpose: step.purpose,
                subject: issuer,
                policyMetadata: true,
              });
            }
          }
          const request = runtime.issueDerivationRequest(step);
          result = {
            request,
            ...(await runtime.protocolStatement(
              "derivation.request",
              request as unknown as JsonObject,
              step.purpose,
            )),
          };
        }
        break;
      case "prove": {
        const request = template<DerivedRequest>(step.request);
        result = await runtime.proveDerived({
          ...step,
          request,
          inputs: step.inputs.map((id) => String(required(signed[id]).statement.id)),
          presentationSaltHex:
            step.method === SPARQ_ZK_QUERY.method
              ? queryPresentationSalts.get(digestOf([request.rule, request.subject]))
              : undefined,
        });
        break;
      }
      case "joint-action": {
        const party = required(jointParties.get(step.agent));
        if (step.action === "contribute") {
          const made = await party.contribute();
          if (made.ok && step.attack === "unsigned") {
            if (party.options.protocol.kind === "real")
              made.contribution.signature = Buffer.alloc(64, 0xa5).toString("base64url");
            else delete made.contribution.signature;
          }
          if (made.ok && step.attack === "off-roster") made.contribution.signature = "off-roster";
          result = made;
        } else if (step.action === "partial") result = await party.partial();
        else {
          const finished = await party.finish();
          result = finished;
          if (finished.ok && scenario.jointSession && jointFixed) {
            const record = {
              method: scenario.jointSession.method,
              session: jointFixed.session,
              outcome: finished.outcome,
              contributions: finished.contributions,
              attestations: finished.attestations,
              parties: (jointFixed.session.roster as JsonObject[]).map((p) => p.party),
              assumption: party.options.protocol.assumption,
            } as unknown as JsonObject;
            result = {
              ...finished,
              ...(await runtime.jointResult(scenario.jointSession.rule, record)),
            };
          }
        }
        break;
      }
      case "joint-send": {
        const peer = required(parties.get(step.peer)),
          operation = `urn:op:joint:${step.operation}`,
          spec = required(scenario.jointSession);
        let payload = template<JsonObject>(step.payload);
        if (step.operation === "partial" && jointFixed?.session.wire) {
          const p = payload.partial as JsonObject;
          const recipient = (jointFixed.session.roster as JsonObject[]).findIndex(
            (r) => r.party === cast.get(step.peer).identity.party,
          );
          const message = (p.messages as JsonObject[] | undefined)?.find(
            (m) => m.recipient === recipient,
          );
          if (recipient < 0 || !message)
            throw new Error("source-not-accepted: private partial recipient");
          payload = { ...payload, partial: { party: String(p.party), message } };
        }
        const input: JsonObject = {
          sessionId: required(jointFixed).session.sessionId as string,
          ...(step.operation === "open"
            ? {
                session: required(jointFixed).session,
                ruleDigest: required(jointFixed).ruleDigest,
                question: required(jointFixed).question,
              }
            : {}),
          ...payload,
        };
        const envelope = await runtime.protocolStatement("joint.message", input, spec.purpose);
        openings.set(step.agent, {
          action: "use",
          target: operation,
          operation,
          recipient: cast.get(step.peer).identity.party,
          purpose: spec.purpose,
          parameters: {},
          conversation: "urn:pending",
        });
        result = await runtime.startInvocation({
          peer: { actor: required(peer.actor), party: cast.get(step.peer).identity.party },
          operation: { id: operation, version: "0.1" },
          input: { items: [String(envelope.statement.id)] },
          evidence: [
            { role: "credential", format: "derivation+jws", value: envelope.jws },
            ...step.derivedEvidence.map((jws) => ({
              role: "credential" as const,
              format: "derivation+jws",
              value: template<string>(jws),
            })),
          ],
          purpose: spec.purpose,
          basis: { kind: "represented" },
          models: [],
          discover: false,
          configuration: configuration.pilotConfiguration,
        });
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "admit-derived": {
        const jws = template<string>(step.jws);
        const reference = (step.jws as Record<string, unknown> | null)?.$ref;
        const queryStep =
          step.queryStep ??
          (typeof reference === "string"
            ? /^steps\.([^.]+)\.jws$/.exec(reference)?.[1]
            : undefined);
        const taskId = (queryStep && queryTasks.get(queryStep)) || task;
        result = await runtime.admitStatements([{ jws }], {
          task,
          taskId,
          purpose: step.purpose,
          operation: step.operation,
          expectedSubject: step.subject,
        });
        break;
      }
      case "agreement-request": {
        const service = required(agreementServices.get(step.service)),
          actor = cast.get(step.agent);
        const request = await signStatement(actor.actorKey, "awp-agreement-request+jws", {
          type: "AgreementRequest",
          id: `urn:request:${scenario.id}:${step.id}`,
          agreement: service.definition.id,
          actor: actor.identity.actor,
          party: actor.identity.party,
          representation: actor.representationJws,
          at: now().toISOString(),
          operation: step.operation,
          termsDigest: step.termsDigest ?? digestOf(service.definition),
          evidence: step.evidence.map((id) => required(signed[id]).jws),
        });
        const params = { service: step.service, request };
        const run = await runtime.runTask({
          taskId: `urn:scenario:${scenario.id}:${step.id}`,
          kind: "agreement",
          plan: {
            adapter: "urn:scenario:agreement",
            key: `urn:scenario:${scenario.id}:${step.id}`,
            params,
            activityType: "urn:activity:agreement",
            intent: {
              action: "use",
              target: "urn:op:agreement",
              operation: "urn:op:agreement",
              recipient: service.options.identity,
              purpose: service.definition.terms.purpose,
              conversation: `urn:scenario:${scenario.id}:${step.id}`,
              parameters: params,
            },
          },
        });
        result = { run, service: capabilityAnswers[request] ?? null };
        break;
      }
      case "agreement-present": {
        const service = required(agreementServices.get(step.service));
        const credential = template<AgreementCredential>(step.credential);
        const presenter = required(
          agents.find((a) => parties.get(a.actsFor ?? "")?.identity === step.presenter),
        );
        const sender = cast.get(presenter.id);
        const presentation = await signStatement(
          sender.actorKey,
          "awp-agreement-presentation+jws",
          {
            type: "AgreementPresentation",
            actor: sender.identity.actor,
            party: sender.identity.party,
            at: now().toISOString(),
            representation: sender.representationJws,
            credentialDigest: digestOf(credential),
            audience: cast.get(step.agent).identity.actor,
            request: step.request,
          },
        );
        const params = {
          service: step.service,
          receiver: step.agent,
          credential: credential as unknown as JsonObject,
          presenter: step.presenter,
          presentation,
          request: step.request,
        };
        await required(runtimes.get(presenter.id)).runTask({
          taskId: `urn:scenario:${scenario.id}:${step.id}`,
          kind: "agreement-presentation",
          plan: {
            adapter: "urn:scenario:agreement-presentation",
            key: `urn:scenario:${scenario.id}:${step.id}`,
            params,
            activityType: "urn:activity:agreement-presentation",
            intent: {
              action: "distribute",
              target: "urn:op:agreement",
              operation: "urn:op:agreement",
              recipient: cast.get(step.agent).identity.party,
              purpose: service.definition.terms.purpose,
              conversation: `urn:scenario:${scenario.id}:${step.id}`,
              parameters: params,
            },
          },
        });
        result = capabilityAnswers[presentation] ?? null;
        break;
      }
      case "record-anchor": {
        const witness = runtimes.get(step.witness);
        if (!witness) throw new Error(`step ${step.id}: ${step.witness} does not run an agent`);
        const actor = cast.get(step.agent).identity;
        const head = runtime.recordHead();
        const from = step.interval && template<{ seq: number; hash: string }>(step.interval.from);
        const receipt = await witness.witnessRecordHead(
          {
            actor: actor.actor,
            party: required(actor.party),
            ...head,
            ...(!from ? { statement: runtime.recordStatementAt(head) } : {}),
            ...(step.interval && from
              ? {
                  interval: {
                    conversation: template<string>(step.interval.conversation),
                    from: { seq: from.seq, hash: from.hash },
                  },
                }
              : {}),
          },
          from ? runtime.legacyApprovalsForRecord(from, head) : [],
        );
        result = { ...head, receipt: receipt.jws };
        break;
      }
      case "record-segment": {
        const conversation = template<string>(step.conversation);
        let terminal = step.terminal
          ? template<{ seq: number; hash: string; receipt: string }>(step.terminal)
          : undefined;
        if (step.witness) {
          if (terminal || step.anchor)
            throw Error(`step ${step.id}: expected a whole record witness`);
          const head = runtime.recordHead();
          const actor = cast.get(step.agent).identity;
          const receipt = await required(runtimes.get(step.witness)).witnessRecordHead(
            {
              ...head,
              actor: actor.actor,
              party: required(actor.party),
              interval: { conversation, from: LEDGER_GENESIS },
            },
            runtime.legacyApprovalsForRecord(LEDGER_GENESIS, head),
          );
          terminal = { ...head, receipt: receipt.jws };
        }
        const segment = await runtime.exportRecord(
          conversation,
          step.anchor
            ? template<{ seq: number; hash: string; receipt: string }>(step.anchor)
            : undefined,
          terminal,
        );
        if (step.attack) {
          const payload = decodeCompactPayload(segment.jws) as unknown as {
            entries: { entry: { record: { type: string } } }[];
          };
          if (step.attack === "gap") payload.entries.splice(1, 1);
          else required(payload.entries[1]).entry.record.type = "tampered";
          segment.jws = await signStatement(
            cast.get(step.agent).actorKey,
            "awp-record-segment+jws",
            payload,
          );
        }
        result = { ...segment, ...(terminal ? { terminal } : {}) };
        break;
      }
      case "offgate-copy": {
        const original = required(signed[step.statement]);
        // This host fixture is the dishonest receiver's system outside its outbound gate.
        const system = outsideSystems.get(step.recipient) ?? new Map<string, JsonObject>();
        system.set(String(original.statement.id), structuredClone(original.statement));
        outsideSystems.set(step.recipient, system);
        const externalCopy = required(system.get(String(original.statement.id)));
        const observer = required(parties.get(step.observer));
        const statement = {
          id: `urn:observation:${scenario.id}:${step.id}`,
          issuer: observer.identity,
          claimType: "onward.observation",
          subject: step.recipient,
          method: "recorded-by-authority",
          asOf: now().toISOString(),
          receiver: cast.get(step.agent).identity.party,
          dataDigest: digestOf(externalCopy),
        };
        result = {
          jws: await signClaim(required(sourceKeys.get(step.observer)), statement),
          digest: digestOf(externalCopy),
        };
        break;
      }
      case "forum-claim":
      case "forum-answer": {
        const service = required(forum);
        const actor = cast.get(step.agent);
        const source = required(parties.get(required(parties.get(step.agent)?.actsFor))).identity;
        const request =
          step.type === "forum-claim"
            ? {
                type: "ForumClaim",
                id: step.case,
                actor: actor.identity.actor,
                party: source,
                respondent: required(parties.get(step.respondent)).identity,
                conversation: template<string>(step.conversation),
                segment: template<string>(step.segment),
                allegation: step.allegation,
                ...(step.answerThrough ? { answerThrough: template(step.answerThrough) } : {}),
                ...(step.observation ? { observation: template<string>(step.observation) } : {}),
                ...(step.agreement
                  ? { agreement: runtime.agreementProof(template<string>(step.agreement)) }
                  : {}),
                ...(step.persons ? { persons: step.persons } : {}),
                at: now().toISOString(),
              }
            : {
                type: "ForumAnswer",
                case: step.case,
                actor: actor.identity.actor,
                party: source,
                request: required(service.requestFor(step.case)),
                segment: template<string>(step.segment),
                at: now().toISOString(),
              };
        // The runtime derives the disclosure list from these exact signed bytes.
        const anchored = (
          decodeCompactPayload(template<string>(step.segment)) as { anchor?: { seq?: unknown } }
        ).anchor?.seq;
        const recordFrom = typeof anchored === "number" ? anchored : undefined;
        const operation =
          step.type === "forum-claim" ? "urn:op:forum-claim" : "urn:op:forum-answer";
        const recipient =
          step.type === "forum-claim" && step.route === "register"
            ? registeredForum(
                runtime.admittedStatements(),
                required(parties.get(step.respondent)).identity,
                service,
              )
            : service.identity;
        const purpose = "urn:purpose:redress";
        const proofGrants = [];
        if (step.proofOwners?.length) {
          const inventory = await runtime.recordReleaseProofs(
            recordSegmentSchema.parse(decodeCompactPayload(request.segment)),
            "agreement" in request ? request.agreement : undefined,
            recordFrom !== undefined
              ? undefined
              : {
                  segment: request.segment,
                  observation: "observation" in request ? request.observation : undefined,
                },
          );
          for (const { digest, issuer } of inventory?.proofs ?? []) {
            const owner = step.proofOwners
              .map((name) => ({ agent: cast.agents.get(name), party: parties.get(name) }))
              .find(({ agent, party }) => (agent?.identity.party ?? party?.identity) === issuer);
            const ownerKey =
              owner?.agent?.ownerKey ?? (owner?.party && sourceKeys.get(owner.party.id));
            if (ownerKey)
              proofGrants.push(
                await signStatement(ownerKey, RECORD_PROOF_GRANT_TYP, {
                  issuer,
                  digest,
                  holder: actor.identity.actor,
                  recipient,
                  purpose,
                  validUntil: new Date(now().getTime() + 3_600_000).toISOString(),
                }),
              );
          }
        }
        const params = {
          ...(proofGrants.length ? { proofGrants } : {}),
          ...(recordFrom !== undefined ? { recordFrom } : {}),
          evidence: [],
          operation: step.type === "forum-claim" ? "submit" : "answer",
          request: await signStatement(
            actor.actorKey,
            step.type === "forum-claim" ? "awp-forum-claim+jws" : "awp-forum-answer+jws",
            request,
          ),
        };
        result = await runtime.runTask({
          taskId: `urn:scenario:${scenario.id}:${step.id}`,
          kind: "record-release",
          plan: {
            adapter: "urn:scenario:forum",
            key: `urn:scenario:${scenario.id}:${step.id}`,
            params,
            activityType: "urn:activity:record-release",
            intent: {
              action: "distribute",
              operation,
              target: operation,
              recipient,
              purpose: "urn:purpose:redress",
              conversation: `urn:scenario:${scenario.id}:${step.id}`,
              parameters: params,
            },
          },
        });
        break;
      }
      case "forum-audit":
        result = await required(forum).audit();
        break;
      case "host-publish": {
        const host = required(parties.get(step.host));
        const items = [
          ...step.statements.map((id) => required(signed[id]).jws),
          ...step.decisions.map((id) => required(required(forum).decisionFor(id))),
        ];
        const params = {
          host: step.host,
          evidence: items.map((jws) => String((decodeCompactPayload(jws) as { id?: unknown }).id)),
          items,
        };
        const key = `urn:scenario:${scenario.id}:${step.id}`;
        result = await runtime.runTask({
          taskId: key,
          kind: "publication",
          plan: {
            adapter: "urn:scenario:host",
            key,
            params,
            activityType: "urn:activity:publication",
            intent: {
              action: "distribute",
              operation: step.operation,
              target: step.operation,
              recipient: host.identity,
              purpose: step.purpose,
              conversation: key,
              parameters: params,
            },
          },
        });
        break;
      }
      case "pod-store": {
        for (const statement of step.statements)
          await runtime.storeInEvidencePod(String(required(signed[statement]).statement.id));
        const sink = recorder.sink(parties.get(step.agent)?.traceId ?? step.agent);
        const entry = sink.linked ? required(ledgers.get(step.agent)).entries().at(-1) : undefined;
        sink.emit({
          part: "record",
          kind: "record",
          ...(entry ? { linkedInputs: [recordLink(entry)] } : {}),
          caption:
            "The admitted balance statement is stored unchanged in Sam’s private evidence pod.",
        });
        break;
      }
      case "reference-read":
        result = await runtime.readByReference(step.item, step.purpose);
        enqueue(step.agent, result as StepResult);
        break;
      case "withdraw-access":
        await runtime.withdrawAccess(String(required(signed[step.statement]).statement.id));
        break;
      case "host-fetch":
        // The host vouches for nothing: every item it serves goes through this agent's
        // own five inbound checks.
        result = await runtime.admitStatements(
          [...(hosted.get(step.host)?.values() ?? [])].flat().map((jws) => ({ jws })),
          { task, taskId: task, purpose: step.purpose },
        );
        break;
      case "forum-decision":
        result = await runtime.admitStatements(
          [{ jws: required(required(forum).decisionFor(step.case)) }],
          { task, taskId: task, purpose: "urn:purpose:redress" },
        );
        break;
      case "general-duties":
        if (step.event) runtime.triggerDuties(step.event);
        if (step.discharge) {
          result = await runtime.dischargeDuties();
          enqueue(step.agent, result as StepResult);
        } else result = runtime.auditDuties();
        break;
      case "instruct":
        runtime.instruct(step.text);
        break;
      case "revoke-mandate":
        result = await runtime.revokeMandate();
        break;
      case "principal-stop": {
        const principal = cast.get(step.agent);
        result = await runtime.stop(
          await signPrincipalInstruction(principal.ownerKey, {
            type: "PrincipalInstruction",
            action: "stop",
            sequence: step.sequence,
            issuer: principal.identity.party,
            actor: principal.identity.actor,
            issuedAt: now().toISOString(),
            validUntil: new Date(clock + 3_600_000).toISOString(),
          }),
        );
        break;
      }
      case "admit":
        result = await runtime.admitStatements(
          step.statements.map((id) => required(signed[id])),
          {
            subject: step.subject,
            purpose: step.purpose,
            task: task,
            taskId: task,
            operation: step.operation,
          },
        );
        break;
      case "start": {
        const peer = required(parties.get(step.peer));
        const operation = required(profile.operations.find((o) => o.id === step.operation));
        const base = {
          peer: {
            actor: required(peer.actor),
            party: required(parties.get(required(peer.actsFor))).identity,
          },
          operation: { id: operation.id, version: operation.version },
          models: step.models ?? operation.models,
          discover: step.discover,
          configuration:
            step.configuration === "public-read"
              ? CONFIG_PUBLIC
              : preferredConfiguration(required(parties.get(step.agent)), peer, configuration),
          evidence: [
            ...step.evidence.map((id) => required(signed[id]).evidence),
            ...step.derivedEvidence.map((jws) => ({
              role: "credential" as const,
              format: scenario.requiredMethods.length ? "derivation+jws" : "jws-compact",
              value: template<string>(jws),
            })),
          ],
          content: step.content.map((part) => ({ ...part, digest: digestContent(part.bytes) })),
        };
        const contents = template<JsonObject>(step.contents);
        openings.set(step.agent, step.intent);
        result =
          step.kind === "propose"
            ? await runtime.startNegotiation({ ...base, terms: contents })
            : await runtime.startInvocation({
                ...base,
                input: contents,
                basis: step.basis ?? { kind: "represented" },
                ...(step.purpose ? { purpose: step.purpose } : {}),
              });
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "receive": {
        let item: { from: string; out: OutboundMessage };
        if (step.redeliver) {
          const previous = deliveries.get(step.redeliver);
          if (!previous || previous.to !== step.agent || (step.from && step.from !== previous.from))
            throw new Error(`${step.id}: no earlier delivery ${step.redeliver} to ${step.agent}`);
          item = previous;
        } else {
          const position = queue.findIndex(
            (item) =>
              (item.out.toActor === required(parties.get(step.agent)).actor ||
                (!item.out.toActor && !!step.from && item.from === step.from)) &&
              (!step.from || item.from === step.from),
          );
          if (position < 0)
            throw new Error(
              `${step.id}: no queued message to ${step.agent}; last decision ${recorder.events().findLast((e) => e.kind === "decision")?.reason ?? "none"}`,
            );
          item = required(queue.splice(position, 1)[0]);
          const disclosure = required(runtimes.get(item.from)).disclosureHold(item.out.id);
          if (disclosure.protected && !disclosure.holds)
            throw new Error(`local transmission refused: ${disclosure.reason}`);
        }
        responses.set(step.agent, { reply: step.reply, agreementPlan: step.agreementPlan });
        let wire = structuredClone(item.out.wire);
        let hostileMessage = structuredClone(item.out.message);
        const injections = scenario.inject.filter((i) => i.step === step.id);
        for (const [index, injection] of injections.entries()) {
          const target = injection.target !== "wire" ? structuredClone(hostileMessage) : wire;
          let at: Record<string, unknown> =
            injection.target === "body"
              ? ((target as { body: unknown }).body as Record<string, unknown>)
              : (target as unknown as Record<string, unknown>);
          for (const key of injection.path.slice(0, -1)) {
            if (
              ["__proto__", "constructor", "prototype"].includes(key) ||
              !at[key] ||
              typeof at[key] !== "object"
            )
              throw new Error("invalid injection path");
            at = at[key] as Record<string, unknown>;
          }
          const last = injection.path.at(-1);
          if (!last || ["__proto__", "constructor", "prototype"].includes(last))
            throw new Error("invalid injection path");
          at[last] = template<Json>(injection.value);
          if (injection.target !== "wire") {
            hostileMessage = target as typeof hostileMessage;
            if (!injection.resign)
              throw new Error("body injection requires explicit hostile re-signing");
            // A kind and its body can change together. Sign the complete message before any
            // subsequent wire edits, without serialising intermediate message shapes.
            const next = injections[index + 1];
            if (next && next.target !== "wire") continue;
            const config = configurationById(hostileMessage.configuration);
            const signer = injection.resign === true ? item.from : injection.resign;
            const key = cast.get(signer).actorKey;
            wire = await writeMessagePacket(MessageNode.toNode(hostileMessage), {
              suite:
                config?.integrity.status === "selected" &&
                config.integrity.mechanism === "data-integrity"
                  ? "data-integrity"
                  : "jws",
              key,
              verificationMethod: "urn:awp:key:" + key.kid,
              created: hostileMessage.createdAt,
            });
          } else wire = target as typeof wire;
        }
        for (const fault of scenario.documentFaults.filter((fault) => fault.step === step.id))
          wire = alterDocumentForTest(wire, fault.kind);
        if (scenario.evidenceFaults.some((fault) => fault.step === step.id)) {
          hostileMessage = {
            ...hostileMessage,
            evidence: (hostileMessage.evidence ?? []).map((e) =>
              e.format === "selective-disclosure+jws"
                ? { ...e, value: changeSelectiveSalt(e.value) }
                : e,
            ),
          };
          const key = cast.get(item.from).actorKey;
          wire = await writeMessagePacket(MessageNode.toNode(hostileMessage), {
            suite: "jws",
            key,
            verificationMethod: "urn:awp:key:" + key.kid,
            created: hostileMessage.createdAt,
          });
        }
        if (step.stripSignature)
          wire = await writeMessagePacket(MessageNode.toNode(hostileMessage), { unsigned: true });
        if (redeliverySources.has(step.id))
          deliveries.set(step.id, {
            from: item.from,
            to: step.agent,
            out: { ...item.out, wire, message: hostileMessage },
          });
        if (step.outboundAtStep)
          recorder.label((who, event, current) =>
            who === (required(parties.get(step.agent)).traceId ?? step.agent) &&
            (event.part === "core" || event.part === "outbound-gate")
              ? required(step.outboundAtStep)
              : current,
          );
        if (directHttp) {
          result = await directHttp.deliver(
            item.from,
            step.agent,
            item.out,
            wire,
            !!step.redeliver,
          );
        } else {
          const carried = options.alternative
            ? await carriage.carry(item.out, wire, item.from, step.agent, step.id)
            : { input: wire, binding: "direct-local/0.1" };
          result = await runtime.receive(carried.input, { binding: carried.binding });
        }
        recorder.label(undefined);
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "approve": {
        const reference = step.step && approvalReferences.get(step.step);
        if (step.step && (!reference || reference.agent !== step.agent))
          throw new Error(`${step.id}: no approval reference ${step.step} for ${step.agent}`);
        const pending = reference ? reference.pending : runtime.pendingApprovals()[0];
        if (!pending) throw new Error(`${step.id}: no pending approval`);
        if (trackRefusedEffect) effectIntent = pending.intent;
        if (trackApprovals && step.decision === "approve") approvedDigest = pending.actionDigest;
        result = await runtime.submitApproval(
          await cast.approval(
            step.agent,
            pending.actionDigest,
            pending.conversation,
            step.decision,
            step.note,
            reference ? reference.payment : runtime.paymentApprovalBinding(pending.actionDigest),
          ),
          { evidence: step.evidence.map((id) => required(signed[id]).evidence) },
        );
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "message":
        if (step.kind === "refuse") {
          if (Object.keys(step.body).length || step.intent || step.evidence.length)
            throw new Error(`${step.id}: a scripted withdrawal takes no body, intent or evidence`);
          result = await runtime.withdrawOffer(template<Iri>(step.conversation));
          enqueue(step.agent, result as StepResult);
          break;
        }
        try {
          result = await runtime.sendMessage(template<Iri>(step.conversation), {
            kind: step.kind,
            body: template<JsonObject>(step.body),
            ...(step.intent ? { intent: template<ActionIntent>(step.intent) } : {}),
            evidence: step.evidence.map((id) => required(signed[id]).evidence),
          } as OutboundPlan);
          enqueue(step.agent, result as StepResult);
        } catch (error) {
          // sendMessage throws on a principal stop, after recording the actual gate decision.
          if (
            step.kind !== "accept" ||
            !(error instanceof Error) ||
            error.message !== "stopped-by-principal"
          )
            throw error;
          result = { disposition: "rejected", reason: error.message, outbound: [] };
        }
        break;
      case "reply": {
        const request = required(outputs[step.step]) as StepResult;
        const conversation = required(runtime.conversation(required(request.conversation)));
        const operation = required(conversation.operation).id;
        const inReplyTo = required(request.messageId);
        result = await runtime.sendMessage(conversation.id, {
          kind: "reply",
          inReplyTo,
          digest: required(request.messageDigest),
          text: step.text,
          intent: {
            action: "use",
            operation,
            target: operation,
            recipient: conversation.peer.party,
            conversation: conversation.id,
            purpose: step.purpose,
            parameters: { inReplyTo, contentDigest: digestContent(step.text) },
          },
        });
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "effect":
        effectIntent = template<ActionIntent>(step.intent);
        result = await runtime.runTask({
          taskId: step.taskId ?? `urn:scenario:${scenario.id}:${step.id}`,
          kind: "scripted-effect",
          ...(step.origin
            ? { origin: template<import("../gates/outbound.js").ProposalOrigin>(step.origin) }
            : {}),
          plan: {
            adapter: step.adapter ?? "urn:scenario:effect",
            key: `urn:scenario:${scenario.id}:${step.id}`,
            intent: effectIntent,
            params: template<JsonObject>(step.params),
            activityType: step.activityType,
          },
        });
        break;
      case "request-structured": {
        const request = runtime.structuredRequest(step.claimType);
        const source = required(
          agents.find((a) => parties.get(a.actsFor ?? "")?.identity === request.source),
        );
        const operation = required(
          profile.operations.find((o) => o.id === "urn:op:structured-form"),
        );
        openings.set(step.agent, {
          action: "use",
          operation: operation.id,
          target: operation.id,
          recipient: request.source,
          purpose: operation.purposes[0],
          parameters: { claimType: request.claimType },
        });
        result = await runtime.startInvocation({
          peer: { actor: required(source.actor), party: request.source },
          operation,
          input: { claimType: request.claimType },
          basis: { kind: "represented" },
          purpose: operation.purposes[0],
          models: [],
          configuration: configuration.pilotConfiguration,
        });
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "read-content":
        result = await runtime.readContent(step.part, step.subject, (part) => {
          void part;
          return structuredClone(step.output);
        });
        break;
      case "reading":
        result = await runtime.recordReading({
          task,
          originalDigest: template<string>(step.originalDigest),
          claimType: step.claimType,
          subject: step.subject,
          value: template<Json>(step.value),
        });
        break;
      case "derive":
        result = await runtime.derive(step);
        break;
      case "assess":
        result = await runtime.assess({ ...step, agreement: template<Iri>(step.agreement) });
        break;
      case "organisation-approve": {
        const pending = required(runtime.pendingApprovals()[0]);
        if (trackRefusedEffect) effectIntent = pending.intent;
        const signer = required(parties.get(step.signer));
        const signingAgent = cast.agents.get(step.signer);
        const payload = {
          type: "OrganisationApproval",
          id: ids("approval")(),
          signer: signingAgent?.identity.party ?? signer.identity,
          actor: required(parties.get(step.agent)?.actor),
          actionDigest: pending.actionDigest,
          conversation: pending.conversation,
          issuedAt: now().toISOString(),
          validUntil: new Date(clock + 60_000).toISOString(),
        };
        result = await runtime.submitOrganisationApproval(
          await signStatement(
            signingAgent?.actorKey ?? required(sourceKeys.get(step.signer)),
            "awp-organisation-approval+jws",
            payload,
          ),
        );
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "trust-decision": {
        const [id, pending] = required(Object.entries(runtime.pendingTrustRequests())[0]);
        const approval = await cast.approval(
          step.agent,
          pending.digest,
          pending.message.conversation,
          step.decision,
        );
        result = await runtime.submitTrustDecision(id, approval);
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "assert": {
        const actual = template(step.actual);
        const expected = template(step.expected);
        if (
          !(step.operator === "includes"
            ? Array.isArray(actual) && actual.some((value) => isDeepStrictEqual(value, expected))
            : isDeepStrictEqual(actual, expected))
        )
          throw new Error(
            `${step.id}: assertion differs: ${JSON.stringify(template(step.actual))}`,
          );
        result = true;
        break;
      }
      case "show-mandate":
        runtime.showMandate();
        break;
      case "mint":
        result = await runtime.mintIdentifier();
        break;
      case "pending": {
        const pending = required(runtime.pendingApprovals()[0]);
        approvalReferences.set(step.id, {
          agent: step.agent,
          pending,
          payment: runtime.paymentApprovalBinding(pending.actionDigest),
        });
        result = pending;
        break;
      }
      case "conversation":
        result = required(runtime.conversation(template<string>(step.conversation)));
        break;
      case "retry-challenge":
        result = await runtime.retryChallenge(template<string>(step.conversation));
        enqueue(step.agent, result as StepResult);
        break;
      case "invoke-agreement": {
        const operation = required(profile.operations.find((o) => o.id === step.operation));
        result = await runtime.invokeUnderAgreement({
          conversation: template<string>(step.conversation),
          operation: { id: operation.id, version: operation.version },
          input: template<JsonObject>(step.input),
          purpose: step.purpose,
          evidence: step.evidence.map((id) => required(signed[id]).evidence),
        });
        enqueue(step.agent, result as StepResult);
        break;
      }
      case "receipt":
        result = await runtime.sendReceipt(template<string>(step.conversation), {
          activity: template<string>(step.activity),
          outcome: step.outcome,
          observed: template<JsonObject>(step.observed),
          final: step.final,
        });
        enqueue(step.agent, result as StepResult);
        break;
      case "issue": {
        const issuer = required(parties.get(step.issuer));
        const value = template<JsonObject>(step.value);
        const identity = issuer.actsFor
          ? required(parties.get(issuer.actsFor)).identity
          : issuer.identity;
        if (value.issuer !== identity)
          throw new Error("issuer-only source cannot sign for another organization");
        const key =
          step.signer === "unregistered"
            ? await testKey(`engine/${scenario.id}/unregistered/${step.id}`)
            : cast.agents.has(issuer.id)
              ? cast.get(issuer.id).ownerKey
              : sourceKeyAt(issuer.id, value.issuedAt);
        const jws = await signClaim(key, value);
        const item = {
          jws,
          wireDigest: digestBytes(jws),
          statement: value,
          evidence: { role: "credential" as const, format: "jws-compact", value: jws },
        };
        signed[step.id] = item;
        if (settlement.id === "ap2" && step.id === "provider-receipt-statement")
          await runtime.admitStatements([item], {
            task,
            taskId: task,
            purpose: "urn:purpose:valuation",
          });
        result = item;
        break;
      }
      case "underwriting-handover": {
        const store = required(stores.get(step.store));
        const peer = required(parties.get(step.peer));
        const peerParty = required(parties.get(required(peer.actsFor))).identity;
        const conversation = required(runtime.conversation(template<string>(step.conversation)));
        const agreement = required(
          runtime.agreements().find((a) => a.id === conversation.agreement),
        );
        const request = {
          agent: required(parties.get(step.agent)).actor as string,
          action: "distribute" as const,
          items: step.items,
          purpose: step.purpose,
          recipient: peerParty,
        };
        const read = store.request(request);
        const annual = read.items?.find((i) => i.claimType === "income.gross.annual.derived");
        const deposit = read.items?.find((i) => i.claimType === "deposit.balance");
        const onward = (agreement.terms.onward as JsonObject[] | undefined)?.find(
          (o) => o.recipient === peerParty && o.purpose === step.purpose,
        );
        if (
          read.decision !== "permit" ||
          !annual ||
          !deposit ||
          read.items?.length !== 2 ||
          !onward ||
          !(onward.fields as Json[]).includes("annualGrossIncome") ||
          !(onward.fields as Json[]).includes("depositBalance") ||
          read.items.some((i) => i.grant.id !== `${agreement.id}#grant`)
        ) {
          result = {
            permitted: false,
            reason: read.decision === "permit" ? "excessive-scope" : "not-authorised",
          };
          break;
        }
        const application = agreement.terms.application as JsonObject;
        const rule = annual.grant.policy.permissions?.find(
          (p) =>
            p.action === "distribute" &&
            p.constraints?.some(
              (c) =>
                c.leftOperand === "recipient" &&
                (Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand]).includes(
                  peerParty,
                ),
            ),
        );
        if (!rule?.id) throw new Error("onward grant has no rule identity");
        if (!conversation.operation) throw new Error("source conversation has no operation");
        const sourceOperation = `${conversation.operation.id}@${conversation.operation.version}`;
        runtime.domainState(`${sourceOperation}:stored:${conversation.id}`);
        runtime.domainState(`${sourceOperation}:grant:${conversation.id}`);
        const terms = underwritingTermsFor({
          applicationRef: String(agreement.terms.applicationId),
          annualGrossIncome: Number((annual.data as JsonObject).value),
          derivedFrom: [annual.id],
          depositBalance: Number((deposit.data as JsonObject).balance),
          loanAmount: Number(application.loanAmount),
          propertyPrice: Number(application.propertyPrice),
          consumerAgreement: agreement.id,
          onwardRule: rule.id,
          lender: required(parties.get(required(parties.get(step.agent)?.actsFor))).identity,
        });
        const operation = required(profile.operations.find((o) => o.id === step.operation));
        const sent = await runtime.startNegotiation({
          peer: { actor: required(peer.actor), party: peerParty },
          operation: { id: operation.id, version: operation.version },
          models: operation.models,
          terms: terms as unknown as JsonObject,
          conditions: [
            {
              kind: `${PURPOSE_STORE_RELEASE_CONDITION}/${step.store}`,
              ref: {
                ...request,
                revisions: Object.fromEntries(read.items.map((i) => [i.id, i.revision ?? ""])),
              },
            },
          ],
        });
        result = { ...sent, permitted: true, consumerAgreement: agreement.id, onwardRule: rule.id };
        enqueue(step.agent, sent);
        break;
      }
      case "store-request":
        result = required(stores.get(step.store)).request(
          template<import("../domains/purpose-store.js").AccessRequest>(step.request),
        );
        break;
      case "store-assess": {
        const store = required(stores.get(step.store));
        const plan = required(profile.storeAssessments.find((p) => p.id === step.assessment));
        if (plan.purpose !== step.purpose)
          throw new Error("assessment purpose differs from profile");
        const conversation = required(runtime.conversation(template<string>(step.conversation)));
        const agreement = required(
          runtime.agreements().find((a) => a.id === conversation.agreement),
        );
        const application = agreement.terms.application as JsonObject;
        if (
          agreement.terms.purpose !== plan.purpose ||
          store.organisation !== runtime.identity.party
        )
          throw new Error("assessment is outside the actual agreement or store owner");
        const read = store.request({
          agent: step.assessor,
          action: "read",
          items: step.items,
          purpose: step.purpose,
        });
        if (read.decision !== "permit") throw new Error(`assessment store denied: ${read.reason}`);
        if (
          read.items?.length !== 2 ||
          read.items.some(
            (i) => i.grant.id !== `${agreement.id}#grant` || i.subject !== application.applicant,
          )
        )
          throw new Error("assessment inputs do not belong to this consumer agreement");
        const sourceAnnual =
          configuration.id === "authenticity-selective-disclosure"
            ? (read.items?.find(
                (i) =>
                  i.claimType === "income.gross.annual" &&
                  scenario.selectiveCredentials.some(
                    (credential) => required(parties.get(credential.issuer)).identity === i.source,
                  ),
              )?.data as JsonObject | undefined)
            : undefined;
        const annual =
          sourceAnnual && typeof sourceAnnual.annualGrossIncome === "number"
            ? { ...sourceAnnual, value: sourceAnnual.annualGrossIncome, assurance: "by-source" }
            : (read.items?.find((i) => i.claimType === "income.gross.annual.derived")?.data as
                | JsonObject
                | undefined);
        const deposit = read.items?.find((i) => i.claimType === "deposit.balance")?.data as
          | JsonObject
          | undefined;
        if (
          !annual ||
          (!(sourceAnnual && annual.assurance === "by-source") &&
            annual.rule !== plan.annualRule) ||
          !deposit ||
          typeof annual.value !== "number" ||
          typeof deposit.balance !== "number" ||
          typeof application.loanAmount !== "number" ||
          typeof application.propertyPrice !== "number"
        )
          throw new Error("incomplete assessment inputs");
        const eligible =
          application.loanAmount / annual.value <= plan.maxLoanIncomeRatio &&
          deposit.balance >= application.propertyPrice - application.loanAmount;
        const output = {
          eligible,
          status: eligible ? "indicatively-eligible" : "not-eligible",
          amount: eligible ? application.loanAmount : 0,
        };
        const receipt = {
          assessment: plan.id,
          ruleDigest: digestOf(plan),
          agreement: agreement.id,
          purpose: plan.purpose,
          inputDigests: read.items.map((i) => ({ id: i.id, digest: digestOf(i.data) })),
          outputDigest: digestOf(output),
          kept: ["output"],
          discardedAssessmentInputs: true,
          at: now().toISOString(),
        };
        required(ledgers.get(step.agent)).append(
          { type: "assessment-receipt", ...receipt },
          now().toISOString(),
        );
        result = { ...output, receipt };
        break;
      }
      case "record":
        result = runtime.checkRecord(required(ledgers.get(step.agent)).entries());
        break;
      case "record-audit":
        result = await runtime.auditRecord();
        break;
      case "read-reference": {
        const reference = template<ResourceReference>(step.reference);
        const holder = holders.get(reference.ref);
        const malicious =
          step.alterOriginal && holder
            ? {
                read: async (ref: ResourceReference, request: string) => {
                  const answer = await holder.read(ref, request);
                  if (!answer.ok || !answer.originals) return answer;
                  const envelope = decodeCompactPayload(answer.jws);
                  const original = decodeCompactPayload((envelope.statements as string[])[0] ?? "");
                  original.allergy = "altered-by-holder";
                  const declaration = required(
                    scenario.resources.find((r) => r.ref === reference.ref),
                  );
                  const key = required(sourceKeys.get(declaration.holder));
                  envelope.statements = [await signStatement(key, TYP.statement, original)];
                  envelope.statementDigest = digestOf(original);
                  return {
                    ...answer,
                    jws: await signStatement(key, "awp-original-statements+jws", envelope),
                  };
                },
              }
            : holder;
        result = await runtime.readReference(reference, malicious, step.purpose, step.item);
        break;
      }
      case "notifications":
        result = await runtime.dischargeNotifications();
        enqueue(step.agent, result as StepResult);
        break;
      case "duties":
        result = runtime.notificationDuties();
        break;
      case "agreement-ended":
        await runtime.recordAgreementEnded(template<string>(step.agreement), step.condition);
        break;
      case "remove-expired":
        result = await runtime.removeExpiredRecord();
        break;
      case "advance":
        clock += step.milliseconds;
        for (const runtime of runtimes.values()) runtime.notificationDuties();
        break;
    }
    if (recordMirror && !(await recordMirror.flush()))
      throw new Error("The principal record mirror is unavailable after a completed step");
    outputs[step.id] = result ?? null;
    const events = recorder.events().slice(firstEvent);
    const statementId = (id: string) => String(signed[id]?.statement.id ?? id);
    const descriptor = describeStep(step, statementId);
    // A receive step's scripted reply has not run when the inbound gate makes its decision.
    const inboundDescriptor =
      step.type === "receive" && step.reply
        ? describeStep({ ...step, reply: undefined }, statementId)
        : descriptor;
    for (const event of events)
      steps.set(event.seq, {
        id: step.id,
        descriptor: event.part === "inbound-gate" ? inboundDescriptor : descriptor,
        at: new Date(clock).toISOString(),
      });
    if (step.type === "admit") {
      const decisions = events.filter(
        (event) =>
          event.agent === traceAgent && event.part === "inbound-gate" && event.kind === "decision",
      );
      // The gate decides each item in order before checking precedence across admitted items.
      const count = step.statements.length;
      if (
        decisions.length !== count &&
        !(
          decisions.length === count + 1 &&
          ["ask-more", "admit"].includes(decisions[count]?.outcome ?? "")
        )
      )
        throw new Error(
          `step ${step.id}: standalone gate decisions do not match the offered statements`,
        );
    }
    const outboundDecisions = events.filter(
      (event) =>
        event.agent === traceAgent && event.part === "outbound-gate" && event.kind === "decision",
    );
    if (previouslyCompleted) {
      const completed = new Set(
        runtime
          .effectStates()
          .filter(
            (effect) => effect.conclusion === "completed" && !previouslyCompleted.has(effect.key),
          )
          .map((effect) => effect.intentDigest),
      );
      const support = effectIntent?.parameters.support;
      for (const event of outboundDecisions) {
        if (event.outcome !== "go" || !event.effectRelease || !event.actionDigest) continue;
        const effectCompleted = completed.has(event.actionDigest);
        if (options.collectEffects && effectCompleted) effectReleases.add(event.seq);
        if (
          (trackRefusedEffect || effectCompleted) &&
          effectIntent &&
          event.actionDigest === actionDigest(effectIntent) &&
          Array.isArray(support)
        )
          effectSupport.set(
            event.seq,
            support.filter((item): item is string => typeof item === "string"),
          );
      }
    }
    if (trackApprovals) {
      const held = runtime.pendingApprovals();
      const newPending = held.filter(
        ({ actionDigest }) => !previousPending.some((p) => p.actionDigest === actionDigest),
      );
      const asks = outboundDecisions.filter((event) => event.outcome === "ask-principal");
      const ask = asks.at(0);
      const pending = newPending.at(0);
      if (
        asks.length === 1 &&
        newPending.length === 1 &&
        ask &&
        pending &&
        ask.actionDigest === pending.actionDigest
      )
        pendingAsks.set(`${traceAgent}|${pending.actionDigest}`, ask.seq);

      // submitApproval signs the exact pending digest and resumes its own continuation.
      // Require that reply and its first gate decision in this call before excluding the ask.
      const reply = events.find(
        (event) =>
          event.agent === traceAgent &&
          event.kind === "principal-reply" &&
          event.approvalDecision === "approve" &&
          event.actionDigest === approvedDigest,
      );
      if (approvedDigest && reply) {
        const released = outboundDecisions.find((event) => event.seq > reply.seq);
        const ask = pendingAsks.get(`${traceAgent}|${approvedDigest}`);
        if (
          ask !== undefined &&
          released?.outcome === "go" &&
          released.actionDigest === approvedDigest
        )
          approvedAsks.add(ask);
      }
      for (const { actionDigest } of previousPending) {
        if (!held.some((pending) => pending.actionDigest === actionDigest))
          pendingAsks.delete(`${traceAgent}|${actionDigest}`);
      }
    }
    if (step.segmentEnd) recorder.segmentEnd(step.segmentEnd);
    if (scenario.stopAfter === step.id) {
      recorder.segmentEnd("payment");
      break;
    }
  }
  if (recordMirror && !(await recordMirror.flush()))
    throw new Error("The final principal record could not be mirrored");
  await recorder.complete();
  const linked = recorder.linkedViews();
  const trace: TraceFile = {
    schema: TRACE_SCHEMA,
    useCase: scenario.useCase ?? scenario.id,
    path:
      options.pathKind === "main"
        ? (scenario.cataloguePath ?? "main")
        : {
            index: scenario.branches.findIndex((b) => b.id === path) + 1,
            what: required(scenario.branches.find((b) => b.id === path)).what,
          },
    parties: scenario.parties.map((p) => ({ id: p.id, name: partyName(p) })),
    scenario: {
      id: options.pathKind === "main" ? scenario.id : `${scenario.id}--${path}`,
      title:
        options.pathKind === "main"
          ? scenario.title
          : `${scenario.title}: ${required(scenario.branches.find((b) => b.id === path)).what}`,
      steps: Object.fromEntries(
        Object.entries(
          scenario.traceSteps ??
            Object.fromEntries(
              scenario.script.map((step, i) => [String(step.atStep ?? i + 1), step.id]),
            ),
        ).map(([id, caption]) => [id, /[.!?]$/.test(caption) ? caption : `${caption}.`]),
      ),
    },
    configuration: {
      id: configuration.id,
      layers: {
        ...configuration.layers,
        ...((scenario.suites["data-access"] === "aggregate-mpc" ||
          ["cohort-count", "platform-income", "salary-benchmark"].includes(scenario.id)) &&
        scenario.jointSession?.method === SPARQ_AGGREGATE.method &&
        verifiers.jointProtocols.get(SPARQ_AGGREGATE.method)?.kind === "real"
          ? { "data-access": "aggregate-mpc" }
          : {}),
      },
    },
    agents: [
      ...agents,
      ...scenario.parties.filter(
        (p) =>
          scenario.singleUseRegisters.some((r) => r.party === p.id) ||
          profile.forum?.party === p.id ||
          scenario.agreements.some((a) => a.service === p.id) ||
          scenario.datasets.some((d) => d.holder === p.id) ||
          scenario.negotiatedMeaning?.platform === p.id,
      ),
    ].map((p) => ({
      id: p.traceId ?? p.id,
      name: partyName(p),
      actsFor: p.actsFor ?? p.id,
      role: p.role,
    })),
    generated: {
      commit,
      core: "scripted",
      ...(options.profileChanges?.length
        ? { profile: { id: profile.id, changes: options.profileChanges } }
        : {}),
      statement: runtimes.values().next().value?.implementationStatementDigest,
      ...(scenario.jointSession?.method === SPARQ_AGGREGATE.method &&
      verifiers.jointProtocols.get(SPARQ_AGGREGATE.method)?.kind === "real"
        ? {
            method: SPARQ_AGGREGATE.method,
            package: SPARQ_AGGREGATE.package,
            packageCommit: SPARQ_AGGREGATE.commit,
            sha256: SPARQ_AGGREGATE.sha256,
            notice: SPARQ_AGGREGATE.notice,
          }
        : {}),
    },
    standIns: [
      ...profile.standIns,
      ...scenario.standIns,
      ...(scenario.gateFault ? [FAULTY_GATE_STAND_IN] : []),
      ...(settlement.id === "rdf-order"
        ? []
        : [{ what: "Protocol HTTP and payment execution", replacedBy: HTTP_STAND_IN }]),
    ],
    ...(scenario.jointSession &&
    verifiers.jointProtocols.get(scenario.jointSession.method)?.kind === "real"
      ? {
          assurance: {
            kind: "joint" as const,
            assumption: required(verifiers.jointProtocols.get(scenario.jointSession.method))
              .assumption,
          },
        }
      : {}),
    events: directHttp
      ? directHttpTrace(recorder.events(), directHttp.summaries)
      : [...recorder.events()],
    ...(linked ? { linked } : {}),
  };
  return {
    trace,
    events: trace.events,
    steps,
    scriptIds: new Set(scenario.script.map((step) => step.id)),
    effectReleases,
    effectSupport,
    standaloneRefusals,
    withheldStatements,
    admissions,
    payloads,
    releaseSupport,
    approvedAsks,
    records: new Map<string, AgentRecord>(
      [...ledgers].map(([id, ledger]) => [
        parties.get(id)?.traceId ?? id,
        { entries: ledger.entries(), head: ledger.head() },
      ]),
    ),
  };
}

/**
 * Brief 31 §2.3: the forum named as the respondent's dispute route by a register answer the
 * claimant's gate admitted. The claim goes only there; with no admitted route, or a route that
 * is not the forum this engine hosts, nothing is sent.
 */
function registeredForum(
  admitted: readonly JsonObject[],
  respondent: string,
  service: { readonly identity: string },
): string {
  const route = admitted.find(
    (statement) =>
      statement.claimType === "register.dispute-route" &&
      statement.subject === respondent &&
      typeof statement.forum === "string",
  )?.forum as string | undefined;
  if (!route)
    throw new Error(`no admitted register answer names a dispute route for ${respondent}`);
  if (route !== service.identity)
    throw new Error(`the admitted dispute route ${route} is not a forum this world hosts`);
  return route;
}
