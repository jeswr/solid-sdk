// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29o)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 8)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 7)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 6)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 4)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 5)

import {
  type AccessPointer,
  deadline,
  isAccessPointer,
  referenceAgreement,
  referenceGrant,
  referenceTerms,
  verifyAccessPointer,
} from "../mechanisms/access-pointer.js";
import { Buffer } from "../platform/index.js";
import { readCarried } from "../settlement/carried.js";
import { profileVersion } from "../suites/registry.js";
import { activeConfiguration } from "./common.js";

// AUTHORED-BY Codex GPT-6

import { digestBytes as credentialDigest } from "../core/canonical.js";
import { mapCodeClaim, type PublisherBlockCheck } from "../mechanisms/code-mapping.js";
import {
  isClaimEvidence,
  unverifiedEvidenceClaim,
  verifySelectivePresentation,
} from "../mechanisms/selective.js";
import { copyData } from "../model/copy.js";
import { MessageEnvelopeNode } from "../model/envelope.js";
import {
  bindCredentialResolver,
  type EmbeddedCredentialNode,
  EvidenceItemNode,
} from "../model/evidence-item.js";
import { MessageNode, requireMessageNode } from "../model/message-nodes.js";
import type { PaymentFacts } from "../model/payment.js";
import { StatementQualityNode } from "../model/quality.js";
import { interpretEmployment } from "../suites/meaning-registry.js";
import { certifiedQuality } from "../suites/reliance-certificate.js";
import { confidenceFitness } from "../suites/reliance-confidence.js";
import { corroborateIncome } from "../suites/reliance-corroboration.js";
import { checkIndexReceipt } from "../suites/trust-index.js";
import {
  attemptSubject,
  type GateSubject,
  type MessageDigestBasis,
  messageSubject,
} from "../trace/gate-subject.js";
import { memoryLink, termsLinks } from "../trace/linked.js";
import { checkCarriageSize } from "../wire/attachments.js";
import { refusal } from "../wire/document.js";
import { decodeJws } from "../wire/inspect.js";
import {
  declaredJwsKid,
  declaredRouting,
  declaredSender,
  documentConfiguration,
  isMessagePacket,
  messageJwsVersion,
  messageProofOptions,
  messageProofReplayDigest,
  nativeDocumentLimits,
  packetDocumentDigest,
  verifyMessagePacket,
} from "../wire/message-packet.js";
import {
  liftPaymentObjects,
  paymentDocumentIn,
  paymentTrace,
  readPaymentObjects,
} from "../wire/payment.js";
import { checkReceipt } from "./payment.js";
// AUTHORED-BY Claude Opus 5.5
/**
 * The inbound gate. Every message is checked before the core sees it: integrity, source,
 * authority, terms, fitness, in that order. Each check returns its own verdict record and
 * emits its own trace event; the gate then admits, asks for more, or refuses.
 *
 * The runtime calls the gate before a handler sees the message. A rejected statement stays
 * outside facts and core context; a required curable claim produces a gate-built request
 * for replacement evidence, while an optional rejected claim is removed from the message.
 */

import { decodeJwt } from "jose";
import { z } from "zod";
import { digestBytes, digestContent, digestOf, isIri } from "../core/canonical.js";
import { type ConversationState, challengeTarget } from "../core/conversation.js";
import {
  BoundsError,
  JOINT_ATTESTATION_MAX_BYTES,
  jointLimits,
  type PilotLimits,
  parseBoundedJson,
} from "../core/limits.js";
import { instantBefore, instantClockTick, isIsoInstant, validateMessage } from "../core/schema.js";
import type {
  ActionIntent,
  AnyMessage,
  EvidenceItem,
  Iri,
  JsonObject,
  OperationRef,
  ReasonCode,
  RepresentationAssessment,
  SourceAuthorityAssessment,
  VerificationResult,
} from "../core/types.js";
import { admittedResultPolicy } from "../derive/result-trust.js";
import { verifyDerivation } from "../derive/rules.js";
import {
  opaqueDerivation,
  verifyJointMessageOutcome,
  verifyOpaqueDerivation,
} from "../derive/verification.js";
import { AuthorityChainChecks } from "../mechanisms/authority-chain.js";
import {
  type AttestationCheck,
  attestationMatches,
  type JointContributions,
} from "../mechanisms/joint-attestation.js";
import { type KeyAlg, peekHeader, verifyCompact } from "../mechanisms/jws.js";
import type { MandateStatusFailure } from "../mechanisms/mandate-status.js";
import {
  LASTING_KINDS,
  MANDATE_STATUS_RULE,
  mandateDigest,
  type ShownMandate,
} from "../mechanisms/mandate-status-answer.js";
import { OrganizationChecks } from "../mechanisms/organizations.js";
import {
  MECHANISM_ID,
  representationSchema,
  type StatementCheck,
  TYP,
  verifyStatement,
} from "../mechanisms/statements.js";
import { insideKeyWindow, type PinnedKey, type TrustStore } from "../mechanisms/trust.js";
import {
  CONFIG_ENTRY_EMAIL,
  CONFIG_WEBID,
  CONFIGURATION_STEP_DOWN,
  configurationAtLeast,
  configurationById,
  ENTRY_EMAIL_LAYERS,
  UNKNOWN_EVICTED_CONFIGURATION,
} from "../profile/configurations.js";
import { identifiersIn } from "../profile/content.js";
import { AWP } from "../profile/vocabulary.js";
import { dutyRuleSchema } from "../runtime/duties.js";
import type { OperationHandler } from "../runtime/operations.js";
import { BASELINE } from "../suites/baseline.js";
import { packetView } from "../trace/packet.js";
import type { TraceObservation, TraceSink, VerifiedStatement } from "../trace/recorder.js";
import type { InboundCheck, InboundOutcome, TraceEventInput, Verdict } from "../trace/types.js";
import { assessSourceAuthority, type Resolution, type SourceQuery } from "../trust/resolver.js";
import { isRootIdentifier } from "../trust/roots/entry.js";
import {
  type Answer,
  InboundRootResolver,
  methodFor,
  proofExpired,
  rootTrace,
} from "../trust/roots/inbound.js";
import {
  actionRefusal,
  type FactRefusal,
  kindRefusal,
  pathRefusal,
} from "../trust/roots/outbound.js";
import {
  AskedAgain,
  EvidenceLookups,
  mandatePaths,
  matchesMandate,
  RootProofs,
  type SavedMandate,
} from "../trust/roots/proofs.js";
import type { RootQuestion } from "../trust/roots/question.js";
import type { AnswerInUse, Cutoff, SignedAnswer } from "../trust/signed-answers.js";
import {
  type AdmittedFact,
  type AuthorityRefusal,
  addContentScope,
  alternativeInstalled,
  type ContentAdmissionScope,
  CURABLE_CLAIM_FAILURES,
  checkRefs,
  claimRequest,
  contentScopesOf,
  defaultName,
  factAuthorities,
  factProvenance,
  type GateContext,
  GateMemory,
  type ItemTerms,
  MISSING_FACT_PROVENANCE,
  NOT_APPLICABLE,
  PASS_CODE,
  recheckRetainedAuthorities,
  refsFor,
  resolutionTrace,
} from "./common.js";
import { couldPass, type MadeUp, TRIAL_TASK, type Trial } from "./curable.js";
import {
  acceptsOfferedTerms,
  carriesDeletableItem,
  copyTerms,
  evaluateItemTerms,
  type Fitness,
  fitnessOf,
  qualityTimesWellFormed,
  termsSummary,
  withHolderTerms,
} from "./quality.js";

const QUERY_CONDITION_FALSE =
  "The verified query released false. The requested condition is unmet.";

function isSubjectQueryAnswer(claim: Claim): boolean {
  return typeof (claim.derivation as JsonObject | undefined)?.subjectConsent === "string";
}

export interface InboundDeps {
  readonly identity: { readonly actor: Iri; readonly party?: Iri };
  readonly trust: TrustStore;
  readonly admittedItem?: (fact: AdmittedFact) => void;
  readonly limits: PilotLimits;
  readonly now: () => string;
  readonly record: (record: { readonly type: string }) => void;
  readonly gate: GateContext;
  readonly pendingContinuity?: () => import("../trust/roots/continuity.js").Continuity | undefined;
  /** Runs before and after each lookup. It throws when the lookup may not begin. */
  readonly checkRootLookup?: (begins: boolean) => void;
  readonly rootQuestion?: RootQuestion;
  readonly mandates?: () => Record<Iri, SavedMandate> | undefined;
  /** Labels of admitted facts, shared with this agent's outbound gate. */
  readonly memory: GateMemory;
  /** The agreed terms in force in a conversation, if an agreement was made. */
  readonly agreementTerms: (conversation: Iri) => JsonObject | undefined;
  readonly settlement?: import("../settlement/types.js").SettlementSuite;
  readonly receiptOrder?: (
    receipt: PaymentFacts,
  ) => { order: PaymentFacts; provider: string } | undefined;
  readonly recordReceipt?: (receipt: PaymentFacts, document: unknown) => void;
  readonly presentedSubjectGrant?: (
    digest: string,
    taskId: string | undefined,
  ) => { issuer: string; subject: string; consent: string; taskMatches: boolean } | undefined;
  /** The purpose this agent named on a request it sent (for data delivered in answer). */
  readonly requestPurpose?: (requestId: Iri, conversation?: Iri) => Iri | undefined;
  readonly conversationScope?: (id: Iri) => { purpose?: Iri; operation?: Iri };
  /** The verified message named by a reply or withdrawal. */
  readonly recordedMessage?: (id: Iri) => AnyMessage | undefined;
  /** The presentation in the last admitted authority-bearing message before this one. */
  readonly earlierRepresentation?: (
    conversation: ConversationState,
    before: Iri | number,
  ) => { readonly item: EvidenceItem; readonly party?: Iri } | undefined;
  /** Whom the peer acts for here, once known: a later mandate has to come from them (AU-7). */
  readonly establishedPrincipal?: (
    conversation: ConversationState,
    before: Iri | number,
  ) => Iri | undefined;
  readonly requiresRepresentation?: (operation: OperationRef) => boolean;
  /** Whether an offer can wait for a reply to a provisional challenge of its acceptance. */
  readonly canChallengeAcceptance?: (message: Extract<AnyMessage, { kind: "accept" }>) => boolean;
  readonly configurationFloor?: (message: AnyMessage) => string | undefined;
  readonly rememberConfiguration?: (party: Iri, configuration: string) => void;
  /** `mandate-signed` 0.2: a fresh, signed status for the mandate the sender showed. */
  readonly mandateStatus?: {
    readonly check: (shown: ShownMandate) => Promise<MandateStatusFailure | undefined>;
    /** What is known of one accepted earlier, for a message with no lasting effect. Asks nobody. */
    readonly recall: (shown: ShownMandate) => Promise<MandateStatusFailure | undefined>;
    /** Keep the accepted mandate, so that each later action under it is checked again. */
    readonly keep: (conversation: Iri, shown: ShownMandate) => void;
  };
}

const WITHDRAWN = "mandate-withdrawn";

/** What a mandate status said against a representation, if that is what decided it. */
const statusFailure = (rep: RepresentationAssessment) =>
  rep.outcome === "unresolved" ? "lookup-failed" : rep.reason === WITHDRAWN ? WITHDRAWN : undefined;

export type IntegrityResult = { readonly roots?: Answer } & (
  | {
      readonly ok: true;
      readonly message: AnyMessage;
      readonly verification: VerificationResult;
      readonly signedBy?: VerifiedSender;
      readonly fetchedKey?: PinnedKey;
      /** The signed answers `fetchedKey` rests on, by the directory's names for them. */
      readonly fetchedBacking?: readonly AnswerInUse[];
    }
  | {
      readonly ok: false;
      readonly reason: ReasonCode;
      readonly detail: string;
      readonly extra?: { readonly digest: string; readonly binding?: string };
      /** Set once the payload parsed, so the runtime can bind the rejection to its id. */
      readonly message?: AnyMessage;
      readonly kid?: string;
      readonly rateRefused?: true;
      readonly unverified?: true;
      /** The kid that key discovery positively withdrew. */
      readonly revokedKid?: string;
      readonly configurationFloorMismatch?: true;
      readonly unsupportedSender?: VerifiedSender;
    }
);

interface VerifiedSender {
  readonly subject: Iri;
  readonly party?: Iri;
  readonly alg: KeyAlg;
  readonly kid: string;
}

/**
 * Body timestamps that the runtime later compares as instants: a challenge's expiry, and
 * the validity window of a payment offer, whose RDF offer must repeat these term mirrors
 * exactly. A graph body reads them as lexical date-times, which may lack an offset.
 */
function bodyInstants(msg: AnyMessage): string[] {
  if (msg.kind === "challenge") return [String(msg.body.needs.expiresAt ?? "")];
  if (msg.kind === "propose" && msg.body.terms.compensation !== undefined)
    return [msg.body.terms.validFrom, msg.body.terms.validUntil]
      .filter((value) => value !== undefined)
      .map((value) => (typeof value === "string" ? value : ""));
  return [];
}

export const INBOUND_RATE_REFUSAL = {
  ok: false,
  reason: "bounds-exceeded",
  detail: "bounds-exceeded",
  rateRefused: true,
} as const satisfies IntegrityResult;

/** The minimum a relayed claim must say for the gate to ask who stands behind it. */
export const claimSchema = z
  .object({
    id: z.string().max(512).optional(),
    issuer: z.string().max(512),
    claimType: z.string().max(256),
    subject: z.string().max(512).optional(),
    method: z.string().max(64).optional(),
    asOf: z.string().max(64).optional(),
    issuedAt: z.string().max(64).optional(),
    period: z
      .object({
        start: z.union([z.string().max(16), z.string().max(64).refine(isIsoInstant)]),
        end: z.union([z.string().max(16), z.string().max(64).refine(isIsoInstant)]),
      })
      .optional(),
    terms: z.unknown().optional(),
    validUntil: z.string().max(64).optional(),
  })
  .passthrough()
  .refine(
    (claim) =>
      claim.claimType !== "organization.role" ||
      ((claim.validFrom === undefined || isIsoInstant(claim.validFrom)) &&
        (claim.validUntil === undefined || isIsoInstant(claim.validUntil))),
    "organization.role requires ISO validity instants with up to nine fractional digits",
  );
type Claim = z.infer<typeof claimSchema>;

type FactUse =
  | { usable: true }
  | {
      usable: false;
      authorityRefusal?: AuthorityRefusal;
      /** What the path of its issuer says now (TA-10). */
      refusal?: FactRefusal;
    };

interface FactUseRequest {
  readonly purpose?: string;
  readonly retentionDays?: number;
  readonly at: string;
}

const discoveryFailure = (reason: ReasonCode): string =>
  reason === "lookup-failed"
    ? "The sender's key lookup could not be completed."
    : reason === "source-not-authoritative"
      ? "The register asked for the sender's key does not vouch for the sender."
      : reason === "status-withdrawn"
        ? "The delegation behind the sender's key has been withdrawn."
        : reason === "unknown-key"
          ? "No current entry was found for the sender's key."
          : reason === "evidence-invalid"
            ? "The evidence for the sender's key is not valid."
            : "The resolved identity document does not match the independently signed key commitment.";

type ClaimAssessment = Awaited<ReturnType<InboundGate["assessClaim"]>>;
type ClaimAssessments = Map<string, ClaimAssessment>;
interface RootAdmission {
  readonly receipt?: string;
  stage(
    memory: GateMemory,
    credentials: ReadonlySet<string>,
    askMore: boolean,
  ): (decide: () => void, continuity: import("../trust/roots/continuity.js").Continuity) => void;
}

interface CorroborationCandidate {
  readonly claim: Claim;
  readonly authorities: readonly Iri[];
}

function sourceAuthorities(checked: ClaimAssessment): Iri[] {
  return [...(checked.resolution?.authorities ?? []), ...(checked.authorities ?? [])];
}

const OUTCOME_VERDICT: Record<InboundOutcome, Verdict> = {
  admit: "pass",
  "ask-more": "ask-more",
  "ask-principal": "ask-principal",
  refuse: "fail",
};

/** A recomputed or opaque derivation takes its source authority from its admitted inputs. */
function inheritsInputAuthority(claim: Claim): boolean {
  return (
    Boolean(claim.derivation) &&
    ((claim.derivation as JsonObject).assurance === "recomputed" ||
      opaqueDerivation(claim as JsonObject))
  );
}

export class InboundGate {
  private activePaymentDocument: unknown;
  private recordSubject?: GateSubject;
  private deferredTrace?: (() => void)[];
  private repeatedChecks?: (() => void)[];
  private readonly verifiedStatements = new WeakMap<Claim, VerifiedStatement>();
  private readonly credentialBytes = new Map<string, string>();
  private readonly registrationRefused = new WeakSet<RepresentationAssessment>();
  /** Each open list takes every source question answered yes. See `withSourceQuestions`. */
  private readonly sourceQuestions = new Set<SourceQuery[]>();
  private readonly unavailableLegacyCredentials = new Set<string>();
  private observeVerified(claim: Claim, item: EvidenceItem): void {
    if (!this.deps.gate.sink?.observePayloads) return;
    this.verifiedStatements.set(claim, {
      statement: copyData(claim as JsonObject),
      claimDigest: digestOf(claim),
      // A locator can identify a verified fetch, but it does not carry the fetched claim.
      ...(item.format === "origin-hosted" ? {} : { wireDigest: digestBytes(item.value) }),
    });
  }

  restoreCredentials(facts: Iterable<AdmittedFact>) {
    for (const fact of facts) {
      const value = fact.compactProof ?? fact.original?.evidence.value;
      if (value && (fact.original || fact.compactProofDigest === digestOf(value)))
        this.credentialBytes.set(credentialDigest(value), value);
    }
  }

  forgetCredentials(contains: (value: unknown) => boolean) {
    for (const [digest, value] of this.credentialBytes)
      if (contains(value)) this.credentialBytes.delete(digest);
  }

  /** Capture the carried bytes before dispatch, and publish them only after admission. */
  stageCredentials(
    message: AnyMessage,
    admitted?: ReadonlySet<string>,
  ): (admission?: "admission-unavailable") => void {
    if (message instanceof MessageNode)
      bindCredentialResolver(message.dataset, (digest) => this.credentialBytes.get(digest));
    const credentials: [string, string][] = [];
    for (const item of message.evidence ?? []) {
      try {
        if (item instanceof EvidenceItemNode && !item.credential) continue;
        const value = item.value;
        const digest = credentialDigest(value);
        if (!admitted || admitted.has(digest)) credentials.push([digest, value]);
      } catch {
        /* Missing prior digests fail at integrity, never fetch. */
      }
    }
    return (admission) => {
      for (const [digest, value] of credentials) {
        if (admission === "admission-unavailable") {
          if (!this.credentialBytes.has(digest)) this.unavailableLegacyCredentials.add(digest);
          continue;
        }
        this.unavailableLegacyCredentials.delete(digest);
        if (!this.credentialBytes.has(digest) && this.credentialBytes.size >= 4096)
          this.credentialBytes.delete(this.credentialBytes.keys().next().value!);
        this.credentialBytes.set(digest, value);
      }
    };
  }
  restoreRootCredentials(saved?: Record<string, string>): void {
    for (const [digest, value] of Object.entries(saved ?? {}))
      if (credentialDigest(value) === digest && this.credentialBytes.size < 4096)
        this.credentialBytes.set(digest, value);
  }

  /** A published mapping version cannot change within this agent's lifetime (SM-1). */
  private readonly mappingVersions = new Map<string, string>();
  /**
   * Requests answered by proofs that passed the source check and are not yet admitted. They are
   * kept for the admission that used them, which its own set of assessments identifies.
   */
  private readonly openProofs = new WeakMap<ClaimAssessments, Map<string, () => void>>();
  private claimFailure: { outcome: "refuse" | "ask-more"; reason: string } | undefined;
  private getClaimFailure() {
    return this.claimFailure;
  }
  /** A certificate can substitute for per-record fitness during the admission that verified it. */
  private readonly certifiedAt = new WeakMap<AdmittedFact, string>();

  readonly roots?: InboundRootResolver;
  constructor(private readonly deps: InboundDeps) {
    if (deps.gate.trustRoots)
      this.roots = new InboundRootResolver(
        deps.gate.trustRoots,
        deps.now,
        deps.trust.data.owner,
        deps.pendingContinuity,
        function* () {
          for (const mandate of Object.values(deps.mandates?.() ?? {}))
            if (!mandate.ended) yield* mandatePaths(mandate);
          for (const fact of [
            ...deps.memory.facts.values(),
            ...Object.values(deps.memory.precedenceHolds),
          ]) {
            if (!fact.issuerAnswer || fact.issuerPathEnded) continue;
            yield fact.issuerAnswer;
            yield* fact.issuerAnswer.support ?? [];
          }
        },
        deps.checkRootLookup,
      );
  }

  /** Statements that the reliance check found incomplete, by the assessed claim itself. */
  private readonly missingQualifiers = new WeakMap<Claim, string>();

  statementFitness(quality: StatementQualityNode, at: string): Fitness {
    return fitnessOf(quality, this.deps.gate.reliance, at);
  }

  organizations(record = this.deps.record, scoped?: RootProofs): OrganizationChecks | undefined {
    const organizations = this.deps.gate.organizations;
    return organizations
      ? new OrganizationChecks({
          ...organizations,
          scoped,
          trust: this.deps.trust,
          now: this.deps.now,
          verifier: this.deps.identity.actor,
          record,
        })
      : undefined;
  }

  /** Resolve approval keys through the same current actor identity binding as sender integrity. */
  async approvalActorKey(
    configuration: string | undefined,
    kid: string,
  ): Promise<PinnedKey | undefined> {
    if (this.roots) return undefined;
    const { gate, trust } = this.deps;
    const at = this.deps.now();
    const directory = gate.webId;
    if (configuration && !alternativeInstalled(gate, configuration)) return undefined;
    let fetched: PinnedKey | undefined;
    if (
      configuration &&
      (configuration === CONFIG_WEBID || configuration === directory?.configuration)
    ) {
      const result = await directory?.resolveDeclared?.(configuration, kid);
      if (!result?.ok) return undefined;
      fetched = result.key;
    }
    const key = trust.actorResolver(at, () => fetched)(kid);
    if (!key || (fetched && (key.subject !== fetched.subject || key.party !== fetched.party)))
      return undefined;
    const organization =
      gate.organizations && key.party
        ? await this.currentOrganizationActorKey(key.party, key)
        : undefined;
    if (gate.organizations && key.party && !organization?.ok) return undefined;
    const config = configurationById(configuration ?? "");
    const integrity = config?.integrity;
    if (integrity?.status === "selected" && key.alg !== integrity.alg) return undefined;
    if (
      config?.acceptedDidMethods &&
      [key.subject, key.party].some(
        (id) =>
          id &&
          (!id.startsWith("did:") || !config.acceptedDidMethods?.includes(id.split(":")[1] ?? "")),
      )
    )
      return undefined;
    let { validFrom, validUntil } = key;
    for (const binding of [fetched, organization?.ok ? organization : undefined]) {
      if (binding?.validFrom && (!validFrom || instantBefore(validFrom, binding.validFrom)))
        validFrom = binding.validFrom;
      if (binding?.validUntil && (!validUntil || instantBefore(binding.validUntil, validUntil)))
        validUntil = binding.validUntil;
    }
    const bound = { ...key, validFrom, validUntil };
    return insideKeyWindow(bound, this.deps.now()) ? bound : undefined;
  }

  private currentOrganizationActorKey(party: string, key: { kid: string; subject: string }) {
    return this.organizations()?.key(party, key.kid, key.subject, "actor");
  }

  private get name() {
    return this.deps.gate.name ?? defaultName;
  }

  /** Emit to the trace sink, if any. */
  emit(event: TraceEventInput, observation?: TraceObservation): void {
    const sink = this.deps.gate.sink;
    if (!sink) return;
    const input = {
      ...(this.recordSubject && (event.kind === "check" || event.kind === "decision")
        ? { recordSubject: this.recordSubject }
        : {}),
      ...event,
      ...(this.activePaymentDocument ? { settlementDocument: this.activePaymentDocument } : {}),
    };
    const send = () => sink.emit(input, observation);
    if (this.deferredTrace) this.deferredTrace.push(send);
    else if (this.repeatedChecks && event.kind === "check") this.repeatedChecks.push(send);
    else {
      this.checkAgain();
      send();
    }
  }

  /**
   * The message is held already, and this is a copy of it. Its checks are written down only when
   * something comes of them, so a copy that changes nothing opens no gate run (CORE-C-1d).
   */
  awaitChange(): void {
    this.repeatedChecks = [];
  }

  /** A no ends the hold with a decision of its own (CORE-C-7). */
  discardRepeatedChecks(): void {
    this.repeatedChecks = undefined;
  }

  /** This copy is evaluated like any message, from the checks already made. */
  checkAgain(): void {
    const made = this.repeatedChecks ?? [];
    this.repeatedChecks = undefined;
    for (const send of made) send();
  }

  /** Integrity verified the message under this accepted configuration: records cite it. */
  bindVerifiedConfiguration(configuration: string): void {
    if (this.recordSubject && "messageId" in this.recordSubject)
      this.recordSubject = { ...this.recordSubject, configuration };
  }

  /**
   * This gate, evaluating without effect: what it would write to memory, the record and the
   * trace goes to a copy and to `later`. Runtime callbacks that act on an admission are absent.
   */
  lookAhead(later: (() => void)[]): { gate: InboundGate; deps: InboundDeps } {
    const { sink, tellPrincipal: _tell, ...context } = this.deps.gate;
    const {
      record,
      recordReceipt: _receipt,
      rememberConfiguration: _configuration,
      ...rest
    } = this.deps;
    const deps: InboundDeps = {
      ...rest,
      memory: this.deps.memory.copy(),
      record: (entry) => later.push(() => record(entry)),
      gate: {
        ...context,
        ...(sink && {
          sink: {
            agent: sink.agent,
            linked: sink.linked,
            observePayloads: sink.observePayloads,
            emit: (event, observation) => later.push(() => sink.emit(event, observation)),
          },
        }),
      },
    };
    const gate: InboundGate = Object.create(this, {
      deps: { value: deps },
      repeatedChecks: { value: undefined, writable: true },
      mappingVersions: { value: new Map(this.mappingVersions) },
    });
    return { gate, deps };
  }

  /** Everything recorded meanwhile is about this subject, not about a message that came in. */
  private async forSubject<T>(subject: GateSubject, run: () => Promise<T>): Promise<T> {
    const outer = this.recordSubject;
    this.recordSubject = subject;
    try {
      return await run();
    } finally {
      this.recordSubject = outer;
    }
  }

  /** The message that came in has been dealt with. What the gate does next is not about it. */
  leave(): void {
    this.recordSubject = undefined;
    this.activePaymentDocument = undefined;
    this.repeatedChecks = undefined;
  }

  /** A wire unit arrived over the carriage. Opens its admission. */
  arrive(
    wire: unknown,
    binding: string | undefined,
    peek: AnyMessage | undefined,
    digests: { verified?: string; frame?: string; messageId?: string } = {},
  ): Admission {
    const replay = digests.verified ? undefined : this.replayDigest(wire);
    const [digest, basis]: [string | undefined, MessageDigestBasis] = digests.verified
      ? [digests.verified, "message-object"]
      : replay
        ? [replay, "wire-bytes"]
        : digests.frame
          ? [digests.frame, "frame"]
          : [undefined, "observation"];
    const observed = digest ?? digestOf({ binding, input: wire === null ? "null" : typeof wire });
    const id = peek?.id ?? digests.messageId;
    // The message's configuration is its unverified claim here. passIntegrity binds it once
    // verification has shown it is the configuration the receiver evaluated under.
    const message = messageSubject(
      observed,
      basis,
      typeof id === "string" && id.length <= this.deps.limits.maxStringLength && isIri(id)
        ? id
        : digest
          ? undefined
          : `urn:awp:message-observation:${observed}`,
    );
    this.recordSubject = message;
    this.activePaymentDocument = peek ? paymentDocumentIn(peek) : undefined;
    if (this.deps.gate.sink && peek && typeof peek === "object" && peek.kind) {
      const transport = this.deps.gate.configuration?.layers.transport ?? "unknown";
      this.emit({
        part: "transport",
        kind: "message-in",
        messageId: peek.id,
        packet: packetView(peek, wire as never, {
          carriageSuite: transport,
          carriageSummary: `Arrived over ${binding ?? "an unnamed binding"}.`,
          name: this.name,
          vocabulary: this.deps.gate.vocabulary,
          inbound: true,
          ...(this.roots && { trustRoots: true }),
          jointPolicy: this.deps.gate,
        }),
        ...refsFor(this.deps.gate, ["transport", "data-access", "meaning"]),
        caption: `${/^[aeiou]/.test(peek.kind) ? "An" : "A"} ${peek.kind} message from ${this.name(peek.from?.actor)} reaches the inbound gate.`,
      });
    }
    return new Admission(this, this.deps, message);
  }

  /** Select a bucket without proof verification, identity discovery or payload admission. */
  senderHint(wire: unknown): { signed: boolean; kid?: string } {
    if (isMessagePacket(wire)) return declaredSender(wire, nativeDocumentLimits(this.deps.limits));
    if (
      wire &&
      typeof wire === "object" &&
      "format" in wire &&
      wire.format === "awp-jws-compact/0.1" &&
      "jws" in wire &&
      typeof wire.jws === "string"
    ) {
      const header = wire.jws.slice(0, 2733);
      const separator = header.indexOf(".");
      return {
        signed: true,
        kid: separator > 0 ? peekHeader(header.slice(0, separator)).kid : undefined,
      };
    }
    return { signed: false };
  }

  /** Check the envelope before rate or proof work, including the tighter native document cap. */
  wireBounds(wire: unknown): { reason: string; detail: string } | undefined {
    const limits = this.deps.limits;
    if (isMessagePacket(wire)) {
      const max = nativeDocumentLimits(limits).maxEnvelopeBytes;
      if (wire.jsonld.length > max || Buffer.byteLength(wire.jsonld) > max)
        return { reason: "bounds-exceeded", detail: "too-large" };
      try {
        checkCarriageSize(wire.jsonld, wire.attachments);
      } catch (error) {
        return refusal(error);
      }
      return undefined;
    }
    if (!wire || typeof wire !== "object") return undefined;
    const { format, jws, payload } = wire as Record<string, unknown>;
    const bytes =
      format === "awp-jws-compact/0.1"
        ? jws
        : format === "awp-unsigned-json/0.1"
          ? payload
          : undefined;
    if (
      typeof bytes === "string" &&
      (bytes.length > limits.maxEnvelopeBytes || Buffer.byteLength(bytes) > limits.maxEnvelopeBytes)
    )
      return {
        reason: "bounds-exceeded",
        detail: format === "awp-jws-compact/0.1" ? "JWS too large" : "unsigned payload rejected",
      };
    return undefined;
  }

  /** Digest bounded wire bytes for exact redelivery budgeting and refusal audits. */
  replayDigest(wire: unknown): string | undefined {
    if (this.wireBounds(wire)) return undefined;
    if (isMessagePacket(wire))
      return (
        messageProofReplayDigest(wire, nativeDocumentLimits(this.deps.limits), this.deps.gate) ??
        digestOf([wire.jsonld, wire.attachments])
      );
    if (!wire || typeof wire !== "object") return undefined;
    const { format, jws, payload } = wire as Record<string, unknown>;
    const bytes =
      format === "awp-jws-compact/0.1"
        ? jws
        : format === "awp-unsigned-json/0.1"
          ? payload
          : undefined;
    return typeof bytes === "string" ? digestBytes(bytes) : undefined;
  }

  /** When discovery is throttled, only an exact proof under a known key gets to continue. */
  async provesSender(wire: unknown, key: PinnedKey): Promise<boolean> {
    if (!this.deps.trust.allowsKeyAt(key.kid, this.deps.now())) return false;
    const resolve = (id: string) => (id.replace(/^urn:awp:key:/, "") === key.kid ? key : undefined);
    const limits = this.deps.limits;
    if (isMessagePacket(wire)) {
      let configuration: string;
      try {
        configuration = documentConfiguration(wire, this.deps.gate).configuration;
      } catch {
        return false;
      }
      return (
        await verifyMessagePacket(wire, {
          ...messageProofOptions(configuration, this.deps.gate),
          resolve,
          limits: nativeDocumentLimits(limits),
        })
      ).ok;
    }
    const jws = (wire as { jws: string }).jws;
    return (
      (
        await verifyCompact(jws, {
          resolve,
          typ: TYP.message,
          allowedAlgs: ["EdDSA", "ES256"],
          limits,
        })
      ).outcome === "valid"
    );
  }

  rateRefused(sink: TraceSink | undefined): void {
    // The runtime checkpoints a single aggregate record with bounded refusal details.
    const caption = "Inbound rate limit exceeded.";
    sink?.emit({
      part: "inbound-gate",
      kind: "check",
      check: "integrity",
      verdict: "fail",
      ...checkRefs(this.deps.gate, "integrity"),
      reason: "bounds-exceeded",
      caption,
    });
    sink?.emit({
      part: "inbound-gate",
      kind: "decision",
      verdict: OUTCOME_VERDICT.refuse,
      outcome: "refuse",
      reason: "bounds-exceeded",
      caption,
    });
  }

  /**
   * Integrity: bounds, signature and pinned-key attribution, schema, sender/key binding,
   * configuration/algorithm binding, audience, time window and evidence bounds (the pilot's
   * inbound pipeline, moved unchanged). Records the verification result.
   */
  async verifyIntegrity(
    wire: unknown,
    meta: { binding?: string },
    answersOurs: (id: Iri) => boolean,
    rate?: {
      allowDiscovery?: () => boolean;
      recordFailure?: (verification: VerificationResult) => void;
      verified: (key: PinnedKey) => void;
      /** What a directory verified and may have forgotten, whatever becomes of this message. */
      answered?: (looked: {
        readonly answers?: readonly SignedAnswer[];
        readonly forgotten?: Cutoff;
      }) => void;
      charge: (message: AnyMessage | undefined, kid?: string) => boolean;
      /** Only a verified receipt or exact redelivery of an admitted acceptance can arrive late. */
      late?: (message: AnyMessage) => boolean;
      /** A verified receipt replay only needs the duplicate record. */
      duplicateReceipt?: (message: AnyMessage) => boolean;
    },
    approvedKey?: PinnedKey,
    /** With trust roots: look the sender up now, also while an earlier answer could be used. */
    askAgain = false,
  ): Promise<IntegrityResult> {
    const { identity, limits } = this.deps;
    const at = this.deps.now();
    // When the sender's key was checked: after the lookup, if there was one. The record keeps
    // this time, and a repeat of the same bytes is judged at it (ID-5).
    let checkedAt = at;
    if (!wire || typeof wire !== "object")
      return { ok: false, reason: "malformed", detail: "wire message is not an object" };
    const recordFailure =
      rate?.recordFailure ?? ((verification: VerificationResult) => this.deps.record(verification));
    const w = wire as Record<string, unknown>;
    let payload: unknown;
    let verification: VerificationResult;
    let signedBy: VerifiedSender | undefined;
    let fetchedKey: PinnedKey | undefined;
    let roots: Answer | undefined;
    let resolveRoot: ReturnType<typeof methodFor>;
    if (this.roots) {
      if (rate?.allowDiscovery?.() === false) return INBOUND_RATE_REFUSAL;
      const sender = await this.roots
        .sender(wire, limits, this.deps.conversationScope, askAgain)
        .catch((error: Error & Partial<Extract<IntegrityResult, { ok: false }>>) => {
          const { reason, detail } = error;
          if (reason === "stopped-by-principal" && detail)
            return { ok: false as const, reason, detail };
          throw error;
        });
      if (!sender.ok) return sender;
      roots = sender.answer;
      resolveRoot = methodFor(roots, roots.question.identifier, "actor");
      if (!resolveRoot)
        return {
          ok: false,
          reason: roots.result.reason ?? "unknown-key",
          detail: "The sender's trust path did not establish a usable key.",
          roots,
        };
      checkedAt = this.deps.now();
    }
    const rawDigest = digestBytes(JSON.stringify(w).slice(0, limits.maxEnvelopeBytes * 2));
    const directory = this.deps.gate.webId;
    const selectsDiscovery = (configuration: unknown) =>
      typeof configuration === "string" &&
      (configuration === CONFIG_WEBID || configuration === directory?.configuration);
    const resolveApproved = roots
      ? undefined
      : approvedKey && this.deps.trust.actorResolver(at, () => approvedKey);
    const retryKey = (kid: string) =>
      kid === approvedKey?.kid ? resolveApproved?.(kid) : undefined;

    let graphMessage: AnyMessage | undefined;
    let webId: Awaited<ReturnType<NonNullable<GateContext["webId"]>["resolve"]>>;
    if (isMessagePacket(wire)) {
      let declared: ReturnType<typeof documentConfiguration>;
      try {
        declared = documentConfiguration(wire, this.deps.gate);
      } catch (error) {
        const refused = refusal(error);
        return refused.reason === "bounds-exceeded"
          ? refused
          : { ok: false, reason: "malformed", detail: "invalid-rdf-document" };
      }
      const profile = messageProofOptions(declared.configuration, this.deps.gate);
      const { suite, jwsVersion } = profile;
      const verify = (resolve: (id: string) => PinnedKey | undefined) =>
        verifyMessagePacket(wire, {
          ...profile,
          resolve,
          unsigned: !declared.signed,
          limits: nativeDocumentLimits(limits),
        });
      let resolve = (id: string) => (resolveRoot ?? retryKey)(id.replace(/^urn:awp:key:/, ""));
      let fetched: PinnedKey | undefined;
      let checked =
        (resolveRoot || approvedKey) && declared.signed ? await verify(resolve) : undefined;
      if (!checked?.ok && !roots) {
        // The declared kid is a discovery hint. The resolved key must verify the exact document.
        const hint = declared.signed && suite === "jws" ? declaredJwsKid(wire) : undefined;
        if (hint && directory?.resolveDeclared) {
          if (selectsDiscovery(declared.configuration) && rate?.allowDiscovery?.() === false)
            return INBOUND_RATE_REFUSAL;
          webId = await directory.resolveDeclared(
            declared.configuration,
            hint,
            declaredRouting(wire),
          );
          if (webId) rate?.answered?.(webId);
        }
        if (webId && !webId.ok)
          return {
            ok: false,
            reason: webId.reason,
            detail: discoveryFailure(webId.reason),
            ...(webId.revoked ? { revokedKid: this.senderHint(wire).kid } : {}),
            extra: { binding: meta.binding ?? "unknown", digest: rawDigest },
          };
        fetched = webId?.key;
        // A new item is judged now, after the lookup; one received before, at its receipt (ID-5).
        if (fetched) checkedAt = this.deps.now();
        const receipt = messageProofReplayDigest(
          wire,
          nativeDocumentLimits(limits),
          this.deps.gate,
        );
        const keyAt = this.deps.trust.receiptTime(
          receipt ?? digestBytes(wire.jsonld),
          checkedAt,
          fetched,
        );
        const actorKey = this.deps.trust.actorResolver(keyAt, () => fetched);
        resolve = (id) => {
          const kid = id.replace(/^urn:awp:key:/, "");
          return !fetched || kid === fetched.kid ? actorKey(kid) : undefined;
        };
        checked = await verify(resolve);
      }
      if (!checked) return { ok: false, reason: "unsigned-not-allowed", detail: "Missing proof." };
      if (!checked.ok) {
        if (
          declared.signed &&
          (checked.reason === "bad-signature" || checked.reason === "unknown-key")
        ) {
          const failure: VerificationResult = {
            type: "verification",
            protectedObject: digestBytes(wire.jsonld),
            property: "integrity-and-key-attribution",
            mechanism: suite,
            verifier: identity.actor,
            at: checkedAt,
            outcome: checked.reason === "bad-signature" ? "invalid" : "unknown-key",
            limitations: [checked.detail],
          };
          recordFailure(failure);
        }
        return {
          ok: false,
          reason: checked.reason,
          detail: checked.detail,
          ...(roots && { roots }),
        };
      }
      const node = requireMessageNode(checked.root, checked.dataset);
      bindCredentialResolver(node.dataset, (digest) => this.credentialBytes.get(digest));
      graphMessage = node.live;
      const pinned = checked.kid ? resolve(checked.kid) : undefined;
      if (declared.signed && !pinned)
        return { ok: false, reason: "unknown-key", detail: "message key is not pinned" };
      if (pinned) {
        if (pinned === fetched) fetchedKey = pinned;
        signedBy = {
          subject: pinned.subject,
          party: pinned.party,
          alg: pinned.alg,
          kid: pinned.kid,
        };
        rate?.verified(pinned);
      }
      verification = {
        type: "verification",
        protectedObject:
          pinned && suite === "jws" && jwsVersion === "0.2"
            ? await packetDocumentDigest(wire, suite)
            : digestBytes(wire.jsonld),
        property: pinned ? "integrity-and-key-attribution" : "none-unsigned",
        mechanism: pinned
          ? `${suite}${fetched ? " with resolved identity document discovery" : ""}`
          : "none",
        verifier: identity.actor,
        at: checkedAt,
        ...(pinned ? { verificationMaterial: pinned.kid, attributedTo: pinned.subject } : {}),
        outcome: pinned ? "valid" : "not-applicable",
        limitations: [
          roots
            ? "Integrity and attribution to the resolved actor key."
            : fetched
              ? "integrity + attribution to resolved identity material bound to a signed thumbprint commitment; not source authority"
              : "integrity and pinned-key attribution only; not source authority",
        ],
      };
    } else if (w.format === "awp-jws-compact/0.1" && typeof w.jws === "string") {
      const jws = w.jws;
      const verify = (resolve: (kid: string) => PinnedKey | undefined) =>
        verifyCompact(jws, { resolve, typ: TYP.message, allowedAlgs: ["EdDSA", "ES256"], limits });
      let fetched: PinnedKey | undefined;
      let v = resolveRoot
        ? await verify(resolveRoot)
        : approvedKey
          ? await verify(retryKey)
          : undefined;
      if (v?.outcome !== "valid" && !roots) {
        if (directory && rate?.allowDiscovery?.() === false) {
          // Selected discovery needs a current register and profile even with a known local key.
          if (Buffer.byteLength(jws) > limits.maxEnvelopeBytes) return INBOUND_RATE_REFUSAL;
          try {
            if (selectsDiscovery(decodeJwt(jws).configuration)) return INBOUND_RATE_REFUSAL;
          } catch {
            return INBOUND_RATE_REFUSAL;
          }
        }
        webId = await directory?.resolve(jws);
        if (webId) rate?.answered?.(webId);
        if (webId && !webId.ok)
          return {
            ok: false,
            reason: webId.reason,
            detail: discoveryFailure(webId.reason),
            ...(webId.revoked ? { revokedKid: this.senderHint(wire).kid } : {}),
            extra: { binding: meta.binding ?? "unknown", digest: rawDigest },
          };
        fetched = webId?.key;
        // A new item is judged now, after the lookup; one received before, at its receipt (ID-5).
        if (fetched) checkedAt = this.deps.now();
        const keyAt = this.deps.trust.receiptTime(digestBytes(jws), checkedAt, fetched);
        const actorKey = this.deps.trust.actorResolver(keyAt, () => fetched);
        v = await verify((kid) => (!fetched || kid === fetched.kid ? actorKey(kid) : undefined));
      }
      if (!v) return { ok: false, reason: "unknown-key", detail: "Missing sender key." };
      verification = {
        type: "verification",
        protectedObject: v.digest,
        property: "integrity-and-key-attribution",
        mechanism: `${MECHANISM_ID} typ=${TYP.message}${webId?.ok ? " with resolved identity document discovery" : ""}`,
        verifier: identity.actor,
        at: checkedAt,
        ...(v.kid ? { verificationMaterial: v.kid } : {}),
        ...(v.outcome === "valid" ? { attributedTo: v.pinned.subject } : {}),
        outcome: v.outcome,
        limitations:
          v.outcome === "valid"
            ? [
                roots
                  ? "Integrity and attribution to the resolved actor key."
                  : webId?.ok
                    ? "integrity + attribution to resolved identity material bound to a signed thumbprint commitment; not authority or truth"
                    : "integrity + attribution to a pinned actor key only; not authority or truth",
              ]
            : [v.detail],
      };
      if (v.outcome !== "valid") {
        recordFailure(verification);
        return {
          ok: false,
          reason: v.reason === "bounds-exceeded" ? "bounds-exceeded" : v.reason,
          detail: v.detail,
          ...(roots && { roots }),
          extra: { binding: meta.binding ?? "unknown", digest: v.digest },
        };
      }
      rate?.verified(v.pinned);
      if (v.pinned === fetched) fetchedKey = v.pinned;
      payload = v.payload;
      signedBy = { subject: v.pinned.subject, party: v.pinned.party, alg: v.alg, kid: v.kid };
    } else if (w.format === "awp-unsigned-json/0.1" && typeof w.payload === "string") {
      try {
        payload = parseBoundedJson(w.payload, limits);
      } catch (error) {
        return {
          ok: false,
          reason:
            error instanceof BoundsError && error.code !== "not-json"
              ? "bounds-exceeded"
              : "malformed",
          detail: "unsigned payload rejected",
        };
      }
      verification = {
        type: "verification",
        protectedObject: digestBytes(w.payload),
        property: "none-unsigned",
        mechanism: "none",
        verifier: identity.actor,
        at,
        outcome: "not-applicable",
        limitations: [
          "unsigned: no integrity or attribution; acceptable only for anonymous public requests",
        ],
      };
    } else {
      return {
        ok: false,
        reason: "malformed",
        detail: "unknown wire format",
        extra: { digest: rawDigest },
      };
    }

    const declared =
      graphMessage?.configuration ??
      (payload as { configuration?: unknown } | undefined)?.configuration;
    const holderTerms =
      profileVersion(
        activeConfiguration(this.deps.gate, typeof declared === "string" ? declared : undefined),
        "usage-control",
      ) === "0.2";
    const checked = graphMessage
      ? { ok: true as const, message: graphMessage }
      : validateMessage(payload, holderTerms);
    if (rate && !rate.charge(checked.ok ? checked.message : undefined, signedBy?.kid))
      return INBOUND_RATE_REFUSAL;
    if (!checked.ok || !signedBy || !rate?.duplicateReceipt?.(checked.message))
      this.deps.record(verification);
    if (!checked.ok) return { ok: false, reason: checked.reason, detail: checked.detail };
    const msg = checked.message;
    const envelope = msg instanceof MessageNode ? msg : MessageEnvelopeNode.fromMessage(msg);
    const sender = envelope.from;
    const kind = envelope.kind;
    if (!sender || !kind) throw new Error("internal: incomplete validated envelope");
    const bound = { message: msg, ...(signedBy ? { kid: signedBy.kid } : {}) };
    const fail = (reason: ReasonCode, detail: string) =>
      ({ ok: false, reason, detail, ...bound, ...(roots && { roots }) }) as const;

    // Sender ↔ key binding and configuration ↔ mechanism binding.
    const config = configurationById(envelope.configuration ?? "");
    const methods = config?.acceptedDidMethods;
    const unsupported = !alternativeInstalled(this.deps.gate, msg.configuration)
      ? "The selected identity or authority adapter is not installed."
      : methods &&
          [sender.actor, sender.onBehalfOf, sender.operator].some(
            (id) => id && (!id.startsWith("did:") || !methods.includes(id.split(":")[1] ?? "")),
          )
        ? "The declared identity method is not listed in this configuration."
        : undefined;
    if (unsupported && (!signedBy || sender.actor !== signedBy.subject))
      return fail("unsupported-configuration", unsupported);
    if (signedBy) {
      if (!graphMessage && messageJwsVersion(msg.configuration, this.deps.gate) !== "0.1")
        return fail("configuration-mismatch", "configuration requires a signed JSON-LD document");
      if (sender.actor !== signedBy.subject) {
        return fail(
          "sender-key-mismatch",
          "message names a different actor than the pinned key's subject",
        );
      }
      if (
        config &&
        config.integrity.status === "selected" &&
        config.integrity.alg !== signedBy.alg
      ) {
        return fail(
          "configuration-mismatch",
          `configuration requires ${config.integrity.alg}, message used ${signedBy.alg}`,
        );
      }
    } else {
      if (!config?.unsignedRequestKinds.includes(kind)) {
        return fail(
          "unsigned-not-allowed",
          `unsigned ${kind} not permitted by ${envelope.configuration}`,
        );
      }
      if (sender.actor || sender.onBehalfOf || sender.operator || (msg.evidence ?? []).length > 0) {
        return fail(
          "unsigned-not-allowed",
          "an unsigned message cannot claim an identity or carry evidence",
        );
      }
    }

    for (const part of msg.content ?? []) {
      if (!signedBy || digestContent(part.bytes) !== part.digest)
        return fail("evidence-invalid", "content digest does not match protected bytes");
    }
    if (new Set((msg.content ?? []).map((p) => p.id)).size !== (msg.content ?? []).length)
      return fail("malformed", "duplicate content part");

    if (!roots && signedBy && this.deps.gate.organizations && sender.onBehalfOf) {
      const current = await this.currentOrganizationActorKey(sender.onBehalfOf, signedBy);
      if (!current?.ok) {
        const reason = current?.reason ?? "lookup-failed";
        return fail(
          reason,
          reason === "lookup-failed"
            ? discoveryFailure(reason)
            : "signing key is absent from the current identifier document",
        );
      }
    }

    if (graphMessage) {
      for (const item of msg.evidence ?? []) {
        if (!(item instanceof EvidenceItemNode))
          return fail("evidence-invalid", "message evidence is not a graph wrapper");
        try {
          void item.value;
        } catch {
          const digest = item.credentialDigest;
          if (digest && this.unavailableLegacyCredentials.has(digest))
            return fail(
              "record-unavailable",
              "A retained legacy credential has no matching recorded admission.",
            );
          return fail("evidence-invalid", "prior-credential-missing-or-digest-mismatch");
        }
        if (item.credential && !item.credential.projectionMatches(item.format))
          return fail("evidence-invalid", "original-credential-projection-mismatch");
      }
    }
    if (roots && !this.roots?.matches(roots, msg, limits, this.deps.conversationScope))
      return fail("sender-key-mismatch", "The verified envelope differs from the trust question.");
    if (msg.evidence?.some((item) => item.terms !== undefined)) {
      const items = msg.evidence.map((item) =>
        item instanceof EvidenceItemNode ? item.toObject() : item,
      );
      if (!holderTerms) {
        const legacy = validateMessage({ ...msg, evidence: items }, false);
        if (!legacy.ok) return fail(legacy.reason, legacy.detail);
      }
      for (const item of items) {
        if (item.terms === undefined) continue;
        if (
          !isClaimEvidence(item) ||
          items.some((other) => other !== item && other.value === item.value)
        )
          return fail("malformed", "Holder terms require one signed statement.");
        try {
          if (typeof unverifiedEvidenceClaim(item).claimType !== "string")
            return fail("malformed", "Holder terms require a signed statement.");
        } catch {
          return fail("malformed", "Holder terms require a signed statement.");
        }
      }
    }
    for (const item of msg.evidence ?? [])
      if (item.format === "selective-disclosure+jws") {
        const verified = await verifySelectivePresentation(
          item,
          this.deps.trust,
          at,
          identity.actor,
        );
        this.deps.record(verified.verification);
        if (!verified.payload || verified.verification.outcome !== "valid")
          return fail(
            this.deps.gate.selectiveAnnual ? "bad-signature" : "evidence-invalid",
            "selective disclosure does not match its signed commitment",
          );
      }
    // Audience.
    if (envelope.to) {
      if (envelope.to.actor !== identity.actor)
        return fail("wrong-audience", `addressed to ${envelope.to.actor}`);
    } else {
      const answers = envelope.inReplyTo ? answersOurs(envelope.inReplyTo) : false;
      const publicConfig = config?.requesterAuthentication === "not-applicable";
      if (!(publicConfig && (answers || !signedBy))) {
        return fail("wrong-audience", "message has no audience");
      }
    }

    // Time window.
    const now = Date.parse(at);
    // Both the compact message and the RDF envelope retain the written timestamps.
    const timestamps = msg instanceof MessageNode ? envelope : msg;
    const created = instantClockTick(timestamps.createdAt ?? "");
    const expires = instantClockTick(timestamps.expiresAt ?? "");
    if (!Number.isFinite(created) || !Number.isFinite(expires))
      return fail("malformed", "createdAt and expiresAt must be explicitly offset instants");
    if (!Number.isFinite(now)) return fail("malformed", "invalid receiving clock");
    if (created > now + limits.maxClockSkewMs)
      return fail("not-yet-valid", "createdAt is in the future");
    if (expires <= now - limits.maxClockSkewMs && !(signedBy && rate?.late?.(msg)))
      return fail("expired", "message expired");
    if (expires - created > limits.maxMessageLifetimeMs || expires <= created) {
      return fail("lifetime-too-long", "message lifetime out of bounds");
    }
    // The envelope rule for the body times the runtime later compares (sst-ans.113).
    if (bodyInstants(msg).some((value) => !Number.isFinite(instantClockTick(value))))
      return fail("malformed", "body timestamps must be explicitly offset instants");
    if ((msg.evidence ?? []).length > limits.maxEvidenceItems) {
      return fail("bounds-exceeded", "too many evidence items");
    }
    const floor = this.deps.configurationFloor?.(msg);
    if (floor && !configurationAtLeast(msg.configuration, floor)) {
      return {
        ...fail(
          "configuration-mismatch",
          "the offered configuration does not meet the conversation configuration floor",
        ),
        configurationFloorMismatch: true,
      };
    }
    if (unsupported) {
      return { ...fail("unsupported-configuration", unsupported), unsupportedSender: signedBy };
    }
    if (roots && this.roots) {
      const result = this.roots.current(roots);
      if (result !== roots.result) {
        roots = { ...roots, result };
        return fail(
          result.reason ?? "lookup-failed",
          "The sender's path changed during verification.",
        );
      }
    }
    return {
      ok: true,
      message: msg,
      verification,
      ...(roots && { roots }),
      ...(signedBy ? { signedBy } : {}),
      ...(fetchedKey ? { fetchedKey } : {}),
      ...(fetchedKey && webId?.ok && webId.backing ? { fetchedBacking: webId.backing } : {}),
    };
  }

  configurationDecision(
    message: AnyMessage,
    digest: string,
    party: Iri,
    comparison: string,
    previous?: string,
  ): ActionIntent {
    const stack = (id: string) => {
      const gate = this.deps.gate;
      const installed =
        gate.configurations?.[id] ??
        (gate.configuration?.pilotConfiguration === id ? gate.configuration : undefined);
      if (installed) return installed.layers;
      if (id === CONFIG_ENTRY_EMAIL) return { ...BASELINE.layers, ...ENTRY_EMAIL_LAYERS };

      const layers = { ...BASELINE.layers };
      const name = id.split("/").at(-2) ?? "";
      for (const layer of Object.keys(layers) as (keyof typeof layers)[]) {
        if (name.startsWith(`${layer}-`)) layers[layer] = name.slice(layer.length + 1);
      }
      const integrity = configurationById(id)?.integrity;
      if (integrity?.status === "selected" && integrity.alg !== "EdDSA")
        layers.authenticity = `${integrity.mechanism}/${integrity.alg}`;
      return layers;
    };
    const before = comparison === UNKNOWN_EVICTED_CONFIGURATION ? undefined : stack(comparison);
    const after = stack(message.configuration);
    const layers = before
      ? (Object.keys(before) as (keyof typeof before)[])
          .filter((layer) => before[layer] !== after[layer])
          .map((layer) => ({
            layer,
            ...(previous ? { previous: before[layer] } : { stronger: before[layer] }),
            offered: after[layer],
          }))
      : [];
    return {
      action: "use",
      target: CONFIGURATION_STEP_DOWN,
      operation: CONFIGURATION_STEP_DOWN,
      recipient: party,
      conversation: message.conversation,
      parameters: {
        party,
        ...(previous ? { previous } : { stronger: comparison }),
        offered: message.configuration,
        layers,
        message: digest,
      },
    };
  }

  askConfigurationDecision(intent: ActionIntent, digest: string): void {
    const { party, previous, stronger, offered, layers } = intent.parameters;
    const changes = (
      layers as { layer: string; previous?: string; stronger?: string; offered: string }[]
    )
      .map((change) => `${change.layer}: ${change.previous ?? change.stronger} → ${change.offered}`)
      .join(", ");
    const rule = {
      id: CONFIGURATION_STEP_DOWN,
      text: "A weaker configuration in a new conversation requires the principal’s approval.",
    };
    this.verdictEvent("authority", "ask-principal", rule.text, { reason: "approval-required" });
    this.decisionEvent("ask-principal", rule.text, "approval-required");
    this.emit({
      part: "principal",
      kind: "ask-principal",
      reason: "approval-required",
      actionDigest: digest,
      rule,
      chat: {
        who: "agent",
        text:
          previous === UNKNOWN_EVICTED_CONFIGURATION
            ? `Allow ${party} to use ${offered}? An older eviction record did not identify the previous configuration. If you approve, later conversations with ${party} at ${offered} will not ask you again.`
            : previous
              ? `Allow ${party} to use ${offered} after ${previous}? ${changes}`
              : `Allow ${party} to use ${offered}? The host accepts the stronger ${stronger}. ${changes}`,
      },
      caption: rule.text,
    });
  }

  /**
   * Whether another mandate credential from the sender could cover the operation. It cannot widen
   * a delegation chain or what the agent is registered for. Under 0.2 an operation
   * requiring its own mandate fails if the presentation does not cover it.
   */
  mandateCouldWiden(rep: RepresentationAssessment): boolean {
    return (
      rep.reason === "representation-out-of-scope" &&
      !this.deps.mandateStatus &&
      !this.deps.gate.authorityChains &&
      !this.registrationRefused.has(rep)
    );
  }

  /**
   * Assess one representation statement: verified against the PINNED party key, and it
   * must name this actor (and key), this party, this operation, and be currently valid.
   * Records and returns the assessment. Establishes representation only — no permission.
   */
  async assessRepresentation(
    jws: string,
    expect: {
      actor: Iri;
      party?: Iri;
      operation: Iri;
      actorKid?: string;
      credential?: EmbeddedCredentialNode;
      conversation?: Iri;
      /** `mandate-signed` 0.2: what the conversation is about, which it must cover as well. */
      within?: Iri;
      /** The digest of the mandate accepted earlier here. Shown again, it is not asked about. */
      known?: string;
    },
    record = this.deps.record,
    recheck = false,
    checkedStatus?: (shown: ShownMandate) => void,
    scoped?: RootProofs,
  ): Promise<RepresentationAssessment> {
    const at = this.deps.now();
    const base = {
      type: "representation-assessment" as const,
      evaluator: this.deps.identity.actor,
      actor: expect.actor,
      party: expect.party ?? "unknown",
      operation: expect.operation,
      at,
    };
    const done = (a: RepresentationAssessment) => {
      record(a);
      return a;
    };
    if (this.roots && !scoped)
      return done({ ...base, outcome: "not-accepted", reason: "unsupported-configuration" });
    const check = scoped
      ? await scoped.verify(jws, TYP.representation, representationSchema, expect.party, "party")
      : await verifyStatement(jws, {
          trust: this.deps.trust,
          typ: TYP.representation,
          role: "party",
          schema: representationSchema,
          limits: this.deps.limits,
          verifier: this.deps.identity.actor,
          at,
        });
    if (!scoped) record(check.verification);
    const s =
      check.payload && expect.credential
        ? expect.credential.originalJws === jws && expect.credential.projectionMatches()
          ? (expect.credential
              .payload as unknown as import("../mechanisms/statements.js").RepresentationStatement)
          : undefined
        : check.payload;
    if (
      !s ||
      check.verification.outcome !== "valid" ||
      (check.signer && this.deps.gate.resolver?.resolveBlock({ party: check.signer.kid, at }))
    )
      return done({ ...base, outcome: "not-accepted", reason: "representation-invalid" });
    const wrongParty = expect.party !== undefined && s.party !== expect.party;
    if (check.signer?.subject !== s.party || wrongParty || s.actor !== expect.actor) {
      return done({
        ...base,
        party: s.party,
        statement: s.id,
        outcome: "not-accepted",
        reason: "representation-invalid",
      });
    }
    if (expect.actorKid && s.actorKid !== expect.actorKid) {
      return done({
        ...base,
        party: s.party,
        statement: s.id,
        outcome: "not-accepted",
        reason: "representation-invalid",
      });
    }
    const mandate = this.deps.gate.representationMandate?.(s.party, s.actor, s.mandateId);
    if (
      (mandate !== undefined || s.mandateId !== undefined || s.mandateVersion !== undefined) &&
      (!mandate ||
        s.mandateId === undefined ||
        s.mandateId !== mandate.id ||
        s.mandateVersion !== mandate.version ||
        Date.parse(s.validFrom) < Date.parse(mandate.validFrom) ||
        Date.parse(s.validUntil) > Date.parse(mandate.validUntil))
    )
      return done({
        ...base,
        party: s.party,
        statement: s.id,
        outcome: "not-accepted",
        reason: "representation-invalid",
      });
    const now = Date.parse(scoped ? this.deps.now() : at);
    if (now < Date.parse(s.validFrom) || now >= Date.parse(s.validUntil)) {
      return done({
        ...base,
        party: s.party,
        statement: s.id,
        outcome: "not-accepted",
        reason: "representation-expired",
      });
    }
    if (
      !s.operations.includes(expect.operation) ||
      (expect.within !== undefined && !s.operations.includes(expect.within))
    ) {
      return done({
        ...base,
        party: s.party,
        statement: s.id,
        outcome: "not-accepted",
        reason: "representation-out-of-scope",
      });
    }
    if (this.deps.gate.agentRegistry) {
      const failure = await this.deps.gate.agentRegistry.check(
        s.actor,
        s.party,
        s.actorKid,
        expect.operation,
        recheck,
      );
      if (failure) {
        const refused = done({
          ...base,
          party: s.party,
          statement: s.id,
          outcome: "not-accepted",
          reason: failure,
        });
        this.registrationRefused.add(refused);
        return refused;
      }
    }
    if (this.deps.gate.authorizationGrant) {
      const failure = await this.deps.gate.authorizationGrant.check(
        s.authorityGrant,
        s.actor,
        s.party,
        s.actorKid,
        expect.operation,
        recheck,
      );
      if (failure)
        return done({
          ...base,
          party: s.party,
          statement: s.id,
          outcome: "not-accepted",
          reason: failure,
        });
    }
    if (this.deps.gate.mandateCredential) {
      const failure = await this.deps.gate.mandateCredential.check(
        s.mandate,
        s.actor,
        s.party,
        s.actorKid,
        recheck,
      );
      if (failure)
        return done({
          ...base,
          party: s.party,
          statement: s.id,
          outcome: "not-accepted",
          reason: failure,
        });
    }
    const again = recheck || (expect.known && mandateDigest(s.mandate) === expect.known);
    if (this.deps.mandateStatus && s.mandate !== undefined && again && !expect.conversation) {
      const failure = await this.deps.mandateStatus.recall({
        mandate: s.mandate,
        party: s.party,
        actor: s.actor,
        kids: [s.actorKid],
      });
      if (failure)
        return done({
          ...base,
          party: s.party,
          statement: s.id,
          outcome: failure === "lookup-failed" ? "unresolved" : "not-accepted",
          reason: failure,
        });
    } else if (this.deps.mandateStatus && (!recheck || expect.conversation)) {
      const shown = {
        mandate: s.mandate,
        party: s.party,
        actor: s.actor,
        // AU-3: a message in a conversation has to be signed with the key the mandate names.
        kids: expect.conversation && !expect.actorKid ? [] : [s.actorKid],
      };
      const failure = await this.deps.mandateStatus.check(shown);
      checkedStatus?.(shown);
      if (failure)
        return done({
          ...base,
          party: s.party,
          statement: s.id,
          // Not knowing the status is not a finding against the sender (CORE-E-9).
          outcome: failure === "lookup-failed" ? "unresolved" : "not-accepted",
          reason: failure,
        });
    }
    return done({ ...base, party: s.party, statement: s.id, outcome: "accepted" });
  }

  /** Check a presentation against this message, including the current authority profile. */
  async checkRepresentation(
    conv: ConversationState,
    msg: AnyMessage,
    handler: OperationHandler,
    kid: string | undefined,
    accepted?: (index: number, shown?: ShownMandate) => void,
    signer: Pick<VerifiedSender, "party" | "subject"> | undefined = kid
      ? this.deps.trust.actorResolver(this.deps.now())(kid)
      : undefined,
    scoped?: RootProofs,
  ): Promise<RepresentationAssessment | undefined> {
    const party = msg.from.onBehalfOf;
    if (!handler.requiresRepresentation && (!party || (signer?.party ?? signer?.subject) === party))
      return undefined;
    return this.evaluateRepresentation(
      conv,
      msg,
      handler.description.id,
      kid,
      msg.evidence ?? [],
      accepted,
      false,
      undefined,
      undefined,
      undefined,
      scoped,
    );
  }

  async evaluateRepresentation(
    conv: ConversationState,
    msg: AnyMessage,
    operation: Iri,
    kid: string | undefined,
    evidence: readonly EvidenceItem[],
    accepted?: (index: number, shown?: ShownMandate) => void,
    recheck = false,
    purpose?: Iri,
    /** The agreement's operation, which a statement shown later has to cover too. */
    within?: Iri,
    /** The digest of the mandate accepted earlier in the conversation. */
    known?: string,
    scoped?: RootProofs,
  ): Promise<RepresentationAssessment> {
    // The current authority verdict records the recheck. Do not repeat the original
    // presentation's verification and assessment rows in the evidence ledger.
    const record = recheck ? () => {} : this.deps.record;
    const at = this.deps.now();
    const base = {
      type: "representation-assessment" as const,
      evaluator: this.deps.identity.actor,
      actor: msg.from.actor ?? "anonymous",
      party: msg.from.onBehalfOf ?? "unknown",
      operation,
      at,
    };
    const done = (a: RepresentationAssessment) => {
      record(a);
      return a;
    };
    if (this.roots && !scoped)
      return done({ ...base, outcome: "not-accepted", reason: "unsupported-configuration" });
    if (!msg.from.actor || !msg.from.onBehalfOf || (recheck && (!kid || !evidence.length)))
      return done({ ...base, outcome: "not-accepted", reason: "representation-missing" });
    const principal = this.principalOf(conv, msg.id);
    if (principal && principal !== msg.from.onBehalfOf)
      return done({ ...base, outcome: "not-accepted", reason: "representation-invalid" });
    if (
      this.deps.gate.authorityChains &&
      (!this.deps.gate.authorityChains.policy.operations ||
        this.deps.gate.authorityChains.policy.operations.includes(operation))
    ) {
      const credential = evidence.find(
        (e) => e.role === "representation" && e.format === "mandate-chain+jws",
      );
      const body = msg.body as unknown as JsonObject;
      const input = body.input as JsonObject | undefined;
      const expected = {
        actor: msg.from.actor,
        kid: kid ?? "",
        entity: msg.from.onBehalfOf,
        action: this.deps.gate.authorityChains.policy.actionField
          ? String(input?.request ?? "")
          : msg.kind,
        operation,
        subject: typeof input?.subject === "string" ? input.subject : msg.from.onBehalfOf,
        purpose:
          purpose ??
          (typeof body.purpose === "string"
            ? body.purpose
            : msg.kind === "propose" && typeof msg.body.terms.purpose === "string"
              ? msg.body.terms.purpose
              : ""),
      };
      const chain = new AuthorityChainChecks({
        ...this.deps.gate.authorityChains,
        ...(scoped &&
          credential && {
            resolver: scoped.chainResolver(
              credential.value,
              expected.subject,
              expected.action,
              this.deps.gate.authorityChains.resolver,
            ),
          }),
        scoped,
        trust: this.deps.trust,
        now: this.deps.now,
        verifier: this.deps.identity.actor,
        record,
      });
      const result = await chain.check(credential?.value, expected);
      if (result.ok && credential) accepted?.(evidence.indexOf(credential));
      return done({
        ...base,
        outcome: result.ok ? "accepted" : "not-accepted",
        ...(result.ok
          ? { statement: result.statement }
          : {
              reason: result.reason,
              ...(result.deciderRole ? { deciderRole: result.deciderRole } : {}),
            }),
      });
    }
    if (this.deps.gate.organizations) {
      const credential = evidence.find(
        (e) => e.role === "representation" && e.format === "organization-mandate+jws",
      );
      if (!credential || !kid)
        return done({ ...base, outcome: "not-accepted", reason: "representation-missing" });
      const body = msg.body as unknown as JsonObject;
      const requestedEntity = (body.input as JsonObject | undefined)?.entity;
      const authority = await this.organizations(record, scoped)?.authority(credential.value, {
        actor: msg.from.actor,
        kid,
        entity: msg.from.onBehalfOf,
        operation,
        action: this.deps.gate.organizations.policy.actionKinds?.[operation] ?? msg.kind,
        requestedEntity,
      });
      if (authority?.ok) accepted?.(evidence.indexOf(credential));
      return done({
        ...base,
        outcome: authority?.ok ? "accepted" : "not-accepted",
        ...(authority?.ok
          ? { statement: authority.statement }
          : { reason: authority?.reason ?? "lookup-failed" }),
      });
    }
    const items = evidence.filter((e) => e.role === "representation" && e.format === "jws-compact");
    if (items.length === 0)
      return done({ ...base, outcome: "not-accepted", reason: "representation-missing" });
    return (
      (await this.assessShown(
        items,
        {
          actor: msg.from.actor,
          party: msg.from.onBehalfOf,
          operation,
          ...(within ? { within } : {}),
          ...(known ? { known } : {}),
          ...(this.deps.mandateStatus && LASTING_KINDS.has(msg.kind)
            ? {
                conversation: conv.id,
                ...(conv.operation ? { within: conv.operation.id } : {}),
              }
            : {}),
          ...(kid ? { actorKid: kid } : {}),
        },
        record,
        recheck,
        (item, shown) => accepted?.(evidence.indexOf(item), shown),
        scoped,
      )) ?? done({ ...base, outcome: "not-accepted", reason: "representation-invalid" })
    );
  }

  principalOf(conv: ConversationState, before: Iri | number): Iri | undefined {
    return conv.peer.party ?? this.deps.establishedPrincipal?.(conv, before);
  }

  /** The first accepted statement, or the last tried. A status check ends the search. */
  async assessShown(
    items: readonly EvidenceItem[],
    expect: Parameters<InboundGate["assessRepresentation"]>[1],
    record = this.deps.record,
    recheck = false,
    accepted?: (item: EvidenceItem, shown?: ShownMandate) => void,
    scoped?: RootProofs,
  ): Promise<RepresentationAssessment | undefined> {
    let last: RepresentationAssessment | undefined;
    let checked: ShownMandate | undefined;
    for (const item of items) {
      last = await this.assessRepresentation(
        item.value,
        {
          ...expect,
          ...(item instanceof EvidenceItemNode && item.credential
            ? { credential: item.credential }
            : {}),
        },
        record,
        recheck,
        (shown) => {
          checked = shown;
        },
        scoped,
      );
      if (last.outcome === "accepted") accepted?.(item, checked);
      if (checked || scoped || last.outcome === "accepted") return last;
    }
    return last;
  }

  /** Resolve the operation and purpose together from the exchange this message answers. */
  representationScope(conv: ConversationState, msg: AnyMessage, referencePurpose?: Iri) {
    const agreed = this.deps.agreementTerms(conv.id)?.purpose;
    const purpose = typeof agreed === "string" ? agreed : undefined;
    const operation =
      msg.kind === "invoke" || msg.kind === "propose" || msg.kind === "deliver"
        ? msg.body.operation
        : conv.operation;
    if (!("ref" in msg.body)) return { operation, purpose };

    const ref = msg.body.ref;
    const recorded = this.deps.recordedMessage?.(ref);
    const original = recorded?.conversation === conv.id ? recorded : undefined;
    if (msg.kind === "refuse" && msg.body.termsDigest !== undefined) {
      if (
        original?.kind === "propose" &&
        original.body.termsDigest === msg.body.termsDigest &&
        digestOf(original.body.terms) === msg.body.termsDigest
      ) {
        const proposed = original.body.terms.purpose;
        return {
          operation: original.body.operation,
          purpose: typeof proposed === "string" ? proposed : purpose,
        };
      }
      return { operation, purpose };
    }
    const request = conv.requests?.[ref];
    const requested =
      original?.kind === "invoke"
        ? original.body.purpose
        : this.deps.requestPurpose?.(ref, conv.id);
    return {
      operation: request?.operation ?? operation,
      purpose: requested ?? referencePurpose ?? purpose,
    };
  }

  /** Reuse the proof, never the decision. A reference uses its signed delivery as the sender. */
  async recheckRepresentation(
    conv: ConversationState,
    msg: AnyMessage,
    scope: { operation: OperationRef; purpose: Iri | undefined; historyEnd?: number },
    kid: string | undefined,
    accepted?: (shown: ShownMandate) => void,
  ): Promise<RepresentationAssessment> {
    const earlier = this.deps.earlierRepresentation?.(conv, scope.historyEnd ?? msg.id);
    return this.evaluateRepresentation(
      conv,
      msg,
      scope.operation.id,
      kid,
      earlier ? [earlier.item] : [],
      (_, shown) => {
        if (shown) accepted?.(shown);
      },
      true,
      scope.purpose,
    );
  }

  /** A later observation may end a saved path, even on refusal. Stage that knowledge with
   * the decision, so an old document returning after restart cannot revive the fact or mandate.
   * If writing a refusal fails and the process ends, the observation is lost with the run.
   * The next lookup sees it again. */
  checkpointIssuerChanges(staged?: GateMemory): GateMemory | undefined {
    const roots = this.roots!;
    const memory = staged ?? this.deps.memory;
    const ended = (fact: AdmittedFact) =>
      !fact.issuerPathEnded && fact.issuerAnswer && roots.endReason(fact.issuerAnswer);
    const mark = <T extends AdmittedFact>(fact: T) => ({
      ...fact,
      issuerPathEnded: true as const,
      issuerPathEnd: ended(fact) || ("route-changed" as const),
    });
    const facts = [...memory.facts.values()].filter(ended);
    const holds = Object.values(memory.precedenceHolds).filter(ended);
    if (!facts.length && !holds.length) return staged;
    const next = staged ?? memory.copy();
    for (const fact of facts) next.facts.set(fact.id, mark(fact));
    for (const fact of holds) next.precedenceHolds[fact.id] = mark(fact);
    for (const [task, items] of Object.entries(next.contexts))
      next.contexts[task] = items.map((item) => (ended(item) ? mark(item) : item));
    return next;
  }

  /** Check usability independently of task coverage or precedence holds. */
  assessFactUse(
    fact: AdmittedFact,
    request: FactUseRequest,
    fresh = false,
    /** What the message at hand learned about saved paths. */
    asked?: AskedAgain,
  ): FactUse {
    const { gate, identity } = this.deps;
    if (!fact.statement || fact.digest !== digestOf(fact.statement)) return { usable: false };
    const quality = StatementQualityNode.from({
      ...fact.statement,
      method: fact.method ?? fact.statement.method,
    } as Claim);
    if (
      !(fresh && this.certifiedAt.get(fact) === request.at) &&
      this.statementFitness(quality, request.at).verdict !== "pass"
    )
      return { usable: false };
    if (
      evaluateItemTerms(
        fact.terms,
        {
          admittedAt: fact.admittedAt,
          ...request,
          agent: identity.actor,
          party: identity.party,
          action: "use",
          target: fact.id,
        },
        undefined,
        activeConfiguration(this.deps.gate),
      ).verdict !== "pass"
    )
      return { usable: false };

    const authorities = factAuthorities(fact);
    if (this.roots) {
      const answer = fact.issuerAnswer;
      const allowed = gate.claimSources?.[fact.claimType];
      if (
        !authorities ||
        !answer ||
        (allowed && !allowed.includes(fact.source)) ||
        answer.question.purpose !== request.purpose ||
        !this.roots.matchesFact(answer, fact)
      )
        return { usable: false };
      const refusal = pathRefusal(fact, answer, request.purpose, this.roots, asked);
      return refusal ? { usable: false, refusal } : { usable: true };
    }
    // The current admission checked the source trust store even without an own-list resolver.
    if (fresh && !gate.resolver && authorities !== undefined) return { usable: true };
    const authorityRefusal = recheckRetainedAuthorities(gate.resolver, authorities, request.at);
    return authorityRefusal ? { usable: false, authorityRefusal } : { usable: true };
  }

  resolvePrecedence(
    purpose: string | undefined,
    task = this.deps.gate.taskId ?? "*",
    fresh: ReadonlySet<string> = new Set(),
    at = this.deps.now(),
    retentionDays?: number,
    /** Filled with the statements a better source has replaced for this purpose. */
    superseded?: string[],
  ): string | undefined {
    const { reliance } = this.deps.gate;
    const { memory } = this.deps;
    const request = { purpose, at, retentionDays };
    for (const rule of reliance?.rules ?? []) {
      if (!rule.precedence) continue;
      const inScope = (fact: AdmittedFact) =>
        fact.claimType === rule.claimType && fact.admittedPurpose === purpose;
      const reopened = new Set<string>();
      const facts: AdmittedFact[] = [];
      for (const fact of memory.facts.values()) {
        if (!inScope(fact)) continue;
        const use = this.assessFactUse(fact, request, fresh.has(fact.id));
        if (use.usable) facts.push(fact);
        else reopened.add(fact.id);
      }
      const eligibleHolds: AdmittedFact[] = [];
      const heldBy = new Map<string, string[]>();
      for (const fact of Object.values(memory.precedenceHolds)) {
        if (!inScope(fact) || memory.facts.has(fact.id)) continue;
        const use = this.assessFactUse(fact, request);
        if (use.usable) eligibleHolds.push(fact);
        else reopened.add(fact.id);
        const dependencies = [...(fact.disputedWith ?? [])];
        if (fact.supersededBy) dependencies.push(fact.supersededBy);
        for (const id of dependencies) {
          const dependents = heldBy.get(id) ?? [];
          dependents.push(fact.id);
          heldBy.set(id, dependents);
        }
      }
      // Follow the holds even through ineligible intermediates. The set visits each ID once.
      for (const id of reopened) {
        for (const dependent of heldBy.get(id) ?? []) reopened.add(dependent);
      }
      const alternatives = new Set(eligibleHolds.filter((fact) => reopened.has(fact.id)));
      facts.push(...alternatives);
      const groups = new Map<string, AdmittedFact[]>();
      for (const fact of facts) {
        const key = digestOf({ subject: fact.subject, period: fact.statement?.period ?? null });
        const group = groups.get(key) ?? [];
        group.push(fact);
        groups.set(key, group);
      }
      const value = (f: AdmittedFact) =>
        Object.fromEntries(
          Object.entries(f.statement ?? {}).filter(
            ([k]) =>
              ![
                "id",
                "issuer",
                "method",
                "asOf",
                "issuedAt",
                "terms",
                "validUntil",
                "status",
                "rank",
                "yieldTo",
                "resourceGrant",
              ].includes(k),
          ),
        );
      for (const group of groups.values()) {
        if (new Set(group.map((f) => digestOf(value(f)))).size < 2) {
          for (const fact of group) if (alternatives.has(fact)) memory.resumePrecedence(fact);
          continue;
        }
        const policy = rule.precedence;
        const compare = (a: AdmittedFact, b: AdmittedFact) => {
          const ar = policy.sources.indexOf(a.source),
            br = policy.sources.indexOf(b.source);
          if (ar < 0 || br < 0) return 0;
          const rank = br - ar;
          const age = Date.parse(a.asOf ?? "") - Date.parse(b.asOf ?? "");
          return policy.freshness === "newer-first"
            ? Number.isFinite(age) && age !== 0
              ? age
              : rank
            : rank || (Number.isFinite(age) ? age : 0);
        };
        const winner = group.find((a) =>
          group.every(
            (b) => a === b || digestOf(value(a)) === digestOf(value(b)) || compare(a, b) > 0,
          ),
        );
        if (!winner) {
          const ids = group.map((f) => f.id);
          for (const fact of group) {
            this.deps.memory.holdForPrecedence(fact, { disputedWith: ids }, task);
            this.deps.memory.refusals[`statement:${fact.id}`] = "completeness-not-established";
          }
          const detail = `Conflicting statements require an order: ${group.map((f) => `${f.id} from ${f.source}`).join("; ")}.`;
          const record = { type: "precedence-unresolved", statements: ids, purpose };
          this.deps.record(record);
          this.verdictEvent("fitness", "ask-more", detail, {
            reason: "completeness-not-established",
          });
          return detail;
        }
        for (const fact of group) {
          if (fact.id === winner.id || digestOf(value(fact)) === digestOf(value(winner))) {
            if (alternatives.has(fact)) memory.resumePrecedence(fact);
            continue;
          }
          this.deps.memory.holdForPrecedence(
            fact,
            {
              supersededBy: winner.id,
              ...(fact.admittingDelivery &&
                winner.digest && {
                  supersedingRevision: {
                    digest: winner.digest,
                    ...(winner.admittingDelivery && { receipt: winner.admittingDelivery.receipt }),
                  },
                }),
            },
            task,
          );
          this.deps.memory.refusals[`statement:${fact.id}`] = "superseded-by-better-source";
          const record = {
            type: "statement-superseded",
            statement: fact.id,
            digest: fact.digest,
            by: winner.id,
            purpose,
            reason: "superseded-by-better-source",
          };
          this.deps.record(record);
          // The earlier statement is not the one to rely on. It is left out, and nothing is refused.
          this.verdictEvent(
            "fitness",
            "fail",
            `${fact.id} is retained but superseded by ${winner.id} for this purpose.`,
            {
              reason: "superseded-by-better-source",
              ...(this.recordSubject && fact.digest
                ? { recordSubject: { ...this.recordSubject, statementDigest: fact.digest } }
                : {}),
            },
          );
          superseded?.push(fact.id);
        }
      }
    }
    return undefined;
  }

  /** Plain name for a claim. */
  labelOf(c: Claim): string {
    const label = this.deps.gate.originHosted?.nonTransferable(String(c.id))
      ? `${this.name(c.issuer)}'s unsigned product record`
      : (this.deps.gate.claimLabel?.(c as unknown as Record<string, unknown>) ??
        `${this.name(c.issuer)}'s ${
          c.claimType === "mortgage.product"
            ? "signed product terms"
            : c.claimType
                .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
                .replace(/[._-]/g, " ")
                .toLowerCase() + " statement"
        }`);
    const mapping = (c as JsonObject).derivation as JsonObject | undefined;
    return mapping?.type === "code-mapping" && mapping.approximate === true
      ? `${label} (approximate mapping; reduced standing)`
      : label;
  }

  async pointerAtDelivery(
    item: EvidenceItem,
    msg: AnyMessage,
  ): Promise<
    { pointer: AccessPointer; claim: Claim } | { reason: ReasonCode; resolution?: Resolution }
  > {
    const at = this.deps.now();
    const checked = await verifyAccessPointer(item.value, {
      trust: this.deps.trust,
      limits: this.deps.limits,
      verifier: this.deps.identity.actor,
      at,
    });
    this.deps.record(checked.verification);
    const p = checked.payload as AccessPointer | undefined;
    if (
      !p ||
      checked.verification.outcome !== "valid" ||
      checked.signer?.subject !== p.issuer ||
      p.issuer !== msg.from.actor ||
      checked.signer.party !== p.owner ||
      p.owner !== msg.from.onBehalfOf
    )
      return { reason: "evidence-invalid" };
    if (p.reader.actor !== this.deps.identity.actor || p.reader.party !== this.deps.identity.party)
      return { reason: "not-authorised" };
    if (Date.parse(p.validUntil) <= Date.parse(at)) return { reason: "grant-expired" };
    const agreement = referenceAgreement.safeParse(this.deps.agreementTerms(msg.conversation));
    if (
      msg.kind !== "deliver" ||
      msg.body.basis.kind !== "agreement" ||
      p.agreement !== msg.body.basis.agreement ||
      !agreement.success ||
      p.owner !== agreement.data.application.applicant ||
      p.purpose !== agreement.data.purpose ||
      Date.parse(p.validFrom) > Date.parse(at) ||
      Date.parse(p.validFrom) >= Date.parse(p.validUntil) ||
      Date.parse(p.validUntil) > Date.parse(deadline(p.validFrom, agreement.data.retentionDays)) ||
      p.copy.deleteBy !== deadline(p.validFrom, agreement.data.retentionDays) ||
      !agreement.data.evidenceRequest.some((r) => r.claimType === p.item.claimType) ||
      !p.resource.startsWith(`${this.deps.gate.accessPod?.storage.origin}/`) ||
      p.resource.endsWith("/") ||
      p.terms.termsDigest !== referenceTerms(p.terms.supplier, p.terms.grant).termsDigest ||
      digestOf(p.terms.grant) !==
        digestOf(referenceGrant(p.agreement, agreement.data, p.owner, p.reader.party).policy)
    )
      return { reason: "evidence-invalid" };
    const lookup = {
      evaluator: this.deps.identity.actor,
      source: p.item.issuer,
      claimType: p.item.claimType,
      subject: p.owner,
      at,
    };
    const resolution = this.deps.gate.resolver?.resolveSource({ ...lookup, purpose: p.purpose });
    if (resolution?.outcome === "blocked")
      return { reason: "source-not-authoritative", resolution };
    const accepted = resolution ?? this.deps.trust.assessSource(lookup);
    const sources = this.deps.gate.claimSources?.[p.item.claimType];
    if (accepted.outcome !== "accepted" || (sources && !sources.includes(p.item.issuer)))
      return { reason: "evidence-invalid" };
    return { pointer: p, claim: { ...p.item, subject: p.owner, terms: p.terms.supplier } };
  }

  /** Source: who stands behind one relayed claim, and is that source accepted for it? */
  private queryBindingFailure(claim: Claim, taskId: string | undefined) {
    const derivation = claim.derivation as JsonObject | undefined;
    const presented =
      typeof derivation?.queryGrant === "string"
        ? this.deps.presentedSubjectGrant?.(derivation.queryGrant, taskId)
        : undefined;
    if (derivation?.subjectConsent === undefined && !presented) return;
    if (
      presented &&
      presented.taskMatches &&
      presented.issuer === claim.issuer &&
      presented.subject === claim.subject &&
      presented.consent === derivation?.subjectConsent
    )
      return;
    return {
      verdict: "fail" as const,
      reason: "source-not-authoritative",
      claim,
      rule: {
        id: "DA-13",
        text: "A subject query answer must match the grant the reader presented.",
      },
    };
  }

  protected readSigned(
    jws: string,
    role: "issuer" | "party" | "actor",
    at: string,
    resolve?: (kid: string) => PinnedKey | undefined,
  ): Promise<StatementCheck<Claim>> {
    return verifyStatement(jws, {
      ...(resolve && { resolve }),
      trust: this.deps.trust,
      typ: TYP.statement,
      role,
      schema: claimSchema,
      limits: this.deps.limits,
      verifier: this.deps.identity.actor,
      at,
    });
  }

  /** What this gate knows about the keys and status lists that a result proof relies on. */
  protected resultMetadata(
    policy: unknown,
    presentation: unknown,
    publisherPins: Parameters<typeof admittedResultPolicy>[3],
    purpose: Iri | undefined,
  ): ReturnType<typeof admittedResultPolicy> {
    return admittedResultPolicy(
      this.deps.memory,
      policy,
      presentation,
      publisherPins,
      this.deps.gate.proofIssuerKeys ?? [],
      {
        agent: this.deps.identity.actor,
        party: this.deps.identity.party,
        purpose,
        at: this.deps.now(),
        reliance: this.deps.gate.reliance,
        configuration: activeConfiguration(this.deps.gate),
      },
    );
  }

  private statementHint(item: EvidenceItem): Claim | undefined {
    try {
      return claimSchema.safeParse(unverifiedEvidenceClaim(item)).data;
    } catch {
      return undefined;
    }
  }

  async assessClaim(
    item: EvidenceItem,
    subject: Iri | undefined,
    subjectOfOrRequiredRole?: ((claim: Claim) => Iri | undefined) | "party",
    taskId = this.deps.gate.taskId,
    /** The purpose the caller would rely on the claim for. */
    purpose?: Iri,
    sender?: VerifiedSender,
    roots?: { readonly sender: Iri; readonly lookups?: EvidenceLookups },
  ): Promise<{
    verdict: Verdict;
    reason?: string;
    claim?: Claim;
    signerParty?: Iri;
    indexReceiptFailed?: true;
    verifiedCondition?: false;
    methodOverride?: string;
    authorities?: readonly Iri[];
    resolution?: Resolution;
    rootAnswer?: Answer;
    rule?: { id: string; text: string };
  }> {
    const subjectOf =
      typeof subjectOfOrRequiredRole === "function" ? subjectOfOrRequiredRole : undefined;
    const requiredRole = subjectOfOrRequiredRole === "party" ? subjectOfOrRequiredRole : undefined;
    const at = this.deps.now();
    let rootAnswer: Answer | undefined;
    let resolve: ReturnType<typeof methodFor>;
    if (this.roots) {
      if (
        !roots ||
        !purpose ||
        requiredRole ||
        item.role !== "credential" ||
        item.format !== "jws-compact"
      )
        return { verdict: "fail", reason: "unsupported-configuration" };
      let hint: Claim | undefined;
      try {
        hint = claimSchema.safeParse(unverifiedEvidenceClaim(item)).data;
      } catch {
        return { verdict: "fail", reason: "evidence-invalid" };
      }
      const kid = peekHeader(item.value).kid;
      if (!hint || !kid || !/^[\w-]{43}$/.test(kid) || !isRootIdentifier(hint.issuer))
        return { verdict: "fail", reason: "evidence-invalid" };
      const { issuer, claimType } = hint;
      if (
        hint.derivation ||
        (hint.status !== undefined && !this.deps.gate.organizations) ||
        hint.method === "derived" ||
        claimType === "joint.message" ||
        claimType === "payment-receipt" ||
        claimType === "invoice" ||
        this.deps.gate.trustedIndex
      )
        return { verdict: "fail", reason: "unsupported-configuration" };
      const about = hint.subject ?? (subjectOf ? subjectOf(hint) : subject);
      if (!roots.lookups?.take()) return { verdict: "fail", reason: "bounds-exceeded" };
      rootAnswer = await this.roots.issuer(
        {
          identifier: issuer,
          party: issuer,
          role: "issuer",
          kid,
          purpose,
          claimTypes: [claimType],
          actions: [],
          ...(about && { subject: about }),
        },
        roots.sender,
      );
      const current = this.roots.current(rootAnswer);
      const allowed = this.deps.gate.claimSources?.[claimType];
      const result =
        current.reason !== "prohibited" && allowed && !allowed.includes(issuer)
          ? { ...current, verdict: "fail" as const, reason: "source-not-authoritative" as const }
          : current;
      rootAnswer = { ...rootAnswer, result };
      resolve = methodFor(rootAnswer, issuer, "issuer");
      const { verdict, reason } = rootAnswer.result;
      if (!resolve || verdict !== "pass")
        return {
          verdict: verdict === "pass" ? "fail" : verdict,
          ...(verdict === "ask-principal" && { claim: hint }),
          reason: reason ?? "unknown-key",
          rootAnswer,
        };
    }
    if (item.format === "origin-hosted") {
      const node = await this.deps.gate.originHosted?.verify(
        item,
        this.deps.trust,
        at,
        this.deps.identity.actor,
        (entry) => this.deps.record(entry),
        this.deps.gate.resolver,
      );
      if (!node) return { verdict: "fail", reason: "evidence-invalid" };
      const claim = node.live as Claim,
        issuer = node.string("issuer")!,
        kind = node.string("claimType")!,
        about = node.string("subject") ?? subject;
      const bindingFailure = this.queryBindingFailure(claim, taskId);
      if (bindingFailure) return bindingFailure;
      const input = {
        evaluator: this.deps.identity.actor,
        source: issuer,
        claimType: kind,
        ...(about ? { subject: about } : {}),
        at,
      };
      const resolution = this.deps.gate.resolver?.resolveSource({ ...input, purpose }),
        outcome = resolution?.outcome ?? this.deps.trust.assessSource(input).outcome;
      const permitted = this.deps.gate.claimSources?.[kind];
      const ok = outcome === "accepted" && (!permitted || permitted.includes(issuer));
      if (ok) this.keepSourceQuestion({ ...input, purpose });
      if (ok) this.observeVerified(claim, item);
      return {
        verdict: ok ? "pass" : outcome === "unresolved" ? "indeterminate" : "fail",
        reason: ok
          ? "source-accepted"
          : outcome === "unresolved"
            ? "lookup-failed"
            : outcome === "no-route"
              ? "source-unknown"
              : "source-not-authoritative",
        claim,
        ...(resolution ? { resolution } : {}),
      };
    }
    const verify = (role: "issuer" | "party" | "actor") =>
      this.readSigned(item.value, role, at, resolve);
    let check =
      item.format === "selective-disclosure+jws"
        ? ((await verifySelectivePresentation(
            item,
            this.deps.trust,
            at,
            this.deps.identity.actor,
          )) as StatementCheck<Claim>)
        : await verify(requiredRole ?? "issuer");
    // A party pinned at its introduction (an organization's own key) may also make statements.
    if (!rootAnswer && !requiredRole && check.verification.outcome === "unknown-key")
      check = await verify("party");
    if (!rootAnswer && !requiredRole && check.verification.outcome === "unknown-key") {
      const reading = await verify("actor");
      if (
        reading.verification.outcome === "valid" &&
        (reading.payload?.method !== "derived" || !reading.payload.derivation) &&
        (reading.payload?.method !== "model-output" ||
          typeof (reading.payload as JsonObject).originalDigest !== "string" ||
          typeof (reading.payload as JsonObject).implementation !== "string")
      )
        return { verdict: "fail", reason: "evidence-invalid" };
      check = reading;
    }
    let registered: Resolution | undefined;
    // TF-5: only a verified sender can use the register's key for its own statement.
    if (
      !rootAnswer &&
      !requiredRole &&
      sender &&
      item.format === "jws-compact" &&
      check.verification.outcome === "unknown-key" &&
      check.verification.verificationMaterial === sender.kid
    ) {
      const hint = this.statementHint(item);
      if (hint) {
        const answer = this.deps.gate.resolver?.statementKey(
          {
            evaluator: this.deps.identity.actor,
            source: hint.issuer,
            claimType: hint.claimType,
            subject: hint.subject ?? (subjectOf ? subjectOf(hint) : subject),
            purpose,
            at,
          },
          sender,
        );
        if (answer) {
          const { key } = answer;
          const retry = await this.readSigned(item.value, "issuer", at, (kid) =>
            kid === key.kid ? key : undefined,
          );
          // A different signer can name the sender's kid. Keep the original refusal.
          if (retry.verification.outcome === "valid" && retry.payload) {
            check = retry;
            registered = answer.resolution;
          }
        }
      }
    }
    this.deps.record(check.verification);
    const verifiedPayload = check.payload;
    const s =
      verifiedPayload &&
      item instanceof EvidenceItemNode &&
      item.credential?.types.has("https://www.w3.org/2018/credentials#VerifiableCredential")
        ? (item.credential.payload as Claim)
        : verifiedPayload;
    if (!s || check.verification.outcome !== "valid")
      return {
        verdict: "fail",
        reason: check.verification.outcome === "unknown-key" ? "unknown-key" : "evidence-invalid",
        ...(rootAnswer && { rootAnswer }),
      };
    const metadata = StatementQualityNode.from(s);
    // Legacy claim schemas admit non-IRI identifiers. Keep those exact readings until
    // their credential admission is migrated; valid issuer/subject IRIs read the graph.
    const issuer = metadata.issuer ?? s.issuer;
    const sourceSubject = metadata.claimSubject ?? s.subject;
    if (
      metadata.method === "model-output" &&
      (typeof s.originalDigest !== "string" ||
        typeof s.implementation !== "string" ||
        typeof s.implementationDigest !== "string")
    )
      return { verdict: "fail", reason: "evidence-invalid", claim: s };
    if (check.signer?.subject !== issuer)
      return { verdict: "fail", reason: "evidence-invalid", claim: s };
    const bindingFailure = this.queryBindingFailure(s, taskId);
    if (bindingFailure) return bindingFailure;
    this.observeVerified(s, item);
    if (rootAnswer && this.roots && this.deps.gate.organizations && roots) {
      const { purpose, subject, claimTypes, actions } = rootAnswer.question;
      const proofs = new RootProofs(
        this.roots,
        this.deps,
        { identifier: roots.sender, kid: "", purpose },
        [rootAnswer],
        { purpose, subject, claimTypes, actions },
        roots.lookups,
      );
      const organizations = this.organizations(undefined, proofs)!;
      const binding = await organizations.key(issuer, check.signer.kid, issuer, check.signer.role);
      const required = this.deps.gate.organizations.policy.statusClaims?.includes(
        metadata.claimType,
      );
      const status = !binding.ok
        ? binding
        : s.status !== undefined || required
          ? await organizations.status(issuer, s.status)
          : binding;
      const reason = proofs.current() ?? (!status.ok ? status.reason : undefined);
      if (reason) {
        const failed = proofs.paths.find((p) => this.roots!.current(p).verdict !== "pass");
        return {
          verdict: reason === "lookup-failed" ? "indeterminate" : "fail",
          reason,
          rootAnswer: failed ?? proofs.supporting(rootAnswer),
        };
      }
      rootAnswer = proofs.supporting(rootAnswer);
    } else if (this.deps.gate.organizations && check.signer) {
      const current = await this.organizations()?.key(
        issuer,
        check.signer.kid,
        issuer,
        check.signer.role,
      );
      if (!current?.ok)
        return { verdict: "fail", reason: current?.reason ?? "lookup-failed", claim: s };
      if (
        this.deps.gate.organizations.policy.statusClaims?.includes(metadata.claimType) &&
        (!s.status || typeof s.status !== "object")
      )
        return { verdict: "fail", reason: "lookup-failed", claim: s };
      if (s.status && typeof s.status === "object") {
        const status = await this.organizations()?.status(issuer, s.status);
        if (!status?.ok)
          return { verdict: "fail", reason: status?.reason ?? "lookup-failed", claim: s };
      }
    }
    if (
      metadata.method === "derived" &&
      this.deps.gate.rules?.length &&
      (!s.derivation || typeof s.derivation !== "object" || Array.isArray(s.derivation))
    )
      return { verdict: "fail", reason: "derivation-not-verified", claim: s };
    // The claim's own subject, when it names one: a bank's statement relayed by the bank's
    // agent is still about the account holder.
    // Recomputed outputs get their source authority from their admitted original inputs.
    // The source phase below verifies the rule, exact inputs, output and inherited terms.
    if (metadata.method === "derived" && inheritsInputAuthority(s))
      return {
        verdict: "pass",
        reason: "source-accepted",
        claim: s,
        signerParty: check.signer.role === "actor" ? check.signer.party : undefined,
      };
    const about = sourceSubject ?? (subjectOf ? subjectOf(s) : subject);
    const input = {
      evaluator: this.deps.identity.actor,
      source: issuer,
      claimType: metadata.claimType,
      ...(about ? { subject: about } : {}),
      at,
    };
    if (rootAnswer) {
      const { question } = rootAnswer;
      if (
        question.identifier !== issuer ||
        question.claimTypes[0] !== metadata.claimType ||
        question.subject !== about ||
        question.purpose !== purpose
      )
        return { verdict: "fail", reason: "evidence-invalid", rootAnswer };
      return { verdict: "pass", reason: "source-accepted", claim: s, rootAnswer };
    }
    // The register can verify the signature even when the principal restricts reliance.
    const resolution =
      registered && !this.deps.trust.hasSourceRule(input)
        ? registered
        : this.deps.gate.resolver?.resolveSource({ ...input, purpose });
    const outcome = resolution?.outcome ?? this.deps.trust.assessSource(input).outcome;
    const permittedSources = this.deps.gate.claimSources?.[metadata.claimType];
    if (outcome !== "no-route" && permittedSources && !permittedSources.includes(issuer))
      return {
        verdict: "fail",
        reason: "source-not-authoritative",
        claim: s,
        ...(resolution ? { resolution } : {}),
      };
    if (outcome === "accepted") this.keepSourceQuestion({ ...input, purpose });
    const signerParty = check.signer.role === "actor" ? check.signer.party : undefined;
    if (
      outcome === "accepted" &&
      signerParty &&
      metadata.method === "derived" &&
      (s.derivation as JsonObject | undefined)?.assurance === "attested"
    ) {
      const block = this.deps.gate.resolver?.resolveBlock({
        party: signerParty,
        at,
        question: `May the receiver rely on ${this.name(signerParty)} to attest this derived statement?`,
      });
      if (block)
        return { verdict: "fail", reason: "source-not-authoritative", claim: s, resolution: block };
    }
    const verdict: Verdict =
      outcome === "accepted" ? "pass" : outcome === "unresolved" ? "indeterminate" : "fail";
    const reason =
      verdict === "pass"
        ? "source-accepted"
        : verdict === "indeterminate"
          ? "lookup-failed"
          : outcome === "no-route"
            ? "source-unknown"
            : "source-not-authoritative";
    return {
      verdict,
      reason,
      claim: s,
      ...(outcome === "accepted" &&
      signerParty &&
      metadata.method === "derived" &&
      (s.derivation as JsonObject | undefined)?.assurance === "attested"
        ? { authorities: [signerParty] }
        : {}),
      ...(resolution ? { resolution } : {}),
      ...(resolution?.rule
        ? {
            rule: {
              id: resolution.rule.id,
              text: `${this.name(issuer)} is accepted for ${metadata.claimType} claims.`,
            },
          }
        : {}),
    };
  }

  verdictEvent(
    check: InboundCheck,
    verdict: Verdict,
    caption: string,
    { clause, ...extra }: Partial<TraceEventInput> & { clause?: string } = {},
    observation?: TraceObservation,
  ): void {
    this.emit(
      {
        part: "inbound-gate",
        kind: "check",
        check,
        verdict,
        ...checkRefs(this.deps.gate, check, clause ?? extra.rule?.id),
        // Every verdict carries a code; a pass without one of its own takes the check's pass code.
        ...(verdict === "pass" && !extra.reason ? { reason: PASS_CODE[check] } : {}),
        ...extra,
        caption,
      },
      observation,
    );
  }

  /** A paid acceptance is an agreement only when both native credential proofs verify. */
  async checkAgreementCredential(
    message: MessageNode,
    offer?: MessageNode,
  ): Promise<string | undefined> {
    const protocol = this.deps.gate.agreementCredential;
    if (!protocol) return undefined;
    const checked = await protocol.check(message, offer, this.deps.trust, this.deps.now());
    if (checked.state === "not-applicable") return undefined;
    this.verdictEvent(
      "authority",
      checked.reason ? "fail" : "pass",
      checked.reason === "no-agreement"
        ? "Only the valuer's proof is present. This remains an offer, not an agreement."
        : checked.reason
          ? "The agreement credential proofs, terms or current status could not be verified."
          : checked.state === "agreement"
            ? "Both parties' Data Integrity proofs cover the same valuation terms and their signed status lists are clear."
            : "The valuer's Data Integrity proof establishes an offer; the acceptor's proof is still required.",
      {
        reason: checked.reason ?? "authority-valid",
        ...(checked.credential
          ? {
              fact: {
                id: checked.credential.id!,
                label:
                  checked.state === "agreement"
                    ? "The two-proof valuation agreement"
                    : "The valuer's signed credential offer",
                claimType: "agreement.credential",
                subject: message.id,
                source: checked.credential.issuer,
                value: checked.credential,
              },
            }
          : {}),
      },
    );
    return checked.reason;
  }

  decisionEvent(
    outcome: InboundOutcome,
    caption: string,
    reason?: string,
    messageId?: string,
    messageDigest?: string,
    observation?: Exclude<TraceObservation, { kind: "payload" }>,
    question?: string,
    resolution?: TraceEventInput["resolution"],
  ): void {
    this.emit(
      {
        part: "inbound-gate",
        kind: "decision",
        ...(question && { question }),
        ...(resolution && { resolution }),
        verdict: OUTCOME_VERDICT[outcome],
        outcome,
        ...(messageId ? { messageId } : {}),
        ...(messageDigest ? { messageDigest } : {}),
        ...(reason ? { reason } : {}),
        caption,
      },
      observation?.kind === (outcome === "admit" ? "admitted-statements" : "refused-statement") &&
        (outcome === "admit" || outcome === "refuse")
        ? observation
        : undefined,
    );
  }

  admissionObservation(
    claims: readonly Claim[],
  ): Extract<TraceObservation, { kind: "admitted-statements" }> | undefined {
    const statements = claims.flatMap((claim) => {
      const verified = this.verifiedStatements.get(claim);
      // Local interpretations and altered claims have no matching verification.
      return verified && verified.claimDigest === digestOf(claim) ? [verified] : [];
    });
    if (statements.length)
      return { kind: "admitted-statements", party: this.deps.identity.party, statements };
  }

  /** Refusals are gate records, never core context or admitted facts. */
  private failedClaim(c: Claim, reason: string, task: string): void {
    this.deps.memory.refusals[
      `${this.deps.gate.taskId ?? task}|${c.claimType}|${c.subject ?? ""}`
    ] = reason;
    this.deps.memory.refusals[`statement:${c.id ?? digestOf(c)}`] = reason;
    const holdKey = `${this.deps.gate.taskId ?? task}|${c.id ?? digestOf(c)}`;
    delete this.deps.memory.relianceHolds[holdKey];
    if (
      this.deps.gate.personMayRelyOn?.includes(c.claimType) &&
      ["source-not-authoritative", "source-unknown", "method-not-accepted"].includes(reason) &&
      ["self-reported", "reported-by-subject"].includes(c.method ?? "") &&
      c.issuer === c.subject
    ) {
      const taskId = this.deps.gate.taskId ?? task;
      this.deps.memory.relianceHolds[`${taskId}|${c.id ?? digestOf(c)}`] = {
        task: taskId,
        statement: copyData(c) as JsonObject,
        digest: digestOf(c),
        reason,
      };
    }
  }

  /** Whether some new statement of this kind could still pass (Decision Semantics 5.2). */
  async curable(claimType: string, subject?: string, purpose?: Iri): Promise<boolean> {
    const { gate, trust, identity, limits } = this.deps;
    const at = this.deps.now();
    return couldPass(
      {
        gate,
        trust,
        at,
        ...(this.deps.rootQuestion && { rootQuestion: this.deps.rootQuestion }),
        ...(subject === undefined ? {} : { subject }),
        ...(purpose === undefined ? {} : { purpose }),
        // The copy shares nothing that it could write to.
        trial: (trialGate, trialTrust) =>
          new TrialGate(
            {
              identity,
              limits,
              trust: trialTrust,
              gate: trialGate,
              memory: new GateMemory(),
              now: () => at,
              record: () => {},
              agreementTerms: () => undefined,
            },
            purpose,
          ),
      },
      claimType,
    );
  }

  /** Whether the profile requires this kind for the operation. */
  needs(operation: string | undefined, claimType: string): boolean {
    return (
      !!operation &&
      !!this.deps.gate.actionClaims?.some(
        (r) => r.action === operation && r.claims.includes(claimType),
      )
    );
  }

  /** What to ask for after this failure, if a replacement could help. The caller refuses an
   * incurable kind first: `undefined` never means that the statement passed. */
  async requiredFailure(
    c: Claim,
    reason: string,
    operation: string | undefined,
    purpose: Iri | undefined,
  ): Promise<string | undefined> {
    const needed = this.needs(operation, c.claimType);
    if (needed && !(await this.curable(c.claimType, c.subject, purpose))) return undefined;
    if (this.deps.gate.statedConfidence && reason === "confidence-too-low")
      return "A source confidence measurement with an accepted calibration method meeting this task’s threshold is required.";
    if (
      this.deps.gate.incomeCorroboration &&
      StatementQualityNode.from(c).claimType === "income.gross.monthly-series" &&
      reason === "evidence-missing"
    )
      return "Independent payroll and bank salary-credit observations for the same period and currency are required.";
    if (
      this.deps.gate.registryMeaning &&
      StatementQualityNode.from(c).claimType === "income.gross.monthly-series" &&
      reason === "unsupported-term"
    )
      return "Employment status requires a mapping signed by a publisher accepted for both code lists.";
    const missing = this.missingQualifier(c, reason);
    if (!needed || (!missing && !CURABLE_CLAIM_FAILURES.has(reason))) return undefined;
    const request = claimRequest(this.deps.gate, c.claimType);
    return missing ? `${missing} ${request}` : request;
  }

  /**
   * Says what an incomplete statement leaves out, when that is why the reliance check gave
   * `missing-context` (Decision Semantics 5.2). The code alone does not say: a kind without a
   * reliance rule, and terms that cannot be evaluated, have it too, and no statement cures them.
   */
  missingQualifier(c: Claim, reason: string): string | undefined {
    return reason === "missing-context" ? this.missingQualifiers.get(c) : undefined;
  }

  /** Brief 26e seam: certification also precedes optional admission-batch quality work. */
  private async qualityCertifier(
    claim: unknown,
    at: string,
    carriedBy?: string,
  ): Promise<Iri | undefined> {
    const certificate = this.deps.gate.qualityCertificate;
    if (!certificate) return undefined;
    const accepted = await certifiedQuality(claim, {
      ...certificate,
      trust: this.deps.trust,
      at,
      verifier: this.deps.identity.actor,
      evaluatorParty: this.deps.identity.party,
      carriedBy,
      blockPolicy: this.deps.gate.resolver,
      currentTime: () => this.deps.now(),
      onBlock: (block) =>
        this.verdictEvent("source", "fail", "The receiver cannot rely on this quality certifier.", {
          reason: "source-not-authoritative",
          ...resolutionTrace(block, this.deps.gate),
        }),
      record: this.deps.record,
    });
    return accepted ? certificate.policy.certifier : undefined;
  }

  /**
   * Evaluate signed statements that arrive outside a message, such as the key bindings of a
   * joint session: one gate run with one decision. Within a message's evaluation the same
   * check is one more verdict of that run, and this is not used.
   */
  evaluateStatements<T>(
    check: () => Promise<T>,
    accepted: (result: T) => boolean = Boolean,
  ): Promise<T> {
    // These statements are not the message that the gate is evaluating.
    const statements = attemptSubject("evaluate-statements", this.deps.identity.actor);
    return this.forSubject(statements, () => this.decideStatements(check, accepted));
  }

  private async decideStatements<T>(
    check: () => Promise<T>,
    accepted: (result: T) => boolean,
  ): Promise<T> {
    const held: (() => void)[] = [];
    const outer = this.deferredTrace;
    this.deferredTrace = held;
    let result: T;
    try {
      result = await check();
    } finally {
      this.deferredTrace = outer;
    }
    this.deps.gate.sink?.beginRun?.("inbound-gate");
    const ok = accepted(result);
    if (ok) this.verdictEvent("integrity", "pass", "Every signature verifies with a pinned key.");
    for (const emit of held) emit();
    if (!ok) {
      this.decisionEvent("refuse", "The statements are not relied on.", "derivation-not-verified");
      return result;
    }
    this.verdictEvent("authority", "not-applicable", "The statements ask for nothing.", {
      reason: NOT_APPLICABLE.noAction,
    });
    this.verdictEvent("terms", "not-applicable", "The statements carry no data to keep.", {
      reason: NOT_APPLICABLE.noData,
    });
    this.verdictEvent("fitness", "not-applicable", "No claim is taken from the statements.", {
      reason: NOT_APPLICABLE.noClaims,
    });
    this.decisionEvent("admit", "The statements are accepted for this session only.");
    return result;
  }

  /** Source, terms and fitness of one claim: one event each. Returns whether all passed. */
  // AUTHORED-BY Codex GPT-6
  async checkJointBindings(session: JsonObject, purpose: Iri | undefined): Promise<boolean> {
    if (!session.wire) return true; // Existing test-only protocol has a distinct wire format.
    const roster = session.roster as JsonObject[];
    let ok = Array.isArray(roster) && roster.length > 0;
    for (const member of roster ?? []) {
      if (typeof member.keyBinding !== "string") {
        ok = false;
        break;
      }
      const checked = await this.assessClaim(
        { role: "credential", format: "derivation+jws", value: member.keyBinding },
        String(member.party),
        undefined,
        undefined,
        purpose,
      );
      const c = checked.claim;
      if (
        checked.verdict !== "pass" ||
        !c ||
        c.claimType !== "joint.keys" ||
        c.issuer !== member.party ||
        c.subject !== member.party ||
        c.method !== "recorded-by-authority" ||
        digestOf(c.value) !==
          digestOf({ publicKeys: member.publicKeys, computeOnly: member.computeOnly === true })
      ) {
        ok = false;
        break;
      }
    }
    this.verdictEvent(
      "source",
      ok ? "pass" : "fail",
      "Each aggregate key and compute-only role is bound by a statement signed with its party's independently pinned identity key.",
      {
        reason: ok ? "source-accepted" : "source-not-accepted",
        rule: {
          id: "DER-key-binding",
          text: "Authenticate every roster key binding before accepting the roster.",
        },
      },
    );
    return ok;
  }

  async checkInputAttestations(
    fixed: import("../derive/verifiers.js").FixedJointSession,
    contributions: JointContributions,
    tokens: unknown,
    /**
     * Who sent the tokens: one sender for all (an outcome message), or each token's sender
     * (contribute messages). A failure is blamed on the sender, never on the party a token
     * names, which the sender chose. Without senders no party is blamed.
     */
    senders?: string | readonly string[],
  ): Promise<AttestationCheck> {
    const holders = (fixed.session.roster as JsonObject[]).filter((p) => p.computeOnly !== true);
    const senderOf = (index: number) => (typeof senders === "string" ? senders : senders?.[index]);
    const result = await (async (): Promise<AttestationCheck> => {
      const blame = (party: string | undefined) => (party ? { partyAtFault: party } : {});
      if (
        !Array.isArray(tokens) ||
        tokens.length > holders.length ||
        (Array.isArray(senders) && senders.length !== tokens.length)
      )
        return {
          ok: false,
          ...blame(typeof senders === "string" ? senders : undefined),
          detail: "Unexpected input attestations.",
        };
      const verified = new Map<string, NonNullable<ReturnType<typeof attestationMatches>>>();
      for (const [index, token] of tokens.entries()) {
        const sender = senderOf(index);
        if (typeof token !== "string" || token.length > JOINT_ATTESTATION_MAX_BYTES)
          return { ok: false, ...blame(sender), detail: "Input attestation is out of bounds." };
        const checked = await this.assessClaim(
          { role: "credential", format: "derivation+jws", value: token },
          fixed.question.subject,
          "party",
          undefined,
          fixed.purpose,
        );
        const party = checked.claim?.issuer;
        const contribution = contributions.find((c) => c?.party === party);
        const holder = holders.find((entry) => entry.party === party);
        const identityBinding = holder?.keyBinding;
        const statement =
          checked.verdict === "pass" &&
          party &&
          holder &&
          // A contributor may send only its own attestation.
          (!Array.isArray(senders) || party === sender) &&
          (typeof identityBinding !== "string" ||
            peekHeader(token)?.kid === peekHeader(identityBinding)?.kid) &&
          !verified.has(party) &&
          contribution &&
          attestationMatches(checked.claim, fixed, contribution, party);
        if (!statement)
          return { ok: false, ...blame(sender), detail: "Input attestation did not verify." };
        verified.set(statement.issuer, statement);
      }
      const missing = holders.find((holder) => !verified.has(String(holder.party)));
      // A holder that sent nothing is at fault; on an outcome, the sender dropped it.
      if (missing)
        return {
          ok: false,
          ...blame(typeof senders === "string" ? senders : senders && String(missing.party)),
          detail: "Missing input attestation.",
        };
      return {
        ok: true,
        attestations: [...verified.values()].sort((a, b) => a.issuer.localeCompare(b.issuer)),
      };
    })();
    this.verdictEvent(
      "source",
      result.ok ? "pass" : "fail",
      result.ok
        ? "Each holder attested the fixed question and its own contribution."
        : result.detail,
      {
        reason: result.ok ? "source-accepted" : "derivation-not-verified",
        rule: { id: "DER-14", text: "Verify each holder's identity-signed input attestation." },
      },
    );
    return result;
  }

  /**
   * Run an assessment and keep every source question it answered yes: the statement's own source,
   * the issuers of its inputs, and the holders behind a joint result.
   */
  async withSourceQuestions<T>(
    assess: () => Promise<T>,
  ): Promise<{ result: T; sources: readonly SourceQuery[] }> {
    const sources: SourceQuery[] = [];
    this.sourceQuestions.add(sources);
    try {
      return { result: await assess(), sources };
    } finally {
      this.sourceQuestions.delete(sources);
    }
  }

  private keepSourceQuestion(asked: SourceQuery): void {
    for (const sources of this.sourceQuestions) sources.push(asked);
  }

  /**
   * Whether the current trust rules and own list still give yes to these questions. It reads
   * local rules only, so a caller can repeat it after every wait. Organisation status needs a
   * lookup, so the full assessment checks that once.
   */
  sourcesStillAccepted(sources: readonly Omit<SourceQuery, "at">[]): boolean {
    return sources.every((asked) => {
      const query = { ...asked, at: this.deps.now() };
      const { outcome } =
        this.deps.gate.resolver?.resolveSource(query) ?? this.deps.trust.assessSource(query);
      const permitted = this.deps.gate.claimSources?.[query.claimType];
      return outcome === "accepted" && (!permitted || permitted.includes(query.source));
    });
  }

  protected derivationSourceCheck(purpose: Iri | undefined, authorities = new Set<Iri>()) {
    const recordedBlocks = new Set<string>();
    return (issuer: string, claimType: string, subject: string | undefined): boolean => {
      const lookup = {
        evaluator: this.deps.identity.actor,
        source: issuer,
        claimType,
        subject,
        at: this.deps.now(),
      };
      const resolution = this.deps.gate.resolver?.resolveSource({ ...lookup, purpose });
      const key = JSON.stringify([issuer, claimType, subject]);
      if (resolution?.outcome === "blocked" && !recordedBlocks.has(key)) {
        recordedBlocks.add(key);
        this.verdictEvent(
          "source",
          "fail",
          "The receiver cannot rely on this proof input's source.",
          {
            reason: "source-not-authoritative",
            ...resolutionTrace(resolution, this.deps.gate),
          },
        );
      }
      const assessed = resolution ?? this.deps.trust.assessSource(lookup);
      const permitted = this.deps.gate.claimSources?.[claimType];
      const accepted =
        assessed.outcome === "accepted" && (!permitted || permitted.includes(issuer));
      if (accepted) {
        this.keepSourceQuestion({ ...lookup, purpose });
        authorities.add(issuer);
        for (const party of resolution?.authorities ?? []) authorities.add(party);
      }
      return accepted;
    };
  }

  /** A method, not a bound field: a look ahead must write where its own copy of the gate does. */
  private mappingPublisherBlock(
    lookup: Parameters<PublisherBlockCheck>[0],
  ): SourceAuthorityAssessment | undefined {
    const { assessment, resolution } = assessSourceAuthority(
      { ...lookup, at: this.deps.now() },
      this.deps.trust,
      this.deps.gate.resolver,
    );
    if (!resolution) return undefined;
    this.verdictEvent("source", "fail", "The receiver cannot rely on this mapping publisher.", {
      reason: "source-not-authoritative",
      ...resolutionTrace(resolution, this.deps.gate),
    });
    return assessment;
  }

  /** A corroboration input contributes only after its source and terms checks pass. */
  async corroborationCandidate(
    assessment: ClaimAssessment | undefined,
    carriedBy?: Iri,
    requestAt?: string,
  ): Promise<CorroborationCandidate | undefined> {
    const claim = assessment?.claim;
    if (!claim || assessment.verdict !== "pass") return undefined;
    const rules = this.deps.gate.reliance?.rules ?? [];
    if (
      !(this.deps.gate.incomeCorroboration && claim.claimType === "deposit.balance") &&
      !rules.some(
        (rule) =>
          rule.completeness === claim.claimType ||
          (rule.corroboration && rule.claimType === claim.claimType),
      )
    )
      return undefined;
    const at = requestAt ?? this.deps.now();
    const quality = StatementQualityNode.from({
      ...claim,
      method: assessment.methodOverride ?? claim.method,
    });
    if (!qualityTimesWellFormed(quality)) return undefined;
    const fit = this.statementFitness(quality, at).verdict === "pass";
    const certifier = fit ? undefined : await this.qualityCertifier(claim, at, carriedBy);
    if (!fit && !certifier) return undefined;
    return {
      claim,
      authorities: [
        claim.issuer,
        ...sourceAuthorities(assessment),
        ...(certifier ? [certifier] : []),
      ],
    };
  }

  /**
   * Runs one phase of a statement's checks. A proof uses up its request while the checks run,
   * so it cannot be presented twice. If the terms or fitness check then refuses the statement,
   * nothing relied on the proof, and its request can be answered again.
   *
   * @param about What is being evaluated: the message that carries the statement, in or out, or the
   * statement itself.
   */
  async claimChecks(
    about: GateSubject,
    ...args: Parameters<InboundGate["checkClaim"]>
  ): ReturnType<InboundGate["checkClaim"]> {
    const [item, , , phase, cache] = args;
    const passed = await this.forSubject(
      about.digestBasis === "statement"
        ? about
        : { ...about, statementDigest: digestBytes(item.value) },
      () => this.checkClaim(...args),
    );
    if (phase !== "source") {
      if (!passed) this.releaseProofRequest(cache, item.value);
      else if (phase === "fitness") this.openProofs.get(cache)?.delete(item.value);
    }
    return passed;
  }

  private releaseProofRequest(cache: ClaimAssessments, value: string): void {
    const open = this.openProofs.get(cache);
    open?.get(value)?.();
    open?.delete(value);
  }

  /** Gives back the requests of proofs that one admission verified but did not admit. */
  releaseProofRequests(cache: ClaimAssessments): void {
    for (const value of [...(this.openProofs.get(cache)?.keys() ?? [])])
      this.releaseProofRequest(cache, value);
  }

  private async checkClaim(
    item: EvidenceItem,
    subject: Iri | undefined,
    need: {
      purpose?: Iri;
      retentionDays?: number;
      at?: string;
      task: string;
      taskId?: string;
      carriedBy?: string;
      authenticatedSender?: string;
      verifiedSender?: VerifiedSender;
      jointOperation?: string;
      messageEvidence?: readonly EvidenceItem[];
      referenceTermsChecked?: "read" | "translated-read";
      copyDeleteBy?: string;
      /** The task a content statement admitted without a task id may later be relayed in. */
      contentTask?: string;
      /** A message's statement gains its relay scope only when the message is admitted. */
      deferContentScope?: true;
    },
    phase: "source" | "terms" | "fitness",
    cache: ClaimAssessments,
    termsOk: Map<string, boolean> = new Map(),
    candidates: readonly CorroborationCandidate[] = [],
  ): Promise<boolean> {
    let r = cache.get(item.value);
    if (!r) {
      r = await this.assessClaim(
        item,
        subject,
        undefined,
        need.taskId,
        need.purpose,
        need.verifiedSender,
      );
      cache.set(item.value, r);
    }
    if (
      phase === "source" &&
      r.verdict === "pass" &&
      r.claim?.claimType === "mortgage.product" &&
      this.deps.gate.trustedIndex &&
      need.carriedBy === this.deps.gate.trustedIndex.source
    ) {
      let indexBlock: Resolution | undefined;
      const ok = await checkIndexReceipt(
        item,
        need.messageEvidence ?? [],
        this.deps.gate.trustedIndex,
        this.deps.trust,
        this.deps.now(),
        this.deps.identity.actor,
        (entry) => this.deps.record(entry),
        (lookup) => {
          const { assessment, resolution } = assessSourceAuthority(
            lookup,
            this.deps.trust,
            this.deps.gate.resolver,
          );
          indexBlock = resolution;
          return assessment;
        },
      );
      if (!ok) {
        r = {
          verdict: "fail",
          reason: indexBlock ? "source-not-authoritative" : "evidence-invalid",
          indexReceiptFailed: true,
          claim: r.claim,
          resolution: indexBlock,
        };
        cache.set(item.value, r);
      } else {
        r = { ...r, authorities: [...(r.authorities ?? []), this.deps.gate.trustedIndex.source] };
        cache.set(item.value, r);
      }
    }
    let c = r.claim;
    let label = c ? this.labelOf(c) : "A relayed statement";
    const opaque = !!c?.derivation && opaqueDerivation(c as JsonObject);
    // A joint invocation stands or falls with the message or the outcome that it carries.
    const decides =
      need.jointOperation &&
      (c?.claimType === "joint.message" || need.jointOperation === "urn:op:joint:outcome")
        ? { decidesMessage: true as const }
        : {};
    const jointMessage =
      c?.claimType === "joint.message" ? (c.value as JsonObject | undefined) : undefined;
    const jointFixed = this.deps.gate.fixedJointSessions?.[String(jointMessage?.sessionId ?? "")];
    // The fixed question says what the computation is for, whatever the message around it says
    // (DA-7, DA-8).
    const jointPurpose = jointMessage
      ? (jointFixed?.purpose ??
        ((jointMessage.question as JsonObject | undefined)?.purpose as Iri | undefined) ??
        need.purpose)
      : need.purpose;
    const otherPurpose = need.purpose !== undefined && need.purpose !== jointPurpose;
    if (
      phase === "source" &&
      c?.claimType === "joint.message" &&
      need.jointOperation === "urn:op:joint:open" &&
      this.deps.gate.jointOpeningFailure
    ) {
      const value = c.value as JsonObject | undefined;
      const failure =
        r.verdict !== "pass" || c.issuer !== need.carriedBy || !value
          ? "requester"
          : (this.deps.gate.jointOpeningFailure(c.issuer, value) ??
            (otherPurpose ? "purpose" : undefined));
      const caption = failure
        ? "The holder refuses this opening."
        : "The holder accepts the fixed question.";
      this.verdictEvent("source", failure ? "fail" : "pass", caption, {
        reason: failure ? "rule-not-accepted" : "source-accepted",
        rule: { id: "DA-8", text: "The holder checks the opening against its own policy." },
        ...(failure ? decides : {}),
      });
      if (failure) {
        const entry = {
          type: "joint-message",
          operation: need.jointOperation,
          sender: c.issuer,
          session: value?.sessionId ?? null,
          reason: "rule-not-accepted",
          failedTest: failure,
        };
        this.deps.record(entry);
        cache.set(item.value, { ...r, verdict: "fail", reason: "rule-not-accepted" });
        this.failedClaim(c, "rule-not-accepted", need.taskId ?? need.task);
        return false;
      }
    }
    if (
      phase === "source" &&
      c &&
      (!opaque || r.verdict === "pass") &&
      (c.claimType === "joint.message" ||
        (c.derivation as JsonObject | undefined)?.assurance === "joint")
    ) {
      const value = c.value as JsonObject | undefined;
      const joint = (c.derivation as JsonObject | undefined)?.joint as JsonObject | undefined;
      const fixed = jointFixed;
      if (otherPurpose) {
        this.verdictEvent(
          "source",
          "fail",
          "The message states another purpose than its question.",
          {
            reason: "rule-not-accepted",
            rule: { id: "DA-7", text: "The signed question fixes the purpose of the session." },
            ...decides,
          },
        );
        cache.set(item.value, { ...r, verdict: "fail", reason: "rule-not-accepted" });
        this.failedClaim(c, "rule-not-accepted", need.taskId ?? need.task);
        return false;
      }
      const session = (joint?.session ?? value?.session ?? fixed?.session) as
        | JsonObject
        | undefined;
      if (session && !(await this.checkJointBindings(session, jointPurpose))) {
        cache.set(item.value, { ...r, verdict: "fail", reason: "source-not-accepted" });
        this.failedClaim(c, "source-not-accepted", need.taskId ?? need.task);
        return false;
      }
      if (session && value && c.claimType === "joint.message") {
        const kind =
          "partial" in value
            ? "partial"
            : "contribution" in value
              ? "contribute"
              : "outcome" in value
                ? "outcome"
                : "open";
        try {
          parseBoundedJson(
            JSON.stringify(value),
            jointLimits(kind, (session.roster as JsonObject[]).length),
          );
          if (session.wire && kind === "partial") {
            const index = (session.roster as JsonObject[]).findIndex(
              (p) => p.party === this.deps.identity.party,
            );
            if (
              index < 0 ||
              ((value.partial as JsonObject).message as JsonObject)?.recipient !== index
            )
              throw new Error("private routing mismatch");
          }
          if (kind === "outcome") {
            const receiver = this.deps.identity.party ?? this.deps.identity.actor;
            const checked =
              fixed?.question?.receiver === receiver
                ? await verifyJointMessageOutcome(
                    this.deps.gate,
                    value,
                    (fixed, contributions, tokens) =>
                      this.checkInputAttestations(
                        fixed,
                        contributions,
                        tokens,
                        need.authenticatedSender,
                      ),
                    this.derivationSourceCheck(need.purpose),
                    need.purpose ?? "",
                    this.deps.now(),
                    (step) =>
                      this.verdictEvent("source", step.ok ? "pass" : "fail", step.text, {
                        reason: step.reason,
                        rule: { id: step.clause, text: step.text },
                      }),
                  )
                : {
                    ok: false,
                    reason: "derivation-not-verified",
                    detail: "The fixed question names a different receiver.",
                  };
            this.verdictEvent(
              "source",
              checked.ok ? "pass" : "fail",
              checked.ok
                ? "The joint outcome verifier checked the complete contribution and attestation set before core admission."
                : `Joint outcome refused: ${checked.detail ?? checked.reason}.`,
              {
                reason: checked.ok ? "source-accepted" : checked.reason,
                rule: {
                  id: "DER-14",
                  text: "Verify the complete joint outcome in the inbound source gate.",
                },
                ...(checked.ok ? {} : decides),
              },
            );
            if (!checked.ok) {
              if (checked.partyAtFault) {
                const entry = {
                  type: "joint-message",
                  operation: "urn:op:joint:outcome",
                  session: value.sessionId,
                  reason: checked.reason,
                  partyAtFault: checked.partyAtFault,
                };
                this.deps.record(entry);
              }
              cache.set(item.value, { ...r, verdict: "fail", reason: checked.reason });
              this.failedClaim(
                c,
                checked.reason ?? "derivation-not-verified",
                need.taskId ?? need.task,
              );
              return false;
            }
          }
        } catch {
          cache.set(item.value, { ...r, verdict: "fail", reason: "source-not-accepted" });
          return false;
        }
      }
    }
    if (phase === "source" && r.verdict === "pass" && c?.derivation && opaque) {
      const authorities = new Set(r.authorities);
      const acceptsSource = this.derivationSourceCheck(need.purpose, authorities);
      const result = await verifyOpaqueDerivation({
        statement: c as JsonObject,
        signerParty: r.signerParty,
        gate: this.deps.gate,
        purpose: need.purpose ?? "",
        at: this.deps.now(),
        now: this.deps.now,
        evaluator: this.deps.identity.actor,
        receiver: this.deps.identity.party ?? this.deps.identity.actor,
        acceptsSource: (issuer, kind) => acceptsSource(issuer, kind, c?.subject ?? subject),
        checkResultMetadata: (policy, presentation, publisherPins) =>
          this.resultMetadata(policy, presentation, publisherPins, need.purpose),
        verifyAttestations: this.checkInputAttestations.bind(this),
        event: (event) =>
          this.verdictEvent("source", event.ok ? "pass" : "fail", event.text, {
            reason: event.reason,
            rule: { id: event.clause, text: event.text },
            ...(event.resolution ? resolutionTrace(event.resolution, this.deps.gate) : {}),
          }),
      });
      if (!result.ok) {
        cache.set(item.value, { ...r, verdict: "fail", reason: result.reason });
        this.failedClaim(c, result.reason, need.taskId ?? need.task);
        return false;
      }
      c = result.statement as Claim;
      if (result.verifiedCondition === false) {
        const reason = "not-authorised";
        this.verdictEvent("source", "fail", QUERY_CONDITION_FALSE, {
          reason,
          decidesMessage: true,
        });
        cache.set(item.value, {
          ...r,
          claim: c,
          verdict: "fail",
          reason,
          verifiedCondition: false,
        });
        this.failedClaim(c, reason, need.taskId ?? need.task);
        this.claimFailure = { outcome: "refuse", reason };
        return false;
      }
      const open = this.openProofs.get(cache) ?? new Map<string, () => void>();
      this.openProofs.set(cache, open.set(item.value, result.release));
      cache.set(item.value, {
        ...r,
        claim: c,
        verdict: "pass",
        reason: "source-accepted",
        authorities: [...authorities],
        ...(result.reportedBySubject ? { methodOverride: "reported-by-subject" } : {}),
      });
      return true;
    }
    if (phase === "source" && c?.derivation && !opaque) {
      const derived = verifyDerivation(c as JsonObject, {
        configuration: activeConfiguration(this.deps.gate),
        rules: this.deps.gate.rules ?? [],
        attestedDerivers: this.deps.gate.attestedDerivers,
        sources: this.deps.gate.sourceAliases,
        memory: this.deps.memory,
        task: this.deps.gate.taskId ?? need.task,
        subject: c.subject ?? subject ?? "",
        reliance: this.deps.gate.reliance,
        at: this.deps.now(),
        purpose: need.purpose ?? "",
      });
      if (!derived.ok) {
        cache.set(item.value, { ...r, verdict: "fail", reason: derived.reason });
        this.failedClaim(c, derived.reason, need.taskId ?? need.task);
        this.verdictEvent(
          "source",
          "fail",
          "The declared derivation is not accepted or could not be verified.",
          { reason: derived.reason },
        );
        return false;
      }
      const record = c.derivation as JsonObject;
      const authorities = new Set(r.authorities);
      for (const input of derived.inputs) {
        const current = this.deps.memory.facts.get(input.id);
        const provenance = current?.digest === input.digest ? factAuthorities(current) : undefined;
        if (!provenance) {
          const reason = "source-not-authoritative";
          cache.set(item.value, { ...r, verdict: "fail", reason });
          this.failedClaim(c, reason, need.taskId ?? need.task);
          this.verdictEvent("source", "fail", MISSING_FACT_PROVENANCE, { reason });
          return false;
        }
        for (const party of provenance) authorities.add(party);
      }
      for (const input of (record.inputs ?? []) as JsonObject[]) {
        const lookup = {
          evaluator: this.deps.identity.actor,
          source: String(input.issuer),
          claimType: String(input.claimType),
          subject: c.subject ?? subject,
          at: this.deps.now(),
        };
        const resolution = this.deps.gate.resolver?.resolveSource({
          ...lookup,
          purpose: need.purpose,
        });
        const assessed = resolution ?? this.deps.trust.assessSource(lookup);
        const permitted = this.deps.gate.claimSources?.[String(input.claimType)];
        this.verdictEvent(
          "source",
          assessed.outcome === "accepted" &&
            (!permitted || permitted.includes(String(input.issuer)))
            ? "pass"
            : "fail",
          "The receiver checks each original input issuer for the claim the rule read.",
          {
            reason:
              assessed.outcome === "accepted" &&
              (!permitted || permitted.includes(String(input.issuer)))
                ? "source-accepted"
                : "source-not-authoritative",
            ...(resolution ? resolutionTrace(resolution, this.deps.gate) : {}),
          },
        );
        if (
          assessed.outcome !== "accepted" ||
          (permitted && !permitted.includes(String(input.issuer)))
        ) {
          cache.set(item.value, { ...r, verdict: "fail", reason: "source-not-authoritative" });
          this.failedClaim(c, "source-not-authoritative", need.taskId ?? need.task);
          this.verdictEvent(
            "source",
            "fail",
            "An input issuer is not accepted for the claim read by this rule.",
            { reason: "source-not-authoritative" },
          );
          return false;
        }
        this.keepSourceQuestion({ ...lookup, purpose: need.purpose });
        authorities.add(lookup.source);
        for (const party of resolution?.authorities ?? []) authorities.add(party);
      }
      r = { ...r, authorities: [...authorities] };
      cache.set(item.value, r);
    }
    if (phase === "source") {
      this.verdictEvent(
        "source",
        r.verdict,
        r.rule?.id === "DA-13" && r.verdict === "fail"
          ? "The signed query answer does not match the reader’s presented grant."
          : r.indexReceiptFailed
            ? r.resolution
              ? "The receiver cannot rely on the blocked index."
              : "The index receipt does not establish the lender statement's inclusion in an accepted index history."
            : r.reason === "evidence-invalid"
              ? `${label} does not verify against its issuer's pinned key.`
              : r.verdict === "pass"
                ? `${label}: ${this.name(c?.issuer)} is an accepted source for this kind of claim.`
                : `${label}: ${this.name(c?.issuer)} is not accepted as a source for this kind of claim.`,
        {
          ...(r.reason ? { reason: r.reason } : {}),
          ...(r.rule ? { rule: r.rule } : {}),
          ...(r.resolution ? resolutionTrace(r.resolution, this.deps.gate, r.rule?.id) : {}),
          ...(r.verdict === "pass" ? {} : decides),
        },
        r.verdict !== "pass" ? { kind: "withheld-statement", evidence: item, claim: c } : undefined,
      );
      if (c && r.reason === "source-unknown" && this.deps.gate.resolver?.pinnedOnly)
        this.emit({
          part: "principal",
          kind: "ask-principal",
          reason: "source-unknown",
          messageId: c.id ?? digestOf(c),
          messageDigest: digestOf(c),
          rule: r.rule ?? {
            id: "urn:awp:rule:source-trust",
            text: "Only the principal adds a source to their own list.",
          },
          caption: "The source is outside the principal’s own list; its statement is withheld.",
          chat: {
            who: "agent",
            text: `May I add ${this.name(c.issuer)} to your list for this kind of statement? The statement stays outside memory until you decide.`,
          },
        });
      if (c && r.verdict !== "pass")
        this.failedClaim(c, r.reason ?? "source-not-authoritative", need.taskId ?? need.task);
      return r.verdict === "pass";
    }
    if (!c || r.verdict !== "pass") return false;
    const receivedClaim = c;
    const authorities = new Set(sourceAuthorities(r));
    const at = need.at ?? this.deps.now();
    const configuration = activeConfiguration(this.deps.gate);
    const current = profileVersion(configuration, "usage-control") === "0.2";
    const originalDigest = digestOf(c);
    const active = this.deps.memory.facts.get(c.id ?? originalDigest);
    const previous = current
      ? [
          active,
          ...this.deps.memory.facts.values(),
          ...Object.values(this.deps.memory.contexts).flat(),
        ].find(
          (fact) =>
            fact?.statement &&
            (fact.digest === originalDigest || fact.original?.digest === originalDigest),
        )
      : active;
    const same =
      previous &&
      (current || previous.admittedAt) &&
      (previous.digest === originalDigest || previous.original?.digest === originalDigest)
        ? previous
        : undefined;
    const signed = (current && c.terms ? copyData(c.terms) : c.terms) as ItemTerms | undefined;
    const holder =
      current && item.terms
        ? ((item instanceof EvidenceItemNode
            ? item.toObject().terms
            : item.terms) as unknown as ItemTerms)
        : undefined;
    let terms = holder ? withHolderTerms(c.id ?? digestOf(c), signed, holder) : signed;
    if (current && need.copyDeleteBy && signed)
      terms = copyTerms(c.id ?? digestOf(c), signed, need.copyDeleteBy);
    const refresh =
      current && need.authenticatedSender === receivedClaim.issuer && !holder && !need.copyDeleteBy;
    const admittedAt = refresh ? at : (same?.admittedAt ?? at);
    if (phase === "terms") {
      const t = evaluateItemTerms(
        terms,
        {
          admittedAt,
          name: this.deps.gate.name,
          agent: this.deps.identity.actor,
          party: this.deps.identity.party,
          action: "use",
          target: c.id ?? (current ? originalDigest : ""),
          ...(need.purpose ? { purpose: need.purpose } : {}),
          ...(need.retentionDays !== undefined ? { retentionDays: need.retentionDays } : {}),
          ...(current && need.copyDeleteBy && { until: need.copyDeleteBy }),
          at,
        },
        undefined,
        configuration,
      );
      const access =
        need.referenceTermsChecked === "translated-read"
          ? " The pod reports Read only, and the rule cites permissions in the signed terms."
          : need.referenceTermsChecked === "read"
            ? " The pod reports Read only."
            : "";
      this.verdictEvent(
        "terms",
        t.verdict,
        `${label}: ${t.text.charAt(0).toLowerCase()}${t.text.slice(1)}${t.verdict === "pass" ? access : ""}`,
        {
          ...(t.reason ? { reason: t.reason } : {}),
          rule: { id: t.rule ?? terms?.policy?.id ?? "default-terms", text: t.text },
          ...termsLinks(this.deps.gate.sink?.linked, terms),
        },
      );
      if (t.verdict !== "pass")
        this.failedClaim(c, t.reason ?? "terms-not-acceptable", need.taskId ?? need.task);
      termsOk.set(item.value, t.verdict === "pass");
      return t.verdict === "pass";
    }
    // A statement whose terms failed keeps that reason, whatever else is wrong with it (UC-4b).
    const failed = (claim: Claim, reason: string) => {
      if (termsOk.get(item.value) !== false)
        this.failedClaim(claim, reason, need.taskId ?? need.task);
    };
    if (
      c.method === "derived" &&
      c.derivation &&
      typeof c.derivation === "object" &&
      !Array.isArray(c.derivation)
    ) {
      for (const input of ((c.derivation as JsonObject).inputs ?? []) as JsonObject[]) {
        const basis = fitnessOf(
          StatementQualityNode.from({
            claimType: String(input.claimType),
            method: String(input.method),
            asOf: String(input.asOf),
          }),
          this.deps.gate.reliance,
          at,
        );
        if (basis.verdict !== "pass") {
          this.verdictEvent(
            "fitness",
            basis.verdict,
            "Assurance cannot raise the quality of the original input's method or time.",
            { reason: basis.reason },
          );
          failed(c, basis.reason ?? "method-not-accepted");
          return false;
        }
      }
    }
    if (this.deps.gate.statedConfidence) {
      const confidence = confidenceFitness(c, this.deps.gate.statedConfidence);
      if (confidence.statement || !confidence.ok)
        this.verdictEvent(
          "fitness",
          confidence.ok ? "pass" : "fail",
          confidence.ok
            ? "The bank’s source-stated confidence meets this task’s threshold by the recorded calibration method."
            : "The source confidence is below the task’s threshold or has no accepted calibration; a model’s own estimate is uncalibrated.",
          { reason: confidence.ok ? "fit-for-use" : confidence.reason },
        );
      if (!confidence.ok) {
        failed(c, confidence.reason);
        this.claimFailure = { outcome: "ask-more", reason: confidence.reason };
        return false;
      }
    }
    // Brief 26e seam: interpreting a qualified field never rewrites its signed parent.
    if (
      this.deps.gate.registryMeaning &&
      StatementQualityNode.from(c).claimType === "income.gross.monthly-series"
    ) {
      const interpretation = await interpretEmployment(c, {
        ...this.deps.gate.registryMeaning,
        publisherBlock: (lookup) => this.mappingPublisherBlock(lookup),
        onPublisher: (publisher) => authorities.add(publisher),
        seenVersions: this.mappingVersions,
        trust: this.deps.trust,
        at,
        verifier: this.deps.identity.actor,
        record: this.deps.record,
      });
      this.verdictEvent(
        "fitness",
        interpretation.ok ? "pass" : "indeterminate",
        interpretation.ok
          ? "The signed payroll employment status maps to the lender’s versioned code list; the original and mapping provenance are retained."
          : "No accepted mapping establishes the employment status requested by the lender.",
        { reason: interpretation.ok ? "fit-for-use" : interpretation.reason },
      );
      if (!interpretation.ok) {
        failed(c, interpretation.reason);
        this.claimFailure = { outcome: interpretation.outcome, reason: interpretation.reason };
        return false;
      }
      this.emit({
        part: "memory",
        kind: "store",
        ...(this.deps.gate.sink?.linked
          ? {
              linkedInputs: [
                memoryLink({
                  id: String(interpretation.value.id),
                  label: "Mapped employment status",
                  claimType: "employment.status",
                  subject: String(c.subject),
                  source: c.issuer,
                  method: "derived",
                  statement: interpretation.value,
                }),
              ],
            }
          : {}),
        caption:
          "Employment status interpreted through the signed mapping, alongside its original payroll statement.",
        fact: {
          id: String(interpretation.value.id),
          label: "Mapped employment status",
          claimType: "employment.status",
          subject: String(c.subject),
          value: interpretation.value,
          source: c.issuer,
          method: "derived",
          provenance:
            "Mapped from the payroll provider’s signed employment status; mapping publisher and signed parent digest are retained.",
        },
      });
    }
    const quality = StatementQualityNode.from({ ...c, method: r.methodOverride ?? c.method });
    // A certificate exempts per-record freshness, never the timestamp syntax (sst-ans.113).
    const wellFormed = qualityTimesWellFormed(quality);
    const certifier = wellFormed ? await this.qualityCertifier(c, at, need.carriedBy) : undefined;
    const f: Fitness = !wellFormed
      ? { verdict: "fail", reason: "malformed" }
      : certifier
        ? { verdict: "pass" }
        : this.statementFitness(quality, at);
    this.verdictEvent(
      "fitness",
      f.verdict,
      certifier
        ? "An accepted current certificate covers this index, dataset, product category and quality policy; no per-record freshness check is applied."
        : f.verdict === "pass"
          ? `${label} is fit for ${need.task}: ${c.method ?? "method unstated"}, ${f.ageDays} days old.`
          : f.reason === "stale-data"
            ? `${label} is too old for ${need.task}.`
            : f.reason === "method-not-accepted"
              ? `${label} was not produced in a way ${need.task} accepts.`
              : f.reason === "malformed"
                ? `${label} states a validity time without an explicit offset.`
                : f.missingQualifier
                  ? `${label} does not say ${f.missingQualifier}, so the gate cannot tell whether it is fit for ${need.task}.`
                  : `No reliance rule covers ${label}.`,
      { ...(f.reason ? { reason: f.reason } : {}), ...(f.rule ? { rule: f.rule } : {}) },
    );
    if (f.missingQualifier && termsOk.get(item.value) === true)
      this.missingQualifiers.set(
        c,
        `The statement does not say ${f.missingQualifier}. Send a complete one.`,
      );
    if (termsOk.get(item.value) !== true || f.verdict !== "pass") {
      if (f.verdict !== "pass") failed(c, f.reason ?? "missing-context");
      return false;
    }
    if (
      this.deps.gate.incomeCorroboration &&
      StatementQualityNode.from(c).claimType === "income.gross.monthly-series"
    ) {
      const corroborated = corroborateIncome(
        c,
        candidates.map(({ claim }) => claim),
        {
          configuration: activeConfiguration(this.deps.gate),
          settings: this.deps.gate.incomeCorroboration,
          trust: this.deps.trust,
          reliance: this.deps.gate.reliance,
          at,
          verifier: this.deps.identity.actor,
          purpose: need.purpose,
          record: this.deps.record,
        },
      );
      this.verdictEvent(
        "fitness",
        corroborated.ok ? "pass" : "ask-more",
        corroborated.ok
          ? "Payroll and independently recorded bank salary credits agree within the stated currency tolerance."
          : "Two independent income observations are missing; shared source records count once.",
        { reason: corroborated.ok ? "fit-for-use" : corroborated.reason },
      );
      if (!corroborated.ok) {
        failed(c, corroborated.reason);
        this.claimFailure = { outcome: "ask-more", reason: corroborated.reason };
        return false;
      }
      for (const party of candidates[corroborated.candidateIndex]!.authorities)
        authorities.add(party);
    }
    const completeness = this.deps.gate.reliance?.rules.find(
      (r) => r.claimType === receivedClaim.claimType,
    )?.completeness;
    const completenessAuthorities = completeness
      ? candidates
          .filter(
            ({ claim: candidate }) =>
              candidate.claimType === completeness &&
              candidate.subject === receivedClaim.subject &&
              candidate.complete === true &&
              candidate.forClaim === receivedClaim.claimType &&
              digestOf(candidate.period ?? null) === digestOf(receivedClaim.period ?? null),
          )
          .map(({ claim: candidate }) => {
            const fact = this.deps.memory.facts.get(candidate.id ?? "");
            return fact && fact.digest === digestOf(candidate) ? factAuthorities(fact) : undefined;
          })
          .find((authorities) => authorities !== undefined)
      : undefined;
    if (completeness && !completenessAuthorities) {
      this.verdictEvent(
        "fitness",
        "ask-more",
        `An accepted completeness statement for ${c.claimType}, its subject and period is required.`,
        { reason: "completeness-not-established" },
      );
      failed(c, "completeness-not-established");
      this.claimFailure = { outcome: "ask-more", reason: "completeness-not-established" };
      return false;
    }
    for (const party of completenessAuthorities ?? []) authorities.add(party);
    const corroboration = this.deps.gate.reliance?.rules.find(
      (r) => r.claimType === receivedClaim.claimType,
    )?.corroboration;
    if (corroboration) {
      const comparable = (claim: Claim) =>
        Object.fromEntries(
          Object.entries(claim).filter(
            ([key]) =>
              !["id", "issuer", "method", "asOf", "issuedAt", "terms", "validUntil"].includes(key),
          ),
        );
      const valueDigest = digestOf(comparable(c));
      const matches = candidates.filter(
        ({ claim: candidate }) =>
          candidate.subject === receivedClaim.subject &&
          candidate.claimType === receivedClaim.claimType &&
          digestOf(comparable(candidate)) === valueDigest,
      );
      const issuers = new Set(matches.map(({ claim }) => claim.issuer));
      const controllers = new Set(
        matches
          .map(({ claim }) => this.deps.trust.data.controllers?.[claim.issuer])
          .filter((controller) => typeof controller === "string" && controller.length > 0),
      );
      const count = corroboration.independent
        ? Math.min(issuers.size, controllers.size)
        : issuers.size;
      if (count < corroboration.sources) {
        this.verdictEvent(
          "fitness",
          "ask-more",
          `Need ${corroboration.sources} accepted independent sources for ${c.claimType}.`,
          { reason: "completeness-not-established" },
        );
        failed(c, "completeness-not-established");
        this.claimFailure = { outcome: "ask-more", reason: "completeness-not-established" };
        return false;
      }
      for (const match of matches) for (const party of match.authorities) authorities.add(party);
    }

    let mapped = false;
    let original: AdmittedFact["original"];
    if (
      this.deps.gate.codeMappings &&
      typeof c.codeList === "string" &&
      typeof c.code === "string" &&
      !this.deps.gate.codeMappings.policy.acceptedLists.includes(c.codeList)
    ) {
      const result = await mapCodeClaim(c as JsonObject, {
        ...this.deps.gate.codeMappings,
        publisherBlock: (lookup) => this.mappingPublisherBlock(lookup),
        onPublisher: (publisher) => authorities.add(publisher),
        attestedDerivers: this.deps.gate.attestedDerivers,
        purpose: need.purpose ?? "",
        trust: this.deps.trust,
        at,
        verifier: this.deps.identity.actor,
        record: this.deps.record,
      });
      if (!result.ok) {
        this.verdictEvent(
          "fitness",
          result.outcome === "ask-more" ? "ask-more" : "fail",
          `Code ${result.code} cannot be used through this mapping: ${result.reason}.`,
          {
            reason: result.reason,
            rule: { id: String(c.codeList), text: `Unsupported or unusable code: ${result.code}` },
          },
        );
        failed(c, result.reason);
        this.claimFailure = { outcome: result.outcome, reason: result.reason };
        return false;
      }
      const fitness = fitnessOf(
        StatementQualityNode.from(
          result.statement as unknown as import("./quality.js").QualityClaim,
        ),
        this.deps.gate.reliance,
        at,
      );
      if (fitness.verdict !== "pass") {
        failed(c, fitness.reason ?? "method-not-accepted");
        this.verdictEvent("fitness", "fail", "The profile does not accept this mapped method.", {
          reason: fitness.reason,
        });
        return false;
      }
      original = {
        id: c.id ?? digestOf(c),
        digest: digestOf(c),
        statement: copyData(c as JsonObject),
        evidence: copyData(item),
      };
      c = result.statement as Claim;
      const originalRecord = { type: "mapping-original", mapped: c.id, original };
      this.deps.record(originalRecord);
      cache.set(item.value, { ...r, claim: c });
      mapped = true;
      label = this.labelOf(c);
      this.verdictEvent(
        "fitness",
        "pass",
        `The signed mapping derives ${String(c.code)}; original source and quality are retained.`,
        { reason: "fit-for-use" },
      );
    }
    if (receivedClaim.issuer !== c.issuer) authorities.add(receivedClaim.issuer);
    if (certifier) authorities.add(certifier);
    const block = this.deps.gate.resolver?.resolveAuthorityBlock(
      [c.issuer, ...authorities],
      at,
      (party) => `May the agent rely on ${party} for this statement?`,
    );
    if (block) {
      const reason = "source-not-authoritative";
      failed(receivedClaim, reason);
      this.verdictEvent("source", "fail", block.path[0]?.says ?? block.answer, {
        reason,
        ...resolutionTrace(block, this.deps.gate),
      });
      return false;
    }
    const issuerAnswer =
      r.rootAnswer && !mapped
        ? this.roots?.retain(r.rootAnswer, digestOf(c), digestOf(item.value))
        : undefined;
    if (r.rootAnswer && !issuerAnswer) {
      const reason = mapped ? "unsupported-configuration" : "evidence-invalid";
      failed(receivedClaim, reason);
      this.verdictEvent(
        "fitness",
        "fail",
        "The verified issuer path could not be retained with this statement.",
        { reason },
      );
      return false;
    }
    const digest = digestOf(c);
    if (mapped && terms) {
      // The policy still addresses the signed input, including any holder limits.
      const target = receivedClaim.id ?? originalDigest;
      terms = {
        policy: (c.terms as ItemTerms | undefined)?.policy ?? {
          id: `urn:mapped-terms:${digestOf(c.id).slice(8)}`,
        },
        inherited: [{ target, terms }],
      };
    }
    if (
      same &&
      !refresh &&
      same.digest === digest &&
      (need.authenticatedSender !== receivedClaim.issuer || holder || need.copyDeleteBy)
    )
      terms = same.terms;
    const fact: AdmittedFact = {
      ...(issuerAnswer && { issuerAnswer }),
      ...(original ? { original } : {}),
      ...(this.deps.memory.receivingReceipt && {
        admittingDelivery: {
          receipt: this.deps.memory.receivingReceipt,
          task:
            (isSubjectQueryAnswer(c) ? need.taskId : this.deps.gate.taskId) ??
            need.taskId ??
            need.task,
        },
      }),
      admittedPurpose: need.purpose,
      ...((current || same?.admittedAt) && { admittedAt }),
      ...(typeof c.contentDigest === "string" && {
        contentAdmission: {
          scopes: need.deferContentScope
            ? this.priorContentScopes(c)
            : this.contentScopes(c, subject, need),
          origins: true,
        },
      }),
      statement: c as JsonObject,
      identifiers: identifiersIn(c),
      id: c.id ?? digest,
      digest,
      ...((item.format === "jws-compact" || (current && isClaimEvidence(item))) && !mapped
        ? {
            compactProofDigest: issuerAnswer?.proof ?? digestOf(item.value),
            ...(current && { compactProof: item.value }),
          }
        : {}),
      label,
      claimType: c.claimType,
      ...factProvenance(c.issuer, authorities),
      subject: c.subject ?? "unknown",
      ...((r.methodOverride ?? c.method) ? { method: r.methodOverride ?? c.method } : {}),
      ...(c.asOf ? { asOf: c.asOf } : {}),
      ...(terms && { terms }),
    };
    if (certifier) this.certifiedAt.set(fact, at);
    this.deps.memory.facts.set(fact.id, fact);
    if (current) this.deps.admittedItem?.(fact);
    if (mapped)
      this.deps.memory.enter(this.deps.gate.taskId ?? need.taskId ?? need.task, {
        ...fact,
        kind: "statement",
        accepted: true,
        digest: digestOf(c),
      });
    delete this.deps.memory.relianceHolds[
      `${this.deps.gate.taskId ?? need.taskId ?? need.task}|${fact.id}`
    ];
    return true;
  }

  /**
   * The scopes a content statement may be relayed under: one per real admission, never a
   * wildcard. A re-admission of the same statement bytes adds its own scope and keeps the
   * earlier ones; an admission with no task (a host admission without a task id) adds none.
   */
  private contentScopes(
    c: Claim,
    subject: Iri | undefined,
    need: { purpose?: Iri; taskId?: string; contentTask?: string },
  ): ContentAdmissionScope[] {
    const scopes = this.priorContentScopes(c);
    const scope = this.contentScope(c, subject, need);
    return scope ? addContentScope(scopes, scope) : scopes;
  }

  private contentScope(
    c: Claim,
    subject: Iri | undefined,
    need: { purpose?: Iri; taskId?: string; contentTask?: string },
  ): ContentAdmissionScope | undefined {
    const task = this.deps.gate.taskId ?? need.taskId ?? need.contentTask;
    if (!task) return undefined;
    return {
      task,
      ...(need.purpose ? { purpose: need.purpose } : {}),
      ...(!c.subject && subject ? { sourceSubject: subject } : {}),
    };
  }

  /** The deliveries of content a peer's message adds once admitted, for the runtime to record. */
  peerContent(
    claims: readonly Claim[],
    subject: Iri | undefined,
    need: { taskId?: string; requestPurpose?: Iri },
  ): PeerContent[] {
    return claims.flatMap((c) => {
      const scope = this.contentScope(c, subject, { taskId: need.taskId });
      if (typeof c.contentDigest !== "string" || !scope) return [];
      const digest = digestOf(c);
      const { requestPurpose } = need;
      const origin = { origin: "peer" as const, ...(requestPurpose ? { requestPurpose } : {}) };
      return [{ id: c.id ?? digest, digest, scope: { ...scope, ...origin } }];
    });
  }

  private priorContentScopes(c: Claim): ContentAdmissionScope[] {
    const prior = this.deps.memory.facts.get(c.id ?? digestOf(c));
    return prior?.digest === digestOf(c) ? [...contentScopesOf(prior)] : [];
  }

  /** Record the relay scope of a content statement whose peer message was admitted. */
  admitPeerContent({ id, digest, scope }: PeerContent): void {
    const { memory } = this.deps;
    const fact = memory.facts.get(id);
    if (fact?.digest !== digest) return;
    const scopes = addContentScope(contentScopesOf(fact), scope);
    const contentAdmission = { scopes, origins: true as const };
    const admitted = { ...fact, contentAdmission };
    const certified = this.certifiedAt.get(fact);
    if (certified) this.certifiedAt.set(admitted, certified);
    memory.facts.set(fact.id, admitted);
    for (const items of Object.values(memory.contexts))
      for (const [index, item] of items.entries())
        if (item.id === fact.id && item.digest === digest)
          items[index] = { ...item, contentAdmission };
  }

  /** The memory event for an admitted claim, labelled with source, method, age and terms. */
  storeEvent(c: Claim, chat?: string, includeAnswer = false): void {
    const stored = this.deps.memory.facts.get(c.id ?? digestOf(c));
    const terms = stored?.terms ?? (c.terms as ItemTerms | undefined);
    const method = stored?.method ?? c.method;
    this.emit(
      {
        part: "memory",
        kind: "store",
        ...(includeAnswer && stored && this.deps.gate.sink?.linked
          ? { linkedInputs: [memoryLink(stored)] }
          : {}),
        fact: {
          id: c.id ?? digestOf(c),
          label: this.labelOf(c),
          claimType: c.claimType,
          subject: c.subject ?? "unknown",
          value:
            ((c as JsonObject).derivation as JsonObject | undefined)?.type === "code-mapping"
              ? { codeList: c.codeList, code: c.code, derivation: c.derivation }
              : includeAnswer && (typeof c.value === "number" || typeof c.value === "boolean")
                ? c.value
                : ((c as JsonObject).balance ??
                  (c as JsonObject).monthly ??
                  (c as JsonObject).decision ??
                  (c as JsonObject).product ??
                  (c as JsonObject).level ??
                  null),
          source: c.issuer,
          ...(method ? { method } : {}),
          ...(c.asOf ? { asOf: c.asOf } : {}),
          ...(c.period ? { period: c.period } : {}),
          ...(terms
            ? { terms: { id: terms.policy.id, summary: termsSummary(terms, this.name) } }
            : {}),
          provenance: `${((c as JsonObject).derivation as JsonObject | undefined)?.type === "code-mapping" ? "Locally mapped; original signed by" : "signed by"} ${this.name(c.issuer)}${c.issuedAt ? `, issued ${c.issuedAt}` : ""}`,
        },
        ...(chat
          ? {
              chat: {
                who: "agent" as const,
                text:
                  c.method === "model-output"
                    ? `[model-output; reading of ${String(c.originalDigest)}] ${chat}`
                    : chat,
              },
            }
          : {}),
        caption: `${this.labelOf(c)} is stored with its source, how it was produced, its date and its terms.`,
      },
      { kind: "payload", value: c },
    );
  }

  /**
   * Admit statements the agent fetched or holds (reading data is an inbound message too):
   * integrity, source, authority, terms and fitness per statement, then a labelled fact.
   */
  async admitStatements(
    items: readonly { readonly jws: string; readonly format?: string }[],
    opts: Omit<Parameters<InboundGate["admitStatementBatch"]>[1], "at">,
  ): Promise<{ admitted: number; refused: number; reason?: ReasonCode }> {
    // The batch's subjects are its own; the message being admitted is attributed again after.
    const previous = this.recordSubject;
    const opened: ClaimAssessments[] = [];
    try {
      // One instant decides terms, fitness and precedence for the whole batch.
      return await this.admitStatementBatch(items, { ...opts, at: this.deps.now() }, opened);
    } finally {
      this.recordSubject = previous;
      for (const cache of opened) this.releaseProofRequests(cache);
    }
  }

  private async admitStatementBatch(
    items: readonly { readonly jws: string; readonly format?: string }[],
    opts: {
      readonly at: string;
      readonly subject?: Iri;
      readonly expectedSubject?: Iri;
      readonly task: string;
      readonly purpose?: Iri;
      readonly taskId?: Iri;
      readonly operation?: Iri;
      readonly policyMetadata?: boolean;
      readonly contentTask?: Iri;
      readonly reference?: {
        pointer: AccessPointer;
        conversation: string;
        state: ConversationState;
        delivery?: { message: AnyMessage; pinned: PinnedKey };
        status: number;
        receiptValid: boolean;
        digestMatches: boolean;
        readOnly: boolean;
        expired: boolean;
        evidenceSchema?: z.ZodType;
      };
    },
    opened: ClaimAssessments[],
  ): Promise<{ admitted: number; refused: number; reason?: ReasonCode }> {
    let admitted = 0;
    let refused = 0;
    const reference = opts.reference;
    const batchSubject = reference
      ? messageSubject(digestOf(reference.pointer), "access-pointer", reference.pointer.id)
      : messageSubject(digestOf(items.map(({ jws }) => digestBytes(jws))), "statement-batch");
    this.recordSubject = batchSubject;
    const refuseReference = (check: InboundCheck, reason: ReasonCode, detail: string) => {
      this.verdictEvent(check, "fail", detail, { reason });
      this.decisionEvent("refuse", "The reference read is refused.", reason);
      return { admitted: 0, refused: 1, reason };
    };
    if (reference) {
      if (
        !reference.expired &&
        (!reference.receiptValid || (reference.status === 200 && !reference.digestMatches))
      )
        return refuseReference(
          "integrity",
          "evidence-invalid",
          "The pod receipt or the digest of the bytes does not match the signed reference.",
        );
      if (reference.status !== 200) {
        this.verdictEvent(
          "integrity",
          "pass",
          reference.expired
            ? "The reference was admitted in a signed delivery."
            : "The signed reference and the pod’s signed refusal receipt are intact.",
        );
        const reason = reference.expired
          ? "grant-expired"
          : [401, 403].includes(reference.status)
            ? "not-authorised"
            : "lookup-failed";
        return refuseReference(
          "source",
          reason,
          reference.expired
            ? "The read grant has expired."
            : reason === "not-authorised"
              ? "The pod refused the read because access has ended."
              : "The pod did not return the referenced statement.",
        );
      }
    }
    const assess = async (item: EvidenceItem) => {
      const checked = await this.assessClaim(
        item,
        opts.expectedSubject ?? opts.subject,
        undefined,
        opts.taskId ?? opts.task,
        opts.purpose,
      );
      if (
        checked.verdict === "pass" &&
        opts.expectedSubject !== undefined &&
        checked.claim?.subject !== opts.expectedSubject
      )
        return {
          ...checked,
          verdict: "fail" as const,
          reason: "source-not-authoritative",
          rule: { id: "DA-13", text: "A query answer must be about the requested subject." },
        };
      return checked;
    };
    const evidence: EvidenceItem[] = items.map(({ format, jws }) => ({
      role: "credential",
      format: format ?? "jws-compact",
      value: jws,
    }));
    // Preserve the direct-read verification record. Only the full gate passes below
    // can supply corroboration or stamp an admission's provenance.
    let needsBatch = false;
    for (const item of reference ? [] : evidence) {
      const checked = await assess(item);
      const kind = checked.claim?.claimType;
      needsBatch ||=
        checked.verdict === "pass" &&
        ((kind === "income.gross.monthly-series" && !!this.deps.gate.incomeCorroboration) ||
          (this.deps.gate.reliance?.rules.some(
            (rule) => rule.claimType === kind && (rule.corroboration || rule.completeness),
          ) ??
            false));
    }
    const batched = needsBatch && items.length > 1;
    const candidates: CorroborationCandidate[] = [];
    const fresh = new Set<string>();
    const prepare = async (ev: EvidenceItem) => {
      this.claimFailure = undefined;
      const checked: ClaimAssessments = new Map();
      opened.push(checked);
      const termsOk = new Map<string, boolean>();
      const r = await assess(ev);
      const statement = messageSubject(digestBytes(ev.value), "statement", r.claim?.id);
      this.recordSubject = statement;
      const refusedStatement = { kind: "refused-statement" as const, evidence: ev, claim: r.claim };
      checked.set(ev.value, r);
      const label = r.claim ? this.labelOf(r.claim) : "A statement";
      if (reference && (r.reason === "evidence-invalid" || r.reason === "unknown-key" || !r.claim))
        return {
          refusal: refuseReference(
            "integrity",
            "bad-signature",
            "The referenced statement’s own signature could not be verified.",
          ),
        };
      if (r.reason === "evidence-invalid" || r.reason === "unknown-key") {
        this.verdictEvent("integrity", "fail", `${label} does not verify against a pinned key.`, {
          reason: r.reason,
        });
        this.decisionEvent(
          "refuse",
          `${label} is refused and kept out of memory.`,
          r.reason,
          undefined,
          undefined,
          refusedStatement,
        );
        refused++;
        return {};
      }
      this.verdictEvent(
        "integrity",
        "pass",
        reference
          ? `${label} matches the signed pointer and the pod’s signed receipt, and verifies with ${this.name(r.claim?.issuer)}'s pinned key.`
          : ev.format === "origin-hosted"
            ? `${label} was fetched directly from the source’s registered address; it is unsigned and cannot be forwarded as evidence.`
            : `${label} is intact and signed with ${this.name(r.claim?.issuer)}'s pinned key.`,
      );
      if (reference && r.claim) {
        const p = reference.pointer;
        const request = referenceAgreement.safeParse(
          this.deps.agreementTerms(reference.conversation),
        );
        if (
          r.claim.id !== p.item.id ||
          r.claim.claimType !== p.item.claimType ||
          r.claim.issuer !== p.item.issuer ||
          r.claim.subject !== p.owner ||
          !request.success ||
          !request.data.evidenceRequest.some(
            (v) => v.claimType === r.claim?.claimType && v.currency === r.claim?.currency,
          )
        )
          return {
            refusal: refuseReference(
              "source",
              "source-not-authoritative",
              "The statement the pod returned is outside the signed reference or agreed request.",
            ),
          };
      }
      const sourceOk = await this.claimChecks(statement, ev, opts.subject, opts, "source", checked);
      if (!sourceOk && r.claim)
        this.deps.memory.refusals[
          `${this.deps.gate.taskId ?? opts.taskId ?? opts.task}|${r.claim.claimType}|${r.claim.subject ?? ""}`
        ] = r.reason ?? "source-not-authoritative";
      if (reference) {
        if (!sourceOk) {
          this.decisionEvent(
            "refuse",
            "The reference read is refused.",
            "source-not-authoritative",
          );
          return {
            refusal: { admitted: 0, refused: 1, reason: "source-not-authoritative" as const },
          };
        }
        const delivery = reference.delivery;
        if (
          !delivery ||
          delivery.message.kind !== "deliver" ||
          delivery.message.conversation !== reference.conversation ||
          delivery.message.from.onBehalfOf !== reference.pointer.owner
        )
          return {
            refusal: refuseReference(
              "authority",
              "representation-missing",
              "No signed delivery establishes authority for this reference.",
            ),
          };
        const { message, pinned } = delivery;
        if (
          pinned.subject !== message.from.actor ||
          !this.deps.trust.keyValidAt(pinned.kid, this.deps.now()) ||
          this.deps.gate.resolver?.resolveSenderBlock({
            actor: message.from.actor,
            party: message.from.onBehalfOf,
            signedBy: pinned,
            at: this.deps.now(),
          })
        )
          return {
            refusal: refuseReference(
              "authority",
              "representation-invalid",
              "The delivery signer is no longer trusted.",
            ),
          };
        const { operation, purpose } = this.representationScope(
          reference.state,
          message,
          opts.purpose,
        );
        const rep = await this.recheckRepresentation(
          reference.state,
          message,
          { operation: operation ?? message.body.operation, purpose },
          pinned.kid,
        );
        if (rep.outcome !== "accepted")
          return {
            refusal: refuseReference(
              "authority",
              rep.reason ?? "representation-invalid",
              "The representation in this conversation does not cover the reference now.",
            ),
          };
        this.verdictEvent(
          "authority",
          "pass",
          "The representation established in the signed delivery covers this statement.",
          { reason: "established-earlier" },
        );
        const { pointer: p } = reference;
        const policyIds = new Set(
          [
            ...(p.terms.supplier.policy.permissions ?? []),
            ...(p.terms.grant.permissions ?? []),
          ].map((permission) => permission.id),
        );
        const translated =
          this.deps.gate.configuration?.layers["usage-control"] === "solid-access-control";
        if (
          !r.claim?.terms ||
          digestOf(r.claim.terms) !== digestOf(p.terms.supplier) ||
          !reference.readOnly ||
          opts.purpose !== p.purpose ||
          (translated && (!p.policies?.length || !p.policies.every((id) => policyIds.has(id))))
        )
          return {
            refusal: refuseReference(
              "terms",
              "terms-not-acceptable",
              "The statement terms, policy provenance or effective access do not match the signed reference.",
            ),
          };
      } else {
        this.verdictEvent(
          "authority",
          "not-applicable",
          `${label} asks for nothing, so there is no authority to check.`,
          { reason: NOT_APPLICABLE.noAction },
        );
      }
      const termsNeed = reference
        ? {
            ...opts,
            copyDeleteBy: reference.pointer.copy.deleteBy,
            referenceTermsChecked:
              this.deps.gate.configuration?.layers["usage-control"] === "solid-access-control"
                ? ("translated-read" as const)
                : ("read" as const),
          }
        : opts;
      const termsPassed =
        sourceOk &&
        (await this.claimChecks(statement, ev, opts.subject, termsNeed, "terms", checked, termsOk));
      if (reference && termsPassed && !reference.evidenceSchema?.safeParse(r.claim).success)
        return {
          refusal: refuseReference(
            "fitness",
            "evidence-invalid",
            "The signed statement does not match the operation's evidence schema.",
          ),
        };
      const sourceFailure = this.claimFailure;
      const finish = async () => {
        this.recordSubject = statement;
        this.claimFailure = sourceFailure;
        const ok =
          termsPassed &&
          (await this.claimChecks(
            statement,
            ev,
            opts.subject,
            termsNeed,
            "fitness",
            checked,
            termsOk,
            candidates,
          ));
        if (!ok) {
          refused++;
          const reason =
            this.getClaimFailure()?.reason ??
            (r.claim
              ? this.deps.memory.refusals[`statement:${r.claim.id ?? digestOf(r.claim)}`]
              : r.reason);
          const request =
            r.claim && reason
              ? await this.requiredFailure(r.claim, reason, opts.operation, opts.purpose)
              : undefined;
          // Terms that cannot be read refuse the message, whatever else could be asked for.
          const unreadable = termsOk.get(ev.value) === false && reason === "unsupported-term";
          const incurable =
            !!r.claim &&
            this.needs(opts.operation, r.claim.claimType) &&
            !(await this.curable(r.claim.claimType, r.claim.subject, opts.purpose));
          this.decisionEvent(
            reference || incurable || unreadable
              ? "refuse"
              : request
                ? "ask-more"
                : (this.getClaimFailure()?.outcome ?? "refuse"),
            request ?? `${label} is refused and kept out of memory.`,
            reason,
            undefined,
            undefined,
            reference ? undefined : refusedStatement,
          );
          return reference ? (reason as ReasonCode) : undefined;
        }
        const claim = (checked.get(ev.value)?.claim ?? r.claim) as Claim;
        this.decisionEvent(
          "admit",
          `${label} is admitted.`,
          undefined,
          undefined,
          undefined,
          this.admissionObservation([claim]),
        );
        this.storeEvent(
          claim,
          undefined,
          opts.expectedSubject !== undefined || isSubjectQueryAnswer(claim),
        );
        const fact = this.deps.memory.facts.get(claim.id ?? digestOf(claim));
        if (fact && !opts.policyMetadata) {
          const granted = reference
            ? { ...fact, dataUseGrant: reference.pointer.terms.grant }
            : fact;
          if (reference) this.deps.memory.facts.set(fact.id, granted);
          const task = isSubjectQueryAnswer(r.claim ?? claim)
            ? (opts.taskId ?? opts.task)
            : (this.deps.gate.taskId ?? opts.taskId ?? "*");
          this.deps.memory.enter(task, {
            ...granted,
            accepted: true,
            kind: "statement",
            digest: digestOf(claim),
          });
        }
        fresh.add(claim.id ?? digestOf(claim));
        admitted++;
        return undefined;
      };
      if (needsBatch && termsPassed) {
        const candidate = await this.corroborationCandidate(
          checked.get(ev.value),
          undefined,
          opts.at,
        );
        if (candidate) candidates.push(candidate);
      }
      return { finish };
    };

    const finishBatch: (() => Promise<ReasonCode | undefined>)[] = [];
    for (const ev of evidence) {
      const trace: (() => void)[] = [];
      // Corroboration needs all source results before fitness. Present each direct read's
      // checks in its original order, including refusals.
      const previousTrace = this.deferredTrace;
      if (batched) this.deferredTrace = trace;
      const prepared = await prepare(ev).finally(() => {
        this.deferredTrace = previousTrace;
      });
      if (prepared.refusal) return prepared.refusal;
      if (batched) {
        finishBatch.push(async () => {
          for (const present of trace) present();
          return prepared.finish?.();
        });
      } else {
        const reason = await prepared.finish?.();
        if (reason) return { admitted: 0, refused: 1, reason };
      }
    }
    for (const finish of finishBatch) await finish();
    // Comparing what is now held is an evaluation of its own, after each statement's (CORE-C-1d).
    this.recordSubject = batchSubject;
    const superseded: string[] = [];
    const conflict = this.resolvePrecedence(
      opts.purpose,
      this.deps.gate.taskId ?? opts.taskId ?? "*",
      fresh,
      opts.at,
      undefined,
      superseded,
    );
    if (conflict) this.decisionEvent("ask-more", conflict, "completeness-not-established");
    else if (superseded.length)
      this.decisionEvent(
        "admit",
        "Both statements stay on record. The better source is used for this purpose.",
      );
    return { admitted, refused };
  }
}

/** The relay scope one content statement gains when its peer message is admitted. */
export interface PeerContent {
  readonly id: Iri;
  readonly digest: string;
  readonly scope: ContentAdmissionScope;
}

/**
 * A gate that `curable` asks about statements that nobody made. It checks them as the real gate
 * does, except that nothing signed them, and it writes only to the memory it is given.
 */
class TrialGate extends InboundGate implements Trial {
  readonly memory: GateMemory;
  readonly accepts: Trial["accepts"];
  private readonly given = new Map<string, MadeUp>();

  constructor(
    deps: InboundDeps,
    private readonly purpose: Iri | undefined,
  ) {
    super(deps);
    this.memory = deps.memory;
    this.accepts = this.derivationSourceCheck(purpose);
  }

  async admit(statements: readonly MadeUp[]): Promise<void> {
    for (const statement of statements) this.given.set(statement.id, statement);
    await this.admitStatements(
      statements.map(({ id }) => ({ jws: id })),
      {
        task: TRIAL_TASK,
        taskId: TRIAL_TASK,
        ...(this.purpose === undefined ? {} : { purpose: this.purpose }),
      },
    );
  }

  protected override async readSigned(
    id: string,
    ...[, at]: [role: string, at: string]
  ): Promise<StatementCheck<Claim>> {
    const payload = this.given.get(id) as Claim;
    const signer = { kid: "urn:hypothetical:key", role: "issuer", subject: payload.issuer };
    return {
      payload,
      signer: signer as NonNullable<StatementCheck<Claim>["signer"]>,
      verification: { outcome: "valid", at } as unknown as VerificationResult,
    };
  }

  /** The issuers can still publish what the receiver has yet to read about them. */
  protected override resultMetadata(): ReturnType<typeof admittedResultPolicy> {
    return { ok: true };
  }
}

/** What the authority check asks, and of whom: the receiver's own person or the sender. */
interface AskedFor {
  readonly outcome: "ask-principal" | "ask-more";
  readonly reason: ReasonCode;
  readonly detail: string;
  /** The stronger approval a challenge names (CORE-IN-8). */
  readonly approval?: { readonly approval: Iri; readonly label: string };
}

/** One message's passage through the inbound gate. */
export class Admission {
  /** The principal approved this message against the verified party's unknown floor. */
  approvedUnknownConfigurationFloor = false;
  private outcome: InboundOutcome | undefined;
  private signedBy?: VerifiedSender;
  private representedParty?: Iri;
  private shownMandate?: ShownMandate;
  /** Whether a status answer was fetched for the mandate that this message rests on. */
  private freshStatus = false;
  /** Index in the signed message, only needed to distinguish multiple presentations. */
  representationIndex?: number;
  /** The mandate this message shows took the place of the one accepted earlier. */
  replacedRepresentation = false;
  private readonly done = new Set<InboundCheck>();
  private readonly sources = new Map<string, Verdict>();
  private readonly claimCache: ClaimAssessments = new Map();
  private readonly paths: Answer[] = [];
  private readonly lookups?: EvidenceLookups;
  private readonly reliedOn = new Set<Answer>();
  /** What this message learned about saved paths that wait. */
  private asked?: AskedAgain;
  private readonly standIn = (path: Answer): Answer => this.asked?.standIn(path) ?? path;
  private mandateProofs?: RootProofs;
  private savedMandate?: SavedMandate;
  representation?: RepresentationAssessment;
  mandate?: SavedMandate;
  private sourceFailure?: { reason: ReasonCode; detail: string };
  private admittedCredentials?: ReadonlySet<string>;
  issuerReview?: { answer: Answer; claim: Claim };
  private claimsAdmitted = true;
  private admittedClaims: Claim[] = [];
  /**
   * The relay scopes this message's content adds. The runtime records them once the message's
   * handler has accepted it: passing the gate is not enough.
   */
  peerContent: readonly PeerContent[] = [];
  private readonly unusableEvidence = new Set<string>();
  private useAt?: string;
  private readonly pointers = new Map<string, AccessPointer>();

  get admittedPointers(): readonly AccessPointer[] {
    return this.outcome === "admit" ? [...this.pointers.values()] : [];
  }

  allowsEvidence(item: EvidenceItem): boolean {
    return !this.unusableEvidence.has(item.value);
  }

  /** Set when the run ended at the authority check in a hold or in an ask for more. */
  askedFor: AskedFor | undefined;
  /** Why the message was not admitted, once the run has ended without admitting it. */
  refusal: { reason: ReasonCode; detail: string; askMore?: boolean } | undefined;

  constructor(
    private gate: InboundGate,
    private deps: InboundDeps,
    private about: GateSubject & { readonly messageId: string },
  ) {
    if (gate.roots) this.lookups = new EvidenceLookups(deps.limits.maxEvidenceItems);
  }

  /** Why the principal's question or answer about this message ended, asked at the last moment. */
  questionEnded?: () => ReasonCode | undefined;

  get subject(): string {
    return this.about.messageId;
  }

  get decided(): boolean {
    return this.outcome !== undefined;
  }

  get admitted(): boolean {
    return this.outcome === "admit";
  }

  get purpose(): Iri | undefined {
    return this.paths[0]?.question.purpose;
  }

  private organizations(record = this.deps.record): OrganizationChecks | undefined {
    const organizations = this.deps.gate.organizations;
    return organizations
      ? new OrganizationChecks({
          ...organizations,
          trust: this.deps.trust,
          now: this.deps.now,
          verifier: this.deps.identity.actor,
          record,
        })
      : undefined;
  }

  private get name() {
    return this.deps.gate.name ?? defaultName;
  }

  /** Integrity failed: one check event, then the refusal. */
  /**
   * Brief 31 §2.2: an unnamed requester asking for an operation restricted to named parties
   * fails the authority check; the gate refuses before the core sees the request.
   */
  failAuthority(caption: string): void {
    if (this.done.has("authority")) return;
    this.done.add("authority");
    this.gate.verdictEvent("authority", "fail", caption, { reason: "not-authorised" });
    this.refuse("not-authorised", caption);
  }

  failAgreementTerms(reason: ReasonCode, detail: string): void {
    this.gate.verdictEvent("terms", "fail", detail, { reason });
  }

  failCapacity(detail: string): void {
    this.gate.verdictEvent("authority", "fail", detail, { reason: "capacity" });
  }

  failConversationLimit(reason: ReasonCode, detail: string): void {
    if (this.decided) return;
    this.gate.verdictEvent("conversation", "fail", detail, {
      reason,
      clause: "CORE-IN-18",
      decidesMessage: true,
    });
  }

  failIntegrity(reason: string, detail: string, roots?: Answer): void {
    this.done.add("integrity");
    // TF-7: a lookup that could not be completed leaves the check undecided. It still refuses.
    // The same holds for one that a stopped agent does not begin.
    const undecided =
      reason === "lookup-failed" ||
      reason === "stopped-by-principal" ||
      roots?.result.verdict === "indeterminate";
    this.gate.verdictEvent(
      "integrity",
      undecided ? "indeterminate" : "fail",
      undecided
        ? `Integrity cannot be established: ${detail.replace(/\.$/, "")}.`
        : `Integrity fails: ${detail}.`,
      { reason, ...(roots && rootTrace(roots.result)) },
    );
  }

  passIntegrity(result: Extract<IntegrityResult, { ok: true }>): void {
    this.done.add("integrity");
    this.signedBy = result.signedBy;
    if (result.roots) this.paths.push(result.roots);
    const m = result.message;
    this.about = { ...this.about, configuration: m.configuration };
    this.gate.bindVerifiedConfiguration(m.configuration);
    const signer = result.roots
      ? "signed with the resolved actor key"
      : result.signedBy
        ? `signed with ${this.name(result.signedBy.subject)}'s pinned key (${result.signedBy.alg})`
        : "unsigned, which its configuration allows for this kind";
    this.gate.verdictEvent(
      "integrity",
      "pass",
      `The message is intact, ${signer}, addressed here, inside its time window and not seen before.`,
      {
        ...(result.roots && rootTrace(result.roots.result)),
        rule: {
          id: m.configuration,
          text: result.roots
            ? "The gate requires a resolved actor key, this agent as audience, a valid time window and a fresh message id."
            : "The configuration requires a signature from a pinned key, this agent as audience, a valid time window and a message id not seen before.",
        },
      },
    );
  }

  private claims(msg: AnyMessage): EvidenceItem[] {
    return (msg.evidence ?? []).filter(
      (e) =>
        isClaimEvidence(e) ||
        (e.format === "origin-hosted" && !!this.deps.gate.originHosted) ||
        (!!this.deps.gate.accessPod && isAccessPointer(e)),
    );
  }

  private need(conv: Pick<ConversationState, "id" | "operation">, msg?: AnyMessage) {
    const t = this.deps.agreementTerms(conv.id);
    const ref = msg?.kind === "deliver" ? msg.body.ref : undefined;
    const current = profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2";
    const asked = ref ? this.deps.requestPurpose?.(ref, current ? conv.id : undefined) : undefined;
    // For a 0.2 reply the request takes priority over the agreement.
    const requestPurpose =
      current && ref && asked ? asked : typeof t?.purpose === "string" ? t.purpose : asked;
    const purpose = requestPurpose ?? (msg?.kind === "invoke" ? msg.body.purpose : undefined);
    return {
      taskId: conv.id,
      ...(requestPurpose ? { requestPurpose } : {}),
      ...(msg?.from.onBehalfOf ? { carriedBy: msg.from.onBehalfOf } : {}),
      ...(purpose ? { purpose } : {}),
      ...(typeof t?.retentionDays === "number" ? { retentionDays: t.retentionDays } : {}),
      task:
        (conv.operation && this.deps.gate.taskLabel?.(conv.operation.id)) ??
        "a mortgage application",
    };
  }

  private restrictCarriedClaims(
    msg: AnyMessage,
    request: FactUseRequest,
    freshClaims: ReadonlySet<Claim>,
  ): void {
    const { memory } = this.deps;
    const usableClaims = new Set<Claim>();
    for (const item of this.claims(msg)) {
      const { value } = item;
      let claim = this.claimCache.get(value)?.claim;
      if (!claim) {
        // A retained statement can come back under a proof that does not verify. The core
        // recognises it by its content, so its retained terms still decide.
        try {
          claim = claimSchema.parse(unverifiedEvidenceClaim(item));
        } catch {
          continue;
        }
      }
      const digest = digestOf(claim);
      const id = claim.id ?? digest;
      const active = memory.facts.get(id);
      const held = memory.precedenceHolds[id];
      const fact = active?.digest === digest ? active : held?.digest === digest ? held : undefined;
      if (!fact) continue;
      const fresh = freshClaims.has(claim);
      const use = this.gate.assessFactUse(
        fact,
        // A request that states no purpose reads a held statement for the purpose it was
        // admitted for.
        fact === held &&
          !request.purpose &&
          !(
            msg.kind === "deliver" &&
            profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2"
          )
          ? { ...request, purpose: fact.admittedPurpose }
          : request,
        fresh,
      );
      if (!use.usable) {
        this.unusableEvidence.add(value);
        this.claimsAdmitted = false;
      } else if (fact === active && fresh && !this.unusableEvidence.has(value))
        usableClaims.add(claim);
    }
    this.admittedClaims = this.admittedClaims.filter((claim) => usableClaims.has(claim));
  }

  /** Current admissions or still-fit admitted support, scoped to this task and subject. */
  private missingClaims(
    required: readonly string[],
    task: string,
    subject: string | undefined,
    request: FactUseRequest,
  ): {
    missing: string[];
    blocked: ReadonlyMap<string, AuthorityRefusal>;
    /** Why no saved statement of a missing kind counts now. */
    refused: ReadonlyMap<string, FactRefusal>;
  } {
    const covered = new Set(
      this.admittedClaims
        .filter((c) => subject !== undefined && c.subject === subject)
        .map((c) => c.claimType),
    );
    const blocked = new Map<string, AuthorityRefusal>();
    const candidates = new Map<string, FactRefusal[]>();
    for (const { fact, use } of this.savedFacts(task, subject, request)) {
      if (use.usable) {
        if (fact.issuerAnswer && required.includes(fact.claimType) && !covered.has(fact.claimType))
          this.reliedOn.add(fact.issuerAnswer);
        covered.add(fact.claimType);
      } else if (use.authorityRefusal) blocked.set(fact.claimType, use.authorityRefusal);
      else if (use.refusal)
        candidates.set(fact.claimType, [...(candidates.get(fact.claimType) ?? []), use.refusal]);
    }
    const missing = required.filter((kind) => !covered.has(kind));
    const refused = new Map(
      missing.flatMap((kind) => {
        const refusal = kindRefusal(candidates.get(kind) ?? []);
        // Without evidence against its issuer, an ended path only means that a new one is needed.
        return refusal && (refusal.later || refusal.reason !== "lookup-failed")
          ? [[kind, refusal] as const]
          : [];
      }),
    );
    for (const kind of missing) {
      const refusal = refused.get(kind);
      if (refusal && !refusal.later)
        this.gate.verdictEvent("source", "fail", "The issuer of a saved statement was refused.", {
          reason: refusal.reason,
          ...(refusal.path && rootTrace(refusal.path)),
        });
      const block = blocked.get(kind);
      if (block)
        this.gate.verdictEvent("source", "fail", block.detail, {
          reason: "source-not-authoritative",
          ...(block.block ? resolutionTrace(block.block, this.deps.gate) : {}),
        });
    }
    return { missing, blocked, refused };
  }

  /** The accepted facts about this subject for the task at hand, and whether each counts now. */
  private savedFacts(task: string, subject: string | undefined, request: FactUseRequest) {
    if (!subject) return [];
    return (this.deps.memory.contexts[task] ?? []).flatMap((item) => {
      const fact = this.deps.memory.facts.get(item.id);
      if (
        item.subject !== subject ||
        !item.accepted ||
        !fact ||
        fact.supersededBy ||
        fact.disputedWith?.length ||
        item.digest !== fact.digest
      )
        return [];
      return [{ fact, use: this.gate.assessFactUse(fact, request, false, this.asked) }];
    });
  }

  /** Ask again about the saved facts that this operation needs and that wait (TA-10). */
  private async askAboutSavedFacts(
    required: readonly string[],
    task: string,
    subject: string | undefined,
    request: FactUseRequest,
  ) {
    const { roots } = this.gate;
    const sender = this.paths[0]?.question.identifier;
    if (!roots || !sender || !this.lookups) return;
    const saved = this.savedFacts(task, subject, request);
    for (const kind of new Set(required)) {
      if (this.admittedClaims.some((c) => c.claimType === kind && c.subject === subject)) continue;
      for (const { fact, use } of saved) {
        if (fact.claimType !== kind || use.usable || !use.refusal?.later) continue;
        this.asked ??= new AskedAgain(roots, this.lookups);
        if (fact.issuerAnswer) await this.asked.ask([fact.issuerAnswer], sender);
      }
    }
  }

  /** The operation may concern a referenced item (for example a material lot), not its sender. */
  private operationSubject(
    msg: AnyMessage,
    required: readonly string[],
    task: string,
  ): string | undefined {
    const input =
      msg.kind === "invoke" ? msg.body.input : msg.kind === "deliver" ? msg.body.output : undefined;
    if (typeof input?.subject === "string") return input.subject;
    const items = Array.isArray(input?.items)
      ? input.items.filter((id): id is string => typeof id === "string")
      : [];
    const subjects = new Set(
      this.admittedClaims
        .filter(
          (claim) =>
            required.includes(claim.claimType) && items.includes(claim.id ?? digestOf(claim)),
        )
        .map((claim) => claim.subject)
        .filter((subject): subject is string => subject !== undefined),
    );
    for (const item of this.deps.memory.contexts[task] ?? []) {
      const fact = this.deps.memory.facts.get(item.id);
      if (
        items.includes(item.id) &&
        required.includes(item.claimType) &&
        item.accepted &&
        fact?.subject &&
        fact.digest === item.digest &&
        fact.statement &&
        fact.digest === digestOf(fact.statement)
      )
        // Whom the request is about is settled before whether the statement counts now.
        subjects.add(fact.subject);
    }
    if (subjects.size > 1) return undefined;
    return (
      subjects.values().next().value ??
      (msg.kind === "deliver" ? this.deps.identity.party : msg.from.onBehalfOf)
    );
  }

  private coverageRequest(kind: string, block?: AuthorityRefusal): string {
    return block
      ? `Required claim: ${kind}. ${block.detail}`
      : claimRequest(this.deps.gate, kind, undefined, "label");
  }

  private coverageRefs(kinds: readonly string[]): NonNullable<TraceEventInput["refs"]> {
    return kinds.map((id) => ({
      id,
      layer: "reliance",
      suite: refsFor(this.deps.gate, ["reliance"]).refs?.[0]?.suite ?? "precedence-rules",
      clause: "CORE-IN-21",
    }));
  }

  /** Check all issuers before the runtime opens a conversation or records a replay key. */
  private async rootSources(
    msg: AnyMessage,
  ): Promise<{ reason: ReasonCode; detail: string } | undefined> {
    const roots = this.gate.roots;
    const sender = this.paths[0];
    if (!roots || !sender) {
      const failure = {
        reason: "unsupported-configuration",
        detail: "Missing sender trust path.",
      } as const;
      this.refuse(failure.reason, failure.detail);
      return failure;
    }
    const { purpose } = sender.question;
    const fail = (reason: ReasonCode, detail: string, answer?: Answer) => {
      this.gate.verdictEvent(
        "source",
        reason === "lookup-failed" || answer?.result.verdict === "indeterminate"
          ? "indeterminate"
          : "fail",
        detail,
        { reason, decidesMessage: true, ...(answer && rootTrace(answer.result)) },
      );
      this.refuse(reason, detail);
      return { reason, detail };
    };
    const recheck = () => {
      for (const path of this.paths) {
        const result = roots.current(path);
        if (result.verdict !== "pass")
          return fail(
            result.reason ?? "lookup-failed",
            "The trust path changed during admission.",
            { ...path, result },
          );
      }
    };
    if (sender.result.verdict !== "pass")
      return fail("source-unknown", "The sender requires principal review.", sender);
    const stale = recheck();
    if (stale) return stale;
    this.gate.verdictEvent("source", "pass", "The sender is accepted for this purpose and scope.", {
      reason: "source-accepted",
      ...rootTrace(sender.result),
    });
    if (this.deps.gate.organizations) {
      const { identifier, party, kid, actions, claimTypes } = sender.question;
      const proofs = new RootProofs(
        roots,
        this.deps,
        sender.question,
        this.paths,
        {
          purpose,
          actions,
          claimTypes,
        },
        this.lookups,
      );
      const binding = await this.gate
        .organizations(undefined, proofs)!
        .key(party, kid, identifier, "actor");
      const reason = proofs.current() ?? (!binding.ok ? binding.reason : undefined);
      if (reason)
        return fail(
          reason,
          "The current organization document did not establish the actor.",
          proofs.paths.at(-1) ?? sender,
        );
      this.paths.push(...proofs.paths);
      const changed = recheck();
      if (changed) return changed;
    }
    for (const item of msg.evidence ?? []) {
      if (item.role === "representation") continue;
      if (this.claimCache.has(item.value)) continue;
      const assessed = await this.gate.assessClaim(
        item,
        msg.from.onBehalfOf,
        undefined,
        msg.conversation,
        purpose,
        undefined,
        { sender: sender.question.identifier, lookups: this.lookups },
      );
      const answer = assessed.rootAnswer;
      if (answer) {
        const result = roots.current(answer);
        if (result.reason === "prohibited")
          return fail("prohibited", "The issuer path is blocked.", { ...answer, result });
        if (result.verdict !== answer.result.verdict)
          return fail(result.reason ?? "lookup-failed", "The issuer path changed.", {
            ...answer,
            result,
          });
      }
      const changed = recheck();
      if (changed) return changed;
      if (answer && assessed.verdict === "ask-principal" && assessed.claim) {
        this.issuerReview ??= { answer, claim: assessed.claim };
        continue;
      }
      if (!answer || assessed.verdict !== "pass")
        return fail(
          (assessed.reason ?? "evidence-invalid") as ReasonCode,
          "The issuer's proof or trust path did not establish this statement.",
          answer,
        );
      // A register's answer may list a party's own statement key. An actor key alone never suffices.
      if (roots.wrongRole(answer.question, this.paths.slice(1)))
        return fail(
          "sender-key-mismatch",
          "The key belongs to a different signer or role.",
          answer,
        );
      if (
        answer.question.kid === sender.question.kid &&
        (answer.question.identifier !== sender.question.party ||
          answer.result.authority.root?.kind === "direct-party")
      )
        return fail(
          "sender-key-mismatch",
          "The sender's key cannot sign this issuer's statement.",
          answer,
        );
      this.paths.push(answer);
      this.claimCache.set(item.value, assessed);
      this.gate.verdictEvent("source", "pass", "The issuer is accepted for this statement.", {
        reason: "source-accepted",
        ...rootTrace(
          answer.result,
          answer.support?.map((path) => path.result),
        ),
      });
    }
    return recheck();
  }

  /** A handler can check only the exact evidence this run admitted, in its original role. */
  issuerMethod(jws: string) {
    const answer = this.claimCache.get(jws)?.rootAnswer;
    if (
      !answer ||
      !this.admitted ||
      !this.admittedCredentials?.has(credentialDigest(jws)) ||
      this.gate.roots?.current(answer).verdict !== "pass"
    )
      return undefined;
    return methodFor(answer, answer.question.identifier, "issuer");
  }

  assessRootSource(input: SourceQuery): SourceAuthorityAssessment {
    const answer = this.paths.find(
      ({ question }) =>
        question.role === "issuer" &&
        question.identifier === input.source &&
        question.claimTypes[0] === input.claimType &&
        question.subject === input.subject,
    );
    const allowed = answer && this.admitted && this.gate.roots?.current(answer).verdict === "pass";
    return {
      ...input,
      type: "source-authority",
      outcome: allowed ? "accepted" : "not-accepted",
      reason: allowed
        ? "The verified path covers this claim."
        : "No current issuer path covers this claim.",
    };
  }

  /** Source: one event per relayed claim. */
  async source(msg: AnyMessage): Promise<void> {
    if (this.done.has("source")) return;
    this.done.add("source");
    if (this.gate.roots) {
      this.sourceFailure = await this.rootSources(msg);
      return;
    }
    if (this.deps.gate.reputation)
      await this.deps.gate.reputation.present(msg.evidence ?? [], this.deps.now(), (entry) =>
        this.deps.record(entry),
      );
    const federation = this.deps.gate.federation;
    // CORE-K-3: a presented chain cannot make a sender the principal blocked an authority.
    const federationBlock =
      federation && msg.from.onBehalfOf === federation.policy.subject
        ? federation.resolveBlock({
            party: msg.from.onBehalfOf,
            at: this.deps.now(),
            question: "Is the presented lender authoritative for this statement?",
          })
        : undefined;
    if (federationBlock) {
      const detail = federationBlock.path[0]?.says ?? federationBlock.answer;
      this.gate.verdictEvent("source", "fail", detail, {
        ...resolutionTrace(federationBlock, this.deps.gate),
        reason: "not-authorised",
        decidesMessage: true,
      });
      this.sourceFailure ??= { reason: "not-authorised", detail };
    } else if (
      federation &&
      ((msg.evidence ?? []).some((e) => e.format === "openid-entity-statement+jwt") ||
        msg.from.onBehalfOf === federation.policy.subject)
    ) {
      const result = await federation.present(msg.evidence ?? [], this.deps.now());
      const evaluation = {
        type: "federation-chain-check",
        outcome: result.ok ? "accepted" : "refused",
        path: result.path,
        reason: result.reason,
      };
      this.deps.record(evaluation);
      if (msg.from.onBehalfOf === federation.policy.subject && result.block) {
        const detail = result.block.path[0]?.says ?? result.block.answer;
        this.gate.verdictEvent("source", "fail", detail, {
          ...resolutionTrace(result.block, { ...this.deps.gate, resolver: federation }),
          reason: "not-authorised",
          decidesMessage: true,
        });
        this.sourceFailure ??= { reason: "not-authorised", detail };
      } else if (msg.from.onBehalfOf === federation.policy.subject) {
        this.gate.verdictEvent(
          "source",
          result.ok ? "pass" : result.reason === "lookup-failed" ? "indeterminate" : "fail",
          result.ok
            ? "The lender presents a current chain to the principal’s federation anchor, covering this mortgage."
            : (result.detail ??
                "The lender’s presented federation chain does not establish its authority for this mortgage."),
          {
            reason: result.ok ? "source-accepted" : result.reason,
            ...(result.ok ? {} : { decidesMessage: true }),
          },
        );
        if (!result.ok)
          this.sourceFailure ??= {
            reason: result.reason!,
            detail:
              result.detail ??
              "The presented federation chain is missing, expired or outside its metadata policy.",
          };
      }
    }
    const jointOperation =
      msg.kind === "invoke" && msg.body.operation.id.startsWith("urn:op:joint:")
        ? msg.body.operation.id
        : undefined;
    const claims = this.claims(msg);
    if (claims.length === 0) {
      this.gate.verdictEvent(
        "source",
        "not-applicable",
        "The message carries no statements from third parties.",
        { reason: NOT_APPLICABLE.noClaims },
      );
      return;
    }
    for (const item of claims) {
      if (this.deps.gate.accessPod && isAccessPointer(item)) {
        const result = await this.gate.pointerAtDelivery(item, msg);
        if (
          "reason" in result ||
          [...this.pointers.values()].some((p) => p.item.id === result.pointer.item.id)
        ) {
          const reason = "reason" in result ? result.reason : "evidence-invalid";
          const resolution = "reason" in result ? result.resolution : undefined;
          const detail = resolution
            ? "The receiver cannot rely on the blocked source named by the signed pod reference."
            : "The signed pod reference did not meet the receiver’s conditions.";
          this.gate.verdictEvent("source", "fail", detail, {
            reason,
            decidesMessage: true,
            ...(resolution ? resolutionTrace(resolution, this.deps.gate) : {}),
          });
          this.sourceFailure ??= { reason, detail };
          return;
        }
        this.pointers.set(item.value, result.pointer);
        this.claimCache.set(item.value, {
          verdict: "pass",
          reason: "source-accepted",
          claim: result.claim,
        });
        this.gate.verdictEvent(
          "source",
          "pass",
          "The signed pod reference names this reader and an accepted source for the requested statement.",
          { reason: "source-accepted" },
        );
        continue;
      }
      const ok = await this.gate.claimChecks(
        this.about,
        item,
        msg.from.onBehalfOf,
        {
          task: "",
          taskId: msg.conversation,
          carriedBy: msg.from.onBehalfOf,
          authenticatedSender: this.signedBy?.party ?? this.signedBy?.subject,
          verifiedSender:
            !msg.from.onBehalfOf || msg.from.onBehalfOf === this.signedBy?.subject
              ? this.signedBy
              : undefined,
          jointOperation,
          messageEvidence: msg.evidence,
          purpose: this.need({ id: msg.conversation }, msg).purpose,
        },
        "source",
        this.claimCache,
      );
      const r = this.claimCache.get(item.value);
      if (r?.verifiedCondition === false)
        this.sourceFailure ??= { reason: "not-authorised", detail: QUERY_CONDITION_FALSE };
      if (r?.claim)
        this.sources.set(
          `${r.claim.issuer}|${r.claim.claimType}|${msg.from.onBehalfOf ?? ""}`,
          r.verdict,
        );
      if (
        !ok &&
        jointOperation &&
        (r?.claim?.claimType === "joint.message" || jointOperation === "urn:op:joint:outcome")
      ) {
        this.sourceFailure ??= {
          reason: (jointOperation === "urn:op:joint:open"
            ? "rule-not-accepted"
            : (r?.reason ?? "derivation-not-verified")) as ReasonCode,
          detail: "The joint invocation failed its evidence checks.",
        };
        return;
      }
      if (!ok) this.claimsAdmitted = false;
    }
  }

  /** A source assessment made by the core after admission (shown, not repeated). */
  /** `blocked` carries the own-list resolution when the principal blocked the source. */
  sourceAssessed(
    a: SourceAuthorityAssessment,
    blocked?: Pick<TraceEventInput, "resolution" | "linkedInputs">,
  ): void {
    const key = `${a.source}|${a.claimType}|${a.subject ?? ""}`;
    if (this.sources.has(key)) return;
    const verdict: Verdict =
      a.outcome === "accepted" ? "pass" : a.outcome === "unresolved" ? "indeterminate" : "fail";
    this.sources.set(key, verdict);
    this.gate.verdictEvent(
      "source",
      verdict,
      `${this.name(a.source)} ${verdict === "pass" ? "is" : "is not"} accepted for ${a.claimType}${
        this.decided ? " (asked by the core after admission)" : ""
      }.`,
      {
        reason:
          verdict === "pass"
            ? "source-accepted"
            : verdict === "fail"
              ? "source-not-authoritative"
              : "lookup-failed",
        ...(a.rule
          ? {
              rule: {
                id: a.rule.id,
                text: `${this.name(a.source)} is accepted for ${a.claimType} claims.`,
              },
            }
          : {}),
        ...blocked,
      },
    );
  }

  /**
   * The party this message's proof established as its sender: by the signing key, or by an
   * accepted representation. A party that the message only names is not established.
   */
  establishedParty(msg: AnyMessage): Iri | undefined {
    const claimed = msg.from.onBehalfOf;
    if (!claimed || !this.signedBy || this.signedBy.subject !== msg.from.actor) return undefined;
    const party = this.signedBy.party ?? this.representedParty;
    return party === claimed ? claimed : undefined;
  }

  private rememberConfiguration(msg: AnyMessage, representedParty?: Iri): void {
    const sender = this.signedBy;
    if (!sender || msg.kind === "unsupported") return;
    // The key binding or an accepted representation can identify the party.
    if (representedParty && sender.party && representedParty !== sender.party) return;
    const party = sender.party ?? representedParty;
    if (party) this.deps.rememberConfiguration?.(party, msg.configuration);
  }

  /** The runtime validated a signed request for its local approver. Keep it outside the core. */
  admitNamedApproval(msg: AnyMessage): void {
    this.rememberConfiguration(msg);
    this.outcome = "admit";
    this.gate.decisionEvent(
      "admit",
      "The signed request is held for the named approver.",
      undefined,
      this.subject,
      digestOf(msg),
    );
  }

  /** Reuse only the authority admitted in this conversation, with its original scope. */
  private async savedAuthority(
    saved: SavedMandate,
    msg: AnyMessage,
    conv: ConversationState,
    handler: OperationHandler,
    proofs: RootProofs,
  ): Promise<ReasonCode | undefined> {
    const roots = this.gate.roots!;
    const sender = this.paths[0]!.question;
    if (!matchesMandate(saved, msg.conversation, sender)) return "representation-invalid";
    if (msg.from.onBehalfOf !== saved.party) return "representation-invalid";
    const now = this.deps.now();
    if (proofExpired(now, saved)) return "representation-expired";
    for (const kid of saved.local) {
      if (roots.blockedOwner(kid, now)) return "prohibited";
      if (!this.deps.trust.resolver("party", undefined, now)(kid)) return "unknown-key";
    }
    this.asked ??= new AskedAgain(roots, this.lookups!);
    proofs.asked = this.asked;
    await this.asked.ask(mandatePaths(saved), sender.identifier);
    for (const path of mandatePaths(saved)) {
      const result = this.asked.current(path);
      if (result.verdict !== "pass") return result.reason ?? "lookup-failed";
    }
    if (saved.chain) {
      const evidence = [
        { role: "representation", format: "mandate-chain+jws", value: saved.chain.value },
      ] as const;
      const rep = await this.gate.checkRepresentation(
        conv,
        { ...msg, evidence },
        handler,
        sender.kid,
        undefined,
        undefined,
        proofs,
      );
      const failure = proofs.current();
      if (failure) return failure;
      if (rep?.outcome !== "accepted" || rep.statement !== saved.statement)
        return rep?.reason ?? "representation-invalid";
    }
    this.savedMandate = saved;
    for (const path of mandatePaths(saved)) this.reliedOn.add(path);
    return;
  }

  async rootAuthority(conv: ConversationState, msg: AnyMessage, handler: OperationHandler) {
    const roots = this.gate.roots!;
    const sender = this.paths[0]!.question;
    const operation = handler.description.id;
    const saved = this.deps.mandates?.()?.[conv.id];
    const items = (msg.evidence ?? []).filter((item) => item.role === "representation");
    const proofs = new RootProofs(
      roots,
      this.deps,
      sender,
      this.paths,
      {
        purpose: sender.purpose,
        actions: [operation],
        claimTypes: [],
      },
      this.lookups,
      items.length ? undefined : saved,
    );
    let reason: ReasonCode | undefined;
    if (saved && !items.length) {
      reason = await this.savedAuthority(saved, msg, conv, handler, proofs);
      if (!reason)
        this.representation = {
          type: "representation-assessment",
          evaluator: this.deps.identity.actor,
          party: saved.party,
          actor: saved.actor,
          operation,
          statement: saved.statement,
          outcome: "accepted",
          at: this.deps.now(),
        };
    } else if (items.length !== 1 || !msg.from.onBehalfOf) {
      reason = items.length ? "representation-invalid" : "representation-missing";
    } else if (
      this.deps.gate.authorizationGrant ||
      this.deps.gate.mandateCredential ||
      this.deps.gate.agentRegistry ||
      (this.deps.gate.authorityChains && this.deps.gate.organizations)
    ) {
      reason = "unsupported-configuration";
    } else {
      this.mandateProofs = proofs;
      const rep = await this.gate.checkRepresentation(
        conv,
        msg,
        handler,
        sender.kid,
        undefined,
        undefined,
        proofs,
      );
      reason = proofs.current() ?? rep?.reason;
      if (!reason && rep?.outcome === "accepted") {
        this.representation = rep;
        this.mandate = proofs.save(conv.id, rep);
        if (!this.mandate) reason = "lookup-failed";
      } else reason ??= "representation-invalid";
      this.paths.push(...proofs.paths);
    }
    const need = handler.requiredApproval;
    if (
      !reason &&
      need &&
      !this.approvalStatement(conv, msg, handler, sender.party, need, this.deps.now())
    )
      reason = "assurance-insufficient";
    this.done.add("authority");
    const paths = saved && !items.length ? mandatePaths(saved).map(this.standIn) : proofs.paths;
    const checked = paths.map((p) => roots.current(p));
    const failed =
      checked.find((p) => p.reason === "prohibited") ?? checked.find((p) => p.verdict !== "pass");
    if (failed) reason = failed.reason ?? "lookup-failed";
    const detail =
      reason === "assurance-insufficient"
        ? "The invocation needs a stronger approval from an accepted source."
        : reason
          ? "The mandate or its current status could not be established."
          : "The party authorized this actor for the requested operation.";
    const resolution = failed ?? checked[0];
    this.gate.verdictEvent(
      "authority",
      reason
        ? reason === "lookup-failed" || reason === "indeterminate-policy"
          ? "indeterminate"
          : "fail"
        : "pass",
      detail,
      {
        ...(reason && { reason }),
        ...(resolution &&
          rootTrace(
            resolution,
            checked.filter((p) => p !== resolution),
          )),
      },
    );
    if (reason) {
      this.refuse(reason, detail);
      return { reason, detail };
    }
    return;
  }

  private approvalStatement(
    conv: ConversationState,
    msg: AnyMessage,
    handler: OperationHandler,
    party: Iri,
    need: NonNullable<OperationHandler["requiredApproval"]>,
    at: string,
  ) {
    // CORE-IN-8: the mandate is verified, but this operation needs a stronger approval,
    // shown by an accepted statement of that level about the principal.
    return [...this.claimCache.values()].find(
      (r) =>
        r.verdict === "pass" &&
        r.claim?.claimType === need.claimType &&
        r.claim.subject === party &&
        (r.claim as JsonObject).level === need.level &&
        this.gate.statementFitness(StatementQualityNode.from(r.claim), at).verdict === "pass" &&
        evaluateItemTerms(
          r.claim.terms as ItemTerms | undefined,
          {
            admittedAt: at,
            name: this.deps.gate.name,
            agent: this.deps.identity.actor,
            party: this.deps.identity.party,
            action: "use",
            target:
              r.claim.id ??
              (profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2"
                ? digestOf(r.claim)
                : ""),
            purpose: this.need(conv, msg).purpose,
            at,
          },
          undefined,
          activeConfiguration(this.deps.gate),
        ).verdict === "pass" &&
        (!conv.challenge ||
          (() => {
            const approves = (r.claim as JsonObject).approves as JsonObject | undefined;
            const citation = approves?.challenge as JsonObject | undefined;
            return (
              msg.kind === "invoke" &&
              msg.body.challenge?.id === conv.challenge.id &&
              citation?.id === conv.challenge.id &&
              citation?.nonce === conv.challenge.nonce &&
              approves?.actor === msg.from.actor &&
              approves?.operation === handler.description.id &&
              typeof r.claim.validUntil === "string" &&
              Date.parse(r.claim.validUntil) > Date.parse(at)
            );
          })()),
    )?.claim;
  }

  /** Authority: the representation statement (the pilot's check). Runs source first. */
  async authority(
    conv: ConversationState,
    msg: AnyMessage,
    handler: OperationHandler,
    kid: string | undefined,
  ): Promise<RepresentationAssessment | undefined> {
    await this.source(msg);
    const rep = await this.gate.checkRepresentation(
      conv,
      msg,
      handler,
      kid,
      (index, shown) => {
        this.representationIndex = index;
        this.shownMandate = shown;
        this.freshStatus = shown !== undefined;
      },
      this.signedBy,
    );
    // The general authority check in complete() also covers operations open to anyone.
    if (!rep && msg.from.onBehalfOf) return undefined;
    this.done.add("authority");
    if (!rep) {
      this.gate.verdictEvent(
        "authority",
        "not-applicable",
        "This operation is not made on anyone's behalf.",
        { reason: NOT_APPLICABLE.noPrincipal, clause: "CORE-IN-9" },
      );
      return rep;
    }
    const ok = rep.outcome === "accepted";
    // The source check refused the message, so nobody is asked and its reason holds (CORE-C-3a).
    if (this.sourceFailure && (!ok || handler.requiredApproval))
      return this.refuseAuthority(rep, this.sourceFailure.reason, this.sourceFailure.detail);
    const operation = handler.description.id;
    const canAskForAuthority = challengeTarget(conv, msg)?.kind === "invoke";
    if (!ok && rep.reason && canAskForAuthority && this.gate.mandateCouldWiden(rep)) {
      // The verdict marks a message that can be challenged, so no guard has to infer it.
      this.gate.verdictEvent(
        "authority",
        "ask-more",
        "A current mandate credential covering this operation and its required role is needed.",
        { reason: rep.reason },
      );
      const roles = this.deps.gate.organizations?.policy.requiredRoles[operation]?.join(", ");
      return this.askUnlessRefused(conv, msg, rep, {
        outcome: "ask-more",
        reason: rep.reason,
        detail: `A current mandate credential must cover ${operation}; accepted roles: ${roles ?? "a representative authorized for this operation"}.`,
      });
    }
    const need = handler.requiredApproval;
    if (ok && need) {
      this.useAt ??= this.deps.now();
      const at = this.useAt;
      const shown = this.approvalStatement(conv, msg, handler, rep.party, need, at);
      const rule = {
        id: need.level,
        text: `${this.name(this.deps.identity.party ?? this.deps.identity.actor)} gives ${this.deps.gate.taskLabel?.(handler.description.id) ?? "this"} only on ${need.label}, attested by an accepted identity provider.`,
      };
      // Only an invocation can be challenged and sent again (CORE-M-8).
      if (!shown && !canAskForAuthority) {
        const detail = `This needs ${need.label}, which the message does not show.`;
        this.gate.verdictEvent("authority", "fail", detail, {
          reason: "assurance-insufficient",
          rule,
          clause: "CORE-IN-8",
        });
        return this.refuseAuthority(rep, "assurance-insufficient", detail);
      }
      if (!shown) {
        this.gate.verdictEvent(
          "authority",
          "ask-more",
          `${this.name(rep.party)}'s mandate is signed with their own key, but this needs ${need.label}.`,
          { reason: "assurance-insufficient", rule, clause: "CORE-IN-8" },
        );
        return this.askUnlessRefused(conv, msg, rep, {
          outcome: "ask-more",
          reason: "assurance-insufficient",
          detail: `The request is held; the gate answers with a challenge that asks for ${need.label}.`,
          approval: { approval: need.level, label: need.label },
        });
      }
      this.rememberConfiguration(msg, rep.party);
      this.representedParty = rep.party;
      this.gate.verdictEvent(
        "authority",
        "pass",
        `${this.name(rep.party)} signed a statement that ${this.name(rep.actor)} acts for them, and approved it with ${need.label}, attested by ${this.name(shown.issuer)}.`,
        { rule, clause: "CORE-IN-8" },
      );
      return rep;
    }
    if (this.askDecider(rep, msg)) return rep;
    if (ok) this.rememberConfiguration(msg, rep.party);
    if (ok) this.representedParty = rep.party;
    this.authorityEvent(rep);
    return rep;
  }

  private askDecider(rep: RepresentationAssessment, msg: AnyMessage) {
    if (rep.reason === "approval-required" && rep.deciderRole) {
      // CORE-IN-22: a named role decides, so this is not a failure.
      const detail = `The authority register records another holder's objection. Decision required from role ${rep.deciderRole} for ${rep.operation}; message digest ${digestOf(msg)}.`;
      this.gate.verdictEvent("authority", "ask-principal", detail, {
        reason: rep.reason,
        clause: "CORE-IN-22",
      });
      // The hold ends the run: the checks after it wait for the answer (CORE-C-3a).
      this.endAsking({ outcome: "ask-principal", reason: rep.reason, detail });
      return { reason: rep.reason, detail };
    }
    return undefined;
  }

  private authorityEvent(rep: RepresentationAssessment): void {
    const failure = this.deps.mandateStatus && statusFailure(rep);
    if (failure) {
      this.notInForce(rep.party, failure);
      return;
    }
    const ok = rep.outcome === "accepted";
    this.gate.verdictEvent(
      "authority",
      ok ? "pass" : "fail",
      ok
        ? `${this.name(rep.party)} signed a statement that ${this.name(rep.actor)} acts for them in this operation.${
            this.freshStatus ? " A fresh signed answer says the mandate is still in force." : ""
          }`
        : `The sender has not shown that it acts for ${this.name(rep.party)} here.`,
      {
        ...(ok ? {} : { reason: rep.reason ?? "representation-invalid" }),
        rule: {
          id: rep.statement ?? rep.operation ?? "representation",
          text: `A representation statement signed with ${this.name(rep.party)}'s pinned key must name this agent, this operation and a current validity period.`,
        },
      },
    );
  }

  private refuseAuthority(
    { deciderRole: _role, ...rep }: RepresentationAssessment,
    reason: ReasonCode,
    detail: string,
  ): RepresentationAssessment {
    this.refuse(reason, detail);
    return { ...rep, outcome: "not-accepted", reason };
  }

  /**
   * Ask the sender for what the authority check needs, unless a check after it refuses the message
   * (CORE-C-3a). Those checks run on a copy: a message that is sent back has no effect.
   */
  private async askUnlessRefused(
    conv: ConversationState,
    msg: AnyMessage,
    rep: RepresentationAssessment,
    asked: AskedFor,
  ): Promise<RepresentationAssessment> {
    const later: (() => void)[] = [];
    const { gate, deps } = this.gate.lookAhead(later);
    const ahead: Admission = Object.create(this, {
      gate: { value: gate },
      deps: { value: deps },
      done: { value: new Set(this.done) },
      claimCache: { value: new Map(this.claimCache) },
      unusableEvidence: { value: new Set() },
    });
    const result = await ahead.complete(conv, msg);
    if (!result.ok && !result.askMore) {
      for (const effect of later) effect();
      Object.assign(this.deps.memory.refusals, deps.memory.refusals);
      this.outcome = "refuse";
      this.gate.releaseProofRequests(this.claimCache);
      this.refusal = { reason: result.reason, detail: result.detail };
      const { deciderRole: _role, ...refused } = rep;
      return { ...refused, outcome: "not-accepted", reason: result.reason };
    }
    this.endAsking(asked);
    return rep;
  }

  /** AU-7a: a withdrawal fails the check; no usable answer leaves it undecided. */
  private notInForce(party: Iri, reason: MandateStatusFailure): void {
    const unknown = reason === "lookup-failed";
    this.gate.verdictEvent(
      "authority",
      unknown ? "indeterminate" : "fail",
      unknown
        ? `No fresh signed answer says whether the mandate from ${this.name(party)} is still in force.`
        : reason === WITHDRAWN
          ? `The mandate ${this.name(party)} gave is no longer in force.`
          : `The mandate ${this.name(party)} gave does not cover the agent and the key that signed this message.`,
      { reason, rule: MANDATE_STATUS_RULE },
    );
  }

  /** For whom the sender takes this lasting action, when `mandate-signed` 0.2 applies. */
  private actsUnderMandate(conv: ConversationState, msg: AnyMessage): Iri | undefined {
    return this.deps.mandateStatus && LASTING_KINDS.has(msg.kind)
      ? (msg.from.onBehalfOf ?? conv.peer.party)
      : undefined;
  }

  /** A replacement must cover both the action and the agreement. Otherwise the record decides. */
  private async laterAuthority(
    conv: ConversationState,
    msg: AnyMessage,
    operation: OperationRef,
    party: Iri,
  ) {
    const { actor } = msg.from;
    if (!actor || (this.gate.principalOf(conv, msg.id) ?? party) !== party) return undefined;
    const evidence = msg.evidence ?? [];
    const items = evidence.filter((e) => e.role === "representation" && e.format === "jws-compact");
    const kid = this.signedBy?.kid;
    return this.gate.assessShown(
      items,
      {
        actor,
        party,
        operation: operation.id,
        conversation: conv.id,
        ...(conv.operation ? { within: conv.operation.id } : {}),
        ...(kid ? { actorKid: kid } : {}),
      },
      this.deps.record,
      false,
      (item, shown) => {
        this.representationIndex = evidence.indexOf(item);
        this.shownMandate = shown;
      },
    );
  }

  /**
   * The mandate a later message shows, when it passes the whole check for this message: its
   * operation, and the agreement's (AU-7, "Later messages"). Otherwise the earlier one decides.
   */
  private async replacementAuthority(
    conv: ConversationState,
    msg: AnyMessage,
    operation: OperationRef,
    purpose: Iri | undefined,
    before: Iri | number,
  ): Promise<RepresentationAssessment | undefined> {
    const evidence = msg.evidence ?? [];
    // The one accepted earlier, shown again, is checked as the earlier one. A new statement can
    // also carry the same mandate, and then nobody is asked about that mandate again.
    const earlier = this.deps.earlierRepresentation?.(conv, before)?.item.value;
    const known = mandateDigest(earlier && decodeJws(earlier).payload?.mandate);
    const others = evidence.filter((e) => e.role === "representation" && e.value !== earlier);
    if (!others.length) return undefined;
    const within = conv.operation?.id === operation.id ? undefined : conv.operation?.id;
    let index: number | undefined;
    let mandate: ShownMandate | undefined;
    const check = (id: Iri, items: readonly EvidenceItem[]) =>
      this.gate.evaluateRepresentation(
        conv,
        msg,
        id,
        this.signedBy?.kid,
        items,
        (at, shown) => {
          index = evidence.indexOf(items[at]!);
          mandate = shown;
        },
        false,
        purpose,
        within,
        known,
      );
    const assessment = await check(operation.id, others);
    const item = index === undefined ? undefined : evidence[index];
    if (assessment.outcome !== "accepted" || !item) return undefined;
    // A representation statement was checked for both operations at once.
    if (
      within &&
      item.format !== "jws-compact" &&
      (await check(within, [item])).outcome !== "accepted"
    )
      return undefined;
    this.representationIndex = index;
    this.shownMandate = mandate;
    this.freshStatus = mandate !== undefined;
    this.replacedRepresentation = true;
    return assessment;
  }

  private endAsking(asked: AskedFor): void {
    this.askedFor = asked;
    this.outcome = asked.outcome;
    // The message is not admitted, so nothing relied on its proofs and it can come again.
    this.gate.releaseProofRequests(this.claimCache);
    this.refusal = {
      reason: asked.reason,
      detail: asked.detail,
      ...(asked.outcome === "ask-more" && { askMore: true }),
    };
    this.gate.decisionEvent(asked.outcome, asked.detail, asked.reason);
  }

  /** A request for more is a final decision only when the sender can answer it. */

  /**
   * Run the remaining checks before the core sees the message, then decide. Returns a
   * refusal when a check fails (the runtime answers it the way the pilot does).
   */
  async complete(
    conv: ConversationState,
    msg: AnyMessage,
    historyEnd?: number,
    transaction?: RootAdmission,
  ) {
    if (!transaction) return this.evaluate(conv, msg, historyEnd);
    const { gate, deps } = this;
    const memory = deps.memory.copy();
    memory.receivingReceipt = transaction.receipt;
    this.deps = { ...deps, memory, rootQuestion: this.paths[0]!.question };
    this.gate = Object.create(gate, { deps: { value: this.deps } });
    try {
      return await this.evaluate(conv, msg, historyEnd, transaction);
    } finally {
      this.gate = gate;
      this.deps = deps;
    }
  }

  private async evaluate(
    conv: ConversationState,
    msg: AnyMessage,
    historyEnd?: number,
    transaction?: RootAdmission,
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        reason: ReasonCode;
        detail: string;
        askMore?: boolean;
        askPrincipal?: boolean;
        claim?: string;
        /** A lookup decided nothing, so the peer is told so rather than refused (CORE-E-9). */
        undecided?: true;
        /** What a statement of the claim it asks for left out, in this gate's own fixed words. */
        incomplete?: string;
      }
  > {
    // A run that has ended is not opened again, and only one that admitted lets the core see it.
    if (this.decided)
      return this.admitted
        ? { ok: true }
        : {
            ok: false,
            ...(this.refusal ?? { reason: "not-authorised", detail: "The message was refused." }),
          };
    await this.source(msg);
    if (this.sourceFailure) {
      this.refuse(this.sourceFailure.reason, this.sourceFailure.detail);
      return { ok: false, ...this.sourceFailure };
    }
    const claims = this.claims(msg);
    const noAuthorityCheck = !this.done.has("authority");
    if (noAuthorityCheck) {
      this.done.add("authority");
      const notice =
        msg.kind === "unsupported" ||
        msg.kind === "indeterminate" ||
        (msg.kind === "refuse" && msg.body.termsDigest === undefined);
      const { operation, purpose } = this.gate.representationScope(conv, msg);
      // A standalone invocation can receive its first reply without ever having
      // required a representation from the responder. An agreement or a previous
      // inbound request must not lose its authority requirement after restart.
      const standaloneReply =
        (msg.kind === "deliver" || msg.kind === "challenge") &&
        !conv.agreement &&
        !conv.history.some(
          (entry) =>
            entry.direction === "in" && ["invoke", "propose", "accept"].includes(entry.kind),
        );
      const noAction = notice && !claims.length && !msg.content?.length;
      const lasting = this.actsUnderMandate(conv, msg);
      const presentation =
        lasting && operation ? await this.laterAuthority(conv, msg, operation, lasting) : undefined;
      const shown = presentation?.outcome === "accepted" ? presentation : undefined;
      // A first reply has no earlier presentation. In 0.2 it still needs a status answer.
      if (lasting && !shown && (!operation || standaloneReply)) {
        const reason = (presentation && statusFailure(presentation)) ?? "lookup-failed";
        this.notInForce(lasting, reason);
        const detail =
          reason === WITHDRAWN
            ? "the mandate is no longer in force"
            : "the mandate status could not be checked";
        this.refuse(reason, detail);
        return {
          ok: false,
          reason,
          detail,
          ...(reason === "lookup-failed" && { undecided: true }),
        };
      }
      const party = msg.from.onBehalfOf;
      const direct = party && party === (this.signedBy?.party ?? this.signedBy?.subject);
      const first =
        standaloneReply || ((msg.kind === "invoke" || msg.kind === "propose") && !conv.agreement);
      const required =
        operation &&
        (this.deps.requiresRepresentation?.(operation) !== false ||
          (conv.operation && this.deps.requiresRepresentation?.(conv.operation)));
      const needsAuthority =
        !noAction &&
        !shown &&
        (lasting ||
          (party &&
            (!direct ||
              (first
                ? msg.evidence?.some((e) => e.role === "representation")
                : msg.kind !== "describe" && msg.kind !== "description" && required))));
      // A lasting action was tried above. Any other later message can show a new mandate too.
      const replacement =
        needsAuthority && operation && !first && !lasting
          ? await this.replacementAuthority(conv, msg, operation, purpose, historyEnd ?? msg.id)
          : undefined;
      const earlier =
        needsAuthority && operation && !replacement
          ? first
            ? await this.gate.evaluateRepresentation(
                conv,
                msg,
                operation.id,
                this.signedBy?.kid,
                msg.evidence ?? [],
                (index, shown) => {
                  this.representationIndex = index;
                  this.freshStatus = shown !== undefined;
                },
                false,
                purpose,
              )
            : await this.gate.recheckRepresentation(
                conv,
                msg,
                { operation, purpose, historyEnd },
                this.signedBy?.kid,
                (shown) => {
                  this.shownMandate = shown;
                },
              )
          : undefined;
      if (needsAuthority && !operation) {
        const detail = "The sender has not shown authority for this message.";
        this.gate.verdictEvent("authority", "fail", detail, { reason: "representation-missing" });
        this.refuse("representation-missing", detail);
        return { ok: false, reason: "representation-missing", detail };
      }
      if (earlier && earlier.outcome !== "accepted") {
        const hold = this.askDecider(earlier, msg);
        if (hold) return { ok: false, ...hold, askPrincipal: true };
        this.authorityEvent(earlier);
        const reason = earlier.reason ?? "representation-invalid";
        const detail = "The sender's representation does not cover this message now.";
        this.refuse(reason, detail);
        return {
          ok: false,
          reason,
          detail,
          ...(earlier.outcome === "unresolved" && { undecided: true }),
        };
      }
      const accepted = shown ?? earlier;
      if (replacement) {
        this.representedParty = replacement.party;
        this.authorityEvent(replacement);
      } else if (accepted?.outcome === "accepted" && lasting) {
        this.representedParty = accepted.party;
        this.gate.verdictEvent(
          "authority",
          "pass",
          `A fresh signed answer says the mandate ${this.name(accepted.party)} gave, shown ${shown ? "with this message" : "earlier"}, is still in force.`,
          { rule: MANDATE_STATUS_RULE },
        );
      } else if (earlier && first) {
        this.representedParty = earlier.party;
        this.authorityEvent(earlier);
      } else if (earlier?.outcome === "accepted") {
        this.representedParty = earlier.party;
        this.gate.verdictEvent(
          "authority",
          "pass",
          `Settled when this conversation opened: ${this.name(earlier.party)}'s signed representation statement still covers it.`,
          {
            reason: "established-earlier",
            rule: {
              id: earlier.statement ?? earlier.operation ?? "representation",
              text: "The representation accepted earlier in this conversation, still valid.",
            },
          },
        );
      } else if (!noAction && direct) {
        this.representedParty = party;
        this.gate.verdictEvent(
          "authority",
          "pass",
          "The signing key is trusted for the named party.",
          { clause: "CORE-IN-7" },
        );
      } else if (!msg.from.actor) {
        // CORE-IN-9: a public read is made on no one's behalf.
        this.gate.verdictEvent(
          "authority",
          "not-applicable",
          "This request is made on no one's behalf: a public read, with no identifier for the asker.",
          { reason: NOT_APPLICABLE.noPrincipal, clause: "CORE-IN-9" },
        );
      } else {
        this.gate.verdictEvent(
          "authority",
          "not-applicable",
          "This message asks for nothing, so there is no authority to check.",
          {
            reason: NOT_APPLICABLE.noAction,
            ...(noAction && {
              rule: {
                id: "CORE-IN-9",
                text: "A notice that only ends an exchange needs no authority.",
              },
            }),
          },
        );
      }
    }
    this.useAt ??= this.deps.now();
    const at = this.useAt;
    const need = {
      ...this.need(conv, msg),
      authenticatedSender:
        this.establishedParty(msg) ?? this.signedBy?.party ?? this.signedBy?.subject,
      at,
      deferContentScope: true as const,
    };
    const terms = this.messageTerms(conv, msg, claims.length > 0, at);
    if (terms.verdict === "fail") {
      const detail = terms.detail ?? "no agreement covers this exchange";
      this.refuse(terms.reason, detail);
      return { ok: false, reason: terms.reason, detail };
    }
    this.done.add("terms");
    this.done.add("fitness");
    const operation =
      msg.kind === "invoke" || msg.kind === "deliver" ? msg.body.operation.id : undefined;
    const required = [
      ...new Set(
        this.deps.gate.actionClaims
          ?.filter((rule) => rule.action === operation)
          .flatMap((rule) => rule.claims) ?? [],
      ),
    ];
    const unreadable = new Set<string>();
    const refusedByTerms = (missing: readonly string[]) =>
      unreadable.size > 0 && missing.every((kind) => unreadable.has(kind));
    if (claims.length === 0 && required.length === 0) {
      this.gate.verdictEvent(
        "fitness",
        "not-applicable",
        "The message carries no claims whose quality matters.",
        { reason: NOT_APPLICABLE.noClaims },
      );
    } else {
      const admitted: Claim[] = [];
      const termsOk = new Map<string, boolean>();
      const passed = claims.filter((item) => this.claimCache.get(item.value)?.verdict === "pass");
      for (const item of passed)
        await this.gate.claimChecks(
          this.about,
          item,
          msg.from.onBehalfOf,
          this.pointers.has(item.value)
            ? { ...need, copyDeleteBy: this.pointers.get(item.value)!.copy.deleteBy }
            : need,
          "terms",
          this.claimCache,
          termsOk,
        );
      for (const item of passed) {
        if (this.pointers.has(item.value) && termsOk.get(item.value) !== true) {
          const claim = this.claimCache.get(item.value)?.claim;
          const reason =
            profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2" && claim
              ? ((this.deps.memory.refusals[`statement:${claim.id ?? digestOf(claim)}`] as
                  | ReasonCode
                  | undefined) ?? "terms-not-acceptable")
              : "terms-not-acceptable";
          const detail = "The reference carries supplier terms the receiver cannot accept.";
          this.refuse(reason, detail);
          return { ok: false, reason, detail };
        }
        const c = this.claimCache.get(item.value)?.claim;
        const reason = c && this.deps.memory.refusals[`statement:${c.id ?? digestOf(c)}`];
        // These terms refuse the message, but another needed kind that is not covered is asked
        // for first (section 5.2, UC-4b).
        if (c && termsOk.get(item.value) !== true && reason === "unsupported-term") {
          if (!required.length) return this.refuseUnreadableTerms();
          unreadable.add(c.claimType);
        }
      }
      const candidates: CorroborationCandidate[] = [];
      for (const item of passed) {
        if (termsOk.get(item.value) !== true || this.pointers.has(item.value)) continue;
        const candidate = await this.gate.corroborationCandidate(
          this.claimCache.get(item.value),
          need.carriedBy,
          at,
        );
        if (candidate) candidates.push(candidate);
      }
      for (const item of passed) {
        if (this.pointers.has(item.value)) {
          this.gate.verdictEvent(
            "fitness",
            "not-applicable",
            "The statement’s fitness will be checked after the read.",
            {
              reason: NOT_APPLICABLE.noClaims,
            },
          );
          continue;
        }
        const r = this.claimCache.get(item.value);
        const ok = await this.gate.claimChecks(
          this.about,
          item,
          msg.from.onBehalfOf,
          need,
          "fitness",
          this.claimCache,
          termsOk,
          candidates,
        );
        if (!ok) this.claimsAdmitted = false;
        else {
          const claim = this.claimCache.get(item.value)?.claim ?? r?.claim;
          if (claim) admitted.push(claim);
        }
      }
      this.admittedClaims = admitted;
    }
    const freshClaims = new Set(this.admittedClaims);
    const fresh = new Set(this.admittedClaims.map((claim) => claim.id ?? digestOf(claim)));
    this.restrictCarriedClaims(msg, need, freshClaims);
    // Operation support remains admitted when claim coverage needs more evidence.
    // Other message paths keep their existing runtime admission boundary.
    const task = this.deps.gate.taskId ?? conv.id;
    const subject = this.operationSubject(msg, required, task);
    await this.askAboutSavedFacts(required, task, subject, need);
    const waiting = (kind: string) =>
      this.gate.roots &&
      this.savedFacts(task, subject, need).some(
        ({ fact, use }) => fact.claimType === kind && !use.usable && use.refusal?.later,
      );
    if (required.length > 0)
      for (const c of this.admittedClaims) {
        const fact = this.deps.memory.facts.get(c.id ?? digestOf(c));
        if (fact)
          this.deps.memory.enter(isSubjectQueryAnswer(c) ? conv.id : task, {
            ...fact,
            kind: "statement",
            accepted: true,
            digest: digestOf(c),
          });
      }
    // The negotiated evidence disclosure has a mandate target distinct from the
    // wire operation. Its rule requests replacement evidence on a curable failure.
    const evidenceRequest =
      msg.kind === "deliver" &&
      conv.phase === "agreed" &&
      msg.body.basis.kind === "agreement" &&
      msg.body.ref === (conv.agreement ?? msg.body.basis.agreement)
        ? this.deps.agreementTerms(conv.id)?.evidenceRequest
        : undefined;
    const letterFor = (kind: string) =>
      this.admittedClaims.find(
        (claim) =>
          claim.claimType === "unstructured-content" &&
          this.deps.gate.claimSources?.[kind]?.includes(claim.issuer),
      );
    const disclosure = `${AWP}op/evidence-disclosure`;
    const agreementDisclosure = (claimType: string) =>
      Array.isArray(evidenceRequest) &&
      evidenceRequest.some(
        (entry) =>
          (entry as JsonObject | null)?.claimType === claimType &&
          (entry as JsonObject | null)?.optional !== true,
      );
    // "Curability comes first": one needed kind that no statement could cover decides. The
    // operation needs its kinds whether or not they arrived. An agreed disclosure, or a kind
    // already covered by earlier evidence, counts once a statement of it arrives and fails.
    const hopeless: string[] = [];
    for (const kind of required) {
      // A kind that a statement in this message covers could be covered.
      if (subject && this.admittedClaims.some((c) => c.claimType === kind && c.subject === subject))
        continue;
      // A saved statement covers it when its issuer can be looked up again.
      if (waiting(kind)) continue;
      if (!(await this.gate.curable(kind, subject, need.purpose))) hopeless.push(kind);
    }
    let failedHopeless: Claim | undefined;
    for (const { claim } of this.claimCache.values())
      if (
        !failedHopeless &&
        claim &&
        !freshClaims.has(claim) &&
        (required.includes(claim.claimType) ||
          (agreementDisclosure(claim.claimType) && this.gate.needs(disclosure, claim.claimType))) &&
        !(await this.gate.curable(claim.claimType, claim.subject, need.purpose))
      )
        failedHopeless = claim;
    if (hopeless.length || failedHopeless) {
      const { missing, blocked, refused } = this.missingClaims(hopeless, task, subject, need);
      const kind = missing[0] ?? failedHopeless?.claimType;
      if (kind) {
        const failed = [...this.claimCache.values()].find(
          (r) => r.claim?.claimType === kind && !freshClaims.has(r.claim),
        )?.claim;
        const reason = ((failed &&
          this.deps.memory.refusals[`statement:${failed.id ?? digestOf(failed)}`]) ??
          refused.get(kind)?.reason ??
          (blocked.has(kind)
            ? "source-not-authoritative"
            : letterFor(kind)
              ? "structured-form-required"
              : "evidence-missing")) as ReasonCode;
        const block = blocked.get(kind)?.detail;
        const detail = `No statement of the kind ${kind} would be accepted here, so the request cannot go ahead.${block ? ` ${block}` : ""}`;
        this.gate.verdictEvent("fitness", "fail", detail, {
          reason,
          refs: this.coverageRefs(missing.length ? missing : [kind]),
          rule: {
            id: "CORE-IN-20",
            text: "Ask for more only when the sender could supply a statement that passes.",
          },
        });
        this.refuse(reason, detail);
        return { ok: false, reason, detail };
      }
    }
    const askMore = (
      reason: ReasonCode,
      detail: string,
      extra?: { claim: string; incomplete?: string },
    ) => {
      if (
        !challengeTarget(conv, msg) &&
        !(msg.kind === "accept" && this.deps.canChallengeAcceptance?.(msg))
      ) {
        this.refuse(reason, detail);
        return { ok: false as const, reason, detail };
      }
      const decide = () => this.gate.decisionEvent("ask-more", detail, reason);
      const unanswered = this.answerEnded();
      if (unanswered) return unanswered;
      if (transaction && this.admittedClaims.length) {
        const failure = this.commitRootEvidence(transaction, decide, true);
        if (failure) return failure;
        for (const c of this.admittedClaims) this.gate.storeEvent(c);
      } else {
        this.outcome = "ask-more";
        decide();
      }
      return { ok: false as const, reason, detail, askMore: true, ...extra };
    };
    for (const r of this.claimCache.values()) {
      if (!r.claim || freshClaims.has(r.claim)) continue;
      const claimType = r.claim.claimType;
      const agreed = agreementDisclosure(claimType);
      const reason = this.deps.memory.refusals[`statement:${r.claim.id ?? digestOf(r.claim)}`];
      let detail =
        reason &&
        ((await this.gate.requiredFailure(r.claim, reason, operation, need.purpose)) ??
          (agreed
            ? await this.gate.requiredFailure(r.claim, reason, disclosure, need.purpose)
            : undefined));
      if (detail) {
        // A failed kind keeps its CORE-IN-20 reason, while the same challenge also
        // names every other uncovered kind rather than concealing omissions.
        const { missing, blocked } = this.missingClaims(required, task, subject, need);
        if (refusedByTerms(missing)) {
          if (missing.length) break;
          // Everything is covered. A failure that a new statement cures still comes first.
          if (reason === "unsupported-term") continue;
        }
        const other = missing.filter((kind) => kind !== claimType);
        if (other.length || unreadable.size) {
          for (const kind of other) detail += ` ${this.coverageRequest(kind, blocked.get(kind))}`;
          this.gate.verdictEvent("fitness", "ask-more", detail, {
            reason,
            refs: this.coverageRefs(missing),
            rule: {
              id: "CORE-IN-21",
              text: "Name every uncovered kind, preserving a present statement's more specific failure.",
            },
          });
        }
        return askMore(
          reason as ReasonCode,
          detail,
          agreed && other.length === 0
            ? { claim: claimType, incomplete: this.gate.missingQualifier(r.claim, reason ?? "") }
            : undefined,
        );
      }
    }
    const conflict = this.gate.resolvePrecedence(need.purpose, task, fresh, at, need.retentionDays);
    if (conflict && !unreadable.size) {
      return askMore("completeness-not-established", conflict);
    }
    this.restrictCarriedClaims(msg, need, freshClaims);
    if (required.length > 0) {
      const { missing, blocked, refused } = this.missingClaims(required, task, subject, need);
      if (refusedByTerms(missing)) return this.refuseUnreadableTerms();
      const decision = actionRefusal([...refused.values()]);
      // Whether these are covered isn't known, so a new statement isn't asked for (TA-9).
      if (decision?.later) {
        const { reason, path } = decision;
        const detail = "The issuer of a saved statement could not be looked up again.";
        this.refuse(reason, detail, path && rootTrace(path).resolution);
        return { ok: false, reason, detail };
      }
      const content = new Map(
        missing.flatMap((kind) => {
          const letter = letterFor(kind);
          return letter ? [[kind, letter] as const] : [];
        }),
      );
      const reason =
        decision?.reason ??
        (missing.some((kind) => blocked.has(kind))
          ? "source-not-authoritative"
          : content.size
            ? "structured-form-required"
            : "evidence-missing");
      const detail = missing
        .map((kind) => {
          const block = blocked.get(kind);
          const letter = content.get(kind);
          return letter && !block
            ? `Ask ${letter.issuer} for structured evidence. ${claimRequest(this.deps.gate, kind, [letter.issuer])}`
            : this.coverageRequest(kind, block);
        })
        .join(" ");
      const refs = this.coverageRefs([
        ...missing,
        ...new Set([...content.values()].map((claim) => claim.id ?? digestOf(claim))),
      ]);
      this.gate.verdictEvent(
        "fitness",
        missing.length ? "ask-more" : "pass",
        missing.length
          ? detail
          : "Every kind of claim required by this operation is covered by admitted, fit evidence.",
        {
          reason: missing.length ? reason : "fit-for-use",
          rule: {
            id: "CORE-IN-21",
            text: "Each required claim kind must be covered for the same task and subject.",
          },
          refs,
        },
      );
      if (missing.length) {
        if (!transaction) for (const c of this.admittedClaims) this.gate.storeEvent(c);
        return askMore(reason, detail);
      }
    }
    for (const item of this.claims(msg)) {
      const checked = this.claimCache.get(item.value);
      if (checked?.claim?.claimType !== "payment-receipt") continue;
      const id = checked.claim.id ?? digestOf(checked.claim);
      if (!this.admittedClaims.some((claim) => (claim.id ?? digestOf(claim)) === id)) {
        const reason = (this.deps.memory.refusals[`statement:${id}`] ??
          checked.reason ??
          "source-not-authoritative") as ReasonCode;
        this.refuse(
          reason,
          "A payment receipt must pass every ordinary statement admission check.",
        );
        return { ok: false, reason, detail: "The provider receipt failed ordinary admission." };
      }
    }
    if (
      this.deps.settlement &&
      this.deps.settlement.id !== "rdf-order" &&
      msg.kind === "invoke" &&
      msg.body.operation.id === "urn:op:payment"
    ) {
      try {
        const facts = this.deps.settlement.lift(readCarried(msg.body.input, this.deps.settlement));
        if (facts.payer !== msg.from.onBehalfOf) throw new Error("payer-mismatch");
      } catch {
        this.refuse("evidence-invalid", "The carried native payment order failed admission.");
        return {
          ok: false,
          reason: "evidence-invalid",
          detail: "The carried native payment order failed admission.",
        };
      }
    }
    if (this.deps.settlement && this.deps.settlement.id !== "rdf-order")
      for (const claim of this.admittedClaims.filter((c) => c.claimType === "invoice")) {
        try {
          this.deps.settlement.lift(readCarried(claim.payment, this.deps.settlement));
        } catch {
          this.refuse("evidence-invalid", "The carried protocol invoice failed admission.");
          return {
            ok: false,
            reason: "evidence-invalid",
            detail: "The carried protocol invoice failed admission.",
          };
        }
      }
    for (const claim of this.admittedClaims.filter((c) => c.claimType === "payment-receipt")) {
      let receipt: PaymentFacts | undefined;
      try {
        receipt =
          this.deps.settlement && this.deps.settlement.id !== "rdf-order"
            ? this.deps.settlement.lift(readCarried(claim.payment, this.deps.settlement))
            : liftPaymentObjects(await readPaymentObjects(claim.payment));
      } catch {
        if (this.deps.settlement && this.deps.settlement.id !== "rdf-order") {
          this.refuse("evidence-invalid", "The carried protocol receipt failed admission.");
          return {
            ok: false,
            reason: "evidence-invalid",
            detail: "The carried protocol receipt failed admission.",
          };
        }
        /* Fail closed below. */
      }
      const sent = receipt && this.deps.receiptOrder?.(receipt);
      const result =
        receipt && sent && receipt.provider === claim.issuer
          ? checkReceipt(receipt, sent.order, sent.provider)
          : undefined;
      const ok = result?.ok === true;
      this.gate.emit({
        part: "inbound-gate",
        kind: "check",
        check: "receipt",
        verdict: ok ? "pass" : "fail",
        reason: ok ? "evidence-complete" : "receipt-mismatch",
        caption:
          result?.verdicts[0]?.fact ??
          "The provider receipt does not match a recorded payment order.",
        ...(receipt
          ? {
              settlement:
                this.deps.settlement?.trace && this.deps.settlement.id !== "rdf-order"
                  ? await this.deps.settlement.trace(
                      readCarried(claim.payment, this.deps.settlement),
                    )
                  : await paymentTrace(receipt),
            }
          : {}),
        ...checkRefs(this.deps.gate, "receipt"),
      });
      if (!ok) {
        this.refuse("receipt-mismatch", "The provider receipt differs from the recorded order.");
        return {
          ok: false,
          reason: "receipt-mismatch",
          detail: "The receipt does not match the order.",
        };
      }
      if (receipt) this.deps.recordReceipt?.(receipt, claim.payment);
    }
    if (
      !transaction &&
      noAuthorityCheck &&
      (!msg.from.onBehalfOf || msg.from.onBehalfOf === this.signedBy?.party)
    )
      this.rememberConfiguration(msg);
    if (this.shownMandate) this.deps.mandateStatus?.keep(conv.id, this.shownMandate);
    this.peerContent = this.gate.peerContent(this.admittedClaims, msg.from.onBehalfOf, need);
    const decide = () =>
      this.gate.decisionEvent(
        "admit",
        this.claimsAdmitted
          ? "The message is admitted and passed to the core, labelled with its sources, terms and quality."
          : "The message is admitted; statements that did not pass are labelled as not admitted.",
        undefined,
        this.subject,
        digestOf(msg),
        this.gate.admissionObservation(this.admittedClaims),
      );
    if (transaction) {
      for (const entry of this.peerContent) this.gate.admitPeerContent(entry);
      this.deps.memory.rememberIdentifiers(msg.conversation, msg);
      const failure = this.commitRootEvidence(transaction, decide, false);
      if (failure) return failure;
    } else {
      this.outcome = "admit";
      decide();
    }
    for (const c of this.admittedClaims)
      this.gate.storeEvent(
        c,
        this.deps.gate.tellPrincipal?.(c as unknown as Record<string, unknown>),
      );
    return { ok: true };
  }

  /** A question about this message, and the answer that it rests on, must still hold. */
  private answerEnded() {
    const reason = this.questionEnded?.();
    if (!reason) return undefined;
    const detail = "The principal's question or answer about this message ended first.";
    this.refuse(reason, detail);
    return { ok: false as const, reason, detail };
  }

  /** One last check for either a complete admission or the statements that passed on their own. */
  private commitRootEvidence(transaction: RootAdmission, decide: () => void, askMore: boolean) {
    const credentials = new Set(
      [...this.claimCache].flatMap(([value, { claim }]) =>
        claim &&
        this.admittedClaims.includes(claim) &&
        !this.unusableEvidence.has(value) &&
        this.deps.memory.facts.get(claim.id ?? digestOf(claim))?.digest === digestOf(claim)
          ? [credentialDigest(value)]
          : [],
      ),
    );
    const commit = transaction.stage(this.deps.memory, credentials, askMore);
    const paths = askMore
      ? this.paths.filter(
          (path) =>
            path === this.paths[0] ||
            [...this.claimCache].some(
              ([value, assessed]) =>
                assessed.rootAnswer === path && credentials.has(credentialDigest(value)),
            ),
        )
      : this.paths;
    const admission = this.gate.roots!.admission(
      askMore ? paths : [...paths, ...[...this.reliedOn].map(this.standIn)],
      !askMore,
    );
    const unanswered = this.answerEnded();
    if (unanswered) return unanswered;
    const expired =
      !askMore &&
      (this.mandateProofs?.current() ??
        (this.savedMandate && proofExpired(this.deps.now(), this.savedMandate)
          ? "representation-expired"
          : undefined));
    if (expired) {
      const detail = "The mandate changed before admission.";
      this.refuse(expired, detail);
      return { ok: false as const, reason: expired, detail };
    }
    if ("failure" in admission) {
      const { result } = admission.failure;
      const reason = result.reason ?? "lookup-failed";
      const detail = "The trust path changed before admission.";
      // The final veto closes this run. A source check here would go back past fitness.
      this.refuse(reason, detail, rootTrace(result).resolution);
      return { ok: false as const, reason, detail };
    }
    commit(decide, admission.continuity);
    this.admittedCredentials = credentials;
    this.outcome = askMore ? "ask-more" : "admit";
    return undefined;
  }

  /** The receiver cannot keep terms that it cannot read (UC-4b). */
  private refuseUnreadableTerms() {
    const reason = "unsupported-term";
    const detail = "An attached term has no supported rule.";
    this.refuse(reason, detail);
    return { ok: false as const, reason, detail } as const;
  }

  /** Terms at message level: the agreement it comes under, if any. */
  private messageTerms(
    conv: ConversationState,
    msg: AnyMessage,
    hasClaims: boolean,
    at: string,
  ):
    | { verdict: "pass" | "not-applicable" }
    | { verdict: "fail"; reason: ReasonCode; detail?: string } {
    const body = msg.body as unknown as JsonObject;
    if (carriesDeletableItem(msg, activeConfiguration(this.deps.gate))) {
      const detail = "The proof of an agreement cannot carry a statement due for deletion.";
      this.gate.verdictEvent("terms", "fail", detail, { reason: "terms-not-acceptable" });
      return { verdict: "fail", reason: "terms-not-acceptable", detail };
    }
    const basis = body.basis as JsonObject | undefined;
    if (
      basis?.kind === "agreement" &&
      basis.agreement !== (conv.agreementDigest ?? conv.agreement)
    ) {
      this.gate.verdictEvent("terms", "fail", "No agreement covers this exchange.", {
        reason: "no-agreement",
      });
      return { verdict: "fail", reason: "no-agreement" };
    }
    if (
      msg.kind === "propose" &&
      msg.body.terms.duties !== undefined &&
      !dutyRuleSchema.array().safeParse(msg.body.terms.duties).success
    ) {
      this.gate.verdictEvent(
        "terms",
        "indeterminate",
        "The proposed agreement contains unsupported duties.",
        { reason: "unsupported-term" },
      );
      return { verdict: "fail", reason: "unsupported-term" };
    }
    const offered = msg.kind === "invoke" ? msg.body.input.terms : undefined;
    if (offered !== undefined) {
      const configuration = activeConfiguration(this.deps.gate);
      const current = profileVersion(configuration, "usage-control") === "0.2";
      const evaluated = evaluateItemTerms(
        offered as unknown as ItemTerms,
        {
          admittedAt: at,
          name: this.deps.gate.name,
          agent: this.deps.identity.actor,
          party: this.deps.identity.party,
          action: "use",
          target: current ? msg.id : "",
          purpose: msg.kind === "invoke" ? msg.body.purpose : undefined,
          retentionDays: current ? this.need(conv, msg).retentionDays : undefined,
          at,
        },
        undefined,
        configuration,
      );
      // A legacy offer can omit a permission for this use. A matching prohibition
      // or an undecided policy still stops the request with the evaluator's reason.
      if (
        evaluated.verdict === "indeterminate" ||
        evaluated.reason === "prohibited" ||
        (current && evaluated.verdict === "fail")
      ) {
        const reason = (evaluated.reason ?? "terms-not-acceptable") as ReasonCode;
        this.gate.verdictEvent("terms", evaluated.verdict, evaluated.text, {
          reason,
          rule: {
            id: evaluated.rule ?? (offered as unknown as ItemTerms)?.policy?.id ?? "CORE-IN-10",
            text: evaluated.text,
          },
        });
        return { verdict: "fail", reason, detail: evaluated.text };
      }
      const acceptable =
        !this.deps.gate.termsAcceptance ||
        acceptsOfferedTerms(
          offered as unknown as ItemTerms,
          this.deps.gate.termsAcceptance.purposes,
          configuration,
        );
      this.gate.verdictEvent(
        "terms",
        acceptable ? "pass" : "fail",
        acceptable
          ? "The principal accepts the uses in the request's terms."
          : "The request's terms allow uses the principal does not accept.",
        {
          reason: acceptable ? "terms-acceptable" : "terms-not-acceptable",
        },
      );
      if (!acceptable)
        return {
          verdict: "fail",
          ...(current && {
            detail: "The request's terms allow uses the principal does not accept.",
          }),
          reason: "terms-not-acceptable",
        };
      if (!hasClaims) return { verdict: "pass" };
    }
    if (hasClaims) return { verdict: "pass" }; // per-claim terms events follow
    if (
      conv.agreement &&
      (msg.kind === "deliver" || msg.kind === "receipt" || msg.kind === "invoke")
    ) {
      this.gate.verdictEvent(
        "terms",
        "pass",
        "This comes under the agreement both sides signed; its terms bind what is sent.",
        {
          rule: {
            id: conv.agreement,
            text: "Signed offer and acceptance of the exact terms (by digest).",
          },
        },
      );
      return { verdict: "pass" };
    }
    // OPEN-DESIGN: negotiation messages carry offered terms, not data under terms.
    this.gate.verdictEvent(
      "terms",
      "not-applicable",
      "The message carries no data that needs terms.",
      {
        reason: NOT_APPLICABLE.noData,
      },
    );
    return { verdict: "not-applicable" };
  }

  /** Refuse (if not yet decided), with the pilot's reason code. */
  refuse(reason: string, detail?: string, resolution?: TraceEventInput["resolution"]): void {
    if (this.decided) return;
    this.outcome = "refuse";
    this.gate.releaseProofRequests(this.claimCache);
    this.refusal = { reason: reason as ReasonCode, detail: detail ?? reason };
    this.gate.decisionEvent(
      "refuse",
      `The message is refused (${reason}${detail ? `: ${detail}` : ""}); the core never sees it.`,
      reason,
      this.subject,
      undefined,
      undefined,
      undefined,
      resolution,
    );
  }
}
