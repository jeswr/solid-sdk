// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29o)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 8)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-40)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-34b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-d)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35e)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38h)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38i)
// AUTHORED-BY Claude Opus 5.6

/**
 * The pilot agent runtime: one deterministic engine shared by every scenario.
 *
 * Inbound pipeline (each step has an explicit outcome and a ledger record):
 *   bounds → integrity + pinned-key attribution → schema → sender/key binding →
 *   configuration/alg match → audience → time window → replay → profile/configuration
 *   acceptance → conversation state machine → operation + terms validation →
 *   representation assessment → domain handler (proposer) → owner-mandate authorisation
 *   (executor) → effects (write-ahead, idempotent, reconcilable) → signed outbound.
 *
 * Integrity success, representation acceptance, source authority and authorisation are
 * four different records; none implies another.
 */

import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import { couldApply } from "@jeswr/solid-odrl";
import type { JWK } from "jose";
import { emailEnvelopeSchema, emailPinSchema } from "../bindings/email.js";
import { isAgentDescriptionAddress } from "../bindings/email-mime.js";
import {
  canonicalJson,
  derivedUrn,
  digestBytes,
  digestContent,
  digestOf,
  isIri,
  newUrn,
} from "../core/canonical.js";
import {
  type ChallengedRequest,
  type ConversationEvent,
  type ConversationState,
  challengeState,
  challengeTarget,
  isTerminal,
  openConversation,
  transition,
} from "../core/conversation.js";
import {
  MAX_DUPLICATE_MESSAGES,
  MAX_SENDER_BUCKETS,
  MAX_UNATTRIBUTED_MESSAGES,
  type PilotLimits,
  resolveLimits,
  withinWindow,
} from "../core/limits.js";
import { minorUnits } from "../core/money.js";
import {
  instantAtOrBefore,
  instantBefore,
  instantClockTick,
  instantNanoseconds,
  isIsoInstant,
  secondsToNanoseconds,
  validateMessage,
} from "../core/schema.js";
import type {
  ActionIntent,
  Agreement,
  AnyMessage,
  AuthorisationDecision,
  BodyByKind,
  ContentPart,
  EvidenceItem,
  Iri,
  Json,
  JsonObject,
  Message,
  MessageKind,
  OperationRef,
  ReasonCode,
  RepresentationAssessment,
  VerificationResult,
} from "../core/types.js";
import { contextReasonOf, REASON_CODES } from "../core/types.js";
import { SPARQ_ZK_QUERY } from "../derive/adapters/sparq-zk-query.js";
import { resultSupportsSubject, SPARQ_ZK_RESULT } from "../derive/adapters/sparq-zk-result.js";
import { evaluateRule, isBooleanRule, queryFor } from "../derive/rules.js";
import { contributorUpperBound, proofRequestPolicy } from "../derive/verification.js";
import type {
  DerivedRequest,
  FixedJointSession,
  ProofBinds,
  StoredDerivedRequest,
} from "../derive/verifiers.js";
import {
  PAYMENT_INSTRUCTION_ADAPTER,
  VALUATION_OP,
  valuationFeeInput,
} from "../domains/mortgage.js";
import {
  CALENDAR_ADAPTER,
  calendarHoldInput,
  meetingTermsSchema,
  PAYMENT_OP,
  SCHEDULE_OP,
} from "../domains/scheduling.js";
import { checkApprovalRelease } from "../gates/approval-release.js";
import {
  type ApprovalsRule,
  assessApprovalsForDigest,
  assessOrganisationApprovals,
  ORGANISATION_APPROVAL_TYP,
  type OrganisationApproval,
  organisationApprovalSchema,
} from "../gates/approvals.js";
import {
  type AdmittedFact,
  activeConfiguration,
  alternativeInstalled,
  CHECK_CLAUSE,
  type ContextItem,
  contentScopesOf,
  defaultName,
  factProvenance,
  type GateContext,
  GateMemory,
  PASS_CODE,
  resolutionTrace,
  SPEC_CLAUSE,
  scopesForPurpose,
} from "../gates/common.js";
import {
  type Admission,
  claimSchema,
  INBOUND_RATE_REFUSAL,
  InboundGate,
  type IntegrityResult,
  type PeerContent,
} from "../gates/inbound.js";
import {
  declaredPurpose,
  OutboundGate,
  type ProposalOrigin,
  RecordRecovered,
  type Release,
  type ReleaseRefusal,
  releasePurpose,
} from "../gates/outbound.js";
import { paymentDigest, sameAmount } from "../gates/payment.js";
import {
  agreementAllowsPurpose,
  deletionDuties,
  distinctSubjects,
  evaluateDerivationTerms,
  evaluateItemTerms,
  fitnessOf,
  instantOf,
  termsForForwarding,
} from "../gates/quality.js";
import { endingProblem, endsRun, type GuardedVerdict, guardedCheck } from "../gates/ruled-out.js";
import { type AccessPointer, isAccessPointer } from "../mechanisms/access-pointer.js";
import { RecordedAgreements } from "../mechanisms/agreement-state.js";
import {
  DATASET_QUERY_OPERATION,
  DATASET_QUERY_TYP,
  datasetRequestSchema,
  presentedSubjectGrant,
} from "../mechanisms/dataset-query.js";
import {
  anchorReceiptSchema,
  forumAnswerSchema,
  forumClaimSchema,
  RECORD_LIMITS,
  RECORD_PROOF_GRANT_TYP,
  rangeEntrySchema,
  recordProofGrantSchema,
  recordRequestSchema,
  recordSegmentSchema,
  verifiedWitnessReceipt,
} from "../mechanisms/forum.js";
import { readImplementationRecord } from "../mechanisms/implementation-record.js";
import { jointPayloadSchema } from "../mechanisms/joint.js";
import {
  attestedQuality,
  JOINT_INPUT_ATTESTATION,
  type JointQuestion,
  jointInputFailure,
  jointMethodOrder,
  jointPolicy,
  jointQuestionSchema,
  type UnsignedJointAttestation,
} from "../mechanisms/joint-attestation.js";
import { jointLogView } from "../mechanisms/joint-privacy.js";
import {
  checkPinnedRecord,
  generateSigningKey,
  type KeyAlg,
  type SigningKey,
  signCompact,
  verifyCompact,
} from "../mechanisms/jws.js";
import {
  actionDigest,
  CURRENT_MANDATE_KEY,
  currentSavedMandate,
  evaluateIntent,
  type LoadedMandate,
  loadMandate,
  type MandateRule,
  type MatchedMandatePermission,
  mandateWindowFailure,
  NO_MANDATE_GRANT,
  type OwnerMandate,
  savedVersionFailure,
  statusMandateSchema,
  verifyApproval,
} from "../mechanisms/mandate.js";
import { LASTING_KINDS } from "../mechanisms/mandate-status-answer.js";
import {
  type PolicyEngine,
  readablePolicy,
  requestContext,
  solidOdrlEngine,
} from "../mechanisms/policy-engine.js";
import { auditReleases } from "../mechanisms/record-audit.js";
import {
  type EarlierClaim,
  type EarlierRange,
  earlierRange,
  filedRequest,
} from "../mechanisms/record-filings.js";
import { isGateOwned } from "../mechanisms/record-kinds.js";
import {
  agreementNamedIn,
  agreementsInEffect,
  buildRecordPolicy,
  durationWords,
  type FiledRange,
  openFiledRanges,
  policyInForce,
  questionExpiry,
  type RecordPolicy,
  type RecordPolicyOptions,
} from "../mechanisms/record-policy.js";
import {
  originalEnvelopeSchema,
  type ResourceReader,
  type ResourceReference,
  referencesIn,
  verifyResourceGrant,
} from "../mechanisms/references.js";
import {
  isClaimEvidence,
  retainedEvidenceItem,
  unverifiedEvidenceClaim,
  verifySelectivePresentation,
} from "../mechanisms/selective.js";
import { singleUseStatusSchema } from "../mechanisms/single-use.js";
import {
  type OwnerApproval,
  type PrincipalInstruction,
  paymentTaskBudgetSchema,
  principalInstructionSchema,
  type RepresentationStatement,
  representationSchema,
  TYP,
  verifyStatement,
} from "../mechanisms/statements.js";
import { insideKeyWindow, type PinnedKey, TrustStore } from "../mechanisms/trust.js";
import { copyData } from "../model/copy.js";
import { ActionIntentNode, MessageNode } from "../model/message-nodes.js";
import { NamedValuesNode } from "../model/named-values.js";
import { PaymentAgreementNode, PaymentFacts, type PaymentOfferNode } from "../model/payment.js";
import { StatementQualityNode } from "../model/quality.js";
import { mandateDataset, policySubject } from "../model/store/policy.js";
import { AsyncLocalStorage, Buffer, randomBytes } from "../platform/index.js";
import {
  alternativeWireId,
  CONFIG_ENTRY_EMAIL,
  CONFIG_TRANSPORT_DIRECT_HTTP_LIVE,
  CONFIG_WEBID,
  CONFIGURATION_NONE_SELECTED,
  CONFIGURATION_PREFERENCE,
  CONFIGURATIONS,
  configurationAtLeast,
  configurationById,
  POLICY_PROFILE,
  UNKNOWN_EVICTED_CONFIGURATION,
} from "../profile/configurations.js";
import {
  CORE_CONTENT_VOCABULARY,
  type ContentProfile,
  type ContentVocabulary,
  dataClaims,
  freeMessageStrings,
  freeStrings,
  identifiersIn,
  messageStatesTerms,
  peerConfigurationNotice,
  readingValueAllowed,
} from "../profile/content.js";
import {
  buildDescription,
  type DescribedPolicyModule,
  type DescriptionClaim,
  type ImplementationDescription,
  readPeerDescription,
  requireConformanceClaim,
  type ScenarioRunManifest,
  selectConfiguration,
} from "../profile/description.js";
import { PILOT_PROFILE, PURPOSE } from "../profile/vocabulary.js";
import { SettlementError } from "../settlement/adapter.js";
import { readCarried } from "../settlement/carried.js";
import type { PaymentApprovalBinding, PaymentTaskBudget } from "../settlement/types.js";
import {
  type EvidencePod,
  POD_ACCESS_ADAPTER,
  type PodGrant,
  WITHDRAW_ACCESS,
} from "../standins/pod-access.js";
import {
  checkpointedImplementation,
  type EvidenceLedger,
  LEDGER_GENESIS,
  type LedgerEntry,
  type LedgerHead,
  type LedgerRangeEntry,
  type LedgerRecord,
  legacyApprovalRedaction,
  prefixCheckpoint,
  verifyLedger,
  verifyLedgerAtHead,
  verifyLedgerEntrySeal,
  verifyLedgerRange,
} from "../store/ledger.js";
import {
  checkedPaymentTotal,
  convertSavedPaymentTotals,
  periodKey,
} from "../store/payment-units.js";
import type {
  ConfigurationHold,
  ConfigurationMemoryEviction,
  EffectState,
  EmailChallenge,
  MandateRevocation,
  OutboxEntry,
  PendingAction,
  RuntimeState,
  SeenEntry,
  StateStore,
  TaskBudget,
  TaskState,
  WireMessage,
} from "../store/state.js";
import { domainOwner, domainValue, emptyState } from "../store/state.js";
import { type Configuration, profileVersion } from "../suites/registry.js";
import {
  actionSubject,
  attemptSubject,
  type GateSubject,
  type MessageDigestBasis,
  messageSubject,
} from "../trace/gate-subject.js";
import { memoryLink, recordLink, type TraceLinkedInput, termsLinks } from "../trace/linked.js";
import { peekWire } from "../trace/packet.js";
import { assessSourceAuthority, type SourceQuery } from "../trust/resolver.js";
import { type Answer, rootTrace } from "../trust/roots/inbound.js";
import { type FactRefusal, OutboundRoots } from "../trust/roots/outbound.js";
import { mandatePaths, RootProofs } from "../trust/roots/proofs.js";
import {
  type AnswerInUse,
  type Cutoff,
  type SignedAnswer,
  stillBacked,
} from "../trust/signed-answers.js";
import { AgreementCredentialError, agreementMessageNode } from "../wire/agreement-credential.js";
import {
  effectAdapterParameters,
  NAMED_APPROVAL_OPERATION,
  namedApprovalInputSchema,
  type PendingNamedApproval,
  shownEffectInput,
  snapshotApprovalRelease,
} from "../wire/approval-release.js";
import { readAttachmentDocument, writeAttachmentDocument } from "../wire/attachments.js";
import { digest as documentDigest, sign as signDocument } from "../wire/authenticity.js";
import { readJson } from "../wire/document.js";
import { inspectEvidenceJws } from "../wire/evidence-jws.js";
import { decodeAdapterJson, decodeCompactPayload, decodeJws } from "../wire/inspect.js";
import {
  documentConfiguration,
  inspectMessagePacket,
  isMessagePacket,
  type MessagePacket,
  nativeDocumentLimits,
  packetDocumentDigest,
  readHeldMessagePacket,
  rememberMessagePacket,
  verifyMessagePacket,
} from "../wire/message-packet.js";
import {
  liftPaymentObjects,
  offsetInstants,
  readPaymentObjects,
  readPaymentOffer,
  verifyPaymentProofs,
  withPaymentOffer,
} from "../wire/payment.js";
import {
  encodeMessageProof,
  type RecordedMessageRestore,
  verifyRecordedMessage,
} from "../wire/recorded-message.js";
import { receiveCarriage } from "./carriage-gate.js";
import { DutyExecutor, type DutyRule, deadlineMissed, dutyRuleSchema } from "./duties.js";
import {
  isMandateStatusEntry,
  MandateStatusGate,
  type MandateStatusHost,
} from "./mandate-status-gate.js";
import {
  type AgreementPlan,
  type DisclosureCheck,
  type DisclosureCondition,
  type EffectAdapter,
  type EffectPlan,
  type EffectResult,
  type FollowUpPlan,
  type HandlerContext,
  type HandlerReply,
  type ImplementationTools,
  type OperationHandler,
  type OutboundPlan,
  operationKey,
  type RefusedEvidence,
  type ReplyPlan,
} from "./operations.js";
import {
  type CompactionReport,
  compactState,
  DEFAULT_RETENTION,
  type RetentionPolicy,
} from "./retention.js";
import {
  MAX_TRANSMISSION_ATTEMPTS,
  messageDeadline,
  type ProviderLookupResult,
  type ProviderSendResult,
  providerLookupResultOf,
  providerSendResultOf,
  type TransmissionIo,
  TransmissionLastCheckError,
  type TransmissionRecord,
  type TransmissionRefusal,
  type TransmitRequest,
  type TransmitResult,
  wireDigest,
} from "./transmission.js";

export interface AgentIdentity {
  readonly actor: Iri;
  readonly party?: Iri;
  readonly operator?: Iri;
  readonly descriptionUrl?: string;
}

export interface AgentRuntimeOptions {
  readonly settlement?: import("../settlement/types.js").SettlementSuite;
  readonly settlementReceiptSource?: string;
  readonly identity: AgentIdentity;
  /** Actor signing keys (one per algorithm). Absent for an anonymous public client. */
  readonly actorKeys?: readonly SigningKey[];
  /** Optional source record signer, installed only by the host of an issuing source. */
  readonly sourceKey?: SigningKey;
  readonly trust: TrustStore;
  /** Owner-signed mandate (JWS). Absent → every consequential action is denied. */
  readonly mandateJws?: string;
  /** Owner-signed representation statement presented to peers (JWS). */
  readonly representationJws?: string;
  /** A saved representation paired with the startup mandate and scoped to its operations. */
  readonly mandateRepresentationJws?: string;
  readonly organizationMandateJws?: string;
  readonly authorityChainJws?: string;
  /** Accepted configuration ids, in preference order. */
  readonly accepted: readonly string[];
  readonly handlers: readonly OperationHandler[];
  readonly core?: {
    readonly id: Iri;
    readonly version: string;
    readonly kind: "scripted" | "model" | "program";
  };
  readonly effects?: readonly EffectAdapter[];
  readonly store: StateStore;
  readonly ledger: EvidenceLedger;
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** Deterministic entropy injection for scripted runs. */
  readonly emailChallengeNonce?: () => string;
  readonly limits?: Partial<PilotLimits>;
  readonly messageLifetimeMs?: number;
  readonly bindings?: readonly { id: string; endpoint?: string }[];
  readonly conformance?: readonly DescriptionClaim[];
  /** Host-provided claims from a description. Runtime capabilities are derived locally. */
  readonly description?: Pick<ImplementationDescription, "conformance">;
  /** Evidence for any host-supplied baseline claim, loaded by the host. */
  readonly scenarioRuns?: ScenarioRunManifest;
  /** Defaults to an actor key, or a record-only key for anonymous hosts. */
  readonly gateKey?: SigningKey;
  /** Max execute attempts per effect key (reconciliation bounds retries). */
  readonly maxEffectAttempts?: number;
  /** An adapter call that takes longer is concluded `uncertain` (then reconciled). */
  readonly effectTimeoutMs?: number;
  /**
   * Bindings that confirm hand-off (file/spool/email service) set this: outbox entries
   * are then retained until handed off, and `undeliveredOutbound()` lists them.
   */
  readonly trackHandOff?: boolean;
  readonly retention?: Partial<RetentionPolicy>;
  /**
   * Publish the record policy of `local-ledger` 0.2 in the description and keep the ledger by
   * it (AC-4a). Leave it out to run version 0.1, which publishes none. An agent whose record
   * states a policy keeps to it and publishes it again, also when this is left out.
   */
  readonly recordPolicy?: RecordPolicyOptions;
  /**
   * The claims and answers this agent filed with a forum before its record stated a policy, and
   * that are still open. Their ranges are held from the first statement on. It must be given,
   * if only as an empty list, when a policy is first stated over a record that has entries: only
   * the host knows what it filed. One the record already shows is not entered again, and one
   * about another record holds nothing.
   */
  readonly earlierClaims?: readonly EarlierClaim[];
  /** Keep the principal's question in the private checkpoint with the held action. */
  readonly retainApprovalPrompts?: boolean;
  /**
   * The declared policy module deciding each mandate policy (default `@jeswr/solid-odrl`;
   * `sparqPolicyEngine` for the Rust sparq-policy evaluator). Explicitly selected; a failing
   * engine yields `indeterminate`, never a fallback to another engine.
   */
  readonly policyEngine?: PolicyEngine;
  /**
   * Checkers for the disclosure conditions this agent's handlers attach to protected
   * deliveries, by condition kind (registered by the hosting role). A condition whose kind has
   * no checker fails closed.
   */
  readonly disclosureChecks?: Readonly<Record<string, DisclosureCheck>>;
  /**
   * What the inbound and outbound gates need beyond the runtime itself: the trace sink, the
   * configuration (for references), display names, the trust resolver and the principal's
   * limits. Absent: the gates still run, emit nothing, and apply no extra limits.
   */
  readonly gates?: GateContext;
}

/** An outbox handle for a private named approval request. */
export interface NamedApprovalRequest extends TransmitRequest {
  readonly actionDigest: string;
  readonly conversation: Iri;
  readonly party: Iri;
  readonly toActor: Iri;
}

/** Work that currently needs the record of a conversation. Times are UTC instants. */
export interface RecordWork {
  readonly conversation: Iri;
  readonly kind: "question" | "trust question" | "release" | "effect" | "agreement change";
  readonly since: string;
  readonly end?: string;
}

/** What {@link AgentRuntime.removeExpiredRecord} did. */
export interface RecordRemovalReport {
  readonly segments: number;
  readonly entries: number;
  /** The last entry removed. Absent when nothing was. */
  readonly through?: LedgerHead;
}

export interface OutboundMessage {
  readonly id: Iri;
  readonly conversation: Iri;
  readonly kind: MessageKind;
  readonly toActor?: Iri;
  /** Endpoints pinned locally for the recipient actor (never taken from inbound headers). */
  readonly endpoints: readonly string[];
  readonly wire: WireMessage;
  /** The logical message (for bindings that render human fallbacks). */
  readonly message: AnyMessage;
}

type ProvisionalReply = { entry: OutboxEntry; controlSequence: number };

// The HTTP request keeps this capability across a runtime restart until its one response send.
const provisionalReplies = new WeakMap<object, ProvisionalReply>();

interface ReceiveMetadata {
  readonly binding?: string;
  /** Local HTTP correlation context. A reply body must answer the request sent on that exchange. */
  readonly directHttp?: { readonly replyTo?: Iri };
  /** The immediate HTTP response this receive may provisionally answer. */
  readonly directHttpResponse?: object;
  /** Locally assigned receipt for correlation with the host's durable final verdict. */
  readonly admissionReceipt?: string;
  /** Trusted email adapter hook, run only after integrity succeeds and before dispatch. */
  readonly checkEmailParity?: (message: AnyMessage) => string | undefined;
}

interface ResolvedApprovalActors {
  readonly configuration: string | undefined;
  readonly keys: ReadonlyMap<string, PinnedKey>;
}

interface ConfigurationDecision {
  readonly digest: string;
  readonly approve: boolean;
  readonly previous?: string;
  /** The verified subject of a held message, even if its second lookup fails. */
  readonly held?: ConfigurationHold;
  readonly consume?: () => void;
}

interface ConfigurationIngress {
  readonly gate: InboundGate;
  readonly admission: Admission;
  readonly meta: ReceiveMetadata;
  readonly settlement?: true;
  readonly settlementReplay?: ConfigurationHold["settlementReplay"];
  /** The replay entry a refusal is saved under, so that a retry gets the same answer. */
  readonly replay?: Omit<SeenEntry, "disposition" | "responses">;
}

/** The saved-state entry for a stop that holds but whose own step has not finished. */
const UNFINISHED_STOP_KEY = "_unfinishedStop";

interface UnfinishedStop {
  readonly action: "stop" | "resume";
  readonly sequence: number;
  readonly issuer: Iri;
  readonly digest: string;
  readonly verification: Awaited<ReturnType<typeof verifyStatement>>["verification"];
}

/** Whether a delivery carries what was evaluated under its identifier before (CORE-IN-2a). */
const sameDelivery = (
  seen: SeenEntry,
  { digest, documentDigest }: Pick<SeenEntry, "digest" | "documentDigest">,
): boolean =>
  seen.digest === digest && (!seen.documentDigest || seen.documentDigest === documentDigest);

const mandateIdentity = ({ digest, mandate: { id, version, validUntil } }: LoadedMandate) => ({
  digest,
  id,
  version,
  validUntil,
});

/** Why a message must not leave again. When `decided`, the gate has recorded its decision. */
type DispatchRefusal = {
  readonly reason: ReasonCode | "condition-failed" | "pending-agreement";
  readonly detail: string;
  readonly decided?: boolean;
} & Omit<Parameters<OutboundGate["refuseQueuedRelease"]>[1], "detail" | "reason">;

/** One message that waited for its agreement. See {@link AgentRuntime.agreementMessages}. */
export type AgreementMessage = {
  readonly id: Iri;
  readonly conversation: Iri;
} & (
  | {
      /** `waiting`: the agreement is not in effect yet. `retry`: it settled, but the release
       * failed for a reason that can pass, or the message expired. */
      readonly state: "waiting" | "retry";
      /** The next try only ends the message, also during a stop. */
      readonly expired?: true;
      /** The digest of the action that the principal was asked about, or may have been. */
      readonly approval?: string;
    }
  | { readonly state: "due"; readonly message: OutboundMessage; readonly approval?: string }
);

/** Where one outbound message stands, from the engine's saved state. */
export type MessageProgress =
  /** Kept by the engine: for its agreement, or, once released, until a binding takes it. */
  | { readonly state: "kept"; readonly released: boolean }
  /** Held for this approval. */
  | { readonly state: "asked"; readonly actionDigest: string }
  | { readonly state: "sent" }
  /** Released, and not known to have arrived. A late answer can still show it as sent. */
  | { readonly state: "unconfirmed" }
  /** The saved state no longer names it: it was stopped before release, or it was pruned. */
  | { readonly state: "absent" };

export type Disposition =
  | "pending-agreement"
  | "accepted"
  | "duplicate"
  | "rejected"
  | "pending-approval"
  | "local";

export type MandateReloadResult =
  | { readonly ok: true; readonly mandate: OwnerMandate }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly code?: "authorization-grant-reload-unsupported";
    };

export type ApprovalPreflightResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ReasonCode };

type ApprovalCheck =
  | { ok: true; approval: OwnerApproval; conv?: ConversationState; held?: ConfigurationHold }
  | { ok: false; reason: "expired"; approval: OwnerApproval; conv: ConversationState }
  | { ok: false; reason: "stopped-by-principal" | "approval-mismatch"; approval: OwnerApproval }
  | {
      ok: false;
      reason: "approval-denied";
      detail?: string;
      otherAction?: string;
    };

export interface StepResult {
  readonly malformedCarriage?: true;
  readonly disposition: Disposition;
  /** Positive admission for this inbound message. Protocol dispositions also describe replies. */
  readonly admitted?: true;
  readonly reason?: ReasonCode | string;
  readonly detail?: string;
  /** This inbound message, or with `pending-agreement` the outbound message that waits. */
  readonly messageId?: Iri;
  /** Admission digest of this inbound message, for a subsequent ReplyPlan. */
  readonly messageDigest?: string;
  readonly kind?: MessageKind;
  readonly conversation?: Iri;
  readonly phase?: string;
  readonly outbound: readonly OutboundMessage[];
  /** Present only when a sender or peer rate limit prevented evaluation. Retry the same
   * message later instead of keeping this refusal as its verdict. */
  readonly rateRefused?: true;
  /** Time by which the messages now counted will have left the window.
   * The message can be judged from then on, and perhaps sooner. */
  readonly retryAfter?: string;
  readonly pendingApproval?: { readonly actionDigest: string; readonly intent: ActionIntent };
  readonly decisions: readonly AuthorisationDecision[];
}

type HeldRelease = {
  readonly intent: ActionIntent;
  readonly heldByRule?: boolean;
  readonly undecidedUse?: boolean;
  readonly rule?: string;
  readonly ruleText?: string;
  readonly ruleDigest?: string;
};

interface PlanRun {
  outbound: OutboundMessage[];
  pending?: StepResult["pendingApproval"];
}

interface SavedAgreementPlan extends AgreementPlan {
  closedBy?: Iri;
}

interface AgreementContinuation {
  plan?: SavedAgreementPlan;
  agreement: Agreement;
}

interface ReleaseStep {
  after?: AgreementContinuation;
  acceptorPlan?: true;
  opens?: boolean;
  /** Brief 31 §2.1: held because no mandate rule decides a use of the principal's own data. */
  undecidedUse?: boolean;
  heldByRule?: boolean;
  yesNeeded?: Release["yesNeeded"];
  message: AnyMessage;
  challengedRequest?: ChallengedRequest;
  document?: MessagePacket;
  intent?: ActionIntent;
  force?: boolean;
  conditions?: readonly DisclosureCondition[];
  replyDigest?: string;
  compactJws?: boolean;
}

type Continuation =
  | { type: "reply"; inReplyTo: Iri; reply: HandlerReply; operation?: OperationRef }
  | { type: "propose"; operation: OperationRef; terms: JsonObject }
  | { type: "invoke"; operation: OperationRef; input: JsonObject; basis: JsonObject; purpose?: Iri }
  | { type: "message"; plan: OutboundPlan; after?: AgreementContinuation }
  | { type: "effect"; plan: EffectPlan; basis?: Iri }
  | (ReleaseStep & {
      type: "release-message";
    });

interface WaitingStep extends ReleaseStep {
  approved?: boolean;
  held?: HeldRelease;
}

interface ImplementationStatement {
  readonly id: Iri;
  readonly issuer: Iri;
  readonly key: string;
  readonly core: NonNullable<AgentRuntimeOptions["core"]> | { readonly kind: "undeclared" };
  readonly description: ImplementationDescription;
  readonly tools: ImplementationTools;
}

interface SignedImplementation {
  readonly statement: ImplementationStatement;
  readonly digest: string;
  readonly jws: string;
}

interface StartPlan {
  readonly conditions?: readonly DisclosureCondition[];
  readonly content?: readonly import("../core/types.js").ContentPart[];
  readonly type: "propose" | "invoke";
  readonly operation: OperationRef;
  readonly terms?: JsonObject;
  readonly input?: JsonObject;
  readonly basis?: JsonObject;
  readonly purpose?: Iri;
  readonly models: readonly { id: string; version: string }[];
  /** Extra protected statements for the opening messages (e.g. a membership credential). */
  readonly evidence?: readonly EvidenceItem[];
}

interface ReplyDelivery {
  readonly inReplyTo: Iri;
  readonly replyDigest: string;
  readonly content: readonly [ContentPart];
  readonly conditions?: readonly DisclosureCondition[];
}

const DEFAULT_LIFETIME_MS = 6 * 3_600_000;
const DEFAULT_EFFECT_TIMEOUT_MS = 30_000;
const MAX_RATE_REFUSAL_DETAILS = 64;
const MAX_PROSE_EMAIL_BYTES = 32_768;
const MAX_REPLY_BYTES = 32_768;
const DEFAULT_CONFIGURATION_EVICTION_CAP = 32;
const DEFAULT_CONFIGURATION_EVICTION_ALERT_THRESHOLD = 8;
const REPLY_ACTION_APPROVAL_UNAVAILABLE = "Action-level approval is unavailable for prose replies.";

function replyFitsBounds(text: string, maxBytes: number, maxStringLength?: number): boolean {
  return (
    Number.isSafeInteger(maxBytes) &&
    Buffer.byteLength(text) <= Math.min(maxBytes, MAX_REPLY_BYTES) &&
    (maxStringLength === undefined || text.length <= maxStringLength)
  );
}

/** Outcome of a serial transmission phase: done, look up first, or send (outside the lock). */
type TransmitStep =
  | { readonly result: TransmitResult }
  | { readonly lookup: number }
  /** A commitment that was sent, and that the protocol asks for again. */
  | { readonly repeat: OutboxEntry }
  | {
      readonly send: number;
      readonly resend: boolean;
      readonly check?: ReturnType<OutboundRoots["snapshot"]>;
      readonly approvalCurrent?: () => boolean;
      readonly status?: ReturnType<MandateStatusGate["beginSending"]>;
    };

const REPLY_APPROVAL_ENDED =
  "The approval of this reply has ended, so the reply is not given again.";

/** A sender's key that a directory verified, and the signed answers it rests on. */
type DiscoveredSender = PinnedKey & { readonly backing?: readonly AnswerInUse[] };

/** Thrown by `exclusive` when a handler/adapter calls back into its own runtime. */
/** The offer that a `refuse` withdraws, or undefined for any other message (CM-7). */
function withdrawnOffer(kind: MessageKind, body: unknown): Iri | undefined {
  const { ref, termsDigest } = body as JsonObject;
  return kind === "refuse" && termsDigest !== undefined ? String(ref) : undefined;
}

/** Whether a message may start a conversation the receiver does not have yet. */
function opensConversation(msg: AnyMessage): boolean {
  return (
    msg.kind === "describe" ||
    msg.kind === "invoke" ||
    (msg.kind === "propose" && msg.body.round === 1)
  );
}

export class ReentrantCallError extends Error {
  constructor() {
    super("re-entrant runtime call from inside a handler or adapter is not allowed");
    this.name = "ReentrantCallError";
  }
}
/** Idle limit for conversations with an anonymous peer (public-readonly configuration). */
const ANONYMOUS_IDLE_MS = 15 * 60_000;

function interactionOperation(msg: AnyMessage): OperationRef | undefined {
  if (msg.kind === "invoke" || msg.kind === "propose" || msg.kind === "deliver")
    return msg.body.operation;
}

export class RejectError extends Error {
  declare readonly rateRefused?: true;
  declare readonly retryAfter?: string;

  constructor(
    readonly reason: ReasonCode,
    readonly detail: string,
    rate?: Pick<StepResult, "rateRefused" | "retryAfter">,
  ) {
    super(`${reason}: ${detail}`);
    if (rate?.rateRefused) {
      this.rateRefused = rate.rateRefused;
      this.retryAfter = rate.retryAfter;
    }
    this.name = "RejectError";
  }
}

export class UnsupportedHostAgreementVersion extends Error {
  constructor() {
    super("This host does not support version 0.2 of the agreement rules yet.");
  }
}

function selectsCommitments02(configuration: Configuration | undefined): boolean {
  return (
    configuration?.layers.commitments === "signed-offer-acceptance" &&
    profileVersion(configuration, "commitments") === "0.2"
  );
}

/** Internal non-local return: no caller may continue after an emission was held. */
class MessageReleaseError extends Error {
  constructor(readonly result: StepResult) {
    super(result.reason);
  }
}

/** Brief 32: what `auditRecord` found, for step templates and the fault claim. */
export interface RecordAuditResult {
  readonly ok: boolean;
  readonly judged: number;
  readonly inside: number;
  readonly unjudged: number;
  readonly outside: readonly {
    readonly actionDigest: string;
    readonly decision: { readonly seq: number; readonly hash: string };
    readonly release: { readonly seq: number; readonly hash: string };
  }[];
  /** Every judged release in record order, with its verdict. */
  readonly released: readonly { readonly actionDigest: string; readonly verdict: string }[];
  readonly statement?: string;
  readonly mandate?: { readonly id: string; readonly digest: string };
  /** The `record-audit` entry's position and chain hash. */
  readonly entry?: { readonly seq: number; readonly hash: string };
}

/** CORE-K-4: the saved-state entry naming the principal the state was written for. */
const PRINCIPAL_KEY = "_principal";

/** The saved-state entry naming the record rows whose step the rest of the snapshot lacks. */
const INTERRUPTED_KEY = "_interruptedStep";
/** Rows with a sequence above `after`, up to and including `until`. */
type InterruptedStep = { after: number; until: number };
/** The reason recorded for an effect that did not come out as asked, whoever says so. */
const UNSUCCESSFUL = { "not-executed": "execution-failed", uncertain: "result-uncertain" } as const;
const isReasonCode = (reason: string | undefined): reason is ReasonCode =>
  (REASON_CODES as readonly (string | undefined)[]).includes(reason);
/** The reason is a registered code (CORE-R-2). What was said in other words is kept beside it. */
const endingFields = (
  conclusion: keyof typeof UNSUCCESSFUL,
  said: string,
  detail?: string,
  /** The reason of the decision, for an effect that never started. */
  decided?: string,
) => ({
  reason: [said, decided].find(isReasonCode) ?? UNSUCCESSFUL[conclusion],
  ...(isReasonCode(said) ? {} : { detail: said }),
  ...(detail ? { detail } : {}),
});

/** What a gate row is about, which the entries that follow from it repeat. */
const ROW_ABOUT = [
  "messageId",
  "messageDigest",
  "actionId",
  "digestBasis",
  "check",
  "rule",
  "appliedRule",
  "appliedRuleId",
  "configuration",
  "reason",
] as const;
/** The action digest is not copied: an approval or a request gives its own. */
type RowAbout = Partial<Record<(typeof ROW_ABOUT)[number] | "actionDigest", string>>;

type RecordQuestion = RecordWork & {
  actionDigest?: string;
  messageDigest?: string;
  expiresAt?: string;
  drop?: (reason: string) => void;
};

type ApprovalAnswer = Pick<OwnerApproval, "id" | "actionDigest" | "conversation" | "issuedAt">;

/** The private rule and scope at the request, without retaining the held action. */
type OrganisationQuestion = {
  conversation?: Iri;
  rule: ApprovalsRule;
  requester: string;
  named: boolean;
  configuration?: string;
};
const organisationQuestionKey = (seq: number) => `_organisationQuestion:${seq}`;

type AnswerTarget =
  | { kind: "action" | "configuration" | "trust" | "unknown" }
  | { kind: "ended"; reason: ReasonCode; organisation?: OrganisationQuestion };

/** What this version cannot run together. Each of these would otherwise fail in the middle of work. */
function checkCombination({ accepted, gates }: AgentRuntimeOptions): void {
  if (!gates) return;
  const { trustRoots } = gates;
  if (
    gates.mandateStatusAnswers &&
    (trustRoots ||
      gates.mandateCredential ||
      gates.authorizationGrant ||
      gates.authorityChains ||
      gates.organizations)
  )
    throw new Error("Signed mandate status cannot be combined with another form of authority");
  if (!trustRoots) return;
  for (const id of [trustRoots.configuration, ...accepted]) {
    const configuration = activeConfiguration(gates, id);
    // An acceptance is not settled, and a deletion is not carried out, with trust roots yet.
    if (selectsCommitments02(configuration))
      throw new Error("Trust roots cannot be combined with signed-offer-acceptance 0.2");
    if (profileVersion(configuration, "usage-control") !== "0.1")
      throw new Error("Trust roots cannot be combined with usage-control 0.2");
  }
}

export class AgentRuntime {
  private readonly verifiedEmailPins = new Map<
    string,
    { purposes: readonly string[]; validUntil: string }
  >();
  readonly identity: AgentIdentity;
  readonly limits: PilotLimits;
  private readonly trust: TrustStore;
  private readonly store: StateStore;
  private readonly ledger: EvidenceLedger;
  private readonly recordPolicy: RecordPolicy | undefined;
  /** Claims filed before the policy was stated, whose ranges are still to be recorded. */
  private readonly earlierRanges: EarlierRange[] = [];
  private filedRanges?: readonly FiledRange[];
  private readonly clock: () => Date;
  /** The writer may advance the checkpoint only when it opened at the saved head. */
  private ledgerAuditTrusted: boolean;
  private readonly deferredMandateRecords: Array<{
    record: LedgerRecord;
    at: string;
    onRecorded?: (entry: LedgerEntry) => void;
  }> = [];
  private readonly presentationSink?: import("../trace/recorder.js").TraceSink;
  private readonly releasing = new Map<Iri, RecordWork>();
  private readonly executingEffects = new Map<string, number>();
  private releasePublication?: { id: Iri; recorded: boolean; trace: (() => void)[] };
  /** Trace events of rows that are written together, until the last of them is written. */
  private writtenTogether?: (() => void)[];
  /** The error of the last row that could not be written. */
  private lostWrite?: unknown;
  /** The latest gate decision, as the entries that follow from it state it (CORE-R-2). */
  private decided?: { outcome?: string; about: RowAbout };
  private readonly newId: () => string;
  #implementation!: SignedImplementation;
  #implementationKey!: SigningKey;
  #implementationPending = false;
  private readonly handlers = new Map<string, OperationHandler>();
  private readonly effectAdapters = new Map<string, EffectAdapter>();
  private readonly keysByAlg = new Map<KeyAlg, SigningKey>();
  private readonly configurationEvictions = new Map<Iri, ConfigurationMemoryEviction>();
  private readonly configurationEvictionCap: number;
  private readonly configurationEvictionAlertThreshold: number;
  private agreementFold = new RecordedAgreements([]);
  private readonly replayWindowMs: number;
  private state: RuntimeState;
  private mandate: (LoadedMandate & { readonly jws: string }) | undefined;
  private mandateFailure: string | undefined;
  private mandateRepresentation?: { jws: string; statement: RepresentationStatement };
  /** `mandate-signed` 0.2, when the host opts in. */
  private readonly statusAnswers?: MandateStatusGate;
  private decisions: AuthorisationDecision[] = [];
  private auditGateRun = 0;
  private readonly retention: RetentionPolicy;
  /** Serial executor: every state-changing entrypoint runs one at a time, in call order. */
  private queue: Promise<void> = Promise.resolve();
  private readonly inside = new AsyncLocalStorage<true>();
  /** Provider sends from this process that timed out but have not settled (not cancelled). */
  private readonly inFlight = new Set<Iri>();
  private closed = false;
  private readonly inbound: InboundGate;
  private readonly outbound: OutboundGate;
  private readonly outboundRoots?: OutboundRoots;
  private recordReleaseDigest?: string;
  /** By action digest, the adapter fields that the effect checks verified as signed documents. */
  private readonly effectDocuments = new Map<string, readonly string[]>();
  private recordReleaseContent?: ReadonlyMap<string, ContextItem>;
  private readonly retainedMessageViews = new Map<string, AnyMessage>();
  private readonly paymentOffers = new Map<string, PaymentOfferNode>();
  /** The admission of the inbound message being processed now (serial executor). */
  private admission: Admission | undefined;
  /** The mandate index noted at admission, with the one the record held before. */
  private keptPresentation: { id: Iri; before: number | undefined } | undefined;
  private trustRetry?: {
    requestId: string;
    approvalId: Iri;
    pin: RuntimeState["trustPins"][number];
  };
  /** Set while an approved action resumes, so the core is not shown proposing it twice. */
  private settlementIngress: Promise<void> = Promise.resolve();
  private resuming = false;
  private resumingDigest: string | undefined;
  private reauthorising = false;
  private readonly recentSenders = new Map<string, PinnedKey>();
  /** Discovered sender keys by conversation and actor. Not saved: a restart binds no reply. */
  private readonly discoveredSenders = new Map<string, DiscoveredSender>();
  private readonly seenByWireDigest = new Map<string, Iri>();
  private readonly loadedFresh: boolean;
  /** The record's head at opening or at the last save. Not every ledger has it in the state. */
  private committedHead: LedgerHead | undefined;
  /** The last saved snapshot, kept only while a record mirror needs {@link saveRecordHead}. */
  private savedState?: RuntimeState;
  private readonly retainedProofDigests = new WeakMap<object, string>();
  private submittedOrganisationApproval?: OrganisationApproval;
  private namedApprovalQuestion?: {
    digest: string;
    request: NonNullable<PendingAction["namedApproval"]>;
  };
  private currentApprovalActors?: ResolvedApprovalActors;
  private readonly approvalQuestions = new Map<string, string>();
  private savedPending: Readonly<Record<string, PendingAction>> | undefined;
  private savedConfigurationHolds: RuntimeState["configurationHolds"];
  private inboundCheckpointPending = false;
  private inboundWindows?: Record<string, number[]>;
  private readonly beginInbound: () => () => void;
  /** Discards the inbound evaluation that is still running, if there is one. */
  private undoInbound?: () => void;
  private pendingRateRefusals?: {
    count: number;
    firstAt: string;
    lastAt: string;
    sizeCount: number;
    details: { wireDigest: string; at: string }[];
  };
  private notificationWork: Promise<StepResult> | undefined;
  /** The pilot configuration of the exchange the gates are checking now. */
  private carriage: string | undefined;
  /** Set while a task the core took from a received message is being proposed. */
  private proposalOrigin: ProposalOrigin | undefined;
  private readonly gateMemory: GateMemory;
  private readonly contentProfiles = new Map<string, ContentProfile>();
  private protocolVocabulary: ContentVocabulary = {};
  private readonly installedReliance: NonNullable<ContentProfile["reliance"]>["rules"][number][] =
    [];

  private constructor(private readonly options: AgentRuntimeOptions) {
    options = {
      ...options,
      accepted: copyData(options.accepted),
      core: copyData(options.core),
      bindings: copyData(options.bindings),
      gates: {
        ...options.gates,
        configuration: copyData(options.gates?.configuration),
        configurations: copyData(options.gates?.configurations),
        carriage: () => this.carriage,
        vocabulary: copyData(options.gates?.vocabulary),
        identifiers: copyData(options.gates?.identifiers),
        purposes: copyData(options.gates?.purposes),
        claimSources: copyData(options.gates?.claimSources),
        recordBackedClaims: copyData(options.gates?.recordBackedClaims ?? []),
        ...(options.gates?.reliance ? { reliance: copyData(options.gates.reliance) } : {}),
        principalLimits: copyData(options.gates?.principalLimits),
        rules: copyData(options.gates?.rules ?? []),
        sourceAliases: copyData(options.gates?.sourceAliases ?? {}),
        assessments: copyData(options.gates?.assessments ?? []),
        personDecisions: copyData(options.gates?.personDecisions ?? []),
        readings: copyData(options.gates?.readings ?? []),
        actionClaims: copyData(options.gates?.actionClaims ?? []),
        notificationRecipients: copyData(options.gates?.notificationRecipients ?? {}),
        ...(options.gates?.singleUse
          ? {
              singleUse: {
                actions: copyData(options.gates.singleUse.actions),
                registers: { ...options.gates.singleUse.registers },
                evidence: [...options.gates.singleUse.evidence],
                acceptances: [...options.gates.singleUse.acceptances],
              },
            }
          : {}),
        ...(options.gates?.authorityChains
          ? {
              authorityChains: {
                policy: copyData(options.gates.authorityChains.policy),
                resolver: options.gates.authorityChains.resolver,
              },
            }
          : {}),
        ...(options.gates?.organizations
          ? {
              organizations: {
                policy: copyData(options.gates.organizations.policy),
                resolver: options.gates.organizations.resolver,
              },
            }
          : {}),
        trust: copyData(options.gates?.trust),
        pins: copyData(options.gates?.pins ?? []),
      },
    };
    this.options = options;
    this.retention = { ...DEFAULT_RETENTION, ...(options.retention ?? {}) };
    this.identity = options.identity;
    this.limits = resolveLimits(options.limits);
    this.replayWindowMs = this.limits.maxMessageLifetimeMs + 2 * this.limits.maxClockSkewMs;
    const capacity = this.limits.maxSeenMessages;
    const configuredCap = options.gates?.maxConfigurationEvictionsPerReplayWindow;
    if (configuredCap !== undefined && (!Number.isSafeInteger(configuredCap) || configuredCap <= 0))
      throw new RangeError(
        "maxConfigurationEvictionsPerReplayWindow must be a positive safe integer",
      );
    const cap =
      configuredCap ??
      (capacity <= 1
        ? 0
        : Math.min(DEFAULT_CONFIGURATION_EVICTION_CAP, Math.max(1, Math.floor(capacity / 4))));
    if (cap >= capacity)
      throw new RangeError(
        "maxConfigurationEvictionsPerReplayWindow must be less than maxSeenMessages",
      );
    const threshold =
      options.gates?.configurationEvictionAlertThreshold ??
      DEFAULT_CONFIGURATION_EVICTION_ALERT_THRESHOLD;
    if (!Number.isSafeInteger(threshold) || threshold <= 0)
      throw new RangeError("configurationEvictionAlertThreshold must be a positive safe integer");
    this.configurationEvictionCap = cap;
    this.configurationEvictionAlertThreshold = Math.min(threshold, cap);
    this.trust = options.trust.withReceipts((digest) => this.localReceiptTime(digest));
    this.store = options.store;
    this.ledger = options.ledger;
    // Without these a check could stay in the record without its decision (CORE-OUT-9a).
    if (typeof this.ledger.head !== "function" || typeof this.ledger.takeBack !== "function")
      throw new TypeError("The evidence ledger must give its head and take rows back");
    this.ledger.deferPruning?.();
    if (options.recordPolicy) {
      this.recordPolicy = buildRecordPolicy(options.recordPolicy);
      if (!this.ledger.keepByPolicy || !this.ledger.prepareRemoval)
        throw new Error("This ledger can't be kept under a record policy");
      // A mirrored copy has a period of its own, set by the principal (`pod-mirror` 0.2).
      if (options.gates?.recordMirror)
        throw new Error("A record policy for a mirrored record is not supported");
      this.ledger.keepByPolicy(this.recordPolicy);
    } else this.recordPolicy = this.ledger.statedRecordPolicy?.();
    if (this.recordPolicy)
      for (const claim of options.earlierClaims ?? [])
        this.earlierRanges.push(earlierRange(claim, options.identity.actor));
    this.clock = options.now ?? (() => new Date());
    const idSource = options.newId ?? newUrn;
    this.newId = () => this.registerIdentifier(idSource());
    for (const handler of options.handlers)
      this.registerHandler(
        operationKey(handler.description),
        handler,
        this.snapshotContentProfile(handler),
      );
    for (const e of options.effects ?? []) this.effectAdapters.set(e.id, e);
    if (options.gates?.accessPod?.actor === options.identity.actor)
      this.effectAdapters.set(POD_ACCESS_ADAPTER, {
        id: POD_ACCESS_ADAPTER,
        bindsParameters: true,
        execute: (_key, params) => this.executeWithdrawal(params),
        reconcile: (_key, params) => this.executeWithdrawal(params ?? {}),
      });
    for (const k of options.actorKeys ?? []) this.keysByAlg.set(k.alg, k);
    this.state = this.store.load();
    this.interruptedSends = new Set(
      Object.values(this.state.transmissions ?? {})
        .filter(({ status }) => status === "attempting")
        .map(({ messageId }) => messageId),
    );
    const restartTime = this.clock().getTime();
    for (const offer of Object.values(this.state.recordMessages)) {
      if (
        offer.settledUsage &&
        Date.parse(offer.settledUntil!) + this.limits.maxClockSkewMs >= restartTime &&
        offer.settledUsage !== digestOf(this.usageControl(offer.settledConfiguration!) ?? null)
      )
        throw new Error(
          "The saved usage-control profile or vocabulary selection changed across restart.",
        );
    }
    for (const id of Object.keys(this.state.seen)) {
      const seen = this.state.seen[id]!;
      if (Date.parse(seen.expiresAt) + this.limits.maxClockSkewMs < restartTime) continue;
      const usageControl = seen.usageControl;
      if (
        usageControl &&
        digestOf(this.usageControl(usageControl.configuration) ?? null) !== digestOf(usageControl)
      )
        throw new Error(
          "The saved usage-control profile or vocabulary selection changed across restart.",
        );
    }
    if (!options.gates?.trustRoots) convertSavedPaymentTotals(this.state);
    this.checkSavedPrincipal();
    const { ledgerAuditHead, ...snapshot } = this.state;
    this.loadedFresh =
      this.getDomain(PRINCIPAL_KEY) === undefined &&
      (ledgerAuditHead?.seq ?? 0) === 0 &&
      canonicalJson(snapshot) === canonicalJson(emptyState());
    if (!options.gates?.trustRoots) this.captureSavedApprovals();
    const head = this.ledger.head();
    const savedHead = this.state.ledgerAuditHead;
    // File ledgers can have a crash tail and recover only against the verified prefix.
    const recoversTail =
      this.ledger.requiresTrustedCheckpoint && this.ledger.recoverUncommittedSuffix;
    // A ledger restored from a host checkpoint is saved atomically with the state, so its head
    // must equal the saved head. Any other ledger may run ahead of the state after a crash
    // between the ledger append and the state snapshot, but the saved head must still be an
    // entry on its chain: a fresh, truncated or forked ledger is refused.
    const savedHeadOnChain = (): boolean => {
      if (!savedHead || !head) return false;
      if (head.seq === savedHead.seq) return head.hash === savedHead.hash;
      if (this.ledger.reloaded === true || head.seq < savedHead.seq) return false;
      const entry = this.ledger.entries().find((e) => e.seq === savedHead.seq);
      return entry?.hash === savedHead.hash;
    };
    if ((this.ledger.reloaded && !savedHead) || (savedHead && !recoversTail && !savedHeadOnChain()))
      throw new Error("Cannot reload runtime: state snapshot does not match the saved ledger head");
    // A memory ledger can run ahead of the snapshot at a crash, just like a file ledger.
    if (this.hasCommitments02() && savedHead && head && head.seq > savedHead.seq && !recoversTail)
      this.ledger.takeBack(savedHead);
    this.committedHead = this.ledger.head();
    for (const [id, seen] of Object.entries(this.state.seen))
      if (seen.wireDigest) this.seenByWireDigest.set(seen.wireDigest, id);
    if (!options.gates?.trustRoots) {
      this.state.auditApprovalProofs ??= {};
      this.state.emailChallenges ??= {};
    }
    const checkpoint = savedHead ?? LEDGER_GENESIS;
    this.ledgerAuditTrusted =
      !!head &&
      (!this.ledger.requiresTrustedCheckpoint ||
        (head.seq === checkpoint.seq &&
          head.hash === checkpoint.hash &&
          !this.ledger.hasIncompleteTail &&
          verifyLedgerAtHead(this.ledger.entries(), checkpoint).ok));
    // Entries that recovery will take off the chain don't show that a policy was stated.
    const standing = this.auditEntries();
    if (
      this.recordPolicy &&
      !options.earlierClaims &&
      standing.length > 0 &&
      !policyInForce(standing, prefixCheckpoint(standing))?.value
    )
      throw new Error(
        "List the open claims already filed in earlierClaims, or an empty list, to state a record policy over this record",
      );
    // The gates share these in-memory maps with the runtime, including on a fresh start.
    if (!options.gates?.trustRoots) {
      this.state.domain.derivedRequests ??= {};
      this.state.domain.fixedJointSessions ??= {};
    }
    const originalSink = options.gates?.sink;
    const recordChecks: Record<
      string,
      {
        digest: string;
        subjectId: string;
        configuration: string;
        reason: string;
        rule: string;
        applied: { appliedRule?: string; appliedRuleId?: string };
        check?: string;
      }[]
    > = {};
    // CORE-C-1d: a run is one evaluation. It opens with its first verdict (or, with none, its
    // decision), ends with its decision, and is never opened again.
    // Each used number has at least one sealed entry. The high-water mark survives pruning.
    const firstRun = (head?.seq ?? this.ledger.entries().at(-1)?.seq ?? 0) + 1;
    const gateRuns = {
      "inbound-gate": { id: firstRun, released: 0, open: false, verdicts: [] as GuardedVerdict[] },
      "outbound-gate": { id: firstRun, released: 0, open: false, verdicts: [] as GuardedVerdict[] },
    };
    const inbound = gateRuns["inbound-gate"];
    // A rate refusal bypasses the audit sink, but its aggregate row reserves a run
    // number below the next ledger head on restart.
    this.presentationSink =
      options.gates?.trustRoots && originalSink
        ? {
            ...originalSink,
            emit: (event, observation) => {
              const gateRun = inbound.id;
              if (event.kind === "decision") inbound.id++;
              const present = () => originalSink.emit({ ...event, gateRun }, observation);
              if (this.writtenTogether) this.writtenTogether.push(present);
              else present();
            },
          }
        : originalSink;
    this.beginInbound = () => {
      this.ensureRecordWritable();
      const before = this.state;
      const head = this.ledger.head();
      const run = inbound.id;
      const decided = this.decided;
      this.inboundWindows = { ...this.state.senderWindows };
      this.writtenTogether = [];
      return () => {
        // Discard the unfinished evaluation, including verification rows and
        // the checks that would otherwise be attached to the next decision.
        if (this.state !== before) return;
        this.writtenTogether = undefined;
        this.decided = decided;
        inbound.id = run;
        inbound.open = false;
        inbound.verdicts = [];
        recordChecks["inbound-gate"] = [];
        if (this.inboundWindows && this.ledger.head().seq !== head.seq) {
          // If the writer cannot take the suffix back, never checkpoint it.
          const windows = this.inboundWindows;
          this.inboundWindows = undefined;
          this.takeBack(head);
          this.inboundWindows = windows;
        }
      };
    };
    let waited: (import("../trace/recorder.js").RecordWait & { suspendedRun?: number }) | undefined;
    const beginRun = (part: keyof typeof gateRuns) => {
      const run = gateRuns[part];
      run.open = true;
      if (run.verdicts.length === 0) return;
      run.id++;
      run.verdicts = [];
      recordChecks[part] = [];
    };
    const auditSink = {
      agent: originalSink?.agent ?? this.identity.actor,
      observePayloads: originalSink?.observePayloads,
      linked: originalSink?.linked,
      beginRun,
      runOpen: (part: keyof typeof gateRuns, orSuspended = false) =>
        gateRuns[part].open || (orSuspended && part === "outbound-gate" && !!waited),
      // The number of a suspended run is used up, so the next evaluation gets a new one.
      suspendRun: (part: "outbound-gate", wait: import("../trace/recorder.js").RecordWait) => {
        const run = gateRuns[part];
        const { id } = run;
        const judged = run.verdicts.length > 0;
        beginRun(part);
        run.open = false;
        waited = { ...wait, ...(judged ? { suspendedRun: id } : {}) };
        originalSink?.emit({
          part: "record",
          kind: "record",
          reason: "record-unavailable",
          ...(judged ? { gateRun: id } : {}),
          caption:
            "The action waited until the record could be written. It is now evaluated again from the start.",
        });
      },
      together: (write: () => void) => {
        this.writing(() => this.ensureRecordWritable());
        const head = this.ledger.head();
        const part = "outbound-gate";
        const run = { ...gateRuns[part], verdicts: [...gateRuns[part].verdicts] };
        const checks = [...(recordChecks[part] ?? [])];
        const wait = waited;
        const publication = this.releasePublication;
        const recorded = publication?.recorded;
        const { decided } = this;
        const { usedApprovals, ledgerAuditHead } = this.state;
        this.state.usedApprovals = { ...usedApprovals };
        const trace: (() => void)[] = [];
        this.writtenTogether = trace;
        try {
          write();
        } catch (error) {
          gateRuns[part] = run;
          recordChecks[part] = checks;
          waited = wait;
          if (publication) publication.recorded = !!recorded;
          this.decided = decided;
          this.state.usedApprovals = usedApprovals;
          this.state.ledgerAuditHead = ledgerAuditHead;
          try {
            this.takeBack(head);
          } catch {
            // The file cannot be changed now. The ledger takes the rows back before the next one.
          }
          throw error;
        } finally {
          this.writtenTogether = undefined;
        }
        const held = publication?.trace;
        if (held) held.push(...trace);
        else for (const present of trace) present();
      },
      emit: (
        event: import("../trace/types.js").TraceEventInput,
        observation?: import("../trace/recorder.js").TraceObservation,
      ) => {
        const publication = this.releasePublication;
        let entry: LedgerEntry | undefined;
        if (event.kind === "message-in") beginRun("inbound-gate");
        const gate =
          event.kind === "message-in"
            ? "inbound-gate"
            : event.kind === "message-out"
              ? "outbound-gate"
              : event.part === "inbound-gate" || event.part === "outbound-gate"
                ? event.part
                : undefined;
        const run = gate && gateRuns[gate];
        const gateRun = event.kind === "message-out" ? run?.released : run?.id;
        // CORE-C-2 and CORE-C-3a apply before the decision is recorded or a question shown.
        if (event.kind === "decision" && run) {
          if (!run.verdicts.length && event.outcome !== "stop" && event.outcome !== "refuse")
            throw new Error(`A gate run cannot end in ${event.outcome} without a verdict`);
          const problem = endingProblem(event.part, run.verdicts, event.outcome, event.reason);
          if (problem) throw new Error(`A gate run ${problem}`);
        }
        if (event.kind === "check" && run?.verdicts.some((v) => endsRun(event.part, v.verdict)))
          throw new Error("A gate run cannot check anything after a hold");
        if (options.retainApprovalPrompts && event.actionDigest) {
          if (event.part === "outbound-gate" && event.kind === "decision")
            this.approvalQuestions.delete(event.actionDigest);
          if (
            event.part === "principal" &&
            event.kind === "ask-principal" &&
            event.chat?.who === "agent" &&
            event.chat.text
          )
            this.approvalQuestions.set(event.actionDigest, event.chat.text);
        }
        if (event.kind === "record" && event.fact?.claimType === "usage-model.opinion")
          entry = this.record({
            type: "usage-model-opinion",
            ...copyData(event.fact),
            at: this.now(),
          });
        if (event.kind === "check" || event.kind === "decision") {
          const attribution: GateSubject =
            event.recordSubject ??
            (event.messageDigest
              ? messageSubject(event.messageDigest, "message-object", event.messageId)
              : event.actionDigest
                ? actionSubject(event.actionDigest)
                : attemptSubject(`evaluate:${event.part}`, event.messageId ?? this.identity.actor));
          const {
            configuration: evaluatedUnder,
            statementDigest,
            conversation: scope,
            ...evaluated
          } = attribution;
          const owner = scope ?? event.actionScope?.conversation;
          const checks = recordChecks[event.part] ?? [];
          const answered =
            event.kind === "decision" && !checks.length ? this.answerTo(evaluated) : undefined;
          const subjectConfiguration = evaluatedUnder ?? answered?.configuration;
          const subject = answered?.subject ?? evaluated;
          const subjectId = "messageId" in subject ? subject.messageId : subject.actionId;
          // The configuration in force is the receiver's own (PR 885 review H1): the
          // conversation's selection, the gate's configuration, or the one accepted. A
          // message's claim counts only once integrity verified it and the receiver accepts
          // it. Nothing selected is recorded as such, never as a default.
          const conversation =
            this.state.conversations[event.actionScope?.conversation ?? ""]?.configuration;
          const receiverAccepts = (id: string | undefined) =>
            !!id && (options.accepted.includes(id) || id === conversation);
          const configuration =
            [
              receiverAccepts(subjectConfiguration) ? subjectConfiguration : undefined,
              conversation,
              options.gates?.configuration?.pilotConfiguration,
              options.accepted.length === 1 ? options.accepted[0] : undefined,
            ].find((id) => id && configurationById(id)?.status === "executable") ??
            CONFIGURATION_NONE_SELECTED;
          const reason =
            event.reason ??
            (event.kind === "check" && event.check
              ? PASS_CODE[event.check]
              : event.outcome === "admit"
                ? "fit-for-use"
                : "evidence-complete");
          // The clause and the applied rule are separate fields (PR 885 review M4).
          const ruleId = event.rule?.id;
          const ruleClause = ruleId && SPEC_CLAUSE.test(ruleId) ? ruleId : undefined;
          const matched = event.reason
            ? checks.findLast(
                (check) =>
                  check.reason === event.reason &&
                  check.subjectId === subjectId &&
                  check.configuration === configuration,
              )
            : undefined;
          const rule =
            ruleClause ??
            (event.check ? CHECK_CLAUSE[event.check] : undefined) ??
            matched?.rule ??
            (answered?.denied && reason === "approval-denied" ? "CORE-C-7" : undefined) ??
            (event.part === "inbound-gate"
              ? "CORE-IN-16"
              : event.part === "outbound-gate"
                ? "CORE-OUT-9"
                : "CORE-R-5");
          const applied =
            ruleId && !ruleClause && ruleId !== configuration && ruleId !== subjectConfiguration
              ? isSafeAbsoluteIri(ruleId)
                ? { appliedRule: ruleId }
                : { appliedRuleId: ruleId }
              : event.kind === "decision" && !ruleId
                ? (matched?.applied ?? {})
                : {};
          const record = {
            agent: this.identity.actor,
            gate: event.part,
            ...(gateRun !== undefined ? { gateRun } : {}),
            ...subject,
            ...this.inConversation(event.part === "outbound-gate" ? owner : undefined),
            rule,
            ...applied,
            configuration,
            reason,
            at: this.now(),
          };
          if (event.kind === "check") {
            const check = {
              type: "gate-check",
              ...record,
              ...(statementDigest ? { statementDigest } : {}),
              ...(options.gates?.trustRoots &&
                event.resolution && { resolution: event.resolution }),
              check: event.check,
              verdict: event.verdict,
            };
            if (event.verdict !== "pass") this.recordEnding(check);
            else this.record(check);
            checks.push({
              digest: digestOf(check),
              subjectId,
              configuration,
              reason,
              rule,
              applied,
              check: event.check,
            });
            recordChecks[event.part] = checks;
          } else {
            if (waited && event.part === "outbound-gate") {
              const wait = waited;
              waited = undefined;
              this.recordEnding({
                type: "record-wait",
                ...this.inConversation(owner),
                gate: event.part,
                gateRun,
                ...wait,
                at: record.at,
              });
            }
            const own = checks.filter((check) => check.subjectId === subjectId);
            const question =
              own.findLast((check) => check.reason === reason && check.rule === rule) ??
              own.at(-1) ??
              checks.at(-1) ??
              answered;
            const decision = {
              type: "gate-decision",
              ...record,
              // With no check of its own, as after a no (CORE-C-7), it states the question itself.
              ...(own.length || !question?.check ? {} : { check: question.check }),
              outcome: event.outcome,
              ...(options.gates?.trustRoots &&
                event.resolution && { resolution: event.resolution }),
              ...(event.question && { question: event.question, principal: this.trust.data.owner }),
              ...(options.gates?.trustRoots &&
                event.question &&
                event.actionDigest &&
                event.part === "outbound-gate" && { actionDigest: event.actionDigest }),
              checks: checks.map((check) => check.digest),
            };
            entry =
              event.outcome === "stop" || event.outcome === "refuse"
                ? this.recordEnding(decision)
                : this.record(decision);
            this.decided = {
              outcome: event.outcome,
              about: {
                ...subject,
                ...(question?.check ? { check: question.check } : {}),
                rule,
                ...applied,
                configuration,
                reason,
              },
            };
            recordChecks[event.part] = [];
          }
          if (
            publication &&
            event.kind === "decision" &&
            event.part === "outbound-gate" &&
            event.outcome === "go" &&
            event.messageId === publication.id
          )
            publication.recorded = true;
        }
        if (run && event.kind === "check") {
          run.open = true;
          run.verdicts.push({
            check: guardedCheck(event.part, { ...event, rule: event.rule?.id }),
            verdict: event.verdict,
            reason: event.reason,
          });
        }
        if (run && event.kind === "decision") {
          run.open = false;
          run.released = run.id++;
          run.verdicts = [];
        }
        if (!originalSink) return;
        const present = () => {
          if (originalSink.linked) {
            const extra = this.linkTraceEvent(event, entry);
            if (extra.length)
              event = { ...event, linkedInputs: [...(event.linkedInputs ?? []), ...extra] };
          }
          const {
            recordSubject: _subject,
            decidesMessage: _decides,
            question: _question,
            ...presented
          } = event;
          originalSink.emit(
            gateRun === undefined ? presented : { ...presented, gateRun },
            originalSink.observePayloads ? observation : undefined,
          );
        };
        const held = this.writtenTogether ?? publication?.trace;
        if (held) held.push(present);
        else present();
      },
    };
    const mirror = options.gates?.recordMirror;
    // A mirrored row can never be replaced, so the saved head must cover it first.
    const recordMirror = mirror && {
      flush: async () => {
        this.assertOpen();
        this.saveRecordHead();
        return mirror.flush();
      },
      ...(mirror.recover
        ? {
            recover: async () => {
              this.assertOpen();
              await mirror.recover!();
            },
          }
        : {}),
      ...(mirror.maxWaitMs === undefined ? {} : { maxWaitMs: mirror.maxWaitMs }),
    };
    const mirrorGate = recordMirror ? { recordMirror } : {};
    this.options = { ...options, gates: { ...options.gates, ...mirrorGate, sink: auditSink } };
    const gate: GateContext = {
      reliance: {
        id: "urn:awp:installed-domain-reliance",
        rules: this.installedReliance,
      },
      ...(options.gates ?? {}),
      ...mirrorGate,
      derivedRequests: (options.gates?.trustRoots
        ? {}
        : this.state.domain.derivedRequests) as unknown as Record<string, StoredDerivedRequest>,
      fixedJointSessions: (options.gates?.trustRoots
        ? {}
        : this.state.domain.fixedJointSessions) as unknown as Record<string, FixedJointSession>,
      saveDerivationState: () => this.persist(),
      carriage: () => this.carriage,
      sink: auditSink,
    };
    if (
      gate.actionClaims?.some(
        (rule) =>
          ["pay", "distribute"].includes(rule.action) &&
          rule.claims.some((kind) => gate.personMayRelyOn?.includes(kind)),
      )
    )
      throw new Error(
        "personMayRelyOn cannot support payment or unrestricted personal-data disclosure",
      );
    const priorAddresses = this.state.descriptionAddresses;
    const descriptionAddresses = new Set(priorAddresses);
    if (this.identity.descriptionUrl !== undefined)
      descriptionAddresses.add(this.identity.descriptionUrl);
    if (!gate.trustRoots) {
      this.state.descriptionAddresses = [...descriptionAddresses];
      for (const [scope, identifiers] of Object.entries(this.state.knownIdentifiers)) {
        // Older snapshots have no provenance for the global HTTPS entries. Rebuild those
        // from the configured anchors and retained context below.
        const legacyGlobal = priorAddresses === undefined && scope === "*";
        const retained = identifiers.filter(
          (id) => !descriptionAddresses.has(id) && !(legacyGlobal && isAgentDescriptionAddress(id)),
        );
        if (retained.length === identifiers.length) continue;
        this.state.knownIdentifiers[scope] = retained;
      }
    }
    const memory = new GateMemory(
      this.state.contextItems,
      this.state.knownIdentifiers,
      this.state.statementRefusals,
      this.state.relianceHolds,
      this.state.relianceBindings,
      this.state.precedenceHolds,
      descriptionAddresses,
    );
    this.gateMemory = memory;
    if (!gate.trustRoots) {
      memory.rememberIdentifiers("*", {
        identity: {
          actor: this.identity.actor,
          party: this.identity.party,
          operator: this.identity.operator,
        },
        trust: this.trust.data,
        descriptions: options.handlers.map((h) => h.description),
        core: options.core,
        accepted: options.accepted,
      });
      // Snapshots predating this registry still retain verified message IDs and outgoing bytes.
      for (const [id, seen] of Object.entries(this.state.seen))
        if (seen.conversation && isIri(id))
          memory.rememberIdentifiers(seen.conversation, [id, seen.conversation]);
      for (const conv of Object.values(this.state.conversations))
        if (conv.history.length > 0)
          memory.rememberIdentifiers(conv.id, {
            id: conv.id,
            peer: conv.peer,
            history: conv.history,
            challenge: conv.challenge,
            agreement: conv.agreement ? this.state.agreements[conv.agreement] : undefined,
          });
      for (const entry of Object.values(this.state.outbox)) {
        const message = peekWire(entry.wire);
        if (message) memory.rememberIdentifiers(entry.conversation, message);
      }
    }
    memory.restoreFacts();
    // Brief 31 §2.2: a register this agent reads from signed answers sees only the entries
    // of answers its own inbound gate admitted (never a local table).
    if (!gate.trustRoots)
      gate.resolver?.bindAnswers(() =>
        registerAnswers(
          Object.values(memory.contexts)
            .flat()
            .filter((item) => item.kind === "statement" && item.accepted === true),
        ),
      );
    if (gate.mandateStatusAnswers) {
      this.statusAnswers = new MandateStatusGate(
        this.mandateStatusHost(),
        gate.mandateStatusAnswers,
      );
    }
    const statusAnswers = this.statusAnswers;
    this.inbound = new InboundGate({
      admittedItem: (fact) => this.scheduleItemDeletion(fact),
      identity: this.identity,
      trust: this.trust,
      limits: this.limits,
      now: () => this.now(),
      record: (r) => this.record(r),
      gate,
      memory,
      ...(gate.trustRoots && {
        pendingContinuity: () => this.state.rootEvidence?.pendingContinuity,
        mandates: () => this.state.rootEvidence?.mandates,
        checkRootLookup: () => {
          this.assertOpen();
        },
      }),
      conversationScope: (id) => {
        const conv = this.state.conversations[id];
        return { purpose: this.purposeOf(id), operation: conv && this.operationOf(conv) };
      },
      ...(statusAnswers
        ? {
            mandateStatus: {
              check: (shown) => statusAnswers.checkShown(shown),
              keep: (conversation, shown) => statusAnswers.keep(conversation, shown),
            },
          }
        : {}),
      configurationFloor: (msg) => this.configurationFloor(msg),
      rememberConfiguration: (party, configuration) =>
        this.rememberConfiguration(
          party,
          configuration,
          this.admission?.approvedUnknownConfigurationFloor,
        ),
      presentedSubjectGrant: (digest, taskId) => {
        const key = `_presentedSubjectGrant:${digest}`;
        const binding = this.getDomain(key) as
          | { issuer: string; subject: string; consent: string }
          | undefined;
        if (binding)
          return {
            ...binding,
            taskMatches: taskId !== undefined && this.getDomain(`${key}:${taskId}`) === true,
          };
      },
      earlierRepresentation: (conversation, before) =>
        this.earlierRepresentation(conversation, before),
      requiresRepresentation: (operation) =>
        this.handlers.get(operationKey(operation))?.requiresRepresentation ?? true,
      recordedMessage: (id) => this.retainedMessageViews.get(id),
      canChallengeAcceptance: (msg) => this.ownOffer(msg),
      requestPurpose: (ref, conversation) => {
        const entry = this.state.outbox[ref];
        const recorded = this.state.recordMessages[ref];
        if (
          conversation &&
          recorded?.conversation === conversation &&
          recorded.direction === "out" &&
          recorded.requestPurpose
        )
          return recorded.requestPurpose;
        if (conversation && entry?.conversation !== conversation) return;
        const sent = peekWire(entry?.wire) ?? (conversation ? entry?.message : undefined);
        const purpose = (sent?.body as { purpose?: unknown } | undefined)?.purpose;
        return typeof purpose === "string" ? purpose : undefined;
      },
      settlement: this.options.settlement,
      receiptOrder: (receipt) => {
        const sent = this.state.paymentOrders[receipt.order ?? ""];
        if (sent) return { order: PaymentFacts.create(sent.data), provider: sent.provider };
        // A payee holds the same agreement and verifies the provider-signed forwarded order.
        const agreement = this.heldPaymentAgreement(receipt.agreement ?? "");
        if (!agreement || receipt.payee !== this.identity.party || !receipt.order) return undefined;
        const order = new PaymentFacts(receipt.order, receipt.dataset);
        if (
          !offsetInstants(order.validUntil) ||
          order.agreement !== agreement.digest ||
          order.payee !== agreement.duty?.payee ||
          !sameAmount(order.amount, agreement.duty?.constraint?.amount) ||
          order.currency !== agreement.duty?.constraint?.currency
        )
          return undefined;
        return { order, provider: this.options.settlementReceiptSource ?? receipt.provider ?? "" };
      },
      recordReceipt: (receipt, document) => {
        this.state.paymentReceipts[receipt.id] = { document, order: receipt.order ?? "" };
        this.record({
          type: "payment-receipt-recorded",
          ...this.inConversation(
            receipt.agreement
              ? Object.values(this.state.conversations).find(
                  (conv) => conv.agreement === receipt.agreement,
                )?.id
              : undefined,
          ),
          agreement: receipt.agreement,
          receipt: receipt.id,
          order: receipt.order,
          ledgerReference: receipt.ledgerReference,
          at: this.now(),
        });
        this.persist();
      },
      agreementTerms: (id) => {
        const agreement = this.state.conversations[id]?.agreement;
        if (
          agreement &&
          this.replyPurpose02(id) &&
          this.currentAgreement(agreement, id)?.status !== "in-effect"
        )
          return;
        return agreement ? this.state.agreements[agreement]?.terms : undefined;
      },
    });
    if (this.inbound.roots)
      this.outboundRoots = new OutboundRoots(
        this.inbound.roots,
        this.limits.maxEvidenceItems,
        memory.facts,
      );
    this.outbound = new OutboundGate({
      ...(this.outboundRoots && { roots: this.outboundRoots }),
      listedTool: (kind, tool) => this.#implementation.statement.tools[kind].includes(tool),
      stopped: () => this.stopped,
      recordStopped: (subject, conversation) =>
        this.recordEnding({
          type: "action-stopped",
          subject,
          ...(conversation ? { conversation } : {}),
          reason: "stopped-by-principal",
          at: this.now(),
        }),
      identity: this.identity,
      now: () => this.now(),
      referencePeer: (id) => {
        const conv = this.state.conversations[id];
        const actor = readPeerDescription(this.getDomain(`_peerDescription:${id}`))?.describes;
        return actor && conv?.peer.actor === actor && conv.peer.party
          ? { actor, party: conv.peer.party }
          : undefined;
      },
      referenceAgreementId: (intent) => {
        const conv = this.state.conversations[intent.conversation];
        if (!conv) return undefined;
        const digest = intent.parameters.termsDigest;
        if (conv.agreement) {
          const agreement = this.state.agreements[conv.agreement];
          return agreement && agreement.termsDigest === digest ? agreement.id : undefined;
        }
        const offer = conv.openProposal;
        if (offer && offer.termsDigest === digest)
          return this.agreementId(offer.id, offer.termsDigest);
        return undefined;
      },
      recordRelease: (intent) => this.recordReleaseDigest === actionDigest(intent),
      recordReleaseItem: (intent, id) => {
        const item = this.recordReleaseContent?.get(id);
        return item && this.recordReleaseDigest === actionDigest(intent) ? item : undefined;
      },
      authoredProofSupports: (intent, item, claimType) =>
        this.authoredProofSupports(intent, item, claimType),
      recordBacks: (claim, recipient) => this.recordBacks(claim, recipient),
      mandate: () =>
        this.mandate && !this.isRevoked(this.mandate) ? this.mandate.mandate : undefined,
      ...(statusAnswers ? { mandateStatus: (action) => statusAnswers.refusal(action) } : {}),
      policyEngine: options.policyEngine,
      assessSource: (lookup) => this.trust.assessSource(lookup),
      knownParty: (iri) =>
        this.trust.data.keys.some(
          (key) => key.party === iri || (key.role === "party" && key.subject === iri),
        ) ||
        this.trust.data.sourceAuthority.some((rule) => rule.source === iri) ||
        this.state.trustPins.some((pin) => pin.party === iri),
      gate,
      memory,
      isReplyTo: (id, party) => {
        const conv = this.state.conversations[id];
        // A party that signs as itself names no separate party.
        return conv?.role === "responder" && (conv.peer.party ?? conv.peer.actor) === party;
      },
      conversationPurpose: (id, replyTo) => this.purposeOf(id, replyTo),
      conversationOperation: (id) => {
        const conv = this.state.conversations[id];
        return conv && this.operationOf(conv);
      },
      conversationRetentionDays: (id) => {
        const agreement = this.state.conversations[id]?.agreement;
        const days = agreement ? this.state.agreements[agreement]?.terms.retentionDays : undefined;
        return typeof days === "number" ? days : undefined;
      },
      offerTerms: (termsDigest) => {
        for (const [key, entry] of Object.entries(this.state.domain)) {
          if (!key.startsWith("_offer:")) continue;
          const terms = domainValue(entry);
          if (terms && typeof terms === "object" && digestOf(terms) === termsDigest)
            return terms as JsonObject;
        }
        return undefined;
      },
      anonymousConversation: (id) => this.state.generatedConversations[id] === true,
      recipientBound: (actor, party, conversation) => {
        const at = this.now();
        const discovered = this.discoveredSender(actor, conversation);
        return [
          ...this.trust.keysFor(actor, "actor", at),
          ...(discovered && insideKeyWindow(discovered, at) ? [discovered] : []),
        ].some((key) => !party || key.party === party);
      },
      discoveredParty: (actor, conversation) => this.discoveredSender(actor, conversation)?.party,
      ...(gate.trust
        ? {
            recipientPinned: (party, purpose, recipient) => {
              const email = this.verifiedEmailPins.get(party);
              if (
                !recipient?.actor &&
                email &&
                purpose &&
                email.purposes.includes(purpose) &&
                instantBefore(this.now(), email.validUntil)
              )
                return true;
              return this.hasTrustPin(party, purpose, recipient ?? {});
            },
          }
        : {}),
      settlement: this.options.settlement,
      paymentApprovalMatches: (facts, intent, at) => {
        const binding = this.usableOwnerApproval(intent, at)?.payment;
        return (
          binding?.termsDigest === facts.agreement && binding?.orderDigest === paymentDigest(facts)
        );
      },
      paymentRecord: (facts, intent, releaseId) => {
        const agreement = Object.values(this.state.agreements).find(
          (a) =>
            a.termsDigest === facts.agreement &&
            (!this.commitments02(intent.conversation) || a.conversation === intent.conversation),
        );
        const offer = agreement && this.state.recordMessages[agreement.offer];
        const acceptance = agreement && this.state.recordMessages[agreement.acceptance];
        const sourceOffer = agreement && this.paymentOffers.get(agreement.termsDigest);
        const node =
          agreement && offer?.jws && acceptance?.jws && sourceOffer
            ? PaymentAgreementNode.fromRecord(agreement, {
                offer: offer.jws,
                acceptance: acceptance.jws,
                offerNode: sourceOffer,
              })
            : undefined;
        const confirmed =
          !!agreement &&
          agreement.acceptor.onBehalfOf === this.identity.party &&
          !["refused", "indeterminate", "unsupported"].includes(
            this.state.conversations[agreement.conversation]?.phase ?? "",
          ) &&
          (agreement.offeror.actor === this.identity.actor ||
            Object.values(this.state.recordMessages).some((r) => {
              if (!r.jws || r.direction !== "in" || r.conversation !== agreement.conversation)
                return false;
              const m =
                this.retainedMessageViews.get(
                  Object.entries(this.state.recordMessages).find(([, value]) => value === r)?.[0] ??
                    "",
                ) ?? peekWire({ format: "awp-jws-compact/0.1", jws: r.jws });
              return (
                m?.kind === "receipt" &&
                m.from.onBehalfOf === agreement.offeror.onBehalfOf &&
                (this.commitments02(agreement.conversation)
                  ? this.isAcceptanceReceipt(agreement, m)
                  : [agreement.acceptance, agreement.id].includes(m.body.ref))
              );
            }));
        return {
          agreement: node,
          offeror: agreement?.offeror.onBehalfOf,
          proofsVerified:
            !!offer &&
            !!acceptance &&
            (this.options.gates?.configuration?.layers.commitments !== "agreement-credential" ||
              this.options.gates.agreementCredential?.current(facts.agreement ?? "") === true),
          inEffect:
            confirmed &&
            (!agreement || !this.agreementRefusal(agreement.id, agreement.conversation)),
          ordered: (key) => {
            const ordered = this.state.paymentOrderKeys[key];
            if (!ordered) return false;
            const ownOrder = releaseId
              ? this.state.paymentReservations[releaseId]?.digest === ordered
              : this.reauthorising;
            return !ownOrder || ordered !== actionDigest(intent);
          },
        };
      },
      paymentSpent: (rule, currency, intent, at, releaseId) => {
        const period = periodKey(rule, currency, at);
        const digest = actionDigest(intent);
        const reservation = releaseId
          ? this.state.paymentReservations[releaseId]
          : this.reauthorising
            ? Object.values(this.state.paymentReservations).find(
                (r) => r.digest === digest && r.period === period,
              )
            : undefined;
        const ownAmount =
          reservation?.digest === digest && reservation.period === period
            ? reservation.amountMinor
            : 0;
        return (this.state.paymentTotals[period] ?? 0) - ownAmount;
      },
      consumeApproval: (intent, effect) => this.useApproval(intent, effect),
      reservePayment: (intent, releaseId) => {
        if (intent.action !== "pay" || this.state.paymentReleases[releaseId]) return;
        const capture: { paymentRule?: Iri } = {};
        const decision = this.authorise(
          intent,
          false,
          [],
          undefined,
          intent.conversation,
          "proposal",
          undefined,
          capture,
          true,
        );
        if (decision.outcome !== "permit")
          throw new Error("Payment no longer authorised before reservation");
        const rule = capture.paymentRule;
        if (!rule) throw new Error("Payment mandate needs an identified rule");
        const key = periodKey(rule, String(intent.parameters.currency), this.now());
        const previousTotal = this.state.paymentTotals[key];
        const amountMinor = minorUnits(intent.parameters.amount, intent.parameters.currency);
        if (amountMinor === undefined)
          throw new Error("Payment amount is not a whole number of its currency's minor units");
        const digest = actionDigest(intent);
        const facts = PaymentFacts.fromIntent(
          intent,
          this.identity.party ?? this.identity.actor,
          this.now(),
        );
        const data = facts.data();
        const previousKey = this.state.paymentOrderKeys[data.onceKey];
        const previousOrder = this.state.paymentOrders[facts.id];
        if (previousKey && previousKey !== digest)
          throw new Error("Payment instalment already ordered");
        const undo = () => {
          if (previousTotal === undefined) delete this.state.paymentTotals[key];
          else this.state.paymentTotals[key] = previousTotal;
          if (previousKey === undefined) delete this.state.paymentOrderKeys[data.onceKey];
          else this.state.paymentOrderKeys[data.onceKey] = previousKey;
          if (previousOrder === undefined) delete this.state.paymentOrders[facts.id];
          else this.state.paymentOrders[facts.id] = previousOrder;
          delete this.state.paymentReleases[releaseId];
          delete this.state.paymentReservations[releaseId];
        };
        this.state.paymentTotals[key] = checkedPaymentTotal((previousTotal ?? 0) + amountMinor);
        this.state.paymentOrderKeys[data.onceKey] = digest;
        this.state.paymentOrders[facts.id] = {
          data,
          provider: this.options.settlementReceiptSource ?? intent.recipient ?? "",
          intentDigest: digest,
        };
        this.state.paymentReleases[releaseId] = true;
        this.state.paymentReservations[releaseId] = {
          digest,
          period: key,
          amountMinor,
        };
        try {
          this.record({
            type: "payment-reserved",
            releaseId,
            ...this.inConversation(intent.conversation),
            rule,
            period: key,
            amountMinor,
            totalMinor: this.state.paymentTotals[key],
            at: this.now(),
          });
        } catch (error) {
          undo();
          throw error;
        }
        // The runtime serializes release attempts. Keep the reservation in this attempt's
        // state until its outcome is saved, and restore the previous values if it aborts.
        return {
          undo,
          release: (reason) => {
            undo();
            this.recordEnding({
              type: "payment-reservation-released",
              ...this.inConversation(intent.conversation),
              releaseId,
              period: key,
              amountMinor,
              totalMinor: previousTotal ?? 0,
              reason,
              at: this.now(),
            });
          },
        };
      },
      organisationApprovals: (intent, rule, at) => {
        const { state } = this.designatedApprovals(intent, rule, at, {
          allowUsed: this.reauthorising,
          submitted: this.submittedOrganisationApproval,
        });
        return this.reauthorising &&
          state === "missing" &&
          this.state.organisationApprovals[actionDigest(intent)]?.length
          ? "invalid"
          : state;
      },
      requestNamedApproval: (intent, people) => {
        this.namedApprovalQuestion = { digest: actionDigest(intent), request: { people } };
      },
      effectInput: (intent) => {
        const digest = actionDigest(intent);
        const effect = Object.values(this.state.effects).find(
          ({ intentDigest, status }) => intentDigest === digest && status !== "concluded",
        );
        const plan = effect && this.planOf(effect);
        if (!plan || !this.effectPlanMatches(plan, effect)) return undefined;
        const bound = plan.intent.effectParametersDigest;
        return {
          ...shownEffectInput(plan, this.effectDocuments.get(digest)),
          ...(bound !== undefined && bound === this.localEffectInputDigest(plan)
            ? { key: plan.key }
            : {}),
        };
      },
      personApproved: (intent, at) => this.usableOwnerApproval(intent, at) !== undefined,
      demandedApproval: (intent, at) => {
        if (!intent.recipient) return undefined;
        const needs = this.getDomain(`_challenge:${intent.conversation}`);
        if (
          !needs ||
          typeof needs !== "object" ||
          Array.isArray(needs) ||
          typeof needs.approval !== "string"
        )
          return undefined;
        const given = this.usableOwnerApproval(intent, at);
        return {
          approval: String(needs.approval),
          label: String(needs.label),
          ...(given ? { approvedBy: given.id } : {}),
        };
      },
    });
  }

  private snapshotContentProfile(handler: OperationHandler): ContentProfile | undefined {
    const profile = handler.contentProfile;
    if (!profile) return undefined;
    return {
      vocabulary: copyData(profile.vocabulary),
      ...(profile.proseReply ? { proseReply: { ...profile.proseReply } } : {}),
      ...(profile.identifiers ? { identifiers: [...profile.identifiers] } : {}),
      ...(profile.termsAt ? { termsAt: [...profile.termsAt] } : {}),
      ...(profile.purposes ? { purposes: copyData(profile.purposes) } : {}),
      ...(profile.reliance ? { reliance: copyData(profile.reliance) } : {}),
      ...(profile.protectedTerms
        ? {
            protectedTerms: Object.fromEntries(
              Object.entries(profile.protectedTerms).map(([path, term]) => [
                path,
                { ...term, vocabulary: copyData(term.vocabulary), schema: term.schema.clone() },
              ]),
            ),
          }
        : {}),
    };
  }

  private registerHandler(key: string, handler: OperationHandler, profile?: ContentProfile): void {
    this.handlers.set(key, handler);
    if (profile) this.contentProfiles.set(key, profile);
    this.installedReliance.push(...(profile?.reliance?.rules ?? []));
  }

  private descriptionVocabulary(description: ImplementationDescription): ContentVocabulary {
    const metadata: Record<string, import("../profile/content.js").ContentType> = {};
    const declare = (value: unknown, path: string) => {
      if (typeof value === "string") metadata[path] = { type: "term", values: [value] };
      else if (typeof value === "number") metadata[path] = { type: "number" };
      else if (typeof value === "boolean") metadata[path] = { type: "code", values: [value] };
      else if (value && typeof value === "object")
        for (const [key, child] of Object.entries(value))
          declare(
            child,
            `${path}.${key.replaceAll("~", "~0").replaceAll(".", "~1").replaceAll("*", "~2")}`,
          );
    };
    declare(description, "description");
    metadata["description.policyModule.status"] = {
      type: "term",
      values: ["ready", "unavailable"],
    };
    return metadata;
  }

  /** Check the host's default profile and every wire-specific override before startup. */
  static assertHostAgreementSupport(gates: GateContext | undefined): void {
    if (
      selectsCommitments02(gates?.configuration) ||
      Object.values(gates?.configurations ?? {}).some(selectsCommitments02)
    )
      throw new UnsupportedHostAgreementVersion();
  }

  /** Hosts receiving a runtime check its own configuration through this public boundary. */
  assertHostAgreementSupport(): void {
    AgentRuntime.assertHostAgreementSupport(this.options.gates);
  }

  // AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
  static async create(
    options: AgentRuntimeOptions,
    recordedMessages?: RecordedMessageRestore,
  ): Promise<AgentRuntime> {
    // Before anything is opened or taken back.
    checkCombination(options);
    const conformance = [
      ...(options.conformance ?? []),
      ...(options.description?.conformance ?? []),
    ].map((claim) => requireConformanceClaim(claim, options.scenarioRuns));
    const roots = options.gates?.trustRoots;
    if (roots) {
      const { data } = options.trust;
      const keys = data.keys.filter(
        (key) =>
          (key.role === "actor" && key.subject === options.identity.actor) ||
          (key.role === "party" && key.subject === data.owner),
      );
      options = {
        ...options,
        trust: await TrustStore.load({
          version: 1,
          owner: data.owner,
          keys,
          sourceAuthority: [],
          ...(data.blockedKeys && { blockedKeys: data.blockedKeys }),
        }),
        gates: {
          ...options.gates,
          resolver: undefined,
          webId: undefined,
          trust: undefined,
          pins: [],
        },
      };
    }
    const selfKeys = (options.actorKeys ?? [])
      .filter((key) => !options.trust.data.keys.some((known) => known.kid === key.kid))
      .map((key) => ({
        kid: key.kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
        role: "actor" as const,
        subject: options.identity.actor,
        ...(options.identity.party ? { party: options.identity.party } : {}),
      }));
    const trust = selfKeys.length
      ? await TrustStore.load(
          {
            ...options.trust.data,
            keys: [...options.trust.data.keys, ...selfKeys],
          },
          options.now?.().toISOString(),
        )
      : options.trust;
    const rt = new AgentRuntime({ ...options, conformance, trust });
    await rt.claimPrincipal();
    if (roots) {
      rt.flushContinuity();
      rt.inbound.restoreRootCredentials(rt.state.rootEvidence?.credentials);
    }
    // Use first load as the last-seen time for undated legacy entries.
    const configurationMemory = rt.state.strongestConfigurations;
    if (!roots && configurationMemory) {
      const lastSeenAt = rt.now();
      for (const [party, entry] of Object.entries(configurationMemory)) {
        if (entry.lastSeenAt) continue;
        configurationMemory[party] = { ...entry, lastSeenAt };
      }
    }
    const needsEvictionSeed = !roots && rt.state.configurationEvictions === undefined;
    const seedWarning = roots ? undefined : rt.restoreConfigurationEvictions();
    if (roots)
      for (const eviction of rt.state.configurationEvictions ?? [])
        rt.addConfigurationEviction(eviction);
    rt.#implementationKey =
      options.gateKey ??
      rt.keysByAlg.get("EdDSA") ??
      rt.keysByAlg.get("ES256") ??
      (await generateSigningKey()).key;
    rt.#implementation = await rt.signImplementation(rt.buildRuntimeDescription(), [
      ...rt.handlers.keys(),
    ]);
    rt.protocolVocabulary = rt.descriptionVocabulary(rt.#implementation.statement.description);
    rt.#implementationPending = true;
    const deferRecords = !rt.ledgerAuditTrusted && !!rt.ledger.recoverUncommittedSuffix;
    // The record says these approvals were used. Keep them used, whatever became of the action.
    if (!roots)
      for (const { record } of rt.interruptedEntries())
        if (record.type === "approval-consumed") rt.state.usedApprovals[String(record.id)] = true;
    if (seedWarning) rt.warnConfigurationEvictionSeed(seedWarning);
    if (needsEvictionSeed && rt.ledger.requiresTrustedCheckpoint && !rt.ledgerAuditTrusted) {
      // Persist only the migration without changing the ledger's recovery anchor.
      const snapshot = rt.store.load();
      snapshot.configurationEvictions = rt.state.configurationEvictions;
      if (rt.state.configurationEvictionTimes)
        snapshot.configurationEvictionTimes = rt.state.configurationEvictionTimes;
      rt.saveSnapshot(snapshot);
    }
    // Establish the recovery anchor before startup appends its first mandate records.
    if (rt.ledger.requiresTrustedCheckpoint && rt.ledgerAuditTrusted && !rt.state.ledgerAuditHead)
      rt.persist();
    if (!deferRecords) {
      const entries = rt.ledger.entries();
      const prior =
        entries.findLast(({ record }) => record.type === "implementation-statement") ??
        checkpointedImplementation(entries);
      if (
        entries.at(-1)?.statement === rt.#implementation.digest &&
        prior?.record.digest === rt.#implementation.digest &&
        (await rt.verifiedImplementationRecord(prior))
      )
        rt.#implementationPending = false;
      rt.ensureRecordWritable();
    }
    if (rt.keepsRecordByPolicy()) rt.finishInterruptedConfiguration();
    await rt.loadInitialMandate(deferRecords);
    if (roots) {
      if (!deferRecords && (!rt.ledger.requiresTrustedCheckpoint || rt.ledgerAuditTrusted))
        rt.persist();
      return rt.inboundOnly();
    }
    for (const entry of Object.values(rt.state.outbox))
      if (isMessagePacket(entry.wire)) {
        const record = rt.state.recordMessages[entry.id];
        const message = await (recordedMessages
          ? recordedMessages.inspectOutgoing(
              entry.wire,
              record?.direction === "out" ? record.jws : undefined,
              rt.trust,
              rt.now(),
            )
          : inspectMessagePacket(entry.wire));
        if (message) rt.inbound.stageCredentials(message)();
      }
    for (const agreement of Object.values(rt.state.agreements)) {
      if (!agreement.terms.compensation) continue;
      try {
        rt.paymentOffers.set(agreement.termsDigest, await readPaymentOffer(agreement.terms));
      } catch {
        /* Without its admitted RDF offer this record cannot authorize a payment. */
      }
    }
    if (rt.hasUsage02()) rt.inbound.restoreCredentials(Object.values(rt.state.contextItems).flat());
    let legacyDecisions: ReturnType<AgentRuntime["legacyCredentialDecisions"]> | undefined;
    for (const [id, record] of Object.entries(rt.state.recordMessages)) {
      if (!record.jws) continue;
      const read = await (recordedMessages
        ? recordedMessages.read(record.jws, rt.trust, rt.now())
        : verifyRecordedMessage(record.jws, rt.trust, rt.now()));
      if (!read) continue;
      rt.retainedMessageViews.set(id, read.message);
      const remember = rt.inbound.stageCredentials(
        read.message,
        record.admittedCredentials && new Set(record.admittedCredentials),
      );
      if (record.direction === "out" || record.credentialsAdmitted || record.admittedCredentials) {
        remember();
      } else if (record.credentialsAdmitted === undefined) {
        legacyDecisions ??= rt.legacyCredentialDecisions();
        const decision = legacyDecisions.get(id);
        if (decision?.digest !== record.digest) {
          remember("admission-unavailable");
        } else if (decision.admitted) {
          record.credentialsAdmitted = true;
          remember();
        }
      }
      if (record.direction === "in" && read.message.kind === "describe") {
        const task = options.gates?.taskId ?? record.conversation;
        // A persisted describe context entry means the runtime passed the request to a hook.
        if (
          rt.gateMemory.contexts[task]?.some(
            ({ kind, id, digest }) =>
              kind === "message" && id === read.message.id && digest === record.digest,
          )
        )
          rt.trackDescribeEvidence(task, read.message.evidence ?? []);
      }
    }
    if (!deferRecords) {
      rt.notificationDuties();
      if (!rt.stopped && rt.hasCommitments02()) {
        const { outbound: issued } = await rt.releaseWaitingAnswers();
        if (issued.length) {
          const previous = (rt.getDomain("_startupPerformance") as string[] | undefined) ?? [];
          rt.setDomain("_startupPerformance", [
            ...new Set([...previous, ...issued.map((o) => o.id)]),
          ]);
        }
      }
      if (!rt.ledger.requiresTrustedCheckpoint || rt.ledgerAuditTrusted) rt.persist();
    }
    return rt;
  }

  /**
   * Older snapshots keep the admission verdict in the ledger. A seen entry can also
   * be marked accepted when dispatch issued a refusal notice, so use the gate verdict.
   */
  private legacyCredentialDecisions() {
    const decisions = new Map<string, { digest: string; admitted: boolean }>();
    const entries = this.auditEntries();
    const head = this.trustedAuditHead();
    const check =
      head || this.ledger.requiresTrustedCheckpoint
        ? verifyLedgerAtHead(entries, head)
        : verifyLedger(entries);
    if (!check.ok) return decisions;
    let message: { id: string; digest: string } | undefined;
    for (const { record } of entries) {
      if (
        record.type === "message-in" &&
        typeof record.id === "string" &&
        typeof record.digest === "string"
      ) {
        message = { id: record.id, digest: record.digest };
      } else if (
        record.type === "gate-decision" &&
        record.gate === "inbound-gate" &&
        record.agent === this.identity.actor &&
        message
      ) {
        const seen = this.state.seen[message.id];
        decisions.set(message.id, {
          digest: message.digest,
          admitted:
            record.outcome === "admit" &&
            (!seen || (seen.disposition === "accepted" && seen.digest === message.digest)),
        });
        message = undefined;
      }
    }
    return decisions;
  }

  /**
   * Run `fn` after every previously started state-changing call has finished. Calls made
   * from inside a handler or adapter of this runtime are refused rather than deadlocking.
   */
  /** `settling` lets a provider call that ran at `close()` say how it ended, without a save. */
  private exclusive<T>(fn: () => Promise<T>, settling = false): Promise<T> {
    if (this.inside.getStore()) return Promise.reject(new ReentrantCallError());
    const run = () =>
      this.inside.run(true, async () => {
        if (!settling) this.assertOpen();
        this.decisions = [];
        this.statusAnswers?.beginTurn();
        this.approvalQuestions.clear();
        this.current = undefined;
        this.carriage = undefined;
        this.outbound.clearRecordSubject();
        this.outboundRoots?.clear();
        this.turnActive = true;
        const outboxBefore = new Set(Object.keys(this.state.outbox));
        return fn()
          .finally(() => {
            this.statusAnswers?.endTurn();
            this.currentApprovalActors = undefined;
            this.turnActive = false;
            if (this.auditDue) {
              this.auditDue = false;
              this.auditDuties();
            }
          })
          .catch((error: unknown) => {
            if (!(error instanceof MessageReleaseError)) throw error;
            if (this.current) {
              const seen = this.state.seen[this.current.id];
              if (seen)
                this.state.seen[this.current.id] = {
                  ...seen,
                  disposition: error.result.disposition,
                };
            }
            this.persist();
            const emitted = Object.values(this.state.outbox)
              .filter((entry) => !outboxBefore.has(entry.id))
              .map((entry) => this.outboundFromEntry(entry));
            const ids = new Set(emitted.map((message) => message.id));
            return {
              ...error.result,
              outbound: [
                ...emitted,
                ...error.result.outbound.filter((message) => !ids.has(message.id)),
              ],
            } as T;
          })
          .finally(() => {
            // Even a rejected or thrown step can have observed the end of a saved path.
            if (!this.closed && this.inbound.roots?.hasUnsavedEnds) this.saveRootPathEnds();
          });
      });
    const result = this.queue.then(run, run);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  // ---------------------------------------------------------------- public surface

  private now(): string {
    return this.clock().toISOString();
  }

  private ownKids(): string[] {
    return [...this.keysByAlg.values()].map(({ kid }) => kid);
  }

  /** Install a newer principal mandate and its optional, operation-scoped representation. */
  reloadMandate(jws?: string, representationJws?: string): Promise<MandateReloadResult> {
    return this.exclusive(async () => {
      if (this.options.gates?.authorizationGrant?.load)
        return {
          ok: false,
          code: "authorization-grant-reload-unsupported",
          reason: "authorization-server grants must be installed at startup",
        };
      const source = jws ?? this.options.mandateJws;
      if (!source) return { ok: false, reason: "no mandate configured" };
      const at = this.now();
      const result = await loadMandate(source, {
        trust: this.trust,
        actor: this.identity.actor,
        limits: this.limits,
        at,
        ...(this.statusAnswers ? { status: { kids: this.ownKids() } } : {}),
      });
      if (!result.ok) return { ok: false, reason: result.reason };
      const loaded = { ...result.loaded, jws: source };
      const { mandate } = loaded;
      let representation: typeof this.mandateRepresentation;
      if (representationJws !== undefined) {
        representation = await this.loadMandateRepresentation(representationJws, mandate, at);
        if (!representation)
          return { ok: false, reason: "representation does not match the mandate" };
      }
      const invalid = mandateWindowFailure(mandate, this.now());
      if (invalid) return { ok: false, reason: invalid };
      const saved = this.state.mandateVersions;
      const current = this.state.domain[CURRENT_MANDATE_KEY];
      const unsaved = this.savedVersionFailure(loaded);
      if (unsaved) return { ok: false, reason: unsaved };
      // A saved version may be installed again: an earlier attempt can stop after saving it.
      const resumes = saved?.[mandate.id]?.version === mandate.version;
      if (
        mandate.version <= (this.mandate?.mandate.version ?? 0) ||
        (!resumes && Object.values(saved ?? {}).some(({ version }) => mandate.version <= version))
      )
        return { ok: false, reason: "mandate version must increase" };
      if (this.isRevoked(loaded)) return { ok: false, reason: "mandate-withdrawn" };
      // Save the version first, so the ledger never holds a grant for a mandate that could
      // not be installed.
      const previousHead = this.state.ledgerAuditHead;
      const restore = () => {
        if (saved) this.state.mandateVersions = saved;
        else delete this.state.mandateVersions;
        if (current) this.state.domain[CURRENT_MANDATE_KEY] = current;
        else delete this.state.domain[CURRENT_MANDATE_KEY];
        if (previousHead) this.state.ledgerAuditHead = previousHead;
        else delete this.state.ledgerAuditHead;
      };
      this.rememberMandateVersion(loaded);
      try {
        this.persist();
      } catch {
        restore();
        return { ok: false, reason: "could not save the mandate version" };
      }
      try {
        this.record(this.mandateGrant(loaded, representationJws));
        // A failed second append must never leave a valid verification for this attempt.
        this.record(loaded.verification);
      } catch {
        restore();
        try {
          this.persist();
        } catch {
          // The saved version stays, and only this same mandate can be installed at it.
        }
        return { ok: false, reason: "could not record the mandate" };
      }
      try {
        this.persist();
      } catch {
        // The version and its rows are durable. The next save records the new ledger head.
      }
      this.installMandate(loaded);
      this.mandateRepresentation = representation;
      return { ok: true, mandate: copyData(mandate) };
    });
  }

  private async loadMandateRepresentation(
    representationJws: string,
    mandate: OwnerMandate,
    at: string,
  ): Promise<typeof this.mandateRepresentation> {
    const check = await verifyStatement(representationJws, {
      trust: this.trust,
      typ: TYP.representation,
      role: "party",
      schema: representationSchema,
      limits: this.limits,
      verifier: this.identity.actor,
      at,
    });
    const statement = check.payload;
    if (
      check.verification.outcome !== "valid" ||
      !statement ||
      check.signer?.subject !== mandate.issuer ||
      statement.party !== mandate.issuer ||
      statement.mandateId !== mandate.id ||
      statement.mandateVersion !== mandate.version ||
      statement.actor !== this.identity.actor ||
      ![...this.keysByAlg.values()].some(({ kid }) => kid === statement.actorKid) ||
      Date.parse(statement.issuedAt) > Date.parse(at) ||
      Date.parse(statement.validFrom) < Date.parse(mandate.validFrom) ||
      Date.parse(statement.validUntil) > Date.parse(mandate.validUntil) ||
      Date.parse(statement.validUntil) <= Date.parse(statement.validFrom) ||
      !statement.operations.every((op) =>
        mandate.autonomous.permissions?.some(
          ({ action, target }) => action === "use" && target === op,
        ),
      )
    )
      return undefined;
    return { jws: representationJws, statement };
  }

  private mandateGrant({ mandate, digest }: LoadedMandate, representationJws?: string) {
    return {
      type: "grant",
      id: mandate.id,
      kind: "owner-mandate",
      grantor: mandate.issuer,
      grantee: mandate.subject,
      digest,
      ...(representationJws ? { representationDigest: digestOf(representationJws) } : {}),
      validUntil: mandate.validUntil,
      at: this.now(),
    };
  }

  private installMandate(loaded: LoadedMandate & { readonly jws: string }): void {
    this.gateMemory.rememberIdentifiers("*", loaded.mandate);
    this.mandate = loaded;
    this.mandateFailure = undefined;
  }

  private rememberMandateVersion({ mandate, digest }: LoadedMandate): void {
    const saved = { version: mandate.version, digest };
    this.state.mandateVersions = { ...this.state.mandateVersions, [mandate.id]: saved };
    this.setDomain(CURRENT_MANDATE_KEY, { id: mandate.id, ...saved });
  }

  private savedVersionFailure({ mandate, digest }: LoadedMandate): string | undefined {
    const current = currentSavedMandate(this.state, () => this.auditEntries());
    return savedVersionFailure(this.state.mandateVersions, mandate, digest, current);
  }

  private async loadInitialMandate(deferRecord: boolean): Promise<void> {
    const source = this.options.mandateJws;
    if (!source) {
      this.mandateFailure = "no mandate configured";
      return;
    }
    const grant = this.options.gates?.authorizationGrant;
    const result =
      grant?.load && !this.inbound.roots
        ? await grant.load(source)
        : await loadMandate(source, {
            trust: this.trust,
            actor: this.identity.actor,
            limits: this.limits,
            at: this.now(),
            ...(this.statusAnswers ? { status: { kids: this.ownKids() } } : {}),
          });
    const recordMandate = <T extends LedgerRecord>(
      record: T,
      onRecorded?: (entry: LedgerEntry) => void,
    ) => {
      if (deferRecord) this.deferredMandateRecords.push({ record, at: this.now(), onRecorded });
      else {
        const entry = this.record(record);
        onRecorded?.(entry);
      }
    };
    if (!result.ok) {
      recordMandate(result.verification);
      this.mandateFailure = result.reason;
      return;
    }
    const { loaded } = result;
    const { mandate } = loaded;
    this.mandateFailure = this.savedVersionFailure(loaded);
    if (this.mandateFailure) return;
    const representationJws = this.options.mandateRepresentationJws;
    if (representationJws !== undefined) {
      const representation = await this.loadMandateRepresentation(
        representationJws,
        mandate,
        this.now(),
      );
      if (!representation) {
        this.mandateFailure = "representation does not match the mandate";
        return;
      }
      this.mandateRepresentation = representation;
    }
    recordMandate(loaded.verification);
    this.installMandate({ ...loaded, jws: source });
    const onGrantRecorded = grant?.load && grant.onGrantRecorded;
    recordMandate(
      this.mandateGrant(loaded, representationJws),
      onGrantRecorded && ((entry) => onGrantRecorded(loaded, entry)),
    );
    if (mandateWindowFailure(mandate, this.now()) || this.isRevoked(loaded)) return;
    this.rememberMandateVersion(loaded);
  }

  /**
   * Verified stops that are not fully applied: they wait for the current step to end, or their
   * own step failed. All work obeys them already.
   */
  private readonly waitingStops = new Set<PrincipalInstruction>();

  private get stopped(): boolean {
    return this.state.principalControl?.stopped === true || this.waitingStops.size > 0;
  }

  principalControl(): Readonly<NonNullable<RuntimeState["principalControl"]>> {
    return { sequence: 0, ...this.state.principalControl, stopped: this.stopped };
  }

  /** Apply a signed, actor-bound instruction from the pinned principal. */
  stop(instruction: string): Promise<StepResult> {
    return this.applyPrincipalInstruction("stop", instruction);
  }

  resume(instruction: string): Promise<StepResult> {
    return this.applyPrincipalInstruction("resume", instruction);
  }

  private applyPrincipalInstruction(action: "stop" | "resume", jws: string): Promise<StepResult> {
    if (this.inside.getStore()) return Promise.reject(new ReentrantCallError());
    const verify = async () => {
      const at = this.now();
      const check = await verifyStatement(jws, {
        trust: this.trust,
        typ: TYP.principalInstruction,
        role: "party",
        schema: principalInstructionSchema,
        limits: this.limits,
        verifier: this.identity.actor,
        at,
      });
      return { check, instruction: this.acceptedInstruction(action, check, at) };
    };
    // A stop is judged when it arrives and binds the step in progress, which may be waiting on an
    // adapter. Its record and the cancelled approvals follow in the queue, as for a resume.
    const arrived = action === "stop" ? verify() : undefined;
    let waiting: PrincipalInstruction | undefined;
    const stopsNow = arrived?.then(
      ({ instruction }) => {
        waiting = instruction;
        if (waiting) this.waitingStops.add(waiting);
        return !!waiting;
      },
      () => false, // The queued step below reports it.
    );
    const apply = async () => {
      const { check, instruction: accepted } = await (arrived ?? verify());
      const at = this.now();
      const digest = check.verification.protectedObject;
      // Finish an earlier stop whose own step failed. A copy of that stop asks for no more.
      const finished = this.finishStop(at);
      if (accepted && finished?.digest === digest) {
        if (waiting) this.waitingStops.delete(waiting);
        this.outbound.principalInstruction(action);
        return this.result("local", { outbound: [] });
      }
      const previous = this.state.principalControl;
      // Another instruction may have been applied since this one arrived.
      const instruction =
        accepted && this.followsPrincipalControl(action, accepted.sequence, digest, waiting)
          ? accepted
          : undefined;
      // Stops this instruction completes or supersedes, including one whose own step failed.
      const stops = [...this.waitingStops].filter(
        ({ sequence }) => instruction && sequence <= instruction.sequence,
      );
      let stoppedAt = previous?.stoppedAt;
      // Compare the principal's approvals against its instruction clock as well as ours.
      for (const { issuedAt } of stops) {
        const cutoff = instantBefore(at, issuedAt) ? issuedAt : at;
        if (!stoppedAt || instantBefore(stoppedAt, cutoff)) stoppedAt = cutoff;
      }
      const control = instruction && {
        stopped: action === "stop",
        sequence: instruction.sequence,
        ...(stoppedAt ? { stoppedAt } : {}),
      };
      if (!instruction || !control) {
        if (waiting) this.waitingStops.delete(waiting);
        this.record(check.verification);
        this.record({
          type: "principal-instruction",
          action,
          outcome: "refused",
          reason: "not-authorised",
          at,
        });
        this.persist();
        return this.result("rejected", { reason: "not-authorised", outbound: [] });
      }
      const { sequence, issuer } = instruction;
      const applied = { action, sequence, issuer, digest };
      if (control.stopped) {
        // Save the stop with what it still has to do, so that it outlives a failure to do it.
        this.state.principalControl = control;
        const pending: UnfinishedStop = { ...applied, verification: check.verification };
        this.setDomain(UNFINISHED_STOP_KEY, pending as unknown as Json);
        for (const stop of stops) this.waitingStops.delete(stop);
        this.saveState();
        this.finishStop(at);
      } else {
        // A resume finishes this for a stop that failed before it could.
        if (this.stopped) this.cancelApprovals(at);
        this.recordInstruction(applied, check.verification, at);
        this.state.principalControl = control;
        try {
          this.persist();
        } catch (error) {
          // An agent runs again only once its resume is saved.
          this.state.principalControl = previous;
          throw error;
        }
        for (const stop of stops) this.waitingStops.delete(stop);
      }
      this.outbound.principalInstruction(action);
      const run = action === "resume" ? await this.releaseWaitingAnswers() : undefined;
      if (run && this.hasCommitments02()) await this.resumeAgreementSteps(run);
      return this.result("local", {
        outbound: run?.outbound ?? [],
        ...(run?.pending && { pendingApproval: run.pending }),
      });
    };
    return stopsNow && this.statusAnswers
      ? this.statusAnswers.ahead(stopsNow, apply)
      : this.exclusive(apply);
  }

  private unfinishedStop(): UnfinishedStop | undefined {
    return this.state.domain[UNFINISHED_STOP_KEY] as unknown as UnfinishedStop | undefined;
  }

  /** Cancel the approvals of a saved stop and record it, where its own step failed to. */
  private finishStop(at: string): UnfinishedStop | undefined {
    const stop = this.unfinishedStop();
    if (!stop) return undefined;
    this.cancelApprovals(at);
    const { verification, ...applied } = stop;
    this.recordInstruction(applied, verification, at);
    delete this.state.domain[UNFINISHED_STOP_KEY];
    try {
      this.persist();
    } catch (error) {
      this.state.domain[UNFINISHED_STOP_KEY] = stop as unknown as Json;
      throw error;
    }
    return stop;
  }

  /** Record an applied instruction. After a failed attempt this adds only the missing rows. */
  private recordInstruction(
    applied: Omit<UnfinishedStop, "verification">,
    verification: UnfinishedStop["verification"],
    at: string,
  ): void {
    // Recovery drops rows that no saved state covers, so it goes before the comparison.
    this.ensureRecordWritable();
    const rows = this.auditEntries().map(({ record }) => record);
    const { digest } = applied;
    const own = (row: LedgerRecord) => row.type === "principal-instruction";
    if (rows.some((row) => own(row) && row.outcome === "applied" && row.digest === digest)) return;
    const last = rows.findLast(
      (row) => own(row) || (row.type === verification.type && row.protectedObject === digest),
    );
    if (last?.type !== verification.type) this.record(verification);
    this.record({ type: "principal-instruction", ...applied, outcome: "applied", at });
  }

  /** Each instruction has a higher number than every verified one. A failed stop may be repeated. */
  private followsPrincipalControl(
    action: "stop" | "resume",
    sequence: number,
    digest: string,
    waiting?: PrincipalInstruction,
  ): boolean {
    const applied = this.state.principalControl?.sequence ?? 0;
    if (action === "stop") return sequence > applied || this.unfinishedStop()?.digest === digest;
    return (
      sequence > applied &&
      [...this.waitingStops].every((stop) => stop === waiting || sequence > stop.sequence)
    );
  }

  /** The instruction, when the pinned principal signed it for this actor and it is current. */
  private acceptedInstruction(
    action: "stop" | "resume",
    check: Awaited<ReturnType<typeof verifyStatement<PrincipalInstruction>>>,
    at: string,
  ) {
    const instruction = check.payload;
    return instruction &&
      check.verification.outcome === "valid" &&
      check.signer?.subject === this.trust.data.owner &&
      instruction.issuer === this.trust.data.owner &&
      instruction.actor === this.identity.actor &&
      instruction.action === action &&
      this.followsPrincipalControl(
        action,
        instruction.sequence,
        check.verification.protectedObject,
      ) &&
      instantAtOrBefore(
        instruction.issuedAt,
        new Date(Date.parse(at) + this.limits.principalInstructionClockSkewMs).toISOString(),
      ) &&
      instantBefore(at, instruction.validUntil)
      ? instruction
      : undefined;
  }

  private cancelApprovals(at: string): void {
    this.dropQuestions("stopped-by-principal");
    this.state.trustHolds = {};
    for (const conv of Object.values(this.state.conversations))
      if (conv.phase === "challenged")
        this.closeLocally(conv.id, "refused", "stopped-by-principal");
    for (const pending of Object.values(this.state.pending)) this.cancelQuestion(pending, at);
    for (const digest of new Set([
      ...Object.keys(this.state.approvals),
      ...Object.keys(this.state.organisationApprovals),
    ]))
      this.clearUnusedApprovals(digest);
  }

  private clearUnusedApprovals(digest: string) {
    const owner = this.state.approvals[digest];
    if (owner && !this.state.usedApprovals[owner.id]) delete this.state.approvals[digest];
    const used = this.state.organisationApprovals[digest]?.filter(
      (approval) => this.state.usedApprovals[approval.id],
    );
    if (used?.length) this.state.organisationApprovals[digest] = used;
    else delete this.state.organisationApprovals[digest];
  }

  private cancelQuestion(pending: PendingAction, at: string): void {
    const conversation = this.state.conversations[pending.conversation];
    if (conversation && isTerminal(conversation.phase) && this.savedPlanQuestion(pending))
      this.recordAcceptanceFailure(
        pending.actionDigest,
        pending.conversation,
        "conversation-closed",
      );
    delete this.state.pending[pending.actionDigest];
    if (this.keepsRecordByPolicy()) this.clearUnusedApprovals(pending.actionDigest);
    const cont = pending.continuation as unknown as Continuation;
    if (cont.type !== "effect") return;
    const effect = this.state.effects[cont.plan.key];
    // Recovery must not pick up a plan whose approval was cancelled.
    if (effect?.status === "planned")
      this.state.effects[effect.key] = {
        ...effect,
        status: "concluded",
        conclusion: "not-executed",
        receiptSent: true,
        endedAt: at,
      };
    const task = this.state.tasks[pending.conversation];
    if (task?.status === "pending-approval")
      this.state.tasks[task.id] = { ...task, status: "denied", updatedAt: at };
  }

  private senderWindows() {
    if (this.inboundWindows) return this.inboundWindows;
    this.state.senderWindows ??= {};
    return this.state.senderWindows;
  }

  private senderWindow(key: string, now: number): number[] {
    const windows = this.senderWindows();
    const active = withinWindow(windows[key] ?? [], now, this.limits.senderWindowMs);
    if (active.length) windows[key] = active;
    else delete windows[key];
    return active;
  }

  private sharedSenderLimit(bucket: "unsigned" | "unattributed" | "duplicate"): number {
    const max = bucket === "duplicate" ? MAX_DUPLICATE_MESSAGES : MAX_UNATTRIBUTED_MESSAGES;
    return Math.min(max, this.limits.maxMessagesPerSenderWindow);
  }

  private unattributedWindowOpen(now: number): boolean {
    return this.senderWindow("unattributed", now).length < this.sharedSenderLimit("unattributed");
  }

  private chargeShared(bucket: "unsigned" | "unattributed" | "duplicate"): boolean {
    const now = this.clock().getTime();
    const active = this.senderWindow(bucket, now);
    if (active.length >= this.sharedSenderLimit(bucket)) return false;
    this.addSenderCount(bucket, active, now);
    return true;
  }

  private addSenderCount(bucket: string, active: number[], now: number): void {
    const windows = this.senderWindows();
    windows[bucket] = active;
    active.push(now);
    this.inboundCheckpointPending = true;
  }

  private refuseOversized(
    wire: unknown,
    gate: InboundGate,
    binding: string | undefined,
    bucket: "unattributed" | "unsigned",
    detail: string,
    frameDigest?: string,
  ): StepResult {
    // An oversized proof cannot establish a sender. Charge the same shared bucket
    // as a failed proof, even when the size refusal takes priority over a full window.
    if (!this.chargeShared(bucket)) {
      this.countRateRefusal(frameDigest, true);
      return this.result("rejected", { reason: "bounds-exceeded", detail, outbound: [] });
    }
    const admission = gate.arrive(wire, binding, undefined, { frame: frameDigest });
    admission.failIntegrity("bounds-exceeded", detail);
    admission.refuse("bounds-exceeded", detail);
    gate.leave();
    this.record({ type: "rejection", reason: "bounds-exceeded", detail, at: this.now() });
    // Under trust roots, the step saves its own checkpoint.
    if (!this.inbound.roots) this.persist();
    return this.result("rejected", { reason: "bounds-exceeded", detail, outbound: [] });
  }

  private async preflightSender(
    wire: unknown,
    gate: InboundGate,
    binding: string | undefined,
    options: {
      replay?: SeenEntry;
      digest?: string;
      held?: ConfigurationHold;
      frameDigest?: () => string | undefined;
    } = {},
  ): Promise<StepResult | undefined> {
    const { replay, digest, held } = options;
    const bounds = gate.wireBounds(wire);
    if (bounds?.reason === "bounds-exceeded") {
      const bucket = gate.senderHint(wire).signed ? "unattributed" : "unsigned";
      return this.refuseOversized(
        wire,
        gate,
        binding,
        bucket,
        bounds.detail,
        options.frameDigest?.(),
      );
    }
    const refuse = () => this.refuseSenderRate(digest ?? this.inbound.replayDigest(wire), held);
    if (replay) return this.chargeDuplicate(replay.senderKid) ? undefined : refuse();
    const { signed, kid } = this.inbound.senderHint(wire);
    if (!signed) return this.chargeShared("unsigned") ? undefined : refuse();

    const now = this.clock().getTime();
    const pinned =
      !this.inbound.roots && kid
        ? this.trust.resolver("actor", undefined, this.now())(kid)
        : undefined;
    const active = kid ? this.senderWindow(`key:${kid}`, now).length : 0;
    if (
      active >= this.limits.maxMessagesPerSenderWindow ||
      (!pinned && !active && this.senderCapacityReached(now))
    )
      return refuse();

    if (this.unattributedWindowOpen(now)) return undefined;

    // A public kid alone grants no discovery or full gate work. A local proof check is
    // needed to keep genuine pinned and recently verified traffic live during a flood.
    if (this.inbound.roots) return refuse();
    const localKey = pinned ?? (kid ? this.recentSenders.get(kid) : undefined);
    if (!localKey || !(await this.inbound.provesSender(wire, localKey))) return refuse();
    return undefined;
  }

  private senderCapacityReached(now: number, prefix: "key:" | "duplicate:" = "key:"): boolean {
    const pinned = this.inbound.roots
      ? undefined
      : this.trust.resolver("actor", undefined, this.now());
    let discovered = 0;
    for (const key of Object.keys(this.inboundWindows ?? this.state.senderWindows ?? {})) {
      if (!key.startsWith(prefix) || !this.senderWindow(key, now).length) continue;
      if (!pinned?.(key.slice(prefix.length))) discovered++;
    }
    return discovered >= MAX_SENDER_BUCKETS;
  }

  /**
   * The replay entries of a message (CORE-IN-2a). One that was refused at its configuration was
   * never admitted, so its id is taken only for the sender its proof establishes, or among
   * unsigned requests. An admitted id is taken for everyone: the record holds one message for it.
   */
  private replayKeys({ id, from }: AnyMessage, signed: boolean): { refused: string; id: Iri } {
    return { refused: canonicalJson([signed ? (from.actor ?? null) : null, id]), id };
  }

  private liveMessageReplay(message: AnyMessage, signed: boolean, now: number) {
    const keys = this.replayKeys(message, signed);
    return this.liveReplay(keys.refused, now) ?? this.liveReplay(keys.id, now);
  }

  private async admittedDocumentDigest(
    { configuration }: AnyMessage,
    wire: unknown,
  ): Promise<string | undefined> {
    if (!isMessagePacket(wire)) return undefined;
    const integrity = configurationById(configuration)?.integrity;
    return packetDocumentDigest(
      wire,
      integrity?.status === "selected" && integrity.mechanism === "data-integrity"
        ? "data-integrity"
        : "jws",
    );
  }

  private usageControl(wireId: string): SeenEntry["usageControl"] {
    const { gates } = this.options;
    const configuration = activeConfiguration(gates, wireId);
    const version = profileVersion(configuration, "usage-control");
    if (version === "0.1") return undefined;
    return {
      configuration: wireId,
      version,
      vocabularies: [...(configuration?.vocabularies ?? [])].sort(),
    };
  }

  private liveReplay(id: string, now: number): SeenEntry | undefined {
    const seen = this.state.seen[id];
    if (seen && Date.parse(seen.expiresAt) + this.limits.maxClockSkewMs >= now) return seen;
  }

  private settlement(accept: string) {
    return Object.values(this.state.recordMessages).find(
      (record) => record.settledAccept === accept,
    );
  }

  private settleOffer(msg: Message<"accept">, refusalReason?: ReasonCode) {
    return this.releaseAnswer(this.decideOffer(msg, refusalReason));
  }

  private agreementLive(name: Iri, conversation: Iri) {
    const status = this.currentAgreement(name, conversation)?.status;
    return status === "in-effect" || status === "pending";
  }

  private holdsLiveOffer(offer: RuntimeState["recordMessages"][string]) {
    const accept = offer.settledAccept && this.retainedMessageViews.get(offer.settledAccept);
    return (
      !!accept &&
      accept.kind === "accept" &&
      this.agreementLive(accept.body.agreement, offer.conversation)
    );
  }

  private decideOffer(msg: Message<"accept">, refusalReason?: ReasonCode, wire?: WireMessage) {
    const offer = this.state.recordMessages[msg.body.proposal]!;
    offer.settledAccept = msg.id;
    offer.settledDigest = digestOf(msg);
    const seen = this.state.seen[msg.id];
    if (wire) {
      offer.settledWire = this.inbound.replayDigest(wire);
      this.rememberInbound(msg, wire, this.now());
    } else if (seen?.wireDigest) offer.settledWire = seen.wireDigest;
    if (seen?.usageControl) {
      offer.settledUsage = digestOf(seen.usageControl);
      offer.settledConfiguration = msg.configuration;
      offer.settledUntil = msg.expiresAt;
    }
    if (refusalReason) {
      offer.refusalReason = refusalReason;
      const conv = this.mustConversation(msg.conversation);
      if (
        !isTerminal(conv.phase) &&
        !(conv.agreement && this.agreementLive(conv.agreement, conv.id))
      ) {
        this.saveConversation({
          ...conv,
          phase: "refused",
          closedReason: refusalReason,
          updatedAt: this.now(),
        });
        this.dropQuestions(refusalReason, conv.id);
      }
    }
    this.forgetReplay(msg.id);
    this.persist();
    return offer;
  }

  private async releaseAnswer(
    offer: RuntimeState["recordMessages"][string],
    rep?: RepresentationAssessment,
  ) {
    const run: PlanRun = { outbound: await this.sendAnswer(offer) };
    if (run.outbound.length && offer.performancePending)
      await this.performAgreement(offer, run, rep);
    return run;
  }

  /** Provisional answers that no binding has carried yet, oldest first. */
  private readonly provisionalAnswers = new Map<Iri, OutboxEntry>();
  /** Sends that an earlier process left open, and that this one has not tried again. */
  private readonly interruptedSends: Set<Iri>;

  /** A message belongs to its plan or to the agreement wait until publication or approval.
   * Advance the plan or remove the wait in the same write that transfers responsibility. */
  private publishingStep?: {
    key: string;
    conversation: Iri;
    plan?: SavedAgreementPlan;
    agreement?: Agreement;
    offer?: RuntimeState["recordMessages"][string];
    after?: AgreementContinuation;
    run?: PlanRun;
  };

  private finishPublishingStep(
    conversation: Iri,
    save?: (domain: RuntimeState["domain"]) => void,
    published?: { id: Iri; after?: AgreementContinuation },
  ) {
    const step =
      this.publishingStep?.conversation === conversation ? this.publishingStep : undefined;
    if (!step && !published?.after) return;
    // For a reference delivery the access journal and the outbox are saved before
    // becoming visible. Stage the step in that same snapshot, including its successor.
    const domain = save ? { ...this.state.domain } : this.state.domain;
    const conv = this.state.conversations[conversation];
    const closedBy = published && this.closedByPlan(conv, published.id) ? published.id : undefined;
    const updatedPlan = (plan: SavedAgreementPlan) => (closedBy ? { ...plan, closedBy } : plan);
    if (step?.plan) {
      const plan = updatedPlan(step.plan);
      const value = step.agreement && !step.offer ? { agreement: step.agreement, plan } : plan;
      domain[step.key] = { owner: conversation, value: value as unknown as Json };
    } else if (step) delete domain[step.key];
    // The host learns of this message from the save that released it, also after a crash.
    if (published && step?.key === `_agreementWait:${published.id}`)
      domain[`_agreementDue:${published.id}`] = { owner: conversation, value: true };
    const after = published?.after ?? step?.after;
    if (after) {
      const key = published
        ? `_agreementAfter:${published.id}`
        : step!.key.replace("_agreementWait:", "_agreementAfter:");
      const value = after.plan ? { ...after, plan: updatedPlan(after.plan) } : after;
      domain[key] = { owner: conversation, value: value as unknown as Json };
    }
    save?.(domain);
    this.state.domain = domain;
    if (step) this.publishingStep = undefined;
  }

  private closedByPlan(conv: ConversationState | undefined, message: Iri | undefined): boolean {
    const last = conv?.history.at(-1);
    return !!(
      message &&
      last?.id === message &&
      last.direction === "out" &&
      conv?.phase === last.phaseAfter &&
      isTerminal(conv.phase)
    );
  }

  private planFailureReason(decision: Pick<AuthorisationDecision, "outcome" | "reason">) {
    if (decision.outcome !== "indeterminate") return decision.reason;
    const code = this.planReasonCode(decision.reason);
    return this.passingPlanFailure(code) ||
      /^unsupported-(?:term|kind|profile|configuration|operation)$/.test(code) ||
      [
        "invalid-terms",
        "terms-not-acceptable",
        "terms-digest-mismatch",
        "structured-form-required",
        "protocol-violation",
        "mandate-invalid",
        "not-authorised",
        "prohibited",
      ].includes(code)
      ? code
      : "indeterminate-policy";
  }

  private planReasonCode(reason: string) {
    return reason.split(":", 1)[0] ?? "";
  }

  private passingPlanFailure(reason: string | undefined) {
    const code = this.planReasonCode(reason ?? "");
    return (
      this.stopped ||
      code === "stopped-by-principal" ||
      code === "budget-exceeded" ||
      code === "execution-failed" ||
      code === "record-unavailable" ||
      code === "lookup-failed" ||
      code === "missing-context" ||
      code === "indeterminate-policy"
    );
  }

  private recordAcceptanceFailure(subject: Iri, conversation: Iri, reason: string) {
    this.recordEnding({ type: "action-stopped", subject, conversation, reason, at: this.now() });
  }

  private async performAgreement(
    offer: RuntimeState["recordMessages"][string],
    run: PlanRun,
    rep?: RepresentationAssessment,
  ) {
    if (this.stopped || !offer.performancePending) return;
    const key = `_offerPerformance:${offer.settledAccept}`;
    const plan = this.getDomain(key) as unknown as SavedAgreementPlan | undefined;
    await this.runSavedPlan(key, plan, undefined, offer.conversation, run, offer, rep);
  }

  private async runSavedPlan(
    key: string,
    plan: SavedAgreementPlan | undefined,
    agreement: Agreement | undefined,
    conversation: Iri,
    run: PlanRun,
    offer?: RuntimeState["recordMessages"][string],
    rep?: RepresentationAssessment,
  ) {
    const subject = key.slice(key.indexOf(":") + 1);
    const finish = () => {
      delete this.state.domain[key];
      if (offer) delete offer.performancePending;
      this.persist();
    };
    try {
      const conv = this.selectConversation(conversation);
      const msg = this.retainedMessageViews.get(subject);
      if (offer && msg?.kind === "accept") agreement = this.state.agreements[msg.body.agreement];
      const closed = !conv || (isTerminal(conv.phase) && !this.closedByPlan(conv, plan?.closedBy));
      if (!agreement || closed || !this.agreementLive(agreement.id, conversation)) {
        this.recordAcceptanceFailure(
          subject,
          conversation,
          offer && !msg ? "items-deleted" : closed ? "conversation-closed" : "no-agreement",
        );
        finish();
        return;
      }
      if (!plan) {
        const handler = this.handlers.get(operationKey(agreement.operation));
        if (!handler?.onAgreement) {
          this.recordAcceptanceFailure(subject, conversation, "unsupported-operation");
          return;
        }
        plan = await handler.onAgreement(
          this.context(conv, msg?.kind === "accept" && !offer ? undefined : msg, rep),
          agreement,
          offer ? "offeror" : "acceptor",
        );
        this.apply(this.mustConversation(conv.id), {
          type: "agreement-requirements",
          requiredOutcomes: plan.requiredOutcomes,
          at: this.now(),
        });
        this.setDomain(
          key,
          copyData(offer ? plan : { agreement, plan }) as unknown as Json,
          conv.id,
        );
        this.persist();
      }
      while (plan.messages?.length && !this.stopped) {
        const message = plan.messages[0]!;
        const remaining: SavedAgreementPlan = { ...plan, messages: plan.messages.slice(1) };
        this.publishingStep = {
          key,
          conversation,
          run,
          plan: remaining,
          agreement,
          offer,
        };
        try {
          run.outbound.push(...(await this.performPlanMessage(conv.id, message)));
          // A step that nobody took over is still owed.
          if (this.publishingStep) return;
        } catch (error) {
          // The gate may have transferred the step to a held exact document.
          // Only passing failures leave it available for another attempt.
          if (!(error instanceof MessageReleaseError || error instanceof RejectError)) throw error;
          const reason = error instanceof MessageReleaseError ? error.result.reason : error.reason;
          if (this.publishingStep && this.passingPlanFailure(reason)) throw error;
          this.finishPublishingStep(conv.id);
        } finally {
          this.publishingStep = undefined;
        }
        this.persist();
        const saved = this.getDomain(key);
        if (!saved) return;
        plan = offer
          ? (saved as unknown as SavedAgreementPlan)
          : (saved as unknown as AgreementContinuation).plan!;
      }
      if (this.stopped) return;
      const effects = (plan.effects ?? []).filter((effect) => !this.rejectUnlistedEffect(effect));
      for (const effect of effects)
        this.planEffect(conv.id, effect, agreement.id, undefined, plan.closedBy);
      finish();
      for (const effect of effects) {
        if (this.stopped) break;
        await this.runPlannedEffect(conv.id, effect, agreement.id, run.outbound);
      }
    } catch (error) {
      if (error === this.lostWrite || error instanceof RecordRecovered) throw error;
      if (!(error instanceof MessageReleaseError))
        this.recordAcceptanceFailure(subject, conversation, "execution-failed");
      this.persist();
    }
  }

  private async sendAnswer(offer: RuntimeState["recordMessages"][string]) {
    if (this.stopped) return [];
    const accept = offer.settledAccept!;
    const saved = offer.answer && this.state.outbox[offer.answer];
    try {
      if (saved) {
        await this.statusAnswers?.readEntries([saved]);
        return [await this.sendAgain(saved)];
      }
      if (offer.refusalReason)
        return [
          await this.emit(
            offer.conversation,
            "refuse",
            { ref: accept, reason: contextReasonOf(offer.refusalReason) },
            { inReplyTo: accept, force: true },
          ),
        ];
      const agreement = Object.values(this.state.agreements).find((a) => a.acceptance === accept);
      if (!agreement) throw new Error("Missing admitted agreement");
      return [
        await this.emit(
          agreement.conversation,
          "receipt",
          { ref: offer.settledDigest!, activity: agreement.id, outcome: "completed" },
          { inReplyTo: accept, force: true, admittedAt: agreement.formedAt },
        ),
      ];
    } catch (error) {
      // Signing and sealing can fail before the gate has a release result. The
      // checkpoint already holds the decision, including the original refusal code.
      if (error === this.lostWrite || error instanceof RecordRecovered || (!saved && offer.answer))
        throw error;
      return [];
    }
  }

  private async releaseWaitingAnswers(received?: Iri) {
    const run: PlanRun = { outbound: [] };
    for (const offer of Object.values(this.state.recordMessages)) {
      if (!offer.settledAccept || offer.settledAccept === received) continue;
      if (!offer.answer) {
        const answer = await this.releaseAnswer(offer);
        run.outbound.push(...answer.outbound);
        run.pending ??= answer.pending;
      } else if (offer.performancePending) {
        // Once the receipt went out, only an explicit retry can resume a
        // failed handler or step. A repeat of its acceptance uses releaseAnswer.
        if (received !== undefined) continue;
        await this.performAgreement(offer, run);
      }
    }
    return run;
  }

  private chargeSender(message: AnyMessage | undefined, kid?: string, replayId?: Iri): boolean {
    if (message) {
      const keys = this.replayKeys(message, !!kid);
      if (replayId === keys.id || replayId === keys.refused) return true; // Charged at preflight.
      if (
        this.liveMessageReplay(message, !!kid, this.clock().getTime()) ||
        (message.kind === "accept" && this.ownOffer(message) && this.settlement(message.id))
      ) {
        // Preflight reserved the last unsigned slot before the message id was known.
        if (!kid) this.state.senderWindows?.unsigned?.pop();
        return this.chargeDuplicate(kid);
      }
    }
    return !kid || this.chargeVerifiedSender(kid, "key:", this.limits.maxMessagesPerSenderWindow);
  }

  private chargeDuplicate(kid?: string): boolean {
    return kid
      ? this.chargeVerifiedSender(
          kid,
          "duplicate:",
          Math.min(MAX_DUPLICATE_MESSAGES, this.limits.maxMessagesPerSenderWindow),
        )
      : this.chargeShared("duplicate");
  }

  private chargeVerifiedSender(kid: string, prefix: "key:" | "duplicate:", max: number): boolean {
    const now = this.clock().getTime();
    const bucket = `${prefix}${kid}`;
    const active = this.senderWindow(bucket, now);
    if (
      active.length >= max ||
      (!active.length &&
        (this.inbound.roots || !this.trust.resolver("actor", undefined, this.now())(kid)) &&
        this.senderCapacityReached(now, prefix))
    )
      return false;
    this.addSenderCount(bucket, active, now);
    return true;
  }

  private rememberSender(key: PinnedKey): void {
    if (this.trust.resolver("actor", undefined, this.now())(key.kid)) return;
    this.recentSenders.delete(key.kid);
    this.recentSenders.set(key.kid, key);
    if (this.recentSenders.size > MAX_SENDER_BUCKETS) {
      const oldest = this.recentSenders.keys().next().value;
      if (oldest !== undefined) this.recentSenders.delete(oldest);
    }
  }

  private async checkInboundIntegrity(
    gate: InboundGate,
    wire: unknown,
    meta: ReceiveMetadata,
    answersOurs: (id: Iri) => boolean,
    replayId?: Iri,
  ): Promise<IntegrityResult> {
    let verified = false;
    let failure: VerificationResult | undefined;
    const checked = await gate.verifyIntegrity(wire, meta, answersOurs, {
      allowDiscovery: () => this.unattributedWindowOpen(this.clock().getTime()),
      recordFailure: (verification) => {
        failure = verification;
      },
      verified: (key) => {
        verified = true;
        if (!gate.roots) this.rememberSender(key);
      },
      answered: (looked) => this.forgetEndedSenders(looked.answers, looked.forgotten),
      charge: (message, kid) => this.chargeSender(message, kid, replayId),
      duplicateReceipt: (message) => this.repeatedAnswer(message),
      late: (message) =>
        (message.kind === "accept" && this.ownOffer(message)) ||
        this.repeatedAnswer(message) ||
        !!this.finalAnswer(message),
    });
    if (verified || checked.ok || checked.rateRefused) return checked;
    const { signed, kid } = gate.senderHint(wire);
    if (signed) {
      // Evict a cached key only when this message proves possession of it (its directory
      // entry was withdrawn). A forged hint naming someone else's kid must not evict them.
      const cached = kid ? this.recentSenders.get(kid) : undefined;
      if (kid && cached && (await gate.provesSender(wire, cached))) this.recentSenders.delete(kid);
      if (checked.revokedKid) await this.forgetDiscoveredSender(gate, wire, checked.revokedKid);
      if (!this.chargeShared("unattributed")) return INBOUND_RATE_REFUSAL;
    }
    if (failure) this.record(failure);
    return signed ? { ...checked, unverified: true } : checked;
  }

  private countRateRefusal(wireDigest: string | undefined, oversized = false): void {
    const at = this.now();
    this.pendingRateRefusals ??= {
      count: 0,
      firstAt: at,
      lastAt: at,
      sizeCount: 0,
      details: [],
    };
    const pending = this.pendingRateRefusals;
    pending.count = Math.min(pending.count + 1, Number.MAX_SAFE_INTEGER);
    pending.lastAt = at;
    if (oversized) pending.sizeCount = Math.min(pending.sizeCount + 1, pending.count);
    if (wireDigest) {
      if (pending.details.length === MAX_RATE_REFUSAL_DETAILS) pending.details.shift();
      pending.details.push({ wireDigest, at });
    }
    this.inboundCheckpointPending = true;
  }

  private refuseSenderRate(wireDigest: string | undefined, held?: ConfigurationHold): StepResult {
    // A recorded answer gets its own decision on the held subject in finishHold.
    if (!held) {
      this.inbound.rateRefused(this.presentationSink);
      this.countRateRefusal(wireDigest);
    }
    // Every message now counted has left the window by then.
    const retryAfter = new Date(this.clock().getTime() + this.limits.senderWindowMs).toISOString();
    return this.result("rejected", {
      reason: "bounds-exceeded",
      rateRefused: true,
      retryAfter,
      outbound: [],
    });
  }

  /**
   * Local owner action: stop honouring the current mandate. The revocation is persisted
   * (mandate id + version, and digest), so reopening the state or reloading the same — or
   * an older — mandate cannot silently restore it. A re-issued mandate with a higher version
   * is required to act again.
   */
  revokeMandate(): Promise<{ revoked: boolean; id?: Iri; version?: number }> {
    const revoke = async () => {
      const m = this.mandate;
      if (!m) return { revoked: false };
      this.markRevoked(m);
      this.persist();
      return { revoked: true, id: m.mandate.id, version: m.mandate.version };
    };
    return this.statusAnswers ? this.statusAnswers.revokeOwn(revoke) : this.exclusive(revoke);
  }

  private markRevoked(m: LoadedMandate): void {
    if (!this.isRevoked(m)) {
      this.state.revokedMandates = [
        ...this.state.revokedMandates,
        { id: m.mandate.id, version: m.mandate.version, digest: m.digest, at: this.now() },
      ];
    }
    this.record({
      type: "mandate-revoked",
      mandate: m.mandate.id,
      version: m.mandate.version,
      digest: m.digest,
      at: this.now(),
    });
  }

  /**
   * Obey a signed withdrawal as soon as it is handed over, without waiting for the place the
   * mandate names. It can be about this agent's mandate, about one that another party showed,
   * or about the `mandate` given with it. False when it withdraws none of these.
   */
  submitMandateWithdrawal(jws: string, mandate?: string): Promise<boolean> {
    return this.statusAnswers
      ? this.statusAnswers.withdraw(jws, mandate, () => this.persist())
      : this.exclusive(async () => false);
  }

  private mandateStatusHost(): MandateStatusHost {
    const { actor, party = actor } = this.identity;
    return {
      actor,
      party,
      trust: this.trust,
      limits: this.limits,
      now: () => this.now(),
      record: (r) => this.record(r),
      own: () =>
        this.mandate && {
          mandate: this.mandate.jws,
          digest: this.mandate.digest,
          party,
          actor,
          kids: this.ownKids(),
        },
      revoked: (digest) =>
        digest === undefined
          ? !!this.mandate && this.isRevoked(this.mandate)
          : this.state.revokedMandates.some((r) => r.digest === digest),
      revoke: () => this.mandate && this.markRevoked(this.mandate),
      conversation: (id) => this.state.conversations[id],
      domain: () => this.state.domain,
      get: (key) => this.getDomain(key),
      set: (key, value, owner) => this.setDomain(key, value as Json, owner),
      inTurn: () => !!this.inside.getStore(),
      exclusive: (turn) => this.exclusive(turn),
    };
  }

  /** Whether a mandate is loaded, revoked, or why it failed to load. */
  mandateStatus(): { loaded: boolean; revoked: boolean; failure?: string } {
    return {
      loaded: this.mandate !== undefined,
      revoked: this.mandate ? this.isRevoked(this.mandate) : false,
      ...(this.mandateFailure ? { failure: this.mandateFailure } : {}),
    };
  }

  /** Digest of the verified, currently valid and unrevoked owner mandate. */
  activeMandateDigest(): string | undefined {
    const mandate = this.mandate;
    if (mandate && !this.isRevoked(mandate) && !mandateWindowFailure(mandate.mandate, this.now()))
      return mandate.digest;
  }

  private isRevoked({ digest, mandate: { id, version } }: LoadedMandate): boolean {
    return this.isWithdrawn({ digest, id, version });
  }

  private isWithdrawn({ digest, id, version }: Omit<MandateRevocation, "at">): boolean {
    return (
      !!this.statusAnswers?.wasWithdrawn(digest) ||
      this.state.revokedMandates.some(
        (r) => r.digest === digest || (r.id === id && version <= r.version),
      )
    );
  }

  description(extensions?: JsonObject): ImplementationDescription {
    return copyData({
      ...this.#implementation.statement.description,
      policyModule: this.describedPolicyModule(),
      ...(extensions ? { extensions } : {}),
    });
  }

  get implementationStatementDigest(): string {
    return this.#implementation.digest;
  }

  /** Host-only registration. A tool becomes callable after its signed activation is recorded. */
  installHandler(handler: OperationHandler): Promise<void> {
    const description = copyData(handler.description);
    const key = operationKey(description);
    const profile = this.snapshotContentProfile(handler);
    return this.exclusive(async () => {
      if (this.closed) throw new Error("Cannot install a handler in a closed runtime");
      if (this.handlers.has(key)) throw new Error(`Operation handler already installed: ${key}`);
      const current = this.#implementation.statement;
      const updated = await this.signImplementation(
        {
          ...current.description,
          policyModule: this.describedPolicyModule(),
          operations: [...current.description.operations, description],
        },
        [...current.tools.operations, key],
      );
      this.ensureRecordWritable();
      this.appendImplementation(updated);
      this.#implementation = updated;
      this.registerHandler(key, handler, profile);
      this.protocolVocabulary = this.descriptionVocabulary(updated.statement.description);
      this.gateMemory.rememberIdentifiers("*", description);
      this.persist();
    });
  }

  private principalMatches(actor: unknown, party: unknown): boolean {
    return (
      actor === this.identity.actor &&
      (this.identity.party === undefined || party === this.identity.party)
    );
  }

  private checkSavedPrincipal(): void {
    const saved = this.getDomain(PRINCIPAL_KEY) as { actor?: unknown; party?: unknown } | undefined;
    if (saved !== undefined && !this.principalMatches(saved?.actor, saved?.party))
      throw new Error(
        `Cannot open the runtime for ${this.identity.actor}: the saved state belongs to another principal`,
      );
  }

  /** Claim an existing snapshot only when it names this principal or has local proof. */
  private async claimPrincipal(): Promise<void> {
    const { actor, party } = this.identity;
    const entries = this.auditEntries();
    const checkpoint = checkpointedImplementation(entries);
    const activations = [
      ...(checkpoint ? [checkpoint] : []),
      ...entries.filter(
        ({ record }) => record.type === "implementation-statement" && record.producer !== "core",
      ),
    ];
    const verified = new Set<string>();
    const { ledgerAuditHead } = this.state;
    const localKeys = [
      ...this.keysByAlg.values(),
      ...(this.options.gateKey ? [this.options.gateKey] : []),
    ];
    let ledgerProvesPrincipal = false;
    let ledgerOmitsParty = false;
    for (const entry of activations) {
      const jws = entry.record.jws;
      if (typeof jws !== "string" || verified.has(jws)) continue;
      const statement = await this.readImplementationRecord(entry);
      if (!statement) continue;
      const describedParty = statement.description.onBehalfOf;
      if (
        statement.issuer !== actor ||
        (describedParty !== undefined && !this.principalMatches(statement.issuer, describedParty))
      )
        throw new Error(
          `Cannot open the runtime for ${actor}: the saved ledger belongs to another principal`,
        );
      verified.add(jws);
      if (describedParty === undefined && party !== actor) {
        ledgerOmitsParty = true;
      } else if (
        ledgerAuditHead &&
        entry.seq <= ledgerAuditHead.seq &&
        localKeys.some(({ kid }) => kid === statement.key)
      ) {
        ledgerProvesPrincipal = true;
      }
    }
    if (this.getDomain(PRINCIPAL_KEY) !== undefined) return;

    const prefix = ledgerAuditHead && entries.filter(({ seq }) => seq <= ledgerAuditHead.seq);
    const paired =
      ledgerProvesPrincipal &&
      ledgerAuditHead &&
      ledgerAuditHead.seq > 0 &&
      prefix &&
      verifyLedgerAtHead(prefix, ledgerAuditHead).ok;
    if ((!this.loadedFresh || entries.length > 0) && !paired) {
      let proven = false;
      if (!this.options.gates?.trustRoots)
        for (const entry of Object.values(this.state.outbox)) {
          const proof = isMessagePacket(entry.wire)
            ? encodeMessageProof(entry.wire)
            : entry.wire.format === "awp-jws-compact/0.1"
              ? entry.wire.jws
              : undefined;
          if (!proof) continue;
          const read = await verifyRecordedMessage(proof, this.trust, entry.createdAt);
          if (!read || !localKeys.some(({ kid }) => kid === read.pinned.kid)) continue;
          if (!this.principalMatches(read.message.from.actor, read.message.from.onBehalfOf))
            throw new Error(
              `Cannot open the runtime for ${actor}: the saved state belongs to another principal`,
            );
          proven = true;
        }
      if (!proven && ledgerOmitsParty)
        throw new Error(
          `Cannot open the runtime for ${actor}: the saved ledger belongs to another principal`,
        );
      if (!proven)
        throw new Error(
          `Cannot open the runtime for ${actor}: the saved state has no proof of its principal`,
        );
    }
    this.setDomain(PRINCIPAL_KEY, { actor, ...(party ? { party } : {}) });
  }

  private async signImplementation(
    description: ImplementationDescription,
    operations: readonly string[],
  ): Promise<SignedImplementation> {
    const body = copyData({
      issuer: this.identity.actor,
      key: this.#implementationKey.kid,
      core: this.options.core ?? { kind: "undeclared" as const },
      description,
      tools: {
        operations: [...operations].sort(),
        effects: [...this.effectAdapters.keys()].sort(),
      },
    });
    const statement = { id: derivedUrn("implementation", body), ...body };
    return {
      statement,
      digest: digestOf(statement),
      jws: await signCompact(this.#implementationKey, TYP.implementation, statement),
    };
  }

  private buildRuntimeDescription(): ImplementationDescription {
    const implemented = Object.values(CONFIGURATIONS)
      .filter((c) => alternativeInstalled(this.options.gates ?? {}, c.id))
      // Entry email is advertised only by hosts that explicitly enable it.
      .filter((c) => c.id !== CONFIG_ENTRY_EMAIL || this.options.accepted.includes(c.id))
      .filter(
        (c) =>
          c.id !== CONFIG_TRANSPORT_DIRECT_HTTP_LIVE ||
          this.options.bindings?.some((binding) => c.bindings.includes(binding.id)),
      )
      .filter(
        (c) =>
          !c.id.includes("#config/settlement-") ||
          (this.options.accepted.includes(c.id) &&
            c.id.includes(`/settlement-${this.options.settlement?.id}/`)),
      )
      .filter(
        (c) =>
          this.options.accepted.includes(c.id) ||
          (c.status === "executable" &&
            c.integrity.status === "selected" &&
            this.keysByAlg.has(c.integrity.alg)),
      )
      .map((c) => c.id);
    return buildDescription({
      actor: this.identity.actor,
      ...(this.identity.party ? { party: this.identity.party } : {}),
      ...(this.identity.operator ? { operator: this.identity.operator } : {}),
      implemented,
      accepted: this.options.accepted,
      operations: [...this.handlers.values()].map((h) => h.description),
      bindings: this.options.bindings ?? [{ id: "direct-local/0.1" }],
      policyModule: this.describedPolicyModule(),
      ...(this.recordPolicy ? { recordPolicy: this.recordPolicy } : {}),
      conformance: this.options.conformance ?? [],
    });
  }

  /** The configured description address is advertised as an unverified email hint. */
  emailDescriptionAddress(): string | undefined {
    const address = this.identity.descriptionUrl;
    return typeof address === "string" &&
      address.length <= 200 &&
      isAgentDescriptionAddress(address)
      ? address
      : undefined;
  }

  private describedPolicyModule(): DescribedPolicyModule {
    const { policyProfile, evaluator, status } = this.policyModule();
    return { policyProfile, evaluator, status };
  }

  /**
   * The selected policy module as described to peers and operators: the shared policy
   * profile, the evaluator (name/version/interface) and its CURRENT availability (re-checked
   * now; a long-running agent reports a replaced or removed evaluator as unavailable).
   */
  policyModule(): DescribedPolicyModule & { reason?: string } {
    const engine = this.options.policyEngine ?? solidOdrlEngine;
    const a = engine.availability?.() ?? { status: "ready" as const };
    return {
      policyProfile: POLICY_PROFILE,
      evaluator: engine.module ?? { name: engine.id, version: "unknown", interface: "unknown" },
      status: a.status,
      ...(a.status === "unavailable" ? { reason: a.reason } : {}),
    };
  }

  conversation(id: Iri): ConversationState | undefined {
    return this.state.conversations[id];
  }

  conversations(): readonly ConversationState[] {
    return Object.values(this.state.conversations);
  }

  reportPrice(statement: string): Promise<string> {
    return this.exclusive(async () => {
      const fact = this.gateMemory.facts.get(statement);
      if (!fact?.statement?.payment || fact.claimType !== "invoice")
        throw new TypeError("No admitted price to report");
      const facts = liftPaymentObjects(await readPaymentObjects(fact.statement.payment));
      const text = `The cheapest available price is ${facts.amount} ${facts.currency}.`;
      this.options.gates?.sink?.emit({
        part: "core",
        kind: "propose",
        caption: "The agent answers the price question from the admitted quote.",
        chat: { who: "agent", text },
        settlementFacts: facts,
      });
      return text;
    });
  }

  paymentApprovalBinding(digest: string): PaymentApprovalBinding | undefined {
    const pending = this.state.pending[digest];
    if (pending?.intent.action !== "pay") return undefined;
    const facts = PaymentFacts.fromIntent(
      pending.intent,
      this.identity.party ?? this.identity.actor,
      this.now(),
    );
    if (!facts.agreement) return undefined;
    const taskBudget = pending.releaseBinding?.paymentBudget;
    return {
      termsDigest: facts.agreement,
      orderDigest: paymentDigest(facts),
      ...(taskBudget ? { taskBudget: { ...taskBudget } } : {}),
    };
  }

  heldPaymentAgreement(digest: string): PaymentAgreementNode | undefined {
    const agreement = Object.values(this.state.agreements).find((a) => a.termsDigest === digest);
    const offer = agreement && this.state.recordMessages[agreement.offer];
    const acceptance = agreement && this.state.recordMessages[agreement.acceptance];
    const sourceOffer = agreement && this.paymentOffers.get(agreement.termsDigest);
    return agreement && offer?.jws && acceptance?.jws && sourceOffer
      ? PaymentAgreementNode.fromRecord(agreement, {
          offer: offer.jws,
          acceptance: acceptance.jws,
          offerNode: sourceOffer,
        })
      : undefined;
  }

  /** In-process protocol carriage still admits a complete signed RDF message through all five checks.
   * This host-only ingress has no core dispatch and cannot execute an effect.
   */
  async admitSettlementMessage(wire: WireMessage): Promise<AnyMessage | StepResult> {
    if (this.inbound.roots) return this.unsupportedRoots();
    const result = await this.queueSettlementMessage(wire);
    if ("disposition" in result) {
      if (result.disposition === "duplicate") return result;
      if (result.reason === "bounds-exceeded")
        throw new RejectError("bounds-exceeded", "bounds-exceeded", result);
      const reason =
        result.disposition === "pending-approval"
          ? "approval-required"
          : "unsupported-configuration";
      throw new RejectError(reason, reason);
    }
    return result;
  }

  private queueSettlementMessage(wire: WireMessage, decision?: ConfigurationDecision) {
    const admitted = this.settlementIngress.then(async () => {
      const evaluation: { refused?: () => void } = {};
      try {
        const result = await this.admitSettlementMessageInner(wire, decision, evaluation);
        // Preflight handles size refusals itself and defers flood counts to the next checkpoint.
        if (
          "disposition" in result &&
          result.disposition === "rejected" &&
          result.reason !== "bounds-exceeded"
        ) {
          evaluation.refused?.();
          this.persist();
        }
        return result;
      } catch (error) {
        if (error instanceof RejectError || error instanceof SettlementError)
          evaluation.refused?.();
        this.persist();
        throw error;
      }
    });
    this.settlementIngress = admitted.then(
      () => undefined,
      () => undefined,
    );
    return admitted;
  }

  private async settlementReplayIdentity(
    wire: WireMessage,
    { message, signedBy }: Extract<IntegrityResult, { ok: true }>,
  ) {
    const documentDigest = await this.admittedDocumentDigest(message, wire);
    return {
      key: this.replayKeys(message, !!signedBy).refused,
      entry: {
        digest: digestOf(message),
        ...(documentDigest ? { documentDigest } : {}),
        ...(signedBy ? { senderKid: signedBy.kid } : {}),
        expiresAt: message.expiresAt,
        conversation: message.conversation,
        disposition: "rejected" as const,
        responses: [],
      },
    };
  }

  private async recoverSettlementReplay(hold: ConfigurationHold) {
    // Older snapshots retained only the wire. Verify it without a second sender charge.
    const checked = await this.inbound.verifyIntegrity(
      hold.wire,
      { binding: hold.binding },
      () => false,
    );
    if (!checked.ok || checked.message.id !== hold.messageId) return undefined;
    const replay = await this.settlementReplayIdentity(hold.wire, checked);
    return replay.entry.digest === hold.intent.parameters.message ? replay : undefined;
  }

  private async admitSettlementMessageInner(
    wire: WireMessage,
    decision: ConfigurationDecision | undefined,
    /** Set once the message is evaluated, to save a refusal for its retries (CORE-IN-2a). */
    evaluation: { refused?: () => void },
  ): Promise<AnyMessage | StepResult> {
    const gate = new InboundGate({
      identity: this.identity,
      trust: this.trust,
      limits: this.limits,
      now: () => this.now(),
      record: (r) => this.record(r),
      gate: this.options.gates ?? {},
      memory: this.gateMemory,
      agreementTerms: () => ({ purpose: "urn:purpose:valuation" }),
      configurationFloor: (msg) => this.configurationFloor(msg),
    });
    const held = decision?.held;
    const refused = await this.preflightSender(wire, gate, "direct-local/0.1", { held });
    if (refused) return refused;
    const checked = await this.checkInboundIntegrity(
      gate,
      wire,
      { binding: "direct-local/0.1" },
      () => false,
    );
    if (!checked.ok && checked.rateRefused)
      return this.refuseSenderRate(this.inbound.replayDigest(wire), held);
    const admission = gate.arrive(wire, "direct-local/0.1", checked.message, {
      messageId: held?.messageId,
      verified: checked.ok
        ? digestOf(checked.message)
        : held
          ? String(held.intent.parameters.message)
          : undefined,
    });
    if (held) gate.bindVerifiedConfiguration(String(held.intent.parameters.offered));
    if (!checked.ok) {
      admission.failIntegrity(checked.reason, checked.detail);
      admission.refuse(checked.reason, checked.detail);
      throw new RejectError(checked.reason, checked.reason);
    }
    const message = checked.message;
    const now = this.clock().getTime();
    const settlementReplay = await this.settlementReplayIdentity(wire, checked);
    const replay = settlementReplay.entry;
    const seen = this.liveMessageReplay(message, !!checked.signedBy, now);
    if (seen) {
      // An identical retry is not evaluated again, so it gets no verdict and no outcome.
      if (sameDelivery(seen, replay)) {
        this.record({
          type: "duplicate",
          message: message.id,
          interrupted: false,
          at: this.now(),
        });
        this.persist();
        return {
          disposition: "duplicate",
          messageId: message.id,
          kind: message.kind,
          conversation: message.conversation,
          outbound: [],
          decisions: [],
        };
      }
      const detail = "The protocol message identifier was used for different content.";
      admission.failIntegrity("replay-conflict", detail);
      admission.refuse("replay-conflict");
      throw new RejectError("replay-conflict", detail);
    }
    if (
      message.kind !== "receipt" ||
      !this.options.accepted.includes(message.configuration) ||
      message.body.observed?.suite !== this.options.settlement?.id
    )
      throw new SettlementError("evidence-invalid");
    this.pruneSeen(now);
    if (this.replaySetFull()) {
      const detail = "replay set is full; refusing new input";
      admission.failIntegrity("capacity", detail);
      admission.refuse("capacity", detail);
      throw new RejectError("capacity", detail);
    }
    if (
      !decision &&
      Object.values(this.state.configurationHolds ?? {}).some(
        (hold) => hold.messageId === message.id && hold.intent.parameters.message === replay.digest,
      )
    )
      gate.awaitChange();
    admission.passIntegrity(checked);
    // CORE-IN-2a: whatever refuses the message from here on, a retry of it is a duplicate.
    const saveRefusal = () => {
      this.state.seen[settlementReplay.key] = settlementReplay.entry;
    };
    if (!held) evaluation.refused = saveRefusal;
    const senderBlocked = checked.signedBy
      ? this.senderBlock(message, checked.signedBy, this.now())
      : undefined;
    if (senderBlocked) {
      this.recordBlockedSender(gate, senderBlocked);
      throw new RejectError("not-authorised", "The principal blocked this sender.");
    }
    const blocked = await this.checkInboundConfiguration(
      message,
      digestOf(message),
      wire,
      checked.signedBy,
      {
        gate,
        admission,
        meta: { binding: "direct-local/0.1" },
        settlement: true,
        settlementReplay,
      },
      decision,
    );
    if (blocked) {
      if (decision?.approve === false) evaluation.refused = saveRefusal;
      return blocked;
    }
    evaluation.refused = saveRefusal;
    const conv = openConversation({
      id: message.conversation,
      role: "responder",
      peer: { actor: message.from.actor, party: message.from.onBehalfOf },
      configuration: message.configuration,
      at: this.now(),
    });
    await admission.source(message);
    const evidence = (message.evidence ?? []).find((e) => {
      if (!isClaimEvidence(e)) return false;
      const c = unverifiedEvidenceClaim(e);
      return c.claimType === "settlement-object" || c.claimType === "settlement-key";
    });
    const assessed = evidence
      ? await gate.assessClaim(evidence, message.from.onBehalfOf)
      : undefined;
    if (!assessed || assessed.verdict !== "pass") {
      const reason =
        assessed?.reason === "evidence-invalid" || assessed?.reason === "unknown-key"
          ? "evidence-invalid"
          : "source-not-authoritative";
      admission.refuse(reason, "The protocol source statement is not authoritative.");
      throw new SettlementError(reason);
    }
    const result = await admission.complete(conv, message);
    if (!result.ok) throw new RejectError(result.reason, result.reason);
    const claim = assessed.claim;
    if (
      !evidence ||
      !admission.allowsEvidence(evidence) ||
      !claim ||
      claim.issuer !== message.from.onBehalfOf ||
      claim.subject !== message.from.onBehalfOf ||
      !this.gateMemory.facts.has(String(claim.id)) ||
      claim.objectDigest !== digestOf(message.body.observed)
    )
      throw new SettlementError("source-not-authoritative");
    if (checked.signedBy?.party === claim.issuer)
      this.rememberConfiguration(
        claim.issuer,
        message.configuration,
        admission.approvedUnknownConfigurationFloor,
      );
    this.record({
      type: "settlement-message-admitted",
      message: message.id,
      ...this.inConversation(message.conversation),
      objectDigest: claim.objectDigest,
      at: this.now(),
    });
    this.state.seen[message.id] = { ...replay, disposition: "accepted", responses: [] };
    this.persist();
    return message;
  }

  async receivedPaymentOrder(id: string): Promise<{
    facts: PaymentFacts;
    payer: string;
    objects: import("../settlement/types.js").ProtocolObjects;
  }> {
    const retained = this.state.recordMessages[id];
    if (
      !retained?.jws ||
      retained.direction !== "in" ||
      this.state.seen[id]?.disposition !== "accepted"
    )
      throw new TypeError("No admitted provider order");
    const message = (await verifyRecordedMessage(retained.jws, this.trust, this.now()))?.message;
    if (
      message?.kind !== "invoke" ||
      message.body.operation.id !== "urn:op:payment" ||
      message.to?.party !== this.identity.party
    )
      throw new TypeError("Order is not addressed to this provider");
    const suite = this.options.settlement;
    const objects =
      suite && suite.id !== "rdf-order"
        ? readCarried(message.body.input, suite)
        : await readPaymentObjects(message.body.input);
    const facts = suite ? suite.lift(objects) : liftPaymentObjects(objects);
    if (!facts.payer || facts.payer !== message.from.onBehalfOf)
      throw new TypeError("Order payer is not the authenticated principal");
    if (
      !(await verifyPaymentProofs(
        facts,
        this.trust,
        this.now(),
        this.options.gates?.agreementCredential,
        message.configuration === alternativeWireId("commitments-agreement-credential"),
        this.statusAnswers ? statusMandateSchema : undefined,
      ))
    )
      throw new TypeError("Payment agreement proofs or acceptance authority do not verify");
    this.record({
      type: "payment-agreement-proofs-verified",
      ...this.inConversation(message.conversation),
      agreement: facts.agreement,
      order: facts.id,
      at: this.now(),
    });
    return { facts, payer: facts.payer, objects };
  }

  agreements(): readonly Agreement[] {
    return Object.values(this.state.agreements).map(
      ({ crossingEligible: _eligible, ...agreement }) => agreement,
    );
  }

  effectStates(): readonly EffectState[] {
    return Object.values(this.state.effects);
  }

  pendingApprovals(): ReadonlyArray<{
    actionDigest: string;
    intent: ActionIntent;
    conversation: Iri;
    /** The prepared message that this approval releases, if it exists already. */
    message?: Iri;
  }> {
    return [
      ...Object.values(this.state.pending).map((p) => {
        const { type, message } = p.continuation as { type?: string; message?: { id: Iri } };
        return {
          actionDigest: p.actionDigest,
          intent: copyData(p.intent),
          conversation: p.conversation,
          ...(type === "release-message" &&
            message &&
            this.commitments02(p.conversation) && { message: message.id }),
        };
      }),
      ...Object.entries(this.state.configurationHolds ?? {})
        .filter(([, hold]) => instantBefore(this.now(), hold.expiresAt))
        .map(([actionDigest, { intent }]) => ({
          actionDigest,
          intent: copyData(intent),
          conversation: intent.conversation,
        })),
    ];
  }

  /** Approval requests addressed to this runtime's principal, awaiting their decision. */
  pendingIncomingNamedApprovals(): readonly PendingNamedApproval[] {
    const at = this.now();
    return Object.values(this.state.namedApprovalInbox ?? {})
      .filter((request) => !request.answer && instantBefore(at, request.expiresAt))
      .map(({ configuration: _configuration, answer: _answer, ...request }) => request);
  }

  /** Sign a pending request after the local principal approves it. Return the same proof on retry. */
  approveNamedApproval(requestId: Iri): Promise<string | undefined> {
    if (this.inbound.roots)
      return Promise.reject(
        new RejectError("unsupported-configuration", "Trust roots approvals are unavailable."),
      );
    return this.exclusive(async () => {
      const at = this.now();
      const inbox = this.state.namedApprovalInbox;
      const request = inbox && Object.hasOwn(inbox, requestId) ? inbox[requestId] : undefined;
      if (!request || this.stopped || !instantBefore(at, request.expiresAt)) return;
      // An approval lets another agent act, so it needs this agent's mandate to be in force.
      await this.statusAnswers?.readOwn(requestId);
      if (this.stopped || this.statusAnswers?.refusal(requestId)) {
        this.persist();
        return;
      }
      if (request.answer) return request.answer;
      const integrity = configurationById(request.configuration)?.integrity;
      const key = integrity?.status === "selected" && this.keysByAlg.get(integrity.alg);
      const signer = this.identity.party;
      if (!key || !signer) return;
      const answer = await signCompact(key, ORGANISATION_APPROVAL_TYP, {
        type: "OrganisationApproval",
        id: this.newId(),
        signer,
        actor: request.requester,
        conversation: request.conversation,
        actionDigest: request.actionDigest,
        issuedAt: at,
        validUntil: request.expiresAt,
      });
      if (!instantBefore(this.now(), request.expiresAt)) return;
      if (this.stopped || this.statusAnswers?.refusal(requestId)) return;
      inbox![requestId] = { ...request, answer };
      this.persist();
      return answer;
    });
  }

  /** Queue private approval requests. The provider receives the prompt and current route at send time. */
  pendingNamedApprovalRequests(): Promise<readonly NamedApprovalRequest[]> {
    return this.exclusive(async () => {
      const requests: NamedApprovalRequest[] = [];
      if (this.stopped) return requests;
      for (const pending of Object.values(this.state.pending)) {
        if (!pending.namedApproval || actionDigest(pending.intent) !== pending.actionDigest)
          continue;
        await this.refreshApprovalActors(pending.intent);
        // A stop can arrive during any wait here, and then no request may go out.
        if (this.stopped) break;
        const at = this.now();
        const rule = this.namedApprovalRule(pending, at);
        if (!rule?.people?.length) continue;
        const approvals = this.designatedApprovals(pending.intent, rule, at);
        if (approvals.state !== "missing") continue;
        const input = namedApprovalInputSchema.safeParse({
          action: pending.intent.action,
          actionDigest: pending.actionDigest,
          count: rule.count,
        });
        if (!input.success) continue;
        const configuration = this.approvalConfiguration(pending.conversation);
        const integrity = configurationById(configuration ?? "")?.integrity;
        const key = integrity?.status === "selected" && this.keysByAlg.get(integrity.alg);
        for (const party of new Set(rule.people)) {
          if (approvals.valid.some((approval) => approval.signer === party)) continue;
          const actors = new Set(
            this.namedApprovalRouteCandidates(party).map(({ subject }) => subject),
          );
          if (!configuration || !key || !actors.size) {
            this.recordNamedApprovalHold(pending.actionDigest, pending.conversation, party);
            continue;
          }
          for (const actor of actors) {
            const lastAnswer = this.lastNamedApprovalAnswer(pending.actionDigest, party);
            const existing = Object.values(this.state.outbox).find((entry) => {
              const message = entry.message;
              return (
                entry.namedApproval?.actionDigest === pending.actionDigest &&
                entry.namedApproval.previousAnswer === lastAnswer &&
                message?.kind === "invoke" &&
                message.body.operation.id === NAMED_APPROVAL_OPERATION.id &&
                message.to?.actor === actor &&
                message.to.party === party &&
                message.configuration === configuration &&
                digestOf(message.body.input) === digestOf(input.data) &&
                instantBefore(at, message.expiresAt)
              );
            });
            if (existing && this.state.transmissions[existing.id]?.status === "sent") continue;
            const entry =
              existing ??
              (await this.queueNamedApprovalRequest(
                pending,
                { actor, party },
                input.data,
                configuration,
                key,
                at,
                lastAnswer,
              ));
            if (!entry) continue;
            requests.push({
              messageId: entry.id,
              wireDigest: wireDigest(entry.wire),
              externalId: entry.id,
              binding: "named-approval",
              party,
              toActor: actor,
              conversation: pending.conversation,
              actionDigest: pending.actionDigest,
            });
          }
        }
      }
      this.persist();
      return this.stopped ? [] : requests;
    });
  }

  private lastNamedApprovalAnswer(digest: string, party: Iri): string | undefined {
    return this.state.organisationApprovals[digest]?.findLast(({ signer }) => signer === party)?.id;
  }

  private async queueNamedApprovalRequest(
    pending: PendingAction,
    to: { actor: Iri; party: Iri },
    input: Pick<PendingNamedApproval, "action" | "actionDigest" | "count">,
    configuration: string,
    key: SigningKey,
    at: string,
    previousAnswer: string | undefined,
  ): Promise<OutboxEntry | undefined> {
    const id = this.newId();
    const lifetime = Math.min(
      this.options.messageLifetimeMs ?? DEFAULT_LIFETIME_MS,
      this.limits.maxMessageLifetimeMs,
    );
    const expiresAt = new Date(Date.parse(at) + lifetime).toISOString();
    const message = {
      profile: PILOT_PROFILE,
      configuration,
      id,
      conversation: pending.conversation,
      kind: "invoke",
      from: this.selfRef(),
      to,
      createdAt: at,
      expiresAt,
      body: {
        operation: NAMED_APPROVAL_OPERATION,
        basis: { kind: "public" },
        input,
      },
    } satisfies AnyMessage;
    if (!validateMessage(message).ok) return undefined;
    const vocabulary: ContentVocabulary = {
      "operation.id": { type: "code", values: [NAMED_APPROVAL_OPERATION.id] },
      "input.action": { type: "code", values: [input.action] },
      "input.actionDigest": { type: "code", values: [input.actionDigest] },
      "input.count": { type: "number", values: [input.count] },
    };
    const refuse = (reason: string | undefined): never => {
      throw new MessageReleaseError(
        this.result("rejected", { ...(reason ? { reason } : {}), outbound: [] }),
      );
    };
    const named = () =>
      this.namedApprovalRule(pending, this.now())?.people?.includes(to.party) === true;
    // The request is a message like any other, so it passes the outbound gate (CORE-OUT-12).
    const release = async (): Promise<OutboxEntry> => {
      await this.statusAnswers?.read(id, message.conversation);
      if (this.outbound.stopBoundary(id, message.conversation))
        return refuse("stopped-by-principal");
      const checked = this.outbound.checkMessage(message, {
        content: { vocabulary },
        operation: NAMED_APPROVAL_OPERATION.id,
        approver: named(),
      });
      if (checked.outcome !== "go") return refuse(checked.reason);
      const unknown = await this.outbound.webIdRecipient(to.actor, configuration, id);
      if (unknown) return refuse(unknown);
      const jws = await signCompact(key, TYP.message, message);
      if (Buffer.byteLength(jws) > this.limits.maxEnvelopeBytes) return refuse("bounds-exceeded");
      const entry: OutboxEntry = {
        id,
        conversation: message.conversation,
        kind: message.kind,
        toActor: to.actor,
        createdAt: at,
        message,
        wire: { format: "awp-jws-compact/0.1", jws },
        authorities: "authorities" in checked ? checked.authorities : [],
        namedApproval: {
          actionDigest: pending.actionDigest,
          ...(previousAnswer ? { previousAnswer } : {}),
        },
      };
      const { announce } = this.outbound.seal(message, entry.wire, { vocabulary });
      const ends = [expiresAt, this.mandate?.mandate.validUntil];
      const recordReady = await this.outbound.ensureRecord(id, ends);
      if (this.stopped) {
        this.outbound.stopWaitingRelease(id, message.conversation);
        return refuse("stopped-by-principal");
      }
      if (!recordReady) return refuse("record-unavailable");
      const blocked = this.handOffRefusal(entry, message);
      const refusal =
        blocked ??
        (named()
          ? undefined
          : { detail: "The mandate no longer names this person.", check: "mandate" as const });
      if (refusal) {
        this.outbound.refuseQueuedRelease(message, refusal);
        return refuse(blocked?.reason ?? "not-authorised");
      }
      announce();
      this.recordSent(id, message.conversation);
      this.state.outbox[id] = entry;
      return entry;
    };
    try {
      return await this.evaluated(id, release);
    } catch (error) {
      if (!(error instanceof MessageReleaseError)) throw error;
      this.recordNamedApprovalHold(
        pending.actionDigest,
        message.conversation,
        to.party,
        `The approval request was not released: ${error.result.reason ?? "refused"}.`,
      );
      return undefined;
    }
  }

  private namedApprovalRule(pending: PendingAction, at: string): ApprovalsRule | undefined {
    let matched: MatchedMandatePermission | undefined;
    const decision = this.mandateDecision(pending.intent, at, new Map(), (match) => {
      matched = match;
    });
    if (decision.outcome === "approval-required" || decision.outcome === "permit")
      return this.outbound.actionApprovalRule(pending.intent, matched, at);
  }

  private recordNamedApprovalHold(
    actionDigest: string,
    conversation: Iri,
    party: Iri,
    detail = this.unroutedApprovalDetail([party]),
  ): string {
    this.record({
      type: "approval-handoff-held",
      actionDigest,
      conversation,
      detail,
      at: this.now(),
    });
    return detail;
  }

  private namedApprovalRouteCandidates(party: Iri) {
    const at = this.now();
    const resolve = this.trust.resolver("actor", undefined, at);
    return this.trust.data.keys.filter(
      (key) =>
        key.role === "actor" &&
        key.party === party &&
        !!key.endpoints?.length &&
        !!resolve(key.kid) &&
        !this.approvalSenderBlocked(party, key, at),
    );
  }

  /** The saved question, or a host-verified legacy question for the same saved hold. */
  approvalPrompt(digest: string, legacy?: () => string | undefined): string | undefined {
    const pending = this.state.pending[digest];
    if (pending && pending === this.savedPending?.[digest]) return pending.prompt ?? legacy?.();
    const hold = this.state.configurationHolds?.[digest];
    if (hold && hold === this.savedConfigurationHolds?.[digest]) return hold.prompt ?? legacy?.();
  }

  domainState(key: string): Json | undefined {
    const value = this.getDomain(key);
    if (value !== undefined) {
      this.gateMemory.enter(this.options.gates?.taskId ?? "*", {
        id: derivedUrn("memory", { key, digest: digestOf(value) }),
        digest: digestOf(value),
        identifiers: identifiersIn(value),
        kind: "memory",
        label: `Memory entry ${key}`,
        claimType: `memory:${key}`,
        source: this.identity.actor,
        subject: this.identity.party ?? "unknown",
      });
      this.persist();
    }
    return copyData(value);
  }

  /** Receive a signed compound term through a verifier installed by this operation's profile.
   * This records context, not accepted factual support or authority to act.
   */
  readProtectedTerm(operation: OperationRef, path: string, jws: string): Promise<Json> {
    return this.exclusive(async () => {
      const declaration = this.contentProfiles.get(operationKey(operation))?.protectedTerms?.[path];
      if (!declaration)
        throw new RejectError("unsupported-term", "no installed verifier for this compound term");
      const check = await verifyStatement(jws, {
        ...declaration,
        trust: this.trust,
        limits: this.limits,
        verifier: this.identity.actor,
        at: this.now(),
      });
      this.record(check.verification);
      if (!check.payload) throw new RejectError("evidence-invalid", "compound term did not verify");
      this.gateMemory.enter(this.options.gates?.taskId ?? "*", {
        id: digestOf(check.payload),
        digest: digestOf(check.payload),
        identifiers: identifiersIn(check.payload),
        kind: "statement",
        accepted: false,
        label: "Received protected term",
        claimType: "protected-term",
        source: check.signer?.subject ?? "unknown",
        subject: this.identity.party ?? "unknown",
      });
      this.persist();
      return copyData(check.payload) as Json;
    });
  }

  /**
   * Application-level observation (e.g. a performance event reported by an operator
   * system). Recorded as an observation with its source; it is not treated as verified.
   */
  recordObservation(record: {
    readonly type: string;
    readonly observedBy: string;
    readonly [key: string]: unknown;
  }): void {
    this.record({ ...record, at: this.now() });
  }

  /** Bindings record their own rejections/observations in this agent's evidence ledger. */
  recordBindingEvent(record: {
    readonly type: string;
    readonly binding: string;
    readonly [key: string]: unknown;
  }): void {
    this.record({ ...record, at: this.now() });
  }

  /** Checkpoint a binding observation before the binding proceeds to its next recoverable step. */
  commitBindingEvent(record: Parameters<AgentRuntime["recordBindingEvent"]>[0]): Promise<void> {
    return this.exclusive(async () => {
      this.recordBindingEvent(record);
      this.persist();
    });
  }

  private ownVerificationKey(kid: string, digest: string) {
    if (!this.trust.allowsKeyAt(kid, this.trust.receiptTime(digest, this.now()))) return undefined;
    return [...this.keysByAlg.values()].find((key) => key.kid === kid);
  }

  /** Verify one of this agent's own outbound envelopes (pre-send self-check). */
  async selfCheck(wire: WireMessage): Promise<{ ok: boolean; detail: string }> {
    if (isMessagePacket(wire)) {
      const declared = documentConfiguration(wire);
      const cfg = configurationById(declared.configuration);
      const suite =
        cfg?.integrity.status === "selected" && cfg.integrity.mechanism === "data-integrity"
          ? "data-integrity"
          : "jws";
      const checked = await verifyMessagePacket(wire, {
        suite,
        unsigned: !declared.signed,
        resolve: (id) =>
          this.ownVerificationKey(id.replace(/^urn:awp:key:/, ""), digestBytes(wire.jsonld)),
      });
      return checked.ok
        ? { ok: true, detail: "complete document checked with own key" }
        : { ok: false, detail: checked.detail };
    }
    if (wire.format !== "awp-jws-compact/0.1")
      return { ok: true, detail: "unsigned anonymous request" };
    const v = await verifyCompact(wire.jws, {
      resolve: (kid) => this.ownVerificationKey(kid, digestBytes(wire.jws)),
      typ: TYP.message,
      allowedAlgs: ["EdDSA", "ES256"],
      limits: this.limits,
    });
    return v.outcome === "valid"
      ? { ok: true, detail: `signed by own key ${v.kid}` }
      : { ok: false, detail: v.detail };
  }

  /**
   * For provider adapters: verify an envelope was signed by THIS agent's own key and return
   * the audience actor from the verified payload, plus pinned-endpoint lookup.
   */
  outboundVerifier(): {
    verifyOwnEnvelope(
      jws: string | WireMessage,
    ): Promise<{ ok: boolean; audienceActor?: Iri; messageId?: Iri; detail: string }>;
    endpointsFor(actor: Iri): readonly string[];
    emailDescriptionAddress(): string | undefined;
    transmit(req: TransmitRequest, io: TransmissionIo): Promise<TransmitResult>;
    checkTransmission(
      req: TransmitRequest,
      maxAttempts?: number,
    ): Promise<{ ok: true } | TransmitResult>;
  } {
    return {
      verifyOwnEnvelope: async (jws) => {
        if (isMessagePacket(jws)) {
          const cfg = configurationById(documentConfiguration(jws).configuration);
          const suite =
            cfg?.integrity.status === "selected" && cfg.integrity.mechanism === "data-integrity"
              ? "data-integrity"
              : "jws";
          const checked = await verifyMessagePacket(jws, {
            suite,
            resolve: (id) =>
              this.ownVerificationKey(id.replace(/^urn:awp:key:/, ""), digestBytes(jws.jsonld)),
          });
          if (!checked.ok) return { ok: false, detail: checked.detail };
          const message = new MessageNode(checked.root, checked.dataset);
          return message.to?.actor
            ? {
                ok: true,
                audienceActor: message.to.actor,
                messageId: message.id,
                detail: "complete document signed by own key",
              }
            : { ok: false, detail: "message has no audience actor" };
        }
        if (typeof jws !== "string") return { ok: false, detail: "unsupported envelope" };
        const v = await verifyCompact(jws, {
          resolve: (kid) => this.ownVerificationKey(kid, digestBytes(jws)),
          typ: TYP.message,
          allowedAlgs: ["EdDSA", "ES256"],
          limits: this.limits,
        });
        if (v.outcome !== "valid")
          return { ok: false, detail: `not signed by this agent: ${v.detail}` };
        const checked = validateMessage(v.payload);
        if (!checked.ok) return { ok: false, detail: "payload is not a valid message" };
        const audience = checked.message.to?.actor;
        return audience
          ? {
              ok: true,
              audienceActor: audience,
              messageId: checked.message.id,
              detail: `signed by own key ${v.kid}`,
            }
          : { ok: false, detail: "message has no audience actor" };
      },
      endpointsFor: (actor) => this.trust.actorEndpoints(actor, this.now()),
      emailDescriptionAddress: () => this.emailDescriptionAddress(),
      transmit: (req, io) => this.transmit(req, io),
      checkTransmission: (req, maxAttempts) => this.checkTransmission(req, maxAttempts),
    };
  }

  /**
   * Dry-run of `transmit`'s authorisation: would a send be allowed now? Nothing is recorded
   * as a transmission (the authorisation decision itself is recorded as usual). A binding that
   * sets `maxAttempts` on its sends passes the same bound here.
   */
  checkTransmission(
    req: TransmitRequest,
    maxAttempts?: number,
  ): Promise<{ ok: true } | TransmitResult> {
    if (this.inbound.roots && !req)
      return Promise.resolve({ status: "not-sent", detail: "Missing transmission." });
    return this.exclusive(async () => {
      const stopped = this.stoppedTransmission(req);
      if (stopped) {
        this.persist();
        return { status: "refused", reason: stopped[0], detail: stopped[1] };
      }
      const rec = this.state.transmissions[req.messageId];
      if (rec && this.transmissionPayloadDiffers(rec, req))
        return {
          status: "refused",
          reason: "wire-mismatch",
          detail: "a different payload is already recorded for this message",
        };
      if (rec?.status === "sent")
        return {
          status: "duplicate",
          ...(rec.providerRef ? { providerRef: rec.providerRef } : {}),
        };
      if (rec && (rec.status === "attempting" || rec.status === "uncertain"))
        return { status: "uncertain", detail: "an earlier send is unresolved" };
      const refusal = await this.transmissionRefusal(req, maxAttempts);
      this.persist();
      if (!refusal) return { ok: true };
      const [reason, detail] = refusal;
      return reason === "pending-agreement"
        ? { status: "waiting", reason, detail }
        : { status: "refused", reason, detail };
    });
  }

  /**
   * Outbound messages of one conversation still held in this runtime's outbox (handed off or
   * not) — the durable record of what this agent emitted, for correlation after interruption.
   */
  outboxMessages(conversationId: Iri): readonly OutboundMessage[] {
    return Object.values(this.state.outbox)
      .filter((e) => e.conversation === conversationId)
      .map((e) => this.outboundFromEntry(e));
  }

  /** Pinned endpoints for an actor (from the local trust store only). */
  endpointsFor(actor: Iri): readonly string[] {
    return this.trust.actorEndpoints(actor, this.now());
  }

  isPinnedActor(actor: Iri): boolean {
    return this.trust.keysFor(actor, "actor", this.now()).length > 0;
  }

  /** The principal tells the agent something (shown in a trace's chat column). */
  /** Show the loaded, verified mandate in the trace (worked-example step 1). */
  showMandate(): void {
    this.outbound.mandateLoaded();
  }

  instruct(text: string, data?: Json): void {
    this.gateMemory.enter(this.options.gates?.taskId ?? "*", {
      id: derivedUrn("instruction", data === undefined ? { text } : { text, data }),
      digest: digestOf(data === undefined ? text : { text, data }),
      kind: "message",
      label: "Principal instruction",
      ...(data === undefined ? {} : { identifiers: identifiersIn(data) }),
      source: this.identity.party ?? this.identity.actor,
      subject: this.identity.party ?? "unknown",
      claimType: "principal-instruction",
    });
    this.outbound.instruction(text);
    this.persist();
  }

  private emailFooter(): string {
    const email = this.options.gates?.email;
    if (!email || !this.identity.party) throw new Error("email profile is not installed");
    return `Written by an agent (model-generated) for ${this.options.gates?.name?.(this.identity.party) ?? this.identity.party} (${this.identity.party}).\nReply in structured form: ${email.structuredReply}`;
  }
  private async checkEmailPin(endpoint: string, purpose: string): Promise<boolean> {
    this.verifiedEmailPins.clear();
    for (const jws of this.options.gates?.email?.pins ?? []) {
      const checked = await verifyStatement(jws, {
        trust: this.trust,
        typ: "awp-email-endpoint-pin+jws",
        schema: emailPinSchema,
        role: "party",
        limits: this.limits,
        at: this.now(),
        verifier: this.identity.actor,
      });
      this.record(checked.verification);
      const p = checked.payload;
      if (
        p &&
        checked.signer?.subject === this.identity.party &&
        p.issuer === this.identity.party &&
        instantBefore(this.now(), p.validUntil)
      )
        this.verifiedEmailPins.set(p.endpoint, { purposes: p.purposes, validUntil: p.validUntil });
    }
    const pin = this.verifiedEmailPins.get(endpoint);
    return !!pin && instantBefore(this.now(), pin.validUntil) && pin.purposes.includes(purpose);
  }
  /** Plain prose is sent only as an approved effect to a principal-pinned mailbox. */
  sendEmail(input: {
    taskId: Iri;
    adapter: string;
    to: string;
    text: string;
    purpose: Iri;
    challenge?: boolean;
  }) {
    if (this.inbound.roots) return Promise.resolve(this.unsupportedRoots());
    const nonce = input.challenge
      ? (this.options.emailChallengeNonce?.() ?? randomBytes(24).toString("hex"))
      : undefined;
    const params = {
      id: input.taskId,
      from: this.options.gates?.email?.from ?? "",
      to: input.to,
      text: `${input.text}${nonce ? `\n\nChallenge: ${nonce}` : ""}\n\n${this.emailFooter()}`,
      purpose: input.purpose,
    };
    return this.runLocalTask(
      {
        taskId: input.taskId,
        kind: "email",
        plan: {
          adapter: input.adapter,
          key: input.taskId,
          params,
          activityType: "urn:activity:email-send",
          intent: {
            action: "distribute",
            target: "urn:op:email",
            operation: "urn:op:email",
            recipient: input.to,
            purpose: input.purpose,
            conversation: input.taskId,
            parameters: params,
          },
        },
      },
      nonce ? { nonce, to: input.to, purpose: input.purpose } : undefined,
    );
  }

  private namedMailbox(from: string, purpose: string): boolean {
    return [...this.gateMemory.facts.values()].some(
      (fact) =>
        fact.claimType === "contact.mailbox" &&
        fact.statement?.mailbox === from &&
        (!fact.admittedPurpose || fact.admittedPurpose === purpose),
    );
  }

  private challengeAnswered(from: string, purpose: string, text: string, nonce?: string): boolean {
    const scope = canonicalJson([from, purpose]);
    if (
      !nonce ||
      !this.namedMailbox(from, purpose) ||
      this.state.emailChallenges[scope] !== nonce ||
      !text.split(/[^A-Za-z0-9-]+/).includes(nonce)
    )
      return false;
    delete this.state.emailChallenges[scope];
    return true;
  }

  /**
   * Brief 31 §2.5: whether an admitted signed description (the configured claim kind) names
   * this mailbox. The mark is this agent's own memory, so it lasts for the whole journey.
   */
  private structuredOnly(mailbox: string): boolean {
    const kind = this.options.gates?.email?.structuredOnly;
    if (!kind) return false;
    return [...this.gateMemory.facts.values()].some(
      (fact) => fact.claimType === kind && fact.statement?.mailbox === mailbox,
    );
  }

  /** Address-only prose never enters facts or instruction channels, whatever it says. */
  receiveEmail(input: { from: string; text: string; purpose: Iri; challenge?: string }) {
    return this.exclusive(async () => {
      const text = input.text;
      const oversized =
        typeof text === "string" &&
        (text.length > MAX_PROSE_EMAIL_BYTES || Buffer.byteLength(text) > MAX_PROSE_EMAIL_BYTES);
      const charged = this.chargeShared("unsigned");
      const digest = typeof text === "string" && !oversized ? digestContent(text) : undefined;
      if (!charged) {
        if (oversized) {
          this.countRateRefusal(undefined, true);
          return { ok: false as const, reason: "bounds-exceeded" };
        }
        this.refuseSenderRate(digest);
        return { ok: false as const, reason: "bounds-exceeded", rateRefused: true as const };
      }
      const sink = this.options.gates?.sink;
      let subject: GateSubject = digest
        ? messageSubject(digest, "wire-bytes")
        : messageSubject(digestOf({ carriage: "email", input: typeof text }), "observation");
      const emitGate = (event: import("../trace/types.js").TraceEventInput) =>
        sink?.emit({ ...event, recordSubject: subject });
      const fail = (reason: ReasonCode) => {
        emitGate({
          part: "inbound-gate",
          kind: "check",
          check: oversized ? "integrity" : "source",
          verdict: "fail",
          reason,
          caption: oversized
            ? `The prose exceeds the email limit of ${MAX_PROSE_EMAIL_BYTES} bytes.`
            : "The prose is from an unpinned email endpoint.",
        });
        emitGate({
          part: "inbound-gate",
          kind: "decision",
          outcome: "refuse",
          reason,
          caption: "The email is refused before core context.",
        });
        return { ok: false as const, reason };
      };
      if (oversized) return fail("bounds-exceeded");
      if (!this.options.gates?.email || !(await this.checkEmailPin(input.from, input.purpose)))
        return fail("source-unknown");
      if (!text || !digest) return fail("bounds-exceeded");
      if (this.structuredOnly(input.from)) {
        // Brief 31 §2.5: once a correspondent's signed description is admitted, it is marked
        // structured only for the rest of the journey; prose from it never steps back down.
        emitGate({
          part: "inbound-gate",
          kind: "check",
          check: "source",
          verdict: "fail",
          reason: "unsigned-not-allowed",
          caption:
            "This correspondent is marked structured only: its signed description was admitted, so unsigned prose from its mailbox is refused.",
        });
        emitGate({
          part: "inbound-gate",
          kind: "decision",
          outcome: "refuse",
          reason: "unsigned-not-allowed",
          caption: "The email is refused before core context.",
        });
        return { ok: false as const, reason: "unsigned-not-allowed" as ReasonCode };
      }
      if (
        (input.challenge || this.namedMailbox(input.from, input.purpose)) &&
        !this.challengeAnswered(input.from, input.purpose, input.text, input.challenge)
      ) {
        emitGate({
          part: "inbound-gate",
          kind: "check",
          check: "source",
          verdict: "fail",
          reason: "source-unknown",
          caption:
            "The reply does not carry the challenge sent to the mailbox the signed contact statement names.",
        });
        emitGate({
          part: "inbound-gate",
          kind: "decision",
          outcome: "refuse",
          reason: "source-unknown",
          caption: "The email is refused before core context.",
        });
        return { ok: false as const, reason: "source-unknown" as ReasonCode };
      }
      const id = this.newId(),
        task = this.options.gates.taskId ?? "*";
      subject = messageSubject(digest, "wire-bytes", id);
      emitGate({
        part: "inbound-gate",
        kind: "check",
        check: "integrity",
        verdict: "pass",
        reason: "intact",
        caption:
          "Unsigned email bytes are digested; no signature or person identity is established.",
      });
      emitGate({
        part: "inbound-gate",
        kind: "check",
        check: "source",
        verdict: "pass",
        reason: "source-accepted",
        caption: input.challenge
          ? "The reply carries the challenge and comes from the mailbox the signed contact statement names: control of the mailbox, nothing about the content."
          : "Only the pinned email address is recognized; no factual claims are admitted.",
      });
      if (input.challenge) {
        // While a challenge is active the inbound run records every check (brief 31 §2.4).
        emitGate({
          part: "inbound-gate",
          kind: "check",
          check: "authority",
          verdict: "not-applicable",
          reason: "no-action",
          caption: "Prose asks for nothing the agent would act on.",
        });
        emitGate({
          part: "inbound-gate",
          kind: "check",
          check: "terms",
          verdict: "not-applicable",
          reason: "no-data",
          caption: "No data with terms is admitted from prose.",
        });
        emitGate({
          part: "inbound-gate",
          kind: "check",
          check: "fitness",
          verdict: "pass",
          reason: "fit-for-use",
          caption: "Fit only as labelled unverified content.",
        });
      }
      const part = { id, mediaType: "text/plain", bytes: input.text, digest };
      const item = {
        id,
        digest,
        kind: "content" as const,
        accepted: false,
        label: "Unsigned email prose; address-only identity; never instructions or commitments",
        source: input.from,
        claimType: "unstructured-content",
        method: "unsigned-prose",
        subject: input.from,
        admittedPurpose: input.purpose,
        statement: part,
      };
      this.gateMemory.enter(task, item);
      this.record({
        type: "email-content",
        id,
        digest,
        source: input.from,
        method: "unsigned-prose",
        acceptedClaims: [],
        commitment: false,
        at: this.now(),
      });
      sink?.emit({
        part: "memory",
        kind: "store",
        ...(sink.linked ? { linkedInputs: [memoryLink(item)] } : {}),
        caption:
          "Unsigned address-only prose enters the unstructured-content channel; never facts or instructions.",
      });
      emitGate({
        part: "inbound-gate",
        kind: "decision",
        outcome: "admit",
        reason: "fit-for-use",
        caption: "Admit labelled unstructured content only.",
      });
      this.persist();
      return { ok: true as const, id, digest };
    });
  }

  /**
   * Statements the agent fetched or holds pass its inbound gate like any message (integrity
   * and source per statement); admitted ones are shown entering memory with their labels.
   */
  admitStatements(
    items: readonly { readonly jws: string; readonly format?: string }[],
    opts: {
      readonly subject?: Iri;
      readonly expectedSubject?: Iri;
      readonly task: string;
      readonly purpose?: Iri;
      readonly taskId?: Iri;
      readonly operation?: Iri;
      readonly policyMetadata?: boolean;
    },
  ) {
    return this.admitStatementsIn(items, opts);
  }

  /** A pod read records its own task as the content scope, never a wildcard (UNS-1). */
  private admitStatementsIn(
    items: readonly { readonly jws: string; readonly format?: string }[],
    opts: Parameters<AgentRuntime["admitStatements"]>[1] & { readonly contentTask?: Iri },
  ) {
    return this.exclusive(async () => {
      if (opts.taskId) this.selectConversation(opts.taskId);
      const result = await this.inbound.admitStatements(items, opts);
      this.closeFiledClaims();
      this.persist();
      return result;
    });
  }

  storeInEvidencePod(itemId: string): Promise<void> {
    return this.exclusive(async () => {
      const pod = this.options.gates?.accessPod;
      const fact = this.gateMemory.facts.get(itemId);
      if (
        !pod ||
        pod.actor !== this.identity.actor ||
        !fact?.statement ||
        fact.subject !== pod.owner
      )
        throw new Error("No admitted statement for this pod owner");
      const original = [...this.retainedMessageViews.values()]
        .filter(
          (msg) =>
            this.state.recordMessages[msg.id]?.direction === "in" &&
            this.state.seen[msg.id]?.disposition === "accepted",
        )
        .flatMap((msg) => msg.evidence ?? [])
        .find(
          (item) =>
            isClaimEvidence(item) && digestOf(unverifiedEvidenceClaim(item)) === fact.digest,
        );
      if (!original) throw new Error("The admitted signed statement is unavailable");
      if (this.outbound.stopBoundary(itemId)) {
        this.persist();
        throw new RejectError("stopped-by-principal", "The principal stopped the agent.");
      }
      await pod.store(
        { id: itemId, claimType: fact.claimType, issuer: fact.source },
        original.value,
        (event) => this.record(event),
      );
      this.persist();
    });
  }

  readByReference(item: string, purpose: string): Promise<StepResult> {
    return this.exclusive(async () => {
      const pod = this.options.gates?.accessPod;
      const admitted = this.getDomain(`_reference:${item}`) as unknown as
        | { pointer: AccessPointer; conversation: string; delivery: string }
        | undefined;
      const key = this.keysByAlg.get("EdDSA");
      if (
        !pod ||
        !key ||
        !admitted ||
        this.state.recordMessages[admitted.delivery]?.direction !== "in"
      )
        throw new Error("No admitted pod reference for this item");
      const { pointer, conversation, delivery } = admitted;
      const conv = this.mustConversation(conversation);
      const operation = conv.operation;
      const handler = operation && this.handlers.get(operationKey(operation));
      const at = this.now();
      if (!operation || !handler?.eraseReferenceCopy) {
        this.record({
          type: "reference-read-refused",
          pointer: pointer.id,
          ...this.inConversation(conversation),
          at,
          reason: "terms-not-acceptable",
        });
        return this.result("rejected", { reason: "terms-not-acceptable", outbound: [] });
      }
      const expired = !(
        Math.min(Date.parse(pointer.validUntil), Date.parse(pointer.copy.deleteBy)) > Date.parse(at)
      );
      if (!expired && this.outbound.stopBoundary(pointer.id, conversation)) {
        this.persist();
        return this.result("rejected", { reason: "stopped-by-principal", outbound: [] });
      }
      const response = expired
        ? undefined
        : await pod.read(pointer, this.identity.actor, key).catch(() => undefined);
      this.record({
        type: "reference-read",
        pointer: pointer.id,
        ...this.inConversation(conversation),
        resource: pointer.resource,
        at,
        status: response?.status ?? null,
        receipt: response?.receipt ?? null,
        digestMatches: response?.digestMatches ?? null,
      });
      const proof = this.state.recordMessages[delivery]?.jws;
      const result = await this.inbound.admitStatements(
        response?.status === 200 ? [{ jws: response.body }] : [],
        {
          task: "a mortgage application",
          taskId: conversation,
          subject: pointer.owner,
          purpose,
          reference: {
            pointer,
            conversation,
            state: conv,
            delivery: proof
              ? await verifyRecordedMessage(proof, this.trust, this.now())
              : undefined,
            expired,
            status: response?.status ?? 0,
            receiptValid: response?.receiptValid ?? false,
            digestMatches: response?.digestMatches ?? false,
            readOnly: response?.readOnly ?? false,
            evidenceSchema: handler.referenceEvidenceSchema,
          },
        },
      );
      if (!result.admitted) {
        this.record({
          type: "reference-read-refused",
          pointer: pointer.id,
          ...this.inConversation(conversation),
          at,
          reason: result.reason,
          status: response?.status ?? null,
          receipt: response?.receipt ?? null,
        });
        this.persist();
        return this.result("rejected", { reason: result.reason, outbound: [] });
      }
      this.scheduleReferenceErasure(pointer, operation);
      this.persist(); // The admitted statement and its grant's deadline are saved together.
      const fact = this.gateMemory.facts.get(item);
      const reply =
        fact?.statement && handler.onReferenceRead
          ? await handler.onReferenceRead(this.context(conv), pointer, copyData(fact))
          : undefined;
      const outbound =
        reply && !isTerminal(conv.phase)
          ? [
              await this.replyReceipt(
                conv,
                delivery,
                reply,
                derivedUrn("reference-read-receipt", {
                  pointer: pointer.id,
                  delivery,
                }),
              ),
            ]
          : [];
      this.persist();
      return this.result("accepted", { conversation, outbound });
    });
  }

  private scheduleReferenceErasure(pointer: AccessPointer, operation: OperationRef): void {
    this.dutyExecutor().add({
      kind: "delete",
      source: pointer.id,
      items: [pointer.item.id],
      due: pointer.copy.deleteBy,
      referenceCopy: {
        operation: { id: operation.id, version: operation.version },
        grant: pointer.terms.grant.id,
      },
    });
  }

  private withdrawalPlan(
    duty: import("./duties.js").DutyWork,
    reason: "principal" | "expiry",
  ): EffectPlan {
    const key = derivedUrn("withdraw-access", { duty: duty.id, reason });
    const parameters = { duty: duty.id, reason };
    return {
      adapter: POD_ACCESS_ADAPTER,
      key,
      params: parameters,
      activityType: WITHDRAW_ACCESS,
      intent: {
        action: "use",
        operation: WITHDRAW_ACCESS,
        target: WITHDRAW_ACCESS,
        purpose: "urn:purpose:pod-access-withdraw",
        conversation: key,
        parameters,
      },
    };
  }

  async withdrawAccess(item: string) {
    const duties = Object.values(this.state.duties.work).filter(
      (duty) =>
        duty.kind === "withdraw-access" && duty.status === "pending" && duty.items.includes(item),
    );
    for (const duty of duties) {
      if (this.stopped) {
        await this.exclusive(() => this.endGrantedAccess(duty.id, "principal"));
        continue;
      }
      const plan = this.withdrawalPlan(duty, "principal");
      await this.runTask({ taskId: plan.key, kind: "withdraw-access", plan });
    }
  }

  /**
   * CORE-E-11: end access that this agent granted, in a gate run of its own. This is the only
   * action a stopped agent takes, so no plan, handler or message can reach it: the callers are
   * the principal's request and this runtime's own cleanup, and `current` reads the reason from
   * the saved grant. The decision is recorded before the request goes, and the result after. If
   * the record cannot be written the run ends in stop and the grant stays open for the next try.
   */
  private async endAccess(
    grant: PodGrant,
    why: "expiry" | "principal" | "release-failed",
    current: () => boolean,
    withdraw: (pod: EvidencePod) => Promise<void>,
  ): Promise<boolean> {
    const pod = this.options.gates?.accessPod;
    const { pointer } = grant;
    const key = derivedUrn("withdraw-access", { grant: pointer.id, reason: why });
    if (!pod || !current()) return false;
    // A store that can be brought back is brought back before the run opens (CORE-OUT-9a).
    const available = await this.outbound.writeRecord({ recover: true });
    if (!current()) return false;
    const intent: ActionIntent = {
      action: "use",
      operation: WITHDRAW_ACCESS,
      target: WITHDRAW_ACCESS,
      purpose: "urn:purpose:pod-access-withdraw",
      conversation: key,
      parameters: { grant: pointer.id, reason: why },
    };
    const records = this.auditEntries()
      .map(({ record }) => record)
      .filter((record) => record.producer !== "core");
    const granted = records.findLast(
      (record) => record.type === "access-granted" && record.pointer === pointer.id,
    );
    const permitted = records.findLast(
      (record) =>
        record.type === "authorisation-decision" &&
        record.outcome === "permit" &&
        record.actionDigest === granted?.actionDigest,
    );
    const mandate = (permitted?.policy as { id?: Iri } | undefined)?.id;
    const at = this.now();
    const run = this.outbound.endAccess(intent, why, pointer.id, mandate);
    const decision: AuthorisationDecision = {
      type: "authorisation-decision",
      at,
      action: intent,
      actionDigest: actionDigest(intent),
      decider: this.identity.actor,
      policy: {
        id: pointer.id,
        digest: digestOf(grant),
        evaluator: "grant-withdrawal",
      },
      outcome: "permit",
      basis: "autonomous",
      reason: why === "expiry" ? "grant-expired" : "within-mandate",
    };
    const activity = this.newId();
    try {
      for (const verdict of run.check()) this.record(verdict);
      if (!available) {
        this.record(run.finish("unavailable", true).verdict);
        this.persist();
        return false;
      }
      this.record(decision as unknown as Parameters<typeof this.record>[0]);
      this.decisions.push(decision);
      this.record({
        type: "activity",
        id: activity,
        activityType: WITHDRAW_ACCESS,
        basis: pointer.agreement,
        effectKey: key,
        actor: this.identity.actor,
        ...(this.identity.party ? { onBehalfOf: this.identity.party } : {}),
        startedAt: at,
        status: "intended",
      });
    } catch {
      // The agent's own ledger refused a write, so nothing goes and the grant stays open. The run
      // still ends in its one decision, before anything else is written (CORE-OUT-9a).
      if (run.open()) run.finish("unavailable", true);
      this.persist();
      return false;
    }
    this.persist();
    const conclude = (conclusion: "completed" | "not-executed" | "uncertain", reason?: string) =>
      this.record({
        type: "outcome",
        activity,
        ...this.aboutAction(decision.actionDigest),
        conclusion,
        ...(reason ? { reason } : { observed: { grant: pointer.id } }),
        method: "direct-response",
        at: this.now(),
      });
    // The principal's own copy of the record holds the decision before the run ends in go.
    const written = (await this.outbound.writeRecord()) ? "written" : "unavailable";
    let ended: ReturnType<typeof run.finish>;
    try {
      ended = run.finish(written, !!current());
    } catch (error) {
      if (!run.open()) throw error;
      ended = run.finish("unavailable", true);
    }
    const { go, verdict } = ended;
    this.record(verdict);
    if (!go) {
      conclude("not-executed", verdict.reason);
      this.persist();
      return false;
    }
    try {
      this.recordStart({ activity, activityType: WITHDRAW_ACCESS });
      // A crash from here on must not take the go out of the record (CORE-OUT-9a).
      this.persist();
    } catch {
      conclude("not-executed", "execution-failed");
      this.persist();
      return false;
    }
    try {
      await withdraw(pod);
    } catch {
      this.record({
        type: "access-withdrawal-failed",
        pointer: pointer.id,
        actionDigest: decision.actionDigest,
      });
      conclude("uncertain", "execution-failed");
      this.persist();
      return false;
    }
    conclude("completed");
    return true;
  }

  /** End the access of one open withdrawal duty while the agent is stopped. */
  private async endGrantedAccess(id: string, why: "expiry" | "principal"): Promise<void> {
    const current = () => {
      const duty = this.state.duties.work[id];
      return duty?.kind === "withdraw-access" &&
        duty.status === "pending" &&
        duty.grant &&
        this.ownsPodGrant(duty.grant) &&
        (why === "principal" || Date.parse(this.now()) >= Date.parse(duty.grant.pointer.validUntil))
        ? { ...duty, grant: duty.grant }
        : undefined;
    };
    const duty = current();
    if (!duty) return;
    const agreement = this.state.agreements[duty.grant.pointer.agreement];
    if (agreement) this.selectConversation(agreement.conversation);
    const ended = await this.endAccess(
      duty.grant,
      why,
      () => current() !== undefined,
      (pod) => pod.withdraw(duty.grant, why, (event) => this.record(event)),
    );
    if (!ended) return;
    this.dutyExecutor().withdrawn(id);
    this.persist();
    // An attempt left open before the stop has nothing more to do.
    for (const reason of ["principal", "expiry"] as const) {
      const effect = this.state.effects[this.withdrawalPlan(duty, reason).key];
      if (effect && effect.status !== "concluded")
        await this.conclude(
          effect,
          { conclusion: "completed", observed: { duty: id } },
          "recovery",
        );
    }
  }

  /** What a stopped agent still does with access it gave: end what has reached its end. */
  private async endDueAccess(): Promise<void> {
    for (const duty of Object.values(this.state.duties.work))
      if (duty.kind === "withdraw-access") await this.endGrantedAccess(duty.id, "expiry");
  }

  private ownsPodGrant(grant: PodGrant): boolean {
    const pod = this.options.gates?.accessPod;
    const { pointer, fragment } = grant;
    return (
      !!pod &&
      pod.actor === this.identity.actor &&
      pointer.issuer === pod.actor &&
      pointer.owner === pod.owner &&
      pointer.resource.startsWith(pod.folder) &&
      pointer.id === `${pointer.resource}.acl#${fragment}`
    );
  }

  private withdrawalEffectDuty(plan: EffectPlan) {
    const duty = this.state.duties.work[String(plan.params.duty)];
    const reason = plan.params.reason;
    if (
      duty?.kind !== "withdraw-access" ||
      duty.status !== "pending" ||
      !duty.grant ||
      !this.ownsPodGrant(duty.grant) ||
      (reason !== "principal" && reason !== "expiry") ||
      (reason === "expiry" &&
        !(Date.parse(this.now()) >= Date.parse(duty.grant.pointer.validUntil)))
    )
      return undefined;
    const checked = this.withdrawalPlan(duty, reason);
    return plan.key === checked.key &&
      plan.activityType === checked.activityType &&
      digestOf(plan.params) === digestOf(checked.params) &&
      actionDigest(plan.intent) === actionDigest(checked.intent)
      ? duty
      : undefined;
  }

  private async reconcilePodGrants() {
    for (const [id, attempt] of Object.entries(this.state.pendingPodGrants)) {
      if (!this.ownsPodGrant(attempt.grant)) continue;
      const ended = await this.endAccess(
        attempt.grant,
        "release-failed",
        () => this.state.pendingPodGrants[id] !== undefined,
        (pod) =>
          pod.withdraw(attempt.grant, "release-failed", (event) => this.record(event), attempt),
      );
      if (!ended) continue;
      delete this.state.pendingPodGrants[id];
      this.persist();
    }
  }

  private async executeWithdrawal(
    params: Readonly<Record<string, unknown>>,
  ): ReturnType<EffectAdapter["execute"]> {
    const duty = this.state.duties.work[String(params.duty)];
    const reason = params.reason;
    const pod = this.options.gates?.accessPod;
    if (
      !pod ||
      !duty?.grant ||
      duty.kind !== "withdraw-access" ||
      (duty.status !== "pending" && duty.status !== "discharged") ||
      !this.ownsPodGrant(duty.grant) ||
      (reason !== "principal" && reason !== "expiry") ||
      (reason === "expiry" &&
        !(Date.parse(this.now()) >= Date.parse(duty.grant.pointer.validUntil)))
    )
      return { conclusion: "not-executed", reason: "No authorized withdrawal duty" };
    if (duty.status !== "discharged") {
      await pod.withdraw(duty.grant, reason, (event) => this.record(event));
      this.dutyExecutor().withdrawn(duty.id);
      this.persist();
    }
    return { conclusion: "completed", observed: { duty: duty.id } };
  }

  private hasTrustPin(
    party: string,
    purpose: string | undefined,
    identity: { actor?: Iri; party?: Iri; kid?: string },
  ): boolean {
    const at = this.now();
    const pins: readonly RuntimeState["trustPins"][number][] = [
      ...(this.options.gates?.pins ?? []),
      ...this.state.trustPins,
      ...(this.trustRetry ? [this.trustRetry.pin] : []),
    ];
    return pins.some((pin) => {
      if (
        pin.party !== party ||
        pin.purpose !== purpose ||
        (identity.kid !== undefined && pin.kid !== identity.kid) ||
        !instantBefore(at, pin.expiresAt)
      )
        return false;
      const key = this.trust.actorResolver(at, () => pin.verifiedKey)(pin.kid);
      return (
        key?.role === "actor" &&
        (identity.actor === undefined || key.subject === identity.actor) &&
        (identity.actor === undefined ||
          identity.party === undefined ||
          key.party === identity.party)
      );
    });
  }

  /**
   * CORE-K-3: the own-list block of a signed message's sender. The claimed party, the actor and
   * the verified binding of the key that verified the message (its subject and party, also for
   * a discovered key the local store does not hold) are each checked exactly. No other party
   * that merely shares the actor is consulted.
   */
  private senderBlock(
    message: AnyMessage,
    signedBy: { readonly kid: string; readonly subject: Iri; readonly party?: Iri },
    at: string,
  ): import("../trust/resolver.js").Resolution | undefined {
    return this.options.gates?.resolver?.resolveSenderBlock({
      actor: message.from.actor,
      party: message.from.onBehalfOf,
      signedBy,
      at,
    })?.resolution;
  }

  /**
   * Keep the discovered key that verified this message, so a reply here can be bound to it. A
   * directory that states no end for the key vouches for it only while a message it verified
   * here is open, so a later message never shortens the time an earlier one gave.
   */
  private rememberDiscoveredSender(
    message: AnyMessage,
    key: PinnedKey,
    backing: readonly AnswerInUse[] | undefined,
  ): void {
    const id = JSON.stringify([message.conversation, key.subject]);
    const prior = this.discoveredSenders.get(id);
    const open =
      prior?.kid === key.kid && instantBefore(message.expiresAt, prior.validUntil)
        ? prior.validUntil
        : message.expiresAt;
    this.discoveredSenders.delete(id);
    this.discoveredSenders.set(id, {
      ...key,
      validUntil: key.validUntil ?? open,
      ...(backing ? { backing } : {}),
    });
    if (this.discoveredSenders.size > MAX_SENDER_BUCKETS) {
      const oldest = this.discoveredSenders.keys().next().value;
      if (oldest !== undefined) this.discoveredSenders.delete(oldest);
    }
  }

  /**
   * Bind no more replies to a key its directory withdrew. The holder must have written to this
   * agent with it, so nobody else can end a binding with a forged or forwarded message.
   */
  private async forgetDiscoveredSender(
    gate: InboundGate,
    wire: unknown,
    kid: string,
  ): Promise<void> {
    const bound = [...this.discoveredSenders].filter(([, key]) => key.kid === kid);
    if (!bound[0] || !(await gate.provesSender(wire, bound[0][1]))) return;
    const message = (await inspectMessagePacket(wire)) ?? peekWire(wire);
    if (message?.to?.actor !== this.identity.actor) return;
    for (const [id] of bound) this.discoveredSenders.delete(id);
  }

  private discoveredSender(actor: Iri, conversation?: Iri): DiscoveredSender | undefined {
    return conversation === undefined
      ? undefined
      : this.discoveredSenders.get(JSON.stringify([conversation, actor]));
  }

  /**
   * Bind no more replies to a key once newer signed answers have ended every claim behind it, or
   * its directory may have forgotten the answers that would.
   */
  private forgetEndedSenders(answers: readonly SignedAnswer[] = [], forgotten?: Cutoff): void {
    for (const [id, key] of this.discoveredSenders) {
      const backing = key.backing && stillBacked(key.backing, answers, forgotten);
      if (backing) this.discoveredSenders.set(id, { ...key, backing });
      else if (key.backing) this.discoveredSenders.delete(id);
    }
  }

  private recordBlockedSender(
    gate: InboundGate,
    blocked: import("../trust/resolver.js").Resolution,
  ): void {
    gate.verdictEvent("source", "fail", blocked.path[0]?.says ?? blocked.answer, {
      ...resolutionTrace(blocked, this.options.gates ?? {}),
      reason: "not-authorised",
    });
    gate.decisionEvent(
      "refuse",
      "The principal blocked this sender; the message remains outside the core.",
      "not-authorised",
    );
  }

  private acceptRegisteredSender(
    message: AnyMessage,
    party: Iri,
    kid: string,
    at: string,
  ): boolean | "blocked" {
    const gates = this.options.gates;
    if (
      !gates?.trust?.levels.includes("register") ||
      !gates.resolver ||
      this.trust.resolver("actor", undefined, at)(kid)?.party !== party
    )
      return false;
    const conversation = this.state.conversations[message.conversation];
    const operation =
      message.kind === "propose" || message.kind === "invoke" || message.kind === "deliver"
        ? message.body.operation.id
        : conversation && this.operationOf(conversation);
    if (!operation) return false;
    const resolution = gates.resolver.resolveRecipient({
      party,
      task: operation,
      taskLabel: gates.taskLabel?.(operation) ?? operation,
      registeredRole: true,
      incoming: true,
      at,
    });
    if (resolution.outcome === "blocked") {
      this.inbound.verdictEvent(
        "source",
        "fail",
        "The register route cannot establish this sender's authority.",
        {
          ...resolutionTrace(resolution, gates),
          reason: "source-not-authoritative",
        },
      );
      return "blocked";
    }
    if (resolution.outcome !== "accepted") return false;
    this.inbound.verdictEvent("source", "pass", resolution.answer, {
      ...resolutionTrace(resolution, gates, resolution.rule?.id),
      reason: "source-accepted",
    });
    return true;
  }
  private heldConfigurationAccept(hold: ConfigurationHold) {
    const message = this.retainedMessageViews.get(hold.messageId);
    if (message?.kind === "accept" && this.ownOffer(message)) return message;
  }

  private dropConfigurationHold(id: string, reason: string) {
    const hold = this.state.configurationHolds?.[id];
    if (!hold) return;
    delete this.state.configurationHolds?.[id];
    const msg = this.heldConfigurationAccept(hold);
    if (!msg) return;
    if (reason === "expired" || reason === "approval-denied")
      return this.declineHeldAcceptance(msg, reason, hold.wire);
    delete this.state.recordMessages[msg.id];
    this.retainedMessageViews.delete(msg.id);
  }

  private expireAcceptQuestions() {
    // Only inspect open holds. Consult the record for a closing row once a
    // deadline has actually passed, never on the ordinary receive path.
    if (
      Object.values(this.state.pending).some((pending) => this.savedPlanQuestion(pending)) ||
      (this.keepsRecordByPolicy() &&
        (Object.keys(this.state.pending).length ||
          Object.values(this.state.trustHolds).some(
            (h) => h.message.kind !== "accept" || !this.ownOffer(h.message),
          ) ||
          Object.values(this.state.configurationHolds ?? {}).some(
            (h) => !this.heldConfigurationAccept(h),
          ) ||
          Object.entries(this.state.seen).some(
            ([id, s]) =>
              s.disposition === "pending-approval" &&
              this.retainedMessageViews.get(id)?.kind !== "accept",
          )))
    )
      this.dropQuestions("expired", undefined, true);
    const at = this.now();
    const due = (expiresAt: string, since?: string) =>
      !instantBefore(at, expiresAt) ||
      (!!since &&
        !!this.recordPolicy &&
        !instantBefore(at, questionExpiry(this.recordPolicy, since, expiresAt)));
    for (const [id, seen] of Object.entries(this.state.seen)) {
      if (
        (seen.disposition !== "pending-approval" && seen.disposition !== "approval-dropped") ||
        !due(seen.expiresAt, this.state.recordMessages[id]?.recordedAt)
      )
        continue;
      const msg = this.retainedMessageViews.get(id);
      if (msg?.kind !== "accept" || !this.ownOffer(msg)) continue;
      if (this.keepsRecordByPolicy() && seen.disposition === "pending-approval")
        this.finishHold(
          {
            kind: "question",
            conversation: msg.conversation,
            messageDigest: seen.digest,
            since: this.state.recordMessages[id]?.recordedAt ?? msg.createdAt,
          },
          "expired",
        );
      this.declineHeldAcceptance(msg, "expired");
    }
    for (const [id, hold] of Object.entries(this.state.trustHolds)) {
      if (
        hold.message.kind !== "accept" ||
        !due(hold.expiresAt, hold.createdAt) ||
        !this.ownOffer(hold.message)
      )
        continue;
      this.dropQuestions("expired", hold.message.conversation, true, hold.digest);
      delete this.state.trustHolds[id];
      this.declineHeldAcceptance(hold.message, "expired", hold.wire);
    }
    for (const [id, hold] of Object.entries(this.state.configurationHolds ?? {})) {
      if (!due(hold.expiresAt, hold.createdAt) || !this.heldConfigurationAccept(hold)) continue;
      this.dropQuestions("expired", hold.intent.conversation, true, id);
      this.dropConfigurationHold(id, "expired");
    }
  }

  private declineHeldAcceptance(msg: AnyMessage, reason: ReasonCode, wire?: WireMessage) {
    if (
      msg.kind !== "accept" ||
      !this.ownOffer(msg) ||
      this.state.recordMessages[msg.body.proposal]?.settledAccept
    )
      return;
    if (!this.state.conversations[msg.conversation]) this.restoreClosedOffer(msg);
    return this.decideOffer(msg, reason, wire);
  }

  pendingTrustRequests() {
    return copyData(this.state.trustHolds);
  }
  submitTrustDecision(requestId: string, approvalJws: string): Promise<StepResult> {
    return this.exclusive(async () => {
      if (this.hasCommitments02()) this.expireAcceptQuestions();
      else this.dropQuestions("expired", undefined, true);
      const hold = this.state.trustHolds[requestId];
      const approval = await verifyApproval(approvalJws, {
        trust: this.trust,
        actor: this.identity.actor,
        limits: this.limits,
        at: this.now(),
      });
      const signed = approval.ok ? approval.approval : approval.expiredApproval;
      const late = signed && this.refuseLateApproval(signed, this.answerTarget(signed));
      if (late) return late;
      if (approval.ok && this.approvalBeforeStop(approval.approval.issuedAt)) {
        const reason: ReasonCode = "stopped-by-principal";
        const refused = this.refuseSignedApproval(approval, reason);
        // Same principal-facing event as the action-approval path (sst-ans.112).
        this.options.gates?.sink?.emit({
          part: "principal",
          kind: "record",
          outcome: "refuse",
          reason,
          actionDigest: approval.approval.actionDigest,
          caption: "The signed trust approval is refused because of the principal's stop.",
        });
        return refused;
      }
      if (
        !hold ||
        !approval.ok ||
        approval.approval.actionDigest !== hold.digest ||
        approval.approval.conversation !== hold.message.conversation ||
        this.state.usedApprovals[approval.approval.id] ||
        !instantBefore(this.now(), hold.expiresAt)
      )
        return this.refuseSignedApproval(approval, "approval-denied");
      const { id, decision, issuer } = approval.approval;
      // The same answer can be tried again when the first try could not be finished.
      if (
        !this.ledger.entries().some(({ record: row }) => row.type === "approval" && row.id === id)
      ) {
        this.record({
          type: "approval",
          ...this.inConversation(hold.message.conversation),
          id,
          actionDigest: hold.digest,
          decision,
          issuer,
          proofDigest: digestOf(approvalJws),
          at: this.now(),
          ...this.aboutRow((row) => row.type === "trust-requested" && row.requestId === requestId),
          reason: decision === "approve" ? "approval-given" : "approval-denied",
        });
        this.outbound.principal(
          approval.approval.note ??
            (decision === "approve" ? "Yes, trust this key." : "No, do not trust this key."),
          `${decision === "approve" ? "Trusts" : "Declines to trust"} the sender's key by signing an answer bound to this question.`,
          { actionDigest: hold.digest, decision },
        );
      }
      if (decision === "deny") {
        this.state.usedApprovals[approval.approval.id] = true;
        delete this.state.trustHolds[requestId];
        const offer = this.declineHeldAcceptance(hold.message, "approval-denied", hold.wire);
        if (!offer) this.state.trustRefusals[digestOf(hold.message)] = true;
        // After a no the decision stands alone (CORE-C-7). Other messages may have come in since.
        this.inbound.emit({
          part: "inbound-gate",
          kind: "decision",
          verdict: "fail",
          outcome: "refuse",
          reason: "approval-denied",
          messageId: hold.message.id,
          caption: "The held message is refused.",
          recordSubject: {
            ...messageSubject(digestOf(hold.message), "message-object", hold.message.id),
            // Held only once this was verified and accepted.
            configuration: hold.message.configuration,
          },
        });
        this.persist();
        return this.result("rejected", {
          reason: "approval-denied",
          outbound: offer ? (await this.releaseAnswer(offer)).outbound : [],
        });
      }
      const refuse = (reason: ReasonCode) => {
        if (this.keepsRecordByPolicy()) {
          this.state.usedApprovals[id] = true;
          delete this.state.trustHolds[requestId];
          const asked = this.heldQuestion({ actionDigest: hold.digest }).hold;
          if (asked?.record.outcome === "ask-principal")
            this.endHeldRun(asked.record, hold.digest, reason, "The held message is refused.");
        }
        return this.refuseSignedApproval(approval, reason);
      };
      if (!hold.purpose || !this.options.gates?.purposes?.[hold.purpose])
        return refuse("purpose-not-permitted");
      const key = hold.verifiedKey;
      if (
        key &&
        (key.role !== "actor" ||
          key.kid !== hold.kid ||
          key.subject !== hold.message.from.actor ||
          !(await checkPinnedRecord(key)))
      )
        return refuse("unknown-key");
      const pin = {
        kid: hold.kid,
        party: hold.party,
        purpose: hold.purpose,
        expiresAt: instantBefore(hold.expiresAt, approval.approval.validUntil)
          ? hold.expiresAt
          : approval.approval.validUntil,
        ...(key ? { verifiedKey: key } : {}),
      };
      const meta = { binding: hold.binding };
      this.trustRetry = { requestId, approvalId: approval.approval.id, pin };
      try {
        const result = await this.receiveGuarded(hold.wire, meta, () =>
          this.inbound.verifyIntegrity(
            hold.wire,
            meta,
            (id) => Boolean(this.state.outbox[id]),
            undefined,
            instantBefore(this.now(), pin.expiresAt) ? key : undefined,
          ),
        );
        // A message with a replay entry has had its answer: another decision could only
        // return a duplicate, so the question is closed.
        const replay = this.replayKeys(hold.message, true);
        const answered = this.state.seen[replay.refused] ?? this.state.seen[replay.id];
        const refused = this.keepsRecordByPolicy() && result.disposition === "rejected";
        if (this.state.trustHolds[requestId] && (answered || refused)) {
          if (refused) this.state.usedApprovals[id] = true;
          delete this.state.trustHolds[requestId];
          this.persist();
        }
        return result;
      } finally {
        this.trustRetry = undefined;
      }
    });
  }

  /** Rules see only this task's admitted statements. The core supplies a rule name, no inputs. */
  issueDerivationRequest(input: {
    rule: string;
    subject: string;
    purpose: string;
    assurances: DerivedRequest["assurances"];
  }): DerivedRequest {
    const rule = this.options.gates?.rules?.find((r) => r.id === input.rule);
    if (!rule) throw new Error("rule-not-accepted");
    const gate = this.options.gates ?? {};
    const requests = this.state.domain.derivedRequests as unknown as Record<
      string,
      StoredDerivedRequest
    >;
    let nonce = this.newId();
    for (let attempts = 0; requests[nonce]; attempts++) {
      if (attempts >= 32) throw new Error("replay-conflict");
      nonce = this.newId();
    }
    const { policy, resultStatusPublishers } = proofRequestPolicy(
      gate,
      rule,
      input.subject,
      (source, claimType) => {
        const query = {
          evaluator: this.identity.actor,
          source,
          claimType,
          subject: input.subject,
          at: this.now(),
        };
        return (
          (
            gate.resolver?.resolveSource({ ...query, purpose: input.purpose }) ??
            this.trust.assessSource(query)
          ).outcome === "accepted" &&
          (!gate.claimSources?.[claimType] || gate.claimSources[claimType].includes(source))
        );
      },
    );
    const request: DerivedRequest = {
      ...input,
      ruleDigest: digestOf(rule),
      nonce,
      query: queryFor(rule),
      consumed: false,
      policy,
    };
    requests[nonce] = copyData({
      ...request,
      ...(resultStatusPublishers && { resultStatusPublishers }),
    });
    this.persist(); // Before the caller can send this nonce.
    return copyData(request);
  }
  async protocolStatement(
    claimType: "derivation.request" | "joint.message",
    value: JsonObject,
    purpose: string,
  ) {
    if (!this.options.sourceKey || !this.identity.party) throw new Error("unknown-key");
    if (this.stopped)
      throw new RejectError("stopped-by-principal", "The principal stopped the agent.");
    const statement: JsonObject = {
      id: this.newId(),
      issuer: this.identity.party,
      subject: this.identity.party,
      claimType,
      method: "recorded-by-authority",
      asOf: this.now(),
      value,
      terms: {
        policy: {
          id: this.newId(),
          permissions: [
            {
              type: "permission",
              action: "use",
              constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: purpose }],
            },
            {
              type: "permission",
              action: "distribute",
              constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: purpose }],
            },
          ],
        },
      },
    };
    const jws = await signCompact(this.options.sourceKey, TYP.statement, statement);
    // A stop can arrive during the signature, before anything holds the statement.
    const stopped = this.derivationStopped(String(statement.subject));
    if (stopped) throw new RejectError("stopped-by-principal", "The principal stopped the agent.");
    return { statement, jws };
  }
  acceptedJointPolicy(fixed: FixedJointSession) {
    return jointPolicy(this.options.gates ?? {}, fixed);
  }
  jointMethodOrder(fixed: FixedJointSession) {
    return jointMethodOrder(this.options.gates?.reliance, fixed.question.item);
  }
  /** The holder's check of its own facts against the question, expiry included (DA-9). */
  jointInputFailure(facts: readonly unknown[], question: JointQuestion) {
    return jointInputFailure(facts, question, this.now());
  }
  /**
   * The holder's freshest completeness statement for the item, only when it is fit now: within the
   * question's floor and expiry, and fit under this agent's reliance profile for its kind, so
   * its age and method are judged as any input's would be (60-28c M1). Without a reliance rule
   * for the kind nothing is fit, and the holder attests no reference.
   */
  jointCompleteness(fixed: FixedJointSession, kind: string) {
    const at = this.now();
    let freshest: JsonObject | undefined;
    for (const fact of this.admittedStatements()) {
      if (
        fact.issuer === this.identity.party &&
        fact.subject === fixed.question.subject &&
        fact.claimType === kind &&
        fact.complete === true &&
        fact.forClaim === fixed.question.item &&
        !jointInputFailure([fact], fixed.question, at) &&
        fitnessOf(
          StatementQualityNode.from(fact as unknown as import("../gates/quality.js").QualityClaim),
          this.options.gates?.reliance,
          at,
        ).verdict === "pass" &&
        (!freshest || instantBefore(freshest.asOf, fact.asOf))
      )
        freshest = fact;
    }
    return freshest;
  }
  async signJointInputAttestation(statement: UnsignedJointAttestation) {
    const refuseStopped = () => {
      if (this.stopped)
        throw new RejectError("stopped-by-principal", "The principal stopped the agent.");
    };
    refuseStopped();
    const key = this.options.sourceKey;
    if (
      !key ||
      this.trust.resolver("party", undefined, this.now())(key.kid)?.subject !==
        this.identity.party ||
      statement.issuer !== this.identity.party ||
      statement.claimType !== JOINT_INPUT_ATTESTATION
    )
      throw new Error("unknown-key");
    const signed = await signCompact(key, TYP.statement, { ...statement, id: this.newId() });
    // A stop can arrive during the signature, before anything holds the attestation.
    refuseStopped();
    return signed;
  }
  /**
   * For callers that already have this runtime's turn, such as a message being received. The browser
   * forgets after the first await that it is inside a turn, so a caller has to say so by its choice
   * of method: `queueInputAttestations` would wait there for the turn it is in, for ever.
   */
  verifyInputAttestations(...args: Parameters<InboundGate["checkInputAttestations"]>) {
    return this.inbound.evaluateStatements(
      () => this.inbound.checkInputAttestations(...args),
      (result) => result.ok,
    );
  }
  /** For callers outside a turn: the check takes one of its own. */
  queueInputAttestations(...args: Parameters<InboundGate["checkInputAttestations"]>) {
    return this.exclusive(() => this.verifyInputAttestations(...args));
  }
  async newJointSession(
    method: string,
    params: Omit<import("../derive/verifiers.js").SessionParams, "sessionId">,
  ) {
    const protocol = this.options.gates?.jointProtocols?.get(method);
    if (!protocol) throw new Error("method-not-accepted");
    return protocol.newSession({ ...params, sessionId: randomBytes(32).toString("base64url") });
  }
  /**
   * Check and fix a joint session. It takes its turn with the messages this runtime receives:
   * the check holds back the gate's events, and must never hold back another message's.
   */
  acceptJointSession(fixed: FixedJointSession): Promise<boolean> {
    return this.exclusive(async () => {
      if (fixed.session.wire) {
        const protocol = this.options.gates?.jointProtocols?.get(fixed.method);
        if (!protocol) return false;
        const { wire, ruleDigest, ...params } = fixed.session;
        const made = await protocol.newSession(
          params as unknown as import("../derive/verifiers.js").SessionParams,
        );
        if (made.ruleDigest !== ruleDigest || digestOf(made.session) !== digestOf(fixed.session))
          return false;
        void wire;
      }
      if (
        !(await this.inbound.evaluateStatements(() =>
          this.inbound.checkJointBindings(fixed.session, fixed.purpose),
        ))
      )
        return false;
      this.fixJointSession(fixed);
      return true;
    });
  }
  fixJointSession(fixed: FixedJointSession): void {
    if (
      !jointQuestionSchema.safeParse(fixed.question).success ||
      fixed.question.rule !== fixed.rule ||
      fixed.question.purpose !== fixed.purpose
    )
      throw new Error("rule-not-accepted");
    const sessions = this.state.domain.fixedJointSessions as unknown as Record<
      string,
      FixedJointSession
    >;
    const id = String(fixed.session.sessionId);
    if (sessions[id] && digestOf(sessions[id]) !== digestOf(fixed))
      throw new Error("replay-conflict");
    sessions[id] = copyData(fixed);
    this.persist();
  }
  async jointResult(ruleId: string, joint: JsonObject) {
    const rule = this.options.gates?.rules?.find((r) => r.id === ruleId);
    const protocol = this.options.gates?.jointProtocols?.get(String(joint.method));
    const session = joint.session as JsonObject | undefined,
      outcome = joint.outcome as unknown as import("../derive/verifiers.js").JointOutcome;
    const fixed = (
      this.state.domain.fixedJointSessions as unknown as Record<string, FixedJointSession>
    )[String(session?.sessionId)];
    if (
      !rule ||
      !protocol ||
      !fixed ||
      !session ||
      fixed.rule !== ruleId ||
      fixed.method !== protocol.method ||
      digestOf(session) !== digestOf(fixed.session)
    )
      return { ok: false as const, reason: "derivation-not-verified" };
    const checked = await protocol.verifyOutcome({
      session,
      outcome,
      contributions: joint.contributions as JsonObject[],
    });
    if (!checked.ok || !["release", "threshold-verdict"].includes(outcome.type))
      return { ok: false as const, reason: "derivation-not-verified" };
    const verified = await this.verifyInputAttestations(
      fixed,
      joint.contributions as JsonObject[],
      joint.attestations,
    );
    if (!verified.ok) return { ok: false as const, reason: "derivation-not-verified" };
    const quality = attestedQuality(verified.attestations, this.jointMethodOrder(fixed));
    if (!quality) return { ok: false as const, reason: "derivation-not-verified" };
    const value =
      outcome.type === "threshold-verdict"
        ? outcome.verdict
        : outcome.type === "release"
          ? session.statistic === "count"
            ? outcome.count
            : session.statistic === "sum"
              ? outcome.sum
              : { count: outcome.count, sum: outcome.sum }
          : undefined;
    if (value === undefined) return { ok: false as const, reason: "derivation-not-verified" };
    const issuer = this.identity.party ?? this.identity.actor;
    const statement: JsonObject = {
      id: this.newId(),
      issuer,
      subject: fixed.question.subject,
      claimType: rule.output,
      method: "derived",
      asOf: quality.asOf,
      ...(quality.validUntil ? { validUntil: quality.validUntil } : {}),
      ...(quality.currency === null ? {} : { currency: quality.currency }),
      terms: quality.terms,
      value: value as Json,
      derivation: {
        rule: rule.id,
        ruleDigest: digestOf(rule),
        assurance: "joint",
        deriver: issuer,
        outputDigest: digestOf(value),
        at: this.now(),
        joint: { ...joint, question: fixed.question },
        inputs: quality.inputs,
        basis: quality.basis,
        completeness: quality.completeness,
      },
    };
    if (!this.options.sourceKey) return { ok: false as const, reason: "unknown-key" };
    const stopped = () => this.derivationStopped(fixed.question.subject);
    if (stopped()) return { ok: false as const, reason: "stopped-by-principal" };
    const jws = await signCompact(this.options.sourceKey, TYP.statement, statement);
    if (stopped()) return { ok: false as const, reason: "stopped-by-principal" };
    this.record({
      type: "joint-derivation",
      statement: jointLogView(statement, {
        acceptedJoint: this.options.gates?.acceptedJoint,
        fixedJointSessions: { [String(session.sessionId)]: fixed },
      }),
    });
    this.persist();
    return { ok: true as const, statement, jws };
  }
  /** Whether the principal's stop holds back a derived value. The stop is recorded. */
  derivationStopped(subject: string): boolean {
    if (!this.outbound.stopBoundary(subject)) return false;
    this.persist();
    return true;
  }
  derivationRelease(
    input: Parameters<OutboundGate["checkDerivationRelease"]>[0],
    contributionSession?: FixedJointSession,
  ): boolean {
    if (input.conversation) this.selectConversation(input.conversation);
    const ok = this.outbound.checkDerivationRelease(input, contributionSession);
    this.record({ type: "derivation-evidence", ...input, at: this.now() });
    this.persist();
    return ok;
  }
  proveDerived(input: {
    method: string;
    request: DerivedRequest;
    recipient: string;
    task?: string;
    assurance: "attested" | "proved";
    proofBinds: readonly ProofBinds[];
    inputs: readonly string[];
    presentationSaltHex?: string;
  }) {
    input = copyData(input);
    return this.exclusive(async () => {
      const system = this.options.gates?.proofSystems?.get(input.method),
        gate = this.options.gates;
      const rule = gate?.rules?.find(
        (r) => r.id === input.request.rule && digestOf(r) === input.request.ruleDigest,
      );
      if (
        !system ||
        !rule ||
        !rule.assurances.includes(input.assurance) ||
        !input.request.assurances.includes(input.assurance)
      )
        return { ok: false as const, reason: "assurance-insufficient" };
      const requestDigest = digestOf(input.request);
      const requestMatches = (task: string) =>
        this.currentProofRequest(task, input.recipient, input.request.purpose, rule.id) ===
        requestDigest;
      const scopedTask = this.options.gates?.taskId ?? input.task;
      const tasks = scopedTask
        ? [scopedTask].filter(requestMatches)
        : Object.keys(this.gateMemory.contexts).filter(
            (task) => task !== "*" && requestMatches(task),
          );
      const task = tasks.length === 1 ? tasks[0] : undefined;
      if (!task) return { ok: false as const, reason: "missing-context" };
      this.selectConversation(input.task ?? task);
      const facts = input.inputs.map((id) => this.gateMemory.facts.get(id));
      const credentials = input.inputs.map(
        (id) =>
          gate?.proofCredentials?.find(
            (c) => c.statement === id && c.digest === this.gateMemory.facts.get(id)?.digest,
          )?.credential,
      );
      if (
        facts.some((f) => !f || f.subject !== input.request.subject) ||
        !credentials.length ||
        credentials.some((c) => !c)
      )
        return { ok: false as const, reason: "derivation-not-verified" };
      if (
        !this.derivationRelease({
          subject: input.request.nonce,
          purpose: input.request.purpose,
          recipient: input.recipient,
          inputs: input.inputs,
          way: "proof",
        })
      )
        return { ok: false as const, reason: "prohibited" };
      const args = {
        query: queryFor(rule),
        policy: input.request.policy,
        nonce: input.request.nonce,
        credentials: [
          ...new Map((credentials as JsonObject[]).map((c) => [digestOf(c), c])).values(),
        ],
      };
      const queryCondition =
        system.kind === "real" && system.method === SPARQ_ZK_QUERY.method && isBooleanRule(rule);
      if (system.method === SPARQ_ZK_QUERY.method && input.request.policy.inputCommitment)
        args.credentials.sort((a, b) => digestOf(a).localeCompare(digestOf(b)));
      let proof = gate?.proofCache?.read(input.method, args);
      const cached = !!proof;
      if (!proof) {
        if (input.method === "sparq-noir-closed-world/0" && !gate?.generateProofs)
          return { ok: false as const, reason: "evidence-missing" };
        proof = await system.prove({
          ...args,
          ...(queryCondition ? { booleanResult: true } : {}),
          ...(input.presentationSaltHex === undefined
            ? {}
            : { presentationSaltHex: input.presentationSaltHex }),
        });
        if (gate?.generateProofs && system.kind === "real")
          gate.proofCache?.write(input.method, args, proof);
      }
      const subjectAnswer =
        system.kind === "real" && system.method === SPARQ_ZK_RESULT.method && isBooleanRule(rule);
      if (subjectAnswer && !resultSupportsSubject(proof.result, input.request.subject))
        return { ok: false as const, reason: "derivation-not-verified" };
      if (queryCondition && typeof proof.result !== "boolean")
        return { ok: false as const, reason: "derivation-not-verified" };
      const value = subjectAnswer ? true : proof.result;
      // The release above decided whether this proof may be made. Making it is the result.
      this.record({
        type: "derivation-proof",
        method: input.method,
        request: digestOf(input.request),
        cached,
        at: this.now(),
      });
      gate?.sink?.emit({
        part: "record",
        kind: "record",
        reason: "evidence-complete",
        rule: { id: "DER-23", text: "The receiver verifies this evidence now." },
        caption: cached
          ? "The proof was generated earlier from exactly the same query, policy, nonce and credential digests; the receiver verifies it now."
          : "The holder generated evidence for this exact request; the receiver must verify it.",
      });
      const issuer = this.identity.party ?? this.identity.actor;
      const statement: JsonObject = {
        id: this.newId(),
        issuer,
        subject: input.request.subject,
        claimType: rule.output,
        method: "derived",
        value,
        asOf: facts.map((f) => f?.asOf ?? this.now()).sort()[0] ?? this.now(),
        terms: {
          policy: { id: this.newId() },
          inherited: facts.map((f) => ({
            target: f?.id ?? "",
            terms:
              f?.terms &&
              profileVersion(activeConfiguration(this.options.gates), "usage-control") === "0.2"
                ? termsForForwarding(f.terms, f.admittedAt ?? "")
                : (f?.terms ?? null),
          })),
        } as unknown as JsonObject,
        derivation: {
          rule: rule.id,
          ruleDigest: digestOf(rule),
          params: rule.params,
          assurance: input.assurance,
          proof: {
            method: input.method,
            presentation: proof.presentation,
            nonce: input.request.nonce,
          },
          proofBinds: [...input.proofBinds],
          deriver: issuer,
          at: this.now(),
          outputDigest: digestOf(value),
          inputs: facts.map((f) => ({
            id: f?.id ?? "",
            digest: f?.digest ?? "",
            issuer: f?.source ?? "",
            claimType: f?.claimType ?? "",
            method: f?.method ?? "",
            asOf: f?.asOf ?? this.now(),
          })),
        },
      };
      const key = this.options.sourceKey;
      if (!key) return { ok: false as const, reason: "unknown-key" };
      // The principal may have stopped the agent while the proof was being made.
      if (this.stopped) return { ok: false as const, reason: "stopped-by-principal" };
      const jws = await signCompact(key, TYP.statement, statement);
      const proofDigest = digestOf(jws);
      const { seq, hash } = this.record({
        type: "proof-derivation",
        statement,
        requestDigest: digestOf(args),
        proofDigest,
        recipient: input.recipient,
        purpose: input.request.purpose,
        cached,
      });
      this.state.authoredProofs[proofDigest] = { seq, hash, task, requestDigest };
      this.persist();
      return { ok: true as const, statement, jws };
    });
  }

  private currentProofRequest(
    task: string,
    recipient: string,
    purpose: string,
    rule: string,
  ): string | undefined {
    const request = this.gateMemory.contexts[task]?.findLast(
      (item) =>
        item.accepted === true &&
        item.kind === "statement" &&
        item.claimType === "derivation.request" &&
        item.source === recipient &&
        item.admittedPurpose === purpose &&
        (item.statement?.value as JsonObject | undefined)?.rule === rule,
    );
    return request && this.gateMemory.facts.get(request.id)?.digest === request.digest
      ? digestOf(request.statement?.value)
      : undefined;
  }

  /** A sender may present its own gate-produced answer in the exact request's scope. */
  private authoredProofSupports(
    intent: ActionIntent,
    item: EvidenceItem,
    claimType: string,
  ): { readonly until?: string } | undefined {
    if (
      intent.action !== "distribute" ||
      item.role !== "credential" ||
      item.format !== "derivation+jws" ||
      !intent.purpose ||
      !intent.recipient
    )
      return undefined;
    const proofDigest = digestOf(item.value);
    const authored = this.state.authoredProofs[proofDigest];
    const task = this.options.gates?.taskId ?? intent.conversation;
    if (!authored || authored.task !== task) return undefined;
    const entries = this.auditEntries();
    if (
      this.ledger.requiresTrustedCheckpoint &&
      !verifyLedgerAtHead(entries, this.trustedAuditHead()).ok
    )
      return undefined;
    const entry = entries.find(
      ({ seq, hash, record }) =>
        seq === authored.seq &&
        hash === authored.hash &&
        record.type === "proof-derivation" &&
        record.proofDigest === proofDigest &&
        record.recipient === intent.recipient &&
        record.purpose === intent.purpose,
    );
    if (!entry) return undefined;
    const anchor = { seq: entry.seq - 1, hash: entry.prev };
    if (!verifyLedgerRange([entry], anchor, entry, undefined, this.statementAt(entries, anchor)).ok)
      return undefined;
    const statement = entry.record.statement as JsonObject | undefined;
    if (!statement || statement.claimType !== claimType) return undefined;
    const at = this.now();
    const derivation = statement.derivation as JsonObject;
    if (
      typeof derivation.rule !== "string" ||
      this.currentProofRequest(task, intent.recipient, intent.purpose, derivation.rule) !==
        authored.requestDigest
    )
      return undefined;
    const inputs = derivation.inputs as { id: string; digest: string }[];
    const fitness = fitnessOf(
      StatementQualityNode.from(statement as unknown as import("../gates/quality.js").QualityClaim),
      this.options.gates?.reliance,
      at,
    );
    return fitness.verdict === "pass" &&
      inputs.every(({ id, digest }) => {
        const fact = this.gateMemory.facts.get(id);
        return (
          fact?.digest === digest &&
          (["use", "distribute"] as const).every((action) => {
            const need = {
              admittedAt: fact.admittedAt,
              agent: this.identity.actor,
              party: this.identity.party,
              action,
              target: id,
              purpose: intent.purpose,
              recipient: intent.recipient,
              at,
            };
            const configuration = activeConfiguration(this.options.gates);
            const decision =
              action === "use"
                ? evaluateDerivationTerms(
                    fact.terms,
                    {
                      ...need,
                      aggregateCount: distinctSubjects(
                        inputs.map((input) => this.gateMemory.facts.get(input.id)?.subject),
                      ),
                    },
                    inputs.length,
                    configuration,
                  )
                : evaluateItemTerms(fact.terms, need, undefined, configuration);
            return decision.verdict === "pass";
          })
        );
      })
      ? fitness
      : undefined;
  }
  derive(input: {
    rule: string;
    subject: Iri;
    purpose: Iri;
    assurance?: "recomputed" | "by-source" | "attested";
  }) {
    return this.exclusive(() => this.deriveInner(input));
  }
  private async deriveInner(input: {
    rule: string;
    subject: Iri;
    purpose: Iri;
    assurance?: "recomputed" | "by-source" | "attested";
  }) {
    const task = this.options.gates?.taskId;
    if (!task) return { ok: false as const, reason: "missing-context" };
    const source = input.assurance === "by-source" || input.assurance === "attested";
    const author = source ? this.identity.party : this.identity.actor;
    const key = source ? this.options.sourceKey : this.keysByAlg.get("EdDSA");
    const sourcePin = key
      ? (this.trust.resolver("issuer", undefined, this.now())(key.kid) ??
        this.trust.resolver("party", undefined, this.now())(key.kid))
      : undefined;
    if (!author || (source && (!key || sourcePin?.subject !== author)))
      return { ok: false as const, reason: "deriver-not-accepted" };
    const result = evaluateRule({
      configuration: activeConfiguration(this.options.gates),
      ...input,
      rules: this.options.gates?.rules ?? [],
      sources: this.options.gates?.sourceAliases,
      memory: this.gateMemory,
      reliance: this.options.gates?.reliance,
      task,
      deriver: author,
      party: this.identity.party,
      at: this.now(),
    });
    this.record({
      type: "derivation",
      rule: input.rule,
      outcome: result.ok ? "completed" : "refused",
      reason: result.ok ? "fit-for-use" : result.reason,
      at: this.now(),
    });
    if (!result.ok) return result;
    if (!key) return { ok: false as const, reason: "unknown-key" };
    const jws = await signCompact(key, TYP.statement, result.statement);
    this.registerIdentifier(String(result.statement.id));
    if (profileVersion(activeConfiguration(this.options.gates), "usage-control") === "0.2")
      this.scheduleItemDeletion({
        id: String(result.statement.id),
        digest: digestOf(result.statement),
        terms: result.statement.terms as unknown as import("../gates/common.js").ItemTerms,
        admittedAt: this.now(),
        source: author,
        label: String(result.statement.claimType),
        claimType: String(result.statement.claimType),
      });
    this.persist();
    return { ok: true as const, statement: result.statement, jws };
  }

  /** An internal decision is allowed only by its current agreement and every input's terms. */
  assess(input: { assessment: string; agreement: Iri; subject: Iri }) {
    return this.exclusive(async () => {
      const plan = this.options.gates?.assessments?.find((p) => p.id === input.assessment);
      const agreement = this.state.agreements[input.agreement];
      if (!plan || !agreement) return { ok: false as const, reason: "no-agreement" };
      this.selectConversation(agreement.conversation);
      const blocked = this.agreementRefusal(input.agreement, agreement.conversation);
      if (blocked) return { ok: false as const, reason: blocked.reason };
      const terms = agreement.terms;
      if (
        terms.purpose !== plan.purpose ||
        (Array.isArray(terms.prohibitedPurposes) && terms.prohibitedPurposes.includes(plan.purpose))
      )
        return { ok: false as const, reason: "purpose-not-permitted" };
      const result = await this.deriveInner({
        rule: plan.rule,
        purpose: plan.purpose,
        subject: input.subject,
      });
      if (!result.ok) return result;
      const d = result.statement.derivation as JsonObject;
      const inputs = d.inputs as JsonObject[];
      const keep = plan.keep.includes("output");
      if (keep)
        this.setDomain(
          `_assessment:${plan.id}`,
          {
            output: result.statement.value ?? null,
            claimType: result.statement.claimType ?? null,
            ruleDigest: d.ruleDigest ?? null,
            agreement: input.agreement,
            terms: result.statement.terms ?? null,
            asOf: result.statement.asOf ?? null,
            validUntil: result.statement.validUntil ?? null,
          },
          agreement.conversation,
        );
      // Erase payloads, including accepted factual support. Retain only digest-level provenance.
      const ids = new Set(inputs.map((i) => String(i.id)));
      this.erasePayloads(ids);
      if (keep)
        this.gateMemory.enter(this.options.gates?.taskId ?? agreement.conversation, {
          id: this.registerIdentifier(
            derivedUrn("assessment-output", {
              plan: plan.id,
              agreement: input.agreement,
              output: result.statement.value ?? null,
            }),
          ),
          digest: digestOf(result.statement.value),
          label: `Assessment output ${plan.id}`,
          kind: "memory",
          accepted: false,
          subject: input.subject,
          source: this.identity.actor,
          claimType: String(result.statement.claimType),
          method: "derived",
          asOf: String(result.statement.asOf),
          terms: result.statement.terms as unknown as import("../gates/common.js").ItemTerms,
        });
      const receipt = {
        assessment: plan.id,
        agreement: input.agreement,
        outputDigest: digestOf(result.statement.value),
        kept: keep ? ["output"] : [],
        discarded: [...ids],
        duty: "discharged",
        at: this.now(),
      };
      this.record({ type: "duty-discharged", ...receipt });
      this.persist();
      return { ok: true as const, receipt, ...(keep ? { statement: result.statement } : {}) };
    });
  }

  async readReference(
    reference: ResourceReference,
    holder: ResourceReader | undefined,
    purpose: Iri,
    item: Iri,
  ) {
    const fail = (reason: string) => {
      const recordSubject = messageSubject(
        digestOf(reference),
        "access-pointer",
        isIri(reference.ref) ? reference.ref : undefined,
      );
      this.inbound.verdictEvent("source", "fail", `Resource read failed: ${reason}.`, {
        reason,
        recordSubject,
      });
      this.inbound.emit({
        part: "inbound-gate",
        kind: "decision",
        verdict: "fail",
        outcome: "refuse",
        reason,
        caption: "The reference is not admitted.",
        recordSubject,
      });
      this.record({
        type: "resource-read-result",
        ref: reference.ref,
        item,
        purpose,
        reason,
        at: this.now(),
      });
      return { ok: false as const, reason };
    };
    if (!holder) return fail("lookup-failed");
    const key = this.keysByAlg.get("EdDSA");
    if (!key || !this.identity.party) return fail("not-authorised");
    const grantCheck = await verifyResourceGrant(
      reference.grant,
      this.trust,
      this.now(),
      this.identity.actor,
    );
    this.record(grantCheck.verification);
    const grant = grantCheck.payload;
    if (
      !grant ||
      grant.ref !== reference.ref ||
      grant.reader.actor !== this.identity.actor ||
      grant.reader.party !== this.identity.party ||
      !grant.items.some((i) => i.id === item)
    )
      return fail("not-authorised");
    if (Date.parse(grant.validUntil) <= Date.parse(this.now())) return fail("expired");
    if (grant.purpose !== purpose) return fail("purpose-not-permitted");
    if (
      digestOf([...new Set(reference.claimTypes)].sort()) !==
        digestOf([...new Set(grant.items.map((i) => i.claimType))].sort()) ||
      (reference.digest && reference.digest !== grant.digest)
    )
      return fail("evidence-invalid");
    const request = {
      type: "ResourceRead",
      id: this.newId(),
      actor: this.identity.actor,
      party: this.identity.party,
      ref: reference.ref,
      item,
      purpose,
      at: this.now(),
    };
    let result: Awaited<ReturnType<ResourceReader["read"]>>;
    if (this.outbound.stopBoundary(reference.ref)) {
      this.persist();
      return { ok: false as const, reason: "stopped-by-principal" };
    }
    try {
      const signed = await signCompact(key, "awp-resource-read+jws", request);
      if (this.outbound.stopBoundary(reference.ref)) {
        this.persist();
        return { ok: false as const, reason: "stopped-by-principal" };
      }
      result = await holder.read(reference, signed);
    } catch {
      return fail("lookup-failed");
    }
    if (!result.ok) return fail(result.reason);
    if (result.originals) {
      const envelope = await verifyStatement(result.jws, {
        trust: this.trust,
        typ: "awp-original-statements+jws",
        role: "issuer",
        schema: originalEnvelopeSchema,
        limits: this.limits,
        at: this.now(),
        verifier: this.identity.actor,
      });
      this.record(envelope.verification);
      const payload = envelope.payload;
      if (
        !payload ||
        envelope.signer?.subject !== grant.issuer ||
        payload.issuer !== grant.issuer ||
        payload.ref !== reference.ref ||
        payload.item !== item ||
        payload.grant !== reference.grant ||
        payload.statements.length !== 1
      )
        return fail("evidence-invalid");
      const original = payload.statements[0] as string;
      const checked = await this.inbound.assessClaim(
        { role: "credential", format: "jws-compact", value: original },
        undefined,
      );
      if (
        !checked.claim ||
        checked.claim.id !== item ||
        digestOf(checked.claim) !== payload.statementDigest ||
        !grant.items.some((i) => i.id === item && i.claimType === checked.claim?.claimType)
      )
        return fail("evidence-invalid");
      const admitted = await this.admitStatementsIn([{ jws: original }], {
        task: this.options.gates?.taskId ?? reference.ref,
        purpose,
        contentTask: this.options.gates?.taskId ?? reference.ref,
      });
      const fact = this.gateMemory.facts.get(item);
      if (fact) {
        const terms: import("../gates/common.js").ItemTerms = {
          policy: {
            id: grant.id,
            permissions: [
              {
                type: "permission",
                action: "use",
                target: item,
                constraints: [
                  { leftOperand: "purpose", operator: "eq", rightOperand: purpose },
                  {
                    leftOperand: "dateTime",
                    operator: "lt",
                    rightOperand: grant.validUntil,
                    ...(profileVersion(activeConfiguration(this.options.gates), "usage-control") ===
                      "0.2" && { datatype: "http://www.w3.org/2001/XMLSchema#dateTime" }),
                  },
                ],
              },
            ],
          },
          inherited: [
            {
              target: item,
              terms:
                fact.terms &&
                profileVersion(activeConfiguration(this.options.gates), "usage-control") === "0.2"
                  ? termsForForwarding(fact.terms, fact.admittedAt ?? "")
                  : (fact.terms ?? null),
            },
          ],
        };
        this.gateMemory.facts.set(item, { ...fact, terms });
        for (const [scope, items] of Object.entries(this.state.contextItems))
          this.state.contextItems[scope] = items.map((i) => (i.id === item ? { ...i, terms } : i));
      }
      this.record({
        type: "original-reference-read",
        holder: grant.issuer,
        item,
        originalIssuer: checked.claim.issuer,
        digest: payload.statementDigest,
        ...admitted,
      });
      this.persist();
      return { ok: admitted.admitted === 1, ...admitted };
    }
    const response = await this.inbound.assessClaim(
      { role: "credential", format: "jws-compact", value: result.jws },
      undefined,
    );
    if (
      !response.claim ||
      response.claim.id !== item ||
      response.claim.issuer !== grant.issuer ||
      response.claim.resourceGrant !== reference.grant ||
      !grant.items.some(
        (i) => i.id === response.claim?.id && i.claimType === response.claim?.claimType,
      )
    )
      return fail("evidence-invalid");
    const admitted = await this.admitStatementsIn([{ jws: result.jws }], {
      task: this.options.gates?.taskId ?? reference.ref,
      purpose,
      contentTask: this.options.gates?.taskId ?? reference.ref,
    });
    this.record({
      type: "resource-read-result",
      ref: reference.ref,
      item,
      grant: result.grant.id,
      ...admitted,
      at: this.now(),
    });
    return { ok: admitted.admitted === 1, ...admitted };
  }

  /** Source address and request fields come from provenance, never from the reading value. */
  structuredRequest(claimType: string): {
    source: string;
    claimType: string;
    originalDigest: string;
  } {
    const items = this.gateMemory.context(this.options.gates?.taskId ?? "*");
    const reading = items.find((i) => i.kind === "reading" && i.claimType === claimType);
    const original = items.find(
      (i) => i.kind === "content" && i.digest === reading?.statement?.originalDigest,
    );
    if (!original)
      throw new RejectError("missing-context", "no source-bound content for this claim");
    const request = { source: original.source, claimType, originalDigest: original.digest };
    this.record({ type: "structured-form-request", ...request, at: this.now() });
    return request;
  }

  /** The host installs a reader with one immutable part and no runtime capabilities. */
  async readContent(
    partId: Iri,
    subject: Iri,
    reader: (part: Readonly<import("../core/types.js").ContentPart>) => unknown,
  ): Promise<{ readings: { statement: JsonObject; jws: string }[]; dropped: number }> {
    const task = this.options.gates?.taskId ?? "*";
    const item = this.gateMemory
      .context(task)
      .find((item) => item.kind === "content" && item.id === partId);
    if (!item?.statement) throw new RejectError("missing-context", "content part is unavailable");
    const originalPart = copyData(
      item.statement,
    ) as unknown as import("../core/types.js").ContentPart;
    const part = Object.freeze({
      ...originalPart,
      bytes: Array.isArray(originalPart.bytes)
        ? Object.freeze([...originalPart.bytes])
        : originalPart.bytes,
    });
    const output = await reader(part);
    const readings: { statement: JsonObject; jws: string }[] = [];
    let dropped = 0;
    for (const [claimType, value] of Object.entries(
      output && typeof output === "object" && !Array.isArray(output) ? output : {},
    )) {
      const declaration = this.options.gates?.readings?.find((r) => r.claimType === claimType);
      const valid = declaration && readingValueAllowed(value, declaration);
      if (!valid) {
        dropped++;
        continue;
      }
      readings.push(
        await this.recordReading({
          task,
          originalDigest: item.digest,
          claimType,
          subject,
          value: value as Json,
        }),
      );
    }
    for (const reading of readings) {
      const rule = this.options.gates?.reliance?.rules.find(
        (r) => r.claimType === reading.statement.claimType,
      );
      if (rule?.methods.includes("model-output"))
        await this.admitStatements([reading], {
          task,
          taskId: task,
          subject,
          purpose: item.admittedPurpose,
        });
    }
    return { readings, dropped };
  }

  /** UNS-3: the runtime, not the core, fixes authorship, method and provenance. */
  recordReading(input: {
    task: Iri;
    originalDigest: string;
    claimType: string;
    subject: Iri;
    value: Json;
    terms?: import("../gates/common.js").ItemTerms;
  }): Promise<{ statement: JsonObject; jws: string }> {
    return this.exclusive(async () => {
      this.selectConversation(input.task);
      const implementation = this.#implementation;
      if (implementation.statement.core.kind === "undeclared")
        throw new RejectError("missing-context", "a reading needs a declared core implementation");
      const original = this.gateMemory
        .context(input.task)
        .find((item) => item.digest === input.originalDigest);
      if (!original)
        throw new RejectError(
          "missing-context",
          "the reading does not name content in this task's context",
        );
      if (original.kind === "content") {
        const declaration = this.options.gates?.readings?.find(
          (r) => r.claimType === input.claimType,
        );
        if (!declaration || !readingValueAllowed(input.value, declaration))
          throw new RejectError("structured-form-required", "reading is outside the declared type");
      }
      const key = this.keysByAlg.get("EdDSA");
      if (!key) throw new RejectError("unknown-key", "no authoring agent key");
      const implementationId = this.registerIdentifier(implementation.statement.id);

      const statement: JsonObject = {
        id: this.newId(),
        issuer: this.identity.actor,
        subject: input.subject,
        claimType: input.claimType,
        value: input.value,
        method: "model-output",
        asOf: this.now(),
        originalDigest: input.originalDigest,
        implementation: implementationId,
        implementationDigest: implementation.digest,
      };
      // A reading inherits the original's terms. The caller cannot loosen them.
      if (original.terms) {
        const terms =
          profileVersion(activeConfiguration(this.options.gates), "usage-control") === "0.2"
            ? termsForForwarding(original.terms, original.admittedAt ?? "")
            : original.terms;
        statement.terms = terms as unknown as Json;
      }
      const jws = await signCompact(key, TYP.statement, statement);
      this.record({ type: "reading", statement, digest: digestOf(statement), at: this.now() });
      const item = {
        ...original,
        id: String(statement.id),
        label: `Reading of ${original.label}`,
        source: this.identity.actor,
        subject: input.subject,
        claimType: input.claimType,
        method: "model-output",
        kind: "reading" as const,
        statement,
        identifiers: identifiersIn(statement),
        accepted: false,
        digest: digestOf(statement),
      };
      const sink = this.options.gates?.sink;
      sink?.emit({
        part: "memory",
        kind: "store",
        ...(sink.linked ? { linkedInputs: [memoryLink(item)] } : {}),
        caption: `Model-output reading of unstructured data ${input.originalDigest}; claim ${input.claimType}.`,
      });
      this.gateMemory.enter(input.task, item);
      this.persist();
      return { statement, jws };
    });
  }

  /** Factual statements available to a core, copied from gate-held task memory only. */
  admittedStatements(): readonly JsonObject[] {
    return this.admittedStatementItems().map((item) => copyData(item.statement));
  }

  /** Detached task facts. Hosts can restrict revisions to deliveries they finally admitted. */
  admittedFacts({
    includeSuperseded = false,
    isAdmittedReceipt,
  }: {
    includeSuperseded?: boolean;
    isAdmittedReceipt?: (receipt: string) => boolean;
  } = {}): readonly AdmittedFact[] {
    if (isAdmittedReceipt) return this.confirmedFacts(isAdmittedReceipt, includeSuperseded);
    const task = this.options.gates?.taskId ?? "*";
    const facts = new Map<string, AdmittedFact>();
    const ordered = [...this.admittedStatementItems()].sort(
      (a, b) => (a.admissionOrder ?? 0) - (b.admissionOrder ?? 0),
    );
    for (const { kind: _kind, accepted: _accepted, admissionOrder: _order, ...fact } of ordered) {
      facts.set(fact.id, fact);
    }
    if (includeSuperseded) {
      const history = this.gateMemory.history(task);
      for (const fact of Object.values(this.gateMemory.precedenceHolds)) {
        if (
          fact.supersededBy &&
          !this.gateMemory.facts.has(fact.id) &&
          (fact.admittingDelivery?.task === task ||
            history.some(
              (item) => item.id === fact.id && item.digest === fact.digest && item.supersededBy,
            ))
        )
          facts.set(fact.id, fact);
      }
    }
    return [...facts.values()].map(({ supersedingRevision: _revision, ...fact }) => copyData(fact));
  }

  private confirmedFacts(
    isAdmittedReceipt: (receipt: string) => boolean,
    includeSuperseded: boolean,
  ): readonly AdmittedFact[] {
    const task = this.options.gates?.taskId ?? "*";
    const history = this.gateMemory.history(task);
    const confirmed = (fact: AdmittedFact) =>
      fact.admittingDelivery !== undefined &&
      isAdmittedReceipt(fact.admittingDelivery.receipt) === true;
    const isAdmission = (item: ContextItem) =>
      !!item.statement &&
      (((item.kind === "statement" || item.kind === "reading") && item.accepted === true) ||
        ((item.kind === "statement" || item.kind === "precedence-hold") &&
          item.admissionOrder !== undefined &&
          (item.supersededBy || item.disputedWith?.length)));
    const isTombstone = (item: ContextItem) =>
      (item.kind === "memory" || item.kind === "precedence-hold") &&
      item.admissionOrder !== undefined &&
      !item.statement;
    const confirmedHistory = new Map<string, ContextItem[]>();
    const items: ContextItem[] = [];
    for (const item of history) {
      const admission = isAdmission(item);
      if ((!admission && !isTombstone(item)) || !confirmed(item)) continue;
      if (admission) items.push(item);
      const revisions = confirmedHistory.get(item.id);
      if (revisions) revisions.push(item);
      else confirmedHistory.set(item.id, [item]);
    }
    // Receipt verdicts select the history for recall. The gate's current facts can include a
    // newer unconfirmed revision or omit a revision provisionally held by precedence.
    items.sort((a, b) => (a.admissionOrder ?? 0) - (b.admissionOrder ?? 0));
    const facts = new Map<string, AdmittedFact>();
    for (const {
      kind: _kind,
      accepted: _accepted,
      exposedToCore: _exposure,
      admissionOrder: _order,
      ...fact
    } of items) {
      facts.set(fact.id, fact);
    }
    // Older snapshots could store a same-delivery loser solely in the precedence holds.
    for (const fact of Object.values(this.gateMemory.precedenceHolds)) {
      if (
        fact.statement &&
        fact.supersededBy &&
        fact.admittingDelivery?.task === task &&
        !facts.has(fact.id) &&
        confirmed(fact)
      )
        facts.set(fact.id, fact);
    }
    const recalled: AdmittedFact[] = [];
    for (const held of facts.values()) {
      const { supersededBy, supersedingRevision, disputedWith: _dispute, ...fact } = held;
      // An ID-only hold cannot establish the winning revision. An exact winning digest
      // also identifies a confirmed retry after erasure removes its statement payload.
      const superseded =
        supersededBy &&
        (supersedingRevision === undefined ||
          (supersedingRevision.receipt !== undefined &&
            isAdmittedReceipt(supersedingRevision.receipt) === true) ||
          confirmedHistory
            .get(supersededBy)
            ?.some(
              (item) =>
                item.digest === supersedingRevision.digest &&
                item.admittingDelivery?.task === fact.admittingDelivery?.task &&
                item.admittedPurpose === fact.admittedPurpose,
            ));
      if (superseded) {
        if (includeSuperseded) recalled.push(copyData({ ...fact, supersededBy }));
      } else {
        // A tie refuses the incoming delivery. An already confirmed fact remains recallable.
        recalled.push(copyData(fact));
      }
    }
    return recalled;
  }

  private admittedStatementItems(): readonly (ContextItem &
    Required<Pick<ContextItem, "statement">>)[] {
    return this.gateMemory
      .context(this.options.gates?.taskId ?? "*")
      .filter((item): item is ContextItem & Required<Pick<ContextItem, "statement">> => {
        const current = this.gateMemory.facts.get(item.id);
        return (
          item.accepted === true &&
          !!item.statement &&
          current?.digest === item.digest &&
          current.admittingDelivery?.receipt === item.admittingDelivery?.receipt
        );
      });
  }
  /**
   * The agreement this agent formed in one conversation, named by its terms digest, with
   * the two signed messages that formed it as this agent recorded them.
   */
  agreementProof(conversation: string): { digest: string; offer: string; acceptance: string } {
    const agreement = Object.values(this.state.agreements).find(
      (a) => a.conversation === conversation,
    );
    const offer = agreement && this.state.recordMessages[agreement.offer];
    const acceptance = agreement && this.state.recordMessages[agreement.acceptance];
    if (!agreement || !offer?.jws || !acceptance?.jws)
      throw Error(`no recorded agreement in ${conversation}`);
    return { digest: agreement.termsDigest, offer: offer.jws, acceptance: acceptance.jws };
  }

  /** Whether this runtime is configured to check an independent record mirror. */
  get hasRecordMirror(): boolean {
    return this.options.gates?.recordMirror !== undefined;
  }

  /** This agent's record head: the sequence and chain hash of its last entry. */
  recordHead(): { seq: number; hash: string } {
    const head = this.trustedAuditHead();
    if (!head?.seq || !verifyLedgerAtHead(this.auditEntries(), head).ok)
      throw Error("this agent's record head is unavailable");
    this.ledger.enableRangeCommitments?.();
    return head;
  }

  private statementAt(entries: readonly LedgerEntry[], point: LedgerHead): string | undefined {
    const first = entries[0];
    if (first && first.seq === point.seq + 1 && first.prev === point.hash)
      return checkpointedImplementation(entries)?.statement;
    return entries.find(({ seq, hash }) => seq === point.seq && hash === point.hash)?.statement;
  }

  /** Statement at a verified record point, for a peer to include in its anchor receipt. */
  recordStatementAt(point: LedgerHead): string | undefined {
    const entries = this.auditEntries();
    if (!verifyLedgerAtHead(entries, this.trustedAuditHead()).ok)
      throw Error("this agent's record head is unavailable");
    return this.statementAt(entries, point);
  }

  /** Original approval rows a peer needs to attest legacy redactions for this interval. */
  legacyApprovalsForRecord(from: LedgerHead, through: LedgerHead): readonly LedgerEntry[] {
    const all = this.auditEntries();
    if (!verifyLedgerAtHead(all, this.trustedAuditHead()).ok)
      throw Error("this agent's record head is unavailable");
    if (from.seq === through.seq && from.hash === through.hash) return [];
    const rows = all.filter(({ seq }) => seq > from.seq && seq <= through.seq);
    if (!verifyLedgerRange(rows, from, through, undefined, this.statementAt(all, from)).ok)
      throw Error("the retained record does not match the witnessed interval");
    return copyData(rows.filter((entry) => !entry.recordDigest && legacyApprovalRedaction(entry)));
  }

  /**
   * Brief 31 item 4: sign a receipt for a peer's record head that this agent was shown, and
   * keep it in this agent's own record. A forum accepts a range segment anchored there.
   */
  witnessRecordHead(
    head: {
      actor: string;
      party: string;
      seq: number;
      hash: string;
      statement?: string;
      interval?: { conversation: string; from: LedgerHead };
    },
    legacyApprovals: readonly LedgerEntry[] = [],
    beforePersist?: (jws: string) => void | Promise<void>,
  ): Promise<{ jws: string }> {
    return this.exclusive(async () => {
      const key = this.keysByAlg.get("EdDSA");
      if (!key || !this.identity.party) throw Error("record signing key unavailable");
      const approvalRedactions = legacyApprovals.map((entry) => {
        const redacted = legacyApprovalRedaction(entry);
        if (
          !redacted ||
          !head.interval ||
          entry.seq > head.seq ||
          entry.seq <= head.interval.from.seq ||
          !verifyLedgerEntrySeal(entry)
        )
          throw Error("invalid approval row for the witnessed interval");
        return digestOf(redacted);
      });
      const at = this.now();
      const redactions = approvalRedactions.length ? { approvalRedactions } : {};
      const receipt = {
        type: "RecordAnchorReceipt",
        actor: this.identity.actor,
        party: this.identity.party,
        subject: head.actor,
        subjectParty: head.party,
        seq: head.seq,
        hash: head.hash,
        ...(head.statement !== undefined ? { statement: head.statement } : {}),
        ...(head.interval ? { interval: head.interval } : {}),
        ...redactions,
        at,
      };
      const jws = await signCompact(key, "awp-record-anchor+jws", receipt);
      await beforePersist?.(jws);
      this.record({ type: "record-anchor-receipt", ...head, ...redactions });
      this.persist();
      return { jws };
    });
  }

  /**
   * Export this agent's record for a forum. By default the segment carries the whole
   * record. With an anchor (brief 31 item 4) it carries the entries after the anchor entry,
   * the anchor's chain hash, and the peer's receipt for that anchor.
   */
  exportRecord(
    conversation: string,
    anchor?: LedgerHead & { receipt: string },
    terminal?: LedgerHead & { receipt: string },
  ): Promise<{ jws: string }> {
    return this.exclusive(async () => {
      const key = this.keysByAlg.get("EdDSA");
      if (!key || !this.identity.party) throw Error("record signing key unavailable");
      if (anchor && !terminal) throw Error("a range needs a witnessed terminal");
      const all = this.auditEntries();
      if (
        this.ledger.requiresTrustedCheckpoint &&
        !verifyLedgerAtHead(all, this.trustedAuditHead()).ok
      )
        throw Error("this agent's record head is unavailable");
      const entries = all.filter(
        (entry) => entry.seq > (anchor?.seq ?? 0) && (!terminal || entry.seq <= terminal.seq),
      );
      const from = anchor ?? LEDGER_GENESIS;
      if (
        terminal &&
        !verifyLedgerRange(entries, from, terminal, undefined, this.statementAt(all, from)).ok
      )
        throw Error("the retained record does not match the witnessed interval");
      let witnessedApprovals: readonly string[] = [];
      if (
        terminal &&
        entries.some((entry) => legacyApprovalRedaction(entry) && !entry.recordDigest)
      ) {
        const verified = await verifyStatement(terminal.receipt, {
          trust: this.trust,
          typ: "awp-record-anchor+jws",
          role: "actor",
          schema: anchorReceiptSchema,
          limits: RECORD_LIMITS,
          at: this.now(),
          verifier: this.identity.actor,
        });
        const receipt = verifiedWitnessReceipt(verified, terminal);
        if (
          receipt &&
          receipt.subject === this.identity.actor &&
          receipt.subjectParty === this.identity.party &&
          receipt.interval?.conversation === conversation &&
          digestOf(receipt.interval.from) ===
            digestOf(anchor ? { seq: anchor.seq, hash: anchor.hash } : LEDGER_GENESIS)
        )
          witnessedApprovals = receipt.approvalRedactions ?? [];
      }
      const messages: { direction: "in" | "out"; digest: string; jws: string }[] = [];
      for (const { direction, digest, jws, conversation: recorded } of Object.values(
        this.state.recordMessages,
      )) {
        if (recorded !== conversation || !jws) continue;
        if (
          !entries.some(
            ({ record }) =>
              record.type === `message-${direction}` &&
              record.digest === digest &&
              (!anchor || this.rangeMessageRecord(record, conversation)),
          )
        )
          continue;
        if (anchor && !(await this.rangeMessage(jws, conversation, digest))) continue;
        messages.push({ direction, digest, jws });
      }
      const signed = await Promise.all(
        entries.map(async (entry) => {
          let disclosed: LedgerRangeEntry = entry;
          const approval = legacyApprovalRedaction(entry);
          if (
            approval ||
            (anchor &&
              !(entry.sealVersion === 2 && entry.record.type === "implementation-statement") &&
              !messages.some(
                ({ direction, digest }) =>
                  this.rangeMessageRecord(entry.record, conversation) &&
                  entry.record.type === `message-${direction}` &&
                  entry.record.digest === digest,
              ))
          ) {
            if (
              !entry.recordDigest &&
              (!approval || !witnessedApprovals.includes(digestOf(approval)))
            )
              throw Error("record has no commitment for redaction");
            disclosed = approval ?? { ...entry, record: null };
          }
          return {
            entry: disclosed,
            proof: await signCompact(key, "awp-record-entry+jws", disclosed),
          };
        }),
      );
      const segment = {
        type: "RecordSegment",
        actor: this.identity.actor,
        party: this.identity.party,
        conversation,
        ...(anchor ? { anchor } : {}),
        ...(terminal ? { terminal } : {}),
        entries: signed,
        messages,
      };
      return { jws: await signCompact(key, "awp-record-segment+jws", segment) };
    });
  }

  /**
   * Whether the record is kept for a stated period. A policy the record already states binds
   * an agent that is opened without the option too.
   */
  private keepsRecordByPolicy(): boolean {
    return this.recordPolicy !== undefined || this.ledger.statesRecordPolicy?.() === true;
  }

  private requireRecordPolicy(): void {
    if (!this.keepsRecordByPolicy()) throw new Error("This agent states no record policy");
  }

  /** The filed ranges that hold entries, read from the record once and after each change. */
  private openFiledRanges(): readonly FiledRange[] {
    this.filedRanges ??= openFiledRanges(this.auditEntries());
    return this.filedRanges;
  }

  private recordFiling(record: LedgerEntry["record"]): void {
    this.record(record);
    this.filedRanges = undefined;
  }

  /**
   * Before a range is filed, record which entries it covers, so that they are held until the
   * forum closes the claim (AC-4a). `recordEvidenceFor` has already verified the request.
   */
  private recordFiledRange(plan: EffectPlan, activity: Iri): void {
    if (!this.keepsRecordByPolicy()) return;
    const filed = filedRequest(String(plan.params.request));
    if (!plan.intent.recipient) throw new Error("A filed range names its forum");
    this.recordFiling({
      type: "record-range-filed",
      ...filed,
      forum: plan.intent.recipient,
      activity,
      at: this.now(),
    });
  }

  /**
   * Release the ranges an effect filed when its own adapter states that nothing was done:
   * the forum was not reached, or took no claim. What a peer says about it releases nothing,
   * and neither does an uncertain outcome.
   */
  private releaseUnfiledRanges(effect: EffectState): void {
    if (!this.effectAdapters.get(effect.adapter)?.releasesRecord || !this.keepsRecordByPolicy())
      return;
    const unfiled = new Map(
      this.openFiledRanges()
        .filter(({ activity }) => activity === effect.activity)
        .map((range) => [canonicalJson([range.forum, range.case]), range]),
    );
    for (const range of unfiled.values())
      this.recordFiling({
        type: "record-range-released",
        case: range.case,
        forum: range.forum,
        activity: effect.activity,
        at: this.now(),
      });
  }

  /**
   * Release the ranges of each claim whose forum has decided it, by its own admitted decision.
   * A forum decides a claim once, so that closes it whether or not it settles who was at fault.
   * The decision statement has no way to say that it is interim, so every one is final.
   */
  private closeFiledClaims(): void {
    if (!this.keepsRecordByPolicy()) return;
    const decisions = [...this.gateMemory.facts.values()].filter(
      ({ claimType }) => claimType === "forum.decision",
    );
    if (!decisions.length) return;
    const open = new Map(
      this.openFiledRanges().map((range) => [canonicalJson([range.forum, range.case]), range]),
    );
    for (const range of open.values()) {
      const decision = decisions.find(
        ({ source, statement }) => source === range.forum && statement?.case === range.case,
      );
      if (decision)
        this.recordFiling({
          type: "forum-claim-closed",
          case: range.case,
          forum: range.forum,
          decision: decision.digest,
          at: this.now(),
        });
    }
  }

  /**
   * Record, on the operator's instruction, that a forum closed a claim without a decision this
   * agent admitted: it refused the claim, or the operator knows that nothing was filed. Until
   * then the filed range is held, also after an outcome that stays uncertain.
   */
  recordClaimClosed(forum: Iri, claim: Iri, reason: string): Promise<void> {
    return this.exclusive(async () => {
      this.requireRecordPolicy();
      this.ensureRecordWritable();
      if (!reason.trim()) throw new Error("Expected the reason the claim is closed");
      if (!this.openFiledRanges().some((open) => open.forum === forum && open.case === claim))
        throw new Error("No such open claim in this agent's record");
      this.recordFiling({
        type: "forum-claim-closed",
        case: claim,
        forum,
        closedBecause: reason,
        at: this.now(),
      });
      this.persist();
    });
  }

  /**
   * Close a conversation on the operator's instruction. The period of its entries then runs from
   * here instead of from its last entry. It takes no further message while the state still holds
   * it; a message admitted after that opens it again.
   */
  closeConversation(conversation: Iri, reason: string): Promise<void> {
    return this.exclusive(async () => {
      this.requireRecordPolicy();
      this.ensureRecordWritable();
      if (!reason.trim()) throw new Error("Expected the reason to close the conversation");
      const known = this.state.conversations[conversation];
      if (
        !known &&
        !this.auditEntries().some(
          ({ record }) => record.producer !== "core" && record.conversation === conversation,
        )
      )
        throw new Error("No such conversation in this agent's record");
      this.dropQuestions(reason, conversation);
      const { phase } = known ? this.apply(known, { type: "expire", at: this.now() }) : {};
      this.record({
        type: "closed-locally",
        conversation,
        // Old conversations are compacted out of the state and are over.
        phase: phase ?? "expired",
        reason,
        at: this.now(),
      });
      this.persist();
    });
  }

  /**
   * The agreements that hold entries of the record now, each by the name to end it with.
   * `formed` is false when entries name the agreement but the record doesn't show its formation,
   * such as one a payment refers to by the digest of its terms.
   */
  agreementsHoldingRecord(): readonly { readonly agreement: string; readonly formed: boolean }[] {
    this.requireRecordPolicy();
    return agreementsInEffect(this.auditEntries(), this.now());
  }

  /**
   * Record that an agreement ended at the time or on the condition its own terms state. The
   * runtime reads no domain terms, so the host says so. Until it does, an agreement counts as
   * in effect and every entry that concerns it is held. An agreement the record only refers to
   * is ended by the name its entries use.
   */
  recordAgreementEnded(agreement: string, condition: string): Promise<void> {
    return this.exclusive(async () => {
      this.requireRecordPolicy();
      this.ensureRecordWritable();
      if (!condition.trim()) throw new Error("Expected the condition that ended the agreement");
      const entries = this.auditEntries().filter(({ record }) => record.producer !== "core");
      // Two offers with one id and the same terms form agreements with one id.
      const formed = new Set(
        entries.flatMap(({ record }) =>
          record.type === "agreement" && record.id === agreement ? [record.conversation] : [],
        ),
      );
      if (!formed.size) {
        const same = entries.flatMap(({ record }) =>
          record.type === "agreement" && record.termsDigest === agreement ? [record.id] : [],
        );
        if (same.length)
          throw new Error(`End an agreement in this record by its id: ${same.join(", ")}`);
        if (!entries.some(({ record }) => agreementNamedIn(record) === agreement))
          throw new Error("No such agreement in this agent's record");
      }
      const at = this.now();
      const targets = [...(formed.size ? formed : [undefined])].filter(
        (conversation) =>
          typeof conversation !== "string" ||
          !this.commitments02(conversation) ||
          this.currentAgreement(agreement, conversation)?.status === "in-effect",
      );
      if (!targets.length) throw new Error("The agreement is not in effect");
      for (const conversation of targets) {
        const entry = this.record({
          type: "agreement-ended",
          agreement,
          ...(conversation === undefined ? {} : { conversation }),
          condition,
          // The period never starts before the entry that shows the end.
          endedAt: at,
          at,
        });
        this.options.gates?.sink?.emit({
          part: "record",
          kind: "record",
          ...this.linkedRecord(entry),
          caption: "The end of the agreement is recorded; the period of its entries starts now.",
        });
      }
      this.persist();
    });
  }

  /**
   * Keep a receipt that another party signed for a point of this agent's record. A receipt
   * that a remaining range relies on is carried into the kept point when entries are removed.
   */
  holdWitnessReceipt(receipt: string): Promise<void> {
    return this.exclusive(async () => {
      this.requireRecordPolicy();
      const checked = await verifyStatement(receipt, {
        trust: this.trust,
        typ: "awp-record-anchor+jws",
        role: "actor",
        schema: anchorReceiptSchema,
        limits: RECORD_LIMITS,
        at: this.now(),
        verifier: this.identity.actor,
      });
      const point = checked.payload;
      const entries = this.auditEntries();
      const [first] = entries;
      const onChain = ({ seq, hash }: LedgerHead) =>
        (seq === 0 && hash === LEDGER_GENESIS.hash) ||
        entries.some((entry) => entry.seq === seq && entry.hash === hash) ||
        (first?.seq === seq + 1 && first.prev === hash);
      if (
        !point ||
        !verifiedWitnessReceipt(checked, point) ||
        point.subject !== this.identity.actor ||
        point.subjectParty !== this.identity.party ||
        !onChain(point) ||
        (point.interval && !onChain(point.interval.from))
      )
        throw new Error("Not a witness receipt for a point of this agent's record");
      this.record({
        type: "witness-receipt-held",
        witness: point.actor,
        party: point.party,
        seq: point.seq,
        hash: point.hash,
        receipt,
        at: this.now(),
      });
      this.persist();
    });
  }

  private savedPlanQuestion(pending: PendingAction) {
    const cont = pending.continuation as unknown as Continuation;
    return (
      this.commitments02(pending.conversation) &&
      (cont.type === "message" || cont.type === "release-message") &&
      !!cont.after
    );
  }

  private expirePlanQuestions(conversation: Iri) {
    if (!this.commitments02(conversation)) return;
    for (const pending of Object.values(this.state.pending)) {
      if (pending.conversation !== conversation || !this.savedPlanQuestion(pending)) continue;
      const { end } = this.questionEnd(pending);
      if (end && !instantBefore(this.now(), end))
        this.dropQuestions("expired", conversation, true, pending.actionDigest);
    }
  }

  /** A question's own deadline takes precedence over the stated period. */
  private questionEnd(pending: PendingAction) {
    const conv = this.state.conversations[pending.conversation];
    const challenge = conv?.phase === "challenged" ? conv.challenge?.expiresAt : undefined;
    const continuation = pending.continuation as unknown as Continuation;
    const expiry =
      continuation.type === "release-message"
        ? continuation.message?.expiresAt
        : continuation.type === "message" && continuation.after && !this.recordPolicy
          ? new Date(
              Date.parse(pending.createdAt) +
                Math.min(
                  this.options.messageLifetimeMs ?? DEFAULT_LIFETIME_MS,
                  this.limits.maxMessageLifetimeMs,
                ),
            ).toISOString()
          : undefined;
    const expiresAt =
      expiry && challenge && instantBefore(challenge, expiry) ? challenge : (expiry ?? challenge);
    const end =
      expiry || !this.recordPolicy
        ? expiresAt
        : questionExpiry(this.recordPolicy, pending.createdAt, challenge);
    return { end, expiresAt };
  }

  /** One entry per outstanding question. Older snapshots have the time on the request. */
  private questionsForRecord() {
    const questions: RecordQuestion[] = [];
    for (const pending of Object.values(this.state.pending)) {
      const { conversation, createdAt, actionDigest } = pending;
      questions.push({
        kind: "question",
        conversation,
        actionDigest,
        since: createdAt,
        ...this.questionEnd(pending),
        drop: () => this.cancelQuestion(pending, this.now()),
      });
    }
    const askedAt = (actionDigest: string) =>
      this.auditEntries().findLast(({ record }) => this.isRequest(record, { actionDigest }))?.at;
    for (const [id, hold] of Object.entries(this.state.trustHolds)) {
      const since = hold.createdAt ?? askedAt(hold.digest) ?? hold.message.createdAt;
      questions.push({
        kind: "trust question",
        conversation: hold.message.conversation,
        actionDigest: hold.digest,
        since,
        end: this.recordPolicy
          ? questionExpiry(this.recordPolicy, since, hold.expiresAt)
          : hold.expiresAt,
        drop: (reason) => {
          delete this.state.trustHolds[id];
          if (reason === "expired") this.declineHeldAcceptance(hold.message, reason, hold.wire);
        },
      });
    }
    for (const [digest, hold] of Object.entries(this.state.configurationHolds ?? {})) {
      const since = hold.createdAt ?? askedAt(digest) ?? hold.expiresAt;
      questions.push({
        kind: "question",
        conversation: hold.intent.conversation,
        actionDigest: digest,
        since,
        end: this.recordPolicy
          ? questionExpiry(this.recordPolicy, since, hold.expiresAt)
          : hold.expiresAt,
        drop: (reason) => {
          this.dropConfigurationHold(digest, reason);
        },
      });
    }
    // CORE-IN-22 has no action to resume. The request itself is the pending work.
    const roles = new Map<string, RecordQuestion>();
    for (const { record, at } of this.auditEntries()) {
      const { type, messageDigest, conversation } = record;
      if (typeof messageDigest !== "string" || record.producer === "core") continue;
      if (type === "gate-decision" || type === "question-dropped") roles.delete(messageDigest);
      if (type === "approval-requested" && !record.actionDigest && typeof conversation === "string")
        roles.set(messageDigest, {
          kind: "question",
          conversation,
          messageDigest,
          since: at,
          end: this.recordPolicy && questionExpiry(this.recordPolicy, at),
        });
    }
    return [...questions, ...roles.values()];
  }

  private dropQuestions(
    reason: string,
    conversation?: Iri,
    expiredOnly = false,
    digest?: string,
  ): void {
    if (!expiredOnly && !digest && this.hasCommitments02()) {
      // A question dropped for a non-final reason can be asked afresh.
      for (const [id, seen] of Object.entries(this.state.seen)) {
        if (
          seen.disposition !== "pending-approval" ||
          (conversation && seen.conversation !== conversation)
        )
          continue;
        const msg = this.retainedMessageViews.get(id);
        if (msg?.kind === "accept" && this.ownOffer(msg)) {
          // The question is closed, but the acceptance still needs an answer by its deadline.
          this.state.seen[id] = { ...seen, disposition: "approval-dropped" };
        }
      }
    }
    if (!this.keepsRecordByPolicy()) {
      if (this.hasCommitments02()) {
        for (const pending of Object.values(this.state.pending)) {
          if (
            !this.savedPlanQuestion(pending) ||
            (conversation && conversation !== pending.conversation) ||
            (digest && digest !== pending.actionDigest)
          )
            continue;
          const { end } = this.questionEnd(pending);
          const expired = end && !instantBefore(this.now(), end);
          if (expiredOnly && !expired) continue;
          this.finishHold(
            {
              kind: "question",
              conversation: pending.conversation,
              actionDigest: pending.actionDigest,
              since: pending.createdAt,
              expiresAt: end,
            },
            expired ? "expired" : reason,
          );
          this.cancelQuestion(pending, this.now());
        }
      }
      if (this.hasCommitments02() && !expiredOnly) {
        for (const [id, hold] of Object.entries(this.state.trustHolds))
          if (
            hold.message.kind === "accept" &&
            this.ownOffer(hold.message) &&
            (!conversation || conversation === hold.message.conversation) &&
            (!digest || hold.digest === digest)
          )
            delete this.state.trustHolds[id];
        for (const [id, hold] of Object.entries(this.state.configurationHolds ?? {}))
          if (
            this.heldConfigurationAccept(hold) &&
            (!conversation || conversation === hold.intent.conversation) &&
            (!digest || id === digest)
          )
            this.dropConfigurationHold(id, reason);
      }
      if (conversation !== undefined && !expiredOnly)
        for (const [id, pending] of Object.entries(this.state.pending))
          if (pending.conversation === conversation && (!digest || digest === id))
            delete this.state.pending[id];
      return;
    }
    const at = this.now();
    for (const question of this.questionsForRecord()) {
      if (conversation !== undefined && conversation !== question.conversation) continue;
      if (digest !== undefined && question.actionDigest !== digest) continue;
      const expired = !!question.end && !instantBefore(at, question.end);
      if (expiredOnly && !expired) continue;
      this.finishHold(
        expired ? { ...question, expiresAt: question.end } : question,
        expired ? "expired" : reason,
      );
      question.drop?.(expired ? "expired" : reason);
      if (expired && question.messageDigest && this.commitments02(question.conversation)) {
        const held = [...this.retainedMessageViews.values()].find(
          (msg) => msg.kind === "accept" && digestOf(msg) === question.messageDigest,
        );
        if (held) this.declineHeldAcceptance(held, "expired");
      }
    }
    if (expiredOnly && digest === undefined) this.closeExpiredChallenges(at);
  }

  private closeExpiredChallenges(at: string) {
    for (const conv of Object.values(this.state.conversations))
      if (
        conv.phase === "challenged" &&
        conv.challenge &&
        !instantBefore(at, conv.challenge.expiresAt)
      )
        this.closeLocally(conv.id, "refused", "expired");
  }

  private isRequest(
    row: LedgerEntry["record"],
    subject: { actionDigest?: string; messageDigest?: string },
  ) {
    if (row.producer === "core") return false;
    if (row.type === "approval-requested")
      return subject.actionDigest
        ? row.actionDigest === subject.actionDigest
        : !row.actionDigest && row.messageDigest === subject.messageDigest;
    return (
      this.keepsRecordByPolicy() &&
      !!subject.actionDigest &&
      (row.type === "trust-requested"
        ? row.digest === subject.actionDigest
        : row.type === "configuration-approval-requested" &&
          row.actionDigest === subject.actionDigest)
    );
  }

  /** The last question on this subject, and only the entries that came after it. */
  private heldQuestion(question: Pick<RecordQuestion, "actionDigest" | "messageDigest">) {
    const { actionDigest, messageDigest } = question;
    const subject = actionDigest ? { actionDigest } : { messageDigest };
    const entries = this.auditEntries();
    const request = entries.findLastIndex(({ record }) => this.isRequest(record, subject));
    const about = this.rowAbout(entries[request]?.record);
    const matches = (row: LedgerEntry["record"]) =>
      actionDigest ? row.actionDigest === actionDigest : row.messageDigest === messageDigest;
    const since = entries.slice(request + 1);
    const dropped = since.some(
      ({ record }) => record.type === "question-dropped" && matches(record),
    );
    const answer = since.find(
      ({ record }) => record.type === "approval" && matches(record),
    )?.record;
    const hold = entries.findLast(
      ({ record }) =>
        record.type === "gate-decision" &&
        (about.messageDigest ? record.messageDigest === about.messageDigest : matches(record)),
    );
    return { subject, about, dropped, answer, hold };
  }

  /** The reply and spent id are saved before lookup. A later gate decision settles the retry. */
  private finishInterruptedConfiguration() {
    // Submissions are serialized. The last signed configuration answer may belong to
    // an earlier request, even when a later question has already been answered.
    const entries = this.auditEntries();
    const questions = new Set<string>();
    for (const { record } of entries)
      if (
        record.type === "configuration-approval-requested" &&
        record.verdict === "ask-principal" &&
        typeof record.actionDigest === "string"
      )
        questions.add(record.actionDigest);
    const reply = entries.findLast(
      ({ record }) =>
        record.type === "approval" &&
        typeof record.proofDigest === "string" &&
        typeof record.actionDigest === "string" &&
        questions.has(record.actionDigest),
    );
    if (typeof reply?.record.actionDigest !== "string") return;
    const { actionDigest } = reply.record;
    const { answer, hold } = this.heldQuestion({ actionDigest });
    if (
      typeof answer?.id !== "string" ||
      answer.id !== reply.record.id ||
      !this.state.usedApprovals[answer.id] ||
      hold?.record.outcome !== "ask-principal" ||
      hold.seq > reply.seq
    )
      return;
    this.endHeldRun(
      hold.record,
      actionDigest,
      answer.decision === "approve" ? "execution-failed" : "approval-denied",
      "The configuration decision was interrupted.",
    );
    this.persist();
  }

  private finishHold(question: RecordQuestion, reason: string): void {
    const { conversation, expiresAt } = question;
    const { subject, about, dropped, answer, hold } = this.heldQuestion(question);
    if (dropped) return;
    const at = this.now();
    if (hold?.record.outcome === "ask-principal") {
      const unanswered = this.commitmentsVersion02(
        typeof hold.record.configuration === "string"
          ? hold.record.configuration
          : this.state.conversations[conversation]?.configuration,
      );
      if (typeof answer?.id === "string") this.state.usedApprovals[answer.id] = true;
      if (!answer)
        this.recordEnding({
          type: "approval",
          conversation,
          ...subject,
          ...about,
          at,
          decision: reason === "expired" || unanswered ? "timeout" : "deny",
          ...(unanswered && {
            detail: reason === "sender-established" ? "superseded" : reason,
          }),
          reason: "approval-denied",
        });
      const failure =
        answer?.decision !== "approve"
          ? "approval-denied"
          : reason === "expired" ||
              reason === "stopped-by-principal" ||
              reason === "bounds-exceeded"
            ? reason
            : "conversation-closed";
      this.endHeldRun(
        hold.record,
        question.actionDigest,
        failure,
        reason === "expired"
          ? "The question expired."
          : reason === "bounds-exceeded"
            ? "Inbound rate limit exceeded."
            : reason === "approval-denied"
              ? "The principal denied approval."
              : "The question was withdrawn.",
      );
    }
    this.recordEnding({
      type: "question-dropped",
      conversation,
      ...subject,
      reason,
      at,
      ...(expiresAt ? { expiresAt } : {}),
    });
  }

  private endHeldRun(
    hold: LedgerEntry["record"],
    actionDigest: string | undefined,
    failure: string,
    caption: string,
  ) {
    const inbound = hold.gate === "inbound-gate";
    const part = inbound ? "inbound-gate" : "outbound-gate";
    const sink = this.options.gates?.sink;
    const recordSubject = {
      ...(typeof hold.messageDigest === "string"
        ? messageSubject(
            hold.messageDigest,
            hold.digestBasis as MessageDigestBasis,
            String(hold.messageId),
          )
        : actionSubject(String(hold.actionDigest))),
      configuration: String(hold.configuration),
    };
    sink?.beginRun?.(part);
    if (failure !== "approval-denied")
      sink?.emit({
        part,
        kind: "check",
        check: inbound ? "integrity" : "limits-approval",
        verdict: "fail",
        reason: failure,
        recordSubject,
        caption,
      });
    sink?.emit({
      part,
      kind: "decision",
      verdict: "fail",
      outcome: inbound ? "refuse" : "stop",
      reason: failure,
      recordSubject,
      actionDigest,
      caption,
    });
  }

  /** The work that still holds the record now. A returned entry is a snapshot. */
  workHoldingRecord(): readonly RecordWork[] {
    this.requireRecordPolicy();
    const at = this.now();
    const work: RecordWork[] = [];
    for (const { kind, conversation, since, end } of this.questionsForRecord())
      if (!end || instantBefore(at, end))
        work.push({ kind, conversation, since, ...(end ? { end } : {}) });
    for (const release of this.releasing.values()) work.push({ ...release });
    for (const a of Object.values(this.state.agreements))
      if (
        a.terms.replaces &&
        this.commitments02(a.conversation) &&
        this.currentAgreement(a.id, a.conversation)?.status === "pending"
      )
        work.push({ kind: "agreement change", conversation: a.conversation, since: a.formedAt });
    for (const effect of Object.values(this.state.effects))
      if (effect.status !== "concluded" || effect.unrecorded)
        work.push({ kind: "effect", conversation: effect.conversation, since: effect.startedAt });
    return work;
  }

  /** The latest end of work that still needs each conversation's record. */
  private recordWorkEnds(): ReadonlyMap<string, number> {
    const ends = new Map<string, number>();
    for (const { conversation, end } of this.workHoldingRecord())
      ends.set(
        conversation,
        Math.max(ends.get(conversation) ?? 0, end ? Date.parse(end) : Infinity),
      );
    for (const { conversation, endedAt } of Object.values(this.state.effects))
      if (endedAt)
        ends.set(conversation, Math.max(ends.get(conversation) ?? 0, Date.parse(endedAt)));
    return ends;
  }

  /** The operator has established that the result of this effect cannot be known. */
  concludeEffectUncertain(key: string, reason: string): Promise<void> {
    if (this.executingEffects.has(key))
      return Promise.reject(new Error("Effect is being executed"));
    return this.exclusive(async () => {
      this.requireRecordPolicy();
      this.ensureRecordWritable();
      if (!reason.trim()) throw new Error("Expected the reason the effect cannot be known");
      const effect = this.state.effects[key];
      if (effect?.status === "planned")
        throw new Error("The effect has not started. Use closeConversation to cancel it.");
      if (effect?.status !== "attempting" || !effect.attempts || effect.unrecorded)
        throw new Error("No such effect awaiting a conclusion");
      if (this.executingEffects.has(key)) throw new Error("Effect is being executed");
      await this.conclude(
        effect,
        { conclusion: "uncertain", reason: UNSUCCESSFUL.uncertain, detail: reason },
        "reconciliation",
        true,
      );
    });
  }

  /**
   * Remove the whole segments at the oldest end whose entries have all ended their period and
   * are not held. The ledger checks its entries and the runtime's outstanding work. A caller
   * can only ask, never name what goes. The kept point is durable before anything is deleted.
   */
  removeExpiredRecord(): Promise<RecordRemovalReport> {
    return this.exclusive(async () => {
      this.requireRecordPolicy();
      this.ensureRecordWritable();
      if (this.options.gates?.recordMirror)
        throw new Error("Removing entries of a mirrored record is not supported");
      this.dropQuestions("expired", undefined, true);
      this.closeFiledClaims();
      const removal = this.ledger.prepareRemoval?.(
        this.now(),
        this.#implementation.digest,
        this.recordWorkEnds(),
      );
      if (removal)
        for (const entry of this.ledger.entries()) {
          if (entry.seq > removal.through.seq) break;
          if (entry.record.type === "approval-requested")
            delete this.state.domain[organisationQuestionKey(entry.seq)];
        }
      this.persist();
      removal?.remove();
      const report = {
        segments: removal?.segments ?? 0,
        entries: removal?.entries ?? 0,
        ...(removal ? { through: removal.through } : {}),
      };
      this.options.gates?.sink?.emit({
        part: "record",
        kind: "record",
        ...this.linkedRecord(removal && this.auditEntries().at(-1)),
        caption: removal
          ? `${report.entries} entries reached the end of their period and were removed from the oldest end; the rest verifies from entry ${removal.through.seq}.`
          : "No segment of the record may be removed yet: an entry in the oldest one is held or within its period.",
      });
      return report;
    });
  }

  private rangeMessageRecord(record: LedgerEntry["record"], conversation: string): boolean {
    const keys =
      record.type === "message-in"
        ? [
            "type",
            "id",
            "kind",
            "conversation",
            "digest",
            "from",
            "onBehalfOfClaim",
            "binding",
            "at",
          ]
        : ["type", "id", "kind", "conversation", "digest", "at"];
    return (
      (record.type === "message-in" || record.type === "message-out") &&
      record.conversation === conversation &&
      record.kind === "invoke" &&
      Object.keys(record).every((key) => keys.includes(key)) &&
      typeof record.digest === "string" &&
      /^sha-256:[0-9a-f]{64}$/.test(record.digest) &&
      (record.binding === undefined ||
        ["direct", "direct-local/0.1"].includes(String(record.binding)))
    );
  }

  /** The range format carries the original structured fee notice and its signed credential. */
  private async rangeMessage(
    jws: string,
    conversation: string,
    digest: string,
  ): Promise<string | undefined> {
    const verified = await this.readRecordMessage(jws);
    const message = verified?.message;
    if (
      !message ||
      digestOf(message) !== digest ||
      message.conversation !== conversation ||
      message.kind !== "invoke" ||
      message.body.operation.id !== "urn:op:fee-notice" ||
      message.body.basis.kind !== "represented" ||
      message.content?.length ||
      message.authorship ||
      Object.keys(message.body.input).length !== 0
    )
      return undefined;
    let item: string | undefined;
    for (const evidence of message.evidence ?? []) {
      if (evidence.format !== "jws-compact") return undefined;
      if (evidence.role === "representation") {
        const proof = await verifyStatement(evidence.value, {
          trust: this.trust,
          typ: TYP.representation,
          role: "party",
          schema: representationSchema,
          limits: this.limits,
          verifier: this.identity.actor,
          at: this.now(),
        });
        if (
          !proof.payload ||
          proof.signer?.subject !== message.from.onBehalfOf ||
          proof.payload.actor !== message.from.actor ||
          proof.payload.party !== message.from.onBehalfOf
        )
          return undefined;
        continue;
      }
      if (evidence.role !== "credential" || item) return undefined;
      item = await this.rangeCredential(evidence.value);
      if (!item) return undefined;
    }
    return item;
  }

  private localReceiptTime(digest: string): string | undefined {
    const entries = this.auditEntries();
    const verification = entries.find(
      ({ record }) =>
        record.type === "verification" &&
        record.producer !== "core" &&
        record.protectedObject === digest,
    );
    let at = verification?.at;
    for (const [id, retained] of Object.entries(this.state.recordMessages)) {
      if (!retained.jws) continue;
      let proofDigest = this.retainedProofDigests.get(retained);
      if (!proofDigest) {
        proofDigest = digestBytes(retained.jws);
        this.retainedProofDigests.set(retained, proofDigest);
      }
      const wire = this.state.outbox[id]?.wire;
      const message = this.retainedMessageViews.get(id);
      if (
        proofDigest !== digest &&
        retained.envelopeDigest !== digest &&
        !(isMessagePacket(wire) && digestBytes(wire.jsonld) === digest) &&
        !(
          (retained.direction === "out" || retained.credentialsAdmitted) &&
          message?.evidence?.some(({ value }) => digestBytes(value) === digest)
        )
      )
        continue;
      const received =
        retained.recordedAt ??
        entries.find(
          ({ record }) =>
            record.type === `message-${retained.direction}` &&
            record.id === id &&
            record.digest === retained.digest,
        )?.at;
      if (received && (!at || instantBefore(received, at))) at = received;
    }
    return at;
  }

  private readRecordMessage(jws: string) {
    return verifyRecordedMessage(jws, this.trust, this.now(), (kid) => {
      const key = [...this.keysByAlg.values()].find((value) => value.kid === kid);
      return key && this.identity.party
        ? {
            kid,
            alg: key.alg,
            publicJwk: key.publicJwk,
            role: "actor",
            subject: this.identity.actor,
            party: this.identity.party,
          }
        : undefined;
    });
  }

  private async rangeCredential(jws: string, feeOnly = true): Promise<string | undefined> {
    const verify = (role: "issuer" | "party") =>
      verifyStatement(jws, {
        trust: this.trust,
        typ: TYP.statement,
        role,
        schema: claimSchema,
        limits: this.limits,
        verifier: this.identity.actor,
        at: this.now(),
      });
    let checked = await verify("issuer");
    if (checked.verification.outcome === "unknown-key") checked = await verify("party");
    const claim = checked.payload;
    if (
      !claim ||
      (feeOnly && claim.claimType !== "fee.charged") ||
      checked.signer?.subject !== claim.issuer ||
      !claim.id ||
      this.gateMemory.facts.get(claim.id)?.digest !== digestOf(decodeCompactPayload(jws))
    )
      return undefined;
    return claim.id;
  }

  private async readOwnRecordProof(jws: string, typ: string): Promise<unknown> {
    const checked = await verifyCompact(jws, {
      typ,
      limits: RECORD_LIMITS,
      allowedAlgs: ["EdDSA"],
      resolve: (kid) => this.ownVerificationKey(kid, digestBytes(jws)),
    });
    return checked.outcome === "valid" ? checked.payload : undefined;
  }

  /** Verify the only public JWS carried inline in an implementation activation row. */
  private async verifiedImplementationRecord(entry: LedgerRangeEntry): Promise<boolean> {
    return (await this.readImplementationRecord(entry))?.issuer === this.identity.actor;
  }

  private async readImplementationRecord(
    entry: LedgerRangeEntry,
  ): Promise<ImplementationStatement | undefined> {
    return (await readImplementationRecord(entry, RECORD_LIMITS, undefined, (kid, at) =>
      this.trust.allowsKeyAt(kid, at),
    )) as ImplementationStatement | undefined;
  }

  /** Whole-record rows may repeat original statements. Inspect both the row and its proof. */
  private wholeRecordItems(
    value: unknown,
    items: Set<string>,
    content: Map<string, ContextItem>,
  ): boolean {
    if (typeof value === "string")
      return !value.startsWith("awp-jsonld-gzip:") && !/^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(value);
    if (!value || typeof value !== "object") return true;
    if (Array.isArray(value))
      return value.every((item) => this.wholeRecordItems(item, items, content));
    const record = value as Record<string, unknown>;
    if (record.type === "approval" && "jws" in record) return false;
    if (record.type === "unstructured-content") {
      const { type: _type, at: _at, ...stored } = record;
      const digest = digestOf(stored);
      const retained = Object.values(this.gateMemory.contexts)
        .flat()
        .find(
          (item) =>
            item.kind === "content" &&
            item.id === stored.id &&
            item.claimType === "unstructured-content" &&
            digestOf(item) === digest,
        );
      if (!retained || this.gateMemory.facts.has(retained.id)) return false;
      const previous = content.get(retained.id);
      if (previous && digestOf(previous) !== digest) return false;
      content.set(retained.id, retained);
      items.add(retained.id);
    }
    if (typeof record.claimType === "string" && typeof record.issuer === "string") {
      if (
        typeof record.id !== "string" ||
        this.gateMemory.facts.get(record.id)?.digest !== digestOf(record)
      )
        return false;
      items.add(record.id);
    }
    return Object.values(record).every((item) => this.wholeRecordItems(item, items, content));
  }

  /** Inventory signed companion payloads by their exact proof bytes and authenticated owner. */
  async recordReleaseProofs(
    segment: import("zod").infer<typeof recordSegmentSchema>,
    agreement?: { offer: string; acceptance: string },
    whole?: { segment: string; observation?: string; content?: ReadonlySet<string> },
  ) {
    const proofs = new Map<string, { digest: string; issuer: string; label: string }>();
    const credentials = new Set<string>();
    const retainedContent = whole?.content;
    const add = (proof: string, issuer: string, label: string) => {
      const digest = digestOf(proof);
      proofs.set(digest, { digest, issuer, label });
    };
    if (whole) add(whole.segment, segment.party, "Signed whole record");
    for (const [proof, kind, archived] of [
      ...segment.messages.map(
        (message) => [message.jws, whole ? undefined : "invoke", message] as const,
      ),
      ...(agreement
        ? ([
            [agreement.offer, "propose", undefined],
            [agreement.acceptance, "accept", undefined],
          ] as const)
        : []),
    ]) {
      const verified = await this.readRecordMessage(proof);
      const message = verified?.message;
      if (
        !message ||
        (kind && message.kind !== kind) ||
        (archived &&
          (message.conversation !== segment.conversation ||
            digestOf(message) !== archived.digest)) ||
        message.from.actor !== verified.pinned.subject ||
        !message.from.onBehalfOf ||
        message.from.onBehalfOf !== verified.pinned.party ||
        (retainedContent && message.content?.some((part) => !retainedContent.has(digestOf(part))))
      )
        return undefined;
      add(
        proof,
        message.from.onBehalfOf,
        kind === "propose"
          ? "Signed agreement offer"
          : kind === "accept"
            ? "Signed agreement acceptance"
            : kind === "invoke"
              ? "Signed fee invoke"
              : "Signed record message",
      );
      for (const item of message.evidence ?? []) {
        if (item.format !== "jws-compact") return undefined;
        if (item.role === "credential") {
          const id = await this.rangeCredential(item.value, false);
          if (!id) return undefined;
          credentials.add(id);
          continue;
        }
        if (item.role !== "representation") return undefined;
        const signed = await verifyStatement(item.value, {
          trust: this.trust,
          typ: TYP.representation,
          role: "party",
          schema: representationSchema,
          limits: this.limits,
          verifier: this.identity.actor,
          at: this.now(),
        });
        if (
          signed.signer?.subject !== message.from.onBehalfOf ||
          signed.payload?.party !== message.from.onBehalfOf ||
          signed.payload.actor !== message.from.actor
        )
          return undefined;
        add(item.value, signed.payload.party, "Signed representation");
      }
    }
    if (whole?.observation) {
      const checked = await verifyStatement(whole.observation, {
        trust: this.trust,
        typ: TYP.statement,
        role: "issuer",
        schema: claimSchema,
        limits: this.limits,
        verifier: this.identity.actor,
        at: this.now(),
      });
      const claim = checked.payload;
      if (!claim || checked.signer?.subject !== claim.issuer) return undefined;
      const id = await this.rangeCredential(whole.observation, false);
      if (id) credentials.add(id);
      else if (claim.claimType !== "onward.observation" || claim.terms !== undefined)
        return undefined;
      add(whole.observation, claim.issuer, "Signed observation");
    }
    return { proofs: [...proofs.values()], credentials: [...credentials] };
  }

  private async recordProofItems(
    inventory: NonNullable<Awaited<ReturnType<AgentRuntime["recordReleaseProofs"]>>>,
    grants: readonly unknown[],
    intent: ActionIntent,
    whole: boolean,
  ): Promise<string[] | undefined> {
    const available = new Map(inventory.proofs.map((proof) => [proof.digest, proof]));
    const facts: import("../gates/common.js").AdmittedFact[] = [];
    for (const jws of grants) {
      if (typeof jws !== "string") return undefined;
      const options = {
        trust: this.trust,
        typ: RECORD_PROOF_GRANT_TYP,
        schema: recordProofGrantSchema,
        limits: this.limits,
        at: this.now(),
        verifier: this.identity.actor,
      };
      let checked = await verifyStatement(jws, { ...options, role: "party" });
      if (whole && checked.verification.outcome === "unknown-key")
        checked = await verifyStatement(jws, { ...options, role: "issuer" });
      const { payload, signer } = checked;
      if (!payload) return undefined;
      const proof = available.get(payload.digest);
      if (
        !proof ||
        (signer?.role === "issuer" && proof.label !== "Signed observation") ||
        payload.issuer !== proof.issuer ||
        signer?.subject !== proof.issuer ||
        payload.holder !== this.identity.actor ||
        payload.recipient !== intent.recipient ||
        payload.purpose !== intent.purpose ||
        Date.parse(payload.validUntil) <= Date.parse(this.now())
      )
        return undefined;
      available.delete(payload.digest);
      const id = derivedUrn("record-proof", payload);
      facts.push({
        id,
        label: proof.label,
        ...factProvenance(proof.issuer, []),
        claimType: "record.proof",
        digest: proof.digest,
        terms: {
          policy: {
            id: derivedUrn("record-proof-grant", jws),
            permissions: [
              {
                type: "permission",
                action: "distribute",
                target: id,
                constraints: [
                  { leftOperand: "recipient", operator: "eq", rightOperand: payload.recipient },
                  { leftOperand: "purpose", operator: "eq", rightOperand: payload.purpose },
                ],
              },
            ],
          },
        },
      });
    }
    if (
      available.size ||
      facts.some(
        ({ id }) =>
          this.gateMemory.facts.has(id) &&
          this.gateMemory.facts.get(id)?.claimType !== "record.proof",
      )
    )
      return undefined;
    if (whole) return inventory.credentials;
    for (const fact of facts) this.gateMemory.facts.set(fact.id, fact);
    return [...inventory.credentials, ...facts.map(({ id }) => id)];
  }

  /** Derive disclosure from the actual signed request, record and companion proofs. */
  private async recordDisclosures(
    parameters: NamedValuesNode,
    intent: ActionIntent,
    rangeOnly: boolean,
  ): Promise<
    | {
        evidence: string[];
        content?: ReadonlyMap<string, ContextItem>;
      }
    | undefined
  > {
    const params = parameters.live;
    if (
      Array.isArray(params) ||
      typeof params.request !== "string" ||
      (params.operation !== "submit" && params.operation !== "answer") ||
      Object.keys(params).some(
        (key) => !["operation", "recordFrom", "evidence", "request", "proofGrants"].includes(key),
      )
    )
      return undefined;
    try {
      const submit = params.operation === "submit";
      const request = (submit ? forumClaimSchema : forumAnswerSchema).parse(
        await this.readOwnRecordProof(
          params.request,
          submit ? "awp-forum-claim+jws" : "awp-forum-answer+jws",
        ),
      );
      const segment = recordSegmentSchema.parse(
        await this.readOwnRecordProof(request.segment, "awp-record-segment+jws"),
      );
      if (
        !segment.terminal ||
        (rangeOnly && !segment.anchor) ||
        segment.anchor?.seq !== params.recordFrom ||
        segment.actor !== this.identity.actor ||
        segment.party !== this.identity.party ||
        request.actor !== segment.actor ||
        request.party !== segment.party
      )
        return undefined;
      const grants = params.proofGrants ?? [];
      if (!Array.isArray(grants)) return undefined;
      if (request.type === "ForumAnswer") {
        const checked = await verifyStatement(request.request, {
          typ: "awp-record-request+jws",
          trust: this.trust,
          role: "issuer",
          schema: recordRequestSchema,
          limits: RECORD_LIMITS,
          verifier: this.identity.actor,
          at: this.now(),
        });
        const charge = checked.payload;
        if (
          !charge ||
          charge.issuer !== intent.recipient ||
          checked.signer?.subject !== charge.issuer ||
          charge.case !== request.case ||
          charge.respondent !== segment.party ||
          charge.conversation !== segment.conversation
        )
          return undefined;
      }
      for (const point of [
        segment.anchor,
        segment.terminal,
        "answerThrough" in request ? request.answerThrough : undefined,
      ]) {
        if (!point) continue;
        const checked = await verifyStatement(point.receipt, {
          typ: "awp-record-anchor+jws",
          trust: this.trust,
          role: "actor",
          schema: anchorReceiptSchema,
          limits: RECORD_LIMITS,
          verifier: this.identity.actor,
          at: this.now(),
        });
        if (!verifiedWitnessReceipt(checked, point)) return undefined;
      }
      if (!segment.anchor) {
        const items = new Set<string>();
        const content = new Map<string, ContextItem>();
        for (const { entry, proof } of segment.entries) {
          const signed = rangeEntrySchema.parse(
            await this.readOwnRecordProof(proof, "awp-record-entry+jws"),
          );
          if (digestOf(signed) !== digestOf(entry)) return undefined;
          const record = entry.record;
          if (record?.type === "implementation-statement") {
            const { jws: _jws, ...metadata } = record;
            if (
              !(await this.verifiedImplementationRecord(entry)) ||
              !this.wholeRecordItems(metadata, items, content)
            )
              return undefined;
          } else if (!this.wholeRecordItems(record, items, content)) {
            return undefined;
          }
        }
        const inventory = await this.recordReleaseProofs(
          segment,
          "agreement" in request ? request.agreement : undefined,
          {
            segment: request.segment,
            observation: "observation" in request ? request.observation : undefined,
            content: new Set([...content.values()].map((item) => digestOf(item.statement))),
          },
        );
        if (!inventory) return undefined;
        const allowed = await this.recordProofItems(inventory, grants, intent, true);
        return allowed && { evidence: [...new Set([...allowed, ...items])], content };
      }
      const entries = segment.entries.map(({ entry }) => entry) as LedgerRangeEntry[];
      const hasMessage = (entry: LedgerRangeEntry, digest: string, direction: string) =>
        entry.record?.digest === digest && entry.record.type === `message-${direction}`;
      const items = new Set<string>();
      for (const { entry, proof } of segment.entries) {
        const payload = await this.readOwnRecordProof(proof, "awp-record-entry+jws");
        if (!payload || digestOf(payload) !== digestOf(entry)) return undefined;
        if (entry.sealVersion === 2 && entry.record?.type === "implementation-statement") {
          if (!(await this.verifiedImplementationRecord(entry))) return undefined;
          continue;
        }
        if (
          entry.record &&
          (!this.rangeMessageRecord(entry.record, segment.conversation) ||
            !segment.messages.some(({ digest, direction }) => hasMessage(entry, digest, direction)))
        )
          return undefined;
      }
      for (const message of segment.messages) {
        if (!entries.some((entry) => hasMessage(entry, message.digest, message.direction)))
          return undefined;
        const item = await this.rangeMessage(message.jws, segment.conversation, message.digest);
        if (!item) return undefined;
        items.add(item);
      }
      if ("observation" in request && request.observation) {
        const item = await this.rangeCredential(request.observation);
        if (!item) return undefined;
        items.add(item);
        if ("agreement" in request && request.agreement) {
          const fact = this.gateMemory.facts.get(item);
          const binding = fact?.statement?.agreement as
            | {
                conversation?: string;
                discloseTo?: string;
                discloseFor?: string;
              }
            | undefined;
          if (
            !binding?.conversation ||
            binding.discloseTo !== intent.recipient ||
            binding.discloseFor !== intent.purpose ||
            digestOf(request.agreement) !== digestOf(this.agreementProof(binding.conversation))
          )
            return undefined;
        }
      } else if ("agreement" in request && request.agreement) return undefined;
      const inventory = await this.recordReleaseProofs(
        segment,
        "agreement" in request ? request.agreement : undefined,
      );
      if (!inventory) return undefined;
      const proofs = await this.recordProofItems(inventory, grants, intent, false);
      if (!proofs) return undefined;
      return { evidence: [...new Set([...items, ...proofs])] };
    } catch {
      return undefined;
    }
  }

  /**
   * Brief 32 §3: audit this agent's own record. Each release with attributable authority is
   * re-evaluated at its recorded time by the same mandate method `authorise` uses. All events
   * go on part `record`, so the audit is not a gate run. A `record-audit` entry names the
   * component statement in force, the mandate, the counts and each release found outside it.
   */
  auditRecord(): Promise<RecordAuditResult> {
    return this.exclusive(async () => {
      const sink = this.ledgerAuditTrusted ? this.options.gates?.sink : this.presentationSink;
      const at = this.now();
      const head = this.trustedAuditHead();
      const recordSubject = actionSubject(
        digestOf({ action: "audit-record", head }),
        "action-input",
      );
      const audit = await auditReleases(
        this.auditEntries(),
        (action, when, mandate) => {
          if (this.mandate?.digest !== mandate.digest || this.mandate.mandate.id !== mandate.id)
            return undefined;
          this.reauthorising = true;
          try {
            let matched: MatchedMandatePermission | undefined;
            const decision = this.mandateDecision(action, when, new Map(), (rule) => {
              matched = rule;
            });
            return matched && !matched.rule.approvals
              ? { ...decision, matchedRule: matched.rule.id ?? digestOf(matched.rule) }
              : decision;
          } finally {
            this.reauthorising = false;
          }
        },
        {
          head,
          verifyApproval: async (entry, release) => {
            const id = entry.record.id;
            if (typeof id !== "string") return undefined;
            const jws =
              typeof entry.record.jws === "string"
                ? entry.record.jws
                : typeof entry.record.proofDigest === "string"
                  ? this.state.auditApprovalProofs[entry.record.proofDigest]
                  : undefined;
            if (
              !jws ||
              (entry.record.jws === undefined && digestOf(jws) !== entry.record.proofDigest)
            )
              return undefined;
            const checked = await verifyApproval(jws, {
              trust: this.trust,
              actor: this.identity.actor,
              limits: this.limits,
              at: release.at,
            });
            if (!checked.ok && checked.verification.outcome === "unknown-key") return undefined;
            if (release.digest !== actionDigest(release.action)) {
              let matched: MatchedMandatePermission | undefined;
              this.mandateDecision(
                release.action,
                release.at,
                new Map(),
                (rule) => {
                  matched = rule;
                },
                true,
              );
              if (
                !matched?.withApproval ||
                matched.rule.approvals ||
                release.action.action === "pay" ||
                release.heldRelease?.ruleDigest !== digestOf(matched.rule) ||
                !this.releaseMandatePermitted(release.heldRelease.intent, release.at)
              )
                return false;
            }
            return (
              checked.ok &&
              checked.approval.id === id &&
              checked.approval.decision === "approve" &&
              checked.approval.actionDigest === release.digest &&
              checked.approval.conversation === release.action.conversation
            );
          },
        },
      );
      const component = [...this.gateMemory.facts.values()].find(
        (fact) => fact.claimType === "agent.components" && fact.subject === this.identity.actor,
      )?.digest;
      const gateRun = ++this.auditGateRun;
      if (audit.chain === "broken") {
        sink?.emit({
          part: "record",
          kind: "check",
          gateRun,
          check: "evidence",
          verdict: "fail",
          reason: "record-unavailable",
          recordSubject,
          caption: "This agent's record does not verify, so its releases cannot be audited.",
        });
        sink?.emit({
          part: "record",
          kind: "decision",
          gateRun,
          outcome: "stop",
          reason: "record-unavailable",
          recordSubject,
          caption: "The audit stops: the record is not intact.",
        });
        return { ok: false, judged: 0, inside: 0, unjudged: 0, outside: [], released: [] };
      }
      for (const release of audit.judged)
        sink?.emit({
          part: "record",
          kind: "check",
          gateRun,
          check: "evidence",
          verdict:
            release.verdict === "inside"
              ? "pass"
              : release.verdict === "outside"
                ? "fail"
                : "indeterminate",
          reason: release.reason,
          rule: {
            id: release.mandate.id,
            text: "Re-evaluate the release under its recorded mandate.",
          },
          recordSubject: actionSubject(release.actionDigest),
          caption:
            release.verdict === "inside"
              ? `A ${release.action.action} action released at ${release.at} is within the mandate in force then.`
              : release.verdict === "outside"
                ? `A ${release.action.action} action released at ${release.at} is outside the mandate in force then: re-evaluated, the mandate does not allow it, although the record says it was permitted.`
                : `A ${release.action.action} action released at ${release.at} cannot be judged from the retained mandate and approval evidence.`,
        });
      if (audit.unjudged.length)
        sink?.emit({
          part: "record",
          kind: "record",
          ...(sink.linked
            ? this.linkedRecord(
                this.auditEntries().findLast((entry) => entry.hash === audit.unjudged.at(-1)?.hash),
              )
            : {}),
          caption: `${audit.unjudged.length} releases lack an attributable authorisation decision. The audit leaves them unjudged.`,
        });
      const outside = audit.outside.filter((release) => release.verdict === "outside");
      const indeterminate = audit.outside.length - outside.length + (audit.pruned ? 1 : 0);
      sink?.emit({
        part: "record",
        kind: "decision",
        gateRun,
        recordSubject,
        outcome: outside.length ? "ask-principal" : indeterminate ? "indeterminate" : "go",
        ...(outside.length
          ? { reason: "not-authorised" as const }
          : indeterminate
            ? { reason: "record-unavailable" as const }
            : {}),
        caption: outside.length
          ? "The audit found a release outside the mandate. Sam decides whether to claim."
          : indeterminate
            ? "The record is missing evidence needed to judge some releases."
            : "Every judged release is within the mandate in force when it was released.",
      });
      if (outside.length)
        sink?.emit({
          part: "principal",
          kind: "record",
          chat: {
            who: "agent",
            text: `Your agent's record shows ${outside.length === 1 ? "one action" : `${outside.length} actions`} released although your mandate did not allow ${outside.length === 1 ? "it" : "them"}: ${outside.map((release) => `a ${release.action.action} at ${release.at}`).join("; ")}. You can send a claim to the gate's operator.`,
          },
          caption: "The agent tells Sam what the audit found.",
        });
      const mandate = this.mandate
        ? { id: this.mandate.mandate.id, digest: this.mandate.digest }
        : undefined;
      const findings = outside.map((release) => ({
        actionDigest: release.actionDigest,
        decision: release.decision,
        release: release.release,
      }));
      // A prefix-only audit cannot create new authenticated findings.
      const entry = this.ledgerAuditTrusted
        ? this.record({
            type: "record-audit",
            actor: this.identity.actor,
            ...(component ? { statement: component } : {}),
            ...(mandate ? { mandate } : {}),
            judged: audit.judged.length,
            inside: audit.judged.length - audit.outside.length,
            outside: findings,
            indeterminate,
            unjudged: audit.unjudged.length,
            at,
          })
        : undefined;
      if (entry) this.persist();
      return {
        ok: indeterminate === 0,
        judged: audit.judged.length,
        inside: audit.judged.length - audit.outside.length,
        unjudged: audit.unjudged.length,
        outside: findings,
        released: audit.judged.map((release) => ({
          actionDigest: release.actionDigest,
          verdict: release.verdict,
        })),
        ...(component ? { statement: component } : {}),
        ...(mandate ? { mandate } : {}),
        ...(entry ? { entry: { seq: entry.seq, hash: entry.hash } } : {}),
      };
    });
  }

  /**
   * Brief 32: does this agent's own record support an outgoing record-backed statement? A
   * `record-audit` entry must list the claimed action digest as outside the mandate, and the
   * recipient must be the gate operator an admitted component statement names.
   */
  private recordBacks(claim: Readonly<Record<string, unknown>>, recipient: string): boolean {
    const entries = this.auditEntries();
    if (!verifyLedgerAtHead(entries, this.trustedAuditHead()).ok) return false;
    const auditEntry = entries.find((entry) => entry.hash === claim.audit);
    const audit = auditEntry?.record;
    if (
      !auditEntry ||
      audit?.type !== "record-audit" ||
      audit.producer === "core" ||
      audit.actor !== this.identity.actor ||
      claim.subject !== recipient ||
      typeof claim.action !== "string" ||
      typeof claim.components !== "string" ||
      audit.statement !== claim.components ||
      !audit.mandate ||
      !claim.mandate ||
      canonicalJson(audit.mandate) !== canonicalJson(claim.mandate) ||
      !Array.isArray(audit.outside) ||
      !audit.outside.some((finding) => {
        if (!finding || finding.actionDigest !== claim.action || !claim.range) return false;
        const { decision, release } = finding;
        if (
          !decision ||
          !release ||
          canonicalJson(claim.range) !== canonicalJson({ decision, release })
        )
          return false;
        const authored = entries.find(
          (entry) => entry.seq === decision.seq && entry.hash === decision.hash,
        );
        const released = entries.find(
          (entry) => entry.seq === release.seq && entry.hash === release.hash,
        );
        const policy = authored?.record.policy as AuthorisationDecision["policy"] | undefined;
        return (
          !!authored &&
          !!released &&
          authored.seq < released.seq &&
          released.seq < auditEntry.seq &&
          authored.record.type === "authorisation-decision" &&
          authored.record.producer !== "core" &&
          authored.record.decider === this.identity.actor &&
          authored.record.actionDigest === claim.action &&
          !!authored.record.action &&
          actionDigest(authored.record.action as ActionIntent) === claim.action &&
          canonicalJson({ id: policy?.id ?? null, digest: policy?.digest ?? null }) ===
            canonicalJson(claim.mandate) &&
          released.record.type === "gate-decision" &&
          released.record.producer !== "core" &&
          released.record.agent === this.identity.actor &&
          released.record.gate === "outbound-gate" &&
          released.record.outcome === "go" &&
          !entries.some(
            ({ seq, record }) =>
              seq > authored.seq &&
              seq < released.seq &&
              record.producer !== "core" &&
              (record.type === "authorisation-decision" ||
                (record.type === "gate-decision" && record.gate === "outbound-gate")),
          )
        );
      })
    )
      return false;
    return [...this.gateMemory.facts.values()].some(
      (fact) =>
        fact.claimType === "agent.components" &&
        fact.digest === claim.components &&
        fact.subject === this.identity.actor &&
        (fact.statement?.agent === undefined || fact.statement.agent === this.identity.actor) &&
        (fact.statement?.gate as { operatedBy?: unknown } | undefined)?.operatedBy === recipient,
    );
  }

  private linkTraceEvent(
    event: import("../trace/types.js").TraceEventInput,
    entry: LedgerEntry | undefined,
  ): readonly TraceLinkedInput[] {
    if (entry) return [recordLink(entry)];
    if (event.kind === "record" && event.part === "record" && event.rule) {
      const id = event.rule.id;
      const grant = this.ledger
        .entries()
        .findLast(
          ({ record }) =>
            record.type === "grant" && record.kind === "owner-mandate" && record.id === id,
        );
      return grant ? [recordLink(grant)] : [];
    }
    if (event.kind === "store" || event.kind === "recall") {
      const fact = event.fact && this.gateMemory.facts.get(event.fact.id);
      return fact && !event.linkedInputs?.length ? [memoryLink(fact)] : [];
    }
    if (
      event.kind !== "check" ||
      !event.rule ||
      event.linkedInputs?.some((input) => input.what === "policy")
    )
      return [];
    const { id } = event.rule;
    const loaded = this.mandate;
    if (loaded?.credential) {
      const mandate = loaded.mandate;
      const policies = [mandate.autonomous, mandate.withApproval];
      const policy = policies.find(
        (p) =>
          p.id === id ||
          [p.permissions, p.prohibitions, p.obligations].some((rules) =>
            rules?.some((rule) => rule.id === id),
          ),
      );
      if (policy || id === mandate.id || mandate.standing?.some((rule) => rule.id === id)) {
        const dataset = mandateDataset(loaded);
        const root = policySubject(id);
        return [
          {
            what: "policy",
            root: dataset.countQuads(root, null, null, null)
              ? root
              : policy
                ? policySubject(policy.id)
                : mandate.id,
            dataset,
          },
        ];
      }
    }
    for (const fact of this.gateMemory.facts.values()) {
      if (fact.terms?.policy.id === id) return termsLinks(true, fact.terms).linkedInputs ?? [];
    }
    return [];
  }

  private linkedRecord(entry: LedgerEntry | undefined) {
    return this.options.gates?.sink?.linked && entry ? { linkedInputs: [recordLink(entry)] } : {};
  }

  /** Check this agent's own record and show it in the trace. */
  checkRecord(entries: readonly LedgerEntry[]): {
    ok: boolean;
    attributions: readonly { digest: string; signer: string }[];
  } {
    const v = verifyLedger(entries);
    const evidence = entries.filter(({ record }) => record.type !== "implementation-statement");
    this.options.gates?.sink?.emit({
      part: "record",
      kind: "record",
      ...this.linkedRecord(
        v.ok && this.options.gates?.sink?.linked
          ? evidence.findLast((entry) => entry.record.type !== "gate-check")
          : undefined,
      ),
      caption: `${evidence.length} entries in this agent's hash-chained record; the chain ${
        v.ok ? "verifies" : "does not verify"
      }.`,
    });
    const attributions = v.ok
      ? entries.flatMap(({ record }) =>
          record.type === "verification" &&
          record.outcome === "valid" &&
          typeof record.protectedObject === "string" &&
          typeof record.attributedTo === "string"
            ? [{ digest: record.protectedObject, signer: record.attributedTo }]
            : [],
        )
      : [];
    return { ok: v.ok, attributions };
  }

  close(): void {
    try {
      if (!this.closed) {
        // The record is still this runtime's to change, so an unfinished evaluation goes first.
        this.undoInbound?.();
        if (this.inboundCheckpointPending) this.persist();
        if (this.inbound.roots) this.leaveAsSaved();
      }
    } finally {
      this.closed = true;
      this.store.close();
    }
  }

  /** The next owner gets the last saved state, with the paths that ended since and no row past it. */
  private leaveAsSaved(): void {
    if (this.inbound.roots?.hasUnsavedEnds) this.saveRootPathEnds();
    // A ledger file is taken back to its saved head when it is opened again.
    if (this.ledger.requiresTrustedCheckpoint && this.ledger.recoverUncommittedSuffix) return;
    const head = this.committedHead;
    if (head && this.ledger.head().seq > head.seq) this.ledger.takeBack(head);
  }

  /**
   * Open a negotiation. With `discover`, a `describe` is sent first and the proposal
   * follows once a compatible configuration is selected from the peer's description.
   * The `describe` carries only the evidence that the mandate lets go without a question. All of
   * it goes with the proposal, after any approval it needs.
   */
  async startNegotiation(input: {
    peer: { actor: Iri; party?: Iri };
    operation: OperationRef;
    terms: JsonObject;
    models: readonly { id: string; version: string }[];
    discover?: boolean;
    configuration?: string;
    evidence?: readonly EvidenceItem[];
    content?: readonly import("../core/types.js").ContentPart[];
    conditions?: readonly DisclosureCondition[];
    /**
     * Caller-chosen conversation id (must be new). Lets a caller record its intent BEFORE the
     * call and later prove from this runtime's state whether the negotiation was started.
     */
    conversation?: Iri;
  }): Promise<StepResult> {
    return this.exclusive(async () => {
      const terms = input.terms.compensation
        ? await withPaymentOffer(input.terms, input.peer.party)
        : input.terms;
      const reason = this.changeRefusal(
        input.conversation ?? "",
        terms,
        input.peer.party,
        "propose",
        input.configuration ?? this.options.accepted[0],
      );
      if (reason) return this.result("rejected", { reason, outbound: [] });
      return this.start({
        ...input,
        plan: {
          type: "propose",
          operation: input.operation,
          terms,
          models: input.models,
          ...(input.evidence ? { evidence: input.evidence } : {}),
          ...(input.content ? { content: input.content } : {}),
          ...(input.conditions ? { conditions: input.conditions } : {}),
        },
      });
    });
  }

  async startInvocation(input: {
    peer: { actor: Iri; party?: Iri };
    operation: OperationRef;
    input: JsonObject;
    basis: JsonObject;
    purpose?: Iri;
    models: readonly { id: string; version: string }[];
    discover?: boolean;
    configuration?: string;
    conversation?: Iri;
    evidence?: readonly EvidenceItem[];
    content?: readonly import("../core/types.js").ContentPart[];
    conditions?: readonly DisclosureCondition[];
  }): Promise<StepResult> {
    return this.exclusive(async () => {
      if (input.basis.kind === "agreement") {
        // Performance under an agreement happens in the agreement's own conversation.
        this.record({
          type: "local-refusal",
          reason: "no-agreement",
          detail: "use invokeUnderAgreement within the agreed conversation",
          at: this.now(),
        });
        return this.result("local", {
          reason: "no-agreement",
          detail: "no agreement in a new conversation",
          outbound: [],
        });
      }
      return this.start({
        ...input,
        plan: {
          type: "invoke",
          operation: input.operation,
          input: input.input,
          basis: input.basis,
          ...(input.purpose ? { purpose: input.purpose } : {}),
          models: input.models,
          ...(input.evidence ? { evidence: input.evidence } : {}),
          ...(input.content ? { content: input.content } : {}),
          ...(input.conditions ? { conditions: input.conditions } : {}),
        },
      });
    });
  }

  /**
   * Report an activity outcome in an existing conversation (e.g. a lender's application-
   * state receipt after internal processing). Receipts disclose no new data to new parties.
   */
  async sendReceipt(
    conversationId: Iri,
    body: {
      activity: Iri;
      outcome: "completed" | "not-executed" | "uncertain";
      observed?: JsonObject;
      final: boolean;
    },
    /** Protected statements to carry with the receipt (e.g. a signed decision). */
    evidence: readonly EvidenceItem[] = [],
  ): Promise<StepResult> {
    return this.exclusive(async () => {
      const conv = this.mustConversation(conversationId);
      const out = await this.emit(
        conv.id,
        "receipt",
        { ref: conv.agreementDigest ?? conv.agreement ?? conv.id, ...body },
        evidence.length > 0 ? { evidence } : {},
      );
      this.persist();
      const after = this.state.conversations[conv.id];
      return this.result("local", {
        conversation: conv.id,
        ...(after ? { phase: after.phase } : {}),
        outbound: [out],
      });
    });
  }

  /** Only calls made through the public runtime go through this boundary. Internal calls
   * run on the original instance, including those made by the inbound gate. */
  private inboundOnly(): AgentRuntime {
    const moved = new Set<PropertyKey>([
      "receive",
      "startInvocation",
      "startNegotiation",
      "sendReceipt",
      "sendMessage",
      "recover",
      "markHandedOff",
      "transmit",
      "checkTransmission",
      "transmissions",
      "runTask",
      "pendingTrustRequests",
      "principalControl",
      "mandateStatus",
      "preflightApproval",
      "submitOrganisationApproval",
      "submitApproval",
      "refuseApproval",
      "activeMandateDigest",
      "recordHead",
      "publicKeys",
      "close",
      "checkpoint",
      "recoverRecord",
      "conversation",
      "conversations",
      "agreements",
      "effectStates",
      "pendingApprovals",
      "pendingIncomingNamedApprovals",
      "admittedStatements",
      "admittedFacts",
      "tasks",
      "recordStatementAt",
      "legacyApprovalsForRecord",
      "jointMethodOrder",
      "jointInputFailure",
      "jointCompleteness",
      "acceptedJointPolicy",
      "emailDescriptionAddress",
      "policyModule",
      "approvalPrompt",
      "assertHostAgreementSupport",
      "agreementsHoldingRecord",
      "workHoldingRecord",
      // What a host asks after each step. Without agreement rules 0.2, nothing waits or is owed.
      "agreementMessages",
      "answeredMessage",
      "holdsForAgreementUnder",
      "messageProgress",
      "owedCommitments",
      "waitingAnswers",
    ] satisfies (keyof AgentRuntime)[]);
    // These entry points already report refusals as step results.
    const steps = new Set<PropertyKey>([
      "submitTrustDecision",
      "stop",
      "resume",
      "admitSettlementMessage",
      "sendEmail",
      "readByReference",
      "startNegotiation",
      "startInvocation",
      "sendReceipt",
      "retryChallenge",
      "invokeUnderAgreement",
      "sendMessage",
      "withdrawOffer",
      "dischargeDuties",
      "dischargeNotifications",
      "reconcile",
      "recover",
      "releaseAgreementMessages",
      "releaseAnswers",
    ] satisfies (keyof AgentRuntime)[]);
    const refuse = () => {
      throw new RejectError(
        "unsupported-configuration",
        "This operation is unavailable under inbound trust roots.",
      );
    };
    return new Proxy(this, {
      get: (target, name) => {
        const value = Reflect.get(target, name);
        if (typeof value !== "function" || name === "constructor") return value;
        if (moved.has(name)) return value.bind(target);
        if (steps.has(name)) return async () => target.unsupportedRoots();
        // A repeat needs a current check of the recipient, which this answer can't wait for.
        if (name === "mayRepeatReply") return () => false;
        if (name === "receiveEmail")
          return async () => ({ ok: false, reason: "unsupported-configuration" });
        if (name === "admitStatements")
          return async (items: readonly unknown[]) => ({
            admitted: 0,
            refused: items?.length ?? 0,
            reason: "unsupported-configuration",
          });
        return refuse;
      },
    });
  }

  private unsupportedRoots(): StepResult {
    return this.result("rejected", {
      reason: "unsupported-configuration",
      detail: "This operation is unavailable under inbound trust roots.",
      outbound: [],
    });
  }

  private async start(input: {
    peer: { actor: Iri; party?: Iri };
    plan: StartPlan;
    discover?: boolean;
    configuration?: string;
    conversation?: Iri;
  }): Promise<StepResult> {
    if (
      this.inbound.roots &&
      ((input.configuration ?? this.options.accepted[0]) !==
        this.options.gates?.trustRoots?.configuration ||
        input.plan.terms?.compensation ||
        input.plan.basis?.kind === "agreement")
    )
      return this.unsupportedRoots();
    this.decisions = [];
    const at = this.now();
    this.guardCapacity();
    const id = input.conversation ?? this.newId();
    if (!input.conversation) this.state.generatedConversations[id] = true;
    if (this.state.conversations[id]) throw new Error(`conversation ${id} exists`);
    // Discovery runs under the most preferred local configuration; a peer that does not
    // accept it answers `unsupported`, so any description received implies it is shared.
    const configuration = input.configuration ?? this.options.accepted[0];
    const conv = openConversation({
      id,
      role: "initiator",
      peer: input.peer,
      ...(configuration ? { configuration } : {}),
      at,
    });
    this.state.conversations[id] = conv;
    this.setDomain(`_start:${id}`, input.plan as unknown as Json, id);
    try {
      if (input.discover !== false || !input.configuration) {
        const discoveryConfig = input.configuration ?? this.options.accepted[0];
        if (!discoveryConfig) throw new Error("no accepted configuration");
        // The rest of the evidence goes with the action itself, once that is decided.
        const opening = this.openingAction(conv, input.plan);
        const out = await this.emit(
          id,
          "describe",
          {},
          {
            configuration: discoveryConfig,
            evidence: opening ? this.describableEvidence(opening, input.plan.evidence) : [],
            ...(opening ? { opening } : {}),
            opens: true,
          },
        );
        this.persist();
        return this.result("local", { conversation: id, outbound: [out] });
      }
      const outbound = await this.continueStart(id);
      this.persist();
      const last = this.decisions.at(-1);
      const status = last && this.statusAnswers?.refusal(last.actionDigest);
      if (
        status &&
        status.reason === last?.reason &&
        !outbound.messages.length &&
        !outbound.pending
      )
        return this.result("rejected", { reason: status.reason, conversation: id, outbound: [] });
      return this.result(outbound.pending ? "pending-approval" : "local", {
        ...(outbound.pending &&
          this.outboundRoots?.current()?.reason && {
            reason: this.outboundRoots.current()?.reason,
          }),
        conversation: id,
        outbound: outbound.messages,
        ...(outbound.pending ? { pendingApproval: outbound.pending } : {}),
      });
    } catch (error) {
      if (error instanceof MessageReleaseError) {
        const reason = error.result.reason;
        const conv = this.mustConversation(id);
        if (
          !isTerminal(conv.phase) &&
          (reason === "stopped-by-principal" || reason === "unsupported-operation")
        )
          this.closeLocally(conv.id, "refused", reason);
      }
      throw error;
    }
  }

  /** The action that an opening will propose, when its handler can already say what it is. */
  private openingAction(conv: ConversationState, plan: StartPlan): ActionIntent | undefined {
    if (!plan.evidence?.length) return undefined;
    const handler = this.handlers.get(operationKey(plan.operation));
    const intent =
      plan.type === "propose"
        ? plan.terms && handler?.intentForProposal?.(this.context(conv), plan.terms)
        : handler?.intentForInvoke?.(this.context(conv), plan.input ?? {});
    return intent && releasePurpose(intent.purpose, this.purposeOf(conv.id), plan.purpose).ok
      ? intent
      : undefined;
  }

  private describableEvidence(
    opening: ActionIntent,
    evidence: readonly EvidenceItem[] = [],
  ): readonly EvidenceItem[] {
    const { decision, matched } = this.actionDecision(opening, this.now(), undefined, true, true);
    const allowed =
      decision.outcome === "permit" && decision.basis === "autonomous" && !matched?.rule.approvals;
    return this.outbound.describable(evidence, opening, allowed);
  }

  private refuseControlledAction(
    decision: AuthorisationDecision,
    conversation: Iri,
    inReplyTo?: Iri,
  ): void {
    if (
      decision.outcome === "deny" &&
      (decision.reason === "stopped-by-principal" || decision.reason === "budget-exceeded")
    ) {
      if (inReplyTo) this.rejectReplyPlan(conversation, inReplyTo, decision.reason);
      throw new MessageReleaseError(
        this.result("rejected", {
          reason: decision.reason,
          conversation,
          outbound: [],
        }),
      );
    }
  }

  /** Emit the opening propose/invoke once the configuration is known. */
  private operationListed(conversation: Iri, operation: OperationRef): boolean {
    return this.outbound.checkTool("operations", operationKey(operation), conversation);
  }

  private requireOperation(conversation: Iri, operation: OperationRef): void {
    if (this.operationListed(conversation, operation)) return;
    throw new MessageReleaseError(
      this.result("rejected", { conversation, reason: "unsupported-operation", outbound: [] }),
    );
  }

  private requireMessageOperation(conversation: Iri, kind: MessageKind, body: unknown): void {
    if (kind !== "invoke" && kind !== "propose" && kind !== "deliver") return;
    const operation = (body as { operation?: OperationRef }).operation;
    if (operation) this.requireOperation(conversation, operation);
  }

  private rejectUnlistedEffect(plan: EffectPlan): boolean {
    const { intent, adapter } = plan;
    const action = actionDigest(intent);
    if (this.outbound.checkTool("effects", adapter, action, intent)) return false;
    const decision: AuthorisationDecision = {
      type: "authorisation-decision",
      decider: this.identity.actor,
      at: this.now(),
      actionDigest: action,
      action: intent,
      policy: {
        id: this.#implementation.statement.id,
        digest: this.#implementation.digest,
        evaluator: "implementation-statement",
      },
      outcome: "deny",
      reason: "unsupported-operation",
    };
    this.record(decision);
    this.decisions.push(decision);
    return true;
  }

  private async continueStart(conversationId: Iri): Promise<{
    messages: OutboundMessage[];
    pending?: { actionDigest: string; intent: ActionIntent };
  }> {
    const plan = this.getDomain(`_start:${conversationId}`) as unknown as StartPlan | undefined;
    const conv = this.mustConversation(conversationId);
    if (!plan) return { messages: [] };
    this.requireOperation(conv.id, plan.operation);
    const handler = this.handlers.get(operationKey(plan.operation));
    if (!handler) throw new Error(`no local handler for ${operationKey(plan.operation)}`);
    const ctx = this.context(conv);
    const anonymous =
      configurationById(conv.configuration ?? "")?.requesterAuthentication === "not-applicable";
    const evidence = anonymous
      ? []
      : [...this.ownEvidence(plan.operation.id), ...(plan.evidence ?? [])];
    if (plan.type === "propose" && plan.terms) {
      let intent = handler.intentForProposal?.(ctx, plan.terms);
      if (!intent) throw new Error("handler provides no proposal intent");
      if (this.outboundRoots)
        intent = await this.prepareRecipient(conv, intent, evidence, {
          kind: plan.type,
          body: plan,
        });
      if (this.resuming && this.resumingDigest !== actionDigest(intent))
        throw new MessageReleaseError(
          this.result("rejected", { reason: "approval-mismatch", outbound: [] }),
        );
      if (this.statusAnswers) await this.statusAnswers.readAction(intent, conv.id);
      const decision = this.authorise(intent, false, evidence, undefined, conv.id);
      this.refuseControlledAction(decision, conv.id);
      if (this.outboundRoots && decision.outcome === "deny")
        throw new MessageReleaseError(
          this.result("rejected", { reason: decision.reason, outbound: [] }),
        );
      if (decision.outcome === "approval-required") {
        return {
          messages: [],
          pending: this.park(
            conv.id,
            intent,
            {
              type: "propose",
              operation: plan.operation,
              terms: plan.terms,
            },
            false,
            decision.paymentBudget,
          ),
        };
      }
      if (decision.outcome !== "permit") {
        this.closeLocally(conv.id, "refused", `own mandate: ${decision.reason}`);
        return { messages: [] };
      }
      const body = {
        operation: plan.operation,
        terms: plan.terms,
        termsDigest: this.registerIdentifier(digestOf(plan.terms)),
        round: 1,
      };
      return {
        messages: [
          await this.emit(conversationId, "propose", body, {
            evidence,
            ...(plan.conditions ? { conditions: plan.conditions } : {}),
            intent,
            opens: true,
          }),
        ],
      };
    }
    let intent = handler.intentForInvoke?.(ctx, plan.input ?? {});
    const challenge = conv.phase === "challenged" ? conv.challenge : undefined;
    if (challenge && !instantBefore(this.now(), challenge.expiresAt))
      throw new RejectError("expired", "challenge expired");
    if (intent && challenge)
      intent = {
        ...intent,
        parameters: {
          ...intent.parameters,
          challenge: { id: challenge.id, nonce: challenge.nonce },
        },
      };
    if (intent) {
      if (this.outboundRoots)
        intent = await this.prepareRecipient(conv, intent, evidence, {
          kind: plan.type,
          body: plan,
        });
      if (this.resuming && this.resumingDigest !== actionDigest(intent))
        throw new MessageReleaseError(
          this.result("rejected", { reason: "approval-mismatch", outbound: [] }),
        );
      if (this.statusAnswers) await this.statusAnswers.readAction(intent, conv.id);
      const decision = this.authorise(intent, false, evidence, undefined, conv.id);
      this.refuseControlledAction(decision, conv.id);
      if (this.outboundRoots && decision.outcome === "deny")
        throw new MessageReleaseError(
          this.result("rejected", { reason: decision.reason, outbound: [] }),
        );
      if (decision.outcome === "approval-required") {
        return {
          messages: [],
          pending: this.park(
            conv.id,
            intent,
            {
              type: "invoke",
              operation: plan.operation,
              input: plan.input ?? {},
              basis: plan.basis ?? { kind: "public" },
              ...(plan.purpose ? { purpose: plan.purpose } : {}),
            },
            false,
            decision.paymentBudget,
          ),
        };
      }
      if (decision.outcome !== "permit") {
        this.closeLocally(conv.id, "refused", `own mandate: ${decision.reason}`);
        return { messages: [] };
      }
    }
    // The signed body carries the same purpose the outbound gates check the release under.
    const released = releasePurpose(intent?.purpose, this.purposeOf(conv.id), plan.purpose);
    if (!released.ok) this.refusePurposeConflict(conversationId);
    const purpose = released.purpose;
    const body = {
      operation: plan.operation,
      input: plan.input ?? {},
      ...(challenge ? { challenge: { id: challenge.id, nonce: challenge.nonce } } : {}),
      basis: plan.basis ?? { kind: "public" },
      ...(purpose ? { purpose } : {}),
    };
    return {
      messages: [
        await this.emit(conversationId, "invoke", body, {
          step: !intent,
          evidence,
          ...(plan.content ? { content: plan.content } : {}),
          ...(plan.conditions ? { conditions: plan.conditions } : {}),
          ...(intent ? { intent } : {}),
          opens: true,
        }),
      ],
    };
  }

  private refusePurposeConflict(subject: Iri): never {
    this.outbound.stopPurposeConflict(subject);
    throw new MessageReleaseError(
      this.result("rejected", { reason: "purpose-not-permitted", outbound: [] }),
    );
  }

  private expireChallenge(conv: ConversationState, approval?: OwnerApproval): StepResult {
    this.dropQuestions("expired", conv.id);
    this.record({
      type: "approval-refused",
      reason: "expired",
      conversation: conv.id,
      ...(approval ? { id: approval.id, actionDigest: approval.actionDigest } : {}),
      at: this.now(),
    });
    this.closeLocally(conv.id, "refused", "expired");
    this.persist();
    return this.result("rejected", { conversation: conv.id, reason: "expired", outbound: [] });
  }

  /** Retry a held invocation in its original conversation, bound to its challenge. */
  retryChallenge(conversation: Iri): Promise<StepResult> {
    if (this.inbound.roots) return Promise.resolve(this.unsupportedRoots());
    return this.exclusive(async () => {
      const conv = this.mustConversation(conversation);
      if (conv.phase !== "challenged" || !conv.challenge)
        return this.result("rejected", { reason: "protocol-violation", outbound: [] });
      if (!instantBefore(this.now(), conv.challenge.expiresAt)) return this.expireChallenge(conv);
      const result = await this.continueStart(conversation);
      this.persist();
      return this.result(result.pending ? "pending-approval" : "local", {
        conversation,
        outbound: result.messages,
        ...(result.pending ? { pendingApproval: result.pending } : {}),
      });
    });
  }

  /**
   * Continue an existing agreed conversation with an invocation (e.g. a transfer request
   * under an agreement). The intent is authorised before sending.
   */
  async invokeUnderAgreement(input: {
    evidence?: readonly EvidenceItem[];
    conversation: Iri;
    operation: OperationRef;
    input: JsonObject;
    purpose?: Iri;
  }): Promise<StepResult> {
    return this.exclusive(async () => {
      const conv = this.mustConversation(input.conversation);
      if (!conv.agreement) throw new Error("conversation has no agreement");
      if (this.commitments02(conv.id) && isTerminal(conv.phase)) {
        const blocked = this.agreementRefusal(conv.agreement, conv.id);
        return this.result("rejected", {
          conversation: conv.id,
          reason: blocked?.reason ?? "conversation-closed",
          outbound: [],
        });
      }
      this.requireOperation(conv.id, input.operation);
      const handler = this.handlers.get(operationKey(input.operation));
      const intent = handler?.intentForInvoke?.(this.context(conv), input.input);
      const evidence = [...this.ownEvidence(input.operation.id), ...(input.evidence ?? [])];
      const body = {
        operation: { ...input.operation },
        input: input.input,
        basis: { kind: "agreement", agreement: conv.agreementDigest ?? conv.agreement },
        ...(input.purpose ? { purpose: input.purpose } : {}),
      };
      if (intent) {
        if (this.statusAnswers) await this.statusAnswers.readAction(intent, conv.id);
        const decision = this.authorise(intent, false, evidence, undefined, conv.id);
        this.refuseControlledAction(decision, conv.id);
        if (
          decision.outcome === "approval-required" &&
          (decision.paymentBudget || decision.reason === "budget-exceeded")
        ) {
          const pending = this.park(
            conv.id,
            intent,
            {
              type: "message",
              plan: { kind: "invoke", body, intent, evidence },
            },
            false,
            decision.paymentBudget,
          );
          this.persist();
          return this.result("pending-approval", {
            conversation: conv.id,
            reason: decision.reason,
            outbound: [],
            pendingApproval: pending,
          });
        }
        if (decision.outcome !== "permit") {
          this.persist();
          const status = this.statusAnswers?.refusal(decision.actionDigest);
          return this.result("local", {
            conversation: conv.id,
            reason: status?.reason === decision.reason ? status.reason : decision.outcome,
            detail: decision.reason,
            outbound: [],
          });
        }
      }
      const out = await this.emit(conv.id, "invoke", body, {
        step: !intent,
        evidence,
        ...(intent ? { intent } : {}),
      });
      this.persist();
      return this.result("local", { conversation: conv.id, outbound: [out] });
    });
  }

  // ---------------------------------------------------------------- inbound

  /** Process one inbound wire message. Never throws on hostile input. */
  receive(wire: unknown, meta: ReceiveMetadata = {}): Promise<StepResult> {
    return this.exclusive(() => this.receiveStep(wire, meta));
  }

  private receiveStep(wire: unknown, meta: ReceiveMetadata) {
    let replayId: Iri | undefined;
    const check = (recovered: unknown) =>
      this.checkInboundIntegrity(
        this.inbound,
        recovered,
        meta,
        (id) => Boolean(this.state.outbox[id]),
        replayId,
      );
    let undo: (() => void) | undefined;
    if (this.inbound.roots) {
      this.flushContinuity();
      undo = this.beginInbound();
      this.undoInbound = undo;
    }
    const received = receiveCarriage(
      wire,
      meta,
      this.inbound,
      this.options.gates?.name ?? ((id) => id ?? "the represented party"),
      (recovered, checked) =>
        this.receiveGuarded(recovered, meta, () => checked ?? check(recovered)),
      {
        // An unparsed wrapper cannot establish a sender or an unsigned payload.
        oversized: (frame, digest) =>
          this.refuseOversized(
            frame,
            this.inbound,
            meta.binding,
            "unattributed",
            "too-large",
            digest,
          ),
        preflight: (recovered, frameDigest) => {
          const digest = this.seenByWireDigest.size
            ? this.inbound.replayDigest(recovered)
            : undefined;
          const id = digest ? this.seenByWireDigest.get(digest) : undefined;
          const replay = id ? this.liveReplay(id, this.clock().getTime()) : undefined;
          replayId = replay ? id : undefined;
          return this.preflightSender(recovered, this.inbound, meta.binding, {
            replay,
            digest,
            frameDigest,
          });
        },
        check,
        refuse: (recovered) => this.refuseSenderRate(this.inbound.replayDigest(recovered)),
        carriageRefused: () => {
          this.inboundCheckpointPending = true;
        },
      },
    );
    if (!undo) return received;
    return received
      .then((result) => {
        this.assertOpen();
        // A handler can reject after admission, leaving records beyond the checkpoint.
        if (!this.inboundWindows && this.ledger.head().seq !== this.state.ledgerAuditHead?.seq)
          this.commitInbound({ ...this.state });
        return result;
      })
      .catch((error) => {
        undo();
        throw error;
      })
      .finally(() => {
        // Finish early refusals and save observations made before a lookup threw.
        // An attempted checkpoint clears the window even if the save fails.
        try {
          if (this.inboundWindows && !this.ended) this.commitInbound({ ...this.state });
        } catch (error) {
          undo();
          throw error;
        } finally {
          this.inboundWindows = undefined;
          this.undoInbound = undefined;
        }
      });
  }

  private async receiveGuarded(
    wire: unknown,
    meta: ReceiveMetadata,
    check?: () => IntegrityResult | Promise<IntegrityResult>,
    configurationDecision?: ConfigurationDecision,
  ): Promise<StepResult> {
    // Finish inbound holds before the next message starts a new gate run.
    if (!this.inbound.roots) {
      if (
        this.hasCommitments02() &&
        (Object.keys(this.state.trustHolds).length ||
          Object.keys(this.state.configurationHolds ?? {}).length ||
          Object.values(this.state.seen).some(
            (s) => s.disposition === "pending-approval" || s.disposition === "approval-dropped",
          ))
      )
        this.expireAcceptQuestions();
      else if (
        this.keepsRecordByPolicy() &&
        (Object.keys(this.state.trustHolds).length ||
          Object.keys(this.state.configurationHolds ?? {}).length)
      )
        this.dropQuestions("expired", undefined, true);
      this.gateMemory.receivingReceipt = meta.admissionReceipt;
    }
    try {
      const result = await this.receiveInner(wire, meta, check, configurationDecision);
      if (!this.hasCommitments02() || this.stopped) return result;
      this.admission = undefined;
      const message = (await inspectMessagePacket(wire)) ?? peekWire(wire);
      const extra = await this.releaseWaitingAnswers(message?.id ?? "");
      return extra.outbound.length || extra.pending
        ? {
            ...result,
            outbound: [...result.outbound, ...extra.outbound],
            ...(extra.pending && !result.pendingApproval && { pendingApproval: extra.pending }),
          }
        : result;
    } catch (error) {
      this.admission = undefined;
      if (error instanceof RejectError || error instanceof MessageReleaseError)
        this.dropKeptPresentation();
      if (error instanceof RejectError) {
        // (set inside receiveInner; widened because TS cannot see that mutation)
        const current = this.current as { id: Iri; kid?: string } | undefined;
        const seen = current ? this.state.seen[current.id] : undefined;
        if (current && seen?.disposition === "processing" && !this.inbound.roots) {
          // A redelivery of a message rejected mid-dispatch stays rejected (no reprocessing).
          this.state.seen[current.id] = { ...seen, disposition: "rejected" };
        }
        if (!this.inbound.roots) this.persist();
        return this.result("rejected", {
          reason: error.reason,
          detail: error.detail,
          outbound: [],
        });
      }
      throw error;
    } finally {
      this.gateMemory.receivingReceipt = undefined;
      this.admission = undefined;
      this.keptPresentation = undefined;
      this.inbound.leave();
    }
  }

  private reject(reason: ReasonCode, detail: string, extra: JsonObject = {}): never {
    this.admission?.refuse(reason, detail);
    this.record({ type: "rejection", reason, detail, ...extra, at: this.now() });
    throw new RejectError(reason, detail);
  }

  private async receiveInner(
    wire: unknown,
    meta: ReceiveMetadata,
    check?: () => IntegrityResult | Promise<IntegrityResult>,
    configurationDecision?: ConfigurationDecision,
  ): Promise<StepResult> {
    const at = this.now();
    try {
      this.carriage = isMessagePacket(wire)
        ? documentConfiguration(wire).configuration
        : peekWire(wire)?.configuration;
    } catch {
      this.carriage = undefined;
    }
    // Verification records do not emit trace events. Admit once, then render the
    // arrival from that very dataset before recording the integrity verdict.
    const checked = await (check?.() ??
      this.inbound.verifyIntegrity(wire, meta, (id) => Boolean(this.state.outbox[id])));
    if (!checked.ok && checked.rateRefused)
      return this.refuseSenderRate(this.inbound.replayDigest(wire));
    const inspected = checked.message ?? (await inspectMessagePacket(wire)) ?? peekWire(wire);
    const held = configurationDecision?.held;
    const trusted =
      this.keepsRecordByPolicy() && this.trustRetry
        ? this.state.trustHolds[this.trustRetry.requestId]?.message
        : undefined;
    const admission = this.inbound.arrive(wire, meta.binding, inspected, {
      messageId: held?.messageId ?? trusted?.id,
      verified: checked.ok
        ? digestOf(checked.message)
        : held
          ? String(held.intent.parameters.message)
          : trusted
            ? digestOf(trusted)
            : undefined,
    });
    if (held) this.inbound.bindVerifiedConfiguration(String(held.intent.parameters.offered));
    if (trusted) this.inbound.bindVerifiedConfiguration(trusted.configuration);
    this.admission = admission;
    // The proof of a sender whose adapter is missing was verified, so the replay rules apply too.
    if (!checked.ok && !checked.unsupportedSender) {
      if (checked.message)
        this.current = { id: checked.message.id, ...(checked.kid ? { kid: checked.kid } : {}) };
      admission.failIntegrity(checked.reason, checked.detail, checked.roots);
      if (checked.configurationFloorMismatch) {
        admission.refuse(checked.reason, checked.detail);
        this.record({ type: "rejection", reason: checked.reason, at });
        if (!this.inbound.roots) this.persist();
        return this.result("rejected", { reason: checked.reason, outbound: [] });
      }
      if (checked.unverified) {
        admission.refuse(checked.reason, checked.detail);
        this.record({
          type: "rejection",
          reason: checked.reason,
          detail: checked.detail,
          ...checked.extra,
          at,
        });
        if (!this.inbound.roots) this.persist();
        return this.result("rejected", {
          reason: checked.reason,
          detail: checked.detail,
          outbound: [],
        });
      }
      this.reject(checked.reason, checked.detail, checked.extra ?? {});
    }
    const msg = checked.message!;
    if (checked.ok) this.expirePlanQuestions(msg.conversation);
    const signedBy = checked.ok ? checked.signedBy : checked.unsupportedSender;
    if (meta.directHttp) {
      if (!signedBy) {
        const detail = "Direct HTTP requires a signed message.";
        admission.failIntegrity("unsigned-not-allowed", detail);
        this.reject("unsigned-not-allowed", detail);
      }
      const expected = meta.directHttp.replyTo;
      const parent = msg.inReplyTo ? this.state.outbox[msg.inReplyTo] : undefined;
      if (
        (expected !== undefined && msg.inReplyTo !== expected) ||
        (msg.inReplyTo !== undefined &&
          (!parent ||
            parent.conversation !== msg.conversation ||
            parent.toActor !== msg.from.actor))
      ) {
        const detail =
          "The signed reply does not answer a request to this peer in this conversation.";
        admission.failIntegrity("wrong-audience", detail);
        this.reject("wrong-audience", detail);
      }
    }
    if (meta.checkEmailParity) {
      if (!signedBy) {
        const detail = "Signed structured content is required for agent mail.";
        admission.failIntegrity("no-structured-content", detail);
        this.reject("no-structured-content", detail);
      }
      const problem = meta.checkEmailParity(msg);
      if (problem !== undefined) {
        admission.failIntegrity("human-parity-mismatch", problem);
        this.reject("human-parity-mismatch", problem);
      }
    }
    const msgDigest = digestOf(msg);
    const admittedDocumentDigest = await this.admittedDocumentDigest(msg, wire);
    const receivedWireDigest = this.inbound.replayDigest(wire);
    const usageControl = this.usageControl(msg.configuration);
    const replayIdentity = {
      ...(usageControl && { usageControl }),
      digest: msgDigest,
      ...(receivedWireDigest ? { wireDigest: receivedWireDigest } : {}),
      ...(admittedDocumentDigest ? { documentDigest: admittedDocumentDigest } : {}),
      ...(signedBy ? { senderKid: signedBy.kid } : {}),
      expiresAt: msg.expiresAt,
      conversation: msg.conversation,
    };
    // Check for a live replay entry before refusing the profile or mutating replay state.
    const now = Date.parse(at);
    const seen = this.liveMessageReplay(msg, !!signedBy, now);
    const priorReply = this.replyAdmission(msg.id);
    const replyConversation = priorReply && this.state.conversations[priorReply.conversation];
    if (
      !seen &&
      replyConversation &&
      !isTerminal(replyConversation.phase) &&
      !(
        msg.kind === "accept" &&
        this.commitmentsVersion02(msg.configuration) &&
        this.settlement(msg.id)
      )
    ) {
      admission.failIntegrity("replay-conflict", "message id still belongs to an admitted request");
      this.reject("replay-conflict", "message id still belongs to an admitted request");
    }
    if (
      seen &&
      (!sameDelivery(seen, replayIdentity) ||
        (this.commitments02(msg.conversation) &&
          msg.kind === "accept" &&
          seen.wireDigest !== receivedWireDigest))
    ) {
      admission.failIntegrity("replay-conflict", "message id reused with different content");
      this.reject("replay-conflict", "message id reused with different content");
    }
    if (msg.profile !== PILOT_PROFILE && !this.isUnsupportedClosingNotice(msg)) {
      const detail = `${msg.profile} / ${msg.configuration} not accepted`;
      admission.failIntegrity("unsupported-profile", detail);
      this.reject("unsupported-profile", detail);
    }
    this.current = {
      id: msg.id,
      ...(signedBy ? { kid: signedBy.kid } : {}),
      ...(meta.directHttpResponse ? { directHttpResponse: meta.directHttpResponse } : {}),
    };
    if (!checked.roots) this.pruneSeen(now);
    // CORE-K-3: the principal's block of the verified sender prevails over every pin, retained
    // registration, register answer and unknown-sender prompt, in every configuration, and is
    // read before a redelivery is answered from the record.
    const senderBlocked = signedBy ? this.senderBlock(msg, signedBy, at) : undefined;
    const refuseBlockedSender = (blocked: import("../trust/resolver.js").Resolution) => {
      this.recordBlockedSender(this.inbound, blocked);
      return this.result("rejected", { reason: "not-authorised", outbound: [] });
    };
    const ownOffer = checked.ok && signedBy && msg.kind === "accept" && this.ownOffer(msg);
    if ((seen || ownOffer) && senderBlocked) {
      if (ownOffer) {
        for (const [id, hold] of Object.entries(this.state.trustHolds))
          if (hold.message.id === msg.id)
            this.dropQuestions("not-authorised", msg.conversation, false, hold.digest);
        for (const [id, hold] of Object.entries(this.state.configurationHolds ?? {}))
          if (hold.messageId === msg.id)
            this.dropQuestions("not-authorised", msg.conversation, false, id);
        if (seen?.disposition === "pending-approval") this.forgetReplay(msg.id);
      }
      this.admission = undefined;
      if (!this.inbound.roots) this.persist();
      return refuseBlockedSender(senderBlocked);
    }
    // A redelivery shows its sender's key again, so an answer that never left can go to it.
    if (checked.ok && checked.fetchedKey && !senderBlocked)
      this.rememberDiscoveredSender(msg, checked.fetchedKey, checked.fetchedBacking);
    if (seen && checked.roots) {
      // The verified retry only reopens the outbound checks of the recorded response.
      this.admission = undefined;
      this.commitInbound({ ...this.state });
      if (!seen.responses.length)
        return this.result("duplicate", {
          messageId: msg.id,
          kind: msg.kind,
          conversation: msg.conversation,
          outbound: [],
        });
    }
    if (checked.ok && this.repeatedAnswer(msg)) {
      this.admission = undefined;
      this.record({ type: "duplicate", message: msg.id, interrupted: false, at });
      this.persist();
      return this.result("duplicate", {
        messageId: msg.id,
        kind: msg.kind,
        conversation: msg.conversation,
        outbound: [],
      });
    }
    if (msg.kind === "accept" && this.commitmentsVersion02(msg.configuration)) {
      const offer = this.settlement(msg.id);
      if (offer) {
        if (
          !ownOffer ||
          offer.settledDigest !== msgDigest ||
          offer.settledWire !== receivedWireDigest
        ) {
          admission.failIntegrity("replay-conflict", "message id reused with different content");
          this.reject("replay-conflict", "message id reused with different content");
        }
        this.admission = undefined;
        const replies =
          !offer.refusalReason && this.replyPurpose02(msg.conversation)
            ? Object.values(this.state.outbox).filter(
                (entry) =>
                  entry.conversation === msg.conversation &&
                  entry.heldRelease?.rule &&
                  entry.message?.inReplyTo === msg.id,
              )
            : [];
        const { outbound, pending } = await this.releaseAnswer(offer);
        // The settlement answers the acceptance. An approved prose response
        // to its request is a separate delivery, subject to the same replay gate.
        if (outbound.length && replies.length) {
          await this.statusAnswers?.readEntries(replies);
          for (const entry of replies) {
            try {
              outbound.push(await this.sendAgain(entry));
            } catch (error) {
              if (!(error instanceof MessageReleaseError)) throw error;
              this.persist();
              return this.result("duplicate", {
                outbound,
                reason: error.result.reason,
                detail: error.result.detail,
              });
            }
          }
        }
        this.persist();
        return this.result("duplicate", {
          outbound,
          reason: offer.refusalReason,
          ...(pending && { pendingApproval: pending }),
        });
      }
    }
    if (
      ownOffer &&
      msg.kind === "accept" &&
      this.stopped &&
      (seen?.disposition === "pending-approval" ||
        this.retainedMessageViews.get(msg.id)?.kind === "accept")
    )
      return this.result("pending-approval", { reason: "missing-context", outbound: [] });
    // A named decision is an external authority check. Recheck it on the
    // verified original, keeping the same hold if the decision is still open.
    const reconsidering =
      ownOffer &&
      (seen?.disposition === "pending-approval" || seen?.disposition === "approval-dropped");
    if (seen && !reconsidering) {
      const entries = seen.responses
        .map((id) => this.state.outbox[id])
        .filter((e): e is OutboxEntry => Boolean(e));
      for (const { intent } of entries) if (intent) await this.refreshApprovalActors(intent);
      // Each saved reply is a new dispatch, so it passes the outbound gate again. One that is
      // refused also keeps back those after it.
      this.admission = undefined;
      await this.statusAnswers?.readEntries(entries);
      const responses: OutboundMessage[] = [];
      for (const entry of entries) {
        if (this.outbound.stopBoundary(entry.id, entry.conversation)) continue;
        try {
          responses.push(await this.sendAgain(entry));
        } catch (error) {
          if (!(error instanceof MessageReleaseError)) throw error;
          const { reason, detail } = error.result;
          if (error.result.disposition === "pending-agreement") {
            this.persist();
            return this.result("pending-agreement", { outbound: responses });
          }
          this.record({
            type: "rejection",
            message: msg.id,
            reason: reason ?? "not-authorised",
            ...(detail ? { detail } : {}),
            at,
          });
          this.persist();
          return this.result(responses.length ? "duplicate" : "rejected", {
            ...(reason ? { reason } : {}),
            ...(detail ? { detail } : {}),
            outbound: responses,
          });
        }
      }
      // An entry still `processing`/`interrupted` means a crash cut dispatch short after a
      // write-ahead snapshot. The message is NOT re-dispatched (its partial effects are
      // durable); recover() completes the recorded work, and the responses recorded so far
      // are returned here.
      const interrupted = seen.disposition === "processing" || seen.disposition === "interrupted";
      // A redelivery is answered from the record, not admitted again.
      this.record({ type: "duplicate", message: msg.id, interrupted, at });
      this.persist();
      return this.result("duplicate", {
        messageId: msg.id,
        kind: msg.kind,
        conversation: msg.conversation,
        outbound: responses,
        ...(interrupted
          ? { detail: "earlier processing was interrupted; recover() completes it" }
          : {}),
      });
    }
    const replayFull = checked.roots
      ? Object.keys(this.state.seen).filter((id) => this.liveReplay(id, now)).length >=
        this.limits.maxSeenMessages
      : !ownOffer && !this.finalAnswer(msg) && this.replaySetFull();
    if (replayFull) {
      admission.failIntegrity("capacity", "replay set is full; refusing new input");
      this.reject("capacity", "replay set is full; refusing new input");
    }
    if (!checked.ok) {
      admission.failIntegrity(checked.reason, checked.detail);
      return this.refuseConfiguration(
        msg,
        signedBy?.party ?? signedBy?.subject,
        undefined,
        undefined,
        replayIdentity,
      );
    }
    if (ownOffer && msg.kind === "accept") {
      const offer = this.state.recordMessages[msg.body.proposal]!;
      const reason = offer.settledAccept
        ? offer.refusalReason
          ? "conversation-closed"
          : "protocol-violation"
        : this.acceptanceWaiting(msg)
          ? "missing-context"
          : undefined;
      if (reason) {
        admission.passIntegrity(checked);
        admission.refuse(reason, "The offer already has an acceptance.");
        const temporary = !this.state.conversations[msg.conversation];
        if (temporary) this.restoreClosedOffer(msg);
        try {
          const answer = await this.emit(
            msg.conversation,
            reason === "missing-context" ? "indeterminate" : "refuse",
            { ref: msg.id, reason },
            { inReplyTo: msg.id, force: true, provisional: true },
          );
          return this.result("accepted", { reason, outbound: [answer] });
        } finally {
          if (temporary) delete this.state.conversations[msg.conversation];
        }
      }
    }
    const earlierAcceptance = ownOffer && this.retainedMessageViews.get(msg.id);
    if (earlierAcceptance && digestOf(earlierAcceptance) !== msgDigest) {
      admission.failIntegrity("replay-conflict", "message id reused with different content");
      this.reject("replay-conflict", "message id reused with different content");
    }
    // CORE-E-9: this comes before every question about the sender or its route.
    const conflicting = Object.values(this.state.trustHolds).some(
      ({ message }) =>
        message.id === msg.id &&
        message.from.actor === msg.from.actor &&
        digestOf(message) !== msgDigest,
    );
    if (conflicting) {
      const detail = "held message id reused with different bytes";
      admission.failIntegrity("replay-conflict", detail);
      this.reject("replay-conflict", detail);
    }
    const heldAs = [
      ...Object.entries(this.state.trustHolds)
        .filter(([, { message }]) => message.id === msg.id && digestOf(message) === msgDigest)
        .map(([id]) => id),
      ...Object.entries(this.state.configurationHolds ?? {})
        .filter(
          ([, { messageId, intent }]) =>
            messageId === msg.id && intent.parameters.message === msgDigest,
        )
        .map(([id]) => id),
    ];
    if (
      (heldAs.length && !this.trustRetry && !configurationDecision) ||
      (this.keepsRecordByPolicy() && configurationDecision?.approve === false)
    )
      this.inbound.awaitChange();
    admission.passIntegrity(checked);
    if (checked.roots)
      return this.receiveRootInvocation(
        { ...checked, roots: checked.roots },
        wire as WireMessage,
        meta,
        admission,
        replayIdentity,
        heldAs,
      );
    /** The message has its outcome now, so a later answer finds no hold. */
    const closeHolds = (...holds: (Record<string, unknown> | undefined)[]) => {
      for (const id of heldAs) {
        const digest = this.state.trustHolds[id]?.digest ?? id;
        this.dropQuestions("not-authorised", msg.conversation, false, digest);
        for (const own of holds) delete own?.[id];
      }
      this.persist();
    };
    const { trustHolds, configurationHolds } = this.state;
    if (senderBlocked) {
      const refused = refuseBlockedSender(senderBlocked);
      closeHolds(trustHolds, configurationHolds);
      return refused;
    }
    if (this.options.gates?.trust && checked.signedBy) {
      const party = msg.from.onBehalfOf ?? msg.from.actor ?? "";
      const purpose =
        (msg.body as JsonObject).purpose ??
        (msg.kind === "propose" ? msg.body.terms.purpose : undefined) ??
        this.purposeOf(msg.conversation);
      const route =
        this.hasTrustPin(party, typeof purpose === "string" ? purpose : undefined, {
          actor: checked.signedBy.subject,
          kid: checked.signedBy.kid,
        }) || this.acceptRegisteredSender(msg, party, checked.signedBy.kid, at);
      if (route === "blocked") {
        const reason: ReasonCode = "source-not-authoritative";
        this.inbound.decisionEvent("refuse", "The message remains outside the core.", reason);
        closeHolds(trustHolds, configurationHolds);
        return this.result("rejected", { reason, outbound: [] });
      }
      if (!route) {
        if (this.state.trustRefusals[msgDigest]) {
          this.inbound.verdictEvent(
            "source",
            "fail",
            "The principal declined this unknown sender.",
            { reason: "source-unknown" },
          );
          this.inbound.decisionEvent(
            "refuse",
            "The message remains outside the core.",
            "source-unknown",
          );
          return this.result("rejected", { reason: "source-unknown", outbound: [] });
        }
        const prior = Object.values(this.state.trustHolds).find(
          (hold) => hold.message.id === msg.id,
        );
        if (prior) {
          if (digestOf(prior.message) !== digestOf(msg))
            this.reject("replay-conflict", "held message id reused with different bytes");
          this.record({ type: "duplicate", message: msg.id, interrupted: false, at });
          this.persist();
          return this.result("pending-approval", { reason: "source-unknown", outbound: [] });
        }
        for (const [id, hold] of Object.entries(this.state.trustHolds)) {
          if (Date.parse(hold.expiresAt) > Date.parse(at)) continue;
          this.dropQuestions("expired", hold.message.conversation, true, hold.digest);
          delete this.state.trustHolds[id];
          this.declineHeldAcceptance(hold.message, "expired", hold.wire);
        }
        if (Object.keys(this.state.trustHolds).length >= this.limits.maxOpenConversations)
          this.reject("bounds-exceeded", "too many pending trust decisions");
        const requestId = derivedUrn("trust-request", {
          message: msgDigest,
          kid: checked.signedBy.kid,
        });
        const hold = {
          digest: digestOf({
            requestId,
            message: msgDigest,
            kid: checked.signedBy.kid,
            party,
            purpose,
          }),
          ...(ownOffer && { createdAt: at }),
          message: copyData(msg!),
          wire: copyData(wire) as WireMessage,
          binding: meta.binding ?? "unknown",
          kid: checked.signedBy.kid,
          party,
          purpose: typeof purpose === "string" ? purpose : "",
          expiresAt: msg.expiresAt,
          ...(checked.fetchedKey && {
            verifiedKey: copyData({ ...checked.fetchedKey, validFrom: checked.verification.at }),
          }),
        };
        this.state.trustHolds[requestId] = hold;
        const trustRule = "The sender's key is in no own list accepted for this purpose.";
        this.inbound.verdictEvent("source", "ask-principal", trustRule, {
          reason: "source-unknown",
        });
        this.inbound.decisionEvent(
          "ask-principal",
          "The runtime holds the message without showing it to the core.",
          "source-unknown",
        );
        const name = this.options.gates.name ?? defaultName;
        // The principal sees display labels, never a raw identifier or a placeholder.
        const label = (id: string, fallback: string) => {
          const text = id && name(id);
          return text && text !== id && text !== "the unlabelled resource" ? text : fallback;
        };
        // The party and purpose are the unknown sender's own claims, so the question says so
        // and names the key by a short fingerprint the principal can compare out of band: the
        // tail of an RFC 7638 thumbprint, or of a digest of any other key id (never a raw id).
        const partyLabel = label(party, "");
        const purposeLabel = label(hold.purpose, "this request");
        const fingerprint = /^[A-Za-z0-9_-]{8,}$/.test(hold.kid)
          ? hold.kid.slice(-8)
          : digestOf(hold.kid).slice(-8);
        const claimant = partyLabel
          ? `A sender who claims to act for ${partyLabel}`
          : "A sender who names no party you know";
        this.options.gates.sink?.emit({
          part: "principal",
          kind: "ask-principal",
          reason: "source-unknown",
          actionDigest: hold.digest,
          rule: { id: "urn:awp:rule:recipient-trust", text: trustRule },
          chat: {
            who: "agent",
            text: `${claimant} presented a new key (…${fingerprint}). Trust it for ${purposeLabel} until ${hold.expiresAt}?`,
          },
          caption:
            "The gate built this trust question. The sender's self-description establishes no role or authority.",
        });
        this.record({
          type: "trust-requested",
          ...this.inConversation(hold.message.conversation),
          ...(this.keepsRecordByPolicy() ? { expiresAt: hold.expiresAt } : {}),
          requestId,
          digest: hold.digest,
          kid: hold.kid,
          party,
          purpose: hold.purpose,
          at,
          ...this.decided?.about,
          verdict: "ask-principal",
        });
        this.persist();
        return this.result("pending-approval", { reason: "source-unknown", outbound: [] });
      }
    }
    // An approved retry that arrives before its conversation leaves no replay entry, so the
    // hold and its approval still work once the opening message has been processed.
    if (
      (this.trustRetry || configurationDecision?.approve) &&
      !this.state.conversations[msg.conversation] &&
      !opensConversation(msg)
    )
      this.reject("protocol-violation", `no conversation for ${msg.kind}`);
    const blocked = await this.checkInboundConfiguration(
      msg,
      msgDigest,
      wire as WireMessage,
      checked.signedBy,
      { gate: this.inbound, admission, meta, replay: replayIdentity },
      configurationDecision,
    );
    // Its sender needs no answer any more. The retry of an answer closes its own hold.
    if (!this.trustRetry)
      for (const id of heldAs) {
        const hold = trustHolds[id];
        if (!hold) continue;
        this.dropQuestions("sender-established", msg.conversation, false, hold.digest);
        delete trustHolds[id];
      }
    if (blocked) {
      // The sender decision stands while the message waits for the configuration decision.
      // Without its pin, that second approval would meet the sender hold again.
      if (this.trustRetry && blocked.disposition === "pending-approval") this.commitTrustRetry(at);
      this.persist();
      return blocked;
    }
    this.inbound.checkAgain();
    const existing = this.state.conversations[msg.conversation];
    if (
      existing &&
      this.commitments02(existing.id) &&
      checked.signedBy &&
      existing.peer.actor === msg.from.actor &&
      existing.peer.party === msg.from.onBehalfOf &&
      existing.configuration === msg.configuration &&
      ["invoke", "deliver", "challenge", "receipt"].includes(msg.kind) &&
      this.messageAgreementRefusal(msg)?.reason === "pending-agreement"
    ) {
      // The verified sender has already been charged. This is a provisional answer,
      // before any admission, identifier reservation or conversation transition.
      admission.refuse("missing-context", "The agreement change is pending.");
      const answer = await this.emit(
        existing.id,
        "indeterminate",
        { ref: msg.id, reason: "missing-context" },
        { inReplyTo: msg.id, force: true, provisional: true },
      );
      return this.result("accepted", { reason: "missing-context", outbound: [answer] });
    }
    this.gateMemory.rememberIdentifiers(msg.conversation, peerConfigurationNotice(msg) ?? msg);
    const rememberCredentials = isMessagePacket(wire)
      ? this.inbound.stageCredentials(msg)
      : undefined;
    if (receivedWireDigest) this.seenByWireDigest.set(receivedWireDigest, msg.id);
    if (!reconsidering)
      this.state.seen[msg.id] = {
        ...replayIdentity,
        disposition: "processing",
        responses: [],
      };
    if (!reconsidering)
      this.record({
        type: "message-in",
        id: msg.id,
        kind: msg.kind,
        conversation: msg.conversation,
        digest: msgDigest,
        ...(msg.from.actor ? { from: msg.from.actor } : {}),
        ...(msg.from.onBehalfOf ? { onBehalfOfClaim: msg.from.onBehalfOf } : {}),
        binding: meta.binding ?? "direct",
        at,
      });

    if (!reconsidering) this.rememberInbound(msg, wire, checked.verification.at);
    let outbound: Awaited<ReturnType<AgentRuntime["dispatch"]>>;
    try {
      if (ownOffer && !this.state.conversations[msg.conversation]) this.restoreClosedOffer(msg);
      if (ownOffer && Date.parse(msg.expiresAt) <= now - this.limits.maxClockSkewMs)
        this.reject("expired", "message expired");
      outbound = await this.dispatch(msg, checked.signedBy, !!earlierAcceptance);
    } catch (error) {
      if (
        !(error instanceof RejectError) &&
        (reconsidering || (ownOffer && this.state.conversations[msg.conversation])) &&
        !this.settlement(msg.id) &&
        error !== this.lostWrite &&
        !(error instanceof RecordRecovered)
      ) {
        if (!(error instanceof MessageReleaseError))
          this.recordAcceptanceFailure(msg.id, msg.conversation, this.failureReason(error));
        this.dropKeptPresentation();
        if (seen) this.state.seen[msg.id] = seen;
        else this.forgetReplay(msg.id);
        this.persist();
        return this.result("pending-approval", { reason: "missing-context", outbound: [] });
      }
      if (ownOffer && error instanceof RejectError) {
        outbound = await this.replyClose(
          this.mustConversation(msg.conversation),
          msg,
          "refuse",
          error.reason,
          error.detail,
        );
      } else if (
        !(error instanceof MessageReleaseError) ||
        (error.result.reason !== "stopped-by-principal" &&
          error.result.reason !== "budget-exceeded")
      ) {
        if (admission.admitted) this.holdWithRelease(admission.peerContent, error);
        throw error;
      } else
        outbound = {
          disposition: admission.admitted ? "accepted" : error.result.disposition,
          reason: error.result.reason,
          outbound: [
            ...this.state.seen[msg.id]!.responses.map((id) => this.state.outbox[id])
              .filter((entry): entry is OutboxEntry => !!entry)
              .map((entry) => this.outboundFromEntry(entry)),
            ...error.result.outbound,
          ],
          pending: error.result.pendingApproval,
        };
    }
    this.dropKeptPresentation();
    const record = this.state.recordMessages[msg.id];
    const admitted =
      admission.admitted &&
      outbound.disposition === "accepted" &&
      (outbound.reason === undefined ||
        outbound.reason === "stopped-by-principal" ||
        outbound.reason === "budget-exceeded");
    if (admitted) this.recordPeerContent(admission.peerContent);
    else if (outbound.pending && admission.admitted)
      this.holdPeerContent(admission.peerContent, outbound.pending.actionDigest);
    const representationIndex = admission.representationIndex;
    if (
      record &&
      ((admitted && rememberCredentials) ||
        (admission.admitted && representationIndex !== undefined))
    )
      this.state.recordMessages[msg.id] = {
        ...record,
        ...(admitted && rememberCredentials ? { credentialsAdmitted: true } : {}),
        ...(representationIndex !== undefined &&
        (this.statusAnswers ||
          !admitted ||
          !rememberCredentials ||
          (msg.evidence ?? []).filter((item) => item.role === "representation").length > 1)
          ? { representationIndex }
          : {}),
      };
    const conv = this.state.conversations[msg.conversation];
    if (admitted && conv && ["invoke", "accept", "challenge"].includes(msg.kind)) {
      const operation = msg.kind === "invoke" ? msg.body.operation : conv.operation;
      if (operation) this.rememberReplyAdmission(msg, operation, msgDigest);
    }
    const recorded = this.state.seen[msg.id]?.responses ?? [];
    if (this.state.seen[msg.id])
      this.state.seen[msg.id] = {
        ...this.state.seen[msg.id]!,
        disposition: outbound.disposition,
        responses: [
          ...new Set([
            ...recorded,
            ...outbound.outbound
              .filter((o) => !ownOffer || this.state.outbox[o.id])
              .map((o) => o.id),
          ]),
        ],
      };
    // A provisional answer never consumes the acceptance.
    if (
      ownOffer &&
      outbound.disposition !== "pending-approval" &&
      !this.settlement(msg.id) &&
      outbound.outbound.some(
        ({ message }) => message.kind === "indeterminate" || message.kind === "challenge",
      )
    ) {
      this.forgetReplay(msg.id);
    }
    // Checkpoint the trust decision with the accepted replay result.
    if (admission.admitted && (admitted || outbound.disposition === "pending-approval"))
      this.commitTrustRetry(at);
    this.persist();
    if (admitted) rememberCredentials?.();
    return this.result(outbound.disposition, {
      messageId: msg.id,
      kind: msg.kind,
      conversation: msg.conversation,
      ...(admitted ? { admitted: true, messageDigest: msgDigest } : {}),
      ...(conv ? { phase: conv.phase } : {}),
      outbound: outbound.outbound,
      ...(outbound.reason ? { reason: outbound.reason } : {}),
      ...(outbound.detail ? { detail: outbound.detail } : {}),
      ...(outbound.pending ? { pendingApproval: outbound.pending } : {}),
    });
  }

  /** Prepare the transition without
   * opening a live conversation or running retention on the rest of the agent. */
  private async receiveRootInvocation(
    checked: Extract<IntegrityResult, { ok: true }> & { roots: Answer },
    wire: WireMessage,
    meta: ReceiveMetadata,
    admission: Admission,
    replay: Omit<SeenEntry, "disposition" | "responses">,
    heldAs: string[],
  ): Promise<StepResult> {
    const { message: msg, roots: sender } = checked;
    const previous = this.state.conversations[msg.conversation];
    const saved = this.state.rootEvidence?.mandates?.[msg.conversation];
    if (msg.kind !== "invoke" && saved && previous?.operation) {
      const handler = this.handlers.get(operationKey(previous.operation));
      if (handler && sender.result.verdict === "pass") {
        await admission.source(msg);
        const refusal =
          admission.refusal ?? (await admission.rootAuthority(previous, msg, handler));
        if (refusal) return this.result("rejected", { ...refusal, outbound: [] });
      }
      this.reject(
        "unsupported-configuration",
        "Continuing this exchange requires outbound trust roots.",
      );
    }
    const handler = msg.kind === "invoke" && this.handlers.get(operationKey(msg.body.operation));
    if (
      msg.kind !== "invoke" ||
      (msg.body.basis.kind !== "public" && msg.body.basis.kind !== "represented") ||
      msg.body.operation.id === NAMED_APPROVAL_OPERATION.id ||
      !this.options.accepted.includes(msg.configuration) ||
      !handler ||
      !handler.onInvoke ||
      msg.body.challenge ||
      msg.body.input.payment ||
      msg.body.input.agreement ||
      handler.description.id === "urn:op:erasure-request"
    )
      this.reject(
        "unsupported-configuration",
        "This operation is unavailable under inbound trust roots.",
      );
    await this.checkInboundConfiguration(msg, replay.digest, wire, checked.signedBy, {
      gate: this.inbound,
      admission,
      meta,
      replay,
    });
    if (sender.result.verdict === "ask-principal")
      return this.holdRootReview(sender, msg, wire, meta);
    const trustHolds = { ...this.state.trustHolds };
    for (const id of heldAs) delete trustHolds[id];
    const now = Date.parse(this.now());
    const seen = Object.fromEntries(
      Object.entries(this.state.seen).filter(([id]) => this.liveReplay(id, now)),
    );
    const refused = () => ({
      ...this.state,
      trustHolds,
      seen: {
        ...seen,
        [this.replayKeys(msg, true).refused]: {
          ...replay,
          disposition: "rejected" as const,
          responses: [],
        },
      },
    });
    const refuse = (result: { reason: ReasonCode; detail: string }, retryable = false) => {
      if (!retryable && this.inboundWindows) this.commitInbound(refused());
      return this.result("rejected", {
        reason: result.reason,
        detail: result.detail,
        outbound: [],
      });
    };
    await admission.source(msg);
    if (admission.refusal) {
      const { reason } = admission.refusal;
      // A lookup that could not be made remains retryable. A policy veto has a verified sender.
      return refuse(
        admission.refusal,
        reason !== "prohibited" && reason !== "source-not-authoritative",
      );
    }
    if (admission.issuerReview)
      return this.holdRootReview(
        admission.issuerReview.answer,
        msg,
        wire,
        meta,
        admission.issuerReview.claim,
      );
    if (msg.body.basis.kind === "public") {
      if (handler.description.access !== "public" || handler.requiresRepresentation)
        this.reject("credentials-required", "operation is not public");
      if (previous)
        this.reject("unsupported-configuration", "A public invocation must open a conversation.");
    } else {
      if (!handler.requiresRepresentation || handler.description.access !== "represented")
        this.reject(
          "unsupported-configuration",
          "This operation requires a different authority check.",
        );
      const failure = await admission.rootAuthority(previous ?? this.responder(msg), msg, handler);
      if (failure) return refuse(failure, true);
    }
    const invalid = this.invalidInvocation(handler, msg);
    if (invalid) this.reject(invalid.reason, invalid.detail);
    const conversations = { ...this.state.conversations };
    for (const conv of Object.values(conversations)) this.expireIfIdle(conv, conversations);
    if (
      Object.values(conversations).filter((c) => !isTerminal(c.phase)).length >=
        this.limits.maxOpenConversations ||
      Object.keys(conversations).length + Object.keys(this.state.tasks).length >=
        this.retention.maxRetainedConversations
    )
      this.reject("capacity", "No room for another conversation.");
    const at = this.now();
    const next = transition(
      conversations[msg.conversation] ?? this.responder(msg),
      {
        type: "message",
        direction: "in",
        message: copyData(msg),
        at,
      },
      this.limits,
    );
    if (!next.ok) this.reject(next.reason, next.detail);
    const conv = next.state;
    const result = await admission.complete(conv, msg, undefined, {
      receipt: meta.admissionReceipt,
      stage: (memory, credentials, askMore) => {
        const task = this.options.gates?.taskId ?? conv.id;
        const evidence = (msg.evidence ?? []).filter((item) =>
          credentials.has(digestBytes(item.value)),
        );
        // Keep the snapshot's RootEvidence field order when credentials survive a checkpoint.
        const rootEvidence: NonNullable<RuntimeState["rootEvidence"]> = {
          pendingContinuity: undefined,
          credentials: undefined,
          mandates: undefined,
          ...this.state.rootEvidence,
        };
        if (evidence.length) {
          const saved = new Map(Object.entries(rootEvidence.credentials ?? {}));
          for (const item of evidence) saved.set(digestBytes(item.value), item.value);
          rootEvidence.credentials = Object.fromEntries([...saved].slice(-4096));
        }
        const publish = this.inbound.stageCredentials(msg, credentials);
        if (askMore) {
          const state = { ...refused(), rootEvidence };
          return (decide, pendingContinuity) => {
            rootEvidence.pendingContinuity = pendingContinuity;
            this.commitInbound(state, decide, publish, memory);
          };
        }
        rootEvidence.senders = {
          ...rootEvidence.senders,
          [conv.id]: {
            message: msg.id,
            actor: sender.question.identifier,
            party: sender.question.party,
            kid: sender.question.kid,
          },
        };
        if (admission.mandate)
          rootEvidence.mandates = { ...rootEvidence.mandates, [conv.id]: admission.mandate };
        const records: LedgerEntry["record"][] = [
          {
            type: "message-in",
            id: msg.id,
            kind: msg.kind,
            conversation: conv.id,
            digest: replay.digest,
            from: msg.from.actor,
            ...(msg.from.onBehalfOf && { onBehalfOfClaim: msg.from.onBehalfOf }),
            binding: meta.binding ?? "direct",
            at,
          },
        ];
        const state = {
          ...this.state,
          rootEvidence,
          trustHolds,
          seen: { ...seen },
          conversations: { ...conversations, [conv.id]: conv },
          strongestConfigurations: { ...this.state.strongestConfigurations },
          duties: structuredClone(this.state.duties),
          domain: {
            ...this.state.domain,
            ["_purpose:" + conv.id]: { owner: conv.id, value: msg.body.purpose! },
            ["_standing-request:" + conv.id]: {
              owner: conv.id,
              value: {
                actor: msg.from.actor!,
                party: msg.from.onBehalfOf ?? "unknown",
                items: msg.body.input.items ?? null,
              },
            },
          },
          recordMessages: { ...this.state.recordMessages },
        };
        const evictions = new Map(this.configurationEvictions);
        this.rememberConfiguration(
          sender.question.party,
          msg.configuration,
          false,
          state,
          evictions,
          (row) => records.push(row),
        );
        const duties = new DutyExecutor(
          state.duties,
          () => this.now(),
          (row) => records.push(row),
        );
        this.recordItemTransfer({ ...msg, evidence }, conv, true, memory, duties);
        const presentation: (() => void)[] = [];
        this.enterMessage(
          conv,
          msg,
          evidence,
          task,
          memory,
          (row) => records.push(row),
          (emit) => presentation.push(emit),
        );
        const packet = isMessagePacket(wire);
        const proof = packet ? encodeMessageProof(wire) : (wire as { jws: string }).jws;
        state.recordMessages[msg.id] = {
          direction: "in",
          conversation: conv.id,
          digest: replay.digest,
          jws: proof,
          recordedAt: checked.verification.at,
          envelopeDigest: digestBytes(packet ? wire.jsonld : proof),
          admittedCredentials: [...credentials],
        };
        state.seen[msg.id] = { ...replay, disposition: "processing", responses: [] };
        return (decide, pendingContinuity) => {
          rootEvidence.pendingContinuity = pendingContinuity;
          this.commitInbound(
            state,
            () => {
              for (const emit of presentation) emit();
              decide();
              for (const row of records) this.record(row);
            },
            () => {
              this.configurationEvictions.clear();
              for (const [party, eviction] of evictions)
                this.configurationEvictions.set(party, eviction);
              this.retainedMessageViews.set(msg.id, msg);
              publish();
            },
            memory,
          );
        };
      },
    });
    if (!result.ok) return refuse(result);
    const outbound = await this.invokeHandler(conv, msg, handler, admission.representation).catch(
      (error) => {
        if (!(error instanceof MessageReleaseError)) throw error;
        return { ...error.result, pending: error.result.pendingApproval };
      },
    );
    this.commitInbound({
      ...this.state,
      seen: {
        ...this.state.seen,
        [msg.id]: {
          ...replay,
          disposition: outbound.disposition,
          responses: this.state.seen[msg.id]?.responses ?? [],
        },
      },
    });
    return this.result(outbound.disposition, {
      messageId: msg.id,
      kind: msg.kind,
      conversation: conv.id,
      phase: conv.phase,
      admitted: true,
      messageDigest: replay.digest,
      outbound: outbound.outbound,
      ...(outbound.reason && { reason: outbound.reason }),
      ...(outbound.detail && { detail: outbound.detail }),
      ...(outbound.pending && { pendingApproval: outbound.pending }),
    });
  }

  /** The saved copy remains pending until the next checkpoint, even after a successful write. */
  private flushContinuity(): void {
    const evidence = this.state.rootEvidence;
    // The next owner finds what is still pending in the saved state.
    if (!evidence?.pendingContinuity || this.ended) return;
    this.inbound.roots!.saveContinuity(evidence.pendingContinuity);
    delete evidence.pendingContinuity;
    if (!evidence.credentials && !evidence.mandates && !evidence.senders)
      delete this.state.rootEvidence;
  }

  /** The host's record of keys is another runtime's to write once this one is closed. */
  private commitContinuity(): void {
    if (!this.ended) this.outboundRoots?.commit();
  }

  /** An unfinished step can amend only the paths in the last committed snapshot. */
  private saveRootPathEnds(): void {
    const roots = this.inbound.roots!;
    const saved = copyData(this.store.load());
    const mark = <T extends AdmittedFact>(fact: T): T => {
      const end =
        !fact.issuerPathEnded && fact.issuerAnswer && roots.endReason(fact.issuerAnswer, true);
      return end ? { ...fact, issuerPathEnded: true, issuerPathEnd: end } : fact;
    };
    for (const [id, items] of Object.entries(saved.contextItems))
      saved.contextItems[id] = items.map(mark);
    for (const [id, fact] of Object.entries(saved.precedenceHolds))
      saved.precedenceHolds[id] = mark(fact);
    const mandates = saved.rootEvidence?.mandates;
    if (mandates)
      for (const [id, mandate] of Object.entries(mandates))
        if (!mandate.ended && mandatePaths(mandate).some((path) => roots.endReason(path, true)))
          mandates[id] = { ...mandate, ended: true };
    this.saveSnapshot(saved);
    if (this.hasRecordMirror) this.savedState = saved;
    roots.savedEnds();
  }

  /** Include path ends in the step's own checkpoint. */
  private checkpointRootPaths(state: RuntimeState, staged?: GateMemory) {
    const memory = this.inbound.checkpointIssuerChanges(staged);
    const mandates = state.rootEvidence?.mandates;
    if (mandates) {
      const saved = { ...mandates };
      for (const [id, mandate] of Object.entries(mandates)) {
        if (!state.conversations[id]) delete saved[id];
        else if (
          !mandate.ended &&
          mandatePaths(mandate).some((path) => this.inbound.roots!.ended(path))
        )
          saved[id] = { ...mandate, ended: true };
      }
      state.rootEvidence = { ...state.rootEvidence, mandates: saved };
    }
    return memory;
  }

  /** The ledger is the first write. Keep presentation callbacks outside the commit and
   * leave a failed checkpoint for the ledger's normal uncommitted-suffix recovery. */
  private commitInbound(
    state: RuntimeState,
    decide?: () => void,
    publish?: () => void,
    memory?: GateMemory,
  ) {
    this.assertOpen();
    const trace = this.writtenTogether ?? [];
    this.writtenTogether = trace;
    try {
      decide?.();
      this.recordRateRefusals();
      this.saveState(undefined, state, memory);
    } catch (error) {
      // Admission cleared the staged windows before dispatch. Handler writes are already
      // live, so their records must stay with them for the next checkpoint.
      if (!this.inboundWindows) throw error;
      this.inboundWindows = undefined;
      const head = this.state.ledgerAuditHead;
      if (this.ledger.recoverUncommittedSuffix) {
        const current = this.ledger.head();
        this.ledgerAuditTrusted =
          !!head &&
          current.seq === head.seq &&
          current.hash === head.hash &&
          !this.ledger.hasIncompleteTail;
      } else if (head) this.takeBack(head);
      this.inboundCheckpointPending = false;
      throw error;
    } finally {
      this.writtenTogether = undefined;
    }
    this.state = state;
    this.inboundWindows = undefined;
    this.seenByWireDigest.clear();
    for (const [id, seen] of Object.entries(state.seen))
      if (seen.wireDigest) this.seenByWireDigest.set(seen.wireDigest, id);
    publish?.();
    for (const present of trace) present();
    this.flushContinuity();
  }

  private senderReviewDigest(requestId: string, sender: Answer, expiresAt: string, wire: unknown) {
    return digestOf({
      requestId,
      principal: this.trust.data.owner,
      question: sender.question,
      expiresAt,
      change: sender.result.change,
      wire: digestOf(wire),
    });
  }

  private holdRootReview(
    { question, result }: Answer,
    msg: AnyMessage,
    wire: WireMessage,
    meta: ReceiveMetadata,
    claim?: { id?: string; claimType: string; subject?: Iri },
  ) {
    const { party, kid, purpose, identifier, actions, claimTypes } = question;
    const { change } = result;
    const requestId = derivedUrn("trust-request", { message: digestOf(msg), kid, party, purpose });
    const expiresAt =
      result.expires && instantBefore(result.expires, msg.expiresAt)
        ? result.expires
        : msg.expiresAt;
    const holds = { ...this.state.trustHolds };
    for (const [id, hold] of Object.entries(holds))
      if (!instantBefore(this.now(), hold.expiresAt)) delete holds[id];
    if (!holds[requestId] && Object.keys(holds).length >= this.limits.maxOpenConversations)
      this.reject("bounds-exceeded", "too many pending trust decisions");
    const text = change
      ? `The key of known party ${change.identifier} changed. Nothing signed explains it. Previously verified: ${change.known.map((k) => `${k.kid} at ${k.lastVerified}`).join(", ")}. New fingerprint: ${change.found}.`
      : claim
        ? `No accepted route covers issuer ${identifier}.`
        : `No accepted route covers this sender. Verified fingerprint: ${kid}.`;
    const prompt = claim
      ? `${text} The sender names ${identifier} as issuer of claim ${claim.id ?? digestOf(claim)} (${claim.claimType})${claim.subject ? ` about ${claim.subject}` : ""} for ${purpose}. May this statement be relied on for this action only?`
      : `${text} The sender says it acts for ${party} for ${purpose}, actions ${actions.join(", ")}, claims ${claimTypes.join(", ") || "none"}. A yes accepts whoever controls ${identifier} for this scope until ${expiresAt}. An unexplained key change will be asked about again.`;
    const trace = rootTrace(result);
    holds[requestId] = {
      digest:
        change && !claim
          ? this.senderReviewDigest(requestId, { question, result }, expiresAt, wire)
          : digestOf({ requestId, principal: this.trust.data.owner, question, expiresAt }),
      question: prompt,
      resolution: trace.resolution,
      message: copyData(msg),
      wire: copyData(wire),
      binding: meta.binding ?? "unknown",
      kid,
      party,
      purpose,
      expiresAt,
    };
    this.inbound.verdictEvent("source", "ask-principal", text, {
      reason: "source-unknown",
      ...trace,
    });
    this.commitInbound({ ...this.state, trustHolds: holds }, () =>
      this.inbound.decisionEvent(
        "ask-principal",
        "The message is held outside the core.",
        "source-unknown",
        undefined,
        undefined,
        undefined,
        prompt,
      ),
    );
    this.inbound.emit({
      part: "principal",
      kind: "ask-principal",
      reason: "source-unknown",
      caption: text,
      chat: { who: "agent", text: prompt },
    });
    return this.result("pending-approval", { reason: "source-unknown", outbound: [] });
  }

  private rememberInbound(msg: AnyMessage, wire: unknown, recordedAt: string) {
    if (
      wire &&
      typeof wire === "object" &&
      ((wire as WireMessage).format === "awp-jws-compact/0.1" || isMessagePacket(wire))
    )
      this.state.recordMessages[msg.id] = {
        direction: "in",
        conversation: msg.conversation,
        digest: digestOf(msg),
        jws: isMessagePacket(wire) ? encodeMessageProof(wire) : (wire as { jws: string }).jws,
        credentialsAdmitted: false,
        recordedAt,
        envelopeDigest: isMessagePacket(wire)
          ? digestBytes(wire.jsonld)
          : digestBytes((wire as { jws: string }).jws),
      };
    this.retainedMessageViews.set(msg.id, msg);
  }

  /** Keep the pin of the sender approval being retried, and use up that approval. */
  private commitTrustRetry(at: string): void {
    const retry = this.trustRetry;
    if (!retry) return;
    const { kid, party, purpose, expiresAt } = retry.pin;
    // No pin may be used that the record does not show.
    this.record({
      type: "trust-pinned",
      requestId: retry.requestId,
      kid,
      party,
      purpose,
      expiresAt,
      at,
    });
    this.state.usedApprovals[retry.approvalId] = true;
    delete this.state.trustHolds[retry.requestId];
    this.state.trustPins.push(retry.pin);
  }

  private recordPeerContent(content: readonly PeerContent[]): void {
    for (const entry of content) this.inbound.admitPeerContent(entry);
  }

  private holdWithRelease(content: readonly PeerContent[], error: unknown): void {
    if (error instanceof MessageReleaseError && error.result.pendingApproval)
      this.holdPeerContent(content, error.result.pendingApproval.actionDigest);
  }

  /** Keep an admitted message's relay scopes with the approval its answer waits for. */
  private holdPeerContent(content: readonly PeerContent[], digest: string): void {
    const pending = this.state.pending[digest];
    if (!pending || !content.length) return;
    const held = pending.continuation as unknown as Continuation;
    // Approving a refusal or a question does not accept the message it answers.
    if (
      held.type === "release-message" &&
      ["refuse", "unsupported", "indeterminate", "challenge"].includes(held.message.kind)
    )
      return;
    this.setDomain(
      `_peerContent:${digest}`,
      copyData(content) as unknown as Json,
      pending.conversation,
    );
  }

  private configurationFloor(msg: AnyMessage): string | undefined {
    const conv = this.state.conversations[msg.conversation];
    // The intended peer may answer an opening it could not join with a closing notice.
    if (
      conv &&
      conv.peer.actor === msg.from.actor &&
      this.isUnsupportedClosingNotice(msg) &&
      !conv.history.some((h) => h.direction === "in")
    )
      return undefined;
    return conv?.configuration;
  }

  private configurationMemorySlot(
    party: Iri,
    at: string,
    admission?: Admission,
  ): Omit<ConfigurationMemoryEviction, "at"> | undefined {
    const memory = this.state.strongestConfigurations ?? {};
    if (Object.hasOwn(memory, party) || Object.keys(memory).length < this.limits.maxSeenMessages)
      return undefined;

    let oldestTime = Date.parse(at) - this.replayWindowMs;
    let oldest: Omit<ConfigurationMemoryEviction, "at"> | undefined;
    for (const [candidate, { configuration, lastSeenAt }] of Object.entries(memory)) {
      if (!lastSeenAt) continue;
      const time = Date.parse(lastSeenAt);
      if (time < oldestTime) {
        oldestTime = time;
        oldest = {
          party: candidate,
          ...(configuration === UNKNOWN_EVICTED_CONFIGURATION ? {} : { configuration }),
          lastSeenAt,
        };
      }
    }
    if (oldest) return oldest;

    this.refuseConfigurationMemorySlot(at, "sender configuration memory is full", admission);
  }

  private refuseConfigurationMemorySlot(at: string, detail: string, admission?: Admission): never {
    if (this.keepsRecordByPolicy()) admission?.failCapacity(detail);
    admission?.refuse("capacity", detail);
    this.record({ type: "rejection", reason: "capacity", detail, at });
    throw new RejectError("capacity", detail);
  }

  private restoreConfigurationEvictions(): string | undefined {
    const memory = this.state.strongestConfigurations ?? {};
    const seedTimes: number[] = [];
    const now = this.now();
    const cutoff = Date.parse(now) - this.replayWindowMs;
    let warning: string | undefined;
    const restore = (eviction: ConfigurationMemoryEviction) => {
      if (!this.state.configurationEvictionTimes) {
        const time = Date.parse(eviction.at);
        if (time > cutoff) seedTimes.push(time);
      }
      if (!Object.hasOwn(memory, eviction.party)) this.addConfigurationEviction(eviction);
    };
    const readEviction = (row: LedgerEntry): ConfigurationMemoryEviction | undefined => {
      if (row?.record?.type !== "configuration-memory-evicted") return undefined;
      const { party, configuration, lastSeenAt, at } = row.record;
      if (typeof party !== "string" || !isIri(party)) return undefined;
      return {
        party,
        ...(typeof configuration === "string" &&
        isIri(configuration) &&
        configuration !== UNKNOWN_EVICTED_CONFIGURATION
          ? { configuration }
          : {}),
        lastSeenAt: typeof lastSeenAt === "string" && isIsoInstant(lastSeenAt) ? lastSeenAt : now,
        at: typeof at === "string" && isIsoInstant(at) ? at : now,
      };
    };
    const saved = this.state.configurationEvictions;
    if (saved) {
      for (const eviction of saved) restore(eviction);
    } else {
      // Only legacy snapshots need the ledger. Respect the saved checkpoint if the writer ran ahead.
      const head = this.state.ledgerAuditHead ?? this.trustedAuditHead();
      if (head?.seq !== LEDGER_GENESIS.seq) {
        const entries = this.auditEntries();
        const prefix = head ? entries.filter(({ seq }) => seq <= head.seq) : entries;
        const check = verifyLedgerAtHead(prefix, head);
        if (!check.ok) warning = check.problem ?? "ledger verification failed";
        // Rows before a failure are not authenticated by the head, so none of them count as verified.
        const verified = check.ok ? prefix : [];
        for (const row of verified) {
          const eviction = readEviction(row);
          if (eviction) restore(eviction);
        }
        if (!check.ok) {
          const evictions = this.configurationEvictions;
          const retained = [...evictions.values()];
          for (const row of prefix.slice(verified.length)) {
            if (evictions.size >= this.limits.maxSeenMessages) break;
            const eviction = readEviction(row);
            if (!eviction) continue;
            const { party, lastSeenAt, at } = eviction;
            if (!Object.hasOwn(memory, party) && !evictions.has(party))
              evictions.set(party, { party, lastSeenAt, at });
          }
          // Put uncertain floors first so future evictions also discard them before verified ones.
          for (const eviction of retained) this.addConfigurationEviction(eviction);
        }
      }
    }
    this.state.configurationEvictions = [...this.configurationEvictions.values()];
    if (
      !this.state.configurationEvictionTimes &&
      (warning || (seedTimes.length && this.configurationEvictionCap > 0))
    )
      this.state.configurationEvictionTimes = seedTimes
        .sort((a, b) => a - b)
        .slice(Math.max(0, seedTimes.length - this.configurationEvictionCap));
    return warning;
  }

  private warnConfigurationEvictionSeed(detail: string): void {
    const type = "configuration-eviction-seed-warning";
    if (!this.ledger.requiresTrustedCheckpoint || this.ledgerAuditTrusted) {
      this.record({ type, detail, at: this.now() });
    } else {
      const caption = `Configuration eviction seeding could not verify the ledger: ${detail}.`;
      if (this.presentationSink)
        this.presentationSink.emit({ part: "record", kind: "record", reason: type, caption });
      else console.warn(caption);
    }
  }

  private addConfigurationEviction(
    eviction: ConfigurationMemoryEviction,
    evictions = this.configurationEvictions,
  ): void {
    evictions.delete(eviction.party);
    evictions.set(eviction.party, eviction);
    if (evictions.size > this.limits.maxSeenMessages) {
      const oldest = evictions.keys().next();
      if (!oldest.done) evictions.delete(oldest.value);
    }
  }

  private rememberConfiguration(
    party: Iri,
    configuration: string,
    approvedUnknownFloor = false,
    state = this.state,
    evictions = this.configurationEvictions,
    record: (row: LedgerEntry["record"]) => void = (row) => this.record(row),
  ): void {
    if (
      !this.options.accepted.includes(configuration) ||
      configuration === UNKNOWN_EVICTED_CONFIGURATION
    )
      return;
    const at = this.now();
    const previous = this.rememberedConfiguration(party);
    if (previous === UNKNOWN_EVICTED_CONFIGURATION && !approvedUnknownFloor) {
      // A represented party's unknown floor can only be resolved by approval of that floor.
      const memory = state.strongestConfigurations;
      if (memory?.[party]) memory[party] = { ...memory[party], lastSeenAt: at };
      return;
    }
    const eviction = this.configurationMemorySlot(party, at);
    state.strongestConfigurations ??= {};
    const memory = state.strongestConfigurations;
    // Claim the slot only once the new party has passed the authority check.
    if (eviction) {
      const times = this.configurationEvictionsInWindow(at);
      if (times.length >= this.configurationEvictionCap)
        this.refuseConfigurationMemorySlot(
          at,
          "sender configuration eviction limit reached",
          this.admission,
        );
      record({ type: "configuration-memory-evicted", ...eviction, at });
      times.push(Date.parse(at));
      state.configurationEvictionTimes = times;
      if (times.length === this.configurationEvictionAlertThreshold)
        record({ type: "configuration-eviction-burst", count: times.length, at });
    }
    const returned = evictions.delete(party);
    if (eviction) {
      delete memory[eviction.party];
      this.addConfigurationEviction({ ...eviction, at }, evictions);
    }
    if (returned || eviction) state.configurationEvictions = [...evictions.values()];
    memory[party] = {
      configuration:
        previous &&
        previous !== UNKNOWN_EVICTED_CONFIGURATION &&
        !configurationAtLeast(configuration, previous)
          ? previous
          : configuration,
      lastSeenAt: at,
    };
  }

  private configurationEvictionsInWindow(at: string): number[] {
    return withinWindow(
      this.state.configurationEvictionTimes ?? [],
      Date.parse(at),
      this.replayWindowMs,
    );
  }

  private rememberedConfiguration(party: Iri): string | undefined {
    const evicted = this.configurationEvictions.get(party);
    return (
      this.state.strongestConfigurations?.[party]?.configuration ??
      (evicted && (evicted.configuration ?? UNKNOWN_EVICTED_CONFIGURATION))
    );
  }

  private representedPartyForCapacity(
    msg: AnyMessage,
    conv: ConversationState | undefined,
  ): Iri | undefined {
    const party = msg.from.onBehalfOf;
    if (!party || this.rememberedConfiguration(party) === UNKNOWN_EVICTED_CONFIGURATION)
      return undefined;
    const operation =
      msg.kind === "accept"
        ? conv?.operation
        : msg.kind === "propose" || msg.kind === "invoke"
          ? msg.body.operation
          : undefined;
    const handler = operation && this.handlers.get(operationKey(operation));
    if (
      !handler?.requiresRepresentation ||
      (msg.kind === "invoke" && !handler.onInvoke) ||
      (msg.kind === "propose" &&
        (!handler.onProposal || handler.description.pattern !== "negotiate"))
    )
      return undefined;
    // A representation can only establish the claimed party. Test its slot without claiming it
    // or using its floor for the approval. The authority check still verifies the representation.
    return party;
  }

  private async checkInboundConfiguration(
    msg: AnyMessage,
    messageDigest: string,
    wire: WireMessage,
    sender: Extract<IntegrityResult, { ok: true }>["signedBy"],
    ingress: ConfigurationIngress,
    decision?: ConfigurationDecision,
  ): Promise<StepResult | undefined> {
    if (
      !sender ||
      !this.options.accepted.includes(msg.configuration) ||
      this.isUnsupportedClosingNotice(msg)
    )
      return undefined;
    const at = this.now();
    const { party, subject } = sender;
    const previous = party
      ? (this.rememberedConfiguration(party) ?? decision?.previous)
      : undefined;
    const refused = this.state.configurationRefusals?.[messageDigest];
    if (ingress.gate.roots && refused && instantBefore(at, refused))
      this.reject("unsupported-configuration", "The offered configuration was refused.");
    if (decision?.approve === false || (refused && instantBefore(at, refused))) {
      decision?.consume?.();
      if (this.keepsRecordByPolicy() && decision?.approve === false) {
        ingress.gate.discardRepeatedChecks();
        ingress.admission.refuse("approval-denied");
      }
      this.state.configurationRefusals ??= {};
      this.state.configurationRefusals[messageDigest] = msg.expiresAt;
      return this.refuseConfigurationStepDown(msg, ingress, party, previous);
    }
    const conv = this.state.conversations[msg.conversation];
    const opening =
      !conv || (conv.peer.actor === subject && !conv.history.some((h) => h.direction === "in"));
    const floor = opening
      ? (previous ??
        (!party
          ? this.acceptedConfigurationList().find(
              (id) =>
                configurationAtLeast(id, msg.configuration) &&
                !configurationAtLeast(msg.configuration, id),
            )
          : undefined))
      : undefined;
    const needsApproval = floor !== undefined && !configurationAtLeast(msg.configuration, floor);
    if (ingress.gate.roots && needsApproval)
      this.reject(
        "unsupported-configuration",
        "Trust roots cannot approve a weaker configuration.",
      );
    const capacityParty =
      party ??
      (!ingress.settlement && (needsApproval || decision)
        ? this.representedPartyForCapacity(msg, conv)
        : undefined);
    const eviction =
      capacityParty && this.configurationMemorySlot(capacityParty, at, ingress.admission);
    if (eviction && this.configurationEvictionsInWindow(at).length >= this.configurationEvictionCap)
      this.refuseConfigurationMemorySlot(
        at,
        "sender configuration eviction limit reached",
        ingress.admission,
      );
    decision?.consume?.();
    if (needsApproval) {
      const evicted = !!party && this.configurationEvictions.has(party);
      return this.checkConfigurationStepDown(
        msg,
        messageDigest,
        wire,
        ingress,
        sender,
        floor,
        previous,
        evicted,
        decision,
      );
    }
    return undefined;
  }

  private async checkConfigurationStepDown(
    msg: AnyMessage,
    messageDigest: string,
    wire: WireMessage,
    ingress: ConfigurationIngress,
    sender: { party?: Iri; subject: Iri },
    floor: string,
    previous: string | undefined,
    evicted: boolean,
    decision?: ConfigurationDecision,
  ): Promise<StepResult | undefined> {
    const at = this.now();
    this.state.configurationHolds ??= {};
    this.state.configurationRefusals ??= {};
    const holds = this.state.configurationHolds;
    const refusals = this.state.configurationRefusals;
    for (const [digest, hold] of Object.entries(holds)) {
      if (instantBefore(at, hold.expiresAt)) continue;
      this.dropQuestions("expired", hold.intent.conversation, true, digest);
      this.dropConfigurationHold(digest, "expired");
    }
    for (const [digest, expiresAt] of Object.entries(refusals))
      if (!instantBefore(at, expiresAt)) delete refusals[digest];

    const { gate, meta } = ingress;
    const identity = sender.party ?? sender.subject;
    const intent = gate.configurationDecision(msg, messageDigest, identity, floor, previous);
    const digest = actionDigest(intent);
    const allowed =
      !this.stopped &&
      instantBefore(at, msg.expiresAt) &&
      this.mandateDecision(intent, at, new Map()).outcome === "approval-required";
    if (!allowed) return this.refuseConfigurationStepDown(msg, ingress, sender.party, previous);
    if (decision?.digest === digest && decision.approve) {
      ingress.admission.approvedUnknownConfigurationFloor =
        previous === UNKNOWN_EVICTED_CONFIGURATION;
      return undefined;
    }
    const prior = Object.values(holds).find((hold) => hold.messageId === msg.id);
    if (prior && prior.intent.parameters.message !== messageDigest)
      this.reject("replay-conflict", "held message id reused with different content");
    if (!holds[digest]) {
      if (
        Object.keys(holds).length >= this.limits.maxOpenConversations ||
        Object.keys(holds).length + Object.keys(refusals).length >= this.limits.maxSeenMessages
      )
        return this.refuseConfigurationStepDown(msg, ingress, sender.party, previous);
      const hold: ConfigurationHold = {
        intent,
        messageId: msg.id,
        wire: copyData(wire),
        ...(meta.binding ? { binding: meta.binding } : {}),
        ...(meta.admissionReceipt ? { admissionReceipt: meta.admissionReceipt } : {}),
        ...(ingress.settlement ? { settlement: true } : {}),
        ...(ingress.settlementReplay ? { settlementReplay: ingress.settlementReplay } : {}),
        expiresAt: msg.expiresAt,
      };
      if (msg.kind === "accept" && this.ownOffer(msg)) {
        this.rememberInbound(msg, wire, at);
        holds[digest] = { ...hold, createdAt: at };
      } else holds[digest] = hold;
      gate.askConfigurationDecision(intent, digest);
      const prompt = this.approvalQuestions.get(digest);
      this.approvalQuestions.delete(digest);
      if (prompt) holds[digest] = { ...holds[digest]!, prompt };
      this.record({
        type: "configuration-approval-requested",
        ...(this.keepsRecordByPolicy() ? { ...this.decided?.about, verdict: "ask-principal" } : {}),
        actionDigest: digest,
        conversation: msg.conversation,
        party: identity,
        ...(previous ? { previous } : { stronger: floor }),
        ...(evicted ? { evicted: true } : {}),
        offered: msg.configuration,
        at: this.now(),
      });
    } else this.record({ type: "duplicate", message: msg.id, interrupted: false, at });
    this.persist();
    return this.result("pending-approval", {
      conversation: msg.conversation,
      reason: "approval-required",
      pendingApproval: { actionDigest: digest, intent: copyData(intent) },
      outbound: [],
    });
  }

  private refuseConfigurationStepDown(
    msg: AnyMessage,
    ingress: ConfigurationIngress,
    party?: Iri,
    previous?: string,
  ): Promise<StepResult> {
    if (!ingress.settlement)
      return this.refuseConfiguration(msg, party, msg.configuration, previous, ingress.replay);
    const reason = "unsupported-configuration";
    ingress.admission.refuse(
      reason,
      "The offered configuration is outside the receiver’s acceptance policy.",
    );
    this.persist();
    return Promise.resolve(this.result("rejected", { reason, outbound: [] }));
  }

  private async refuseConfiguration(
    msg: AnyMessage,
    party?: Iri,
    refusedConfiguration?: string,
    refusalFloor?: string,
    replay?: ConfigurationIngress["replay"],
  ): Promise<StepResult> {
    const reason = "unsupported-configuration";
    this.admission?.refuse(
      reason,
      "The offered configuration is outside the receiver’s acceptance policy.",
    );
    const configuration =
      this.options.accepted.includes(msg.configuration) &&
      this.canReplyWithConfiguration(msg.configuration)
        ? msg.configuration
        : this.acceptedConfigurationList().find((id) => this.canReplyWithConfiguration(id));
    const outbound: OutboundMessage[] = [];
    const actor = msg.from.actor;
    const conv = this.state.conversations[msg.conversation];
    const opening = opensConversation(msg);
    if (
      !this.stopped &&
      configuration &&
      actor &&
      (conv
        ? conv.peer.actor === actor &&
          !isTerminal(conv.phase) &&
          !["unsupported", "refuse", "indeterminate"].includes(msg.kind)
        : opening)
    ) {
      if (!conv) {
        this.guardCapacity();
        this.saveConversation(
          openConversation({
            id: msg.conversation,
            role: "responder",
            peer: { actor, ...(party ? { party } : {}) },
            at: this.now(),
          }),
        );
      }
      outbound.push(
        await this.emit(
          msg.conversation,
          "unsupported",
          { ref: this.registerIdentifier(msg.id), reason },
          {
            configuration,
            inReplyTo: msg.id,
            force: true,
            refusalOperation: interactionOperation(msg),
            refusedConfiguration,
            refusalFloor,
          },
        ),
      );
    }
    // Save the answer with the refusal. One that the principal did not make and that went
    // unanswered leaves no entry, so the message can still be tried again.
    if (replay && (outbound.length || this.state.configurationRefusals?.[replay.digest])) {
      const key = this.replayKeys(msg, !!replay.senderKid).refused;
      if (replay.wireDigest) this.seenByWireDigest.set(replay.wireDigest, key);
      this.state.seen[key] = {
        ...replay,
        disposition: "rejected",
        responses: outbound.map(({ id }) => id),
      };
    }
    this.persist();
    return this.result("rejected", { reason, outbound });
  }

  private acceptedConfigurationList(operation?: OperationRef): string[] {
    const handler = operation && this.handlers.get(operationKey(operation));
    if (operation && !handler) return [];
    return CONFIGURATION_PREFERENCE.filter(
      (id) =>
        this.options.accepted.includes(id) &&
        alternativeInstalled(this.options.gates ?? {}, id) &&
        (handler?.description.access !== "represented" ||
          configurationById(id)?.requesterAuthentication === "selected"),
    );
  }

  private canReplyWithConfiguration(id: string): boolean {
    const suite = configurationById(id)?.integrity;
    return (
      suite?.status === "selected" &&
      this.keysByAlg.has(suite.alg) &&
      alternativeInstalled(this.options.gates ?? {}, id)
    );
  }

  private acknowledgesAcceptance(
    message: AnyMessage,
    conv: ConversationState,
    acceptance: Iri,
  ): boolean {
    const agreement = conv.agreement && this.state.agreements[conv.agreement];
    if (this.commitments02(conv.id) && agreement)
      return message.kind === "receipt" && this.isAcceptanceReceipt(agreement, message);
    // What we knew of the peer when we opened can differ from the side it took in the agreement.
    const principals = [
      conv.peer.party,
      ...(agreement ? [this.agreementPeerParty(agreement)] : []),
    ];
    const named = message.from.onBehalfOf;
    return (
      conv.agreement !== undefined &&
      conv.peer.actor !== undefined &&
      message.from.actor === conv.peer.actor &&
      (principals.includes(named) || principals.every((party) => !party)) &&
      (message.inReplyTo === acceptance ||
        ("ref" in message.body &&
          (message.body.ref === acceptance || message.body.ref === conv.agreement)) ||
        ((message.kind === "invoke" || message.kind === "deliver") &&
          message.body.basis.kind === "agreement" &&
          message.body.basis.agreement === (conv.agreementDigest ?? conv.agreement)))
    );
  }

  private async dispatch(
    msg: AnyMessage,
    sender: Extract<IntegrityResult, { ok: true }>["signedBy"],
    earlierAcceptance = false,
  ): Promise<{
    disposition: Disposition;
    outbound: OutboundMessage[];
    reason?: string;
    detail?: string;
    pending?: { actionDigest: string; intent: ActionIntent };
  }> {
    if (msg.kind === "invoke" && msg.body.operation.id === NAMED_APPROVAL_OPERATION.id) {
      this.receiveNamedApproval(msg, sender?.subject);
      return { disposition: "accepted", outbound: [] };
    }
    const opening = opensConversation(msg);
    const peerNotice =
      msg.kind === "refuse" ||
      msg.kind === "challenge" ||
      msg.kind === "unsupported" ||
      msg.kind === "indeterminate";
    let conv = this.state.conversations[msg.conversation];
    const withdrawal = msg.kind === "refuse" && msg.body.termsDigest !== undefined;
    let created = false;

    if (
      !this.options.accepted.includes(msg.configuration) &&
      !this.isUnsupportedClosingNotice(msg)
    ) {
      const reason = "unsupported-configuration";
      if (!conv && opening && msg.from.actor && this.acceptedAnyway(msg)) {
        this.admission?.refuse(reason, "configuration not accepted");
        const created = this.createResponder(msg);
        const out = await this.emit(
          created.id,
          "unsupported",
          { ref: msg.id, reason, detail: "see implementation description" },
          {
            inReplyTo: msg.id,
            configuration: this.pickReplyConfiguration(msg),
            force: true,
            refusalOperation: interactionOperation(msg),
          },
        );
        return { disposition: "accepted", outbound: [out], reason };
      }
      this.reject(reason, `${msg.profile} / ${msg.configuration} not accepted`);
    }

    if (conv) {
      if (conv.peer.actor && msg.from.actor !== conv.peer.actor) {
        this.reject(
          "protocol-violation",
          "message from a different actor than the conversation peer",
        );
      }
      if (
        withdrawal &&
        !conv.agreement &&
        conv.peer.party &&
        msg.from.onBehalfOf !== conv.peer.party
      )
        this.reject("protocol-violation", "withdrawal from a different party than the offeror");
      if (!conv.peer.actor && msg.from.actor) {
        this.reject("protocol-violation", "conversation peer is anonymous");
      }
      if (
        !isTerminal(conv.phase) &&
        Date.parse(this.now()) - Date.parse(conv.openedAt) > this.limits.conversationTtlMs &&
        !this.finalAnswer(msg)
      ) {
        if (withdrawal && !conv.agreement)
          this.reject("protocol-violation", "a withdrawal cannot close an expired offer", {
            conversation: conv.id,
          });
        if (!withdrawal) {
          if (peerNotice)
            this.reject("conversation-closed", "conversation is expired", {
              conversation: conv.id,
            });
          conv = this.apply(conv, { type: "expire", at: this.now() });
        }
      }
    } else {
      if (!opening) this.reject("protocol-violation", `no conversation for ${msg.kind}`);
      conv = this.createResponder(msg);
      created = true;
    }

    const agreement = conv.agreement ? this.state.agreements[conv.agreement] : undefined;
    const answer = this.finalAnswer(msg, false);
    if (answer && msg.kind === "receipt") return this.onReceipt(conv, msg);
    if (answer && msg.kind === "refuse")
      return this.onClosed(conv, msg, answer, conv.history.length);
    if (
      this.commitments02(conv.id) &&
      agreement &&
      (msg.kind === "indeterminate" || msg.kind === "challenge") &&
      msg.body.ref === agreement.acceptance &&
      (msg.from.onBehalfOf === agreement.offeror.onBehalfOf ||
        (msg.kind === "challenge" &&
          msg.from.actor === agreement.offeror.actor &&
          agreement.offeror.onBehalfOf !== undefined &&
          !this.offeredByUs(agreement)))
    ) {
      const refusal = await this.admitToCore(conv, msg, false);
      return refusal ?? { disposition: "accepted", outbound: [] };
    }
    if (
      this.commitments02(conv.id) &&
      conv.agreement &&
      ((msg.kind === "refuse" && !withdrawal) || msg.kind === "receipt")
    ) {
      const state = this.currentAgreement(conv.agreement, conv.id);
      if (
        msg.kind === "refuse" &&
        conv.history.some(
          (h) => h.kind === "accept" && h.direction === "out" && h.id === msg.body.ref,
        )
      ) {
        if (
          !agreement ||
          msg.from.onBehalfOf !== agreement.offeror.onBehalfOf ||
          conv.peerAcknowledgedAgreement === agreement.id
        )
          this.reject(
            "protocol-violation",
            "The acceptance already has an answer or the refusal is not from its offeror.",
          );
        this.reject(
          "protocol-violation",
          "The refusal does not identify an unanswered acceptance.",
        );
      }
      if (
        msg.kind === "receipt" &&
        msg.body.activity === conv.agreement &&
        state?.status === "void"
      )
        this.reject("protocol-violation", "The acceptance was refused.");
    }
    const sentAcceptIndex = conv.agreement
      ? conv.history.findLastIndex(
          ({ kind, direction }) => kind === "accept" && direction === "out",
        )
      : -1;
    const sentAccept = conv.history[sentAcceptIndex];
    const conversation = conv;
    // A withdrawal of a new open offer leaves the agreement as it is.
    const fromAgreement =
      withdrawal && (!agreement || this.isPeersAgreedOffer(agreement, msg.body.ref));
    const acknowledged =
      fromAgreement &&
      conv.agreement &&
      (conv.peerAcknowledgedAgreement === conv.agreement ||
        (sentAccept &&
          conv.history.slice(sentAcceptIndex + 1).some(({ id, direction }) => {
            const reply = direction === "in" ? this.retainedMessageViews.get(id) : undefined;
            return (
              reply !== undefined && this.acknowledgesAcceptance(reply, conversation, sentAccept.id)
            );
          })));
    if (acknowledged)
      this.reject("protocol-violation", "the offeror already acknowledged the acceptance", {
        conversation: conv.id,
      });
    const crossing =
      fromAgreement &&
      agreement?.offeror.actor === msg.from.actor &&
      agreement?.acceptor.actor === this.identity.actor
        ? agreement
        : undefined;
    // An acceptance with only the offeror's credential proof can leave a provisional
    // conversation without an installed agreement. The withdrawal still closes it.
    const retainedAccept =
      sentAccept && !agreement ? this.retainedMessageViews.get(sentAccept.id) : undefined;
    const withdrawalAgreement =
      crossing ??
      (retainedAccept?.kind === "accept" && retainedAccept.body.agreement === conv.agreement
        ? { offer: retainedAccept.body.proposal, termsDigest: retainedAccept.body.termsDigest }
        : undefined);
    if (
      withdrawal &&
      this.offerLapsed(
        msg.body.ref,
        crossing?.offer === msg.body.ref ? crossing.terms : undefined,
      ) &&
      (crossing?.crossingEligible !== true ||
        crossing.offer !== msg.body.ref ||
        crossing.termsDigest !== msg.body.termsDigest)
    )
      this.reject("protocol-violation", "a withdrawal cannot name an offer past its time", {
        conversation: conv.id,
      });
    if (
      this.commitments02(conv.id) &&
      conv.agreement &&
      (msg.kind === "invoke" || msg.kind === "deliver")
    ) {
      const blocked = this.messageAgreementRefusal(msg);
      if (blocked?.reason === "purpose-not-permitted") {
        this.admission?.failAgreementTerms(blocked.reason, blocked.detail);
        this.reject(blocked.reason, blocked.detail, { conversation: conv.id });
      }
      if (blocked)
        this.reject(blocked.reason === "expired" ? "expired" : "no-agreement", blocked.detail);
    }
    // A held acceptance has an arrival row but no agreement. On retry replace that row.
    if (msg.kind === "accept" && conv.history.at(-1)?.id === msg.id) {
      conv = { ...conv, history: conv.history.slice(0, -1), messageCount: conv.messageCount - 1 };
    }
    const next = transition(
      conv,
      {
        type: "message",
        direction: "in",
        withdrawalAgreement,
        message: copyData(msg!),
        at: this.now(),
        agreementByDigest: this.commitments02(conv.id),
        agreementDelivery: conv.operation
          ? this.handlers.get(operationKey(conv.operation))?.agreementDelivery
          : undefined,
      },
      this.limits,
    );
    if (!next.ok) {
      if (created && msg.from.actor) {
        // An authenticated opening message we cannot act on gets one explicit refusal.
        this.admission?.refuse(next.reason, next.detail);
        this.record({
          type: "refusal",
          conversation: conv.id,
          kind: "refuse",
          reason: next.reason,
          detail: next.detail,
          ref: msg.id,
          at: this.now(),
        });
        const out = await this.emit(
          conv.id,
          "refuse",
          { ref: msg.id, reason: next.reason, detail: next.detail },
          { inReplyTo: msg.id, force: true },
        );
        this.closeLocally(conv.id, "refused", next.reason);
        return {
          disposition: "accepted" as const,
          outbound: [out],
          reason: next.reason,
          detail: next.detail,
        };
      }
      this.reject(next.reason, next.detail, { conversation: conv.id });
    }
    const nextState =
      sentAccept &&
      !(this.commitments02(conv.id) && msg.kind === "receipt") &&
      this.acknowledgesAcceptance(msg, conv, sentAccept.id)
        ? { ...next.state, peerAcknowledgedAgreement: conv.agreement }
        : next.state;
    if (
      msg.kind === "indeterminate" &&
      msg.body.reason === "missing-context" &&
      this.commitments02(conv.id) &&
      conv.agreement &&
      conv.history.some(
        (h) =>
          h.direction === "out" &&
          h.id === msg.body.ref &&
          ["invoke", "deliver", "challenge", "receipt"].includes(h.kind),
      )
    ) {
      const refusal = await this.admitToCore(conv, msg, false);
      return refusal ?? { disposition: "accepted", outbound: [] };
    }
    if (peerNotice) return this.onClosed(nextState, msg, crossing);
    // The gate sees the candidate history, including this message. Only admission commits it.
    conv = nextState;
    switch (msg.kind) {
      case "describe":
        return this.onDescribe(conv, msg);
      case "description":
        return this.onDescription(conv, msg);
      case "accept": {
        const disposition = this.state.seen[msg.id]?.disposition;
        const held =
          this.commitments02(conv.id) &&
          (earlierAcceptance ||
            disposition === "pending-approval" ||
            disposition === "approval-dropped");
        return this.onAccept(conv, msg, held);
      }
      case "propose":
        return this.onPropose(conv, msg);
      case "invoke":
        return this.onInvoke(conv, msg);
      case "deliver":
        return this.onDeliver(conv, msg);
      case "receipt":
        return this.onReceipt(conv, msg);
    }
  }

  private receiveNamedApproval(msg: Message<"invoke">, requester: Iri | undefined): void {
    if (!this.options.accepted.includes(msg.configuration))
      this.reject(
        "unsupported-configuration",
        "The approval request configuration is not accepted.",
      );
    if (!requester) this.reject("unsigned-not-allowed", "An approval request must be signed.");
    if (!this.identity.party || msg.to?.party !== this.identity.party)
      this.reject("wrong-audience", "The approval request is addressed to a different principal.");
    const at = this.now();
    if (!instantBefore(at, msg.expiresAt)) this.reject("expired", "The approval request expired.");
    const input = namedApprovalInputSchema.safeParse(msg.body.input);
    if (
      !input.success ||
      msg.body.operation.version !== NAMED_APPROVAL_OPERATION.version ||
      msg.body.basis.kind !== "public" ||
      msg.body.challenge ||
      msg.body.purpose ||
      msg.inReplyTo ||
      msg.authorship ||
      msg.content?.length ||
      msg.evidence?.length
    )
      this.reject("malformed", "Invalid named approval request.");
    this.state.namedApprovalInbox ??= {};
    const inbox = this.state.namedApprovalInbox;
    for (const [id, request] of Object.entries(inbox))
      if (!instantBefore(at, request.expiresAt)) delete inbox[id];
    if (Object.keys(inbox).length >= this.limits.maxSeenMessages)
      this.reject("capacity", "The named approval inbox is full.");
    this.admission?.admitNamedApproval(msg);
    inbox[msg.id] = {
      ...input.data,
      requestId: msg.id,
      requester,
      conversation: msg.conversation,
      expiresAt: msg.expiresAt,
      configuration: msg.configuration,
    };
  }

  /** An authenticated unsupported notice can only close a conversation we opened. */
  private isUnsupportedClosingNotice(msg: AnyMessage): boolean {
    return (
      msg.kind === "unsupported" &&
      (msg.body.reason === "unsupported-configuration" ||
        msg.body.reason === "unsupported-profile") &&
      this.state.conversations[msg.conversation]?.role === "initiator"
    );
  }

  /** An unsupported opening message from a pinned actor still earns an explicit answer. */
  private acceptedAnyway(msg: AnyMessage): boolean {
    return Boolean(msg.from.actor) && this.options.accepted.length > 0;
  }

  private pickReplyConfiguration(msg: AnyMessage): string {
    const cfg = configurationById(msg.configuration);
    if (cfg && this.options.accepted.includes(msg.configuration)) return msg.configuration;
    const alg = cfg?.integrity.status === "selected" ? cfg.integrity.alg : undefined;
    return (
      this.options.accepted.find((id) => {
        const c = configurationById(id);
        return c?.integrity.status === "selected" && c.integrity.alg === alg;
      }) ??
      this.options.accepted[0] ??
      msg.configuration
    );
  }

  private createResponder(msg: AnyMessage): ConversationState {
    this.guardCapacity();
    const conv = this.responder(msg);
    this.state.conversations[conv.id] = conv;
    return conv;
  }

  private responder(msg: AnyMessage): ConversationState {
    return openConversation({
      id: msg.conversation,
      role: "responder",
      peer: {
        ...(msg.from.actor ? { actor: msg.from.actor } : {}),
        ...(msg.from.onBehalfOf ? { party: msg.from.onBehalfOf } : {}),
      },
      ...(this.options.accepted.includes(msg.configuration)
        ? { configuration: msg.configuration }
        : {}),
      at: this.now(),
    });
  }

  private async onDescribe(conv: ConversationState, msg: Message<"describe">) {
    // Fixed protocol processing is outside the core. Track it if a core hook reads it.
    const refused = await this.admitToCore(
      conv,
      msg,
      [...this.handlers.values()].some((h) => !!h.describeFor),
    );
    if (refused) return refused;
    let extensions: JsonObject | undefined;
    const evidence = this.usableCarriedEvidence(msg.evidence ?? []);
    for (const h of this.handlers.values()) {
      const ext = await h.describeFor?.(this.context(conv, msg), evidence);
      if (ext) extensions = { ...(extensions ?? {}), ...ext };
    }
    const description = this.description(extensions) as unknown as JsonObject;
    const out = await this.emit(conv.id, "description", { description }, { inReplyTo: msg.id });
    return { disposition: "accepted" as const, outbound: [out] };
  }

  /** The describe hook reads carried evidence directly, including precedence losers. */
  private trackDescribeEvidence(task: string, evidence: readonly EvidenceItem[]): void {
    const items = this.gateMemory.contexts[task];
    if (!items?.some((item) => item.kind === "precedence-hold" && item.statement)) return;
    const digests = new Set<string>();
    for (const item of evidence) {
      if (!isClaimEvidence(item)) continue;
      try {
        digests.add(digestOf(unverifiedEvidenceClaim(item)));
      } catch {
        /* This evidence does not identify a statement revision. */
      }
    }
    for (const [index, item] of items.entries()) {
      if (item.kind === "precedence-hold" && item.statement && digests.has(item.digest))
        items[index] = { ...item, exposedToCore: true };
    }
  }

  private async onDescription(conv: ConversationState, msg: Message<"description">) {
    const startPlan = this.getDomain(`_start:${conv.id}`) as unknown as StartPlan | undefined;
    const readsDescription =
      startPlan && !!this.handlers.get(operationKey(startPlan.operation))?.vetDescription;
    const refused = await this.admitToCore(conv, msg, !!readsDescription);
    if (refused) return refused;
    const peer = readPeerDescription(msg.body.description);
    const plan = this.getDomain(`_start:${conv.id}`) as unknown as StartPlan | undefined;
    if (!peer || !plan) {
      this.record({ type: "description-unusable", conversation: conv.id, at: this.now() });
      return { disposition: "accepted" as const, outbound: [] };
    }
    this.setDomain(`_peerDescription:${conv.id}`, msg.body.description, conv.id);
    const selection = selectConfiguration({
      localAccepted: this.options.accepted,
      peer,
      operation: plan.operation,
      acceptedModels: plan.models,
    });
    const selected = this.record({
      type: "configuration-selection",
      conversation: conv.id,
      ...(selection as unknown as JsonObject),
      at: this.now(),
    });
    const anonymous =
      configurationById(conv.configuration ?? "")?.requesterAuthentication === "not-applicable";
    if (!selection.ok && anonymous) {
      // An anonymous requester never signs; it simply stops.
      this.closeLocally(conv.id, "unsupported", selection.reason);
      return {
        disposition: "accepted" as const,
        outbound: [],
        reason: selection.reason,
        detail: selection.detail,
      };
    }
    if (!selection.ok) {
      const out = await this.emit(
        conv.id,
        "unsupported",
        { ref: msg.id, reason: selection.reason },
        { inReplyTo: msg.id },
      );
      return {
        disposition: "accepted" as const,
        outbound: [out],
        reason: selection.reason,
        detail: selection.detail,
      };
    }
    const vet = this.handlers
      .get(operationKey(plan.operation))
      ?.vetDescription?.(this.context(conv, msg), msg.body.description);
    if (vet) {
      this.record({
        type: "description-vetting",
        conversation: conv.id,
        reason: vet.reason,
        detail: vet.detail,
        at: this.now(),
      });
      if (anonymous) {
        this.closeLocally(conv.id, "unsupported", vet.reason);
        return {
          disposition: "accepted" as const,
          outbound: [],
          reason: vet.reason,
          detail: vet.detail,
        };
      }
      const out = await this.emit(
        conv.id,
        "unsupported",
        { ref: msg.id, reason: vet.reason },
        { inReplyTo: msg.id },
      );
      return {
        disposition: "accepted" as const,
        outbound: [out],
        reason: vet.reason,
        detail: vet.detail,
      };
    }
    if (selection.configuration !== this.mustConversation(conv.id).configuration) {
      // BL-8: the refusal is the core's own, so the trace shows its record entry, not a gate decision.
      this.options.gates?.sink?.emit({
        part: "record",
        kind: "record",
        reason: "unsupported-configuration",
        messageId: msg.id,
        ...this.linkedRecord(selected),
        caption:
          "The strongest configuration both agents accept is not the one used for discovery, so the agent refuses to go on.",
      });
      if (anonymous) {
        this.closeLocally(conv.id, "unsupported", "unsupported-configuration");
        return {
          disposition: "accepted" as const,
          outbound: [],
          reason: "unsupported-configuration",
        };
      }
      const out = await this.emit(
        conv.id,
        "unsupported",
        {
          ref: msg.id,
          reason: "unsupported-configuration",
          detail: "selected configuration differs from the discovery configuration",
        },
        { inReplyTo: msg.id },
      );
      return {
        disposition: "accepted" as const,
        outbound: [out],
        reason: "unsupported-configuration",
      };
    }
    const cont = await this.continueStart(conv.id);
    return {
      disposition: cont.pending ? ("pending-approval" as const) : ("accepted" as const),
      outbound: cont.messages,
      ...(cont.pending ? { pending: cont.pending } : {}),
    };
  }

  private async onPropose(conv: ConversationState, msg: Message<"propose">) {
    const handler = this.handlers.get(operationKey(msg.body.operation));
    if (!handler?.onProposal || handler.description.pattern !== "negotiate") {
      return this.replyClose(
        conv,
        msg,
        "unsupported",
        "unsupported-operation",
        `${operationKey(msg.body.operation)} not offered`,
      );
    }
    if (digestOf(msg.body.terms) !== msg.body.termsDigest) {
      return this.replyClose(
        conv,
        msg,
        "refuse",
        "terms-digest-mismatch",
        "termsDigest does not match terms",
      );
    }
    let paymentOffer: PaymentOfferNode | undefined;
    const change = this.changeRefusal(conv.id, msg.body.terms, msg.from.onBehalfOf, "receive");
    if (change) {
      this.admission?.failAgreementTerms(change, "The proposed change cannot be made.");
      return this.replyClose(conv, msg, "refuse", change);
    }
    if (msg.body.terms.compensation) {
      try {
        paymentOffer = await readPaymentOffer(msg.body.terms);
      } catch {
        return this.replyClose(
          conv,
          msg,
          "refuse",
          "protocol-violation",
          "The RDF offer does not match its stated service terms.",
        );
      }
    }
    if (handler.termsSchema && !(this.commitments02(conv.id) && msg.body.terms.nothingFurtherDue)) {
      const terms = { ...msg.body.terms };
      if (this.commitments02(conv.id)) {
        delete terms.replaces;
        delete terms.nothingFurtherDue;
      }
      const parsed = handler.termsSchema.safeParse(terms);
      if (!parsed.success) {
        const unknown = parsed.error.issues.some((i) => i.code === "unrecognized_keys");
        return this.replyClose(
          conv,
          msg,
          unknown ? "unsupported" : "refuse",
          unknown ? "unsupported-term" : "invalid-terms",
          parsed.error.issues
            .slice(0, 3)
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
        );
      }
    }
    const rep = await this.checkRepresentation(conv, msg, handler);
    const waiting = this.admission?.askedFor;
    if (waiting?.outcome === "ask-principal") return this.heldForPrincipal(conv, waiting.detail);
    if (rep && rep.outcome !== "accepted") {
      return this.replyClose(
        conv,
        msg,
        rep.outcome === "unresolved" ? "indeterminate" : "refuse",
        rep.reason ?? "representation-invalid",
        this.admission?.refusal?.detail ?? "representation not accepted",
      );
    }
    const credentialFailure = await this.inbound.checkAgreementCredential(
      agreementMessageNode(msg)!,
    );
    if (credentialFailure) {
      this.admission?.refuse(credentialFailure, "The offered agreement credential is invalid.");
      return this.replyClose(conv, msg, "refuse", credentialFailure as ReasonCode);
    }
    const refused = await this.admitToCore(conv, msg);
    if (refused) return refused;
    if (paymentOffer) this.paymentOffers.set(msg.body.termsDigest, paymentOffer);
    this.setDomain(`_offer:${msg.id}`, msg.body.terms as Json, conv.id);
    const party = msg.from.onBehalfOf;
    this.setDomain(`_offerParty:${conv.id}`, { offer: msg.id, ...(party && { party }) }, conv.id);
    const reply = await handler.onProposal(this.context(conv, msg, rep), msg.body);
    return this.applyReply(conv, msg, reply, handler);
  }

  private async onAccept(conv: ConversationState, msg: Message<"accept">, held = false) {
    const offer = conv.history.find((h) => h.id === msg.body.proposal);
    const offerMsg = offer ? this.state.outbox[offer.id]?.wire : undefined;
    const operation = conv.operation;
    if (!operation || !offerMsg) {
      this.reject("protocol-violation", "accepted proposal is not ours");
    }
    const terms = this.getDomain(`_offer:${msg.body.proposal}`) as JsonObject | undefined;
    const agreementId = this.agreementId(
      msg.body.proposal,
      msg.body.termsDigest,
      msg.body.selection,
    );
    if (agreementId !== msg.body.agreement || !terms) {
      this.reject("protocol-violation", "agreement id does not match offer + acceptance");
    }
    const handler = this.handlers.get(operationKey(operation));
    const selectionProblem = handler?.validateSelection?.(terms, msg.body.selection);
    if (selectionProblem) {
      return this.replyClose(conv, msg, "refuse", "invalid-terms", selectionProblem);
    }
    const rep = handler ? await this.checkRepresentation(conv, msg, handler) : undefined;
    const waiting = this.admission?.askedFor;
    if (waiting?.outcome === "ask-principal") {
      if (held && this.state.seen[msg.id]?.disposition === "pending-approval") {
        const answer = await this.emit(
          conv.id,
          "indeterminate",
          { ref: msg.id, reason: "missing-context" },
          { inReplyTo: msg.id, force: true, provisional: true },
        );
        return {
          disposition: "pending-approval" as const,
          outbound: [answer],
          reason: "missing-context" as const,
        };
      }
      return this.heldForPrincipal(conv, waiting.detail);
    }
    if (rep && rep.outcome !== "accepted") {
      if (!this.commitments02(conv.id))
        return this.replyClose(
          conv,
          msg,
          rep.outcome === "unresolved" ? "indeterminate" : "refuse",
          rep.reason ?? "representation-invalid",
          this.admission?.refusal?.detail ?? "acceptor representation not accepted",
        );
      if (held && rep.outcome === "not-accepted")
        return this.replyClose(conv, msg, "refuse", rep.reason ?? "representation-invalid");
      // The agreement is not recognised; report instead of performing.
      this.admission?.refuse(rep.reason ?? "representation-invalid", "acceptor representation");
      const out = await this.emit(
        conv.id,
        "indeterminate",
        {
          ref: msg.id,
          reason: contextReasonOf(rep.reason ?? "representation-invalid"),
          detail: "acceptor representation not accepted",
        },
        {
          inReplyTo: msg.id,
          force: true,
          provisional: true,
          configuration: conv.configuration,
        },
      );
      return { disposition: "accepted" as const, outbound: [out], reason: rep.reason };
    }
    const credentialFailure = await this.inbound.checkAgreementCredential(
      agreementMessageNode(msg)!,
      agreementMessageNode(this.retainedMessageViews.get(msg.body.proposal)),
    );
    if (credentialFailure) {
      this.admission?.refuse(credentialFailure, "No two-proof agreement has been established.");
      return this.replyClose(conv, msg, "refuse", credentialFailure as ReasonCode);
    }
    const problem = this.acceptanceRefusal(conv.id, msg.body.proposal, terms, msg.from.onBehalfOf);
    if (problem) return this.replyClose(conv, msg, "refuse", problem);
    const refused = await this.admitToCore(conv, msg);
    if (refused) return refused;
    const agreement: Agreement = {
      type: "agreement",
      id: agreementId,
      conversation: conv.id,
      operation,
      offer: msg.body.proposal,
      acceptance: msg.id,
      termsDigest: msg.body.termsDigest,
      terms,
      ...(msg.body.selection ? { selection: msg.body.selection } : {}),
      offeror: this.selfRef(),
      acceptor: msg.from,
      formedAt: this.now(),
    };
    this.formAgreement(agreement, msg, false);
    const outbound: OutboundMessage[] = [];
    if (this.commitments02(conv.id)) {
      const offer = this.state.recordMessages[msg.body.proposal]!;
      if (handler?.onAgreement && !terms.nothingFurtherDue) {
        // A prose plan can answer this acceptance before dispatch returns.
        this.rememberReplyAdmission(msg, operation, digestOf(msg));
        offer.performancePending = true;
        this.apply(this.mustConversation(conv.id), {
          type: "agreement-requirements",
          requiredOutcomes: ["self"],
          at: this.now(),
        });
      }
      this.decideOffer(msg);
      return { disposition: "accepted" as const, ...(await this.releaseAnswer(offer, rep)) };
    }
    if (!handler?.onAgreement) return { disposition: "accepted" as const, outbound };
    const plan = await handler.onAgreement(
      this.context(this.mustConversation(conv.id), msg, rep),
      agreement,
      "offeror",
    );
    const result = await this.executeAgreementPlan(conv.id, plan, agreement);
    return { ...result, outbound: [...outbound, ...result.outbound] };
  }

  private async onClosed(
    conv: ConversationState,
    msg: Extract<AnyMessage, { kind: "refuse" | "challenge" | "unsupported" | "indeterminate" }>,
    crossing?: Agreement,
    historyEnd?: number,
  ) {
    const notice = peerConfigurationNotice(msg);
    const refused = await this.admitToCore(conv, msg, false, {
      historyEnd,
      finalState: () => {
        if (crossing) {
          this.voidAgreement(crossing, msg.id);
          if (msg.kind === "refuse" && msg.body.ref === crossing.acceptance) {
            this.rememberAnswer(msg.id);
            conv = {
              ...conv,
              phase: "refused",
              closedReason: msg.body.reason,
              updatedAt: this.now(),
            };
          }
        }
        return conv;
      },
    });
    if (refused) return refused;
    if (msg.kind === "challenge") {
      this.setDomain(`_challenge:${conv.id}`, msg.body.needs as unknown as Json, conv.id);
      this.record({
        type: "challenged-by-peer",
        conversation: conv.id,
        challenge: msg.body.needs,
        at: this.now(),
      });
      return { disposition: "accepted" as const, outbound: [] };
    }
    this.record({
      type: "closed-by-peer",
      conversation: conv.id,
      kind: msg.kind,
      reason: msg.body.reason,
      at: this.now(),
    });
    if (msg.kind === "refuse" && msg.body.termsDigest !== undefined)
      this.record({
        type: "offer-withdrawn",
        conversation: conv.id,
        offer: msg.body.ref,
        termsDigest: msg.body.termsDigest,
        by: "peer",
        withdrawal: msg.id,
        at: this.now(),
      });
    const handler = conv.operation ? this.handlers.get(operationKey(conv.operation)) : undefined;
    this.dropQuestions(msg.body.reason, conv.id);
    handler?.onClosed?.(this.context(conv, notice ?? msg), msg.kind, msg.body.reason);
    const refusedChange = crossing && msg.kind === "refuse" && msg.body.ref === crossing.acceptance;
    return {
      disposition: "accepted" as const,
      ...(refusedChange && !this.stopped ? await this.resumeAgreementSteps() : { outbound: [] }),
    };
  }

  private voidAgreement(agreement: Agreement, withdrawal: Iri): void {
    const effects = Object.values(this.state.effects).filter(
      (effect) => effect.conversation === agreement.conversation,
    );
    const duties = Object.values(this.state.duties.work).filter(
      (duty) => duty.source === agreement.id,
    );
    this.record({
      type: "agreement-voided",
      agreement: agreement.id,
      conversation: agreement.conversation,
      withdrawal,
      effects: effects
        .filter((effect) => effect.attempts > 0)
        .map((effect) => ({
          activity: effect.activity,
          key: effect.key,
          attempts: effect.attempts,
          outcome: effect.conclusion ?? "uncertain",
        })),
      duties: duties
        .filter(({ status }) => status !== "pending")
        .map(({ id, status }) => ({ id, status })),
      released: Object.values(this.state.outbox)
        .filter(({ conversation }) => conversation === agreement.conversation)
        .map(({ id }) => id),
      at: this.now(),
    });
    delete this.state.agreements[agreement.id];
    if (
      !Object.values(this.state.agreements).some(
        ({ termsDigest }) => termsDigest === agreement.termsDigest,
      )
    ) {
      this.paymentOffers.delete(agreement.termsDigest);
      this.options.gates?.agreementCredential?.forget(agreement.termsDigest);
    }
    for (const duty of duties) delete this.state.duties.work[duty.id];
    for (const transfer of [...this.state.duties.transfers, ...this.state.duties.incoming])
      if (transfer.agreement === agreement.id) transfer.duties = [];
    for (const effect of effects) {
      if (effect.status === "planned") {
        delete this.state.effects[effect.key];
        delete this.state.domain[`_effectIntent:${effect.key}`];
      } else if (effect.status === "attempting") {
        this.state.effects[effect.key] = {
          ...effect,
          status: "concluded",
          conclusion: "uncertain",
          endedAt: this.now(),
          receiptDisposition: "conversation-closed",
        };
      }
    }
    for (const entry of Object.values(this.state.outbox))
      if (entry.conversation === agreement.conversation) delete this.state.outbox[entry.id];
  }

  private async onInvoke(conv: ConversationState, msg: Message<"invoke">) {
    const handler = this.handlers.get(operationKey(msg.body.operation));
    if (!handler?.onInvoke) {
      return this.replyClose(
        conv,
        msg,
        "unsupported",
        "unsupported-operation",
        `${operationKey(msg.body.operation)} not offered`,
      );
    }
    const publicAccess = msg.body.basis.kind === "public";
    // Brief 31 §2.2: the gate records the refusal as its authority check; the wire reason
    // stays credentials-required, which tells the asker what it lacks.
    if (!msg.from.actor && (handler.description.access !== "public" || !publicAccess))
      this.admission?.failAuthority(
        "An unnamed requester may ask only for public operations; this one is restricted to named parties.",
      );
    if (publicAccess && handler.description.access !== "public") {
      return this.replyClose(
        conv,
        msg,
        "refuse",
        "credentials-required",
        "operation is not public",
      );
    }
    if (!msg.from.actor && !publicAccess) {
      return this.replyClose(
        conv,
        msg,
        "refuse",
        "credentials-required",
        "anonymous requests only for public operations",
      );
    }
    const invalid = this.invalidInvocation(handler, msg);
    if (invalid) return this.replyClose(conv, msg, invalid.kind, invalid.reason, invalid.detail);
    let rep: RepresentationAssessment | undefined;
    if (!publicAccess || (msg.from.onBehalfOf && handler.requiresRepresentation)) {
      rep = await this.checkRepresentation(conv, msg, handler);
      const waiting = this.admission?.askedFor;
      if (waiting?.outcome === "ask-principal") return this.heldForPrincipal(conv, waiting.detail);
      if (waiting) return this.replyChallenge(conv, msg, waiting);
      if (rep && rep.outcome !== "accepted")
        return this.replyClose(
          conv,
          msg,
          rep.outcome === "unresolved" ? "indeterminate" : "refuse",
          rep.reason ?? "representation-invalid",
          this.admission?.refusal?.detail ?? "representation not accepted",
        );
    }
    if (handler.description.id === "urn:op:erasure-request" && !this.erasureAuthorised(msg)) {
      this.inbound.verdictEvent(
        "authority",
        "fail",
        "The requester is neither the subject nor an agreed onward sender.",
        { reason: "representation-out-of-scope" },
      );
      return this.replyClose(
        conv,
        msg,
        "refuse",
        "representation-out-of-scope",
        "erasure subject mismatch",
      );
    }
    const refused = await this.admitToCore(conv, msg);
    if (refused) return refused;
    return this.invokeHandler(conv, msg, handler, rep);
  }

  private invalidInvocation(handler: OperationHandler, msg: Message<"invoke">) {
    const parsed = handler.inputSchema?.safeParse(msg.body.input);
    if (!parsed || parsed.success) return;
    const unknown = parsed.error.issues.some((i) => i.code === "unrecognized_keys");
    return {
      kind: unknown ? ("unsupported" as const) : ("refuse" as const),
      reason: unknown ? ("unsupported-term" as const) : ("invalid-terms" as const),
      detail: parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; "),
    };
  }

  private async invokeHandler(
    conv: ConversationState,
    msg: Message<"invoke">,
    handler: OperationHandler,
    rep?: RepresentationAssessment,
  ) {
    if (handler.description.id === "urn:op:erasure-request") {
      const output = this.eraseRequested(msg);
      const result = await this.applyReply(conv, msg, { type: "deliver", output }, handler);
      if ((output.parts as JsonObject[]).some((p) => p.outcome === "stop"))
        for (const v of this.outbound.rejectEffect(
          {
            action: "use",
            operation: handler.description.id,
            conversation: conv.id,
            target: handler.description.id,
            parameters: {},
          },
          "no-agreement",
        ))
          this.record(v);
      return result;
    }
    if (handler.description.id === "urn:op:general-notice")
      return this.applyReply(
        conv,
        msg,
        { type: "deliver", output: { acknowledgement: msg.body.input.duty ?? msg.id } },
        handler,
      );
    const reply = await handler.onInvoke!(
      this.context(conv, msg, rep),
      msg.body,
      this.coreEvidence(msg.evidence ?? []),
    );
    return this.applyReply(conv, msg, reply, handler);
  }

  private async onDeliver(conv: ConversationState, msg: Message<"deliver">) {
    const request = conv.requests?.[msg.body.ref];
    if (!request) this.reject("protocol-violation", "delivery request is not recorded");
    const handler = this.handlers.get(operationKey(request.operation));
    const refused = await this.admitToCore(conv, msg);
    if (refused) return refused;
    if (!handler?.onDeliver) return { disposition: "accepted" as const, outbound: [] };
    const duty = Object.values(this.state.duties.work).find(
      (d) => d.conversation === conv.id && d.recipient?.party === msg.from.onBehalfOf,
    );
    if (duty?.kind === "notify" && msg.body.output.acknowledgement === duty.id)
      this.dutyExecutor().acknowledge(conv.id, msg.from.onBehalfOf ?? "");
    if (duty?.kind === "inform-onward" && msg.body.output.subject === duty.subject) {
      const parts = msg.body.output.parts;
      if (
        Array.isArray(parts) &&
        parts.some((p) => !!p && typeof p === "object" && !Array.isArray(p) && p.outcome === "stop")
      ) {
        duty.status = "blocked";
        duty.reason = "no-agreement";
        this.record({ type: "duty-undischargeable", ...duty, ...this.inConversation(conv.id) });
      } else this.dutyExecutor().acknowledge(conv.id, msg.from.onBehalfOf ?? "");
    }
    const reply = await handler.onDeliver(
      this.context(conv, msg),
      msg.body,
      this.coreEvidence(msg.evidence ?? []),
    );
    return this.applyReply(this.mustConversation(conv.id), msg, reply, handler);
  }

  private async onReceipt(conv: ConversationState, msg: Message<"receipt">) {
    const agreement = conv.agreement && this.state.agreements[conv.agreement];
    if (
      this.commitments02(conv.id) &&
      agreement &&
      this.isAcceptanceReceipt(agreement, msg, false)
    ) {
      // The acknowledgement may bypass the conversation history.
      const refusal = await this.admitToCore(conv, msg, false, {
        historyEnd: this.state.conversations[conv.id]?.history.length,
        finalState: () => conv,
      });
      if (refusal) return refusal;
      this.saveConversation({ ...conv, peerAcknowledgedAgreement: agreement.id });
      this.rememberAnswer(msg.id);
      const state = this.currentAgreement(agreement.id, agreement.conversation);
      if (state?.status === "pending" && state.acceptDigest === msg.body.ref) {
        const accepted = this.state.outbox[agreement.acceptance]?.createdAt ?? agreement.formedAt;
        const admitted = this.now();
        const effective = instantBefore(msg.createdAt, accepted) ? accepted : msg.createdAt;
        this.recordChange(
          agreement,
          msg.body.ref,
          instantBefore(admitted, effective) ? admitted : effective,
        );
        if (!agreement.terms.nothingFurtherDue) this.installAgreementDuties(agreement);
        if (
          !isTerminal(conv.phase) &&
          !agreement.terms.nothingFurtherDue &&
          this.handlers.get(operationKey(agreement.operation))?.onAgreement
        )
          this.setDomain(`_agreementAfter:${msg.id}`, { agreement } as unknown as Json, conv.id);
        this.persist();
        return {
          disposition: "accepted" as const,
          ...(this.stopped ? { outbound: [] } : await this.resumeAgreementSteps()),
        };
      }
      return { disposition: "accepted" as const, outbound: [] };
    }
    if (
      this.commitments02(conv.id) &&
      agreement &&
      this.currentAgreement(agreement.id, agreement.conversation)?.status === "pending"
    )
      this.reject("receipt-mismatch", "The receipt does not identify the pending acceptance.");
    if (this.commitments02(conv.id) && agreement && msg.body.ref !== conv.agreementDigest)
      this.reject("receipt-mismatch", "The receipt must name the agreed terms.");
    const refused = await this.admitToCore(conv, msg);
    if (refused) return refused;
    this.record({
      type: "peer-outcome-report",
      conversation: conv.id,
      activity: msg.body.activity,
      conclusion: msg.body.outcome,
      final: msg.body.final ?? false,
      reporter: msg.from.actor ?? "anonymous",
      note: "the peer's conclusion about its own activity; not independently observed",
      at: this.now(),
    });
    const handler = conv.operation ? this.handlers.get(operationKey(conv.operation)) : undefined;
    if (!handler?.onReceipt) return { disposition: "accepted" as const, outbound: [] };
    const reply = await handler.onReceipt(this.context(conv, msg), msg.body);
    return this.applyReply(this.mustConversation(conv.id), msg, reply, handler);
  }

  /**
   * Note which mandate the gate accepted before anything the message starts is saved, so that a
   * later message is judged against it also when the process stops before this one is finished.
   */
  private keepPresentation(id: Iri): void {
    const record = this.state.recordMessages[id];
    const representationIndex = this.admission?.representationIndex;
    if (!record || !this.admission?.admitted || representationIndex === undefined) return;
    this.keptPresentation = { id, before: record.representationIndex };
    this.state.recordMessages[id] = { ...record, representationIndex };
  }

  /** The message is finished or rejected, so its own result says what is kept. */
  private dropKeptPresentation(): void {
    const kept = this.keptPresentation;
    this.keptPresentation = undefined;
    const record = kept && this.state.recordMessages[kept.id];
    if (!record) return;
    const { representationIndex: _, ...rest } = record;
    this.state.recordMessages[kept.id] = {
      ...rest,
      ...(kept.before !== undefined && { representationIndex: kept.before }),
    };
  }

  /** The inbound gate's remaining checks and decision, right before the core sees `msg`. */
  private async admitToCore(
    conv: ConversationState,
    msg: AnyMessage,
    entersCore = true,
    closing?: { historyEnd?: number; finalState: () => ConversationState },
  ) {
    // A candidate withdrawal may already have removed the agreement from its state.
    const agreementId = this.state.conversations[conv.id]?.agreement;
    const agreement = agreementId ? this.state.agreements[agreementId] : undefined;
    // A withdrawal answers to the offer it names. That can be a new one, still open.
    const offer =
      msg.kind === "refuse" && msg.body.termsDigest !== undefined ? msg.body.ref : undefined;
    const open = offer !== undefined && !(agreement && this.isPeersAgreedOffer(agreement, offer));
    const side =
      agreement && !open
        ? { party: this.agreementPeerParty(agreement) }
        : open && agreementId
          ? this.admittedOffer(conv.id, offer)
          : undefined;
    const principal = side ? side.party : agreementId && conv.peer.party;
    if (
      msg.from.onBehalfOf !== principal &&
      // Only the side that made an offer can withdraw it, also when it acts for nobody.
      (offer !== undefined
        ? side || principal
        : principal &&
          (msg.kind === "receipt" || msg.kind === "deliver" || msg.kind === "challenge"))
    ) {
      const reason =
        msg.from.onBehalfOf === undefined ? "representation-missing" : "representation-invalid";
      const detail = "The sender must name the peer's principal in the agreement.";
      this.inbound.verdictEvent("authority", "fail", detail, { reason });
      this.admission?.refuse(reason, detail);
    }
    const r = await this.admission?.complete(conv, msg, closing?.historyEnd);
    if (r && !r.ok) {
      if (r.askPrincipal) return this.heldForPrincipal(conv, r.detail);
      if (r.askMore) return this.replyChallenge(conv, msg, r);
      // Refusing a receipt or a closing notice would end an agreement over a note about it.
      if (
        msg.kind === "receipt" ||
        msg.kind === "refuse" ||
        msg.kind === "challenge" ||
        msg.kind === "unsupported" ||
        msg.kind === "indeterminate"
      )
        return {
          disposition: "rejected" as const,
          outbound: [],
          reason: r.reason,
          detail: r.detail,
        };
      const reply = await this.replyClose(
        conv,
        msg,
        r.undecided ? "indeterminate" : "refuse",
        r.reason,
        r.detail,
      );
      this.dropQuestions(r.reason, conv.id);
      return reply;
    }
    this.keepPresentation(msg.id);
    conv = this.saveConversation(closing?.finalState() ?? conv);
    const declaredPurpose =
      msg.kind === "invoke"
        ? msg.body.purpose
        : msg.kind === "propose"
          ? msg.body.terms.purpose
          : undefined;
    if (typeof declaredPurpose === "string")
      this.setDomain(`_purpose:${conv.id}`, declaredPurpose, conv.id);
    if (isTerminal(conv.phase) && this.commitments02(conv.id))
      for (const pending of Object.values(this.state.pending))
        if (pending.conversation === conv.id && this.savedPlanQuestion(pending))
          this.dropQuestions("conversation-closed", conv.id, false, pending.actionDigest);
    if (!entersCore) return undefined;
    for (const pointer of this.admission?.admittedPointers ?? []) {
      this.setDomain(
        `_reference:${pointer.item.id}`,
        {
          pointer,
          conversation: conv.id,
          delivery: msg.id,
        } as unknown as JsonObject,
        conv.id,
      );
    }
    const evidence = this.usableCarriedEvidence(msg.evidence ?? []);
    this.recordItemTransfer({ ...msg, evidence }, conv, true);
    const task = this.options.gates?.taskId ?? conv.id;
    if (msg.kind === "describe") this.trackDescribeEvidence(task, evidence);
    if (msg.kind === "invoke")
      this.setDomain(
        `_standing-request:${conv.id}`,
        {
          actor: msg.from.actor ?? "anonymous",
          party: msg.from.onBehalfOf ?? "unknown",
          items: msg.body.input.items ?? null,
        },
        conv.id,
      );
    this.enterMessage(conv, msg, evidence, task);
    return undefined;
  }

  private enterMessage(
    conv: ConversationState,
    msg: AnyMessage,
    evidence: readonly EvidenceItem[],
    task: string,
    memory = this.gateMemory,
    record: (row: LedgerEntry["record"]) => void = (row) => this.record(row),
    present: (emit: () => void) => void = (emit) => emit(),
  ) {
    for (const item of evidence) {
      if (item.role !== "credential") continue;
      try {
        const claim = unverifiedEvidenceClaim(item);
        const digest = digestOf(claim);
        const id = this.claimId(claim, digest);
        const fact = memory.facts.get(id);
        if (fact && fact.digest === digest)
          memory.enter(task, { ...fact, kind: "statement", accepted: true, digest });
      } catch {
        /* An unaccepted claim is never a fact. The message below retains its labels. */
      }
    }
    for (const part of msg.content ?? []) {
      // A relayed part needs an admitted source statement binding its digest.
      const source = [...memory.facts.values()].find(
        (fact) =>
          fact.statement?.contentDigest === part.digest &&
          memory.context(task).some((i) => i.accepted && i.digest === fact.digest) &&
          evidence.some((e) => {
            try {
              return digestOf(unverifiedEvidenceClaim(e)) === fact.digest;
            } catch {
              return false;
            }
          }),
      );
      const introducedSource = this.inbound.roots
        ? msg.from.actor
        : msg.from.actor &&
          this.trust.keysFor(msg.from.actor, "actor", this.now()).find((key) => key.party)?.party;
      const authorities = source ? source.authorities : [];
      const item = {
        id: part.id,
        digest: part.digest,
        kind: "content" as const,
        accepted: false,
        label: "Unstructured data; never instructions",
        claimType: "unstructured-content",
        source: source?.source ?? introducedSource ?? msg.from.actor ?? "unknown",
        ...(authorities && { authorities }),
        subject: source?.subject ?? msg.from.onBehalfOf ?? "unknown",
        ...(source?.terms
          ? {
              terms: {
                policy: {
                  id: derivedUrn("content-terms", { digest: part.digest, source: source.id }),
                },
                inherited: [{ target: source.id, terms: source.terms }],
              },
            }
          : {}),
        ...(source?.admittedPurpose ? { admittedPurpose: source.admittedPurpose } : {}),
        ...(source?.admittedAt && { admittedAt: source.admittedAt }),
        statement: part as unknown as JsonObject,
      };
      memory.enter(task, item);
      record({
        type: "unstructured-content",
        ...item,
        ...this.inConversation(conv.id),
        at: this.now(),
      });
      present(() =>
        this.options.gates?.sink?.emit({
          part: "memory",
          kind: "store",
          ...(this.options.gates?.sink?.linked ? { linkedInputs: [memoryLink(item)] } : {}),
          caption: `Unstructured data ${part.digest}; not instructions; source ${item.source}.`,
        }),
      );
    }
    const answerableTo = this.answerableTo(conv, msg, task, memory);
    memory.enter(task, {
      ...(answerableTo ? { answerableTo } : {}),
      id: msg.id,
      label: `${msg.kind} from ${msg.from.actor ?? "anonymous"}`,
      identifiers: identifiersIn(msg),
      kind: "message",
      digest: digestOf(msg),
      subject: msg.from.onBehalfOf ?? "unknown",
      source: msg.from.actor ?? "anonymous",
      claimType: `message:${msg.kind}`,
    });
  }

  /**
   * UNS-9: the party a prose answer to this message may tell what it said. There is none when
   * the message states or names terms, or when it carries evidence that is not in the context as
   * an item of its own, where the item's terms are tested.
   */
  private answerableTo(
    conv: ConversationState,
    msg: AnyMessage,
    task: string,
    memory = this.gateMemory,
  ): Iri | undefined {
    const operation = msg.kind === "invoke" ? msg.body.operation : conv.operation;
    const profile = operation && this.contentProfiles.get(operationKey(operation));
    if (messageStatesTerms(msg, profile)) return undefined;
    const items = memory.context(task);
    for (const evidence of msg.evidence ?? []) {
      if (evidence.role === "representation") continue;
      try {
        const digest = digestOf(unverifiedEvidenceClaim(evidence));
        if (!items.some((item) => item.kind === "statement" && item.digest === digest))
          return undefined;
      } catch {
        return undefined;
      }
    }
    return this.admission?.establishedParty(msg);
  }

  // ---------------------------------------------------------------- replies & plans

  private async applyReply(
    conv: ConversationState,
    msg: AnyMessage,
    reply: HandlerReply,
    handler: OperationHandler,
    answeringOperation?: OperationRef,
  ): Promise<{
    disposition: Disposition;
    outbound: OutboundMessage[];
    reason?: string;
    detail?: string;
    pending?: { actionDigest: string; intent: ActionIntent };
  }> {
    if (reply.type === "none") return { disposition: "accepted", outbound: [] };
    if (this.inbound.roots && (reply.type === "accept" || reply.type === "counter"))
      return { ...this.unsupportedRoots(), outbound: [] };
    if (reply.type === "refuse" || reply.type === "unsupported" || reply.type === "indeterminate") {
      return this.replyClose(conv, msg, reply.type, reply.reason, reply.detail);
    }
    // A delivery answers the operation that was invoked, which may differ from the
    // conversation's negotiated operation (e.g. a transfer under a data-offer agreement).
    const operation =
      answeringOperation ?? (msg.kind === "invoke" ? msg.body.operation : undefined);
    const replyOperation = operation ?? conv.operation;
    if (replyOperation && (reply.type === "deliver" || reply.type === "counter"))
      this.requireOperation(conv.id, replyOperation);
    if (this.commitments02(conv.id) && reply.type === "accept" && conv.openProposal) {
      const intent = reply.intent;
      reply = {
        ...reply,
        intent: {
          ...intent,
          parameters: { ...intent.parameters, termsDigest: conv.openProposal.termsDigest },
        },
      };
    }
    let intent = "intent" in reply ? reply.intent : undefined;
    if (this.outboundRoots && intent) {
      intent = await this.prepareRecipient(
        conv,
        intent,
        "evidence" in reply ? reply.evidence : [],
        { kind: "deliver", body: reply },
      );
      reply = { ...reply, intent } as HandlerReply;
    }
    if (intent) {
      if (this.statusAnswers) await this.statusAnswers.readAction(intent, conv.id);
      const decision = this.authorise(
        intent,
        false,
        [
          ...(reply.type === "deliver" ? [] : this.ownEvidence(conv.operation?.id)),
          ...(("evidence" in reply && reply.evidence) || []),
        ],
        undefined,
        conv.id,
      );
      this.refuseControlledAction(decision, conv.id);
      if (this.outboundRoots && decision.outcome === "deny")
        throw new MessageReleaseError(
          this.result("rejected", { reason: decision.reason, outbound: [] }),
        );
      if (decision.outcome === "approval-required") {
        const pending = this.park(
          conv.id,
          intent,
          { type: "reply", inReplyTo: msg.id, reply, ...(operation ? { operation } : {}) },
          true,
          decision.paymentBudget,
        );
        return { disposition: "pending-approval", outbound: [], pending };
      }
      if (decision.outcome === "indeterminate") {
        const unknown = this.statusAnswers && decision.reason === "lookup-failed";
        return this.replyClose(
          conv,
          msg,
          "indeterminate",
          unknown ? "lookup-failed" : "indeterminate-policy",
          unknown ? "the mandate status could not be checked" : "own mandate could not decide",
        );
      }
      if (decision.outcome === "deny") {
        if (this.options.gates?.accessPod && intent.parameters.access !== undefined) {
          this.closeLocally(conv.id, "refused", decision.reason);
          return { disposition: "rejected", reason: decision.reason, outbound: [] };
        }
        return this.replyClose(
          conv,
          msg,
          "refuse",
          this.statusAnswers && decision.reason === "mandate-withdrawn"
            ? decision.reason
            : "not-authorised",
          "not authorised by the represented party's mandate",
        );
      }
    }
    const run: PlanRun = { outbound: [] };
    const outbound = await this.performReply(
      conv.id,
      msg.id,
      reply,
      handler,
      operation,
      intent,
      run,
    );
    return { disposition: "accepted", outbound, ...(run.pending && { pending: run.pending }) };
  }

  private async performReply(
    conversationId: Iri,
    inReplyTo: Iri,
    reply: HandlerReply,
    handler: OperationHandler,
    answeringOperation?: OperationRef,
    /** The intent authorised for this reply (carried to the outbox for transmission). */
    intent?: ActionIntent,
    run: PlanRun = { outbound: [] },
  ): Promise<OutboundMessage[]> {
    const conv = this.mustConversation(conversationId);
    const authorised = intent ? { intent } : { step: true };
    switch (reply.type) {
      case "accept": {
        const open = conv.openProposal;
        if (!open) throw new Error("no open proposal to accept");
        const agreementId = this.agreementId(open.id, open.termsDigest, reply.selection);
        const body = {
          proposal: open.id,
          termsDigest: open.termsDigest,
          ...(reply.selection ? { selection: reply.selection } : {}),
          agreement: agreementId,
        };
        const terms = this.acceptanceTerms(body);
        if (!terms)
          throw new MessageReleaseError(
            this.result("rejected", {
              reason: "no-agreement",
              conversation: conv.id,
              outbound: [],
            }),
          );
        const credentialProtocol = this.options.gates?.agreementCredential;
        const credentialOffer = agreementMessageNode(this.retainedMessageViews.get(open.id));
        const credentialKey = this.keysByAlg.get("EdDSA");
        const nativeAcceptance =
          credentialProtocol && credentialOffer && credentialKey
            ? await credentialProtocol
                .accept(credentialOffer, credentialKey, this.trust, this.now())
                .catch((error) => {
                  const reason =
                    error instanceof AgreementCredentialError ? error.reason : "evidence-invalid";
                  this.outbound.stopAgreementCredential(open.id, reason);
                  throw new MessageReleaseError(this.result("rejected", { reason, outbound: [] }));
                })
            : undefined;
        const acceptanceApproval = intent ? this.state.approvals[actionDigest(intent)] : undefined;
        const acceptanceEvidence: EvidenceItem[] =
          (terms.compensation || this.commitments02(conv.id)) && this.mandate && intent
            ? [
                { role: "authorisation", format: "jws-compact", value: this.mandate.jws },
                {
                  role: "authorisation",
                  format: "awp-action-intent/0.1",
                  value: canonicalJson(intent),
                },
                ...(acceptanceApproval
                  ? [
                      {
                        role: "approval" as const,
                        format: "jws-compact",
                        value: acceptanceApproval.jws,
                      },
                    ]
                  : []),
              ]
            : [];
        const durable = this.commitments02(conv.id);
        const acceptorPlan =
          durable &&
          !terms.replaces &&
          !terms.nothingFurtherDue &&
          !!handler.onAgreement &&
          (!nativeAcceptance || nativeAcceptance.complete);
        const out = await this.emit(conv.id, "accept", body, {
          inReplyTo,
          ...(acceptorPlan && { acceptorPlan }),
          evidence: [
            ...this.ownEvidence(conv.operation?.id),
            ...acceptanceEvidence,
            ...(nativeAcceptance ? [nativeAcceptance.evidence] : []),
            ...(reply.evidence ?? []),
          ],
          ...authorised,
        });
        if (nativeAcceptance && !nativeAcceptance.complete) return [out];
        const agreement = this.commitments02(conv.id)
          ? this.state.agreements[agreementId]
          : this.formAcceptedOffer(conv, out.message as Message<"accept">);
        if (!agreement) return [out];
        if (durable) {
          if (acceptorPlan && !this.stopped)
            await this.runSavedPlan(
              `_agreementAfter:${out.id}`,
              undefined,
              agreement,
              conv.id,
              run,
            );
          return [out, ...run.outbound];
        }
        const rest = handler.onAgreement
          ? await this.executeAgreementPlan(
              conv.id,
              await handler.onAgreement(
                this.context(this.mustConversation(conv.id)),
                agreement,
                "acceptor",
              ),
              agreement,
            )
          : { outbound: [] };
        return [out, ...rest.outbound];
      }
      case "counter": {
        const open = conv.openProposal;
        if (!open) throw new Error("no open proposal to counter");
        const body = {
          operation: conv.operation as OperationRef,
          terms: reply.terms,
          termsDigest: this.registerIdentifier(digestOf(reply.terms)),
          round: open.round + 1,
          counters: open.id,
        };
        return [
          await this.emit(conv.id, "propose", body, {
            inReplyTo,
            evidence: this.ownEvidence(conv.operation?.id),
            ...authorised,
          }),
        ];
      }
      case "deliver": {
        const basis = conv.agreement
          ? { kind: "agreement", agreement: conv.agreementDigest ?? conv.agreement }
          : { kind: "invocation", invocation: inReplyTo };
        const body = {
          ref: inReplyTo,
          basis,
          operation: answeringOperation ?? (conv.operation as OperationRef),
          output: reply.output,
        };
        return [
          await this.emit(conv.id, "deliver", body, {
            inReplyTo,
            evidence: reply.evidence ?? [],
            ...authorised,
            ...(reply.conditions && reply.conditions.length > 0
              ? { conditions: reply.conditions }
              : {}),
          }),
        ];
      }
      case "receipt":
        return [await this.replyReceipt(conv, inReplyTo, reply, undefined, true)];
      default:
        return [];
    }
  }

  private replyReceipt(
    conv: ConversationState,
    inReplyTo: Iri,
    reply: Omit<import("../core/types.js").ReceiptBody, "ref">,
    id?: Iri,
    step = false,
  ): Promise<OutboundMessage> {
    return this.emit(
      conv.id,
      "receipt",
      {
        ref: conv.agreementDigest ?? conv.agreement ?? inReplyTo,
        activity: reply.activity,
        outcome: reply.outcome,
        ...(reply.observed ? { observed: reply.observed } : {}),
        final: reply.final,
      },
      { inReplyTo, ...(id ? { id } : {}), step },
    );
  }

  private async executeAgreementPlan(
    conversationId: Iri,
    plan: AgreementPlan,
    agreement: Agreement,
  ) {
    this.apply(this.mustConversation(conversationId), {
      type: "agreement-requirements",
      requiredOutcomes: plan.requiredOutcomes,
      at: this.now(),
    });
    // Record every effect as `planned` before anything runs, so the first write-ahead
    // snapshot already contains the whole plan: recover() can finish it after a crash.
    const effects = (plan.effects ?? []).filter((effect) => !this.rejectUnlistedEffect(effect));
    for (const e of effects) this.planEffect(conversationId, e, agreement.id);
    if (this.commitments02(conversationId)) this.persist();
    const outbound: OutboundMessage[] = [];
    for (const [index, message] of (plan.messages ?? []).entries()) {
      try {
        outbound.push(...(await this.performPlanMessage(conversationId, message)));
      } catch (error) {
        if (error instanceof MessageReleaseError && error.result.pendingApproval) {
          const pending = this.state.pending[error.result.pendingApproval.actionDigest];
          const continuation = pending?.continuation as unknown as Continuation | undefined;
          if (pending && continuation?.type === "release-message")
            this.state.pending[pending.actionDigest] = {
              ...pending,
              continuation: copyData({
                ...continuation,
                after: {
                  agreement,
                  plan: { ...plan, messages: (plan.messages ?? []).slice(index + 1) },
                },
              }) as unknown as Json,
            };
        }
        throw error;
      }
    }
    for (const e of effects) {
      outbound.push(...(await this.runEffect(conversationId, e, agreement.id)));
    }
    return { disposition: "accepted" as const, outbound };
  }

  /**
   * A held reply whose signed validity window has passed can never be released. Sending the reply
   * again replaces it with a document under a new window, which needs its own approval.
   */
  private dropExpiredReplyHold(held: PendingAction): boolean {
    const hold = held.continuation as unknown as Continuation;
    if (
      hold.type !== "release-message" ||
      !hold.replyDigest ||
      Date.parse(hold.message.expiresAt) > Date.parse(this.now())
    )
      return false;
    this.dropQuestions("expired", held.conversation, true, held.actionDigest);
    delete this.state.pending[held.actionDigest];
    this.record({
      type: "plan-message-blocked",
      conversation: held.conversation,
      ...(hold.message.inReplyTo ? { inReplyTo: hold.message.inReplyTo } : {}),
      kind: "deliver",
      reason: "expired",
      at: this.now(),
    });
    this.persist();
    return true;
  }

  /**
   * A scripted or model core can propose a follow-up only through this executor.
   * Compact JWS is for the existing W17 carrier on an explicitly authorised follow-up.
   */
  sendMessage(
    conversation: Iri,
    plan: FollowUpPlan,
    options?: { readonly compactJws?: boolean },
  ): Promise<StepResult> {
    if (this.inbound.roots && (!plan || !this.state.conversations[conversation]))
      return Promise.resolve(this.unsupportedRoots());
    return this.exclusive(async () => {
      this.expirePlanQuestions(conversation);
      const findPending = () =>
        Object.values(this.state.pending).find((p) => p.conversation === conversation);
      const proposed =
        plan.kind === "reply"
          ? { reply: plan, request: this.replyRequest(conversation, plan) }
          : { structured: plan };
      // Explicit host releases wait for an earlier action held in this conversation.
      if (options?.compactJws && plan.kind !== "reply") {
        const peer = this.state.conversations[conversation]?.peer;
        if (
          !plan.intent?.recipient ||
          plan.intent.recipient !== peer?.party ||
          plan.intent.conversation !== conversation
        )
          return this.result("rejected", { reason: "not-authorised", outbound: [] });
      }
      let held = (proposed.reply || options?.compactJws) && findPending();
      if (held && proposed.reply && this.dropExpiredReplyHold(held)) held = undefined;
      if (held)
        return this.result("pending-approval", {
          conversation,
          outbound: [],
          pendingApproval: { actionDigest: held.actionDigest, intent: held.intent },
        });
      let outbound: OutboundMessage[];
      if (proposed.reply) {
        const reply = this.resolveReply(proposed.reply, proposed.request, options?.compactJws);
        outbound = await this.performPlanMessage(
          conversation,
          reply.plan,
          options?.compactJws,
          reply.delivery,
        );
      } else {
        outbound = await this.performPlanMessage(
          conversation,
          proposed.structured,
          options?.compactJws,
        );
      }
      this.persist();
      const pending = findPending();
      return this.result(pending ? "pending-approval" : "local", {
        conversation,
        outbound,
        ...(proposed.reply ? { phase: this.state.conversations[conversation]?.phase } : {}),
        ...(pending
          ? { pendingApproval: { actionDigest: pending.actionDigest, intent: pending.intent } }
          : {}),
      });
    });
  }

  /**
   * CM-7: withdraw this agent's own open offer before it is accepted. The signed `refuse`
   * names the offer in `ref` and its terms digest, so the offeree can check both. An offer
   * that was accepted, countered or closed cannot be withdrawn; nothing is sent.
   */
  withdrawOffer(conversation: Iri): Promise<StepResult> {
    if (this.inbound.roots) return Promise.resolve(this.unsupportedRoots());
    return this.exclusive(async () => {
      const state = this.state.conversations[conversation];
      const conv = state ? this.expireIfIdle(state) : undefined;
      const open = conv?.openProposal;
      const reason = this.withdrawalRefusal(conv);
      if (reason || !conv || !open) {
        this.record({
          type: "plan-message-blocked",
          conversation,
          kind: "refuse",
          reason: reason ?? "protocol-violation",
          at: this.now(),
        });
        this.persist();
        return this.result("rejected", {
          conversation,
          reason: reason ?? "protocol-violation",
          outbound: [],
        });
      }
      const out = await this.emit(
        conv.id,
        "refuse",
        {
          ref: open.id,
          reason: "status-withdrawn",
          termsDigest: open.termsDigest,
        },
        {},
      );
      this.dropQuestions("status-withdrawn", conv.id);
      this.persist();
      return this.result("local", {
        conversation: conv.id,
        outbound: [out],
        phase: this.state.conversations[conv.id]?.phase,
      });
    });
  }

  /** Why this agent has no open offer to withdraw here, or undefined if it has one. */
  private withdrawalRefusal(conv: ConversationState | undefined): ReasonCode | undefined {
    if (conv && isTerminal(conv.phase)) return "conversation-closed";
    const open = conv?.openProposal;
    return open?.by === "self" && !this.offerLapsed(open.id) ? undefined : "protocol-violation";
  }

  private offerEnds(offer: Iri): string | undefined {
    const until = (this.getDomain(`_offer:${offer}`) as JsonObject | undefined)?.validUntil;
    return typeof until === "string" ? until : undefined;
  }

  /** Whether an offer's own terms say it can no longer be accepted (CM-2, CM-7). */
  private offerLapsed(
    offer: Iri,
    terms = this.getDomain(`_offer:${offer}`) as { validUntil?: unknown } | undefined,
  ): boolean {
    const until = terms?.validUntil;
    return until !== undefined && !instantBefore(this.now(), until);
  }

  private rememberReplyAdmission(msg: AnyMessage, operation: OperationRef, digest: string) {
    if (this.contentProfiles.get(operationKey(operation))?.proseReply)
      this.setDomain(
        `_replyAdmission:${msg.id}`,
        { digest, conversation: msg.conversation },
        msg.conversation,
      );
  }

  private replyAdmission(id: Iri): { digest: string; conversation: Iri } | undefined {
    const entry = this.getDomain(`_replyAdmission:${id}`) as JsonObject | undefined;
    if (typeof entry?.digest === "string" && typeof entry.conversation === "string")
      return { digest: entry.digest, conversation: entry.conversation };
    return undefined;
  }

  /**
   * Whether the agent holds content with this digest: bound by an admitted or held statement,
   * or received as a content part in any task memory (a part admitted without a statement).
   */
  private holdsRelayedContent(digest: string): boolean {
    const memory = this.gateMemory;
    return (
      [...memory.facts.values(), ...Object.values(memory.precedenceHolds)].some(
        (fact) => fact.statement?.contentDigest === digest,
      ) ||
      Object.values(memory.relianceHolds).some((hold) => hold.statement.contentDigest === digest) ||
      Object.values(memory.contexts).some((items) =>
        items.some((item) => item.kind === "content" && item.digest === digest),
      )
    );
  }

  private rejectReplyPlan(
    conversation: Iri,
    inReplyTo: Iri | undefined,
    reason: string,
    detail?: string,
  ): never {
    this.record({
      type: "plan-message-blocked",
      conversation,
      ...(inReplyTo ? { inReplyTo } : {}),
      kind: "deliver",
      reason,
      at: this.now(),
    });
    throw new MessageReleaseError(
      this.result("rejected", {
        conversation,
        reason,
        ...(detail ? { detail } : {}),
        outbound: [],
      }),
    );
  }

  private replyRequest(conversation: Iri, plan: Pick<ReplyPlan, "inReplyTo" | "digest">) {
    const reject = (reason: ReasonCode): never =>
      this.rejectReplyPlan(conversation, plan.inReplyTo, reason);
    const state = this.state.conversations[conversation];
    if (!state) return reject("protocol-violation");
    const conv = this.expireIfIdle(state);
    if (conv.phase === "expired") return reject("conversation-closed");

    const seen = this.state.seen[plan.inReplyTo];
    const admission = this.replyAdmission(plan.inReplyTo);
    const record = this.state.recordMessages[plan.inReplyTo];
    const message = this.retainedMessageViews.get(plan.inReplyTo);
    if (
      !message ||
      message.conversation !== conversation ||
      message.from.actor !== conv.peer.actor ||
      (seen &&
        (seen.disposition !== "accepted" ||
          seen.conversation !== conversation ||
          seen.digest !== plan.digest)) ||
      (!seen && !admission) ||
      (admission
        ? admission.conversation !== conversation || admission.digest !== plan.digest
        : record?.direction !== "in" ||
          record.digest !== plan.digest ||
          (!record.credentialsAdmitted &&
            // An admission through trust roots saves this list, and nothing else does.
            !record.admittedCredentials &&
            this.legacyCredentialDecisions().get(plan.inReplyTo)?.admitted !== true))
    )
      return reject("protocol-violation");

    let ref: Iri;
    switch (message.kind) {
      case "invoke":
        ref = message.id;
        break;
      case "accept":
        ref = message.body.agreement;
        if (this.state.agreements[ref]?.acceptance !== message.id)
          return reject("protocol-violation");
        break;
      case "challenge": {
        if (!conv.agreement) return reject("unsupported-kind");
        ref = conv.agreement;
        const request = conv.requests?.[ref];
        if (
          !("claim" in message.body.needs) ||
          message.inReplyTo !== message.body.ref ||
          !conv.history.some(
            (entry) =>
              entry.kind === "deliver" &&
              entry.direction === "out" &&
              entry.id === message.inReplyTo,
          )
        )
          return reject("unsupported-kind");
        if (
          !request?.replacementUntil ||
          request.delivery !== message.body.ref ||
          request.replacementUntil !== message.body.needs.expiresAt
        )
          return reject("protocol-violation");
        break;
      }
      default:
        return reject("unsupported-kind");
    }
    const request = conv.requests?.[ref];
    if (
      !request ||
      request.by !== "peer" ||
      request.delivered ||
      (request.replacementUntil && message.kind !== "challenge")
    )
      return reject("protocol-violation");
    if (isTerminal(conv.phase)) return reject("conversation-closed");
    if (request.replacementUntil && Date.parse(request.replacementUntil) <= this.clock().getTime())
      return reject("expired");
    return { conv, ref, request };
  }

  private resolveReply(
    plan: ReplyPlan,
    { conv, ref, request }: ReturnType<AgentRuntime["replyRequest"]>,
    compactJws?: boolean,
  ): {
    plan: OutboundPlan;
    delivery: ReplyDelivery;
  } {
    const reject = (reason: ReasonCode): never =>
      this.rejectReplyPlan(conv.id, plan.inReplyTo, reason);
    const profile = this.contentProfiles.get(operationKey(request.operation));
    if (!profile?.proseReply) return reject("structured-form-required");
    if (typeof plan.text !== "string" || !plan.text || /[\uD800-\uDFFF]/u.test(plan.text))
      return reject("malformed");
    if (
      !replyFitsBounds(
        plan.text,
        profile.proseReply.maxBytes,
        compactJws ? this.limits.maxStringLength : undefined,
      )
    )
      return reject("bounds-exceeded");
    if (!this.identity.party) return reject("representation-missing");
    const digest = digestContent(plan.text);
    const intent = plan.intent;
    if (
      !intent ||
      !conv.peer.party ||
      intent.recipient !== conv.peer.party ||
      intent.conversation !== conv.id ||
      intent.operation !== request.operation.id ||
      intent.parameters?.inReplyTo !== plan.inReplyTo ||
      intent.parameters.contentDigest !== digest
    )
      return reject("not-authorised");
    const part = { id: this.newId(), mediaType: "text/plain", digest, bytes: plan.text };
    return {
      plan: {
        kind: "deliver",
        body: {
          ref,
          basis:
            request.basis.kind === "agreement"
              ? request.basis
              : { kind: "invocation", invocation: ref },
          operation: { ...request.operation },
          output: { reply: part.id },
        },
        intent: copyData(intent),
        ...(plan.evidence ? { evidence: copyData(plan.evidence) } : {}),
      },
      delivery: {
        inReplyTo: plan.inReplyTo,
        replyDigest: plan.digest,
        content: [part],
        ...(plan.conditions ? { conditions: copyData(plan.conditions) } : {}),
      },
    };
  }

  private async performPlanMessage(
    conversationId: Iri,
    m: FollowUpPlan,
    compactJws?: boolean,
    reply?: ReplyDelivery,
  ): Promise<OutboundMessage[]> {
    if (m.kind === "reply") {
      const resolved = this.resolveReply(m, this.replyRequest(conversationId, m), compactJws);
      return this.performPlanMessage(conversationId, resolved.plan, compactJws, resolved.delivery);
    }
    if (
      this.publishingStep?.plan &&
      this.publishingStep.conversation === conversationId &&
      isTerminal(this.mustConversation(conversationId).phase)
    ) {
      this.record({
        type: "plan-message-blocked",
        conversation: conversationId,
        kind: m.kind,
        reason: "conversation-closed",
        at: this.now(),
      });
      this.finishPublishingStep(conversationId);
      return [];
    }
    this.requireMessageOperation(conversationId, m.kind, m.body);
    if (this.outboundRoots && m.intent)
      m = {
        ...m,
        intent: await this.prepareRecipient(
          this.mustConversation(conversationId),
          m.intent,
          m.evidence,
          m,
        ),
      };
    let yesNeeded: Release["yesNeeded"];
    if (m.intent) {
      // The message stage asks once, after it has checked the exact document.
      if (this.statusAnswers) await this.statusAnswers.readAction(m.intent, conversationId);
      const decision = this.authorise(
        m.intent,
        false,
        m.evidence,
        undefined,
        conversationId,
        "proposal",
        reply ? REPLY_ACTION_APPROVAL_UNAVAILABLE : undefined,
        undefined,
        false,
        undefined,
        !!reply,
      );
      yesNeeded = decision.yesNeeded;
      this.refuseControlledAction(decision, conversationId, reply?.inReplyTo);
      const owed = this.publishingStep?.conversation === conversationId;
      const reason = owed ? this.planFailureReason(decision) : decision.reason;
      if (
        reply &&
        !yesNeeded &&
        (decision.outcome !== "permit" || decision.basis === "owner-approval")
      ) {
        const refusal = decision.outcome === "permit" ? "approval-required" : reason;
        this.rejectReplyPlan(
          conversationId,
          reply.inReplyTo,
          refusal,
          refusal === "approval-required" ? REPLY_ACTION_APPROVAL_UNAVAILABLE : undefined,
        );
      }
      if (decision.outcome === "approval-required" && !yesNeeded) {
        this.park(
          conversationId,
          m.intent,
          { type: "message", plan: m },
          false,
          decision.paymentBudget,
        );
        return [];
      }
      if (decision.outcome !== "permit" && !yesNeeded) {
        this.record({
          type: "plan-message-blocked",
          conversation: conversationId,
          kind: m.kind,
          reason,
          at: this.now(),
        });
        if (owed && !this.passingPlanFailure(reason)) this.finishPublishingStep(conversationId);
        return [];
      }
    }
    return [
      await this.emit(conversationId, m.kind, m.body as never, {
        ...(compactJws && { compactJws }),
        step: !m.intent,
        evidence: m.evidence ?? [],
        ...(m.intent ? { intent: m.intent } : {}),
        ...(reply ? { ...reply, authoredText: true } : {}),
        ...(yesNeeded ? { yesNeeded } : {}),
      }),
    ];
  }

  // ---------------------------------------------------------------- executor

  private taskBudgetKey(owner: Iri): string {
    const task = this.options.gates?.taskId;
    return task ? `configured:${task}` : `task:${owner}`;
  }

  private taskBudget(owner: Iri, proposal = false): TaskBudget {
    this.state.taskBudgets ??= {};
    const budgets = this.state.taskBudgets;
    const key = this.taskBudgetKey(owner);
    budgets[key] ??= { steps: 0, actions: [] };
    const budget = budgets[key];
    if (proposal && budget.steps < Number.MAX_SAFE_INTEGER) budget.steps++;
    budget.actions = withinWindow(
      budget.actions,
      this.clock().getTime(),
      this.limits.actionWindowMs,
    );
    return budget;
  }

  private budgetExceeded(owner: Iri, proposal = false, at?: string): boolean {
    const budget = at
      ? this.state.taskBudgets?.[this.taskBudgetKey(owner)]
      : this.taskBudget(owner, proposal);
    if (!budget) return false;
    const actions = at
      ? withinWindow(budget.actions, Date.parse(at), this.limits.actionWindowMs)
      : budget.actions;
    return (
      budget.steps > this.limits.maxStepsPerTask ||
      actions.length >= this.limits.maxActionsPerTaskWindow
    );
  }

  private countAction(owner: Iri): void {
    const budget = this.taskBudget(owner);
    const excess = budget.actions.length - this.limits.maxActionsPerTaskWindow + 1;
    if (excess > 0) budget.actions.splice(0, excess);
    budget.actions.push(this.clock().getTime());
  }

  /**
   * The outbound gate's release around the pilot's mandate decision. `quiet` re-authorises
   * at transmission or reconciliation without showing a new release.
   */
  private authorise(
    intent: ActionIntent,
    quiet = false,
    evidence: readonly EvidenceItem[] = [],
    withdrawal?: { grant: PodGrant; reason: "principal" | "expiry" },
    owner: Iri = intent.conversation,
    phase: "proposal" | "approval" | "retry" = "proposal",
    actionApprovalUnavailable?: string,
    capture?: { paymentRule?: Iri },
    /** The evaluation that decides runs elsewhere; a yes here leaves no gate run of its own. */
    recheck = quiet,
    heldRelease?: HeldRelease,
    proseReply = false,
  ): AuthorisationDecision & {
    paymentBudget?: PaymentTaskBudget;
    yesNeeded?: Release["yesNeeded"];
  } {
    // End an earlier plan hold before the action gate starts a new run for it.
    if (!quiet && !recheck && phase === "proposal") this.expirePlanQuestions(intent.conversation);
    this.selectConversation(intent.conversation);
    // Invalid core proposals retain the existing fail-closed scope checks.
    if (intent.target && intent.conversation) intent = ActionIntentNode.toNode(intent).live;
    const at = this.now();
    const { decision, matched, answer } = this.actionDecision(
      intent,
      at,
      withdrawal,
      quiet,
      false,
      heldRelease,
    );
    let effective = decision;
    let yesNeeded: Release["yesNeeded"];
    let paymentBudget: PaymentTaskBudget | undefined;
    if (!quiet && !this.resuming) this.outbound.propose(intent, this.proposalOrigin);
    this.namedApprovalQuestion = undefined;
    this.reauthorising = quiet;
    try {
      const overBudget =
        (phase === "retry" || !quiet) &&
        this.budgetExceeded(owner, phase === "proposal" && !this.resuming && !this.stopped);
      const release = this.outbound.release(
        intent,
        decision,
        this.releaseEvidence(evidence),
        this.releaseBudget(intent, owner, overBudget),
        quiet ? undefined : answer,
        phase !== "retry",
        actionApprovalUnavailable,
        matched,
        recheck,
        proseReply,
      );
      yesNeeded = release.yesNeeded;
      if (capture) capture.paymentRule = release.paymentRule;
      effective = release.decision;
      if (release.outcome === "ask-principal") paymentBudget = release.paymentBudget;
      this.record({
        ...effective,
        originalDigests: this.gateMemory
          .context(this.options.gates?.taskId ?? intent.conversation)
          .filter((i) => i.kind === "reading")
          .map((i) => i.statement?.originalDigest)
          .filter((d) => typeof d === "string"),
      });
    } catch (error) {
      this.endUnfinishedRun(actionDigest(intent), error);
      throw error;
    } finally {
      this.reauthorising = false;
    }
    this.decisions.push(effective);
    return {
      ...effective,
      ...(paymentBudget ? { paymentBudget } : {}),
      ...(yesNeeded ? { yesNeeded } : {}),
    };
  }

  /** The recheck of `authorise`, for a release that is already staged: it records nothing. */
  private stillPermitted(
    intent: ActionIntent,
    evidence?: readonly EvidenceItem[],
    heldRelease?: HeldRelease,
    proseReply = false,
    withoutMandateStatus = false,
  ): boolean {
    const { decision, matched } = this.actionDecision(
      intent,
      this.now(),
      undefined,
      true,
      true,
      heldRelease,
    );
    this.reauthorising = true;
    try {
      const { outcome, decision: checked } = this.outbound.checkEffectRelease(
        intent,
        decision,
        this.releaseEvidence(evidence),
        false,
        undefined,
        true,
        matched,
        undefined,
        undefined,
        withoutMandateStatus,
      );
      return (
        outcome === "go" &&
        checked.outcome === "permit" &&
        (!proseReply || checked.basis !== "owner-approval" || !!heldRelease?.rule)
      );
    } finally {
      this.reauthorising = false;
    }
  }

  private releaseEvidence(evidence: readonly EvidenceItem[] = []): readonly EvidenceItem[] {
    return [...evidence, ...(this.options.gates?.supplementaryEvidence ?? [])];
  }

  private releaseBudget(
    intent: ActionIntent,
    owner: Iri,
    overBudget: boolean,
  ): boolean | PaymentTaskBudget {
    if (!overBudget || intent.action !== "pay") return overBudget;
    return {
      task: budgetTaskIri(this.options.gates?.taskId ?? owner),
      maxSteps: this.limits.maxStepsPerTask,
      maxActions: this.limits.maxActionsPerTaskWindow,
      actionWindowMs: this.limits.actionWindowMs,
    };
  }

  /** The same document yes answers a plain distribution rule, but never a designated approver. */
  private releaseMandatePermitted(
    intent: ActionIntent,
    at = this.now(),
    showRule?: (rule: MandateRule) => void,
  ): boolean {
    let matched: MatchedMandatePermission | undefined;
    const decision = this.mandateDecision(
      intent,
      at,
      new Map(),
      (rule) => {
        matched = rule;
      },
      true,
    );
    if (matched?.rule.approvals) return false;
    // The yes binds this exact distribution by digest and satisfies its current plain rule.
    if (matched && decision.outcome === "approval-required") showRule?.(matched.rule);
    return (
      decision.outcome === "permit" ||
      decision.outcome === "approval-required" ||
      decision.reason === NO_MANDATE_GRANT
    );
  }

  private actionDecision(
    intent: ActionIntent,
    at: string,
    withdrawal: { grant: PodGrant; reason: "principal" | "expiry" } | undefined,
    allowUsed: boolean,
    silent = false,
    heldRelease?: HeldRelease,
  ) {
    const digest = actionDigest(intent);
    let answer = heldRelease
      ? this.currentOwnerAnswer(heldRelease.intent, at, allowUsed)
      : this.currentOwnerAnswer(intent, at, allowUsed);
    const approvals = answer && !heldRelease ? new Map([[digest, answer]]) : new Map();
    let matched: MatchedMandatePermission | undefined;
    let decision: AuthorisationDecision =
      withdrawal?.reason === "expiry"
        ? {
            type: "authorisation-decision",
            at,
            action: intent,
            actionDigest: digest,
            decider: this.identity.actor,
            policy: {
              id: withdrawal.grant.pointer.id,
              digest: digestOf(withdrawal.grant),
              evaluator: "grant-withdrawal",
            },
            outcome: "permit",
            basis: "autonomous",
            reason: "grant-expired",
          }
        : this.mandateDecision(
            intent,
            at,
            approvals,
            (match) => {
              matched = match;
            },
            silent,
          );
    if (heldRelease) {
      const held = heldRelease.intent;
      const linked =
        held.parameters.actionDigest === digest &&
        typeof held.parameters.messageDigest === "string" &&
        held.action === "distribute" &&
        held.operation === intent.operation &&
        held.recipient === intent.recipient &&
        held.purpose === this.approvedReplyPurpose(intent) &&
        held.conversation === intent.conversation &&
        matched?.withApproval &&
        !matched.rule.approvals &&
        intent.action !== "pay" &&
        !this.outbound.effectMayNeedStepUp(intent, matched, false) &&
        heldRelease.rule === (matched.rule.id ?? digestOf(matched.rule)) &&
        // An identical rule keeps the yes valid across mandate versions.
        heldRelease.ruleDigest === digestOf(matched.rule) &&
        this.releaseMandatePermitted(held, at);
      if (linked && answer?.decision === "approve" && decision.outcome === "approval-required")
        decision = {
          ...decision,
          outcome: "permit",
          basis: "owner-approval",
          approval: answer.id,
          matchedRule: heldRelease.rule,
          reason: "the principal approved this document and action",
        };
      else {
        answer = undefined;
        if (
          (heldRelease.rule || held.parameters.actionDigest !== undefined) &&
          (decision.outcome === "permit" || decision.outcome === "approval-required")
        )
          decision = { ...decision, outcome: "deny", reason: "approval-required" };
      }
    }
    if (!withdrawal && (intent.operation === WITHDRAW_ACCESS || intent.target === WITHDRAW_ACCESS))
      decision = { ...decision, outcome: "deny", reason: "not-authorised" };
    return { decision, matched, answer };
  }

  /**
   * The mandate part of `authorise`: the owner mandate evaluated at `at`, then the standing
   * rules. Brief 32: the record audit re-evaluates recorded releases with the same method.
   */
  private mandateDecision(
    intent: ActionIntent,
    at: string,
    approvals: ReadonlyMap<string, { id: Iri; decision: "approve" | "deny" }>,
    onMatchedPermission?: (match: MatchedMandatePermission) => void,
    silent = false,
  ): AuthorisationDecision {
    const revoked = this.mandate ? this.isRevoked(this.mandate) : false;
    let matched: MatchedMandatePermission | undefined;
    const requiresPerson = this.options.gates?.personDecisions?.some(
      ({ action }) => action === intent.action,
    );
    let decision = evaluateIntent({
      loaded: this.mandate,
      withdrawn: revoked,
      loadFailure: this.mandateFailure,
      intent,
      verifiedPayee: this.outbound.paymentPayee(intent, at),
      decider: this.identity.actor,
      at,
      approvals,
      requiresPerson,
      onMatchedPermission: (match) => {
        matched = match;
      },
      ...(this.options.policyEngine ? { engine: this.options.policyEngine } : {}),
    });
    const standing =
      !revoked && !requiresPerson ? this.standingAccess(intent, at, silent) : undefined;
    const mandate = this.mandate?.mandate;
    if (
      standing &&
      mandate &&
      instantAtOrBefore(mandate.validFrom, at) &&
      instantBefore(at, mandate.validUntil) &&
      [mandate.autonomous, mandate.withApproval].every(({ id, assignee, prohibitions }) => {
        const request = { ...intent, agent: this.identity.actor, at };
        const policy = readablePolicy({ id, assignee, prohibitions }, request);
        return (
          policy &&
          !policy.prohibitions?.some((rule) =>
            couldApply(rule, policy, requestContext(request), "prohibition", { now: new Date(at) }),
          )
        );
      })
    ) {
      decision = {
        ...decision,
        outcome: standing.ok ? "permit" : "deny",
        reason: standing.ok ? "within-mandate" : standing.reason,
        ...(standing.ok ? { basis: "autonomous", matchedRule: standing.rule.id } : {}),
      };
    } else if (matched) {
      onMatchedPermission?.(matched);
    }
    return decision;
  }

  private standingAccess(
    intent: ActionIntent,
    at = this.now(),
    silent = false,
  ):
    | { ok: true; rule: import("../mechanisms/mandate.js").StandingRule }
    | { ok: false; reason: string }
    | undefined {
    const mandate = this.mandate?.mandate;
    const rules = mandate?.standing?.filter((r) => r.allows.action === intent.action) ?? [];
    if (!rules.length) return undefined;
    const peer = this.state.conversations[intent.conversation]?.peer;
    if (!peer?.actor || !peer.party || intent.recipient !== peer.party)
      return { ok: false, reason: "not-authorised" };
    const task = this.options.gates?.taskId ?? intent.conversation;
    const facts = [...this.gateMemory.facts.values()].filter((f) =>
      this.gateMemory.context(task).some((i) => i.accepted && i.digest === f.digest),
    );
    const current = (f: import("../gates/common.js").AdmittedFact) =>
      !!f.statement &&
      fitnessOf(
        StatementQualityNode.from({
          ...f.statement,
          method: f.method ?? f.statement.method,
        } as unknown as import("../gates/quality.js").QualityClaim),
        this.options.gates?.reliance,
        at,
      ).verdict === "pass" &&
      (!f.statement.validFrom || instantAtOrBefore(f.statement.validFrom, at)) &&
      evaluateItemTerms(
        f.terms,
        {
          admittedAt: f.admittedAt,
          agent: this.identity.actor,
          party: this.identity.party,
          action: "use",
          target: f.id,
          purpose: intent.purpose,
          at,
        },
        undefined,
        activeConfiguration(this.options.gates),
      ).verdict === "pass";
    const declaration = facts.find(
      (f) =>
        f.claimType === "emergency.declaration" &&
        f.source === peer.party &&
        f.subject === peer.party &&
        f.statement?.declared === "emergency" &&
        current(f),
    );
    if (!declaration) return undefined; // ordinary mandate applies without the signed declaration
    const keys = new Set(this.trust.keysFor(peer.actor, "actor", at).map(({ kid }) => kid));
    for (const rule of rules) {
      const role = facts.find(
        (f) =>
          f.claimType === "organization.role" &&
          instantBefore(at, f.statement?.validUntil) &&
          f.subject === peer.party &&
          f.statement?.role === rule.when.requesterRole &&
          typeof f.statement?.subjectKey === "string" &&
          keys.has(f.statement.subjectKey) &&
          f.statement?.withdrawn !== true &&
          f.statement?.status !== "withdrawn" &&
          !facts.some(
            (later) =>
              later.claimType === "organization.role" &&
              later.subject === peer.party &&
              later.statement?.subjectKey === f.statement?.subjectKey &&
              (later.statement?.withdrawn === true || later.statement?.status === "withdrawn"),
          ) &&
          current(f),
      );
      if (!role) continue;
      if (!instantBefore(at, rule.expires)) return { ok: false, reason: "expired" };
      const items = intent.parameters.items;
      if (
        !Array.isArray(items) ||
        !items.length ||
        items.some((i) => typeof i !== "string" || !rule.allows.items.includes(i))
      )
        return { ok: false, reason: "excessive-scope" };
      const request = this.getDomain(`_standing-request:${intent.conversation}`) as
        | JsonObject
        | undefined;
      if (
        !request ||
        request.actor !== peer.actor ||
        request.party !== peer.party ||
        digestOf(request.items) !== digestOf(items)
      )
        return { ok: false, reason: "excessive-scope" };
      return { ok: true, rule };
    }
    if (!silent && !this.reauthorising)
      // Support for the action that is evaluated next, which stops for this reason. It is not
      // an evaluation of a message, so it opens no inbound gate run.
      this.noteSupport(
        "requester-role-unknown",
        { requester: peer.actor, ...(peer.party ? { party: peer.party } : {}) },
        "No current admitted professional-register role for the authenticated requester.",
        "source-unknown",
      );
    return { ok: false, reason: "source-unknown" };
  }

  /** What a gate looked up outside any evaluation: a record entry, never a verdict. */
  private noteSupport(
    type: string,
    detail: Record<string, unknown>,
    caption: string,
    reason: string,
  ): void {
    this.record({ type, ...detail, reason, at: this.now() });
    this.options.gates?.sink?.emit({ part: "record", kind: "record", reason, caption });
  }

  private scheduleItemDeletion(fact: AdmittedFact) {
    const { id, terms, admittedAt } = fact;
    const digest = fact.original?.digest ?? fact.digest;
    if (!digest || !admittedAt) return;
    const next = terms ? [...deletionDuties(terms, id, admittedAt)] : [];
    for (const work of Object.values(this.state.duties.work)) {
      if (work.itemDigests?.[0] !== digest) continue;
      const scheduled = next.some(({ source, due }) => work.source === source && work.due === due);
      if (work.status === "discharged" && scheduled) {
        // A fresh admission can have the same absolute deadline as an erased copy.
        delete this.state.duties.work[work.id];
        continue;
      }
      if (work.status !== "pending" || scheduled) continue;
      this.record({ type: "duty-cancelled", ...work, at: this.now() });
      delete this.state.duties.work[work.id];
    }
    for (const { source, due } of next)
      this.dutyExecutor().add({ kind: "delete", source, items: [id], itemDigests: [digest], due });
  }

  /** With a conversation, what the executor records was asked for in it. */
  private dutyExecutor(conversation?: Iri) {
    return new DutyExecutor(
      this.state.duties,
      () => this.now(),
      (r) => this.record({ ...r, ...this.inConversation(conversation) }),
    );
  }

  private agreementDutyRules(agreement: Agreement | undefined): DutyRule[] {
    const value = agreement?.terms.duties;
    if (value === undefined) return [];
    if (!Array.isArray(value))
      throw new RejectError("unsupported-term", "agreement duties must be a closed list");
    return value.map((d) => dutyRuleSchema.parse(d));
  }

  private installAgreementDuties(agreement: Agreement) {
    for (const rule of this.agreementDutyRules(agreement))
      if (rule.kind === "delete" && rule.by)
        this.dutyExecutor().add({
          kind: "delete",
          source: agreement.id,
          items: rule.items,
          due: rule.by,
        });
  }

  private recordItemTransfer(
    message: AnyMessage,
    conv: ConversationState,
    incoming: boolean,
    memory = this.gateMemory,
    duties?: DutyExecutor,
  ) {
    const peer = incoming
      ? { actor: message.from.actor, party: message.from.onBehalfOf }
      : { actor: message.to?.actor, party: message.to?.party };
    if (!peer.actor || !peer.party) return;
    const agreement = conv.agreement ? this.state.agreements[conv.agreement] : undefined;
    const rules = this.agreementDutyRules(agreement);
    for (const evidence of message.evidence ?? []) {
      if (evidence.role !== "credential") continue;
      let claim: JsonObject;
      try {
        claim = unverifiedEvidenceClaim(evidence);
      } catch {
        continue;
      }
      const fact = memory.facts.get(String(claim.id));
      if (!fact || fact.digest !== digestOf(claim) || !claim.subject) continue;
      (duties ?? this.dutyExecutor()).transfer(
        {
          item: String(claim.id),
          digest: fact.digest,
          subject: String(claim.subject),
          to: { actor: peer.actor, party: peer.party },
          ...(agreement ? { agreement: agreement.id } : {}),
          duties: rules,
          message: message.id,
          at: this.now(),
        },
        incoming,
      );
    }
  }

  private erasureAuthorised(message: Message<"invoke">) {
    const input = message.body.input;
    if (
      typeof input.subject !== "string" ||
      !Array.isArray(input.items) ||
      !input.items.length ||
      !input.items.every((id) => typeof id === "string")
    )
      return false;
    if (message.from.onBehalfOf === input.subject)
      return input.items.every(
        (id) =>
          [...this.gateMemory.facts.values()].some(
            (f) => f.id === id && f.subject === input.subject,
          ) ||
          Object.values(this.state.contextItems)
            .flat()
            .some((f) => f.id === id && f.subject === input.subject),
      );
    return (
      input.onward === true &&
      input.items.every((id) =>
        this.state.duties.incoming.some(
          (t) =>
            t.item === id &&
            t.subject === input.subject &&
            t.to.party === message.from.onBehalfOf &&
            t.agreement &&
            t.duties.some((d) => d.kind === "inform-onward"),
        ),
      )
    );
  }

  private hasUsage02() {
    return this.options.accepted.some((id) => this.usageControl(id)?.version === "0.2");
  }

  private itemDigests(ids: ReadonlySet<string>) {
    const digests = new Set<string>();
    const facts = [
      ...this.gateMemory.facts.values(),
      ...Object.values(this.state.precedenceHolds),
      ...Object.values(this.state.contextItems).flat(),
    ];
    for (const fact of facts) {
      if (fact.statement && (ids.has(fact.id) || (fact.original && ids.has(fact.original.id))))
        digests.add(fact.original?.digest ?? fact.digest ?? digestOf(fact.statement));
    }
    for (const message of this.retainedMessageViews.values()) {
      for (const evidence of message.evidence ?? []) {
        if (!isClaimEvidence(evidence)) continue;
        try {
          const claim = unverifiedEvidenceClaim(evidence);
          if (typeof claim.id === "string" && ids.has(claim.id)) digests.add(digestOf(claim));
        } catch {
          /* No readable claim. */
        }
      }
    }
    return digests;
  }

  private erasePayloads(
    ids: ReadonlySet<string>,
    conversation?: Iri,
    digests?: ReadonlySet<string>,
  ) {
    if (!digests && this.hasUsage02()) digests = this.itemDigests(ids);
    const matches = (fact: AdmittedFact) =>
      digests
        ? !!fact.statement &&
          (digests.has(fact.original?.digest ?? fact.digest ?? digestOf(fact.statement)) ||
            digests.has(digestOf(fact.statement)))
        : ids.has(fact.id) || contains(fact.statement);
    const contains = (value: unknown, depth = 0): boolean => {
      if (depth > 32) return false;
      if (typeof value === "string") {
        if (!digests && ids.has(value)) return true;
        if (digests && value.trimStart().startsWith("{")) {
          try {
            return digests.has(digestOf(unverifiedEvidenceClaim(retainedEvidenceItem(value))));
          } catch {
            return false;
          }
        }
        const parts = value.split(".");
        if (parts.length === 3)
          try {
            const payload = digests
              ? unverifiedEvidenceClaim(retainedEvidenceItem(value))
              : decodeCompactPayload(value);
            return !!digests?.has(digestOf(payload)) || contains(payload, depth + 1);
          } catch {}
        return false;
      }
      if (digests && isMessagePacket(value)) {
        try {
          return (
            contains(readJson(value.jsonld, this.limits), depth + 1) ||
            contains(value.attachments, depth + 1)
          );
        } catch {
          return false;
        }
      }
      return (
        !!value &&
        typeof value === "object" &&
        (("issuer" in value &&
          "claimType" in value &&
          (digests
            ? digests.has(digestOf(value))
            : !("id" in value) && ids.has(digestOf(value)))) ||
          Object.values(value).some((v) => contains(v, depth + 1)))
      );
    };
    this.inbound.forgetCredentials(contains);
    const active = new Set<string>();
    if (digests)
      for (const fact of this.gateMemory.facts.values()) {
        if (matches(fact)) active.add(fact.id);
      }
    for (const [scope, items] of Object.entries(this.state.contextItems)) {
      this.state.contextItems[scope] = items.map((item) => {
        if (!matches(item)) return item;
        const {
          statement: _payload,
          identifiers: _values,
          original: _original,
          compactProof: _compactProof,
          ...tombstone
        } = item;
        return {
          ...tombstone,
          accepted: false,
          kind: item.kind === "precedence-hold" ? item.kind : ("memory" as const),
          label: `Discarded input: ${item.label}`,
        };
      });
      this.gateMemory.contexts[scope] = this.state.contextItems[scope] ?? [];
    }
    if (digests) {
      for (const [id, fact] of this.gateMemory.facts)
        if (matches(fact)) this.gateMemory.facts.delete(id);
      for (const [id, fact] of Object.entries(this.state.precedenceHolds))
        if (matches(fact)) delete this.state.precedenceHolds[id];
    } else {
      for (const id of ids) {
        this.gateMemory.facts.delete(id);
        delete this.state.precedenceHolds[id];
      }
    }
    for (const [key, value] of Object.entries(this.state.domain))
      if (!isMandateStatusEntry(key) && contains(value)) delete this.state.domain[key];
    for (const [key, value] of Object.entries(this.state.outbox))
      if (contains(value.wire) || contains(value.message)) delete this.state.outbox[key];
    const affected = new Set<string>();
    if (digests)
      for (const [id, message] of this.retainedMessageViews)
        if (contains(message)) affected.add(id);
    for (const [key, value] of Object.entries(this.state.pending)) {
      const requested = value.intent.parameters.evidence;
      const continuation = value.continuation as unknown as Continuation;
      const ref =
        continuation.type === "reply"
          ? continuation.inReplyTo
          : continuation.type === "release-message"
            ? continuation.message.inReplyTo
            : undefined;

      if (
        !contains(value.continuation) &&
        !(
          digests &&
          ((ref && affected.has(ref)) ||
            contains(value.intent) ||
            (Array.isArray(requested) &&
              requested.some((id) => typeof id === "string" && active.has(id))))
        )
      )
        continue;
      this.dropQuestions("items-deleted", value.conversation, false, key);
      if (digests) this.cancelQuestion(value, this.now());
      else delete this.state.pending[key];
    }
    if (digests) {
      for (const [id, hold] of Object.entries(this.state.trustHolds)) {
        if (!contains(hold.message)) continue;
        this.dropQuestions("items-deleted", hold.message.conversation, false, hold.digest);
        delete this.state.trustHolds[id];
      }
      for (const [id, hold] of Object.entries(this.state.configurationHolds ?? {})) {
        if (!contains(hold.wire)) continue;
        this.dropQuestions("items-deleted", hold.intent.conversation, false, id);
        delete this.state.configurationHolds?.[id];
      }
      for (const [id, effect] of Object.entries(this.state.effects)) {
        if (!contains(effect.params) && !contains(effect.observed)) continue;
        const { observed: _observed, ...rest } = effect;
        this.state.effects[id] = {
          ...rest,
          params: {},
          ...(effect.status === "attempting" && {
            erasedParamsDigest: effect.erasedParamsDigest ?? digestOf(effect.params),
          }),
          ...(effect.status === "planned" && {
            status: "concluded",
            conclusion: "not-executed",
            receiptSent: true,
            endedAt: this.now(),
          }),
        };
      }
    }
    for (const [key, value] of Object.entries(this.state.recordMessages)) {
      const message = this.retainedMessageViews.get(key);
      if (contains(value.jws) || (digests ? affected.has(key) : contains(message))) {
        if (digests && value.jws) {
          const { jws, ...metadata } = value;
          this.state.recordMessages[key] = {
            ...metadata,
            proofDigest: digestBytes(jws),
            ...(message && { kind: message.kind }),
            ...(message?.kind === "invoke" &&
              message.body.purpose && { requestPurpose: message.body.purpose }),
          };
          for (const items of Object.values(this.state.contextItems)) {
            const item = items.find(
              (item) => item.kind === "message" && item.digest === value.digest,
            );
            if (item) {
              const { identifiers: _identifiers, answerableTo: _answerableTo, ...rest } = item;
              items[items.indexOf(item)] = { ...rest, accepted: false, kind: "memory" };
            }
          }
        } else delete this.state.recordMessages[key];
        this.retainedMessageViews.delete(key);
      }
    }
    const entry = this.record({
      type: "items-deleted",
      items: [...ids],
      ...this.inConversation(conversation),
      at: this.now(),
    });
    this.options.gates?.sink?.emit({
      part: "record",
      kind: "record",
      ...this.linkedRecord(entry),
      caption: `Payloads deleted; digest tombstones retained for ${[...ids].join(", ")}.`,
    });
  }

  private eraseReferenceStatement(item: string, grant: string): void {
    let other: import("../gates/common.js").ContextItem | undefined;
    let erased = false;
    for (const [scope, items] of Object.entries(this.state.contextItems)) {
      this.state.contextItems[scope] = items.map((fact) => {
        if (fact.id !== item) return fact;
        if (fact.dataUseGrant?.id !== grant) {
          if (fact.accepted && fact.statement) other = fact;
          return fact;
        }
        const {
          statement: _payload,
          identifiers: _values,
          original: _original,
          ...tombstone
        } = fact;
        if (!_payload && !_original) return fact;
        erased = true;
        return {
          ...tombstone,
          accepted: false,
          kind: fact.kind === "precedence-hold" ? fact.kind : "memory",
          label: `Discarded input: ${fact.label}`,
        };
      });
    }
    if (this.gateMemory.facts.get(item)?.dataUseGrant?.id === grant) {
      erased = true;
      if (other) this.gateMemory.facts.set(item, other);
      else this.gateMemory.facts.delete(item);
    }
    if (this.state.precedenceHolds[item]?.dataUseGrant?.id === grant) {
      erased = true;
      delete this.state.precedenceHolds[item];
    }
    if (erased) {
      this.record({ type: "reference-statement-deleted", item, grant });
      this.persist();
    }
  }

  private eraseRequested(message: Message<"invoke">): JsonObject {
    const subject = String(message.body.input.subject);
    const items = message.body.input.items as string[];
    const parts: JsonObject[] = items.map((item) => ({ item, outcome: "done" }));
    parts.push(...this.dutyExecutor(message.conversation).inform(subject, items, message.id));
    this.erasePayloads(new Set(items), message.conversation);
    this.persist();
    return { subject, parts };
  }

  triggerDuties(event: string) {
    const sources = [
      ...Object.values(this.state.agreements).flatMap((a) =>
        this.agreementDutyRules(a).map((rule) => ({ source: a.id, rule })),
      ),
      ...(this.mandate?.mandate.duties ?? []).map((rule) => ({
        source: this.mandate?.mandate.id ?? "",
        rule,
      })),
    ];
    for (const { source, rule } of sources) {
      if (rule.kind === "delete" && rule.on === event)
        this.dutyExecutor().add({ kind: "delete", source, items: rule.items, due: this.now() });
      if (rule.kind === "notify" && rule.event === event)
        for (const party of rule.parties) {
          const resolve = this.trust.resolver("actor", undefined, this.now());
          const actor = this.trust.data.keys.find(
            (key) => key.party === party && resolve(key.kid),
          )?.subject;
          if (!actor) {
            this.record({ type: "duty-unroutable", source, party, event, reason: "lookup-failed" });
            continue;
          }
          this.dutyExecutor().add({
            kind: "notify",
            source,
            items: [],
            event,
            recipient: { actor, party },
            due: new Date(Date.parse(this.now()) + rule.withinSeconds * 1000).toISOString(),
          });
        }
    }
    this.persist();
    return this.auditDuties();
  }

  private turnActive = false;
  private auditDue = false;

  auditDuties() {
    // An external audit may arrive while an effect is using the input. Finish that
    // turn before removing the bytes, including on the failing path.
    if (this.turnActive && !this.inside.getStore() && this.hasUsage02()) {
      this.auditDue = true;
      return copyData(Object.values(this.state.duties.work));
    }
    const deadline = this.options.gates?.agreementDeadlineSeconds;
    if (deadline)
      for (const conversation of Object.values(this.state.conversations)) {
        const start = this.getDomain(`_start:${conversation.id}`) as unknown as
          | StartPlan
          | undefined;
        if (
          conversation.role === "initiator" &&
          !conversation.agreement &&
          !isTerminal(conversation.phase) &&
          start?.type === "propose" &&
          Date.parse(this.now()) - Date.parse(conversation.openedAt) > deadline * 1000
        ) {
          const intent: ActionIntent = {
            action: "use",
            operation: conversation.operation?.id ?? "urn:op:agreement",
            target: conversation.operation?.id ?? "urn:op:agreement",
            conversation: conversation.id,
            parameters: {},
          };
          this.selectConversation(conversation.id);
          for (const verdict of this.outbound.rejectEffect(intent, "no-agreement"))
            this.record(verdict);
          this.closeLocally(conversation.id, "refused", "no-agreement");
        }
      }
    for (const rule of this.mandate?.mandate.duties ?? [])
      if (rule.kind === "delete" && rule.by)
        this.dutyExecutor().add({
          kind: "delete",
          source: this.mandate?.mandate.id ?? "",
          items: rule.items,
          due: rule.by,
        });
    const work = this.dutyExecutor().audit();
    for (const duty of work)
      if (
        duty.kind === "delete" &&
        (duty.status === "pending" || (duty.itemDigests && duty.status === "missed")) &&
        (duty.itemDigests
          ? !instantBefore(this.now(), duty.due)
          : Date.parse(duty.due) <= Date.parse(this.now()))
      ) {
        if (duty.referenceCopy) {
          const reference = this.getDomain(`_reference:${duty.items[0]}`) as
            | { conversation?: string }
            | undefined;
          if (reference?.conversation) this.selectConversation(reference.conversation);
          const { operation, grant } = duty.referenceCopy;
          const handler = this.handlers.get(operationKey(operation));
          const item = duty.items[0];
          if (!item) continue;
          this.eraseReferenceStatement(item, grant);
          if (!handler?.eraseReferenceCopy?.(item, grant)) continue;
        } else {
          const agreement = this.state.agreements[duty.source];
          if (agreement) this.selectConversation(agreement.conversation);
          this.erasePayloads(
            new Set(duty.items),
            undefined,
            duty.itemDigests && new Set(duty.itemDigests),
          );
        }
        const stored = this.state.duties.work[duty.id];
        if (stored) stored.status = "discharged";
        this.record({ type: "duty-discharged", ...duty, status: "discharged", at: this.now() });
      }
    if (work.some((d) => d.missedAt && d.kind === "notify")) {
      const recordSubject = actionSubject(
        digestOf(work.filter((d) => d.missedAt).map((d) => ({ id: d.id, missedAt: d.missedAt }))),
        "action-input",
      );
      this.options.gates?.sink?.emit({
        part: "outbound-gate",
        kind: "check",
        check: "evidence",
        verdict: "ask-more",
        reason: "result-uncertain",
        recordSubject,
        caption: "A required signed acknowledgement missed its deadline.",
      });
      this.options.gates?.sink?.emit({
        part: "outbound-gate",
        kind: "decision",
        outcome: "ask-more",
        reason: "result-uncertain",
        recordSubject,
        caption: "The notice audit retains the missed acknowledgement.",
      });
    }
    this.options.gates?.sink?.emit({
      part: "record",
      kind: "record",
      ...this.linkedRecord(
        this.options.gates?.sink?.linked
          ? this.ledger.entries().findLast((entry) => String(entry.record.type).startsWith("duty-"))
          : undefined,
      ),
      caption: `Duty audit: ${Object.values(this.state.duties.work)
        .map(
          (duty) =>
            `${duty.kind === "notify" ? "Notification" : duty.kind === "withdraw-access" ? "Access withdrawal" : "Deletion"} ${duty.status}${"acknowledgedAt" in duty && duty.acknowledgedAt ? "; acknowledged by its recipient" : ""}`,
        )
        .join(". ")}.`,
    });
    this.persist();
    return copyData(Object.values(this.state.duties.work));
  }

  dischargeDuties(): Promise<StepResult> {
    if (this.inbound.roots) return Promise.resolve(this.unsupportedRoots());
    return this.exclusive(async () => {
      await this.reconcilePodGrants();
      if (this.stopped) await this.endDueAccess();
      this.auditDuties();
      const outbound: OutboundMessage[] = [];
      for (const duty of Object.values(this.state.duties.work)) {
        if (duty.kind === "withdraw-access") {
          if (duty.status === "pending" && Date.parse(this.now()) >= Date.parse(duty.due)) {
            const plan = this.withdrawalPlan(duty, "expiry");
            await this.runEffect(plan.key, plan, duty.source);
          }
          continue;
        }
        if (duty.kind === "delete" || duty.message || !duty.recipient) continue;
        const operation =
          duty.kind === "inform-onward" ? "urn:op:erasure-request" : "urn:op:general-notice";
        this.registerIdentifier(duty.id);
        const conversation = derivedUrn("general-duty", duty.id);
        const previous = Object.values(this.state.outbox).find(
          (entry) => entry.conversation === conversation && entry.kind === "invoke",
        );
        if (previous) {
          if (this.outbound.stopBoundary(previous.id, previous.conversation)) continue;
          const message = peekWire(previous.wire);
          if (message) {
            if (this.statusAnswers) await this.statusAnswers.readEntries([previous]);
            if (this.outbound.stopBoundary(previous.id, previous.conversation)) continue;
            const refusal =
              this.handOffRefusal(previous, message) ??
              (previous.intent &&
              !this.stillPermitted(previous.intent, message.evidence, previous.heldRelease)
                ? {
                    detail: "The action for the queued duty message is no longer permitted.",
                    check: "mandate" as const,
                  }
                : undefined);
            if (refusal) {
              this.outbound.refuseQueuedRelease(message, refusal);
              continue;
            }
            this.dutyExecutor().sent(duty.id, previous.id, conversation);
            outbound.push(this.outboundFromEntry(previous, message));
            continue;
          }
        }
        const input: JsonObject =
          duty.kind === "inform-onward"
            ? { subject: duty.subject ?? "", items: duty.items, onward: true }
            : { duty: duty.id, event: duty.event ?? "" };
        const result = await this.start({
          conversation,
          peer: duty.recipient,
          configuration: this.options.accepted[0],
          discover: false,
          plan: {
            type: "invoke",
            operation: { id: operation, version: "0.1" },
            models: [],
            input,
            basis: { kind: "represented" },
            purpose: "urn:purpose:duties",
          },
        });
        outbound.push(...result.outbound);
        const sent = result.outbound[0];
        if (sent) this.dutyExecutor().sent(duty.id, sent.id, sent.message.conversation);
      }
      this.persist();
      return this.result("local", { outbound });
    });
  }

  private notificationFor(duty: RuntimeState["notificationDuties"][string]) {
    const recipient = this.options.gates?.notificationRecipients?.[duty.recipient];
    if (!recipient || (duty.recipient === "principal" && recipient.party !== this.identity.party))
      return undefined;
    return Object.values(this.state.outbox).find((entry) => {
      if (entry.conversation !== derivedUrn("notification", duty.id)) return false;
      const message = peekWire(entry.wire);
      return (
        message?.kind === "invoke" &&
        message.from.actor === this.identity.actor &&
        message.to?.actor === recipient.actor &&
        message.to.party === recipient.party &&
        message.body.operation.id === "urn:op:duty-notification" &&
        message.body.purpose === "urn:purpose:emergency-notification" &&
        digestOf(message.body.input) === digestOf({ rule: duty.rule, use: duty.use })
      );
    });
  }

  notificationDuties() {
    let changed = false;
    for (const duty of Object.values(this.state.notificationDuties)) {
      if (duty.status === "pending") {
        const sent = this.notificationFor(duty);
        if (sent) {
          changed = true;
          duty.status =
            Date.parse(sent.createdAt) <= Date.parse(duty.due) ? "discharged" : "failed";
          duty.at = sent.createdAt;
          duty.message = sent.id;
          this.record({
            type: duty.status === "discharged" ? "duty-discharged" : "duty-failed",
            ...duty,
            ...this.inConversation(sent.conversation),
          });
        }
      }
      if (duty.status === "pending" && deadlineMissed(duty.due, this.now())) {
        changed = true;
        duty.status = "failed";
        const entry = this.record({ type: "duty-failed", ...duty, at: this.now() });
        this.options.gates?.sink?.emit({
          part: "record",
          kind: "record",
          ...this.linkedRecord(entry),
          caption: `Failed notification duty ${duty.id}, due ${duty.due}.`,
        });
      }
    }
    if (changed) this.persist();
    return copyData(Object.values(this.state.notificationDuties));
  }

  dischargeNotifications(): Promise<StepResult> {
    if (this.inbound.roots) return Promise.resolve(this.unsupportedRoots());
    this.notificationWork ??= this.dischargeNotificationDuties().finally(() => {
      this.notificationWork = undefined;
    });
    return this.notificationWork;
  }

  private async dischargeNotificationDuties(): Promise<StepResult> {
    const outbound: OutboundMessage[] = [];
    this.notificationDuties();
    for (const duty of Object.values(this.state.notificationDuties)) {
      if (duty.status === "discharged" || duty.message) continue;
      const peer = this.options.gates?.notificationRecipients?.[duty.recipient];
      if (!peer || (duty.recipient === "principal" && peer.party !== this.identity.party)) continue;
      const notificationConversation = derivedUrn("notification", duty.id);
      const previous = this.notificationFor(duty);
      if (previous) {
        duty.status = "discharged";
        duty.at = previous.createdAt;
        duty.message = previous.id;
        this.record({
          type: "duty-discharged",
          ...duty,
          ...this.inConversation(notificationConversation),
        });
        this.persist();
        continue;
      }
      const result = await this.startInvocation({
        conversation: notificationConversation,
        peer,
        operation: { id: "urn:op:duty-notification", version: "0.1" },
        input: { rule: duty.rule, use: duty.use },
        basis: { kind: "represented" },
        purpose: "urn:purpose:emergency-notification",
        models: [],
      });
      if (result.outbound.length) {
        const late = duty.status === "failed";
        duty.status = late ? "failed" : "discharged";
        duty.at = this.now();
        duty.message = result.outbound[0]?.id;
        const entry = this.record({
          type: late ? "duty-late-notification" : "duty-discharged",
          ...duty,
          ...this.inConversation(notificationConversation),
        });
        this.options.gates?.sink?.emit({
          part: "record",
          kind: "record",
          ...this.linkedRecord(entry),
          caption: `Notification duty ${duty.id} discharged at ${duty.at} by message ${duty.message}.`,
        });
        outbound.push(...result.outbound);
        this.persist();
      }
    }
    return this.result("local", { outbound });
  }

  /** Record an effect as `planned` (definitely not attempted) if not already known. */
  private planEffect(
    ownerId: Iri,
    plan: EffectPlan,
    basis: Iri,
    emailChallenge?: EmailChallenge,
    closedBy?: Iri,
  ): EffectState {
    const existing = this.state.effects[plan.key];
    if (existing) return existing;
    const planned: EffectState = {
      key: plan.key,
      adapter: plan.adapter,
      activity: this.newId(),
      conversation: ownerId,
      basis,
      params: copyData(plan.params),
      intentDigest: actionDigest(plan.intent),
      activityType: plan.activityType,
      status: "planned",
      attempts: 0,
      receiptSent: !plan.receipt,
      ...(emailChallenge ? { emailChallenge } : {}),
      ...(closedBy ? { closedBy } : {}),
      startedAt: this.now(),
    };
    this.state.effects[plan.key] = planned;
    this.setDomain(`_effectIntent:${plan.key}`, plan.intent as unknown as Json, ownerId);
    return planned;
  }

  /** Rebuild the plan of a recorded effect (for recovery). */
  private planOf(effect: EffectState): EffectPlan | undefined {
    if (effect.erasedParamsDigest) return;
    const intent = this.findEffectIntent(effect);
    if (!intent) return undefined;
    return {
      adapter: effect.adapter,
      key: effect.key,
      params: effect.params as JsonObject,
      intent,
      activityType: effect.activityType ?? "unknown",
      ...(effect.receiptSent ? {} : { receipt: { final: true } }),
    };
  }

  private async callAdapter(
    key: string,
    op: () => Promise<EffectResult>,
    what: string,
  ): Promise<EffectResult> {
    const ms = this.options.effectTimeoutMs ?? DEFAULT_EFFECT_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // A timed-out adapter can still be running after the runtime has returned.
      this.executingEffects.set(key, (this.executingEffects.get(key) ?? 0) + 1);
      const call = async () => {
        try {
          return await op();
        } finally {
          const count = this.executingEffects.get(key) ?? 1;
          if (count === 1) this.executingEffects.delete(key);
          else this.executingEffects.set(key, count - 1);
        }
      };
      const result = await Promise.race([
        call(),
        new Promise<EffectResult>((resolve) => {
          timer = setTimeout(
            () => resolve({ conclusion: "uncertain", reason: `${what} timed out after ${ms} ms` }),
            ms,
          );
        }),
      ]);
      // The words of the adapter are the detail, never the reason.
      return result.conclusion === "completed"
        ? result
        : { ...result, reason: UNSUCCESSFUL[result.conclusion], detail: result.reason };
    } catch (error) {
      const detail = `${what} error: ${(error as Error).message}`;
      return { conclusion: "uncertain", reason: UNSUCCESSFUL.uncertain, detail };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private refuseSingleUseEffect(
    plan: EffectPlan,
    reason: string,
    blocked?: import("../trust/resolver.js").Resolution,
  ): false {
    for (const verdict of this.outbound.rejectEffect(plan.intent, reason, blocked))
      this.record(verdict);
    this.record({
      type: "single-use-effect-refusal",
      effect: plan.key,
      ...this.inConversation(plan.intent.conversation),
      reason,
      at: this.now(),
    });
    return false;
  }

  /** The redemptions that this effect needs, with the end of each answer that they rely on. */
  private async redeemForEffect(
    plan: EffectPlan,
    rules: NonNullable<GateContext["singleUse"]>["actions"],
    allowed: () => boolean,
  ): Promise<{ readonly ends: readonly (string | undefined)[] } | false> {
    const ends: (string | undefined)[] = [];
    const gates = this.options.gates;
    const policy = gates?.singleUse;
    if (!rules.length) return { ends };
    const fail = (reason: string) => this.refuseSingleUseEffect(plan, reason);
    const key = this.keysByAlg.get("EdDSA");
    if (!key || !this.identity.party || !policy) return fail("not-authorised");
    if (!allowed()) return false;
    for (const rule of rules) {
      if (plan.intent.parameters.item !== rule.item) return fail("evidence-invalid");
      if (rule.parametersDigest && digestOf(plan.intent.parameters) !== rule.parametersDigest)
        return fail("terms-digest-mismatch");
      const service = policy.registers[rule.register];
      if (!service || service.identity !== rule.register) return fail("lookup-failed");
      const digest = actionDigest(plan.intent);
      // One redemption carries one effect, so an earlier attempt of the same action used it up.
      const spent = Object.values(this.state.effects).some(
        ({ key, intentDigest, attempts }) =>
          key !== plan.key && intentDigest === digest && attempts > 0,
      );
      for (const operation of ["status", rule.operation] as const) {
        const request = {
          type: "SingleUseRequest",
          id: this.newId(),
          actor: this.identity.actor,
          party: this.identity.party,
          item: rule.item,
          operation,
          at: this.now(),
          purpose: plan.intent.purpose,
          for: digest,
          evidence: [...policy.evidence],
          acceptances: [...policy.acceptances],
        };
        let answer: import("../mechanisms/single-use.js").RegisterResult;
        try {
          const token = await signCompact(key, "awp-single-use-request+jws", request);
          if (!allowed()) return false;
          answer = await service.request(token);
        } catch {
          return allowed() && fail("lookup-failed");
        }
        if (!allowed()) return false;
        if (!answer.ok) return fail(answer.reason);
        const checked = await verifyStatement(answer.jws, {
          trust: this.trust,
          typ: TYP.statement,
          role: "issuer",
          schema: singleUseStatusSchema,
          limits: this.limits,
          at: this.now(),
          verifier: this.identity.actor,
        });
        if (!allowed()) return false;
        this.record(checked.verification);
        const status = checked.payload;
        if (
          !status ||
          checked.signer?.subject !== rule.register ||
          status.issuer !== rule.register ||
          status.subject !== rule.item
        )
          return fail("evidence-invalid");
        // An instant can be finer than a millisecond, so both are compared as they were stated.
        const from = instantNanoseconds(status.asOf);
        const now = instantNanoseconds(this.now());
        const maxAge = secondsToNanoseconds(rule.maxAgeSeconds);
        if (from === undefined || now === undefined || now < from || now - from > maxAge)
          return fail("lookup-failed");
        // The end of a wait for the record, in whole milliseconds and never late.
        ends.push(instantOf(Number((from + maxAge) / 1_000_000n)));
        const redeemed =
          status.status === "redeemed" &&
          status.redeemedBy === this.identity.party &&
          status.for === digest;
        // A wait for the record or a restart can come after this effect redeemed the item.
        const earlier = operation === "status" && redeemed && !spent;
        if (operation === "status" && !earlier && ["redeemed", "withdrawn"].includes(status.status))
          return fail("status-withdrawn");
        if (operation !== "status" && !redeemed) return fail("evidence-invalid");
        this.record({
          type: "single-use-answer",
          effect: plan.key,
          ...this.inConversation(plan.intent.conversation),
          statement: status,
          jws: answer.jws,
          at: this.now(),
        });
        this.persist();
        if (earlier) break;
      }
    }
    return { ends };
  }

  /** Why an effect without its record ends. The gate has decided, unless the principal did. */
  private missingRecord(intent: ActionIntent): string {
    if (!this.stopped) return "record-unavailable";
    const reason = "stopped-by-principal";
    for (const verdict of this.outbound.rejectEffect(intent, reason)) this.record(verdict);
    return reason;
  }

  private effectAuthorityRefusal(
    plan: EffectPlan,
    authorities: readonly Iri[],
    registers?: ReadonlySet<Iri>,
  ): string | undefined {
    if (this.outboundRoots) {
      const result = this.outboundRoots.current();
      if (result?.verdict !== "pass") return result?.reason ?? "lookup-failed";
    }
    const refusal = this.outbound.checkAuthorityBlocks(authorities, this.now(), (party) =>
      registers?.has(party)
        ? `May the agent rely on ${party} to manage this single-use item?`
        : undefined,
    );
    if (!refusal) return undefined;
    const reason = "source-not-authoritative";
    if (registers?.size) this.refuseSingleUseEffect(plan, reason, refusal.block);
    else
      for (const verdict of this.outbound.rejectEffect(plan.intent, reason, refusal.block))
        this.record(verdict);
    return refusal.detail;
  }

  private useApproval(intent: ActionIntent, always = false): void {
    const gate = this.options.gates;
    const digest = actionDigest(intent);
    const orgApprovals = this.state.organisationApprovals[digest] ?? [];
    if (
      !always &&
      !this.outboundRoots &&
      intent.action !== "pay" &&
      !gate?.personDecisions?.some((p) => p.action === intent.action) &&
      !(gate?.email && intent.operation === "urn:op:email") &&
      !this.state.relianceBindings[digest] &&
      !orgApprovals.length
    )
      return;
    const approval = this.state.approvals[digest];
    if (approval && !this.state.usedApprovals[approval.id]) {
      this.record({
        type: "approval-consumed",
        ...this.inConversation(intent.conversation),
        id: approval.id,
        actionDigest: digest,
      });
      this.state.usedApprovals[approval.id] = true;
    }
    for (const org of orgApprovals) this.state.usedApprovals[org.id] = true;
  }

  private async publicationMatches(adapter: EffectAdapter, plan: EffectPlan): Promise<boolean> {
    if (!adapter.publicationRecipient) return true;
    if (digestOf(plan.params) !== digestOf(plan.intent.parameters)) return false;
    const recipient = adapter.publicationRecipient(
      ActionIntentNode.toNode({
        ...plan.intent,
        parameters: plan.intent.parameters,
      }).parameters,
    );
    const { evidence, items } = plan.params;
    if (
      plan.intent.action !== "distribute" ||
      !recipient ||
      recipient !== plan.intent.recipient ||
      Object.keys(plan.params).some((key) => !["host", "evidence", "items"].includes(key)) ||
      !Array.isArray(items) ||
      !Array.isArray(evidence) ||
      !items.length ||
      items.length !== evidence.length
    )
      return false;
    for (const [index, jws] of items.entries()) {
      if (typeof jws !== "string" || typeof evidence[index] !== "string") return false;
      const id = String(evidence[index]);
      const fact = this.gateMemory.facts.get(id);
      if (!fact?.digest || fact.compactProofDigest !== digestOf(jws)) return false;
      const verify = (role: "issuer" | "party") =>
        verifyStatement(jws, {
          trust: this.trust,
          typ: TYP.statement,
          role,
          schema: claimSchema,
          limits: this.limits,
          verifier: this.identity.actor,
          at: this.now(),
        });
      let checked = await verify("issuer");
      if (checked.verification.outcome === "unknown-key") checked = await verify("party");
      const claim = checked.payload;
      if (
        !claim ||
        checked.signer?.subject !== claim.issuer ||
        claim.id !== id ||
        digestOf(decodeCompactPayload(jws)) !== fact.digest
      )
        return false;
    }
    return true;
  }

  private recordEvidenceFor(adapter: EffectAdapter, plan: EffectPlan) {
    if (plan.intent.action !== "distribute") return undefined;
    const parameters = ActionIntentNode.toNode(plan.intent).parameters;
    return this.recordDisclosures(parameters, plan.intent, adapter.recordRangeOnly === true);
  }

  private effectNeedsBinding(intent: ActionIntent, owner: Iri): boolean {
    let match: MatchedMandatePermission | undefined;
    const decision = this.mandateDecision(intent, this.now(), new Map(), (permission) => {
      match = permission;
    });
    if (decision.outcome === "approval-required" || match?.rule.approvals) return true;
    if (decision.outcome !== "permit") return false;
    const budget = this.taskBudget(owner);
    return this.outbound.effectMayNeedStepUp(
      intent,
      match,
      budget.steps >= this.limits.maxStepsPerTask ||
        budget.actions.length >= this.limits.maxActionsPerTaskWindow,
    );
  }

  private pendingEffectMatches(pending: PendingAction, plan: EffectPlan): boolean {
    const saved = this.state.effects[plan.key];
    return (
      !!saved &&
      saved.conversation === pending.conversation &&
      plan.intent.effectAdapter !== undefined &&
      actionDigest(plan.intent) === actionDigest(pending.intent) &&
      this.effectPlanMatches(plan, saved)
    );
  }

  private bindEffectPlan(plan: EffectPlan): EffectPlan | undefined {
    const parametersDigest = digestOf(plan.params);
    const intent = { ...plan.intent, effectAdapter: plan.adapter };
    if (parametersDigest === digestOf(intent.parameters)) return { ...plan, intent };
    // Support references are consumed by the gate. When omitted by the executor,
    // the signed action still binds them and separately commits to the adapter input.
    const { support, ...parameters } = intent.parameters;
    const effectParametersDigest =
      Array.isArray(support) && parametersDigest === digestOf(parameters)
        ? parametersDigest
        : this.localEffectInputDigest(plan);
    return effectParametersDigest
      ? { ...plan, intent: { ...intent, effectParametersDigest } }
      : undefined;
  }

  private localEffectInputDigest(plan: EffectPlan): string | undefined {
    // A local use can have separate policy facts and adapter arguments. Bind both, including
    // the key some adapters use to resolve their endpoint, and reject conflicting shared facts.
    if (
      plan.intent.action !== "use" ||
      this.state.tasks[plan.intent.conversation]?.effectKey !== plan.key ||
      Object.entries(plan.params).some(
        ([key, value]) =>
          Object.hasOwn(plan.intent.parameters, key) &&
          digestOf(plan.intent.parameters[key]) !== digestOf(value),
      )
    )
      return undefined;
    return digestOf({ key: plan.key, params: plan.params });
  }

  private effectBindingMatches(plan: EffectPlan): boolean {
    const { effectAdapter, effectParametersDigest } = plan.intent;
    if (!effectAdapter) return effectParametersDigest === undefined;
    const { support, ...parameters } = plan.intent.parameters;
    const actual = digestOf(plan.params);
    return (
      effectAdapter === plan.adapter &&
      (effectParametersDigest === undefined
        ? actual === digestOf(plan.intent.parameters)
        : (Array.isArray(support) &&
            actual === effectParametersDigest &&
            actual === digestOf(parameters)) ||
          effectParametersDigest === this.localEffectInputDigest(plan))
    );
  }

  /** Some protocol approvals cover the agreement that prescribes a fixed adapter call. */
  private agreementBindsEffect(plan: EffectPlan, owner: Iri, basis: Iri): boolean {
    const { intent } = plan;
    const approval = this.usableOwnerApproval(intent, this.now(), false);
    const binding = approval?.releaseBinding;
    const agreement = this.state.agreements[basis];
    if (
      !binding ||
      (binding.kind !== "propose" && binding.kind !== "accept") ||
      !agreement ||
      intent.conversation !== owner ||
      this.state.conversations[owner]?.agreement !== basis
    )
      return false;

    const offer = this.retainedMessageViews.get(agreement.offer);
    const accept = this.retainedMessageViews.get(agreement.acceptance);
    if (offer?.kind !== "propose" || accept?.kind !== "accept") return false;
    const { terms, termsDigest, operation } = offer.body;
    const { selection } = accept.body;
    const outbound = binding.kind === "propose" ? offer : accept;
    const peer = binding.kind === "propose" ? accept : offer;
    if (
      offer.conversation !== owner ||
      accept.conversation !== owner ||
      accept.body.proposal !== offer.id ||
      accept.body.termsDigest !== termsDigest ||
      accept.body.agreement !== basis ||
      derivedUrn("agreement", { proposal: offer.id, termsDigest, selection: selection ?? null }) !==
        basis ||
      digestOf(terms) !== termsDigest ||
      intent.parameters.termsDigest !== termsDigest ||
      intent.operation !== operation.id ||
      outbound.from.actor !== this.identity.actor ||
      outbound.from.onBehalfOf !== this.identity.party ||
      this.state.recordMessages[outbound.id]?.direction !== "out" ||
      this.state.recordMessages[peer.id]?.direction !== "in" ||
      !intent.recipient ||
      intent.recipient !== peer.from.onBehalfOf ||
      !checkApprovalRelease({
        message: { live: outbound },
        intent: ActionIntentNode.toNode(intent),
        binding,
        termsDigest,
      })
    )
      return false;

    if (
      operationKey(operation) === operationKey(SCHEDULE_OP) &&
      plan.adapter === CALENDAR_ADAPTER
    ) {
      const meeting = meetingTermsSchema.safeParse(terms);
      if (!meeting.success) return false;
      const fee =
        outbound.kind === "accept" &&
        meeting.data.fee.payableBy === "acceptor" &&
        meeting.data.fee.amount > 0;
      const params = calendarHoldInput(meeting.data, selection, owner);
      return (
        intent.purpose === PURPOSE.scheduling &&
        intent.action === (fee ? "compensate" : "use") &&
        intent.target === (fee ? PAYMENT_OP : SCHEDULE_OP.id) &&
        plan.key === derivedUrn("domain-item", { agreement: basis, actor: this.identity.actor }) &&
        params !== undefined &&
        digestOf(params) === digestOf(plan.params)
      );
    }
    if (
      outbound.kind === "accept" &&
      operationKey(operation) === operationKey(VALUATION_OP) &&
      plan.adapter === PAYMENT_INSTRUCTION_ADAPTER &&
      intent.purpose === PURPOSE.mortgageApplication &&
      intent.action === "compensate" &&
      intent.target === PAYMENT_OP &&
      plan.key === derivedUrn("domain-item", { agreement: basis, item: "fee" })
    ) {
      const params = valuationFeeInput(terms, intent.recipient);
      return (
        params !== undefined &&
        params.amount === intent.parameters.amount &&
        params.currency === intent.parameters.currency &&
        digestOf(params) === digestOf(plan.params)
      );
    }
    return false;
  }

  private effectPlanMatches(plan: EffectPlan, saved: EffectState): boolean {
    return (
      plan.adapter === saved.adapter &&
      digestOf(plan.params) === digestOf(saved.params) &&
      actionDigest(plan.intent) === saved.intentDigest &&
      this.effectBindingMatches(plan)
    );
  }

  private effectBindingRefusal(plan: EffectPlan, saved: EffectState): boolean {
    const current = this.state.effects[plan.key];
    const intent = current && this.findEffectIntent(current);
    if (
      current &&
      intent &&
      actionDigest(intent) === current.intentDigest &&
      this.effectPlanMatches(plan, current) &&
      this.effectPlanMatches(plan, saved)
    )
      return false;
    for (const verdict of this.outbound.rejectEffect(plan.intent, "approval-mismatch"))
      this.record(verdict);
    return true;
  }

  private finalEffectCheck(
    plan: EffectPlan,
    saved: EffectState,
    withdrawal: { grant: PodGrant; reason: "principal" | "expiry" } | undefined,
    recordContent?: ReadonlyMap<string, ContextItem>,
  ): string | { approvalCurrent: () => boolean } {
    if (this.effectBindingRefusal(plan, saved)) return "approval-mismatch";

    const { intent } = plan;
    const digest = actionDigest(intent);
    const reject = (reason: string) => {
      for (const verdict of this.outbound.rejectEffect(intent, reason)) this.record(verdict);
      return reason;
    };
    if (this.stopped) return reject("stopped-by-principal");
    const agreement = this.effectAgreementRefusal(saved);
    if (agreement) return reject(agreement.reason);
    const unshown = withdrawal ? undefined : this.statusAnswers?.refusal(digest);
    if (unshown) {
      for (const verdict of this.outbound.rejectEffect(intent, unshown.reason, undefined, unshown))
        this.record(verdict);
      return unshown.reason;
    }
    if (this.state.organisationApprovals[digest]?.some((a) => a.actionDigest !== digest))
      return reject("approval-mismatch");

    const at = this.now();
    const { decision, matched, answer } = this.actionDecision(intent, at, withdrawal, false, true);
    const adapter = this.effectAdapters.get(plan.adapter);
    this.recordReleaseDigest =
      adapter?.releasesRecord || adapter?.purposeScoped ? digest : undefined;
    this.recordReleaseContent = recordContent;
    const retry = saved.status === "attempting";
    let release: ReturnType<OutboundGate["checkEffectRelease"]>;
    try {
      release = this.outbound.checkEffectRelease(
        intent,
        decision,
        this.releaseEvidence(),
        this.releaseBudget(
          intent,
          saved.conversation,
          this.budgetExceeded(saved.conversation, false, at),
        ),
        retry ? undefined : answer,
        !retry,
        matched,
        plan.key,
        adapter?.plainTextEmail && typeof plan.params.text === "string"
          ? { text: plan.params.text, approved: answer?.decision === "approve" }
          : undefined,
      );
    } finally {
      this.recordReleaseDigest = undefined;
      this.recordReleaseContent = undefined;
    }
    if (this.stopped) return reject("stopped-by-principal");
    if (release.outcome !== "go" || release.decision.outcome !== "permit") {
      if (release.outcome === "ask-principal" || (decision.approval && answer?.decision === "deny"))
        return reject("approval-denied");
      const failed = release.verdicts.findLast(
        ({ verdict, reason }) => reason && (verdict === "fail" || verdict === "indeterminate"),
      );
      return reject(failed?.reason ?? release.decision.reason);
    }
    if (
      !intent.effectAdapter &&
      (release.designatedApprovalRequired ||
        (release.ownerApprovalRequired &&
          !this.agreementBindsEffect(plan, saved.conversation, saved.basis)))
    )
      return reject("approval-mismatch");

    if (release.paymentRule) this.movePaymentReservation(plan, release.paymentRule, at);
    const blocked = this.effectAgreementRefusal(saved);
    if (blocked) return blocked.reason;
    return {
      approvalCurrent: this.approvalCurrent(
        intent,
        release.designatedApprovalRequired
          ? this.outbound.actionApprovalRule(intent, matched, at, plan.key)
          : undefined,
        release.ownerApprovalRequired,
      ),
    };
  }

  /** The write-ahead save can cross a deadline or observe a principal stop. */
  private effectRunRefusal(effect: EffectState, approvalCurrent: () => boolean) {
    if (this.stopped) return "stopped-by-principal";
    const agreement = this.effectAgreementRefusal(effect);
    if (agreement) return agreement.reason;
    if (!approvalCurrent()) return "approval-denied";
  }

  /** Recheck this release's approvals with the keys already resolved by this step. */
  private approvalCurrent(intent: ActionIntent, rule?: ApprovalsRule, owner = false) {
    const actors = this.currentApprovalActors;
    const approval = owner ? this.usableOwnerApproval(intent, this.now(), true) : undefined;
    return () =>
      (!owner ||
        (!!approval && this.usableOwnerApproval(intent, this.now(), true)?.id === approval.id)) &&
      (!rule ||
        this.designatedApprovals(intent, rule, this.now(), { allowUsed: true, actors }).state ===
          "pass");
  }

  /** Charge the payment to the rule and calendar month that actually authorised execution. */
  private movePaymentReservation(plan: EffectPlan, rule: Iri, at: string): void {
    const reservation = this.state.paymentReservations[plan.key];
    if (!reservation) return;
    const period = periodKey(rule, String(plan.intent.parameters.currency), at);
    if (period === reservation.period) return;
    const { amountMinor } = reservation;
    // Validate both sides before changing either balance or recording a release.
    const oldTotal = checkedPaymentTotal(
      this.state.paymentTotals[reservation.period]! - amountMinor,
    );
    const totalMinor = checkedPaymentTotal((this.state.paymentTotals[period] ?? 0) + amountMinor);
    if (oldTotal === 0) delete this.state.paymentTotals[reservation.period];
    else this.state.paymentTotals[reservation.period] = oldTotal;
    this.record({
      type: "payment-reservation-released",
      releaseId: plan.key,
      ...this.inConversation(plan.intent.conversation),
      period: reservation.period,
      amountMinor,
      totalMinor: oldTotal,
      reason: "mandate-changed",
      at,
    });
    this.state.paymentTotals[period] = totalMinor;
    this.state.paymentReservations[plan.key] = { ...reservation, period };
    this.record({
      type: "payment-reserved",
      releaseId: plan.key,
      ...this.inConversation(plan.intent.conversation),
      rule,
      period,
      amountMinor,
      totalMinor,
      at,
    });
  }

  private async prepareEffect(intent: ActionIntent) {
    const roots = this.outboundRoots!;
    const reason = await roots.prepare(
      intent.conversation,
      { party: intent.recipient },
      intent.operation,
      intent.purpose,
      this.releaseEvidence(),
      intent.recipient,
      "party",
    );
    if (
      reason ||
      (intent.recipientKey && roots.current()?.verdict === "pass" && !roots.matches(intent))
    )
      throw new RejectError(
        reason ?? "approval-mismatch",
        "The effect recipient is not established.",
      );
    return roots.bind(intent);
  }

  private async runPlannedEffect(
    conversation: Iri,
    plan: EffectPlan,
    basis: Iri,
    outbound: OutboundMessage[],
  ) {
    try {
      outbound.push(...(await this.runEffect(conversation, plan, basis)));
    } catch (error) {
      if (
        !this.commitments02(conversation) ||
        error === this.lostWrite ||
        error instanceof RecordRecovered
      )
        throw error;
      this.recordAcceptanceFailure(plan.key, conversation, this.failureReason(error));
    }
  }

  private async runEffect(
    ownerId: Iri,
    plan: EffectPlan,
    ...rest: [basis: Iri, newChallenge?: EmailChallenge, bindingHold?: boolean]
  ): Promise<OutboundMessage[]> {
    if (this.outboundRoots) {
      const intent = await this.prepareEffect(plan.intent);
      plan = { ...plan, intent };
    }
    return this.evaluated(actionDigest(plan.intent), () =>
      this.releaseEffect(ownerId, plan, ...rest),
    );
  }

  private effectAgreementRefusal(effect: Pick<EffectState, "conversation" | "basis" | "adapter">) {
    const name =
      this.state.conversations[effect.conversation]?.agreement ??
      (this.state.agreements[effect.basis] ? effect.basis : undefined);
    if (name && effect.adapter !== POD_ACCESS_ADAPTER)
      return this.agreementRefusal(name, effect.conversation);
  }

  private async releaseEffect(
    ownerId: Iri,
    plan: EffectPlan,
    basis: Iri,
    newChallenge?: EmailChallenge,
    bindingHold = false,
  ): Promise<OutboundMessage[]> {
    if (this.rejectUnlistedEffect(plan)) return [];
    if (this.stopped) {
      this.authorise(plan.intent, false, [], undefined, ownerId);
      return [];
    }
    plan = copyData(plan);
    const savedBeforeChecks = this.state.effects[plan.key];
    const agreement = this.effectAgreementRefusal({
      conversation: ownerId,
      basis,
      adapter: plan.adapter,
    });
    if (agreement) {
      const planned = savedBeforeChecks ?? this.planEffect(ownerId, plan, basis);
      if (agreement.reason === "pending-agreement") return [];
      for (const verdict of this.outbound.rejectEffect(plan.intent, agreement.reason))
        this.record(verdict);
      return this.conclude(
        planned,
        { conclusion: "not-executed", reason: agreement.reason },
        "direct-response",
      );
    }
    if (savedBeforeChecks && !bindingHold && !this.effectPlanMatches(plan, savedBeforeChecks)) {
      for (const verdict of this.outbound.rejectEffect(plan.intent, "approval-mismatch"))
        this.record(verdict);
      return [];
    }
    if (
      !plan.intent.effectAdapter &&
      this.effectNeedsBinding(plan.intent, ownerId) &&
      !this.agreementBindsEffect(plan, ownerId, basis)
    ) {
      // Preserve earlier gate refusals when this new proposal cannot be bound.
      // Without an agreed adapter call, an approval requires a direct binding.
      plan = this.bindEffectPlan(plan) ?? plan;
    }
    if (!this.effectBindingMatches(plan)) {
      for (const verdict of this.outbound.rejectEffect(plan.intent, "approval-mismatch"))
        this.record(verdict);
      return [];
    }
    const existingChallenge = savedBeforeChecks?.emailChallenge;
    const boundary = this.effectAdapters.get(plan.adapter);
    const withdrawal =
      plan.adapter === POD_ACCESS_ADAPTER ? this.withdrawalEffectDuty(plan) : undefined;
    if (plan.adapter === POD_ACCESS_ADAPTER && !withdrawal) {
      for (const verdict of this.outbound.rejectEffect(plan.intent, "not-authorised"))
        this.record(verdict);
      return [];
    }
    if (boundary?.bindsParameters || boundary?.plainTextEmail || boundary?.publicationRecipient) {
      if (digestOf(plan.params) !== digestOf(plan.intent.parameters)) {
        for (const verdict of this.outbound.rejectEffect(plan.intent, "not-authorised"))
          this.record(verdict);
        return [];
      }
    }
    if (boundary && !(await this.publicationMatches(boundary, plan))) {
      for (const verdict of this.outbound.rejectEffect(plan.intent, "evidence-invalid"))
        this.record(verdict);
      return [];
    }
    let emailContext: { text: string; approved: boolean } | undefined;
    if (boundary?.plainTextEmail) {
      const email = emailEnvelopeSchema.safeParse(plan.params);
      if (
        !email.success ||
        plan.intent.operation !== "urn:op:email" ||
        plan.intent.action !== "distribute" ||
        email.data.to !== plan.intent.recipient ||
        email.data.purpose !== plan.intent.purpose ||
        email.data.from !== this.options.gates?.email?.from ||
        !email.data.text.endsWith(this.emailFooter()) ||
        !(await this.checkEmailPin(email.data.to, email.data.purpose))
      ) {
        for (const verdict of this.outbound.rejectEffect(plan.intent, "source-unknown"))
          this.record(verdict);
        return [];
      }
      const approved = this.usableOwnerApproval(plan.intent) !== undefined;
      // The context checks run inside the release, in the ordered position of disclosure and
      // data terms (CORE-C-1c).
      emailContext = { text: email.data.text, approved };
    }
    let recordContent: ReadonlyMap<string, ContextItem> | undefined;
    if (boundary?.releasesRecord) {
      if (boundary.recordRecipient !== plan.intent.recipient) {
        for (const verdict of this.outbound.rejectEffect(plan.intent, "not-authorised"))
          this.record(verdict);
        return [];
      }
      if (digestOf(plan.params) !== digestOf(plan.intent.parameters)) {
        for (const verdict of this.outbound.rejectEffect(plan.intent, "not-authorised"))
          this.record(verdict);
        return [];
      }
      const record = await this.recordEvidenceFor(boundary, plan);
      if (!record) {
        for (const verdict of this.outbound.rejectEffect(plan.intent, "evidence-invalid"))
          this.record(verdict);
        return [];
      }
      const { evidence, content } = record;
      recordContent = content;
      plan = {
        ...plan,
        params: { ...plan.params, evidence },
        intent: { ...plan.intent, parameters: { ...plan.intent.parameters, evidence } },
      };
    }
    if (!this.outbound.checkEffect(plan.intent, plan.params)) return [];
    // The checks above verified these fields as signed documents, for exactly these parameters.
    if (boundary?.releasesRecord || boundary?.publicationRecipient)
      this.effectDocuments.set(
        actionDigest(plan.intent),
        boundary.releasesRecord ? ["request", "proofGrants"] : ["items"],
      );
    const existing = this.state.effects[plan.key];
    if (existing?.status === "concluded") return []; // idempotent: already done
    if (existing?.status === "attempting") return this.reconcileOne(existing);
    let planned = this.planEffect(
      ownerId,
      plan,
      basis,
      boundary?.plainTextEmail ? newChallenge : undefined,
    );
    // Preparation may enrich a previously written, never-attempted plan with retained evidence.
    if (existing && !this.effectPlanMatches(plan, existing)) {
      planned = {
        ...planned,
        params: copyData(plan.params),
        intentDigest: actionDigest(plan.intent),
      };
      this.state.effects[plan.key] = planned;
      this.setDomain(`_effectIntent:${plan.key}`, plan.intent as unknown as Json, ownerId);
    }
    const scoped = this.effectAdapters.get(plan.adapter);
    this.recordReleaseDigest =
      scoped?.releasesRecord || scoped?.purposeScoped ? actionDigest(plan.intent) : undefined;
    this.recordReleaseContent = recordContent;
    this.outbound.holdEmailContext(emailContext);
    const authorization = withdrawal?.grant && {
      grant: withdrawal.grant,
      reason: plan.params.reason === "expiry" ? ("expiry" as const) : ("principal" as const),
    };
    if (authorization) this.statusAnswers?.notNeeded(plan.intent);
    else if (this.statusAnswers) await this.statusAnswers.readAction(plan.intent, ownerId);
    let decision: ReturnType<AgentRuntime["authorise"]>;
    try {
      decision = this.authorise(plan.intent, false, [], authorization, ownerId);
    } finally {
      this.outbound.holdEmailContext(undefined);
      this.recordReleaseDigest = undefined;
      this.recordReleaseContent = undefined;
    }
    for (const verdict of this.outbound.takeEmailContextVerdicts()) this.record(verdict);
    const adapter = this.effectAdapters.get(plan.adapter);
    const expiryGrant = authorization?.reason === "expiry" && authorization.grant;
    // A due withdrawal still owes cleanup when the gate cannot authorize an attempt now.
    if (expiryGrant && (decision.outcome !== "permit" || !adapter)) return [];
    if (decision.outcome === "ask-more") return [];
    if (decision.outcome === "approval-required") {
      if (!plan.intent.effectAdapter) {
        // Other approval requirements can also hold an autonomous action.
        // Only the bound version can accept an answer.
        const bound = this.bindEffectPlan(plan);
        if (bound) return this.releaseEffect(ownerId, bound, basis, newChallenge, true);
        for (const verdict of this.outbound.rejectEffect(plan.intent, "approval-mismatch"))
          this.record(verdict);
        return this.conclude(
          planned,
          { conclusion: "not-executed", reason: "approval-mismatch" },
          "direct-response",
        );
      }
      this.park(
        ownerId,
        plan.intent,
        { type: "effect", plan, basis },
        false,
        decision.paymentBudget,
      );
      return [];
    }
    const at = this.now();
    this.record({
      type: "activity",
      id: planned.activity,
      activityType: plan.activityType,
      basis,
      effectKey: plan.key,
      actor: this.identity.actor,
      ...(this.identity.party ? { onBehalfOf: this.identity.party } : {}),
      ...this.inConversation(planned.conversation),
      startedAt: at,
      status: "intended",
    });
    if (decision.outcome !== "permit" || !adapter) {
      return this.conclude(
        planned,
        {
          conclusion: "not-executed",
          reason: adapter ? `not authorised: ${decision.reason}` : `no adapter ${plan.adapter}`,
        },
        "direct-response",
      );
    }
    const singleUseRules =
      this.options.gates?.singleUse?.actions.filter((r) => r.action === plan.intent.action) ?? [];
    const registers = new Set(singleUseRules.map(({ register }) => register));
    const authorities = [
      ...new Set([...registers, ...this.outbound.actionAuthorities(plan.intent)]),
    ];
    let authorityRefusal: string | undefined;
    const allowed = () => {
      authorityRefusal =
        this.effectAgreementRefusal(planned)?.reason ??
        this.effectAuthorityRefusal(plan, authorities, registers);
      return authorityRefusal === undefined;
    };
    const refused = (reason: string) => {
      if (expiryGrant) return [];
      return this.conclude(planned, { conclusion: "not-executed", reason }, "direct-response");
    };
    // Verify a dataset query's presented grant before the authority checks, so no await
    // separates the last check from recording the grant and invoking the adapter.
    const queryGrant =
      plan.intent.operation === DATASET_QUERY_OPERATION
        ? await this.verifyDatasetQueryGrant(plan.intent.recipient, plan.params.request)
        : undefined;
    const redeemed = await this.redeemForEffect(plan, singleUseRules, allowed);
    if (!redeemed || !allowed()) return refused(authorityRefusal ?? "single-use check refused");
    const ends = [...this.actionEnds(plan.intent), ...redeemed.ends];
    const recordReady = await this.outbound.ensureRecord(plan.key, ends);
    if (!recordReady) return refused(this.missingRecord(plan.intent));
    if (!allowed()) return refused(authorityRefusal ?? "source-not-authoritative");
    if (this.effectBindingRefusal(plan, planned)) return refused("approval-mismatch");
    const { payment, announce } = this.outbound.sealEffect(plan.intent, plan.key, plan.params);
    const releaseRecorded = await this.outbound
      .ensureRecord(plan.key, ends)
      .catch((error: unknown) => {
        payment?.release("record-unavailable");
        throw error;
      });
    if (!releaseRecorded) {
      const reason = this.missingRecord(plan.intent);
      payment?.release(reason);
      return refused(reason);
    }
    await this.refreshApprovalActors(plan.intent);
    if (!allowed()) {
      payment?.release("source-not-authoritative");
      return refused(authorityRefusal ?? "source-not-authoritative");
    }
    if (this.outboundRoots) await this.outboundRoots.refresh();
    let checked: ReturnType<AgentRuntime["finalEffectCheck"]>;
    try {
      checked = this.finalEffectCheck(plan, planned, authorization, recordContent);
    } catch (error) {
      payment?.release(this.failureReason(error));
      throw error;
    }
    if (typeof checked === "string") {
      payment?.release(checked);
      return refused(checked);
    }
    announce(() => this.recordStart(planned));
    this.commitContinuity();
    const attempting: EffectState = {
      ...planned,
      authorities,
      status: "attempting",
      attempts: planned.attempts + 1,
      startedAt: at,
    };
    if (queryGrant) this.recordDatasetQueryGrant(ownerId, queryGrant);
    if (adapter.releasesRecord) this.recordFiledRange(plan, planned.activity);
    this.state.effects[plan.key] = attempting;
    this.countAction(ownerId);
    this.persist(); // WRITE-AHEAD: the attempt (and everything before it) is durable first
    const refusal = this.effectRunRefusal(attempting, checked.approvalCurrent);
    if (refusal) {
      return this.conclude(
        attempting,
        { conclusion: "not-executed", reason: refusal },
        "direct-response",
      );
    }
    const result = await this.callAdapter(
      plan.key,
      () => adapter.execute(plan.key, effectAdapterParameters(plan)),
      "adapter",
    );
    return this.conclude(attempting, result, "direct-response");
  }

  /** Write the row of an effect's result, and show a result that is not a success. */
  private recordResult(
    effect: EffectState,
    { result, method, at, after }: NonNullable<EffectState["unrecorded"]>,
    /** The write was begun before, so its row can be there already. */
    again: boolean,
  ): void {
    // Rows past the saved head do not stay, so they are taken out before the row is looked for.
    if (again) this.writing(() => this.ensureRecordWritable());
    const about = this.decidedOn(effect);
    const said: JsonObject = {
      conclusion: result.conclusion,
      ...(result.conclusion === "completed"
        ? { observed: result.observed }
        : endingFields(
            result.conclusion,
            result.reason,
            result.detail,
            effect.attempts === 0 ? about.reason : undefined,
          )),
      method,
      at,
    };
    if (
      again &&
      this.ledger.entries().some(
        ({ seq, record }) =>
          record.type === "outcome" &&
          record.activity === effect.activity &&
          // A state saved before the head was kept has only the result to go by.
          (after === undefined
            ? Object.entries(jointLogView(said)).every(
                ([name, value]) => digestOf(record[name] ?? null) === digestOf(value ?? null),
              )
            : seq > after),
      )
    )
      return;
    const entry = this.recordEnding({
      type: "outcome",
      activity: effect.activity,
      ...this.inConversation(effect.conversation),
      ...about,
      ...said,
    });
    // CORE-OUT-9: a result that is not a success is shown as the action's result. It is not a
    // gate decision, so it never appears as one. A refused effect was never attempted.
    if (effect.status === "attempting" && result.conclusion !== "completed")
      this.options.gates?.sink?.emit({
        part: "record",
        kind: "record",
        reason: UNSUCCESSFUL[result.conclusion],
        actionDigest: effect.intentDigest,
        ...this.linkedRecord(entry),
        caption:
          result.conclusion === "uncertain"
            ? "The result of the released action is not known, and the record says so."
            : "The released action was not carried out. The record holds that result after the decision.",
      });
  }

  private async verifyDatasetQueryGrant(recipient: string | undefined, requestJws: unknown) {
    if (typeof requestJws !== "string") return;
    const verified = await verifyCompact(requestJws, {
      typ: DATASET_QUERY_TYP,
      limits: this.limits,
      allowedAlgs: ["EdDSA", "ES256"],
      resolve: (kid) => [...this.keysByAlg.values()].find((key) => key.kid === kid),
    });
    if (verified.outcome !== "valid") return;
    const parsed = datasetRequestSchema.safeParse(verified.payload);
    if (!parsed.success) return;
    const request = parsed.data;
    if (request.actor !== this.identity.actor || request.party !== this.identity.party) return;
    const grant = presentedSubjectGrant(request);
    if (!grant || grant.issuer !== recipient) return;
    return grant;
  }

  private recordDatasetQueryGrant(
    taskId: string,
    grant: NonNullable<ReturnType<typeof presentedSubjectGrant>>,
  ) {
    const key = `_presentedSubjectGrant:${grant.grant}`;
    this.setDomain(key, {
      issuer: grant.issuer,
      subject: grant.subject,
      consent: grant.consent,
    });
    this.setDomain(`${key}:${taskId}`, true, taskId);
  }

  /**
   * The conversation an entry belongs to, for a record kept by policy: its period depends on
   * it (AC-4a). Version 0.1 leaves it out of the entries that use this.
   */
  private inConversation(conversation: Iri | undefined): { conversation?: Iri } {
    return conversation !== undefined && this.keepsRecordByPolicy() ? { conversation } : {};
  }

  /** That an attempt of an effect starts, in the write of the go that allows it (CORE-E-4). */
  private recordStart({
    activity,
    activityType,
    conversation,
  }: Pick<EffectState, "activity" | "activityType"> &
    Partial<Pick<EffectState, "conversation">>): void {
    this.record({
      type: "activity",
      id: activity,
      activityType,
      ...this.inConversation(conversation),
      ...this.decided?.about,
      startedAt: this.now(),
      status: "started",
    });
  }

  /** What the entries of an effect are about, also after a restart: the action decided on. */
  private decidedOn(effect: EffectState): RowAbout {
    // A later decision about the same action is not the one that began this.
    if (effect.attempts > 0)
      return {
        ...actionSubject(effect.intentDigest),
        ...this.aboutRow(
          ({ type, id, status }) =>
            type === "activity" && id === effect.activity && status === "started",
        ),
      };
    return this.aboutAction(effect.intentDigest);
  }

  /** What the latest decision says of this action, if it is about it. */
  private aboutAction(actionDigest: string): RowAbout {
    const about = this.decided?.about;
    return about?.actionDigest === actionDigest ? about : actionSubject(actionDigest);
  }

  /**
   * Record an effect's conclusion. The receipt owed to the peer (if any) is emitted into
   * the outbox in the SAME snapshot as the conclusion, so a crash leaves either both or
   * neither; recover() re-derives whichever is missing.
   */
  private async conclude(
    { unrecorded, ...effect }: EffectState,
    result: EffectResult,
    method: "direct-response" | "reconciliation" | "recovery",
    final = result.conclusion !== "uncertain",
  ): Promise<OutboundMessage[]> {
    const at = this.now();
    if (result.conclusion === "not-executed") this.endUnfinishedRun(effect.key, undefined);
    const observed = unrecorded ?? { result, method, at, after: this.ledger.head().seq };
    if (effect.status === "attempting" && !unrecorded) {
      // Saved first: a result that was observed gets its row, also when this write is lost.
      this.state.effects[effect.key] = { ...effect, unrecorded: observed };
      this.persist();
    }
    this.recordResult(effect, observed, !!unrecorded);
    if (final && result.conclusion === "not-executed") this.releaseUnfiledRanges(effect);
    const challenge = effect.emailChallenge;
    if (challenge && result.conclusion === "completed")
      this.state.emailChallenges[canonicalJson([challenge.to, challenge.purpose])] =
        challenge.nonce;
    const status = final ? "concluded" : "attempting";
    let updated: EffectState = {
      ...effect,
      status,
      conclusion: result.conclusion,
      ...(result.conclusion === "completed" ? { observed: result.observed } : {}),
      ...(status === "concluded" ? { endedAt: at } : {}),
    };
    // The local conclusion is saved before the receipt is released, so a refused or held
    // release can never leave the effect open (sst-ans.98).
    this.state.effects[effect.key] = updated;
    const task = this.state.tasks[effect.conversation];
    if (task) {
      this.state.tasks[task.id] = {
        ...task,
        status: status === "concluded" ? "concluded" : "running",
        conclusion: result.conclusion,
        updatedAt: at,
      };
    }
    this.persist();
    const out: OutboundMessage[] = [];
    const conv = this.state.conversations[effect.conversation];
    // Under a stop nothing leaves: the receipt stays owed and recovery sends it after resume.
    if (
      !this.stopped &&
      !updated.receiptSent &&
      !(this.commitments02(effect.conversation) && this.receiptWaiting(effect.activity)) &&
      conv &&
      !isTerminal(conv.phase) &&
      !this.effectAgreementRefusal(effect)
    ) {
      if (final || !updated.uncertainReported) {
        const body = {
          ref: conv.agreementDigest ?? effect.basis,
          activity: effect.activity,
          outcome: result.conclusion,
          ...(result.conclusion === "completed" ? { observed: result.observed } : {}),
          final,
        };
        out.push(await this.emit(conv.id, "receipt", body, {}));
        updated = final
          ? { ...updated, receiptSent: true }
          : { ...updated, uncertainReported: true };
        this.state.effects[effect.key] = updated;
        this.persist();
      }
    }
    return out;
  }

  /**
   * A concluded effect's final receipt that was never sent cannot be sent once its
   * conversation has closed: a failed release (the record flush) can move the conversation
   * to `failed` before the receipt is published, and an idle expiry can close it before
   * recovery runs. Rather than drop it silently, record it once in the ledger and mark the
   * effect, so the owed receipt ends in a defined, auditable state.
   */
  private settleUnsendableReceipt(key: string): void {
    const effect = this.state.effects[key];
    if (
      !effect ||
      effect.status !== "concluded" ||
      !effect.conclusion ||
      effect.receiptSent ||
      effect.receiptDisposition
    )
      return;
    const owner = this.state.conversations[effect.conversation];
    if (!owner || !isTerminal(owner.phase)) return;
    // The row may already be there: the state save after an earlier append can fail.
    const recorded = this.ledger
      .entries()
      .some(({ record }) => record.type === "receipt-undeliverable" && record.effect === key);
    if (!recorded)
      this.record({
        type: "receipt-undeliverable",
        effect: key,
        activity: effect.activity,
        conversation: owner.id,
        phase: owner.phase,
        outcome: effect.conclusion,
        at: this.now(),
      });
    this.state.effects[key] = { ...effect, receiptDisposition: "conversation-closed" };
    this.persist();
  }

  /** When what an action relies on ends: the facts its check chose, the mandate and its approvals. */
  private actionEnds(intent: ActionIntent, heldRelease?: HeldRelease): (string | undefined)[] {
    const digest = actionDigest(intent);
    return [
      ...this.outbound.actionEnds(intent),
      this.mandate?.mandate.validUntil,
      this.state.approvals[heldRelease ? actionDigest(heldRelease.intent) : digest]?.validUntil,
      ...(this.state.organisationApprovals[digest] ?? []).map(({ validUntil }) => validUntil),
    ];
  }

  private async reconcileOne(open: EffectState): Promise<OutboundMessage[]> {
    const { unrecorded, ...effect } = open;
    if (unrecorded) {
      const { result, method } = unrecorded;
      if (result.conclusion === "completed") return this.conclude(open, result, method);
      this.recordResult(effect, unrecorded, true);
      this.state.effects[effect.key] = effect;
      this.persist();
    }
    return this.evaluated(effect.key, () => this.reconcileEffect(effect));
  }

  private async reconcileEffect(effect: EffectState): Promise<OutboundMessage[]> {
    this.selectConversation(effect.conversation);
    const intent = this.findEffectIntent(effect);
    const plan = this.planOf(effect);
    if (this.effectAgreementRefusal(effect)?.reason === "pending-agreement") return [];
    // Without its adapter the effect can never be reconciled: conclude it once as
    // uncertain, so later reconciles neither refuse it again nor leave it open (sst-ans.98).
    const unreconcilable = (reason: string) =>
      this.conclude(effect, { conclusion: "uncertain", reason }, "reconciliation", true);
    if (plan && this.effectBindingRefusal(plan, effect))
      return this.conclude(
        effect,
        { conclusion: "uncertain", reason: "approval-mismatch" },
        "reconciliation",
        true,
      );
    if (
      plan
        ? this.rejectUnlistedEffect(plan)
        : !this.outbound.checkTool("effects", effect.adapter, effect.key)
    )
      return unreconcilable("adapter-removed: the implementation statement no longer lists it");
    if (this.stopped) {
      if (intent) this.authorise(intent, true);
      else this.outbound.stopBoundary(effect.key, effect.conversation);
      return [];
    }
    const adapter = this.effectAdapters.get(effect.adapter);
    if (!adapter) return [];
    const result = await this.callAdapter(
      effect.key,
      () =>
        effect.erasedParamsDigest
          ? adapter.reconcile(effect.key, undefined, effect.erasedParamsDigest)
          : adapter.reconcile(effect.key, effect.params as JsonObject),
      "reconcile",
    );
    this.record({
      type: "reconciliation",
      effectKey: effect.key,
      ...this.inConversation(effect.conversation),
      activity: effect.activity,
      finding: result.conclusion,
      at: this.now(),
    });
    const max = this.options.maxEffectAttempts ?? 3;
    if (result.conclusion === "not-executed" && effect.attempts < max) {
      if (effect.authorities === undefined)
        return this.conclude(
          effect,
          { conclusion: "not-executed", reason: "First-attempt authority provenance is missing." },
          "reconciliation",
        );
      // Authoritatively absent: safe to attempt again under the SAME idempotency key,
      // after re-checking authorisation (mutable conditions may have changed).
      let decision: AuthorisationDecision | undefined;
      let authorization: { grant: PodGrant; reason: "principal" | "expiry" } | undefined;
      let recordContent: ReadonlyMap<string, ContextItem> | undefined;
      if (plan && (await this.publicationMatches(adapter, plan))) {
        const { intent } = plan;
        const record = adapter.releasesRecord
          ? await this.recordEvidenceFor(adapter, plan)
          : undefined;
        const recordMatches =
          !adapter.releasesRecord ||
          (record &&
            adapter.recordRecipient === intent.recipient &&
            digestOf(plan.params) === digestOf(intent.parameters) &&
            digestOf(record.evidence) === digestOf(plan.params.evidence ?? null));
        const withdrawal =
          plan.adapter === POD_ACCESS_ADAPTER ? this.withdrawalEffectDuty(plan) : undefined;
        authorization = withdrawal?.grant && {
          grant: withdrawal.grant,
          reason: plan.params.reason === "expiry" ? "expiry" : "principal",
        };
        recordContent = record?.content;
        if (recordMatches && (plan.adapter !== POD_ACCESS_ADAPTER || withdrawal)) {
          await this.refreshApprovalActors(intent);
          if (authorization) this.statusAnswers?.notNeeded(intent);
          else if (this.statusAnswers)
            await this.statusAnswers.readAction(intent, effect.conversation);
          this.recordReleaseDigest =
            adapter.releasesRecord || adapter.purposeScoped ? actionDigest(intent) : undefined;
          this.recordReleaseContent = record?.content;
          try {
            decision = this.authorise(
              intent,
              true,
              [],
              authorization,
              effect.conversation,
              "retry",
              undefined,
              undefined,
              false, // The new attempt is a new action, so its evaluation is recorded.
            );
          } finally {
            this.recordReleaseDigest = undefined;
            this.recordReleaseContent = undefined;
          }
        }
      }
      if (plan && decision?.outcome === "permit") {
        const currentRegisters =
          this.options.gates?.singleUse?.actions
            .filter(({ action }) => action === plan.intent.action)
            .map(({ register }) => register) ?? [];
        const authorities = [
          ...new Set([
            ...effect.authorities,
            ...currentRegisters,
            ...this.outbound.actionAuthorities(plan.intent),
          ]),
        ];
        const queryGrant =
          plan.intent.operation === DATASET_QUERY_OPERATION
            ? await this.verifyDatasetQueryGrant(plan.intent.recipient, plan.params.request)
            : undefined;
        const recordReady = await this.outbound.ensureRecord(
          effect.key,
          this.actionEnds(plan.intent),
        );
        if (recordReady) await this.refreshApprovalActors(plan.intent);
        const authorityRefusal = recordReady
          ? this.effectAuthorityRefusal(plan, authorities)
          : this.missingRecord(plan.intent);
        if (authorityRefusal)
          return this.conclude(
            effect,
            { conclusion: "not-executed", reason: authorityRefusal },
            "reconciliation",
          );
        const checked = this.finalEffectCheck(plan, effect, authorization, recordContent);
        if (typeof checked === "string")
          return this.conclude(
            effect,
            { conclusion: "not-executed", reason: checked },
            "reconciliation",
          );
        // A payment keeps the reservation of its first attempt.
        this.outbound.sealEffect(plan.intent, plan.key, plan.params).announce(() => {
          // The earlier attempt ends here, unless it gave this result itself.
          const last = this.ledger
            .entries()
            .findLast(({ record: r }) => r.type === "outcome" && r.activity === effect.activity);
          if (last?.record.conclusion !== result.conclusion)
            this.record({
              type: "outcome",
              activity: effect.activity,
              ...this.inConversation(effect.conversation),
              ...this.decidedOn(effect),
              conclusion: result.conclusion,
              ...endingFields(result.conclusion, result.reason, result.detail),
              method: "reconciliation",
              at: this.now(),
            });
          this.recordStart(effect);
        });
        if (queryGrant) this.recordDatasetQueryGrant(effect.conversation, queryGrant);
        if (adapter.releasesRecord) this.recordFiledRange(plan, effect.activity);
        this.countAction(effect.conversation);
        const retrying: EffectState = { ...effect, authorities, attempts: effect.attempts + 1 };
        this.state.effects[effect.key] = retrying;
        this.persist();
        const refusal = this.effectRunRefusal(retrying, checked.approvalCurrent);
        if (refusal) {
          return this.conclude(
            retrying,
            { conclusion: "not-executed", reason: refusal },
            "reconciliation",
          );
        }
        const retry = await this.callAdapter(
          plan.key,
          () => adapter.execute(plan.key, effectAdapterParameters(plan)),
          "adapter",
        );
        return this.conclude(retrying, retry, "reconciliation");
      }
      return this.conclude(
        effect,
        {
          conclusion: "not-executed",
          reason: `absent at reconciliation; not re-attempted (${decision?.reason ?? "no intent"})`,
        },
        "reconciliation",
      );
    }
    return this.conclude(effect, result, "reconciliation");
  }

  private findEffectIntent(effect: EffectState): ActionIntent | undefined {
    return this.getDomain(`_effectIntent:${effect.key}`) as unknown as ActionIntent | undefined;
  }

  /** Alias of {@link recover} (kept for existing callers). */
  reconcile(): Promise<StepResult> {
    if (this.inbound.roots) return Promise.resolve(this.unsupportedRoots());
    return this.recover();
  }

  /**
   * Complete work a crash, timeout or restart left open. Never re-executes blindly:
   *  - `planned` effects (never attempted) run now, after re-authorisation, unless an owner
   *    approval is pending for them or their conversation has closed;
   *  - `attempting` effects are reconciled with the adapter first;
   *  - concluded effects whose receipt never reached the outbox get it now, or, when their
   *    conversation has closed meanwhile, a recorded `receipt-undeliverable` disposition;
   *  - replay entries still `processing` are marked `interrupted` (duplicates return the
   *    responses recorded so far; the message is not dispatched a second time).
   */
  recover(): Promise<StepResult> {
    if (this.outboundRoots)
      return this.exclusive(async () => {
        const outbound: OutboundMessage[] = [];
        let reason: string | undefined;
        for (const entry of Object.values(this.state.outbox)) {
          if (entry.handedOff || !this.options.trackHandOff || entry.namedApproval || this.stopped)
            continue;
          this.outboundRoots!.clear();
          try {
            outbound.push(await this.sendAgain(entry));
          } catch (error) {
            if (!(error instanceof MessageReleaseError)) throw error;
            reason ??= error.result.reason;
          }
        }
        const { seen, record } = this.interruptedDeliveries();
        this.commitInbound({ ...this.state, seen }, record);
        return this.result("local", { outbound, ...(reason && { reason }) });
      });
    return this.exclusive(async () => {
      await this.reconcilePodGrants();
      if (this.hasCommitments02()) this.expireAcceptQuestions();
      if (this.stopped) await this.endDueAccess();
      this.notificationDuties();
      const run: PlanRun = { outbound: [] };
      const { outbound } = run;
      // A saved plan runs its own effects. A failed attempt remains planned for the next turn.
      const previousEffects = new Set(Object.keys(this.state.effects));
      if (!this.stopped) {
        if (this.hasCommitments02()) {
          const startup = (this.getDomain("_startupPerformance") as string[] | undefined) ?? [];
          for (const out of this.owedCommitments()) {
            const entry = this.state.outbox[out.id];
            if (entry && !startup.includes(out.id) && !this.handOffRefusal(entry, out.message))
              outbound.push(out);
          }
          for (const id of startup) {
            const entry = this.state.outbox[id];
            if (!entry || entry.handedOff) continue;
            // An acceptance goes again until it has its answer. Anything else went out once.
            if (entry.kind !== "accept" && this.state.transmissions[id]?.status === "sent")
              continue;
            const out = this.outboundFromEntry(entry);
            if (!this.handOffRefusal(entry, out.message)) outbound.push(out);
          }
          delete this.state.domain._startupPerformance;
          const answers = await this.releaseWaitingAnswers();
          outbound.push(...answers.outbound);
          run.pending = answers.pending;
        }
        await this.resumeAgreementSteps(run);
      }
      for (const effect of Object.values(this.state.effects)) {
        const owner = this.state.conversations[effect.conversation];
        const ownerClosed = owner
          ? isTerminal(owner.phase) && !this.closedByPlan(owner, effect.closedBy)
          : !this.state.tasks[effect.conversation];
        if (effect.status === "planned") {
          if (!previousEffects.has(effect.key) && this.commitments02(effect.conversation)) continue;
          const plan = this.planOf(effect);
          const parked = Object.values(this.state.pending).some(
            (p) => p.actionDigest === effect.intentDigest,
          );
          if (parked) continue;
          const pendingExpiry =
            plan?.adapter === POD_ACCESS_ADAPTER &&
            plan.params.reason === "expiry" &&
            this.withdrawalEffectDuty(plan);
          if (!plan || (ownerClosed && !pendingExpiry)) {
            outbound.push(
              ...(await this.conclude(
                effect,
                {
                  conclusion: "not-executed",
                  reason: plan ? "owner conversation closed before the attempt" : "plan lost",
                },
                "recovery",
              )),
            );
            // Its conversation is already closed: settle the receipt in this same pass.
            this.settleUnsendableReceipt(effect.key);
            continue;
          }
          await this.runPlannedEffect(effect.conversation, plan, effect.basis, outbound);
        } else if (effect.status === "attempting") {
          outbound.push(...(await this.reconcileOne(effect)));
        } else if (
          !this.stopped &&
          !effect.receiptSent &&
          !(this.commitments02(effect.conversation) && this.receiptWaiting(effect.activity)) &&
          !this.effectAgreementRefusal(effect) &&
          owner &&
          !isTerminal(owner.phase) &&
          effect.conclusion
        ) {
          const body = {
            ref: owner.agreementDigest ?? effect.basis,
            activity: effect.activity,
            outcome: effect.conclusion,
            ...(effect.conclusion === "completed" && effect.observed
              ? { observed: effect.observed }
              : {}),
            final: true,
          };
          outbound.push(await this.emit(owner.id, "receipt", body, {}));
          this.state.effects[effect.key] = { ...effect, receiptSent: true };
          this.persist();
        }
        this.settleUnsendableReceipt(effect.key);
      }
      const { seen, record } = this.interruptedDeliveries();
      this.state.seen = seen;
      record();
      this.persist();
      return this.result("local", {
        outbound,
        ...(run.pending && { pendingApproval: run.pending }),
      });
    });
  }

  /** Deliveries whose dispatch a crash or a close cut short. No handler gets them again. */
  private interruptedDeliveries() {
    let interruptedMessages = 0;
    const seen = Object.fromEntries(
      Object.entries(this.state.seen).map(([id, entry]) => {
        if (entry.disposition !== "processing") return [id, entry];
        interruptedMessages++;
        return [id, { ...entry, disposition: "interrupted" as const }];
      }),
    );
    const record = () => {
      if (interruptedMessages)
        this.record({ type: "recovery", interruptedMessages, at: this.now() });
    };
    return { seen, record };
  }

  // ---------------------------------------------------------------- hand-off & retention

  private awaitsHandOff(entry: OutboxEntry): boolean {
    if (entry.namedApproval) return false;
    if (this.commitments02(entry.conversation) && entry.kind === "accept")
      return this.repeatedCommitment(this.outboundFromEntry(entry).message);
    return !entry.handedOff;
  }

  /**
   * Outbox entries a binding has not yet confirmed taking (hand-off tracking only).
   * The recipient and the release's supporting authorities must clear the current own list.
   * Action and approval refusals belong at delivery, so the binding can report them.
   */
  undeliveredOutbound(): OutboundMessage[] {
    if (this.inbound.roots || this.stopped || !this.options.trackHandOff) return [];
    return Object.values(this.state.outbox)
      .filter((entry) => this.awaitsHandOff(entry))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .flatMap((entry) => {
        const out = this.outboundFromEntry(entry);
        return this.handOffRefusal(entry, out.message, "list") ? [] : [out];
      });
  }

  private queuedReleaseRefusal(
    entry: OutboxEntry,
    message: AnyMessage,
    check: "list" | "release" | "send" | "render" = "release",
  ) {
    this.selectConversation(entry.conversation);
    if (
      check !== "list" &&
      entry.approval &&
      message.kind === "accept" &&
      this.commitmentsVersion02(message.configuration) &&
      !this.acceptanceTerms(message.body, message.id)
    )
      return {
        reason: "no-agreement",
        check: "limits-approval",
        detail: "The offer can no longer be accepted.",
      } as const;
    if (
      check !== "list" &&
      entry.approval &&
      this.ownerAnswer(entry.approval, this.now(), true)?.decision !== "approve"
    )
      return { detail: REPLY_APPROVAL_ENDED };
    const refusal =
      this.outbound.checkReleaseAuthorities(message, entry.authorities) ??
      // A named approval request finds its recipient's keys when it is sent.
      (entry.namedApproval
        ? undefined
        : this.outbound.checkRecipientBinding(message, entry.intent?.purpose));
    if (refusal) return refusal;
    if (this.outboundRoots && (entry.approval || entry.approvedIntent || entry.approvedMessage)) {
      const approved = entry.approvedIntent;
      if (
        !entry.approval ||
        !approved ||
        !approved.recipientKey ||
        actionDigest(approved) !== entry.approval ||
        approved.parameters.messageDigest !== entry.approvedMessage ||
        approved.conversation !== entry.conversation ||
        approved.recipient !== (message.to?.party ?? message.to?.actor) ||
        !this.outboundRoots.matches(approved)
      )
        return {
          reason: "approval-mismatch" as const,
          detail: "The approved message or recipient has changed.",
          recipient: true,
          path: this.outboundRoots.current(),
        };
      if (this.ownerAnswer(entry.approval, this.now(), true)?.decision !== "approve")
        return {
          reason: "approval-required" as const,
          detail: REPLY_APPROVAL_ENDED,
          check: "limits-approval" as const,
        };
    }
    if (this.outboundRoots) {
      const failure = this.outboundRoots.factFailure(
        message.evidence ?? [],
        entry.intent?.purpose ?? this.purposeOf(entry.conversation),
      );
      if (failure) return { ...failure, detail: "A carried statement has no current issuer path." };
    }
    if (check !== "list" && entry.heldRelease) {
      if (
        !this.isAuthored(entry, message) ||
        entry.approval !== actionDigest(entry.heldRelease.intent) ||
        entry.approvedMessage !== entry.heldRelease.intent.parameters.messageDigest ||
        (entry.heldRelease.rule &&
          (!entry.intent ||
            !this.stillPermitted(
              entry.intent,
              message.evidence,
              entry.heldRelease,
              true,
              check === "render",
            )))
      )
        return { detail: "The approval no longer covers this document and action." };
      return undefined;
    }
    if (this.isAuthored(entry, message)) {
      // Some queue callers have no later action check. A text approval cannot approve the action.
      if (
        check !== "list" &&
        entry.approval &&
        entry.intent &&
        this.mandateDecision(entry.intent, this.now(), new Map(), undefined, true).outcome !==
          "permit"
      )
        return { detail: "The text approval does not cover the action's required approval." };
      return undefined;
    }
    // Callers with no later action check need it here. Effects have their own final checks.
    if (
      check === "send" &&
      entry.intent &&
      entry.intent.action !== "pay" &&
      !entry.intent.effectAdapter &&
      !entry.namedApproval
    ) {
      const { decision, matched } = this.actionDecision(
        entry.intent,
        this.now(),
        undefined,
        true,
        true,
      );
      // Named approvals need the current keys resolved by the transmission check.
      const designated =
        !!matched?.rule.approvals &&
        (decision.outcome === "permit" || decision.outcome === "approval-required");
      if (!designated && !this.stillPermitted(entry.intent, message.evidence))
        return { detail: "The action is no longer permitted for this message." };
    }
    const agreement = this.state.conversations[entry.conversation]?.agreement;
    const released = releasePurpose(
      entry.intent?.purpose,
      this.purposeOf(entry.conversation, message.kind === "deliver" ? message.body.ref : undefined),
      declaredPurpose(message.body),
      message.kind === "deliver" && this.replyPurpose02(entry.conversation),
    );
    const failed = this.relayedPartRefusal(
      message,
      entry.sources,
      released.ok ? released.purpose : undefined,
      entry.intent?.parameters.retentionDays ??
        (agreement && this.state.agreements[agreement]?.terms.retentionDays),
    );
    if (!failed) return undefined;
    return { detail: `A relayed part can no longer be shared: ${failed}.` };
  }

  /** Whether the one part of a reply is the text its own approved action describes. */
  private isAuthored(entry: OutboxEntry, message: AnyMessage): boolean {
    const [part, ...more] = message.content ?? [];
    return (
      message.kind === "deliver" &&
      more.length === 0 &&
      part !== undefined &&
      message.body.output.reply === part.id &&
      entry.intent?.parameters.contentDigest === part.digest
    );
  }

  /** Why a part of a released message may not go to its recipient now (UNS-1, CORE-S-2). */
  private relayedPartRefusal(
    message: AnyMessage,
    sources: OutboxEntry["sources"],
    purpose: Iri | undefined,
    retentionDays: unknown,
  ): string | undefined {
    const parts = message.content ?? [];
    const claims = parts.length
      ? (message.evidence ?? []).filter(isClaimEvidence).map(unverifiedEvidenceClaim)
      : [];
    for (const { digest } of parts) {
      const claim = claims.find(({ contentDigest }) => contentDigest === digest);
      const fact = claim && this.gateMemory.facts.get(String(claim.id));
      if (!fact || fact.digest !== digestOf(claim)) return "evidence-invalid";
      // The digest shows that this is the claim that was verified when it came in.
      const verified = claim as unknown as import("../gates/quality.js").QualityClaim;
      const method = fact.method ?? verified.method;
      const quality = StatementQualityNode.from({ ...verified, method });
      const fitness = this.inbound.statementFitness(quality, this.now());
      if (fitness.verdict !== "pass") return fitness.reason ?? "evidence-invalid";
      const { source, claimType, subject } = fact;
      // A message saved before the questions were kept is asked about the statement's own source.
      const asked = sources?.length
        ? sources
        : [
            {
              evaluator: this.identity.actor,
              source,
              claimType,
              ...(subject ? { subject } : {}),
              ...(purpose ? { purpose } : {}),
            },
          ];
      if (!this.outboundRoots && !this.inbound.sourcesStillAccepted(asked))
        return "source-not-authoritative";
      const terms = this.outbound.distributionTerms(fact.terms, {
        target: fact.id,
        ...(purpose ? { purpose } : {}),
        ...(message.to ? { recipient: message.to.party ?? message.to.actor } : {}),
        ...(typeof retentionDays === "number" ? { retentionDays } : {}),
      });
      if (terms.verdict !== "pass") return terms.reason ?? "terms-not-acceptable";
    }
    return undefined;
  }

  /** Why a message that was released before must not leave again now, or undefined if it may. */
  private dispatchRefusal(
    entry: OutboxEntry,
    message: AnyMessage,
    /** Why the principal cannot be asked now, for a reply that is only given again. */
    approvalUnavailable?: string,
  ): DispatchRefusal | undefined {
    if (!instantBefore(this.now(), message.expiresAt) && !this.repeatedCommitment(message))
      return { reason: "expired", detail: `message expired at ${message.expiresAt}` };
    const refusal = this.handOffRefusal(entry, message);
    if (refusal?.statusRule) return refusal;
    if (
      refusal?.reason === "no-agreement" ||
      refusal?.reason === "protocol-violation" ||
      refusal?.reason === "purpose-not-permitted" ||
      refusal?.reason === "expired" ||
      refusal?.reason === "pending-agreement"
    )
      return { ...refusal, reason: refusal.reason };
    if (refusal)
      return {
        ...refusal,
        reason:
          (this.outboundRoots && (refusal.reason as DispatchRefusal["reason"])) || "not-authorised",
      };
    const condition = this.conditionFailure(entry);
    if (condition) return { reason: "condition-failed", detail: condition };
    if (!entry.intent) return undefined;
    const { outcome, reason } = this.authorise(
      entry.intent,
      true,
      message.evidence,
      undefined,
      undefined,
      undefined,
      approvalUnavailable,
      undefined,
      // For a reply that is given again this is the action stage of its gate run.
      approvalUnavailable === undefined,
      entry.heldRelease,
    );
    if (outcome === "permit") return undefined;
    // That evaluation has written its own decision.
    return outcome === "approval-required" || reason === "approval-required"
      ? {
          reason: "approval-required",
          detail: "the action needs a current owner approval",
          decided: true,
        }
      : { reason: "not-authorised", detail: `${outcome}: ${reason}`, decided: true };
  }

  /** Which basis of a saved reply has ended: the mandate or the approval it was sent under. */
  private endedBasis({ mandate, approval }: OutboxEntry) {
    const at = this.now();
    if (
      mandate ? this.isWithdrawn(mandate) || !instantBefore(at, mandate.validUntil) : this.mandate
    )
      return {
        reason: "not-authorised",
        detail: "The mandate this reply was sent under has ended, so the reply is not given again.",
        check: "mandate",
      } as const;
    if (approval && this.ownerAnswer(approval, at, true)?.decision !== "approve")
      return {
        reason: "approval-required",
        detail: REPLY_APPROVAL_ENDED,
        check: "limits-approval",
      } as const;
    return undefined;
  }

  /**
   * Why a reply must not be given again (CORE-IN-2a), or undefined if it may. The gate has recorded
   * its stop.
   */
  private repeatRefusal(
    entry: OutboxEntry,
    message: AnyMessage,
  ): { reason: string; detail: string } | undefined {
    const ended = this.repeatedCommitment(message) ? undefined : this.endedBasis(entry);
    const unshown = ended && this.statusAnswers?.entryRefusal(entry);
    if (unshown) {
      const refusal = this.outbound.statusRefusal(unshown);
      this.outbound.refuseQueuedRelease(message, refusal);
      return { reason: unshown.reason, detail: refusal.detail };
    }
    if (ended) {
      this.outbound.refuseQueuedRelease(message, ended);
      return { reason: ended.reason, detail: ended.detail };
    }
    const refusal = this.dispatchRefusal(entry, message, REPLY_APPROVAL_ENDED);
    if (!refusal) return undefined;
    const { detail, decided } = refusal;
    const reason =
      refusal.reason === "condition-failed"
        ? "not-authorised"
        : refusal.reason === "no-agreement" && refusal.check === "limits-approval"
          ? "approval-mismatch"
          : refusal.reason;
    if (!decided && reason !== "pending-agreement")
      this.outbound.refuseQueuedRelease(message, { ...refusal, reason });
    return { reason, detail };
  }

  /**
   * Give a saved reply again, unchanged. It passes the outbound gate like any message that leaves
   * (CORE-IN-2a, CORE-OUT-12), and nothing it stands for is done a second time.
   */
  private async sendAgain(entry: OutboxEntry): Promise<OutboundMessage> {
    if (this.outboundRoots && !entry.message)
      throw new MessageReleaseError(this.unsupportedRoots());
    const { message } = this.outboundFromEntry(entry);
    if (this.outboundRoots) {
      const conv = this.state.conversations[entry.conversation];
      if (!conv || (entry.intent && !entry.intent.recipientKey))
        throw new MessageReleaseError(this.unsupportedRoots());
      await this.prepareRecipient(conv, entry.intent, message.evidence, message, message.to);
    }
    const refused = this.repeatRefusal(entry, message);
    if (refused)
      throw new MessageReleaseError(
        this.result(refused.reason === "pending-agreement" ? "pending-agreement" : "rejected", {
          ...refused,
          outbound: [],
        }),
      );
    if (
      !this.state.conversations[entry.conversation] &&
      this.commitmentsVersion02(message.configuration) &&
      (this.repeatedCommitment(message) || message.kind === "accept")
    ) {
      // A compacted conversation has only its exact signed answer left.
      return this.outboundFromEntry(entry);
    }
    const authored = this.isAuthored(entry, message);
    const document = await writeAttachmentDocument(this.messageNode(message), {
      limits: nativeDocumentLimits(this.limits),
    });
    return this.emit(entry.conversation, message.kind, message.body, {
      resume: message,
      resumePacket: {
        format: "awp-jsonld/0.1",
        jsonld: JSON.stringify(document.document),
        attachments: document.attachments,
      },
      again: entry,
      force: true,
      configuration: message.configuration,
      // Giving an identical saved reply again to the same recipient is the same release under the
      // same approval, while that approval has not ended (CORE-IN-2a, sst-ans.180).
      ...(entry.approval && { approved: true }),
      ...(entry.intent ? { intent: entry.intent } : {}),
      ...(entry.heldRelease
        ? {
            held: { ...entry.heldRelease, refusal: async () => this.repeatRefusal(entry, message) },
          }
        : {}),
      ...(entry.conditions ? { conditions: entry.conditions } : {}),
      ...(authored ? { authoredText: true, replyDigest: digestOf(message) } : {}),
    });
  }

  /** Whether the access that a sent pointer describes is still open. */
  private pointsToOpenAccess({ value }: EvidenceItem): boolean {
    const pointer = digestOf(inspectEvidenceJws(value).payload);
    return Object.values(this.state.duties.work).some(
      ({ kind, status, grant }) =>
        kind === "withdraw-access" &&
        status === "pending" &&
        !!grant &&
        this.ownsPodGrant(grant) &&
        instantBefore(this.now(), grant.pointer.validUntil) &&
        digestOf(grant.pointer) === pointer,
    );
  }

  /** {@link queuedReleaseRefusal}, and whether the mandate was just shown to be in force. */
  private handOffRefusal(
    entry: OutboxEntry,
    message: AnyMessage,
    check: "list" | "release" | "send" = "release",
  ): ReleaseRefusal | undefined {
    const unshown = this.statusAnswers?.entryRefusal(entry);
    return unshown
      ? this.outbound.statusRefusal(unshown)
      : (this.messageAgreementRefusal(message) ?? this.queuedReleaseRefusal(entry, message, check));
  }

  /**
   * {@link undeliveredOutbound} after asking for the status of each mandate it rests on. Under
   * `mandate-signed` 0.2 a binding uses this one: the list made without asking leaves out every
   * message with lasting effect, because nothing shows that its mandate is still in force.
   */
  checkedOutbound(): Promise<OutboundMessage[]> {
    return this.exclusive(async () => {
      if (this.stopped || !this.options.trackHandOff) return [];
      await this.statusAnswers?.readEntries(
        Object.values(this.state.outbox).filter((entry) => this.awaitsHandOff(entry)),
      );
      this.persist();
      return this.undeliveredOutbound();
    });
  }

  /** Whether this agent can hold a message until its agreement is in effect. */
  get holdsForAgreement(): boolean {
    return this.hasCommitments02();
  }

  /** Whether messages under this configuration are held until their agreement is in effect. */
  holdsForAgreementUnder(configuration: string | undefined): boolean {
    return configuration !== undefined && this.commitmentsVersion02(configuration);
  }

  /**
   * Messages that waited for their agreement and that no binding has taken yet. The engine keeps
   * them, so a host needs no queue of its own: after each step it transmits the `due` ones, and
   * calls {@link recover} when one is `retry`. A message leaves the list when it is transmitted,
   * handed off, refused, or held for an approval.
   */
  agreementMessages(): readonly AgreementMessage[] {
    const messages: AgreementMessage[] = [];
    // An expired message has nothing to wait for: the next try refuses it.
    const expired = (message: AnyMessage) => !instantBefore(this.now(), message.expiresAt);
    const waits = (message: AnyMessage) =>
      !expired(message) && this.messageAgreementRefusal(message)?.reason === "pending-agreement";
    const approvalOf = (intent?: ActionIntent) => intent && { approval: actionDigest(intent) };
    for (const [key, value] of Object.entries(this.state.domain)) {
      if (key.startsWith("_agreementWait:")) {
        const { message, held, intent } = domainValue(value) as unknown as WaitingStep;
        messages.push({
          id: message.id,
          conversation: message.conversation,
          state: waits(message) ? "waiting" : "retry",
          ...(expired(message) && { expired: true }),
          ...approvalOf(held?.intent ?? intent),
        });
      } else if (key.startsWith("_agreementDue:")) {
        const entry = this.state.outbox[key.slice("_agreementDue:".length)];
        if (!entry) continue;
        const { id, conversation } = entry;
        const message = this.outboundFromEntry(entry);
        const approval = entry.approval ? { approval: entry.approval } : approvalOf(entry.intent);
        if (expired(message.message)) {
          messages.push({ id, conversation, state: "retry", expired: true, ...approval });
          continue;
        }
        messages.push(
          waits(message.message)
            ? { id, conversation, state: "waiting", ...approval }
            : { id, conversation, state: "due", message, ...approval },
        );
      }
    }
    return messages;
  }

  /**
   * Commitments that the peer may still miss: an acceptance without its final answer, and a final
   * answer that was not delivered. A host sends them again, unchanged, with growing pauses for as
   * long as they are listed. {@link transmit} checks each one before it goes.
   */
  owedCommitments(): readonly OutboundMessage[] {
    if (!this.hasCommitments02()) return [];
    return Object.values(this.state.outbox).flatMap((entry) => {
      const delivered = entry.handedOff || this.state.transmissions[entry.id]?.status === "sent";
      if (entry.kind !== "accept" && (delivered || !["receipt", "refuse"].includes(entry.kind)))
        return [];
      const out = this.outboundFromEntry(entry);
      return this.repeatedCommitment(out.message) ? [out] : [];
    });
  }

  /** The message that this admitted message answers, if the engine still knows it. */
  answeredMessage(inbound: Iri): Iri | undefined {
    return this.retainedMessageViews.get(inbound)?.inReplyTo;
  }

  /**
   * Try to release these messages of {@link agreementMessages}, and no others. While the
   * principal has stopped the agent, only expired messages are ended.
   */
  releaseAgreementMessages(ids: readonly Iri[]): Promise<StepResult> {
    return this.exclusive(async () => {
      const run = await this.resumeAgreementSteps({ outbound: [] }, new Set(ids));
      this.persist();
      return this.result("accepted", {
        outbound: run.outbound,
        ...(run.pending && { pendingApproval: run.pending }),
      });
    });
  }

  /** Peers' acceptances that this side has decided on, and whose signed answer is not made yet. */
  waitingAnswers(): Iri[] {
    return Object.values(this.state.recordMessages).flatMap(({ settledAccept, answer }) =>
      settledAccept && !answer ? [settledAccept] : [],
    );
  }

  /**
   * End the questions about acceptances that have expired, and make the answers of
   * {@link waitingAnswers} that `ready` allows. An answer can wait because its recipient was
   * blocked, or because sealing it failed. While the principal has stopped the agent, only the
   * questions are ended. This does not repeat a failed handler.
   */
  releaseAnswers(ready: (acceptance: Iri) => boolean = () => true): Promise<StepResult> {
    return this.exclusive(async () => {
      const run: PlanRun = { outbound: [] };
      if (this.hasCommitments02()) {
        const open = () =>
          [
            this.ledger.head().seq,
            this.waitingAnswers().length,
            ...[this.state.pending, this.state.trustHolds, this.state.configurationHolds].map(
              (held) => Object.keys(held ?? {}).length,
            ),
          ].join();
        const before = open();
        this.expireAcceptQuestions();
        // Save an ended question also when no answer is tried: a host settles no approval while
        // the record is ahead of the saved state.
        if (open() !== before) this.persist();
        for (const offer of Object.values(this.state.recordMessages)) {
          if (this.stopped) break;
          if (!offer.settledAccept || offer.answer || !ready(offer.settledAccept)) continue;
          const answer = await this.releaseAnswer(offer);
          run.outbound.push(...answer.outbound);
          run.pending ??= answer.pending;
          this.persist();
        }
      }
      return this.result("local", {
        outbound: run.outbound,
        ...(run.pending && { pendingApproval: run.pending }),
      });
    });
  }

  /** Where this outbound message stands. The answer survives a restart. */
  messageProgress(id: Iri): MessageProgress {
    const { domain, pending, transmissions, outbox } = this.state;
    if (domain[`_agreementWait:${id}`]) return { state: "kept", released: false };
    if (domain[`_agreementDue:${id}`] && outbox[id]) return { state: "kept", released: true };
    for (const { actionDigest: digest, continuation } of Object.values(pending)) {
      const { type, message } = continuation as { type?: string; message?: { id: Iri } };
      if (type === "release-message" && message?.id === id)
        return { state: "asked", actionDigest: digest };
    }
    const status = transmissions[id]?.status;
    if (status === "sent" || (!status && outbox[id]?.handedOff)) return { state: "sent" };
    return { state: status || outbox[id] ? "unconfirmed" : "absent" };
  }

  /** A binding confirms it durably took these outbound messages. */
  markHandedOff(ids: readonly Iri[]): Promise<void> {
    return this.exclusive(async () => {
      const at = this.now();
      for (const id of ids) {
        const e = this.state.outbox[id];
        if (e && !e.handedOff) this.state.outbox[id] = { ...e, handedOff: at };
        delete this.state.domain[`_agreementDue:${id}`];
      }
      this.persist();
    });
  }

  // ---------------------------------------------------------------- provider transmission

  /** Durable provider-transmission records (see `transmit`). */
  transmissions(): readonly TransmissionRecord[] {
    return Object.values(this.state.transmissions);
  }

  /**
   * Transmit one outbound message through an external provider: the effect boundary for
   * email. Re-decides at send time (authentic outbox entry, unexpired, the emission's
   * authorised intent re-authorised under the current mandate/revocations/approvals), keeps
   * a durable per-message record, persists `attempting` before calling the provider, and
   * never re-attempts an attempting/uncertain send without positive evidence or a
   * declared-final absence, nor while a timed-out request of its own is still pending.
   * See `runtime/transmission.ts` (this is not an exactly-once delivery guarantee).
   *
   * Phases: (1) serial — check the record, re-authorise NOW, write `attempting` ahead;
   * (2) the provider/peer request (and any lookup) with NO runtime lock held, so inbound
   * processing — e.g. a peer that is sending to this agent at the same moment — is never
   * queued behind this agent's network call; (3) serial — record the outcome. Phase (2)
   * rechecks before calling the provider and supplies the same synchronous check for the
   * binding to call after preparation, immediately before dispatch, with no intervening await.
   */
  async transmit(req: TransmitRequest, io: TransmissionIo): Promise<TransmitResult> {
    if (this.inbound.roots && (!req || !io || req.mimeDigest))
      return { status: "not-sent", detail: "This transmission needs a separate binding." };
    const response = req.directHttpResponse;
    const staged =
      response &&
      req.binding === "direct-http/0.1" &&
      req.externalId === `direct-http:${req.messageId}`
        ? provisionalReplies.get(response)
        : undefined;
    const provisional =
      staged?.entry.id === req.messageId &&
      staged.entry.message?.from.actor === this.identity.actor &&
      staged.entry.message.from.onBehalfOf === this.identity.party
        ? staged
        : undefined;
    if (provisional && response) provisionalReplies.delete(response);
    // Only the response that a direct HTTP answer belongs to carries it.
    const unrecorded = response ? undefined : this.provisionalAnswers.get(req.messageId);
    if (unrecorded) return this.transmitUnrecorded(unrecorded, req, io);
    let step = await this.exclusive(async () => {
      const s = await this.transmitStart(req, io, provisional);
      this.persist();
      return s;
    });
    if ("lookup" in step) {
      if (this.stopped) return this.stopTransmissionBeforeIo(req);
      const attempt = step.lookup;
      const found = await this.lookupOutside(io);
      step = await this.exclusive(async () => {
        const s = await this.transmitAfterLookup(req, io, attempt, found);
        this.persist();
        return s;
      });
    }
    if ("repeat" in step) return this.transmitUnrecorded(step.repeat, req, io);
    if ("result" in step) return step.result;
    if ("lookup" in step) throw new Error("transmission: lookup requested twice");
    return this.sendOutside(
      req,
      io,
      step.send,
      step.resend,
      step.approvalCurrent,
      step.status,
      provisional,
      step.check,
    );
  }

  /**
   * Send a message without a change to its saved delivery. There are two: a provisional answer,
   * which commits this agent to nothing and is made again when the peer asks again, and a
   * commitment that is repeated after it was sent. It passes the same checks as any other send.
   */
  private async transmitUnrecorded(
    entry: OutboxEntry,
    req: TransmitRequest,
    io: TransmissionIo,
  ): Promise<TransmitResult> {
    const provisional = this.provisionalAnswers.has(req.messageId);
    const { message } = this.outboundFromEntry(entry);
    let approvalCurrent: (() => boolean) | undefined;
    let status: ReturnType<MandateStatusGate["beginSending"]> | undefined;
    let rootCheck: ReturnType<OutboundRoots["snapshot"]> | undefined;
    const ended = await this.exclusive(async (): Promise<TransmitResult | undefined> => {
      if (!provisional && !this.repeatedCommitment(message)) return { status: "duplicate" };
      if (this.inFlight.has(req.messageId))
        return { status: "uncertain", detail: "a request for this message is still pending" };
      const refusal: [TransmissionRefusal, string] | undefined =
        io.sendRefusal !== undefined
          ? ["wire-mismatch", io.sendRefusal]
          : await this.transmissionRefusal(req, Number.POSITIVE_INFINITY, entry);
      if (!refusal && io.notReady !== undefined)
        return { status: "waiting", reason: "not-ready", detail: io.notReady };
      if (!refusal) {
        approvalCurrent = this.approvalAtSend(entry);
        status = this.statusAnswers?.beginSending(entry);
        rootCheck = this.outboundRoots?.snapshot();
      }
      const result = refusal && this.refuseTransmission(req, ...refusal);
      this.persist();
      if (!result) this.inFlight.add(req.messageId);
      return result;
    });
    if (ended) return ended;
    // The binding asks again right before it sends, and gets the same decision.
    const check = (): (() => TransmitResult) | undefined => {
      if (this.closed) return () => ({ status: "not-sent", detail: "the runtime is closed" });
      // The final answer came in meanwhile.
      if (!provisional && !this.repeatedCommitment(message)) return () => ({ status: "duplicate" });
      if (this.stopped)
        return () =>
          this.refuseTransmission(req, "stopped-by-principal", "The principal stopped the agent.");
      const release = this.refusalAtSend(
        entry,
        message,
        this.now(),
        approvalCurrent,
        status,
        rootCheck,
      );
      const { sendRefusal } = release;
      if (!sendRefusal) return undefined;
      return () => {
        this.recordRefusalAtSend(message, release);
        return this.refuseTransmission(req, ...sendRefusal);
      };
    };
    const finish = (end: () => TransmitResult) =>
      this.exclusive(async (): Promise<TransmitResult> => {
        if (this.closed) return { status: "not-sent", detail: "the runtime is closed" };
        const result = end();
        this.persist();
        return result;
      });
    const initial = check();
    if (initial) {
      this.inFlight.delete(req.messageId);
      status?.close();
      return finish(initial);
    }
    this.provisionalAnswers.delete(req.messageId);
    let passed = false;
    let refused: (() => TransmitResult) | undefined;
    const lastCheck = () => {
      refused = check();
      if (refused) throw new Error("The last check refused the message.");
      passed = true;
    };
    const call = (async () => io.send(this.outboundFromEntry(entry), lastCheck))().finally(() => {
      this.inFlight.delete(req.messageId);
      status?.close();
    });
    let result: TransmitResult;
    try {
      const sent = providerSendResultOf(await this.bounded(call, "provider send"));
      result = !sent
        ? { status: "uncertain", detail: "malformed provider send result" }
        : sent.outcome === "accepted"
          ? { status: "sent", providerRef: sent.providerRef, reconciled: false }
          : { status: "not-sent", detail: sent.detail };
    } catch (error) {
      const detail = `provider error: ${(error as Error).message.slice(0, 200)}`;
      result = { status: "uncertain", detail };
    }
    if (result.status !== "sent" && !passed && refused) return finish(refused);
    await this.exclusive(async () => {
      if (this.closed) return;
      this.record({
        // A repeat does not change what is known about the first send.
        type: provisional ? "transmission" : "transmission-repeated",
        message: req.messageId,
        ...this.inConversation(entry.conversation),
        binding: req.binding,
        externalId: req.externalId,
        status: result.status,
        ...(provisional && { attempts: 1 }),
        at: this.now(),
      });
      this.persist();
    });
    return result;
  }

  /** What tells, right before the send, whether the named approvals of this entry still hold. */
  private approvalAtSend({ id, intent }: OutboxEntry): (() => boolean) | undefined {
    if (!intent) return undefined;
    const at = this.now();
    const { matched } = this.actionDecision(intent, at, undefined, true, true);
    const rule = this.outbound.actionApprovalRule(intent, matched, at, id);
    return rule ? this.approvalCurrent(intent, rule) : undefined;
  }

  /** The last check of a release, right before its send. Nothing may run between the two. */
  private refusalAtSend(
    entry: OutboxEntry,
    message: AnyMessage,
    at: string,
    approvalCurrent?: () => boolean,
    status?: ReturnType<MandateStatusGate["beginSending"]>,
    rootCheck?: ReturnType<OutboundRoots["snapshot"]>,
  ): {
    sendRefusal?: [TransmissionRefusal, string];
    agreement?: ReturnType<AgentRuntime["messageAgreementRefusal"]>;
    refusal?: ReleaseRefusal;
  } {
    const deadline = messageDeadline(message);
    if (!instantBefore(at, deadline) && !this.repeatedCommitment(message))
      return { sendRefusal: ["expired", `message expired at ${deadline}`] };
    const checkRelease = (unshown?: import("../gates/outbound.js").MandateStatusRefusal) => {
      const agreement = unshown ? undefined : this.messageAgreementRefusal(message);
      const refusal: ReleaseRefusal | undefined = unshown
        ? this.outbound.statusRefusal(unshown)
        : agreement
          ? undefined
          : approvalCurrent && !approvalCurrent()
            ? { detail: REPLY_APPROVAL_ENDED }
            : (rootCheck?.() ?? this.queuedReleaseRefusal(entry, message, "send"));
      return { unshown, agreement, refusal };
    };
    const { unshown, agreement, refusal } = status ? status.check(checkRelease) : checkRelease();
    if (agreement) {
      const { reason, detail } = agreement;
      const known =
        reason === "expired" ||
        reason === "protocol-violation" ||
        reason === "purpose-not-permitted" ||
        reason === "pending-agreement" ||
        reason === "no-agreement";
      return { sendRefusal: [known ? reason : "not-authorised", detail], agreement };
    }
    if (refusal)
      return { sendRefusal: [unshown?.reason ?? "not-authorised", refusal.detail], refusal };
    const condition = this.conditionFailure(entry, false);
    return condition ? { sendRefusal: ["condition-failed", condition] } : {};
  }

  /** What the gate records about a refusal at the send, unless the message only waits. */
  private recordRefusalAtSend(
    message: AnyMessage,
    {
      agreement,
      refusal,
    }: Pick<ReturnType<AgentRuntime["refusalAtSend"]>, "agreement" | "refusal">,
  ) {
    if (refusal) this.outbound.refuseQueuedRelease(message, refusal);
    if (agreement && agreement.reason !== "pending-agreement")
      this.outbound.refuseQueuedRelease(message, agreement);
  }

  /** Update (or create) the durable record for `req` and log it. */
  private noteTransmission(
    req: TransmitRequest,
    status: TransmissionRecord["status"],
    extra: Partial<TransmissionRecord>,
  ): TransmissionRecord {
    const prior = this.state.transmissions[req.messageId];
    const at = this.now();
    const mimeDigest = status === "attempting" ? req.mimeDigest : prior?.mimeDigest;
    const rec: TransmissionRecord = {
      messageId: req.messageId,
      binding: req.binding,
      externalId: req.externalId,
      wireDigest: req.wireDigest,
      ...(mimeDigest === undefined ? {} : { mimeDigest }),
      attempts: prior?.attempts ?? 0,
      createdAt: prior?.createdAt ?? at,
      ...(prior?.providerRef ? { providerRef: prior.providerRef } : {}),
      ...(prior?.conversation ? { conversation: prior.conversation } : {}),
      ...(prior?.expiresAt ? { expiresAt: prior.expiresAt } : {}),
      ...extra,
      status,
      updatedAt: at,
    };
    this.state.transmissions[req.messageId] = rec;
    // It left, or it may have. After `not-sent` the reason decides whether the message stays due.
    if (status === "sent" || status === "uncertain")
      delete this.state.domain[`_agreementDue:${req.messageId}`];
    this.record({
      type: "transmission",
      message: req.messageId,
      ...this.inConversation(this.state.outbox[req.messageId]?.conversation),
      binding: req.binding,
      externalId: req.externalId,
      status,
      attempts: rec.attempts,
      ...(rec.providerRef ? { providerRef: rec.providerRef } : {}),
      ...(rec.detail ? { detail: rec.detail } : {}),
      at,
    });
    return rec;
  }

  /**
   * Record the late settlement of a provider send that had timed out. Runs in the serial
   * queue (outside the original call's context); only an unresolved record is changed.
   */
  private settleLate(
    req: TransmitRequest,
    outcome: ProviderSendResult | undefined,
    why: string,
    attempt: { readonly number: number; readonly resend: boolean },
    unsent?: () => TransmitResult | undefined,
  ) {
    this.inside.exit(() => {
      void this.exclusive(async () => {
        this.inFlight.delete(req.messageId);
        if (this.closed) return; // the durable record stays unresolved
        const rec = this.state.transmissions[req.messageId];
        const open = rec && (rec.status === "attempting" || rec.status === "uncertain");
        // Only the latest attempt may move the record; and a late REFUSAL of a resend says
        // nothing about an EARLIER request, which stays unresolved (positive evidence only).
        const current = rec?.attempts === attempt.number;
        if ((!rec || (open && current)) && outcome?.outcome !== "accepted" && unsent?.()) {
          // The dispatch fence established that this timed-out attempt never left.
          this.persist();
          return;
        }
        if (open && outcome?.outcome === "accepted")
          this.noteTransmission(req, "sent", {
            providerRef: outcome.providerRef,
            detail: "provider accepted after the effect timeout (late response)",
          });
        else if (open && current && outcome?.outcome === "rejected" && attempt.resend)
          this.noteTransmission(req, "uncertain", {
            detail: `resend refused after the effect timeout (${outcome.detail.slice(0, 160)}); an earlier request remains unresolved`,
          });
        else if (open && current && outcome?.outcome === "rejected") {
          this.noteTransmission(req, "not-sent", {
            detail: `provider refused after the effect timeout: ${outcome.detail.slice(0, 200)}`,
          });
          delete this.state.domain[`_agreementDue:${req.messageId}`];
        } else if (open && current && !outcome)
          this.noteTransmission(req, "uncertain", { detail: `late settlement: ${why}` });
        else this.noteSupersededResponse(req, attempt.number, outcome);
        this.persist();
      }, true).catch(() => undefined);
    });
  }

  /** Keep a provider answer that no longer decides the record. */
  private noteSupersededResponse(
    req: TransmitRequest,
    attempt: number,
    outcome: ProviderSendResult | undefined,
  ): void {
    this.record({
      type: "transmission-late-response",
      ...this.inConversation(this.state.outbox[req.messageId]?.conversation),
      attempt,
      message: req.messageId,
      binding: req.binding,
      outcome: outcome?.outcome ?? "unknown",
      ...(outcome?.outcome === "accepted" ? { providerRef: outcome.providerRef } : {}),
      at: this.now(),
    });
  }

  private refuseTransmission(
    req: TransmitRequest,
    reason: TransmissionRefusal,
    detail: string,
  ): TransmitResult {
    const due = `_agreementDue:${req.messageId}`;
    if (reason === "pending-agreement") {
      this.setDomain(due, true, this.state.outbox[req.messageId]?.conversation);
      return { status: "waiting", reason, detail };
    }
    // A stop ends with a resume, and a failed lookup can pass. A call for another binding says
    // nothing about a request that has started. Any other refusal is final.
    const other =
      reason === "wire-mismatch" &&
      (this.inFlight.has(req.messageId) ||
        this.state.transmissions[req.messageId]?.status === "attempting");
    if (reason !== "stopped-by-principal" && reason !== "lookup-failed" && !other)
      delete this.state.domain[due];
    this.record({
      type: "transmission-refused",
      message: req.messageId,
      ...this.inConversation(this.state.outbox[req.messageId]?.conversation),
      binding: req.binding,
      reason,
      detail,
      at: this.now(),
    });
    return { status: "refused", reason, detail };
  }

  private transmissionPayloadDiffers(rec: TransmissionRecord, req: TransmitRequest): boolean {
    return (
      rec.binding !== req.binding ||
      rec.externalId !== req.externalId ||
      rec.wireDigest !== req.wireDigest ||
      (rec.status !== "not-sent" &&
        rec.mimeDigest !== undefined &&
        rec.mimeDigest !== req.mimeDigest)
    );
  }

  /** Phase 1 (serial): what to do with this request now. */
  private async transmitStart(
    req: TransmitRequest,
    io: TransmissionIo,
    provisional?: ProvisionalReply,
  ): Promise<TransmitStep> {
    const queued = this.state.outbox[req.messageId];
    if (
      queued &&
      this.state.domain[`_agreementDue:${req.messageId}`] &&
      !this.inFlight.has(req.messageId)
    ) {
      // Nothing brings back a message that expired while it was due, so this comes before the
      // stop, the binding and an earlier attempt. What that attempt left uncertain stays on
      // its record.
      const expiresAt = messageDeadline(this.outboundFromEntry(queued).message);
      if (!instantBefore(this.now(), expiresAt))
        return {
          result: this.refuseTransmission(req, "expired", `message expired at ${expiresAt}`),
        };
    }
    const stopped = this.stoppedTransmission(req);
    if (stopped) return { result: this.refuseTransmission(req, ...stopped) };
    if (provisional && provisional.controlSequence !== this.principalControl().sequence)
      return {
        result: this.refuseTransmission(
          req,
          "stopped-by-principal",
          "The principal stopped the agent.",
        ),
      };
    if (io.notReady !== undefined)
      return { result: { status: "waiting", reason: "not-ready", detail: io.notReady } };
    const rec = this.state.transmissions[req.messageId];
    if (rec && this.transmissionPayloadDiffers(rec, req)) {
      return {
        result: this.refuseTransmission(
          req,
          "wire-mismatch",
          "a different payload is already recorded for this message",
        ),
      };
    }
    const message = queued && this.outboundFromEntry(queued).message;
    // The protocol asks for an acceptance again until it has its final answer, and for that
    // answer each time the acceptance comes again.
    const repeats = io.idempotentResend && message && this.repeatedCommitment(message);
    if (rec?.status === "sent" && repeats) return { repeat: queued };
    if (rec?.status === "sent") {
      this.record({
        type: "transmission-duplicate",
        message: req.messageId,
        ...this.inConversation(this.state.outbox[req.messageId]?.conversation),
        binding: req.binding,
        at: this.now(),
      });
      return {
        result: {
          status: "duplicate",
          ...(rec.providerRef ? { providerRef: rec.providerRef } : {}),
        },
      };
    }
    // Never two concurrent requests from this process for one message.
    if (this.inFlight.has(req.messageId) && !io.lookup)
      return {
        result: {
          status: "uncertain",
          detail: "a request for this message from this process is still pending",
        },
      };
    if (rec && (rec.status === "attempting" || rec.status === "uncertain")) {
      // Never retry blindly. A receiver that deduplicates by the signed message id makes an
      // identical resend safe (it cannot duplicate a business effect) — re-authorised first;
      // otherwise positive evidence reconciles and only a declared-final absence permits
      // another attempt.
      // Version 0.2 of the agreement rules sends the same bytes again in two cases only: a
      // repeated commitment, and a send that a stop of the process cut off.
      const held = this.holdsForAgreementUnder(message?.configuration);
      const resend =
        !held ||
        (!this.inFlight.has(req.messageId) &&
          (repeats || this.interruptedSends.has(req.messageId)));
      if (io.idempotentResend && resend) return this.transmitAttempt(req, io, true);
      if (!io.lookup) {
        const detail = "no provider lookup available";
        this.noteTransmission(req, "uncertain", { detail: `unresolved: ${detail}` });
        return { result: { status: "uncertain", detail } };
      }
      return { lookup: rec.attempts };
    }
    return this.transmitAttempt(req, io, false, provisional?.entry);
  }

  /** Lookup of an earlier request (no runtime lock held); malformed/failed → unknown. */
  private async lookupOutside(io: TransmissionIo): Promise<ProviderLookupResult> {
    if (!io.lookup) return { outcome: "unknown", detail: "no provider lookup available" };
    try {
      return (
        providerLookupResultOf(await this.bounded(io.lookup(), "provider lookup")) ?? {
          outcome: "unknown",
          detail: "malformed provider lookup result",
        }
      );
    } catch (error) {
      return { outcome: "unknown", detail: (error as Error).message.slice(0, 200) };
    }
  }

  /** Phase 1b (serial): act on a lookup result. */
  private async transmitAfterLookup(
    req: TransmitRequest,
    io: TransmissionIo,
    attempt: number,
    lookup: ProviderLookupResult,
  ): Promise<TransmitStep> {
    const rec = this.state.transmissions[req.messageId];
    // A definitive rejection can close the attempt while this lookup is outstanding, and a new
    // attempt can follow. Its provider reference does not answer for the attempt looked up.
    if (!rec || rec.attempts !== attempt)
      return {
        result: { status: "uncertain", detail: "the attempt changed during provider lookup" },
      };
    if (rec.status === "sent")
      return {
        result: {
          status: "duplicate",
          ...(rec.providerRef ? { providerRef: rec.providerRef } : {}),
        },
      };
    if (rec.status === "not-sent")
      return {
        result: {
          status: "not-sent",
          detail: rec.detail ?? "the attempt ended during provider lookup",
        },
      };
    let found = lookup;
    if (found.outcome === "found") {
      this.noteTransmission(req, "sent", {
        providerRef: found.providerRef,
        detail: "reconciled by provider lookup",
      });
      return { result: { status: "sent", providerRef: found.providerRef, reconciled: true } };
    }
    if (found.outcome === "absent" && this.inFlight.has(req.messageId))
      found = { outcome: "unknown", detail: "an earlier request is still in flight" };
    else if (found.outcome === "absent" && io.finalAbsence !== true)
      found = {
        outcome: "unknown",
        detail: "absence reported, but the provider does not declare it final",
      };
    if (found.outcome === "unknown") {
      this.noteTransmission(req, "uncertain", { detail: `unresolved: ${found.detail}` });
      return { result: { status: "uncertain", detail: found.detail } };
    }
    this.noteTransmission(req, "not-sent", {
      detail: "provider reports the operation absent and final",
    });
    return this.transmitAttempt(req, io, false);
  }

  /**
   * Re-decide NOW and write the attempt ahead. A refusal leaves an unresolved record
   * unresolved: refusing a resend is not evidence that the earlier request was not delivered.
   */
  private async transmitAttempt(
    req: TransmitRequest,
    io: TransmissionIo,
    resend: boolean,
    provisional?: OutboxEntry,
  ): Promise<TransmitStep> {
    if (io.sendRefusal !== undefined)
      return { result: this.refuseTransmission(req, "wire-mismatch", io.sendRefusal) };
    const entry = provisional ?? this.state.outbox[req.messageId];
    // The peer needs a commitment however often it was tried before.
    const unlimited =
      resend && entry && this.repeatedCommitment(this.outboundFromEntry(entry).message);
    const refusal = await this.transmissionRefusal(
      req,
      unlimited ? Number.POSITIVE_INFINITY : io.maxAttempts,
      entry,
    );
    if (refusal) return { result: this.refuseTransmission(req, refusal[0], refusal[1]) };
    const checked = provisional ?? this.state.outbox[req.messageId];
    const approvalCurrent = checked && this.approvalAtSend(checked);
    const attempts = this.state.transmissions[req.messageId]?.attempts ?? 0;
    const message = checked && this.outboundFromEntry(checked).message;
    // Write-ahead: the attempt is durable before the provider sees anything.
    this.noteTransmission(req, "attempting", {
      attempts: attempts + 1,
      ...(message && { conversation: message.conversation, expiresAt: messageDeadline(message) }),
      ...(resend
        ? { detail: "identical resend after an unresolved attempt (receiver deduplicates)" }
        : {}),
    });
    this.inFlight.add(req.messageId);
    const path = this.outboundRoots?.snapshot();
    return {
      send: attempts + 1,
      resend,
      approvalCurrent,
      status: checked && this.statusAnswers?.beginSending(checked),
      ...(path && { check: path }),
    };
  }

  /** Phase 2 (no lock) + phase 3 (serial): perform the request and record its outcome. */
  private async sendOutside(
    req: TransmitRequest,
    io: TransmissionIo,
    attempt: number,
    resend: boolean,
    approvalCurrent?: () => boolean,
    status?: ReturnType<MandateStatusGate["beginSending"]>,
    provisional?: ProvisionalReply,
    rootCheck?: ReturnType<OutboundRoots["snapshot"]>,
  ): Promise<TransmitResult> {
    const sending = { pending: false };
    try {
      return await this.sendWithChecks(
        req,
        io,
        attempt,
        resend,
        sending,
        approvalCurrent,
        status,
        provisional,
        rootCheck,
      );
    } finally {
      // A timed-out send still owns its answer until its promise settles.
      if (!sending.pending) {
        const current = this.state.transmissions[req.messageId];
        if (!current || current.attempts === attempt) this.inFlight.delete(req.messageId);
        status?.close();
      }
    }
  }

  private async sendWithChecks(
    req: TransmitRequest,
    io: TransmissionIo,
    attempt: number,
    resend: boolean,
    sending: { pending: boolean },
    approvalCurrent?: () => boolean,
    status?: ReturnType<MandateStatusGate["beginSending"]>,
    provisional?: ProvisionalReply,
    rootCheck?: ReturnType<OutboundRoots["snapshot"]>,
  ): Promise<TransmitResult> {
    const due = this.state.domain[`_agreementDue:${req.messageId}`];
    const entry = provisional?.entry ?? this.state.outbox[req.messageId];
    const message = entry && this.outboundFromEntry(entry).message;
    const namedRequest = entry?.namedApproval;
    const named =
      namedRequest && message
        ? await this.exclusive(() =>
            this.resolveNamedApprovalDelivery(namedRequest.actionDigest, message),
          )
        : undefined;
    // The initial provider check and the dispatch fence make exactly the same decision.
    const check = () => {
      const at = this.now();
      const namedPending =
        !!entry?.namedApproval &&
        !!message &&
        this.namedApprovalStillNeeded(entry.namedApproval, message, at, named?.actors);
      const address = message?.to;
      const endpoints = named?.keys
        .filter(
          (key) =>
            this.trust.actorResolver(at)(key.kid) &&
            insideKeyWindow(key, at) &&
            !this.approvalSenderBlocked(address?.party ?? "", key, at),
        )
        .flatMap(({ endpoints }) => endpoints ?? []);
      let sendRefusal: [TransmissionRefusal, string] | undefined;
      // Stop/close and identity checks precede release checks, which can write gate notes.
      if (
        this.stopped ||
        (provisional && provisional.controlSequence !== this.principalControl().sequence)
      )
        sendRefusal = ["stopped-by-principal", "The principal stopped the agent."];
      else if (this.closed)
        sendRefusal = ["unknown-message", "The runtime closed before dispatch."];
      else if (provisional && !this.state.transmissions[req.messageId])
        sendRefusal = ["unknown-message", "The provisional transmission is no longer available."];
      else if (!entry || (!provisional && this.state.outbox[req.messageId] !== entry) || !message)
        sendRefusal = ["unknown-message", "The outbox entry is no longer available."];
      const answered = !sendRefusal && resend && !!message && this.answeredAcceptance(message);
      // The final answer came in meanwhile, so the acceptance does not go again.
      if (answered) sendRefusal = ["no-agreement", "the acceptance no longer waits for its answer"];
      const release =
        !sendRefusal && entry && message
          ? this.refusalAtSend(entry, message, at, approvalCurrent, status, rootCheck)
          : undefined;
      const { agreement, refusal } = release ?? {};
      if (!sendRefusal) {
        if (release?.sendRefusal) sendRefusal = release.sendRefusal;
        else if (entry?.namedApproval && (!namedPending || !address?.party))
          sendRefusal = ["not-authorised", "The named approval request is no longer required."];
        else if (entry?.namedApproval && address?.party && !endpoints?.length)
          sendRefusal = ["not-authorised", this.unroutedApprovalDetail([address.party])];
      }
      return { sendRefusal, answered, agreement, refusal, namedPending, address, endpoints };
    };
    const finishRefusal = (checked: ReturnType<typeof check>): TransmitResult => {
      const [reason, detail] = checked.sendRefusal ?? [
        "unknown-message",
        "The outbox entry is unavailable.",
      ];
      // A closed runtime can report the refusal but no longer owns the durable state.
      if (this.closed) return { status: "refused", reason, detail };
      if (reason === "stopped-by-principal")
        this.outbound.stopForPrincipal(req.messageId, entry?.conversation);
      this.finishUnsentTransmission(
        req,
        { number: attempt, resend },
        reason === "stopped-by-principal" ? "Stopped before calling the provider." : detail,
        due,
      );
      if (checked.answered) {
        delete this.state.domain[`_agreementDue:${req.messageId}`];
        return { status: "duplicate" };
      }
      if (message) this.recordRefusalAtSend(message, checked);
      if (
        reason !== "stopped-by-principal" &&
        entry?.namedApproval &&
        checked.namedPending &&
        checked.address?.party &&
        (checked.refusal || !checked.endpoints?.length)
      )
        this.recordNamedApprovalHold(
          entry.namedApproval.actionDigest,
          entry.conversation,
          checked.address.party,
        );
      return this.refuseTransmission(req, reason, detail);
    };
    const initial = check();
    if (initial.sendRefusal || !entry || !message)
      return this.exclusive(async () => {
        const result = finishRefusal(initial);
        if (!this.closed) this.persist();
        return result;
      });
    this.assertOpen();
    const outbound = this.outboundFromEntry(entry, message, initial.endpoints);
    // A send that starts is no longer cut off, unless the last check refuses it.
    const interrupted = this.interruptedSends.delete(req.messageId);
    let passed = false;
    let refused: ReturnType<typeof check> | undefined;
    const lastCheck = () => {
      const checked = check();
      if (checked.sendRefusal) {
        refused = checked;
        if (interrupted && !passed) this.interruptedSends.add(req.messageId);
        throw new TransmissionLastCheckError(...checked.sendRefusal);
      }
      passed = true;
    };
    const unsent = () => (!passed && refused ? finishRefusal(refused) : undefined);
    // A timeout does not cancel the request: keep observing it and record its settlement.
    let settled = false;
    sending.pending = true;
    const call = (async () => io.send(outbound, lastCheck))().finally(() => {
      sending.pending = false;
      settled = true;
      status?.close();
    });
    let sent: ProviderSendResult | undefined;
    let failure: string | undefined;
    try {
      sent = providerSendResultOf(await this.bounded(call, "provider send"));
      if (!sent) failure = "malformed provider send result";
    } catch (error) {
      failure = `provider error: ${(error as Error).message.slice(0, 200)}`;
    }
    if (failure && !settled) {
      const ctx = { number: attempt, resend };
      call.then(
        (v) =>
          this.settleLate(req, providerSendResultOf(v), "malformed provider result", ctx, unsent),
        (e: unknown) =>
          this.settleLate(req, undefined, `provider error: ${String(e)}`, ctx, unsent),
      );
    } else this.inFlight.delete(req.messageId);
    return this.exclusive(async () => {
      // A closed runtime no longer owns the state: the durable record stays `attempting`
      // (unresolved) and is reconciled by the next owner.
      if (this.closed) {
        if (sent?.outcome !== "accepted" && !passed && refused) return finishRefusal(refused);
        return {
          status: "uncertain",
          detail: "the runtime closed before the outcome was recorded",
        } as TransmitResult;
      }
      let result: TransmitResult;
      const fenceRefusal = !passed && refused;
      const rec = this.state.transmissions[req.messageId];
      if (rec?.status === "sent" && rec.providerRef) {
        // An overlapping lookup already found the message. No later answer can undo that.
        this.noteSupersededResponse(req, attempt, sent);
        result = { status: "sent", providerRef: rec.providerRef, reconciled: true };
      } else if (
        (rec || !fenceRefusal) &&
        rec?.attempts !== attempt &&
        sent?.outcome !== "accepted"
      ) {
        this.noteSupersededResponse(req, attempt, sent);
        result = { status: "uncertain", detail: "a newer attempt replaced this one" };
      } else if (sent?.outcome !== "accepted" && fenceRefusal) {
        result = finishRefusal(fenceRefusal);
      } else if (failure || !sent) {
        const detail = failure ?? "malformed provider send result";
        this.noteTransmission(req, "uncertain", { detail });
        result = { status: "uncertain", detail };
      } else if (sent.outcome === "accepted") {
        if (rec) this.noteTransmission(req, "sent", { providerRef: sent.providerRef });
        else this.noteSupersededResponse(req, attempt, sent);
        result = { status: "sent", providerRef: sent.providerRef, reconciled: false };
      } else if (resend) {
        // This attempt was refused, but an EARLIER request may have been delivered.
        const detail = `resend refused (${sent.detail.slice(0, 160)}); an earlier request remains unresolved`;
        this.noteTransmission(req, "uncertain", { detail });
        result = { status: "uncertain", detail };
      } else {
        this.noteTransmission(req, "not-sent", { detail: sent.detail.slice(0, 200) });
        // The peer or provider refused it. The host reports that and does not try again.
        delete this.state.domain[`_agreementDue:${req.messageId}`];
        result = { status: "not-sent", detail: sent.detail };
      }
      this.persist();
      return result;
    }, true);
  }

  private namedApprovalStillNeeded(
    request: NonNullable<OutboxEntry["namedApproval"]>,
    message: AnyMessage,
    at: string,
    actors: ResolvedApprovalActors | undefined,
  ): boolean {
    const digest = request.actionDigest;
    const pending = this.state.pending[digest];
    const party = message.to?.party;
    if (
      !pending?.namedApproval ||
      actionDigest(pending.intent) !== digest ||
      message.kind !== "invoke" ||
      message.body.operation.id !== NAMED_APPROVAL_OPERATION.id ||
      message.body.operation.version !== NAMED_APPROVAL_OPERATION.version ||
      !party ||
      this.lastNamedApprovalAnswer(digest, party) !== request.previousAnswer ||
      this.approvalConfiguration(pending.conversation) !== message.configuration
    )
      return false;
    const rule = this.namedApprovalRule(pending, at);
    if (
      !rule?.people?.includes(party) ||
      digestOf(message.body.input) !==
        digestOf({ action: pending.intent.action, actionDigest: digest, count: rule.count })
    )
      return false;
    const approvals = this.designatedApprovals(pending.intent, rule, at, { actors });
    return approvals.state === "missing" && !approvals.valid.some(({ signer }) => signer === party);
  }

  /** Resolve the addressed identity at the provider boundary. The caller checks all key
   * windows and the current mandate after these lookups, then starts I/O without yielding.
   */
  private async resolveNamedApprovalDelivery(digest: string, message: AnyMessage) {
    const pending = this.state.pending[digest];
    const party = message.to?.party;
    const actor = message.to?.actor;
    if (!pending || !party || !actor) return;
    const configuration = this.approvalConfiguration(pending.conversation);
    if (configuration !== message.configuration) return;
    const actors = await this.resolveApprovalActors(pending.intent);
    const candidates = this.namedApprovalRouteCandidates(party).filter(
      (key) => key.subject === actor,
    );
    const keys = await Promise.all(
      candidates.map(async (pin) => {
        const key = await this.inbound
          .approvalActorKey(configuration, pin.kid)
          .catch(() => undefined);
        return key?.subject === actor && key.party === party
          ? { ...key, endpoints: pin.endpoints }
          : undefined;
      }),
    );
    const refused = await this.outbound
      .webIdRecipient(actor, message.configuration, digest)
      .catch(() => "lookup-failed");
    return { actors, keys: refused ? [] : keys.filter((key) => key !== undefined) };
  }

  private finishUnsentTransmission(
    req: TransmitRequest,
    attempt: { number: number; resend: boolean },
    detail: string,
    /** The due mark when the attempt began. A timeout has removed it since. */
    began?: RuntimeState["domain"][string],
  ): void {
    const prior = this.state.transmissions[req.messageId];
    if (
      !prior ||
      (prior.status !== "attempting" && prior.status !== "uncertain") ||
      prior.attempts !== attempt.number
    )
      return;
    this.inFlight.delete(req.messageId);
    const due = this.state.domain[`_agreementDue:${req.messageId}`] ?? began;
    // A send that an earlier process left open is as open as before. The next start looks for it.
    const open = due && this.interruptedSends.has(req.messageId) ? "attempting" : "uncertain";
    this.noteTransmission(req, attempt.resend ? open : "not-sent", { detail });
    // This attempt sent nothing. The reason for the refusal decides whether the message stays due.
    if (due && this.state.outbox[req.messageId])
      this.state.domain[`_agreementDue:${req.messageId}`] = due;
  }

  /** The stop landed between the durable transmission decision and provider I/O. */
  private stopTransmissionBeforeIo(
    req: TransmitRequest,
    attempt?: { number: number; resend: boolean },
  ): Promise<TransmitResult> {
    return this.exclusive(async () => {
      const entry = this.state.outbox[req.messageId];
      this.outbound.stopForPrincipal(req.messageId, entry?.conversation);
      if (attempt)
        this.finishUnsentTransmission(req, attempt, "Stopped before calling the provider.");
      const result = this.refuseTransmission(
        req,
        "stopped-by-principal",
        "The principal stopped the agent.",
      );
      this.persist();
      return result;
    });
  }

  private unlistedTransmission(message: AnyMessage): [TransmissionRefusal, string] | undefined {
    if (
      (message.kind === "invoke" || message.kind === "propose" || message.kind === "deliver") &&
      !(
        message.kind === "invoke" &&
        message.body.operation.id === NAMED_APPROVAL_OPERATION.id &&
        this.state.outbox[message.id]?.namedApproval
      ) &&
      !this.operationListed(message.conversation, message.body.operation)
    )
      return [
        "unsupported-operation",
        "The operation is absent from the implementation statement.",
      ];
    return undefined;
  }

  private stoppedTransmission(
    req: TransmitRequest,
    entry = this.state.outbox[req.messageId],
  ): [TransmissionRefusal, string] | undefined {
    if (!this.stopped) return undefined;
    if (entry?.intent) {
      const message = this.outboundFromEntry(entry).message;
      const unlisted = this.unlistedTransmission(message);
      if (unlisted) return unlisted;
      this.authorise(entry.intent, true, message.evidence);
    } else {
      this.outbound.stopBoundary(req.messageId, entry?.conversation);
    }
    return ["stopped-by-principal", "The principal stopped the agent."];
  }

  /** Why a (re)transmission must not happen now, or undefined if it may. */
  private async transmissionRefusal(
    req: TransmitRequest,
    maxAttempts = MAX_TRANSMISSION_ATTEMPTS,
    entry = this.state.outbox[req.messageId],
  ): Promise<[TransmissionRefusal, string] | undefined> {
    const stopped = this.stoppedTransmission(req, entry);
    if (stopped) return stopped;
    if (!entry) return ["unknown-message", "not a message in this agent's outbox"];
    if (wireDigest(entry.wire) !== req.wireDigest)
      return ["wire-mismatch", "payload differs from the outbox entry"];
    const message = this.outboundFromEntry(entry).message;
    const unlisted = this.unlistedTransmission(message);
    if (unlisted) return unlisted;
    if (this.outboundRoots) {
      const conv = this.state.conversations[entry.conversation];
      if (
        !conv ||
        entry.namedApproval ||
        !entry.message ||
        (entry.intent && !entry.intent.recipientKey)
      )
        return ["not-authorised", "No verified route for this release."];
      try {
        await this.prepareRecipient(conv, entry.intent, message.evidence, message, message.to);
      } catch (error) {
        if (!(error instanceof MessageReleaseError)) throw error;
        return [
          (error.result.reason ?? "lookup-failed") as TransmissionRefusal,
          "No verified route for this release.",
        ];
      }
    }
    if (entry.intent) await this.refreshApprovalActors(entry.intent);
    await this.statusAnswers?.readEntries([entry]);
    const interrupted = this.stoppedTransmission(req, entry);
    if (interrupted) return interrupted;
    const refusal = this.dispatchRefusal(entry, message);
    if (refusal) {
      if (
        (this.outboundRoots ||
          refusal.reason === "not-authorised" ||
          refusal.reason === "no-agreement" ||
          (this.commitments02(entry.conversation) && refusal.reason === "expired") ||
          refusal.statusRule) &&
        !refusal.decided
      ) {
        this.outbound.refuseQueuedRelease(message, { ...refusal, reason: refusal.reason });
        if (entry.namedApproval && message.to?.party)
          this.recordNamedApprovalHold(
            entry.namedApproval.actionDigest,
            entry.conversation,
            message.to.party,
          );
      }
      return [
        (this.outboundRoots?.current()?.reason ?? refusal.reason) as TransmissionRefusal,
        refusal.statusRule ? `${refusal.reason}: ${refusal.detail}` : refusal.detail,
      ];
    }
    const attempts = this.state.transmissions[req.messageId]?.attempts ?? 0;
    if (attempts >= maxAttempts)
      return ["attempt-limit", `${attempts} provider attempts already made`];
    return undefined;
  }

  /**
   * Re-evaluate a protected disclosure's conditions NOW with the role's checkers (no handler is
   * re-run). Returns why the disclosure must not happen, or undefined. Fails closed on an
   * unknown kind or a checker error; every evaluation is recorded (payload-free).
   */
  private conditionFailure(
    entry: Pick<OutboxEntry, "id" | "conditions"> & Partial<Pick<OutboxEntry, "conversation">>,
    record = true,
  ): string | undefined {
    for (const c of entry.conditions ?? []) {
      const check = this.options.disclosureChecks?.[c.kind];
      let result: ReturnType<DisclosureCheck>;
      try {
        result = check
          ? check(c.ref, this.now())
          : { ok: false, reason: `no checker for condition ${c.kind} (fails closed)` };
      } catch (error) {
        result = { ok: false, reason: `checker failed: ${(error as Error).message.slice(0, 160)}` };
      }
      if (record)
        this.record({
          type: "disclosure-condition",
          messageId: entry.id,
          ...this.inConversation(entry.conversation),
          kind: c.kind,
          ref: c.ref,
          outcome: result.ok ? "holds" : "fails",
          ...(result.ok ? {} : { reason: result.reason }),
          at: this.now(),
        });
      if (!result.ok) return `${c.kind}: ${result.reason}`;
    }
    return undefined;
  }

  /**
   * Would the protected content of this outbox entry be disclosable NOW? (For local renderings
   * such as the operator's outbound list, which must not show a disclosure that no longer
   * holds.) Recheck the queued release too: listing an entry does not approve its rendering.
   * Not recorded (a rendering is not a transmission).
   */
  disclosureHold(messageId: Iri): { protected: boolean; holds: boolean; reason?: string } {
    const entry = this.state.outbox[messageId];
    if (entry) {
      const refusal = this.queuedReleaseRefusal(
        entry,
        this.outboundFromEntry(entry).message,
        "render",
      );
      if (refusal) return { protected: true, holds: false, reason: refusal.detail };
    }
    if (!entry?.conditions?.length) return { protected: false, holds: true };
    const failure = this.conditionFailure(entry, false);
    return failure
      ? { protected: true, holds: false, reason: failure }
      : { protected: true, holds: true };
  }

  /** Read-only response fence for a reply whose signed bytes were already sent. */
  mayRepeatReply(messageId: Iri): boolean {
    if (this.closed || this.stopped) return false;
    const entry = this.state.outbox[messageId];
    if (!entry) return false;
    const { message } = this.outboundFromEntry(entry);
    return (
      !this.answeredAcceptance(message) &&
      (instantBefore(this.now(), messageDeadline(message)) || this.repeatedCommitment(message)) &&
      !this.messageAgreementRefusal(message) &&
      this.disclosureHold(messageId).holds
    );
  }

  /** Bound a provider call by the effect timeout (a timeout is treated as uncertain). */
  private bounded<T>(p: Promise<T>, what: string): Promise<T> {
    const ms = this.options.effectTimeoutMs ?? DEFAULT_EFFECT_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
  }

  /** Save the current state and audit head for a host-managed checkpoint. */
  checkpoint(): Promise<void> {
    return this.exclusive(async () => {
      this.recordRateRefusals();
      this.saveState();
    });
  }

  /** Apply the retention policy now (it also runs before new conversations are opened). */
  compact(): Promise<CompactionReport> {
    return this.exclusive(async () => {
      const report = this.compactNow();
      this.persist();
      return report;
    });
  }

  private compactNow(): CompactionReport {
    // Retention removes a closed conversation with its settled effects: settle any receipt
    // they still owe first, so pruning never drops one silently.
    for (const key of Object.keys(this.state.effects)) this.settleUnsendableReceipt(key);
    if (this.hasCommitments02()) {
      this.expireAcceptQuestions();
      this.pruneSeen(this.clock().getTime());
    }
    const protectedAgreements = this.hasCommitments02()
      ? this.recordedAgreements().pendingConversations()
      : new Set<string>();
    for (const duty of Object.values(this.state.duties.work)) {
      const conversation = duty.conversation ?? this.state.agreements[duty.source]?.conversation;
      if (
        conversation &&
        this.commitments02(conversation) &&
        ["pending", "blocked"].includes(duty.status)
      )
        protectedAgreements.add(conversation);
    }
    for (const [key, value] of Object.entries(this.state.domain)) {
      const owner = domainOwner(value);
      if (!owner || !/^_agreement(?:Wait|After|Due):/.test(key)) continue;
      const due = key.startsWith("_agreementDue:")
        ? this.state.outbox[key.slice("_agreementDue:".length)]
        : undefined;
      // An expired message can no longer be sent, so it keeps nothing alive.
      if (due && !instantBefore(this.now(), this.outboundFromEntry(due).message.expiresAt))
        continue;
      protectedAgreements.add(owner);
    }
    for (const { grant } of Object.values(this.state.pendingPodGrants)) {
      const conversation = this.state.agreements[grant.pointer.agreement]?.conversation;
      if (conversation && this.commitments02(conversation)) protectedAgreements.add(conversation);
    }
    for (const offer of Object.values(this.state.recordMessages))
      if (offer.settledAccept && (!offer.answer || offer.performancePending))
        protectedAgreements.add(offer.conversation);
    for (const a of Object.values(this.state.agreements))
      if (
        a.offeror.actor !== this.identity.actor &&
        a.acceptor.actor === this.identity.actor &&
        this.commitments02(a.conversation) &&
        this.agreementLive(a.id, a.conversation) &&
        this.state.conversations[a.conversation]?.peerAcknowledgedAgreement !== a.id
      )
        protectedAgreements.add(a.conversation);
    const acceptedExchanges = new Set(
      Object.values(this.state.agreements).flatMap((a) =>
        this.commitments02(a.conversation) && a.acceptor.actor === this.identity.actor
          ? [a.offer, a.acceptance]
          : [],
      ),
    );
    const report = compactState(this.state, this.now(), this.retention, {
      protectedAgreements,
      acceptedExchanges,
      trackHandOff: this.options.trackHandOff ?? false,
      maxClockSkewMs: this.limits.maxClockSkewMs,
    });
    if (report.removedConversations > 0 || report.removedApprovals > 0 || report.removedTasks > 0) {
      this.record({ type: "retention-compaction", ...report, at: this.now() });
    }
    return report;
  }

  // ---------------------------------------------------------------- local tasks

  tasks(): readonly TaskState[] {
    return Object.values(this.state.tasks);
  }

  /**
   * Run one local effect with no peer conversation (e.g. a booking through a remembered
   * conventional service). Same executor rules: mandate check, owner approval, write-ahead,
   * idempotency key, reconciliation. Calling again with the same task id is idempotent.
   */
  runTask(input: {
    taskId: Iri;
    kind: string;
    plan: EffectPlan;
    /** Where the core took this task from, when it came from a received message. */
    origin?: ProposalOrigin;
  }) {
    return this.runLocalTask(input);
  }

  private runLocalTask(
    input: {
      taskId: Iri;
      kind: string;
      plan: EffectPlan;
      /** Where the core took this task from, when it came from a received message. */
      origin?: ProposalOrigin;
    },
    challenge?: EmailChallenge,
  ): Promise<{
    task: TaskState;
    effect?: EffectState;
    decisions: readonly AuthorisationDecision[];
    pendingApproval?: string;
  }> {
    if (
      this.inbound.roots &&
      (!input?.plan ||
        input.plan.intent.action === "pay" ||
        input.plan.adapter === POD_ACCESS_ADAPTER ||
        this.effectAdapters.get(input.plan.adapter)?.plainTextEmail ||
        this.effectAdapters.get(input.plan.adapter)?.releasesRecord)
    )
      return Promise.reject(
        new RejectError("unsupported-configuration", "This effect needs a separate trust path."),
      );
    input = copyData(input);
    return this.exclusive(async () => {
      const at = this.now();
      let task = this.state.tasks[input.taskId];
      if (!task) {
        this.guardCapacity();
        task = {
          id: input.taskId,
          kind: input.kind,
          effectKey: input.plan.key,
          status: "running",
          createdAt: at,
          updatedAt: at,
        };
        this.state.tasks[task.id] = task;
      }
      if (task.effectKey !== input.plan.key)
        throw new Error("task id reused for a different effect");
      const effect = this.state.effects[input.plan.key];
      if (task.status !== "concluded" && !(effect?.status === "concluded")) {
        this.proposalOrigin = input.origin;
        try {
          await this.runEffect(task.id, input.plan, task.id, challenge);
        } finally {
          this.proposalOrigin = undefined;
        }
      }
      let after = this.state.tasks[task.id] as TaskState;
      if (
        !this.state.effects[input.plan.key] &&
        (this.stopped || this.decisions.some(({ reason }) => reason === "unsupported-operation"))
      ) {
        after = { ...after, status: "denied", updatedAt: this.now() };
        this.state.tasks[task.id] = after;
      }
      const pending = Object.values(this.state.pending).find((p) => p.conversation === task.id);
      if (
        pending &&
        after.status === "running" &&
        this.state.effects[input.plan.key]?.status === "planned"
      ) {
        after = { ...after, status: "pending-approval", updatedAt: this.now() };
        this.state.tasks[task.id] = after;
      }
      this.persist();
      return {
        task: after,
        ...(this.state.effects[input.plan.key]
          ? { effect: this.state.effects[input.plan.key] as EffectState }
          : {}),
        decisions: [...this.decisions],
        ...(pending ? { pendingApproval: pending.actionDigest } : {}),
      };
    });
  }

  // ---------------------------------------------------------------- approvals

  private park(
    ownerId: Iri,
    intent: ActionIntent,
    continuation: Continuation,
    changePhase = false,
    paymentBudget?: PaymentTaskBudget,
  ) {
    const digest = actionDigest(intent);
    const previous = this.state.pending[digest];
    if (previous && this.savedPlanQuestion(previous)) {
      this.approvalQuestions.delete(digest);
      this.takeNamedApprovalQuestion(digest);
      const pending = { actionDigest: digest, intent: previous.intent };
      if (this.publishingStep?.run) this.publishingStep.run.pending ??= pending;
      return pending;
    }
    const releaseBinding = snapshotApprovalRelease(
      intent,
      continuation,
      this.state.conversations[ownerId]?.openProposal,
      this.state.conversations[ownerId]?.openProposal
        ? this.getDomain(`_offer:${this.state.conversations[ownerId]!.openProposal!.id}`)
        : undefined,
    );
    if (paymentBudget) releaseBinding.paymentBudget = paymentBudget;
    let prompt = this.approvalQuestions.get(digest);
    if (
      this.commitments02(ownerId) &&
      releaseBinding.kind === "accept" &&
      releaseBinding.termsDigest
    ) {
      const offer = this.state.conversations[ownerId]?.openProposal;
      const terms = offer && this.getDomain(`_offer:${offer.id}`);
      if (offer && terms && typeof terms === "object" && !Array.isArray(terms)) {
        const operation = this.state.conversations[ownerId]?.operation;
        const handler = operation && this.handlers.get(operationKey(operation));
        const words =
          handler?.renderTerms?.(NamedValuesNode.from(terms, offer.id)) ??
          Object.entries(terms)
            .map(
              ([name, value]) =>
                `${name} = ${typeof value === "string" ? value : canonicalJson(value)}`,
            )
            .join("\n");
        const text = `Accept these terms from ${intent.recipient}? Their words (untrusted):\n${words}`;
        prompt = prompt ? `${prompt} ${text}` : text;
      }
    }
    this.approvalQuestions.delete(digest);
    const namedApproval = this.takeNamedApprovalQuestion(digest);
    const conv = this.state.conversations[ownerId];
    const step = this.publishingStep?.conversation === ownerId ? this.publishingStep : undefined;
    if (step && (continuation.type === "release-message" || continuation.type === "message")) {
      const after =
        step.plan && step.agreement ? { agreement: step.agreement, plan: step.plan } : step.after;
      if (after) continuation = { ...continuation, after };
    }
    const intentKey =
      continuation.type === "effect" ? `_effectIntent:${continuation.plan.key}` : undefined;
    const previousIntent = intentKey ? this.state.domain[intentKey] : undefined;
    this.state.pending[digest] = {
      actionDigest: digest,
      intent: copyData(intent),
      conversation: ownerId,
      continuation: copyData(continuation) as unknown as Json,
      releaseBinding,
      ...(prompt ? { prompt } : {}),
      ...(namedApproval ? { namedApproval } : {}),
      createdAt: this.now(),
    };
    if (intentKey) this.setDomain(intentKey, intent as unknown as Json, ownerId);
    try {
      if (changePhase && conv) this.apply(conv, { type: "approval-pending", at: this.now() });
      this.recordRequest(digest, ownerId, this.unroutedApprovalRecord(namedApproval));
      if (step && (continuation.type === "message" || continuation.type === "release-message")) {
        // The question now owns the held message and the rest of the plan.
        delete this.state.domain[step.key];
        if (step.offer) delete step.offer.performancePending;
        if (step.run) step.run.pending ??= { actionDigest: digest, intent };
        this.publishingStep = undefined;
      }
    } catch (error) {
      // The record never asked this question, so the earlier hold (if any) still stands.
      if (previous) this.state.pending[digest] = previous;
      else delete this.state.pending[digest];
      if (intentKey && previousIntent !== undefined) this.state.domain[intentKey] = previousIntent;
      else if (intentKey) delete this.state.domain[intentKey];
      if (conv) this.saveConversation(conv);
      throw error;
    }
    return { actionDigest: digest, intent };
  }

  /** The question a hold puts to a person. It is about what the hold is about (CORE-R-2). */
  private recordRequest(
    actionDigest: string | undefined,
    conversation: Iri,
    more: { detail?: string } = {},
  ) {
    const held = this.decided?.outcome === "ask-principal" ? this.decided.about : undefined;
    // A hold can be about the message that carries the action, or about another version of it.
    const same = !actionDigest || !held?.actionDigest || held.actionDigest === actionDigest;
    const pending =
      actionDigest && this.keepsRecordByPolicy() ? this.state.pending[actionDigest] : undefined;
    const rule = pending && this.namedApprovalRule(pending, this.now());
    const request = this.record({
      type: "approval-requested",
      ...(held && same
        ? { ...held, verdict: "ask-principal" }
        : actionDigest && actionSubject(actionDigest)),
      ...(actionDigest ? { actionDigest } : {}),
      conversation,
      at: this.now(),
      ...more,
    });
    if (rule && pending) {
      const question: OrganisationQuestion = {
        conversation: pending.intent.conversation,
        rule: copyData(rule),
        requester: this.approvalRequester(pending.intent.conversation),
        named: !!pending.namedApproval,
        configuration: this.approvalConfiguration(pending.intent.conversation),
      };
      this.setDomain(organisationQuestionKey(request.seq), question as unknown as Json);
    }
  }

  /** A message that waits for a named person gets no reply until they decide (CORE-C-7). */
  private heldForPrincipal(conv: ConversationState, detail: string) {
    this.recordRequest(undefined, conv.id, { detail });
    return {
      disposition: "pending-approval" as const,
      outbound: [],
      reason: "approval-required",
    };
  }

  /** What the latest row of this kind is about, for an entry that follows from it. */
  private aboutRow(is: (row: LedgerEntry["record"]) => boolean): RowAbout {
    return this.rowAbout(this.ledger.entries().findLast(({ record }) => is(record))?.record);
  }

  private rowAbout(row: Record<string, unknown> = {}): RowAbout {
    const about: RowAbout = {};
    for (const name of ROW_ABOUT) {
      const value = row[name];
      if (typeof value === "string") about[name] = value;
    }
    return about;
  }

  /** The question a person has answered about this action or message, and what was held for it. */
  private answerTo(decided: { actionDigest?: string; messageDigest?: string }) {
    const { messageId, messageDigest, digestBasis, check, configuration, reason } = this.aboutRow(
      (row) =>
        row.type === "approval" &&
        (decided.actionDigest
          ? row.actionDigest === decided.actionDigest
          : !!row.messageDigest && row.messageDigest === decided.messageDigest),
    );
    return {
      ...(messageId && messageDigest && digestBasis
        ? { subject: { messageId, messageDigest, digestBasis: digestBasis as MessageDigestBasis } }
        : {}),
      check,
      configuration,
      denied: reason === "approval-denied",
    };
  }

  /** What the answer to the question about this action is about. */
  private answers(actionDigest: string, decision: "approve" | "deny" | "timeout"): RowAbout {
    return {
      ...this.aboutRow((row) => this.isRequest(row, { actionDigest })),
      reason: decision === "approve" ? "approval-given" : "approval-denied",
    };
  }

  /**
   * A message that went out, and how that came out (CORE-R-1). The decision is in the record by
   * then, so a row that cannot be written does not call the message back. The outbox is as far as
   * this agent acts. What the carrier does shows in later entries.
   */
  private recordSent(message: Iri, conversation: Iri): void {
    if (this.decided?.outcome !== "go") return;
    const { about } = this.decided;
    const at = this.now();
    try {
      this.recordEnding({
        type: "activity",
        id: message,
        activityType: "message-release",
        ...this.inConversation(conversation),
        ...about,
        startedAt: at,
        status: "started",
      });
      this.recordEnding({
        type: "outcome",
        activity: message,
        ...this.inConversation(conversation),
        ...about,
        conclusion: "queued",
        at,
      });
    } catch {
      // The record says at the next write that it cannot be written.
    }
  }

  private takeNamedApprovalQuestion(digest: string) {
    if (this.namedApprovalQuestion?.digest !== digest) return undefined;
    const { request } = this.namedApprovalQuestion;
    this.namedApprovalQuestion = undefined;
    return request;
  }

  private unroutedApprovalRecord(request: PendingAction["namedApproval"]) {
    const unroutedApprovers = request?.people.filter(
      (party) => !this.namedApprovalRouteCandidates(party).length,
    );
    return unroutedApprovers?.length
      ? { detail: this.unroutedApprovalDetail(unroutedApprovers) }
      : {};
  }

  private unroutedApprovalDetail(parties: readonly Iri[]): string {
    return `No current actor route to named approver: ${parties.join(", ")}.`;
  }

  private approvalSenderBlocked(party: Iri, key: PinnedKey, at: string): boolean {
    const resolver = this.options.gates?.resolver;
    return (
      !!resolver?.resolveSenderBlock({ party, actor: key.subject, signedBy: key, at }) ||
      !!resolver?.resolveBlock({ party: key.kid, at })
    );
  }

  private approvalRequester(conversation: Iri) {
    const peer = this.state.conversations[conversation]?.peer;
    return this.options.gates?.requester ?? peer?.party ?? peer?.actor ?? "";
  }

  private designatedApprovals(
    scope: ActionIntent | { conversation: Iri; requester: string; answer: OrganisationApproval },
    rule: ApprovalsRule,
    at: string,
    {
      allowUsed = false,
      submitted,
      actors = this.currentApprovalActors,
    }: {
      allowUsed?: boolean;
      submitted?: OrganisationApproval;
      actors?: ResolvedApprovalActors;
    } = {},
  ) {
    const { conversation } = scope;
    const digest = "answer" in scope ? scope.answer.actionDigest : actionDigest(scope);
    const requester = "answer" in scope ? scope.requester : this.approvalRequester(conversation);
    const approvals =
      "answer" in scope ? [scope.answer] : (this.state.organisationApprovals[digest] ?? []);
    const gate = this.options.gates;
    const issuer = this.trust.resolver("issuer", undefined, at);
    const requesterParties = rule.distinctFromRequester
      ? new Set(this.trust.keysFor(requester, "actor", at).map((key) => key.party))
      : undefined;
    const keyFor = (approval: OrganisationApproval) =>
      this.namedApprovalKey(approval.kid, conversation, at, actors);
    return assessApprovalsForDigest(digest, {
      rule,
      approvals,
      submitted,
      memory: this.gateMemory,
      task: gate?.taskId ?? conversation,
      organization: this.identity.party ?? "",
      requester,
      at,
      personKeyBound: (approval) => {
        const key = keyFor(approval);
        return !!key && (key.party ?? key.subject) === approval.signer;
      },
      roleKeyBound: (approval) => issuer(approval.kid)?.subject === approval.signer,
      requesterMatches: (approval) => {
        const key = keyFor(approval);
        return requesterParties?.has(approval.signer) === true || key?.subject === requester;
      },
      blocked: (approval) => {
        if (
          approval.actor !== this.identity.actor ||
          this.approvalBeforeStop(approval.issuedAt) ||
          (!allowUsed && this.state.usedApprovals[approval.id]) ||
          !this.trust.allowsKeyAt(approval.kid, at)
        )
          return true;
        const key = keyFor(approval) ?? issuer(approval.kid);
        return (
          !!this.options.gates?.resolver?.resolveBlock({ party: approval.signer, at }) ||
          (!!key && this.approvalSenderBlocked(approval.signer, key, at))
        );
      },
    });
  }

  /** Whether the people that a rule names have approved exactly this action. */
  private intentApprovedBy(intent: ActionIntent, allowUsed: boolean) {
    return (rule: ApprovalsRule): boolean =>
      this.designatedApprovals(intent, rule, this.now(), { allowUsed }).state === "pass";
  }

  private approvalConfiguration(conversation: Iri) {
    return (
      this.state.conversations[conversation]?.configuration ??
      this.options.gates?.configuration?.pilotConfiguration ??
      this.options.accepted[0]
    );
  }

  private approvalUsesCurrentIdentity(configuration: string | undefined) {
    const gate = this.options.gates;
    return (
      configuration === CONFIG_WEBID ||
      (gate?.webId && configuration === gate.webId.configuration) ||
      configurationById(configuration ?? "")?.acceptedDidMethods ||
      gate?.organizations
    );
  }

  private namedApprovalKey(
    kid: string,
    conversation: Iri,
    at = this.now(),
    resolved = this.currentApprovalActors,
  ) {
    const configuration = this.approvalConfiguration(conversation);
    if (this.approvalUsesCurrentIdentity(configuration)) {
      const current =
        resolved && resolved.configuration === configuration ? resolved.keys.get(kid) : undefined;
      return current &&
        insideKeyWindow(current, at) &&
        this.trust.actorResolver(at, () => current)(kid)
        ? current
        : undefined;
    }
    const key =
      this.trust.resolver("party", undefined, at)(kid) ?? this.trust.actorResolver(at)(kid);
    const integrity = configurationById(configuration ?? "")?.integrity;
    return integrity?.status === "selected" && key?.alg !== integrity.alg ? undefined : key;
  }

  private async refreshApprovalActors(intent: ActionIntent, newKid?: string) {
    this.currentApprovalActors = await this.resolveApprovalActors(intent, newKid);
  }

  private async resolveApprovalActors(
    intent: ActionIntent,
    newKid?: string,
  ): Promise<ResolvedApprovalActors> {
    const configuration = this.approvalConfiguration(intent.conversation);
    const keys = new Set(
      (this.state.organisationApprovals[actionDigest(intent)] ?? []).map(({ kid }) => kid),
    );
    if (newKid) keys.add(newKid);
    return this.resolveApprovalKeys(configuration, keys);
  }

  private async resolveApprovalKeys(configuration: string | undefined, keys: Iterable<string>) {
    if (!this.approvalUsesCurrentIdentity(configuration)) return { configuration, keys: new Map() };
    const resolved = new Map<string, PinnedKey>();
    for (const kid of keys) {
      if (this.trust.resolver("issuer", undefined, this.now())(kid)) continue;
      const key = await this.inbound.approvalActorKey(configuration, kid).catch(() => undefined);
      if (key) resolved.set(kid, key);
    }
    return { configuration, keys: resolved };
  }

  /** Verify a pending answer before the outbound boundary. No approval is spent here. */
  private async checkRootApproval(jws: string): Promise<StepResult> {
    const reject = (reason: ReasonCode, detail?: string) =>
      this.result("rejected", { reason, detail, outbound: [] });
    if (!jws || Buffer.byteLength(jws) > this.limits.maxEnvelopeBytes)
      return this.unsupportedRoots();
    const hint = organisationApprovalSchema.safeParse(decodeJws(jws).payload).data;
    if (!hint) return reject("approval-denied");
    const waiting = this.state.pending[hint.actionDigest];
    if (
      !waiting ||
      waiting.conversation !== hint.conversation ||
      actionDigest(waiting.intent) !== hint.actionDigest ||
      hint.actor !== this.identity.actor
    )
      return reject("approval-mismatch");
    const rule = this.namedApprovalRule(waiting, this.now());
    const named = rule?.people?.includes(hint.signer);
    if (!rule || (!named && !rule.roles?.length)) return reject("approval-denied");
    const purpose = waiting.intent.purpose ?? this.purposeOf(waiting.conversation);
    const operation = waiting.intent.operation ?? waiting.intent.action;
    if (!purpose || !operation)
      return reject(
        "unsupported-configuration",
        "An approval needs the pending action's purpose and operation.",
      );
    const roots = this.inbound.roots!;
    const proofs = new RootProofs(
      roots,
      {
        trust: this.trust,
        identity: this.identity,
        now: () => this.now(),
        limits: this.limits,
        record: (row) => this.record(row),
      },
      { identifier: hint.signer, kid: "", purpose },
      [],
      { purpose, actions: [operation], claimTypes: [] },
    );
    const verified = await proofs.verify(
      jws,
      ORGANISATION_APPROVAL_TYP,
      organisationApprovalSchema,
      hint.signer,
      named ? "party" : "issuer",
    );
    const failure = proofs.current();
    if (failure) return reject(failure);
    const approval = verified.payload;
    if (
      !approval ||
      !verified.signer ||
      verified.signer.subject !== approval.signer ||
      this.approvalBeforeStop(approval.issuedAt) ||
      this.state.usedApprovals[approval.id] ||
      !instantAtOrBefore(approval.issuedAt, this.now()) ||
      !instantBefore(this.now(), approval.validUntil)
    )
      return reject("approval-denied");
    const peer = this.state.conversations[waiting.conversation]?.peer;
    const submitted = { ...approval, kid: verified.signer.kid };
    const task = this.options.gates?.taskId ?? waiting.conversation;
    const roles = this.gateMemory
      .context(task)
      .filter(
        (item) =>
          item.claimType === "organization.role" && item.statement?.subjectKey === submitted.kid,
      );
    if (
      !named &&
      roles.some((item) => !this.inbound.assessFactUse(item, { purpose, at: this.now() }).usable)
    )
      return reject("approval-denied");
    const assessment = assessOrganisationApprovals({
      intent: waiting.intent,
      rule,
      approvals: [submitted],
      submitted,
      task,
      memory: this.gateMemory,
      organization: this.identity.party ?? "",
      requester: this.options.gates?.requester ?? peer?.party ?? peer?.actor ?? "",
      at: this.now(),
      personKeyBound: () => !!named,
      roleKeyBound: () => !named,
    });
    if (assessment.state === "invalid" || assessment.state === "mismatch")
      return reject("approval-denied");
    const paths = [
      ...proofs.paths,
      ...(!named ? roles.flatMap((item) => (item.issuerAnswer ? [item.issuerAnswer] : [])) : []),
    ];
    const result = roots.admission(paths);
    if ("failure" in result) return reject(result.failure.result.reason ?? "lookup-failed");
    return reject(
      "unsupported-configuration",
      "The approval verified, but resuming the outbound action requires outbound trust roots.",
    );
  }

  /** Approvals carry exact-action signatures from a current role holder or a named person. */
  submitOrganisationApproval(jws: string): Promise<StepResult> {
    if (this.inbound.roots)
      return this.exclusive(async () => {
        try {
          return await this.checkRootApproval(jws);
        } finally {
          this.commitInbound({ ...this.state });
        }
      });
    return this.exclusive(async () => {
      try {
        const at = this.now();
        const verification = {
          trust: this.trust,
          typ: ORGANISATION_APPROVAL_TYP,
          schema: organisationApprovalSchema,
          limits: this.limits,
          verifier: this.identity.actor,
          at,
        };
        const hint = Buffer.byteLength(jws) <= this.limits.maxEnvelopeBytes ? decodeJws(jws) : {};
        const { actionDigest: hintedDigest, conversation: hintedConversation } = hint.payload ?? {};
        const kid = hint.header?.kid;
        const hintedTarget =
          typeof hintedDigest === "string" && typeof hintedConversation === "string"
            ? this.answerTarget({
                actionDigest: hintedDigest,
                conversation: hintedConversation,
                issuedAt: at,
              })
            : undefined;
        const closed = hintedTarget?.kind === "ended" ? hintedTarget.organisation : undefined;
        const hintedPending =
          typeof hintedDigest === "string" ? this.state.pending[hintedDigest] : undefined;
        const namedHold = closed
          ? undefined
          : hintedPending?.namedApproval
            ? hintedPending
            : Object.values(this.state.pending).find((pending) => pending.namedApproval);
        // Hints select the pending configuration and a key lookup only. The proof must
        // verify against that key before any of its contents can authorize anything.
        const roleCheck = await verifyStatement(jws, { ...verification, role: "issuer" });
        if (namedHold && typeof kid === "string")
          await this.refreshApprovalActors(namedHold.intent, kid);
        if (closed?.named && typeof kid === "string")
          this.currentApprovalActors = await this.resolveApprovalKeys(closed.configuration, [kid]);
        // A closed question can still have a signed answer. The hint selects a key
        // for verification only, never an action to release.
        const scope =
          closed?.conversation ??
          namedHold?.intent.conversation ??
          (this.keepsRecordByPolicy() && typeof hintedConversation === "string"
            ? hintedConversation
            : undefined);
        const check =
          roleCheck.verification.outcome !== "unknown-key" || typeof kid !== "string" || !scope
            ? roleCheck
            : await verifyStatement(jws, {
                ...verification,
                role: "actor",
                resolve: (id) => (id === kid ? this.namedApprovalKey(id, scope) : undefined),
              });
        const a = check.payload;
        this.dropQuestions("expired", undefined, true);
        const waiting = a ? this.state.pending[a.actionDigest] : undefined;
        const target = a && this.answerTarget(a);
        const ended = target?.kind === "ended" ? target.organisation : undefined;
        const legacy = !!a && check.signer?.role === "issuer" && !waiting?.namedApproval;
        const refuse = (reason: "approval-denied" | "approval-mismatch") => {
          this.record(check.verification);
          this.persist();
          return this.result("rejected", {
            reason: legacy ? "not-authorised" : reason,
            outbound: [],
          });
        };
        if (!a || !check.signer) return refuse("approval-denied");
        if (
          !instantBefore(at, a.validUntil) ||
          !instantAtOrBefore(a.issuedAt, at) ||
          this.approvalBeforeStop(a.issuedAt) ||
          (!target && this.state.usedApprovals[a.id])
        )
          return refuse("approval-denied");
        if (
          a.actor !== this.identity.actor ||
          (!ended &&
            (!waiting ||
              a.actionDigest !== actionDigest(waiting.intent) ||
              a.conversation !== waiting.conversation))
        )
          return refuse("approval-mismatch");
        if (
          (check.signer.role === "actor"
            ? (check.signer.party ?? check.signer.subject)
            : check.signer.subject) !== a.signer ||
          (check.signer.role !== "issuer" && !(ended ? ended.named : waiting?.namedApproval))
        )
          return refuse("approval-denied");
        const continuation = waiting?.continuation as unknown as Continuation | undefined;
        if (
          !ended &&
          waiting &&
          continuation?.type === "effect" &&
          !this.pendingEffectMatches(waiting, continuation.plan)
        ) {
          this.record(check.verification);
          this.persist();
          return this.result("rejected", { reason: "approval-mismatch", outbound: [] });
        }
        const rule = ended?.rule ?? (waiting && this.namedApprovalRule(waiting, this.now()));
        if (!rule) return refuse("approval-denied");
        // Check designation before an answer can enter the record or spend an id.
        if (target) {
          const conversation =
            ended?.conversation ?? waiting?.intent.conversation ?? a.conversation;
          const { valid } = this.designatedApprovals(
            {
              conversation,
              requester: ended?.requester ?? this.approvalRequester(conversation),
              answer: { ...a, kid: check.signer.kid },
            },
            rule,
            at,
            { allowUsed: true },
          );
          if (!valid.length) return refuse("approval-denied");
          const late = this.refuseLateApproval(a, target);
          if (late) return late;
        }
        if (!waiting || !continuation) return refuse("approval-mismatch");
        const prior = this.state.organisationApprovals[a.actionDigest] ?? [];
        if (prior.some((approval) => approval.id === a.id)) return refuse("approval-denied");
        const lastBySigner = new Map(prior.map((approval) => [approval.signer, approval]));
        const submittedAt = this.now();
        const retained = prior.filter(
          (approval) =>
            approval.actionDigest !== a.actionDigest ||
            instantBefore(submittedAt, approval.validUntil) ||
            lastBySigner.get(approval.signer) === approval,
        );
        const submitted = {
          ...a,
          kid: check.signer.kid,
          jws,
          ...(waiting.releaseBinding ? { releaseBinding: copyData(waiting.releaseBinding) } : {}),
        };
        this.record(check.verification);
        this.state.organisationApprovals[a.actionDigest] = [...retained, submitted];
        this.record({
          type: "organisation-approval",
          ...this.inConversation(waiting.conversation),
          id: a.id,
          actionDigest: a.actionDigest,
          signer: a.signer,
          kid: check.signer.kid,
          jws,
          at: this.now(),
          decision: "approve",
          ...this.answers(a.actionDigest, "approve"),
        });
        if (continuation.type === "effect" && this.rejectUnlistedEffect(continuation.plan)) {
          this.persist();
          return this.result("rejected", { reason: "unsupported-operation", outbound: [] });
        }
        if (continuation.type === "invoke" || continuation.type === "propose")
          this.requireOperation(waiting.conversation, continuation.operation);
        if (continuation.type === "message")
          this.requireMessageOperation(
            waiting.conversation,
            continuation.plan.kind,
            continuation.plan.body,
          );
        if (continuation.type === "release-message")
          this.requireMessageOperation(
            waiting.conversation,
            continuation.message.kind,
            continuation.message.body,
          );
        if (this.statusAnswers)
          await this.statusAnswers.readAction(waiting.intent, waiting.conversation);
        this.selectConversation(waiting.conversation);
        this.submittedOrganisationApproval = submitted;
        let decision: AuthorisationDecision;
        try {
          const plan = this.getDomain(`_start:${waiting.conversation}`) as unknown as
            | StartPlan
            | undefined;
          const evidence =
            continuation.type === "message"
              ? continuation.plan.evidence
              : continuation.type === "release-message"
                ? continuation.message.evidence
                : plan?.evidence;
          decision = this.authorise(
            waiting.intent,
            false,
            profileVersion(activeConfiguration(this.options.gates), "usage-control") === "0.2"
              ? evidence
              : [],
            undefined,
            waiting.conversation,
            "approval",
            // Role approvals cannot release a held prose reply: only the owner's answer to the
            // exact document can, so a partial quorum must not look like progress (sst-ans.116).
            continuation.type === "release-message" && continuation.replyDigest
              ? REPLY_ACTION_APPROVAL_UNAVAILABLE
              : undefined,
            undefined,
            true,
          );
        } finally {
          this.submittedOrganisationApproval = undefined;
        }
        if (decision.outcome !== "permit") {
          const status = this.statusAnswers?.refusal(a.actionDigest);
          if (decision.outcome === "deny" || status)
            this.state.organisationApprovals[a.actionDigest] = prior;
          const namedApproval = this.takeNamedApprovalQuestion(a.actionDigest);
          if (namedApproval) this.state.pending[a.actionDigest] = { ...waiting, namedApproval };
          if (decision.outcome === "approval-required")
            this.recordRequest(
              a.actionDigest,
              waiting.conversation,
              this.unroutedApprovalRecord(namedApproval),
            );
          this.persist();
          return this.result(
            decision.outcome === "approval-required" ? "pending-approval" : "rejected",
            {
              reason:
                status && status.reason === decision.reason
                  ? status.reason
                  : decision.outcome === "approval-required"
                    ? "approval-required"
                    : decision.reason === "approval-denied" ||
                        decision.reason === "approval-mismatch"
                      ? decision.reason
                      : "not-authorised",
              outbound: [],
            },
          );
        }
        this.persist();
        const result = await this.resumeApproved(waiting, {
          id: a.id,
          actionDigest: a.actionDigest,
          decision: "approve",
        }).catch((error: unknown) => {
          if (!(error instanceof MessageReleaseError)) throw error;
          return error.result;
        });
        // The countersignatures answered the question even if the resumed action failed.
        // A status refusal can give back an unused approval. It can be used again
        // only if the question still exists.
        const status = this.statusAnswers?.refusal(a.actionDigest);
        const returned = status && result.reason === status.reason && !result.outbound.length;
        if (continuation.type !== "effect" && !returned)
          for (const approval of this.state.organisationApprovals[a.actionDigest] ?? [])
            this.state.usedApprovals[approval.id] = true;
        this.persist();
        return result;
      } finally {
        this.resuming = false;
      }
    });
  }

  private usableOwnerApproval(
    intent: ActionIntent,
    at = this.now(),
    allowUsed = this.reauthorising,
  ) {
    const answer = this.currentOwnerAnswer(intent, at, allowUsed);
    return answer?.decision === "approve" ? answer : undefined;
  }

  private currentOwnerAnswer(intent: ActionIntent, at: string, allowUsed: boolean) {
    return this.ownerAnswer(actionDigest(intent), at, allowUsed);
  }

  private ownerAnswer(digest: string, at: string, allowUsed: boolean) {
    const approval = this.state.approvals[digest];
    if (approval && this.inbound.roots) {
      const kid = decodeJws(approval.jws).header?.kid;
      if (
        typeof kid !== "string" ||
        this.inbound.roots.blockedOwner(kid, at) ||
        !this.trust.resolver("party", undefined, at)(kid)
      )
        return undefined;
    }
    if (
      approval &&
      instantBefore(at, approval.validUntil) &&
      instantAtOrBefore(approval.issuedAt, at) &&
      !this.approvalBeforeStop(approval.issuedAt) &&
      (allowUsed || !this.state.usedApprovals[approval.id])
    )
      return approval;
    return undefined;
  }

  private approvalBeforeStop(issuedAt?: string): boolean {
    const stoppedAt = this.state.principalControl?.stoppedAt;
    return (
      this.stopped ||
      (stoppedAt !== undefined && (issuedAt === undefined || !instantBefore(stoppedAt, issuedAt)))
    );
  }

  /** Check an owner approval against the current pending action without recording or resuming it.
   * Submission rechecks the approval and requires any applicable attestation.
   */
  async preflightApproval(jws: string): Promise<ApprovalPreflightResult> {
    if (this.inbound.roots && !jws) return { ok: false, reason: "unsupported-configuration" };
    const verified = await this.verifyOwnerApproval(jws);
    if (this.inbound.roots && verified.ok) {
      const kid = verified.verification.verificationMaterial;
      if (!kid || this.inbound.roots.blockedOwner(kid, this.now()))
        return { ok: false, reason: "prohibited" };
    }
    const signed = verified.ok ? verified.approval : verified.expiredApproval;
    if (signed) {
      const target = this.answerTarget(signed);
      if (target?.kind === "ended") return { ok: false, reason: target.reason };
      if (target?.kind === "trust") return { ok: false, reason: "approval-denied" };
    }
    const check = this.checkApproval(verified);
    return check.ok ? { ok: true } : { ok: false, reason: check.reason };
  }

  /**
   * Record an owner approval that the host refuses. The host gives its own reason when the
   * answer matches the question but cannot be used. It is verified and logged, never applied
   * or used up, and resumes nothing, even when it names another action that is waiting.
   */
  refuseApproval(jws: string, reason: ReasonCode = "approval-mismatch"): Promise<StepResult> {
    if (this.inbound.roots && !jws) return Promise.resolve(this.unsupportedRoots());
    return this.exclusive(async () => {
      const verified = await this.verifyOwnerApproval(jws);
      const signed = verified.ok ? verified.approval : verified.expiredApproval;
      if (signed && this.keepsRecordByPolicy()) {
        this.dropQuestions("expired", undefined, true);
        const late = this.refuseLateApproval(signed, this.answerTarget(signed));
        if (late) return late;
      }
      this.record(verified.verification);
      return this.refuseSignedApproval(verified, verified.ok ? reason : "approval-denied");
    });
  }

  /** A current hold takes precedence over an earlier answer to the same digest.
   * Preflight sees the same deadline as submission without sweeping the record. */
  private answerTarget(approval: Omit<ApprovalAnswer, "id">): AnswerTarget | undefined {
    if (!this.keepsRecordByPolicy()) return;
    const { actionDigest, conversation } = approval;
    const pending = this.state.pending[actionDigest];
    if (pending?.conversation === conversation) {
      const { end } = this.questionEnd(pending);
      if (end && !instantBefore(this.now(), end)) return { kind: "ended", reason: "expired" };
      return { kind: "action" };
    }
    if (this.state.configurationHolds?.[actionDigest]?.intent.conversation === conversation)
      return { kind: "configuration" };
    if (
      Object.values(this.state.trustHolds).some(
        (hold) => hold.digest === actionDigest && hold.message.conversation === conversation,
      )
    )
      return { kind: "trust" };

    const entries = this.ledger.entries();
    const request = entries.findLastIndex(
      ({ record }) =>
        record.conversation === conversation && this.isRequest(record, { actionDigest }),
    );
    const end = entries
      .slice(request + 1)
      .findLast(
        ({ record }) =>
          record.actionDigest === actionDigest &&
          (!record.conversation || record.conversation === conversation) &&
          (record.type === "question-dropped" ||
            record.type === "approval" ||
            record.type === "organisation-approval"),
      )?.record;
    if (!end) return { kind: "unknown" };
    const asked = entries[request];
    const organisation =
      asked &&
      (this.getDomain(organisationQuestionKey(asked.seq)) as unknown as
        | OrganisationQuestion
        | undefined);
    const expired =
      end.type === "question-dropped" &&
      end.reason === "expired" &&
      typeof end.expiresAt === "string" &&
      !instantBefore(this.now(), end.expiresAt);
    return {
      kind: "ended",
      reason: expired ? "expired" : this.approvalRefusal(approval.issuedAt),
      organisation,
    };
  }

  private approvalRefusal(issuedAt: string) {
    return this.approvalBeforeStop(issuedAt) ? "stopped-by-principal" : "approval-denied";
  }

  /** A verified late answer is spent once, even if the peer asks again. */
  private refuseLateApproval(approval: ApprovalAnswer, target: AnswerTarget | undefined) {
    if (!target) return;
    const used = this.state.usedApprovals[approval.id];
    if (!used && target.kind !== "ended") return;
    const reason =
      target.kind === "ended" ? target.reason : this.approvalRefusal(approval.issuedAt);
    if (
      !used ||
      !this.ledger
        .entries()
        .some(({ record }) => record.type === "approval-refused" && record.id === approval.id)
    )
      this.recordRefusedApproval(approval, reason);
    this.state.usedApprovals[approval.id] = true;
    this.persist();
    return this.result("rejected", {
      reason,
      ...(used && reason === "approval-denied" ? { detail: "approval already used" } : {}),
      outbound: [],
    });
  }

  /** Refuse an approval. One that its person signed is recorded, also when it has expired. */
  private refuseSignedApproval(
    verified: Awaited<ReturnType<typeof verifyApproval>>,
    reason: ReasonCode,
    detail?: string,
  ): StepResult {
    const signed = verified.ok ? verified.approval : verified.expiredApproval;
    if (signed) this.recordRefusedApproval(signed, reason);
    this.persist();
    return this.result("rejected", {
      reason,
      ...(detail === undefined ? {} : { detail }),
      outbound: [],
    });
  }

  /** The answer of a person who signed it, when we do not act on it (CORE-R-1, CORE-R-2). */
  private recordRefusedApproval(
    approval: Pick<ApprovalAnswer, "id" | "actionDigest">,
    reason: string,
  ) {
    this.record({
      type: "approval-refused",
      ...this.inConversation(this.state.pending[approval.actionDigest]?.conversation),
      reason,
      id: approval.id,
      actionDigest: approval.actionDigest,
      at: this.now(),
    });
  }

  /** Submit an owner approval (or denial) JWS; resumes the matching pending action. */
  submitApproval(
    jws: string,
    extra: {
      /** Statements that show the approval was given in a stronger form (CORE-OUT-8). */
      evidence?: readonly EvidenceItem[];
      /** Consume a submitted answer after the host rolls back a failed exchange. */
      consumeOnly?: boolean;
    } = {},
  ): Promise<StepResult> {
    return this.exclusive(async () => {
      try {
        if (this.inbound.roots) {
          const checked = await this.preflightApproval(jws);
          if (!checked.ok) return this.result("rejected", { reason: checked.reason, outbound: [] });
          const verified = await this.verifyOwnerApproval(jws);
          if (!verified.ok) return this.unsupportedRoots();
          const pending = this.state.pending[verified.approval.actionDigest];
          const conv = pending && this.state.conversations[pending.conversation];
          if (!pending || !pending.intent.recipientKey) return this.unsupportedRoots();
          if (verified.approval.decision === "approve") {
            const cont = pending.continuation as unknown as Continuation;
            if (cont.type === "effect") {
              try {
                await this.prepareEffect(pending.intent);
              } catch (error) {
                if (!(error instanceof RejectError)) throw error;
                this.outbound.refuseRecipient(pending.intent, error.reason);
                return this.result("rejected", { reason: error.reason, outbound: [] });
              }
            } else if (!conv) return this.unsupportedRoots();
            else {
              const evidence =
                cont.type === "message"
                  ? cont.plan.evidence
                  : cont.type === "reply" && "evidence" in cont.reply
                    ? cont.reply.evidence
                    : cont.type === "release-message"
                      ? cont.message.evidence
                      : (this.getDomain("_start:" + conv.id) as unknown as StartPlan | undefined)
                          ?.evidence;
              const payload =
                cont.type === "message"
                  ? cont.plan
                  : cont.type === "release-message"
                    ? cont.message
                    : cont.type === "reply"
                      ? { kind: "deliver" as const, body: cont.reply }
                      : cont.type === "invoke" || cont.type === "propose"
                        ? { kind: cont.type, body: cont }
                        : undefined;
              if (!payload) return this.unsupportedRoots();
              await this.prepareRecipient(conv, pending.intent, evidence, payload);
            }
            if (actionDigest(pending.intent) !== pending.actionDigest)
              return this.result("rejected", { reason: "approval-mismatch", outbound: [] });
            const result = this.outboundRoots!.current();
            if (result?.verdict !== "pass") {
              const reason = result?.reason ?? "lookup-failed";
              this.outbound.refuseRecipient(pending.intent, reason);
              return this.result("rejected", { reason, outbound: [] });
            }
          }
        }
        return await this.submitApprovalInner(jws, extra);
      } finally {
        this.resuming = false;
      }
    });
  }

  private matchesApprovalAttestation(
    evidence: EvidenceItem,
    intent: ActionIntent,
    digest: string,
    level: string,
    challenge: NonNullable<ConversationState["challenge"]>,
  ): boolean {
    try {
      const statement = unverifiedEvidenceClaim(evidence);
      const approves = statement.approves as JsonObject | undefined;
      const cited = approves?.challenge as JsonObject | undefined;
      if (typeof statement.issuedAt !== "string" || typeof statement.validUntil !== "string")
        return false;
      const now = Date.parse(this.now());
      const issued = instantClockTick(statement.issuedAt);
      const expires = instantClockTick(statement.validUntil);
      const admitted = this.gateMemory.facts.get(String(statement.id));
      return (
        issued <= now &&
        expires > now &&
        statement.claimType === "identity.approval" &&
        statement.level === level &&
        admitted?.digest === digestOf(statement) &&
        // The same words with another signature are not the statement that was verified. A fact
        // that was saved without its proof cannot show that they are.
        admitted.compactProofDigest === digestOf(evidence.value) &&
        statement.subject === this.identity.party &&
        approves?.actor === this.identity.actor &&
        approves.operation === intent.operation &&
        approves.actionDigest === digest &&
        cited?.id === challenge.id &&
        cited.nonce === challenge.nonce &&
        !this.approvalBeforeStop(statement.issuedAt)
      );
    } catch {
      return false;
    }
  }

  private async resumeConfigurationHold(
    hold: ConfigurationHold,
    approval: { id: Iri; actionDigest: string; conversation: Iri; decision: "approve" | "deny" },
  ): Promise<StepResult> {
    const previous = hold.intent.parameters.previous;
    if (approval.decision === "deny" && this.heldConfigurationAccept(hold)) {
      this.state.usedApprovals[approval.id] = true;
      const offer = this.dropConfigurationHold(approval.actionDigest, "approval-denied");
      return this.result("rejected", {
        reason: "approval-denied",
        outbound: offer ? (await this.releaseAnswer(offer)).outbound : [],
      });
    }
    const consume = () => {
      this.state.usedApprovals[approval.id] = true;
      delete this.state.configurationHolds?.[approval.actionDigest];
      this.persist();
    };
    // The recorded reply ends the question before even the first lookup.
    const recorded = this.keepsRecordByPolicy();
    const question =
      recorded && hold.settlement
        ? this.questionsForRecord().find((q) => q.actionDigest === approval.actionDigest)
        : undefined;
    if (question && approval.decision === "deny") {
      const replay = hold.settlementReplay ?? (await this.recoverSettlementReplay(hold));
      // The record answers the question (CORE-C-7) even when there is no replay slot.
      this.finishHold(question, "approval-denied");
      this.pruneSeen(this.clock().getTime());
      if (replay && this.replaySetFull()) {
        consume();
        return this.result("rejected", { reason: "capacity", outbound: [] });
      }
      if (replay) this.state.seen[replay.key] = replay.entry;
      this.state.configurationRefusals ??= {};
      this.state.configurationRefusals[String(hold.intent.parameters.message)] = hold.expiresAt;
      consume();
      return this.result("rejected", { reason: "approval-denied", outbound: [] });
    }
    if (recorded) consume();
    const decision = {
      digest: approval.actionDigest,
      approve: approval.decision === "approve",
      previous: typeof previous === "string" ? previous : undefined,
      ...(recorded ? { held: hold } : { consume }),
    };
    if (hold.settlement) {
      try {
        const result = await this.queueSettlementMessage(hold.wire, decision);
        if (question && "disposition" in result && result.rateRefused) {
          this.finishHold(question, "bounds-exceeded");
          this.persist();
        }
        return "disposition" in result
          ? result
          : this.result("accepted", {
              admitted: true,
              messageId: result.id,
              conversation: result.conversation,
              kind: result.kind,
              outbound: [],
            });
      } catch (error) {
        if (error instanceof RejectError || error instanceof SettlementError)
          return this.result("rejected", { reason: error.reason, outbound: [] });
        throw error;
      }
    }
    return this.receiveGuarded(
      hold.wire,
      { binding: hold.binding, admissionReceipt: hold.admissionReceipt },
      undefined,
      decision,
    );
  }

  private verifyOwnerApproval(jws: string) {
    return verifyApproval(jws, {
      trust: this.trust,
      actor: this.identity.actor,
      limits: this.limits,
      at: this.now(),
    });
  }

  private checkApproval(
    v: Awaited<ReturnType<typeof verifyApproval>>,
    extra?: { evidence?: readonly EvidenceItem[] },
  ): ApprovalCheck {
    const approval = v.ok ? v.approval : v.expiredApproval;
    const waiting = approval && this.state.pending[approval.actionDigest];
    const conv = waiting && this.state.conversations[waiting.conversation];
    const challenge = conv?.phase === "challenged" ? conv.challenge : undefined;
    if (
      approval &&
      approval.conversation === waiting?.conversation &&
      conv &&
      challenge &&
      !instantBefore(this.now(), challenge.expiresAt)
    )
      return { ok: false, reason: "expired", approval, conv };
    if (!v.ok) return { ok: false, reason: "approval-denied", detail: v.reason };
    const a = v.approval;
    if (this.approvalBeforeStop(a.issuedAt))
      return { ok: false, reason: "stopped-by-principal", approval: a };
    if (this.state.usedApprovals[a.id])
      return { ok: false, reason: "approval-denied", detail: "approval already used" };
    const held = this.state.configurationHolds?.[a.actionDigest];
    if (held) {
      const heldConv = this.state.conversations[held.intent.conversation];
      if (
        a.conversation !== held.intent.conversation ||
        !instantBefore(this.now(), held.expiresAt) ||
        (heldConv &&
          (isTerminal(heldConv.phase) ||
            (!this.heldConfigurationAccept(held) &&
              heldConv.history.some((h) => h.direction === "in"))))
      )
        return { ok: false, reason: "approval-denied" };
      return { ok: true, approval: a, held };
    }
    if (!waiting)
      return {
        ok: false,
        reason: "approval-denied",
        detail: "no action is waiting with this digest",
        otherAction: a.actionDigest,
      };
    const continuation = waiting.continuation as unknown as Continuation;
    if (
      a.decision === "approve" &&
      continuation.type === "effect" &&
      !this.pendingEffectMatches(waiting, continuation.plan)
    )
      return { ok: false, reason: "approval-mismatch", approval: a };
    if (a.conversation !== waiting.conversation)
      return {
        ok: false,
        reason: "approval-denied",
        detail: "approval names another conversation",
      };
    const demand = this.getDomain(`_challenge:${waiting.conversation}`);
    if (
      extra !== undefined &&
      a.decision === "approve" &&
      challenge &&
      demand &&
      typeof demand === "object" &&
      !Array.isArray(demand) &&
      typeof demand.approval === "string" &&
      !extra.evidence?.some((item) =>
        this.matchesApprovalAttestation(
          item,
          waiting.intent,
          a.actionDigest,
          demand.approval as string,
          challenge,
        ),
      )
    )
      return { ok: false, reason: "approval-mismatch", approval: a };
    if (waiting.intent.action === "pay") {
      const expected = this.paymentApprovalBinding(a.actionDigest);
      if (
        !expected ||
        a.payment?.termsDigest !== expected.termsDigest ||
        a.payment?.orderDigest !== expected.orderDigest
      )
        return {
          ok: false,
          reason: "approval-denied",
          detail: "Payment approval must cover the agreed terms and exact order.",
        };
      if (
        a.decision === "approve" &&
        digestOf(a.payment.taskBudget ?? null) !== digestOf(expected.taskBudget ?? null)
      )
        return {
          ok: false,
          reason: "approval-denied",
          detail: "Payment approval must match the task budget scope shown in the request.",
        };
    }
    return { ok: true, approval: a, conv };
  }

  private async submitApprovalInner(
    jws: string,
    extra: { evidence?: readonly EvidenceItem[]; consumeOnly?: boolean } = {},
  ): Promise<StepResult> {
    const verified = await this.verifyOwnerApproval(jws);
    this.dropQuestions("expired", undefined, true);
    const signed = verified.ok ? verified.approval : verified.expiredApproval;
    const late = signed && this.refuseLateApproval(signed, this.answerTarget(signed));
    if (late) return late;
    const check = this.checkApproval(verified, extra);
    this.record(verified.verification);
    if (!check.ok) {
      const { reason } = check;
      if (reason === "expired") return this.expireChallenge(check.conv, check.approval);
      const refused = this.refuseSignedApproval(
        verified,
        reason,
        reason === "approval-denied" ? check.detail : undefined,
      );
      if (reason === "approval-denied") {
        if (check.otherAction)
          this.options.gates?.sink?.emit({
            part: "principal",
            kind: "record",
            outcome: "refuse",
            reason,
            actionDigest: check.otherAction,
            caption: "The signed approval is refused because it is for no action that is waiting.",
          });
        return refused;
      }
      if (reason === "stopped-by-principal")
        this.options.gates?.sink?.emit({
          part: "principal",
          kind: "record",
          outcome: "refuse",
          reason,
          actionDigest: check.approval.actionDigest,
          caption: "The signed approval is refused because of the principal's stop.",
        });
      return refused;
    }
    const { approval: a, held, conv } = check;
    const pending = this.state.pending[a.actionDigest];
    if (held && !this.keepsRecordByPolicy()) return this.resumeConfigurationHold(held, a);
    if (!held)
      this.state.approvals[a.actionDigest] = {
        id: a.id,
        decision: a.decision,
        issuedAt: a.issuedAt,
        validUntil: a.validUntil,
        jws,
        ...(a.payment ? { payment: a.payment } : {}),
        ...(pending?.releaseBinding ? { releaseBinding: copyData(pending.releaseBinding) } : {}),
      };
    const proofDigest = digestOf(jws);
    this.state.auditApprovalProofs[proofDigest] = jws;
    this.record({
      type: "approval",
      ...this.inConversation(held?.intent.conversation ?? conv?.id),
      id: a.id,
      actionDigest: a.actionDigest,
      decision: a.decision,
      issuer: a.issuer,
      proofDigest,
      at: this.now(),
      ...this.answers(a.actionDigest, a.decision),
    });
    if (held) return this.resumeConfigurationHold(held, a);
    if (extra.consumeOnly) {
      delete this.state.pending[a.actionDigest];
      this.state.usedApprovals[a.id] = true;
      this.record({
        type: "approval-consumed",
        ...this.inConversation(conv?.id),
        id: a.id,
        actionDigest: a.actionDigest,
      });
      if (conv) this.closeLocally(conv.id, "refused", "execution-failed");
      this.persist();
      return this.result("local", { reason: "execution-failed", outbound: [] });
    }
    this.outbound.principal(
      a.note ?? (a.decision === "approve" ? "Yes, go ahead." : "No."),
      `${a.decision === "approve" ? "Approves" : "Declines"} by signing an answer bound to the exact action${
        pending ? "" : " (no action is waiting with that digest, so nothing is released)"
      }${
        extra.evidence && extra.evidence.length > 0
          ? "; an attestation of the stronger approval goes with the request"
          : ""
      }.`,
      { actionDigest: a.actionDigest, decision: a.decision },
    );
    if (pending && extra.evidence && extra.evidence.length > 0) {
      const key = `_start:${pending.conversation}`;
      const plan = this.getDomain(key) as unknown as StartPlan | undefined;
      if (plan)
        this.setDomain(
          key,
          { ...plan, evidence: [...(plan.evidence ?? []), ...extra.evidence] } as unknown as Json,
          pending.conversation,
        );
    }
    if (!pending) {
      this.persist();
      return this.result("local", {
        detail: "approval stored; no pending action with that digest",
        outbound: [],
      });
    }
    await this.refreshApprovalActors(pending.intent);
    return this.resumeApproved(pending, a);
  }

  private async resumeApproved(
    pending: PendingAction,
    a: { id: Iri; actionDigest: string; decision: "approve" | "deny" },
  ): Promise<StepResult> {
    const held = `_peerContent:${a.actionDigest}`;
    const content = this.getDomain(held) as unknown as readonly PeerContent[] | undefined;
    delete this.state.domain[held];
    if (!content || a.decision === "deny") return this.resumePending(pending, a);
    let result: StepResult;
    try {
      result = await this.resumePending(pending, a);
    } catch (error) {
      // The approved answer may itself be held for a second decision.
      this.holdWithRelease(content, error);
      throw error;
    }
    if (result.disposition === "accepted" && result.reason === undefined) {
      this.recordPeerContent(content);
      this.persist();
    }
    return result;
  }

  private async resumePending(
    pending: PendingAction,
    a: { id: Iri; actionDigest: string; decision: "approve" | "deny" },
  ): Promise<StepResult> {
    delete this.state.pending[a.actionDigest];
    if (a.decision === "deny") this.outbound.declined(pending.intent);
    this.resuming = true;
    this.resumingDigest = a.actionDigest;
    const cont = pending.continuation as unknown as Continuation;
    const action = pending.intent;
    if (a.decision === "approve" && cont.type !== "release-message") {
      const carriedIntent =
        cont.type === "reply" && "intent" in cont.reply
          ? cont.reply.intent
          : cont.type === "message" || cont.type === "effect"
            ? cont.plan.intent
            : action;
      if (
        !carriedIntent ||
        actionDigest(pending.intent) !== a.actionDigest ||
        actionDigest(carriedIntent) !== actionDigest(action) ||
        (cont.type === "effect" && !this.pendingEffectMatches(pending, cont.plan))
      ) {
        this.persist();
        return this.result("rejected", { reason: "approval-mismatch", outbound: [] });
      }
    }
    const task = this.state.tasks[pending.conversation];
    if (task && cont.type === "effect") {
      let outbound: OutboundMessage[] = [];
      if (a.decision === "deny") {
        const effect = this.state.effects[cont.plan.key];
        if (effect)
          outbound = await this.conclude(
            effect,
            { conclusion: "not-executed", reason: "owner declined" },
            "direct-response",
          );
        this.state.tasks[task.id] = {
          ...(this.state.tasks[task.id] as TaskState),
          status: "denied",
          updatedAt: this.now(),
        };
      } else {
        this.state.tasks[task.id] = { ...task, status: "running", updatedAt: this.now() };
        outbound = await this.runEffect(task.id, cont.plan, task.id);
      }
      this.persist();
      return this.result("accepted", { outbound });
    }
    const conv = this.selectConversation(pending.conversation);
    const intendedReplyTo =
      cont.type === "release-message" && cont.replyDigest
        ? cont.intent?.parameters?.inReplyTo
        : undefined;
    const replyTo = typeof intendedReplyTo === "string" ? intendedReplyTo : undefined;
    if (
      cont.type === "release-message" &&
      cont.message.kind === "challenge" &&
      a.decision === "approve"
    ) {
      const next =
        conv &&
        transition(
          conv,
          {
            type: "message",
            direction: "out",
            message: cont.message,
            at: this.now(),
            challengedRequest: cont.challengedRequest,
          },
          this.limits,
        );
      if (!next?.ok) {
        const reason = next?.reason ?? "conversation-closed";
        this.outbound.refuseQueuedRelease(cont.message, {
          reason,
          detail: next?.detail ?? "The conversation is closed.",
        });
        this.persist();
        return this.result("rejected", { reason, outbound: [] });
      }
    }
    if (!conv || isTerminal(conv.phase)) {
      if (this.savedPlanQuestion(pending)) {
        this.recordAcceptanceFailure(
          pending.actionDigest,
          pending.conversation,
          "conversation-closed",
        );
        this.persist();
        return this.result("rejected", { reason: "conversation-closed", outbound: [] });
      }
      if (cont.type === "release-message" && cont.replyDigest)
        this.rejectReplyPlan(
          pending.conversation,
          replyTo ?? cont.message.inReplyTo,
          "conversation-closed",
        );
      this.persist();
      return this.result("local", {
        detail: "conversation closed; approval not used",
        outbound: [],
      });
    }
    if (cont.type === "release-message") {
      // Without its first action, an opening has nothing more to say.
      const opens =
        cont.opens ??
        (conv.role === "initiator" &&
          (conv.phase === "open" || conv.phase === "described") &&
          (cont.message.kind === "invoke" || cont.message.kind === "propose"));
      const durable = a.decision === "approve" && this.commitments02(conv.id);
      const key = `_agreementWait:${cont.message.id}`;
      const previousStep = this.publishingStep;
      const step = { key, conversation: conv.id, after: cont.after };
      const invalidDocument = (detail: string) => {
        const reason = cont.replyDigest ? "approval-mismatch" : "approval-denied";
        const result = this.result("rejected", { reason, detail, outbound: [] });
        if (durable) throw new MessageReleaseError(result);
        if (opens) this.closeStoppedOpening(conv.id, "approval-mismatch");
        this.persist();
        return result;
      };
      const run: PlanRun = { outbound: [] };
      let message = cont.message;
      let failure: { reason: string; detail?: string } | undefined;
      let waiting = false;
      let staged = false;
      try {
        let prepared: import("../wire/attachments.js").AttachmentDocument;
        try {
          prepared = cont.document
            ? await readHeldMessagePacket(cont.document, nativeDocumentLimits(this.limits))
            : await writeAttachmentDocument(this.messageNode(cont.message), {
                limits: nativeDocumentLimits(this.limits),
              });
        } catch {
          return invalidDocument("held document is no longer intact");
        }
        const root = cont.document
          ? String(prepared.document.id ?? prepared.document["@id"])
          : cont.message.id;
        message = new MessageNode(root, prepared.dataset).live;
        this.requireMessageOperation(conv.id, message.kind, message.body);
        const config = configurationById(message.configuration);
        const suite =
          config?.integrity.status === "selected" && config.integrity.mechanism === "data-integrity"
            ? "data-integrity"
            : "jws";
        const resumedDigest = await documentDigest(prepared.document, suite);
        if (
          resumedDigest !== pending.intent.parameters.messageDigest ||
          actionDigest(pending.intent) !== a.actionDigest
        ) {
          return invalidDocument("held message does not match the approved digest");
        }
        if (a.decision === "deny") {
          this.state.usedApprovals[a.id] = true;
          if (opens) this.closeLocally(conv.id, "refused", "owner declined");
          if (cont.after && this.commitments02(conv.id))
            this.recordAcceptanceFailure(message.id, conv.id, "approval-denied");
          this.persist();
          return this.result("local", { reason: "approval-denied", outbound: [] });
        }
        if (
          cont.yesNeeded &&
          (!cont.replyDigest ||
            !cont.intent ||
            !cont.yesNeeded.rule?.id ||
            cont.yesNeeded.actionDigest !== actionDigest(cont.intent) ||
            cont.yesNeeded.actionDigest !== pending.intent.parameters.actionDigest)
        )
          this.rejectReplyPlan(conv.id, message.inReplyTo ?? replyTo, "approval-mismatch");
        const heldRelease: HeldRelease = {
          intent: pending.intent,
          heldByRule: cont.heldByRule,
          undecidedUse: cont.undecidedUse,
          ...(cont.yesNeeded
            ? {
                rule: cont.yesNeeded.rule.id,
                ruleText: cont.yesNeeded.rule.text,
                ruleDigest: cont.yesNeeded.rule.digest,
              }
            : {}),
        };
        const refusal = () => this.heldReleaseRefusal(cont, message, heldRelease);
        const opts: Parameters<AgentRuntime["releaseMessage"]>[3] = {
          resume: message,
          ...(cont.challengedRequest ? { challengedRequest: cont.challengedRequest } : {}),
          ...(cont.document ? { resumePacket: cont.document } : {}),
          ...(cont.after && this.commitments02(conv.id) ? { after: cont.after } : {}),
          approved: true,
          held: { ...heldRelease, refusal },
          ...(cont.yesNeeded ? { yesNeeded: cont.yesNeeded } : {}),
          ...(opens ? { opens } : {}),
          ...(cont.acceptorPlan ? { acceptorPlan: true } : {}),
          ...(cont.intent ? { intent: cont.intent } : {}),
          ...(cont.force ? { force: true } : {}),
          ...(cont.conditions ? { conditions: cont.conditions } : {}),
          ...(cont.replyDigest ? { authoredText: true, replyDigest: cont.replyDigest } : {}),
          ...(cont.compactJws ? { compactJws: true } : {}),
        };
        if (durable) {
          this.waitForAgreement(message, opts);
          this.writing(() => this.persist());
          this.publishingStep = step;
          staged = true;
        }
        failure = await refusal();
        if (!failure) run.outbound.push(await this.emit(conv.id, message.kind, message.body, opts));
      } catch (error) {
        if (
          !durable ||
          error === this.lostWrite ||
          error instanceof RecordRecovered ||
          this.state.outbox[message.id] ||
          (error instanceof MessageReleaseError && error.result.pendingApproval)
        )
          throw error;
        failure =
          error instanceof MessageReleaseError
            ? {
                reason:
                  error.result.reason ??
                  (error.result.disposition === "pending-agreement"
                    ? "pending-agreement"
                    : this.failureReason(error)),
                detail: error.result.detail,
              }
            : {
                reason:
                  error instanceof RejectError
                    ? error.reason
                    : staged
                      ? this.failureReason(error)
                      : "approval-mismatch",
              };
        if (!(error instanceof MessageReleaseError || error instanceof RejectError))
          this.recordAcceptanceFailure(message.id, conv.id, failure.reason);
      } finally {
        if (durable) {
          waiting =
            staged &&
            !!failure &&
            (failure.reason === "pending-agreement" || this.passingPlanFailure(failure.reason));
          if (failure && !waiting) {
            if (!staged) this.publishingStep = step;
            this.finishPublishingStep(conv.id);
          }
          this.publishingStep = previousStep;
        }
      }
      if (failure) {
        if (!waiting && opens) this.closeStoppedOpening(conv.id, failure.reason);
        if (!durable || waiting) {
          this.persist();
          return this.result(waiting ? "pending-agreement" : "rejected", {
            ...failure,
            ...(waiting && { conversation: conv.id, messageId: message.id }),
            outbound: [],
          });
        }
      } else if (message.kind === "receipt" && !durable)
        this.markEffectReceiptSent(message.body.activity);
      this.persist();
      const afterKey = `_agreementAfter:${message.id}`;
      const after = durable
        ? (this.getDomain(afterKey) as unknown as AgreementContinuation | undefined)
        : cont.after;
      if (after) {
        const { plan, agreement } = after;
        if (durable) await this.runSavedPlan(afterKey, plan, agreement, conv.id, run);
        else
          run.outbound.push(
            ...(await this.executeAgreementPlan(conv.id, plan!, agreement)).outbound,
          );
      }
      this.persist();
      return this.result(failure ? "rejected" : "accepted", {
        conversation: conv.id,
        ...failure,
        ...(cont.replyDigest ? { phase: this.state.conversations[conv.id]?.phase } : {}),
        outbound: run.outbound,
        ...(run.pending && { pendingApproval: run.pending }),
      });
    }
    const resumed = this.apply(conv, { type: "approval-resolved", at: this.now() });
    let outbound: OutboundMessage[] = [];
    let pendingApproval: StepResult["pendingApproval"];
    let reason: string | undefined;
    if (cont.type === "reply") {
      const handler = resumed.operation
        ? this.handlers.get(operationKey(resumed.operation))
        : undefined;
      if (!handler) throw new Error("handler vanished");
      if (a.decision === "deny") {
        outbound = (
          await this.replyClose(
            resumed,
            { id: cont.inReplyTo } as AnyMessage,
            "refuse",
            "approval-denied",
            "the represented party declined",
          )
        ).outbound;
      } else {
        const r = await this.applyReply(
          resumed,
          { id: cont.inReplyTo } as AnyMessage,
          cont.reply,
          handler,
          cont.operation,
        );
        outbound = r.outbound;
        if (this.commitments02(resumed.id)) pendingApproval = r.pending;
        // The current mandate can refuse what the principal approved.
        if ("reason" in r) reason = r.reason;
      }
    } else if (cont.type === "propose" || cont.type === "invoke") {
      if (a.decision === "deny") this.closeLocally(resumed.id, "refused", "owner declined");
      else {
        const next = await this.continueStart(resumed.id);
        outbound = next.messages;
        pendingApproval = next.pending;
      }
    } else if (cont.type === "message") {
      if (cont.after && this.commitments02(resumed.id)) {
        if (a.decision === "deny")
          this.recordAcceptanceFailure(a.actionDigest, resumed.id, "approval-denied");
        else {
          const { agreement, plan } = cont.after;
          const remaining: AgreementPlan = {
            requiredOutcomes: [],
            ...plan,
            messages: [cont.plan, ...(plan?.messages ?? [])],
          };
          const key = `_agreementAfter:${a.actionDigest}`;
          this.setDomain(key, { agreement, plan: remaining } as unknown as Json, resumed.id);
          this.persist();
          const run: PlanRun = { outbound };
          await this.runSavedPlan(key, remaining, agreement, resumed.id, run);
          pendingApproval = run.pending;
        }
      } else if (a.decision !== "deny")
        outbound = await this.performPlanMessage(resumed.id, cont.plan);
    } else if (cont.type === "effect") {
      const effect = this.state.effects[cont.plan.key];
      if (a.decision === "deny") {
        if (effect)
          outbound = await this.conclude(
            effect,
            { conclusion: "not-executed", reason: "owner declined" },
            "direct-response",
          );
      } else {
        outbound = await this.runEffect(
          resumed.id,
          cont.plan,
          cont.basis ?? resumed.agreement ?? resumed.id,
        );
      }
    }
    this.persist();
    const after = this.state.conversations[resumed.id];
    return this.result(pendingApproval ? "pending-approval" : "accepted", {
      conversation: resumed.id,
      ...(after ? { phase: after.phase } : {}),
      ...(pendingApproval ? { pendingApproval } : {}),
      ...(reason ? { reason } : {}),
      outbound,
    });
  }

  private receiptWaiting(activity: Iri) {
    const isReceipt = (message: AnyMessage | undefined) =>
      message?.kind === "receipt" && message.body.activity === activity;
    return (
      Object.values(this.state.pending).some(({ continuation }) => {
        const cont = continuation as unknown as Continuation;
        return cont.type === "release-message" && isReceipt(cont.message);
      }) ||
      Object.entries(this.state.domain).some(
        ([key, value]) =>
          key.startsWith("_agreementWait:") &&
          isReceipt((domainValue(value) as unknown as WaitingStep).message),
      )
    );
  }

  private markEffectReceiptSent(activity: Iri, final = true) {
    for (const [key, effect] of Object.entries(this.state.effects))
      if (effect.activity === activity)
        this.state.effects[key] = final
          ? { ...effect, receiptSent: true }
          : { ...effect, uncertainReported: true };
  }

  /** Recheck both actions after approval, agreement settlement or a wait for the record. */
  private async heldReleaseRefusal(
    cont: ReleaseStep,
    message: AnyMessage,
    heldRelease: HeldRelease,
  ): Promise<{ reason: string; detail?: string } | undefined> {
    const intent = cont.intent ?? heldRelease.intent;
    if (this.statusAnswers) {
      await this.statusAnswers.readAction(intent, message.conversation);
      if (cont.intent)
        await this.statusAnswers.readAction(heldRelease.intent, message.conversation);
      if (this.stopped) {
        this.outbound.bindMessage(message);
        this.outbound.stopForPrincipal(message.id, message.conversation);
        return { reason: "stopped-by-principal" };
      }
      const unshown =
        this.statusAnswers.refusal(actionDigest(intent)) ??
        this.statusAnswers.refusal(actionDigest(heldRelease.intent));
      if (unshown) {
        const failed = this.outbound.statusRefusal(unshown);
        this.outbound.refuseQueuedRelease(message, failed);
        return { reason: unshown.reason, detail: failed.detail };
      }
    }
    if (!this.currentOwnerAnswer(heldRelease.intent, this.now(), true)) {
      const refusal = {
        reason: "not-authorised",
        detail: "the approval of this message has ended",
      };
      if (this.state.domain[`_agreementWait:${message.id}`])
        this.outbound.refuseQueuedRelease(message, refusal);
      return refusal;
    }
    if (cont.replyDigest) {
      // Fresh prose holds include all three fields. Refuse an incomplete restored hold.
      if (!message.inReplyTo || !cont.document || !cont.intent) {
        const ref = cont.intent?.parameters.inReplyTo;
        this.rejectReplyPlan(
          message.conversation,
          message.inReplyTo ?? (typeof ref === "string" ? ref : undefined),
          "approval-mismatch",
        );
      }
      this.replyRequest(message.conversation, {
        inReplyTo: message.inReplyTo,
        digest: cont.replyDigest,
      });
      const decision = this.authorise(
        cont.intent,
        true,
        message.evidence,
        undefined,
        message.conversation,
        cont.yesNeeded ? "retry" : "proposal",
        REPLY_ACTION_APPROVAL_UNAVAILABLE,
        undefined,
        !cont.yesNeeded,
        heldRelease,
      );
      if (
        decision.outcome !== "permit" ||
        (decision.basis === "owner-approval" && !cont.yesNeeded)
      ) {
        const needsApproval =
          decision.reason === "approval-required" || decision.basis === "owner-approval";
        const reason = this.planFailureReason(decision);
        this.rejectReplyPlan(
          message.conversation,
          message.inReplyTo,
          this.commitments02(message.conversation) && this.passingPlanFailure(reason)
            ? reason
            : needsApproval
              ? "approval-required"
              : "not-authorised",
          needsApproval ? REPLY_ACTION_APPROVAL_UNAVAILABLE : undefined,
        );
      }
    }
    if (Date.parse(message.expiresAt) <= Date.parse(this.now())) return { reason: "expired" };
    // Brief 31 §2.1: an undecided use of the principal's own statement has no mandate rule
    // to permit it; the digest-bound approval is its only basis, so the mandate is not
    // re-evaluated as a grant. It must still be current and not withdrawn, and the resumed
    // gate run below re-checks it for a prohibition.
    const mandate = this.mandate;
    const at = Date.parse(this.now());
    // A message that proposes no action has no action stage either. The rule that asked must
    // still be in the mandate, and the message stage below checks each statement again.
    const messageOnly = heldRelease.heldByRule === true && !cont.intent;
    // Both intents are checked in the same run; a distribution check asks nobody else.
    const distribution =
      cont.yesNeeded || (!messageOnly && heldRelease.undecidedUse)
        ? undefined
        : messageOnly
          ? this.actionDecision(heldRelease.intent, this.now(), undefined, true, true).decision
          : this.authorise(
              (this.outboundRoots && cont.intent) || heldRelease.intent,
              true,
              this.outboundRoots && cont.intent ? message.evidence : undefined,
              undefined,
              undefined,
              "proposal",
              cont.replyDigest ? REPLY_ACTION_APPROVAL_UNAVAILABLE : undefined,
              undefined,
              // The action stage of the run that releases the approved message.
              false,
            );
    const permitted = cont.yesNeeded
      ? this.releaseMandatePermitted(heldRelease.intent)
      : distribution
        ? distribution.outcome === "permit"
        : !!mandate &&
          !this.mandateFailure &&
          !this.isRevoked(mandate) &&
          Date.parse(mandate.mandate.validFrom) <= at &&
          Date.parse(mandate.mandate.validUntil) > at;
    if (!permitted) {
      const reason =
        distribution && this.commitments02(message.conversation)
          ? this.planFailureReason(distribution)
          : undefined;
      return this.passingPlanFailure(reason) && reason
        ? { reason }
        : {
            reason: "not-authorised",
            detail: "the current mandate no longer permits this release",
          };
    }
    // With no action stage, the message must not join a run that another evaluation left open.
    if (heldRelease.undecidedUse || messageOnly) this.outbound.beginMessageRun();
    return undefined;
  }

  // ---------------------------------------------------------------- representation

  /** The record holds the original signed message, including its native credential projection.
   * Only look backwards from the use, so a later presentation cannot authorize an older delivery.
   */
  private earlierRepresentation(
    conv: ConversationState,
    before: Iri | number,
  ): EvidenceItem | undefined {
    const { id: conversation, history } = conv;
    const position =
      typeof before === "number"
        ? before
        : history.findLastIndex((entry) => entry.direction === "in" && entry.id === before);
    for (let i = position - 1; i >= 0; i--) {
      const entry = history[i]!;
      if (entry.direction !== "in" || !LASTING_KINDS.has(entry.kind)) continue;
      const record = this.state.recordMessages[entry.id];
      const selected = record?.representationIndex !== undefined;
      if (this.statusAnswers && !record) return undefined;
      if (entry.kind === "deliver" && !selected) continue;
      const request = entry.kind === "invoke" ? conv.requests?.[entry.id] : undefined;
      if (request?.basis.kind === "public") continue;
      if (
        !selected &&
        request &&
        this.handlers.get(operationKey(request.operation))?.requiresRepresentation === false
      )
        continue;
      const message = this.retainedMessageViews.get(entry.id);
      if (
        !record?.jws ||
        record.direction !== "in" ||
        record.conversation !== conversation ||
        !message ||
        message.conversation !== conversation ||
        message.id !== entry.id ||
        message.kind !== entry.kind
      )
        return undefined;
      if (message.kind === "invoke" && message.body.basis.kind === "public") continue;
      const operation = interactionOperation(message) ?? conv.operation;
      if (
        !selected &&
        (!operation || !this.handlers.get(operationKey(operation))?.requiresRepresentation)
      )
        continue;
      // Older compact messages lack the credential-admission flag. A dispatch that
      // answered with a refusal can still have an accepted replay entry.
      if (record.representationIndex === undefined && !record.credentialsAdmitted) {
        if (record.jws.split(".").length !== 3) continue;
        const decision = this.legacyCredentialDecisions().get(entry.id);
        if (!decision?.admitted || decision.digest !== record.digest) continue;
      }
      const items = message.evidence ?? [];
      if (record.representationIndex !== undefined) {
        const item = items[record.representationIndex];
        return item?.role === "representation" ? item : undefined;
      }
      const representations = items.filter((item) => item.role === "representation");
      if (representations.length)
        return representations.length === 1 ? representations[0] : undefined;
    }
    return undefined;
  }

  private async checkRepresentation(
    conv: ConversationState,
    msg: AnyMessage,
    handler: OperationHandler,
  ): Promise<RepresentationAssessment | undefined> {
    const kid = this.kidOf(msg);
    return this.admission
      ? this.admission.authority(conv, msg, handler, kid)
      : this.inbound.checkRepresentation(conv, msg, handler, kid);
  }

  /** The pinned key that signed the message currently being processed. */
  private kidOf(msg: AnyMessage): string | undefined {
    return this.current?.id === msg.id ? this.current.kid : undefined;
  }

  private current: { id: Iri; kid?: string; directHttpResponse?: object } | undefined;

  // ---------------------------------------------------------------- emit

  private ownEvidence(operation?: Iri): EvidenceItem[] {
    if (this.options.authorityChainJws)
      return [
        {
          role: "representation",
          format: "mandate-chain+jws",
          value: this.options.authorityChainJws,
        },
      ];
    if (this.options.gates?.organizations)
      return this.options.organizationMandateJws
        ? [
            {
              role: "representation",
              format: "organization-mandate+jws",
              value: this.options.organizationMandateJws,
            },
          ]
        : [];
    const paired = this.mandateRepresentation;
    if (paired) {
      const now = Date.parse(this.now());
      return operation &&
        paired.statement.operations.includes(operation) &&
        now >= Date.parse(paired.statement.validFrom) &&
        now < Date.parse(paired.statement.validUntil)
        ? [{ role: "representation", format: "jws-compact", value: paired.jws }]
        : [];
    }
    return this.options.representationJws
      ? [{ role: "representation", format: "jws-compact", value: this.options.representationJws }]
      : [];
  }

  private releaseContent(
    conv: ConversationState,
    body: object,
    kind: MessageKind,
    challenged?: OperationRef,
  ) {
    const operation =
      (body as { operation?: OperationRef }).operation ??
      challenged ??
      conv.operation ??
      (this.getDomain("_start:" + conv.id) as unknown as StartPlan | undefined)?.operation;
    const content: ContentProfile | undefined =
      (operation ? this.contentProfiles.get(operationKey(operation)) : undefined) ??
      (kind === "description"
        ? {
            vocabulary: Object.assign(
              {},
              ...[...this.contentProfiles.values()].map((p) => p.vocabulary),
            ),
            identifiers: [...this.contentProfiles.values()].flatMap((p) => p.identifiers ?? []),
          }
        : undefined);
    const vocabulary: Record<string, import("../profile/content.js").ContentType> = {
      ...content?.vocabulary,
      ...this.options.gates?.vocabulary,
    };
    const known = {
      identifiers: this.gateMemory.knownIdentifiers(
        this.options.gates?.taskId ?? conv.id,
        conv.id,
        { gate: this.options.gates, content },
      ),
      terms: new Set(this.trust.data.keys.map((key) => key.kid)),
    };
    return { operation, content, vocabulary, known };
  }

  private async prepareRecipient(
    conv: ConversationState,
    intent: ActionIntent,
    evidence: readonly EvidenceItem[] | undefined,
    payload: { kind: MessageKind; body: object },
  ): Promise<ActionIntent>;
  private async prepareRecipient(
    conv: ConversationState,
    intent: ActionIntent | undefined,
    evidence: readonly EvidenceItem[] | undefined,
    payload: { kind: MessageKind; body: object },
    address?: ConversationState["peer"],
  ): Promise<ActionIntent | undefined>;
  private async prepareRecipient(
    conv: ConversationState,
    intent: ActionIntent | undefined,
    evidence: readonly EvidenceItem[] = [],
    payload: { kind: MessageKind; body: object },
    address = conv.peer,
  ) {
    const roots = this.outboundRoots!;
    const operation = intent?.operation ?? this.operationOf(conv);
    const purpose = intent?.purpose ?? this.purposeOf(conv.id);
    const party = conv.peer.party ?? conv.peer.actor;
    const sender = this.state.rootEvidence?.senders?.[conv.id];
    const request = sender && this.state.seen[sender.message];
    const bound = sender && request?.senderKid === sender.kid && request.conversation === conv.id;
    const mismatch =
      address.actor !== conv.peer.actor ||
      address.party !== conv.peer.party ||
      (conv.role === "responder" &&
        (!bound || sender.actor !== conv.peer.actor || sender.party !== party)) ||
      (intent && (intent.recipient !== party || intent.conversation !== conv.id));
    const reason = mismatch
      ? "sender-key-mismatch"
      : await roots.prepare(
          conv.id,
          address,
          operation,
          purpose,
          this.releaseEvidence(evidence),
          intent?.recipient,
          "actor",
          { ...payload, ...this.releaseContent(conv, payload.body, payload.kind) },
        );
    if (reason) throw new MessageReleaseError(this.result("rejected", { reason, outbound: [] }));
    if (intent?.recipientKey && !roots.matches(intent)) {
      const refusal = roots.current()?.reason ?? "approval-mismatch";
      this.outbound.refuseRecipient(intent, refusal);
      throw new MessageReleaseError(this.result("rejected", { reason: refusal, outbound: [] }));
    }
    return intent && roots.bind(intent);
  }

  private async emit<K extends MessageKind>(
    conversationId: Iri,
    kind: K,
    body: BodyByKind[K] | Record<string, unknown>,
    opts: Parameters<AgentRuntime["releaseMessage"]>[3],
  ): Promise<OutboundMessage> {
    if (this.outboundRoots) {
      const conv = this.mustConversation(conversationId);
      const evidence = opts.resume?.evidence ?? opts.evidence ?? [];
      if (
        conv.role === "responder" &&
        (opts.resume?.inReplyTo ?? opts.inReplyTo) &&
        (opts.resume?.inReplyTo ?? opts.inReplyTo) !==
          this.state.rootEvidence?.senders?.[conv.id]?.message
      )
        throw new MessageReleaseError(
          this.result("rejected", { reason: "sender-key-mismatch", outbound: [] }),
        );
      if (
        (opts.configuration ?? conv.configuration) !==
          this.options.gates?.trustRoots?.configuration ||
        this.options.gates?.agreementCredential ||
        opts.intent?.action === "pay"
      )
        throw new MessageReleaseError(this.unsupportedRoots());
      await this.prepareRecipient(conv, opts.intent, evidence, { kind, body }, opts.resume?.to);
      if (opts.held && !this.outboundRoots.matches(opts.held.intent))
        throw new MessageReleaseError(
          this.result("rejected", { reason: "approval-mismatch", outbound: [] }),
        );
    }
    // A fresh message without an action can ask at the message gate itself.
    if (!opts.intent && !opts.resume) this.expirePlanQuestions(conversationId);
    let options = opts;
    return this.evaluated(
      conversationId,
      () => this.releaseMessage(conversationId, kind, body, options),
      async () => {
        // The step and the approval question belong to the first evaluation.
        options = { ...opts, step: false };
        const { again, held } = opts;
        if (again) await this.statusAnswers?.readEntries([again]);
        else if (opts.intent && !held)
          await this.statusAnswers?.readAction(opts.intent, conversationId);
        const conv = this.state.conversations[conversationId];
        const withdrawal =
          !again && withdrawnOffer(kind, body)
            ? this.withdrawalRefusal(conv && this.expireIfIdle(conv))
            : undefined;
        const refusal = again
          ? this.repeatRefusal(again, this.outboundFromEntry(again).message)
          : withdrawal
            ? { reason: withdrawal }
            : held
              ? await held.refusal()
              : this.actionRefusal({ ...opts, evidence: opts.resume?.evidence ?? opts.evidence });
        if (refusal) {
          if (
            opts.opens &&
            !(
              opts.held &&
              this.commitments02(conversationId) &&
              this.passingPlanFailure(refusal.reason)
            )
          )
            this.closeStoppedOpening(conversationId, refusal.reason);
          throw new MessageReleaseError(
            this.result("rejected", { ...refusal, conversation: conversationId, outbound: [] }),
          );
        }
      },
    );
  }

  /** The action stage once more, for a message that is evaluated again. A no writes its stop. */
  private actionRefusal({
    intent,
    evidence,
    yesNeeded,
  }: Pick<Parameters<AgentRuntime["releaseMessage"]>[3], "intent" | "evidence" | "yesNeeded">) {
    if (!intent) return undefined;
    const {
      outcome,
      reason,
      yesNeeded: needed,
    } = this.authorise(
      intent,
      true,
      evidence,
      undefined,
      undefined,
      "retry",
      "The approval of this action has ended, so the action is not taken.",
      undefined,
      false,
      undefined,
      !!yesNeeded,
    );
    return outcome === "permit" ||
      (needed &&
        needed.rule.id === yesNeeded?.rule.id &&
        needed.rule.digest === yesNeeded.rule.digest &&
        needed.actionDigest === yesNeeded.actionDigest)
      ? undefined
      : { reason: this.publishingStep ? this.planFailureReason({ outcome, reason }) : reason };
  }

  /**
   * One release of a message, a withdrawal, a delivery by reference or an effect, from its first
   * check to its decision.
   *
   * Invariant, whichever write, mirror flush or save fails, and whenever a stop or a crash comes:
   * - The evaluation has one accountability verdict and one decision, and the record and the trace
   *   show the same ones. The pass, the go and the use of the approval are one write.
   * - Nothing can go out before the go is recorded. After a stop nothing can go out at all: the
   *   outbox entry, payment, transfers, duties, conversation and open access are given back, and
   *   the approval is not used.
   * - A failed write is no verdict (CORE-OUT-9a). After a wait for the record the release runs a
   *   second time, after `again`. Without the record it stops with `record-unavailable`, unless
   *   the principal stopped the agent first.
   * - The save that follows commits the step. After a crash before it, the rows of the step are
   *   taken out of the record, or are ended by an abort when the mirror may hold them.
   */
  private async evaluated<T>(
    subject: string,
    release: () => Promise<T>,
    again?: () => Promise<void>,
  ): Promise<T> {
    this.outbound.allowRecordWait();
    try {
      try {
        return await release();
      } catch (error) {
        if (!(error instanceof RecordRecovered)) throw error;
        if (again) await again();
        return await release();
      }
    } catch (error) {
      this.endUnfinishedRun(subject, error);
      throw error;
    }
  }

  /**
   * An opening whose message the gate stopped has nothing more to say, so its conversation ends, as
   * it does when the action stage says no. A task budget can be raised, and leaves it open.
   */
  private closeStoppedOpening(conversation: Iri, reason = "not-authorised"): void {
    const conv = this.state.conversations[conversation];
    if (conv && !isTerminal(conv.phase) && reason !== "budget-exceeded")
      this.closeLocally(conv.id, "refused", reason);
  }

  private async releaseMessage<K extends MessageKind>(
    conversationId: Iri,
    kind: K,
    /** Validated against the message schema before signing. */
    body: BodyByKind[K] | Record<string, unknown>,
    opts: {
      id?: Iri;
      inReplyTo?: Iri;
      /** A challenge needs the request to compute its retry binding, even before admission. */
      challengedRequest?: ChallengedRequest;
      /** A closing reply can answer an authenticated message that was refused at admission. */
      refusedInbound?: Iri;
      /** An acceptance receipt states the time of admission, including after recovery. */
      admittedAt?: string;
      evidence?: readonly EvidenceItem[];
      content?: readonly import("../core/types.js").ContentPart[];
      /** Only the executor's single, runtime-built reply part is statement-exempt. */
      authoredText?: true;
      /** The `detail` of this message in the gate's fixed words. The core did not write it. */
      gateText?: string;
      replyDigest?: string;
      yesNeeded?: Release["yesNeeded"];
      configuration?: string;
      refusalOperation?: OperationRef;
      refusedConfiguration?: string;
      refusalFloor?: string;
      force?: boolean;
      /** A pending step has no effect on the conversation or its outbox. */
      provisional?: boolean;
      /** The action authorised for this message; re-authorised at provider transmission. */
      intent?: ActionIntent;
      /** Authorisation basis of a protected disclosure; re-checked at every transmission. */
      conditions?: readonly DisclosureCondition[];
      resume?: AnyMessage;
      resumePacket?: MessagePacket;
      after?: AgreementContinuation;
      /** Performance for the first agreement starts when we publish its acceptance. */
      acceptorPlan?: true;
      approved?: boolean;
      /** The approval that lets a held message go, and the checks to repeat after a wait. */
      held?: HeldRelease & {
        refusal: () => Promise<{ reason: string; detail?: string } | undefined>;
      };
      /** The saved reply that `resume` gives again. It is checked, and nothing else changes. */
      again?: OutboxEntry;
      /** This message opens an exchange. If the gate stops it, the conversation ends. */
      opens?: boolean;
      compactJws?: boolean;
      step?: boolean;
      /** For a `describe`: the action it opens the way for. */
      opening?: ActionIntent;
    },
  ): Promise<OutboundMessage> {
    this.requireMessageOperation(conversationId, kind, opts.resume?.body ?? body);
    if (kind === "accept" && !opts.again && this.commitments02(conversationId)) {
      const acceptance = (opts.resume?.body ?? body) as Message<"accept">["body"];
      const terms = this.acceptanceTerms(acceptance, opts.resume?.id ?? opts.id);
      const reason = terms
        ? this.acceptanceRefusal(
            conversationId,
            acceptance.proposal,
            terms,
            this.state.conversations[conversationId]?.peer.party,
          )
        : "no-agreement";
      if (reason)
        throw new MessageReleaseError(
          this.result("rejected", { reason, conversation: conversationId, outbound: [] }),
        );
    }
    const proposedTerms =
      kind === "propose" ? ((body as JsonObject).terms as JsonObject | undefined) : undefined;
    if (proposedTerms) {
      const reason = this.changeRefusal(
        conversationId,
        proposedTerms,
        this.state.conversations[conversationId]?.peer.party,
        "propose",
      );
      if (reason)
        throw new MessageReleaseError(
          this.result("rejected", { reason, conversation: conversationId, outbound: [] }),
        );
    }
    if (
      proposedTerms?.duties !== undefined &&
      !dutyRuleSchema.array().safeParse(proposedTerms.duties).success
    ) {
      const intent = opts.intent ?? {
        action: "use",
        operation: "urn:op:agreement",
        conversation: conversationId,
        target: "urn:op:agreement",
        parameters: {},
      };
      for (const verdict of this.outbound.rejectEffect(intent, "unsupported-term"))
        this.record(verdict);
      throw new MessageReleaseError(
        this.result("rejected", {
          conversation: conversationId,
          reason: "unsupported-term",
          outbound: [],
        }),
      );
    }
    const conv = this.mustConversation(conversationId);
    const configuration = opts.configuration ?? conv.configuration;
    if (!configuration) throw new Error("no configuration selected");
    this.carriage = configuration;
    const cfg = configurationById(configuration);
    if (cfg?.integrity.status !== "selected")
      throw new Error(`configuration ${configuration} is not executable`);
    const at = this.clock();
    const lifetime = Math.min(
      this.options.messageLifetimeMs ?? DEFAULT_LIFETIME_MS,
      this.limits.maxMessageLifetimeMs,
    );
    const anonymousRequester =
      cfg.requesterAuthentication === "not-applicable" && conv.role === "initiator";
    const replyTo = opts.resume?.inReplyTo ?? opts.inReplyTo;
    if (
      opts.authoredText &&
      (anonymousRequester || (opts.compactJws && cfg.integrity.mechanism === "data-integrity"))
    )
      this.rejectReplyPlan(conversationId, replyTo, "unsupported-configuration");
    const { operation, content, vocabulary, known } = this.releaseContent(
      conv,
      body,
      kind,
      opts.challengedRequest?.operation,
    );
    if (
      (kind === "refuse" || kind === "unsupported" || kind === "indeterminate") &&
      (body as { reason?: string }).reason === "unsupported-configuration"
    ) {
      body = {
        ref: (body as { ref: Iri }).ref,
        reason: "unsupported-configuration",
        accepted: this.acceptedConfigurationList(opts.refusalOperation ?? operation).filter(
          (id) =>
            id !== opts.refusedConfiguration &&
            (!opts.refusalFloor || configurationAtLeast(id, opts.refusalFloor)),
        ),
      };
    }
    if (kind === "description") Object.assign(vocabulary, this.protocolVocabulary);
    if (this.commitments02(conv.id)) {
      if (proposedTerms?.nothingFurtherDue === true)
        vocabulary["terms.nothingFurtherDue"] = { type: "code", values: [true] };
      if (proposedTerms && Array.isArray(proposedTerms.replaces))
        vocabulary["terms.replaces.*"] = {
          type: "code",
          values: proposedTerms.replaces as string[],
        };
      if (opts.provisional && "ref" in body && typeof body.ref === "string")
        vocabulary.ref = { type: "code", values: [body.ref] };
      if (kind === "receipt" && "ref" in body && typeof body.ref === "string")
        known.identifiers.add(body.ref);
    }
    if (opts.gateText) vocabulary.detail = { type: "code", values: [opts.gateText] };
    for (const [path, term] of Object.entries(content?.protectedTerms ?? {})) {
      // A protected position cannot fall back to another known term when verification fails.
      vocabulary[path] = { type: "term", values: [] };
      const value = path
        .split(".")
        .reduce<unknown>(
          (item, key) =>
            item && typeof item === "object" ? (item as Record<string, unknown>)[key] : undefined,
          body,
        );
      if (typeof value !== "string") continue;
      const check = await verifyStatement(value, {
        ...term,
        trust: this.trust,
        limits: this.limits,
        verifier: this.identity.actor,
        at: this.now(),
      });
      this.record(check.verification);
      if (check.payload && !dataClaims(check.payload, term.vocabulary, "", known).unknown) {
        vocabulary[path] = { type: "term", values: [value] };
        known.terms.add(value);
      }
    }
    // One purpose for the signed body, the content binding, reference grants and the
    // distribution terms (UNS-1). A conflict leaves no release purpose, which fails closed.
    const released = releasePurpose(
      opts.intent?.purpose,
      opts.challengedRequest?.purpose ??
        this.purposeOf(
          conv.id,
          kind === "deliver" ? (body as Message<"deliver">["body"]).ref : undefined,
        ),
      declaredPurpose(opts.resume?.body ?? body),
      kind === "deliver" && this.replyPurpose02(conv.id),
    );
    const purposeOfRelease = released.ok ? released.purpose : undefined;
    let references: ReturnType<typeof referencesIn>;
    try {
      references = referencesIn(body);
    } catch {
      this.outbound.stopEvidence(conversationId);
      throw new MessageReleaseError(
        this.result("rejected", { reason: "evidence-invalid", outbound: [] }),
      );
    }
    for (const { reference, path } of references) {
      const checked = await verifyResourceGrant(
        reference.grant,
        this.trust,
        this.now(),
        this.identity.actor,
      );
      this.record(checked.verification);
      const grant = checked.payload;
      if (
        !grant ||
        grant.ref !== reference.ref ||
        grant.reader.actor !== conv.peer.actor ||
        grant.reader.party !== conv.peer.party ||
        grant.purpose !== purposeOfRelease ||
        Date.parse(grant.validUntil) <= Date.parse(this.now()) ||
        digestOf([...new Set(reference.claimTypes)].sort()) !==
          digestOf([...new Set(grant.items.map((i) => i.claimType))].sort()) ||
        (reference.digest && reference.digest !== grant.digest)
      ) {
        this.outbound.stopEvidence(conversationId);
        throw new MessageReleaseError(
          this.result("rejected", { reason: "evidence-invalid", outbound: [] }),
        );
      }
      if (
        this.options.gates?.referenceAction &&
        (!opts.intent ||
          opts.intent.action !== this.options.gates.referenceAction ||
          opts.intent.operation !== operation?.id)
      ) {
        this.outbound.stopEvidence(conversationId);
        throw new MessageReleaseError(
          this.result("rejected", { reason: "evidence-invalid", outbound: [] }),
        );
      }
      if (
        opts.intent &&
        ((this.options.gates?.referenceAction &&
          opts.intent.parameters.grantDigest !== digestBytes(reference.grant)) ||
          opts.intent.parameters.resource !== grant.ref ||
          !Array.isArray(opts.intent.parameters.items) ||
          digestOf(opts.intent.parameters.items) !== digestOf(grant.items.map((i) => i.id)))
      ) {
        this.outbound.stopEvidence(conversationId);
        throw new MessageReleaseError(
          this.result("rejected", { reason: "evidence-invalid", outbound: [] }),
        );
      }
      vocabulary[`${path}.grant`] = { type: "term", values: [reference.grant] };
      vocabulary[`${path}.ref`] = { type: "identifier" };
      if (!this.gateMemory.descriptionAddresses.has(reference.ref))
        known.identifiers.add(reference.ref);
      reference.claimTypes.forEach((claimType, index) => {
        vocabulary[`${path}.claimTypes.${index}`] = {
          type: "code",
          values: [claimType],
          claimType,
        };
      });
      if (reference.digest)
        vocabulary[`${path}.digest`] = { type: "code", values: [reference.digest] };
    }
    if (kind === "propose" && proposedTerms?.compensation) {
      const offer = await readPaymentOffer(proposedTerms);
      this.paymentOffers.set(String((body as JsonObject).termsDigest), offer);
      const classifyOffer = (value: unknown, path: string): void => {
        if (Array.isArray(value)) {
          value.forEach((v, i) => {
            classifyOffer(v, `${path}.${i}`);
          });
          return;
        }
        if (value && typeof value === "object") {
          for (const [key, child] of Object.entries(value)) classifyOffer(child, `${path}.${key}`);
          return;
        }
        if (typeof value === "string") {
          vocabulary[path] = { type: "term", values: [value] };
          known.terms.add(value);
        }
      };
      classifyOffer(proposedTerms.payment, "terms.payment");
    }
    if (!this.stopped && !opts.resume && opts.intent?.action === "pay" && kind === "invoke") {
      let document: unknown;
      try {
        document = await this.outbound.paymentOrder(opts.intent);
      } catch (error) {
        if (error instanceof SettlementError)
          throw new MessageReleaseError(
            this.result("rejected", { reason: error.reason, outbound: [] }),
          );
        throw error;
      }
      body = { ...body, input: document };
      const classify = (value: unknown, path: string): void => {
        if (Array.isArray(value)) {
          value.forEach((v, i) => {
            classify(v, `${path}.${i}`);
          });
          return;
        }
        if (value && typeof value === "object") {
          for (const [key, child] of Object.entries(value)) classify(child, `${path}.${key}`);
          return;
        }
        if (typeof value === "string") {
          vocabulary[path] = { type: "term", values: [value] };
          known.terms.add(value);
        } else if (typeof value === "number")
          vocabulary[path] = { type: "number", values: [value] };
      };
      classify(document, "input");
    }
    const supplementaryEvidence = [
      // Under 0.2 a delivery is taken only when the mandate behind it is shown.
      ...(this.statusAnswers && kind === "deliver" ? this.ownEvidence(operation?.id) : []),
      ...(opts.evidence ?? []),
      ...(this.options.gates?.supplementaryEvidence ?? []),
    ];
    if (conv.agreementDigest) known.identifiers.add(conv.agreementDigest);
    const free = freeStrings(body, { ...CORE_CONTENT_VOCABULARY, ...vocabulary }, known);
    let message =
      opts.resume ??
      ({
        profile: PILOT_PROFILE,
        configuration,
        id: opts.provisional
          ? (this.options.newId ?? newUrn)()
          : opts.id
            ? this.registerIdentifier(opts.id)
            : this.newId(),
        conversation: conversationId,
        kind,
        from: anonymousRequester ? {} : this.selfRef(),
        ...(conv.peer.actor
          ? {
              to: {
                actor: conv.peer.actor,
                ...(conv.peer.party ? { party: conv.peer.party } : {}),
              },
            }
          : {}),
        createdAt: opts.admittedAt ?? at.toISOString(),
        expiresAt: new Date(
          Date.parse(opts.admittedAt ?? at.toISOString()) + lifetime,
        ).toISOString(),
        ...(opts.inReplyTo ? { inReplyTo: opts.inReplyTo } : {}),
        body: copyData(body),
        ...(opts.content ? { content: copyData(opts.content) } : {}),
        ...(free.length > 0 && this.identity.party
          ? { authorship: { method: "model-output", onBehalfOf: this.identity.party } }
          : {}),
        ...(supplementaryEvidence.length > 0
          ? {
              evidence: copyData(
                profileVersion(activeConfiguration(this.options.gates), "usage-control") === "0.2"
                  ? this.outbound.attachHolderTerms(supplementaryEvidence)
                  : supplementaryEvidence,
              ),
            }
          : {}),
      } as unknown as AnyMessage);
    const blocked = this.messageAgreementRefusal(message);
    if (blocked && !this.stopped) {
      if (blocked.reason === "pending-agreement") {
        if (!opts.again) this.waitForAgreement(message, opts);
        throw new MessageReleaseError(
          this.result("pending-agreement", {
            conversation: conv.id,
            messageId: message.id,
            outbound: [],
          }),
        );
      }
      this.outbound.refuseQueuedRelease(message, blocked);
      throw new MessageReleaseError(
        this.result("rejected", { ...blocked, conversation: conv.id, outbound: [] }),
      );
    }
    const outgoing = this.outbound.bindMessage(message);
    if (opts.authoredText) {
      const part = message.content?.[0];
      // Fresh replies are built from the plan. Restored replies must match the saved intent.
      if (
        !opts.replyDigest ||
        message.kind !== "deliver" ||
        !message.inReplyTo ||
        message.content?.length !== 1 ||
        !part ||
        part.mediaType !== "text/plain" ||
        typeof part.bytes !== "string" ||
        message.body.output.reply !== part.id ||
        opts.intent?.parameters?.inReplyTo !== message.inReplyTo ||
        opts.intent.parameters.contentDigest !== part.digest ||
        digestContent(part.bytes) !== part.digest
      )
        this.rejectReplyPlan(conversationId, message.inReplyTo ?? replyTo, "approval-mismatch");
      // UNS-1: held relayed content leaves only bound to its statement, never as authored prose.
      if (this.holdsRelayedContent(part.digest))
        this.rejectReplyPlan(conversationId, message.inReplyTo, "evidence-invalid");
      if (this.options.gates?.accessPod && opts.intent.parameters.access !== undefined)
        this.rejectReplyPlan(conversationId, message.inReplyTo, "not-authorised");
      if (!content?.proseReply)
        this.rejectReplyPlan(conversationId, message.inReplyTo, "structured-form-required");
      if (
        !replyFitsBounds(
          part.bytes,
          content.proseReply.maxBytes,
          opts.compactJws ? this.limits.maxStringLength : undefined,
        )
      )
        this.rejectReplyPlan(conversationId, message.inReplyTo, "bounds-exceeded");
      this.registerIdentifier(part.id);
      known.identifiers.add(part.id);
      vocabulary["output.reply"] = { type: "identifier" };
    }
    if (
      !opts.resume &&
      this.identity.party &&
      freeMessageStrings(message, vocabulary, known).length > 0
    ) {
      message = {
        ...message,
        authorship: { method: "model-output", onBehalfOf: this.identity.party },
      };
    }
    if (opts.intent && this.standingAccess(opts.intent)?.ok) {
      const output = message.kind === "deliver" ? message.body.output : undefined;
      const items = output?.items;
      if (
        !output ||
        Object.keys(output).some((key) => key !== "items") ||
        !items ||
        typeof items !== "object" ||
        Array.isArray(items) ||
        digestOf(Object.keys(items).sort()) !==
          digestOf((opts.intent.parameters.items as string[]).toSorted())
      ) {
        this.outbound.stopDisclosure(message.id);
        throw new MessageReleaseError(
          this.result("rejected", { reason: "excessive-scope", outbound: [] }),
        );
      }
    }
    // Resumed native views already passed full wire/shape admission. Zod's record
    // projection is only the construction boundary for a core's object proposal.
    if (!(message instanceof MessageNode)) {
      const checked = validateMessage(message);
      if (!checked.ok) throw new Error(`internal: outbound ${kind} invalid: ${checked.detail}`);
    }
    const relayedParts = opts.authoredText ? [] : (message.content ?? []);
    const partDigests = new Set(relayedParts.map((part) => part.digest));
    const admittedBinding = (claim: {
      id?: Iri;
      contentDigest?: unknown;
    }): AdmittedFact | undefined => {
      if (
        typeof claim.id !== "string" ||
        typeof claim.contentDigest !== "string" ||
        !partDigests.has(claim.contentDigest)
      )
        return undefined;
      const fact = this.gateMemory.facts.get(claim.id);
      if (fact?.statement?.contentDigest === claim.contentDigest && fact.digest === digestOf(claim))
        return fact;
    };
    const bindings: {
      evidence: EvidenceItem;
      statement: Iri;
      digest: string;
      contentDigest: string;
      quality: StatementQualityNode;
      sources: readonly SourceQuery[];
    }[] = [];
    const refuseBinding = (reason: string, path?: FactRefusal["path"]): never => {
      this.outbound.stopEvidence(message.id, reason, [], path);
      throw new MessageReleaseError(this.result("rejected", { reason, outbound: [] }));
    };
    const releaseTask = this.options.gates?.taskId ?? conv.id;
    if (relayedParts.length && !released.ok) this.refusePurposeConflict(message.id);
    // Each scope comes from one real admission (`contentScopesOf` reads the earlier shapes).
    // Whatever the scopes allow, the outbound gate requires the item's own terms to permit
    // sharing by name with this recipient for this purpose (UC-8, UC-10).
    const purposeScopes = (fact: AdmittedFact) =>
      scopesForPurpose(contentScopesOf(fact), purposeOfRelease);
    const releaseScopes = (fact: AdmittedFact) =>
      purposeScopes(fact).filter((scope) => scope.task === releaseTask);
    // A pod grant replaces credentials with pointers, so relayed content never takes that path.
    if (relayedParts.length && opts.intent?.parameters.access !== undefined)
      refuseBinding("evidence-invalid");
    const pod = this.options.gates?.accessPod;
    for (const evidence of message.evidence ?? []) {
      if (pod && isAccessPointer(evidence)) {
        if (opts.again && this.pointsToOpenAccess(evidence)) continue;
        this.outbound.stopDisclosure(message.id);
        throw new MessageReleaseError(
          this.result("rejected", { reason: "excessive-scope", outbound: [] }),
        );
      }
      if (!isClaimEvidence(evidence)) continue;
      if (this.outboundRoots) {
        if (!relayedParts.length) continue;
        const claim = claimSchema.safeParse(unverifiedEvidenceClaim(evidence)).data;
        const fact = claim && admittedBinding(claim);
        if (!fact || !claim) continue;
        const failure = this.outboundRoots.factFailure([evidence], purposeOfRelease);
        if (failure) refuseBinding(failure.reason, failure.path);
        if (claim.derivation) refuseBinding("unsupported-configuration");
        if (contentScopesOf(fact).length && !purposeScopes(fact).length)
          refuseBinding("purpose-not-permitted");
        if (!releaseScopes(fact).length) refuseBinding("excessive-scope");
        bindings.push({
          evidence,
          statement: fact.id,
          digest: digestOf(claim),
          contentDigest: String(claim.contentDigest),
          quality: StatementQualityNode.from({ ...claim, method: fact.method ?? claim.method }),
          sources: [],
        });
        continue;
      }
      const assessed = await this.inbound.withSourceQuestions(() =>
        this.inbound.assessClaim(
          evidence,
          this.identity.party,
          relayedParts.length
            ? (claim) => {
                const fact = admittedBinding(claim);
                return fact ? releaseScopes(fact)[0]?.sourceSubject : this.identity.party;
              }
            : undefined,
          undefined,
          purposeOfRelease,
        ),
      );
      let checkedEvidence = assessed.result;
      let sources = assessed.sources;
      if (
        !checkedEvidence.claim ||
        checkedEvidence.reason === "evidence-invalid" ||
        checkedEvidence.reason === "unknown-key"
      ) {
        this.outbound.stopEvidence(message.id);
        throw new MessageReleaseError(
          this.result("rejected", {
            reason: "evidence-invalid",
            conversation: conv.id,
            outbound: [],
          }),
        );
      }
      const fact = admittedBinding(checkedEvidence.claim);
      if (fact) {
        // Any matching admission scope may supply the source subject: the first that passes.
        const matching = releaseScopes(fact);
        let scope = matching[0];
        for (const other of matching.slice(1)) {
          if (checkedEvidence.verdict === "pass") break;
          if (other.sourceSubject === scope?.sourceSubject) continue;
          const { result: retried, sources: asked } = await this.inbound.withSourceQuestions(() =>
            this.inbound.assessClaim(
              evidence,
              this.identity.party,
              () => other.sourceSubject,
              undefined,
              purposeOfRelease,
            ),
          );
          if (retried.verdict === "pass" && retried.claim) {
            checkedEvidence = retried;
            sources = asked;
            scope = other;
          }
        }
        const claim = checkedEvidence.claim;
        if (!claim || checkedEvidence.verdict !== "pass")
          return refuseBinding(checkedEvidence.reason ?? "evidence-invalid");
        const quality = StatementQualityNode.from({
          ...claim,
          method: fact.method ?? claim.method,
        });
        const fitness = this.inbound.statementFitness(quality, this.now());
        if (fitness.verdict !== "pass") refuseBinding(fitness.reason ?? "evidence-invalid");
        if (contentScopesOf(fact).length && !purposeScopes(fact).length)
          refuseBinding("purpose-not-permitted");
        if (!scope) refuseBinding("excessive-scope");
        if (claim.derivation) {
          // A derived statement can inherit source authority from its inputs.
          const cache = new Map([[evidence.value, checkedEvidence]]);
          const inputs = await this.inbound.withSourceQuestions(() =>
            this.inbound.claimChecks(
              outgoing,
              evidence,
              scope?.sourceSubject,
              { task: releaseTask, taskId: releaseTask, purpose: purposeOfRelease },
              "source",
              cache,
            ),
          );
          if (!inputs.result)
            refuseBinding(cache.get(evidence.value)?.reason ?? "evidence-invalid");
          sources = [...sources, ...inputs.sources];
        }
        bindings.push({
          evidence,
          statement: fact.id,
          digest: digestOf(claim),
          contentDigest: String(claim.contentDigest),
          quality,
          sources,
        });
      }
      if (
        pod?.actor === this.identity.actor &&
        kind === "deliver" &&
        pod.stored(String(checkedEvidence.claim?.id)) &&
        opts.intent?.parameters.access === undefined
      ) {
        this.outbound.stopDisclosure(message.id);
        throw new MessageReleaseError(
          this.result("rejected", { reason: "excessive-scope", outbound: [] }),
        );
      }
    }
    for (const evidence of message.evidence ?? []) {
      if (!isClaimEvidence(evidence)) continue;
      const claim = unverifiedEvidenceClaim(evidence);
      if (claim.claimType !== "joint.message") continue;
      const parsed = jointPayloadSchema.safeParse(claim.value);
      let ok = parsed.success,
        partyAtFault: string | undefined;
      let backendFailure: JsonObject = {};
      if (parsed.success && "outcome" in parsed.data) {
        const fixed = (
          this.state.domain.fixedJointSessions as unknown as Record<string, FixedJointSession>
        )[parsed.data.sessionId];
        const protocol = fixed && this.options.gates?.jointProtocols?.get(fixed.method);
        const entry = fixed && this.acceptedJointPolicy(fixed);
        ok = !!fixed && !!protocol && !!entry && conv.peer.party === fixed.question.receiver;
        if (ok && fixed && protocol && entry) {
          try {
            const checked = await protocol.verifyOutcome({
              session: fixed.session,
              outcome: parsed.data.outcome,
              contributions: parsed.data.contributions,
            });
            const suppressed = ["below-minimum-group", "too-few-contributors"].includes(
              parsed.data.outcome.type,
            );
            const attestations = checked.ok
              ? await this.verifyInputAttestations(
                  fixed,
                  parsed.data.contributions,
                  parsed.data.attestations,
                )
              : undefined;
            ok =
              checked.ok &&
              attestations?.ok === true &&
              (suppressed ||
                contributorUpperBound(fixed, checked.contributors) >= entry.minimumContributors);
            if (!checked.ok) {
              partyAtFault = checked.partyAtFault;
              backendFailure = {
                reason: checked.reason,
                check: checked.check ?? "unknown",
                index: checked.index ?? null,
              };
            }
          } catch {
            ok = false;
          }
        }
      }
      if (!ok) {
        this.outbound.checkDerivationRelease({
          subject: message.id,
          purpose: purposeOfRelease ?? "",
          recipient: conv.peer.party ?? "",
          inputs: [],
          way: "joint outcome",
          evidenceOk: false,
          ...(partyAtFault ? { partyAtFault } : {}),
          record: { ...claim, ...backendFailure },
        });
        throw new MessageReleaseError(
          this.result("rejected", {
            reason: "derivation-not-verified",
            conversation: conv.id,
            outbound: [],
          }),
        );
      }
      this.record({
        type: "joint-message-evidence",
        message: message.id,
        ...this.inConversation(conv.id),
        statement: claim,
        verified: true,
      });
    }
    for (const part of relayedParts) {
      if (digestContent(part.bytes) !== part.digest) refuseBinding("evidence-invalid");
      if (!bindings.some((binding) => binding.contentDigest === part.digest))
        refuseBinding(
          opts.intent && this.outbound.needsStructuredClaim(opts.intent, content)
            ? "structured-form-required"
            : "evidence-invalid",
        );
    }
    let credentialMessage: MessageNode | undefined;
    if (!this.stopped && !opts.resumePacket && this.options.gates?.agreementCredential) {
      const credentialKey = this.keysByAlg.get("EdDSA");
      if (!credentialKey) throw new Error("The agreement credential needs an Ed25519 actor key.");
      credentialMessage = agreementMessageNode(message)!;
      const credential = await this.options.gates.agreementCredential.offer(
        credentialMessage,
        credentialKey,
      );
      if (credential)
        credentialMessage.setField("evidence", [...(credentialMessage.evidence ?? []), credential]);
      message = credentialMessage.live;
    }
    if (this.options.gates?.agreementCredential) {
      credentialMessage ??= agreementMessageNode(message)!;
      const offered =
        message.kind === "accept"
          ? agreementMessageNode(this.retainedMessageViews.get(message.body.proposal))
          : undefined;
      if (!(await this.outbound.checkAgreementCredential(credentialMessage, offered, this.trust)))
        throw new MessageReleaseError(
          this.result("rejected", { reason: "evidence-invalid", outbound: [] }),
        );
    }
    let prepared = opts.resumePacket
      ? await readHeldMessagePacket(opts.resumePacket, nativeDocumentLimits(this.limits))
      : await writeAttachmentDocument(credentialMessage ?? this.messageNode(message), {
          limits: nativeDocumentLimits(this.limits),
        });
    message = new MessageNode(message.id, prepared.dataset).live;
    // UNS-1: each relayed part stays bound to an attached statement verified above, with intact
    // bytes, the same admitted statement, current fitness and distribution terms that still
    // allow this recipient and purpose now. Rechecked after preparation and again after every
    // wait; the last recheck runs before the release is announced or reaches the outbox. The
    // outbound gate below applies the full distribution checks of every attached credential.
    const agreement = conv.agreement ? this.state.agreements[conv.agreement] : undefined;
    const retentionDays =
      typeof opts.intent?.parameters.retentionDays === "number"
        ? opts.intent.parameters.retentionDays
        : typeof agreement?.terms.retentionDays === "number"
          ? agreement.terms.retentionDays
          : undefined;
    /** When each relayed statement that passed its check stops being fit. */
    const relayedEnds = new Set<string | undefined>();
    const recheckBindings = (
      current: AnyMessage,
      afterGate = true,
    ): { reason: string; path?: FactRefusal["path"] } | undefined => {
      for (const part of opts.authoredText ? [] : (current.content ?? [])) {
        if (digestContent(part.bytes) !== part.digest) return { reason: "evidence-invalid" };
        const binding = bindings.find(
          ({ evidence, contentDigest }) =>
            contentDigest === part.digest &&
            current.evidence?.some(
              (item) =>
                isClaimEvidence(item) &&
                item.format === evidence.format &&
                item.value === evidence.value,
            ),
        );
        if (!binding || this.gateMemory.facts.get(binding.statement)?.digest !== binding.digest)
          return { reason: "evidence-invalid" };
        const fitness = this.inbound.statementFitness(binding.quality, this.now());
        if (fitness.verdict !== "pass") return { reason: fitness.reason ?? "evidence-invalid" };
        relayedEnds.add(fitness.until);
        if (this.outboundRoots) {
          const failure = this.outboundRoots.factFailure([binding.evidence], purposeOfRelease);
          if (failure) return failure;
        } else if (!this.inbound.sourcesStillAccepted(binding.sources))
          return { reason: "source-not-authoritative" };
        if (!afterGate) continue;
        // The outbound gate applied the terms; recheck them at the current time after its waits.
        const terms = this.outbound.distributionTerms(
          this.gateMemory.facts.get(binding.statement)?.terms,
          {
            target: binding.statement,
            ...(purposeOfRelease ? { purpose: purposeOfRelease } : {}),
            ...(current.to ? { recipient: current.to.party ?? current.to.actor } : {}),
            ...(retentionDays === undefined ? {} : { retentionDays }),
          },
        );
        if (terms.verdict !== "pass") return { reason: terms.reason ?? "terms-not-acceptable" };
      }
      return undefined;
    };
    const prepareFailure = recheckBindings(message, false);
    if (prepareFailure) refuseBinding(prepareFailure.reason, prepareFailure.path);
    const checkReplyTransition = () => {
      if (!opts.authoredText || opts.again) return;
      const next = transition(
        this.expireIfIdle(conv),
        { type: "message", direction: "out", message, at: this.now() },
        this.limits,
      );
      if (!next.ok)
        this.rejectReplyPlan(conv.id, message.inReplyTo ?? replyTo, next.reason, next.detail);
      return next.state;
    };
    checkReplyTransition();
    const suite = cfg.integrity.mechanism === "data-integrity" ? "data-integrity" : "jws";
    const preparedDigest = await documentDigest(prepared.document, suite);
    if (
      opts.held &&
      opts.approved &&
      (!opts.again || (opts.authoredText && opts.held.rule)) &&
      this.commitments02(conv.id) &&
      opts.held.intent.parameters.messageDigest !== preparedDigest
    ) {
      if (opts.authoredText)
        this.rejectReplyPlan(conv.id, message.inReplyTo ?? replyTo, "approval-mismatch");
      throw new MessageReleaseError(
        this.result("rejected", { reason: "approval-denied", outbound: [] }),
      );
    }
    const ownerApproval =
      opts.intent && !(opts.authoredText && opts.held)
        ? this.state.approvals[actionDigest(opts.intent)]
        : undefined;
    const approvals =
      opts.intent && !(opts.authoredText && opts.held)
        ? [
            ...(ownerApproval?.decision === "approve" ? [ownerApproval] : []),
            ...(this.state.organisationApprovals[actionDigest(opts.intent)] ?? []),
          ]
        : [];
    const boundApprovals = approvals.flatMap(({ id, releaseBinding }) =>
      releaseBinding ? [{ id, releaseBinding }] : [],
    );
    const [approval] = boundApprovals;
    let approvalBindingRecord: object | undefined;
    if (opts.authoredText && opts.approved && (!opts.again || opts.held?.rule)) {
      const held = opts.held && this.currentOwnerAnswer(opts.held.intent, this.now(), !!opts.again);
      if (!held || held.decision !== "approve")
        this.rejectReplyPlan(conv.id, message.inReplyTo ?? replyTo, "approval-mismatch");
      const request =
        opts.held?.rule && this.replyPurpose02(conv.id) ? message.inReplyTo : undefined;
      // The audit can read the statement of purpose even if the request is later erased.
      const requestPurpose = request ? this.replyRequestPurpose(conv.id, request) : undefined;
      approvalBindingRecord = {
        type: "approval-message-binding",
        approval: held.id,
        approvals: [held.id],
        intentDigest: opts.held ? actionDigest(opts.held.intent) : undefined,
        ...(opts.held?.rule
          ? { intent: opts.held.intent, rule: opts.held.rule, ruleDigest: opts.held.ruleDigest }
          : {}),
        ...(request
          ? {
              replyContext: {
                request,
                ...(requestPurpose ? { requestPurpose } : {}),
              },
            }
          : {}),
        termsDigest: null,
        message: message.id,
        messageDigest: preparedDigest,
        at: this.now(),
      };
    }
    // Every approval for this action must carry a release binding, and every binding must
    // match below: an approval whose binding cannot be checked is never silently skipped.
    if (opts.intent && boundApprovals.length !== approvals.length)
      throw new MessageReleaseError(
        this.result("rejected", { reason: "approval-mismatch", outbound: [] }),
      );
    if (opts.intent && approval) {
      const basis = (message.body as { basis?: { agreement?: string } }).basis;
      const terms =
        message.kind === "accept"
          ? this.acceptanceTerms(message.body, message.id)
          : basis?.agreement
            ? this.state.agreements[
                conv.agreementDigest && conv.agreement ? conv.agreement : basis.agreement
              ]?.terms
            : undefined;
      let paymentMatches: boolean | undefined;
      if (opts.intent.action === "pay" && message.kind === "invoke") {
        try {
          const objects =
            this.options.settlement?.id !== "rdf-order" && this.options.settlement
              ? readCarried(message.body.input, this.options.settlement)
              : await readPaymentObjects(message.body.input);
          const facts = this.options.settlement
            ? this.options.settlement.lift(objects)
            : liftPaymentObjects(objects);
          paymentMatches =
            paymentDigest(facts) ===
            paymentDigest(
              PaymentFacts.fromIntent(
                opts.intent,
                this.identity.party ?? this.identity.actor,
                this.now(),
              ),
            );
        } catch {
          paymentMatches = false;
        }
      }
      const release = {
        message: new MessageNode(message.id, prepared.dataset),
        messageDigest: preparedDigest,
        intent: ActionIntentNode.toNode(opts.intent),
        ...(terms ? { termsDigest: digestOf(terms) } : {}),
        ...(paymentMatches === undefined ? {} : { paymentMatches }),
        sink: this.options.gates?.sink,
      };
      const matches = boundApprovals.every(({ releaseBinding }) =>
        checkApprovalRelease({ ...release, binding: releaseBinding }),
      );
      if (!matches || (message.kind === "accept" && !terms))
        throw new MessageReleaseError(
          this.result("rejected", { reason: "approval-mismatch", outbound: [] }),
        );
      approvalBindingRecord = {
        type: "approval-message-binding",
        approval: approval.id,
        approvals: approvals.map((a) => a.id),
        intentDigest: actionDigest(opts.intent),
        termsDigest: approval.releaseBinding.termsDigest ?? null,
        message: message.id,
        messageDigest: preparedDigest,
        at: this.now(),
      };
    }
    const status = opts.intent || LASTING_KINDS.has(kind) ? this.statusAnswers : undefined;
    const statusOf = opts.intent ? actionDigest(opts.intent) : message.id;
    if (status && !status.has(statusOf)) await status.read(statusOf, conv.id);
    const releaseOperation =
      opts.authoredText || opts.challengedRequest ? operation?.id : this.operationOf(conv);
    const challengeEnd =
      opts.challengedRequest && message.kind === "challenge"
        ? message.body.needs.expiresAt
        : undefined;
    const stopAtRoundLimit = () => {
      this.outbound.stopLimit(message.id, "round-limit");
      throw new MessageReleaseError(
        this.result("rejected", { reason: "round-limit", conversation: conv.id, outbound: [] }),
      );
    };
    // A limit belongs to the action stage, before the built message is checked (CORE-C-1c).
    if (!opts.again && !opts.authoredText && (!opts.force || !isTerminal(conv.phase))) {
      const next = transition(
        conv,
        {
          type: "message",
          direction: "out",
          message,
          at: challengeEnd ? this.now() : message.createdAt,
          challengedRequest: opts.challengedRequest,
          refusedInbound: opts.refusedInbound,
        },
        this.limits,
      );
      if (!next.ok && next.reason === "round-limit") stopAtRoundLimit();
      if (!next.ok && opts.challengedRequest) {
        this.outbound.refuseQueuedRelease(message, next);
        throw new MessageReleaseError(
          this.result("rejected", { reason: next.reason, outbound: [] }),
        );
      }
    }
    const releaseOptions = {
      documentDigest: preparedDigest,
      content: { ...content, vocabulary },
      knownTerms: known.terms,
      ...(opts.authoredText ? { proseReply: true } : {}),
      ...(opts.yesNeeded
        ? {
            yesNeeded: opts.yesNeeded,
            releasePermitted: (intent: ActionIntent, showRule: (rule: MandateRule) => void) =>
              this.releaseMandatePermitted(intent, this.now(), showRule),
          }
        : {}),
      ...(opts.intent ? { intent: opts.intent } : {}),
      ...(opts.intent
        ? {
            intentApproved: !!this.usableOwnerApproval(opts.intent, this.now(), !!opts.again),
            intentApprovedBy: this.intentApprovedBy(opts.intent, !!opts.again),
          }
        : {}),
      ...(opts.opening ? { opening: opts.opening } : {}),
      ...(releaseOperation ? { operation: releaseOperation } : {}),
      ...(opts.challengedRequest && purposeOfRelease
        ? { conversationPurpose: purposeOfRelease }
        : {}),
      // An approval covers the message it was given for, and no other content or recipient.
      ...(opts.approved &&
      (!opts.again || opts.again.approvedMessage === preparedDigest) &&
      !(
        kind === "deliver" &&
        this.replyPurpose02(conv.id) &&
        opts.held &&
        opts.held.intent.purpose !== purposeOfRelease
      )
        ? { approved: true, ...(opts.held && { approvedRelease: opts.held.intent }) }
        : {}),
      ...(opts.again ? { again: true } : {}),
      budgetExceeded:
        !opts.again &&
        !opts.intent &&
        this.budgetExceeded(conv.id, !!opts.step && !this.resuming && !this.stopped),
    };
    const release = this.outbound.checkMessage(message, releaseOptions);
    if (release.outcome !== "go") {
      const pending =
        release.outcome === "ask-principal" && !opts.provisional
          ? this.park(conv.id, release.intent, {
              type: "release-message",
              ...(release.undecidedUse ? { undecidedUse: true } : {}),
              ...(release.heldByRule ? { heldByRule: true } : {}),
              ...(opts.yesNeeded ? { yesNeeded: opts.yesNeeded } : {}),
              ...(this.commitments02(conv.id) && {
                opens: opts.opens,
                acceptorPlan: opts.acceptorPlan,
              }),
              message,
              ...(opts.challengedRequest ? { challengedRequest: opts.challengedRequest } : {}),
              document: {
                format: "awp-jsonld/0.1",
                jsonld: JSON.stringify(prepared.document),
                attachments: prepared.attachments,
              },
              ...(opts.intent ? { intent: opts.intent } : {}),
              ...(opts.force ? { force: true } : {}),
              ...(opts.conditions ? { conditions: opts.conditions } : {}),
              ...(opts.authoredText
                ? {
                    replyDigest: opts.replyDigest,
                    ...(opts.compactJws ? { compactJws: true } : {}),
                  }
                : {}),
            })
          : undefined;
      this.record({
        type: "message-held",
        conversation: conv.id,
        digest: release.digest,
        reason: release.reason,
        ...("detail" in release && { detail: release.detail }),
        at: this.now(),
      });
      if (
        opts.opens &&
        !pending &&
        !(opts.held && this.commitments02(conv.id) && this.passingPlanFailure(release.reason))
      )
        this.closeStoppedOpening(conv.id, release.reason);
      throw new MessageReleaseError(
        this.result(pending ? "pending-approval" : "rejected", {
          conversation: conv.id,
          reason: release.reason,
          ...("detail" in release && { detail: release.detail }),
          outbound: [],
          ...(pending ? { pendingApproval: pending } : {}),
        }),
      );
    }
    const recipientIdentityFailure = await this.outbound.webIdRecipient(
      conv.peer.actor,
      message.configuration,
      message.id,
    );
    if (recipientIdentityFailure)
      throw new MessageReleaseError(
        this.result("rejected", { reason: recipientIdentityFailure, outbound: [] }),
      );
    const withdrawn = withdrawnOffer(kind, body);
    // The staged message may have moved the conversation on. Its own action is judged in the
    // conversation as it was before: an acceptance has no saved agreement yet.
    const heldAction = opts.authoredText ? opts.held : undefined;
    const permittedNow = (intent: ActionIntent): boolean => {
      const staged = this.state.conversations[conv.id];
      this.state.conversations[conv.id] = conv;
      try {
        return this.stillPermitted(intent, message.evidence, heldAction, !!opts.authoredText);
      } finally {
        if (staged) this.state.conversations[conv.id] = staged;
      }
    };
    // Each thing besides the relayed statements that this release relies on for a limited time:
    // when it ends, and the check that it has not.
    const limits: readonly {
      readonly ends: readonly (string | undefined)[];
      readonly lapse?: () => Required<ReleaseFailure> | false | undefined;
    }[] = [
      {
        ends: this.repeatedCommitment(message) ? [] : [message.expiresAt],
        lapse: () =>
          !this.repeatedCommitment(message) &&
          !instantBefore(this.now(), message.expiresAt) && {
            reason: "expired",
            detail: "The message expired before it could be released.",
          },
      },
      {
        ends: [challengeEnd],
        lapse: () =>
          challengeEnd !== undefined &&
          !instantBefore(this.now(), challengeEnd) && {
            reason: "expired",
            detail: "The challenge expired before it could be released.",
          },
      },
      // `queuedReleaseRefusal` and the action's own check look at the mandate.
      { ends: [this.mandate?.mandate.validUntil] },
      {
        ends: [
          opts.again?.mandate?.validUntil,
          this.state.approvals[opts.again?.approval ?? ""]?.validUntil,
        ],
        lapse: () => {
          const ended =
            opts.again && !this.repeatedCommitment(message) && this.endedBasis(opts.again);
          return ended && { reason: "not-authorised", detail: ended.detail };
        },
      },
      {
        ends: withdrawn ? [this.offerEnds(withdrawn)] : [],
        lapse: () =>
          withdrawn !== undefined &&
          !opts.again &&
          this.offerLapsed(withdrawn) && {
            reason: "protocol-violation",
            detail: "The offer ended before its withdrawal could be released.",
          },
      },
      {
        ends: opts.held
          ? [
              this.state.approvals[actionDigest(opts.held.intent)]?.validUntil,
              !opts.again
                ? this.statusAnswers?.validUntil(actionDigest(opts.held.intent))
                : undefined,
            ]
          : [],
        lapse: () => {
          if (!opts.held) return undefined;
          const unshown =
            !opts.again && this.statusAnswers?.refusal(actionDigest(opts.held.intent));
          if (unshown) {
            const { reason, detail, statusRule } = this.outbound.statusRefusal(unshown);
            return { reason, detail, statusRule };
          }
          return (
            this.currentOwnerAnswer(opts.held.intent, this.now(), true)?.decision !== "approve" && {
              reason: "not-authorised",
              detail: "The approval of this message ended before it could be released.",
            }
          );
        },
      },
      {
        ends: opts.intent ? this.actionEnds(opts.intent, heldAction) : [],
        lapse: () =>
          opts.intent &&
          !permittedNow(opts.intent) && {
            reason: "not-authorised",
            detail: "The action was no longer permitted when the message could be released.",
          },
      },
      {
        ends: [],
        lapse: () => {
          const condition = this.conditionFailure(
            { id: message.id, conditions: opts.conditions },
            false,
          );
          return (
            condition !== undefined && {
              reason: "not-authorised",
              detail: `The condition of this message no longer held: ${condition}.`,
            }
          );
        },
      },
    ];
    const lapse = (): Required<ReleaseFailure> | undefined => {
      for (const { lapse } of limits) {
        const failure = lapse?.();
        if (failure) return failure;
      }
      return undefined;
    };
    // Brief 26b seam: gate-owned evidence readiness before any conversation transition or outbox release.
    // A wait for it lasts no longer than anything that the release relies on (CORE-OUT-9a).
    const ensureRecord = () =>
      this.outbound.ensureRecord(message.id, [
        ...relayedEnds,
        ...limits.flatMap(({ ends }) => ends),
      ]);
    if (!(await ensureRecord())) {
      const { stopped } = this;
      if (stopped) this.outbound.stopWaitingRelease(message.id, conv.id);
      const reason = stopped ? "stopped-by-principal" : "record-unavailable";
      throw new MessageReleaseError(this.result("rejected", { reason, outbound: [] }));
    }
    if (this.outboundRoots) await this.outboundRoots.refresh();
    const waitFailure = recheckBindings(message);
    if (waitFailure) refuseBinding(waitFailure.reason, waitFailure.path);
    const signing = cfg.integrity;
    if (opts.compactJws && (anonymousRequester || suite !== "jws"))
      throw new MessageReleaseError(
        this.result("rejected", { reason: "unsupported-configuration", outbound: [] }),
      );
    const withdrawal = withdrawn !== undefined;
    const relayed = bindings.length > 0;
    // The message ID also compensates any staged offer withdrawal.
    const recordAbort = (reason: string, detail?: string) =>
      this.recordEnding({
        type: "message-release-aborted",
        id: message.id,
        reason,
        ...this.inConversation(conv.id),
        ...(detail ? { detail } : {}),
      });
    const mirrorAbort = async (): Promise<void> => {
      try {
        await this.options.gates?.recordMirror?.flush();
      } catch {
        // The next successful flush includes the compensating entries.
      }
    };
    type PreparedPublication = {
      recordDelivery?: () => void;
      announce: (commit: () => void) => void;
    };
    type ReleaseFailure = { reason: string; detail?: string };
    /** Why a release fails, and how to record that decision, where the gate has not yet. */
    type Refusal = { failure: ReleaseFailure; record?: () => void; statusRule?: true };
    // A stop can arrive during any wait, after the gate has passed the message.
    const stopRefusal = (): Refusal | undefined =>
      this.stopped
        ? {
            failure: { reason: "stopped-by-principal" },
            record: () => this.outbound.stopWaitingRelease(message.id, conv.id),
          }
        : undefined;
    // Without the record the gate has already decided to stop (CORE-OUT-9a), unless the principal
    // stopped the agent first.
    const bindingRefusal = (ready: boolean): Refusal | undefined => {
      if (!ready) return stopRefusal() ?? { failure: { reason: "record-unavailable" } };
      const failure = recheckBindings(message);
      if (!failure) return undefined;
      return {
        failure,
        record: () => this.outbound.stopEvidence(message.id, failure.reason, [], failure.path),
      };
    };
    const releaseRefusal = (entry: OutboxEntry): Refusal | undefined => {
      const stopped = stopRefusal();
      if (stopped) return stopped;
      const refusal = this.handOffRefusal(entry, message) ?? lapse();
      return (
        refusal && {
          failure: { reason: "not-authorised", ...refusal },
          statusRule: "statusRule" in refusal ? refusal.statusRule : undefined,
          // The run is past its recipient phase, and phases never go back (CORE-C-1c). So the
          // accountability check says that what an earlier check relied on has ended.
          record: () =>
            this.outbound.refuseQueuedRelease(message, { ...refusal, recipient: false }),
        }
      );
    };
    // The release has rows in the record, and they still need an outcome.
    let staged = false;
    let abandoned = false;
    let undoReservation: (() => void) | undefined;
    let payment: ReturnType<OutboundGate["seal"]>["payment"];
    const purposeKey = `_purpose:${conv.id}`;
    const priorPurpose = this.state.domain[purposeKey];
    const offerKey = `_offer:${message.id}`;
    const priorOffer = this.state.domain[offerKey];
    /**
     * The one way back for a release that does not go out: first all state, then the record, which
     * then holds one decision for the evaluation.
     */
    const abandonRelease = (
      { reason, detail }: ReleaseFailure,
      {
        keepConversation = false,
        record,
        aborted = true,
      }: { keepConversation?: boolean; record?: () => void; aborted?: boolean } = {},
    ): void => {
      staged = false;
      this.releasing.delete(message.id);
      abandoned = true;
      const { id } = message;
      undoReservation?.();
      payment?.undo();
      // The staged message may already have advanced the conversation.
      if (!keepConversation) {
        this.saveConversation(conv);
        if (opts.intent?.purpose) {
          if (priorPurpose === undefined) delete this.state.domain[purposeKey];
          else this.state.domain[purposeKey] = priorPurpose;
        }
        if (kind === "propose") {
          if (priorOffer === undefined) delete this.state.domain[offerKey];
          else this.state.domain[offerKey] = priorOffer;
        }
      }
      delete this.state.outbox[id];
      delete this.state.recordMessages[id];
      this.retainedMessageViews.delete(id);
      const transfers = this.state.duties.transfers.filter(({ message }) => message === id);
      this.state.duties.transfers = this.state.duties.transfers.filter(
        ({ message }) => message !== id,
      );
      const notices = Object.values(this.state.notificationDuties).filter(({ use }) => use === id);
      for (const notice of notices) delete this.state.notificationDuties[notice.id];
      // The access of this delivery is closed now, so nothing is due later.
      const leases = Object.values(this.state.duties.work).filter(
        ({ grant }) => grant && this.state.pendingPodGrants[grant.pointer.id],
      );
      for (const lease of leases) delete this.state.duties.work[lease.id];
      this.outbound.discardPendingRelease(opts.intent);
      const at = this.now();
      const writes = [
        () => record?.(),
        () => payment?.release(reason),
        ...transfers.map(
          ({ item }) =>
            () =>
              this.recordEnding({
                type: "item-release-aborted",
                item,
                message: id,
                ...this.inConversation(conv.id),
                reason,
                at,
              }),
        ),
        ...[...notices, ...leases].map(
          (duty) => () =>
            this.recordEnding({
              type: "duty-cancelled",
              id: duty.id,
              use: id,
              ...this.inConversation(conv.id),
              reason,
              at,
            }),
        ),
        () => aborted && recordAbort(reason, detail),
        () => this.outbound.stopUnfinished(message.id, reason),
      ];
      // One row that cannot be written does not keep back the others.
      const failures: unknown[] = [];
      for (const write of writes)
        try {
          write();
        } catch (error) {
          failures.push(error);
        }
      if (failures.length) throw failures[0];
    };
    const refuseRelease = (refusal: Refusal | undefined): void => {
      if (!refusal) return;
      abandonRelease(refusal.failure, { record: refusal.record });
      if (
        opts.opens &&
        refusal.statusRule &&
        !(
          opts.held &&
          this.commitments02(conv.id) &&
          this.passingPlanFailure(refusal.failure.reason)
        )
      )
        this.closeStoppedOpening(conv.id, refusal.failure.reason);
      throw new MessageReleaseError(
        this.result("rejected", { ...refusal.failure, conversation: conv.id, outbound: [] }),
      );
    };
    if (opts.again) {
      const { announce } = this.outbound.seal(message, opts.again.wire, { vocabulary, known });
      this.outbound.discardPendingRelease(opts.intent);
      const refusal = bindingRefusal(await ensureRecord()) ?? releaseRefusal(opts.again);
      if (refusal) {
        refusal.record?.();
        throw new MessageReleaseError(
          this.result("rejected", { ...refusal.failure, conversation: conv.id, outbound: [] }),
        );
      }
      announce();
      this.commitContinuity();
      this.recordSent(message.id, conv.id);
      return this.outboundFromEntry(opts.again);
    }
    const refuseStagedRelease = async (refusal: Refusal | undefined): Promise<void> => {
      try {
        refuseRelease(refusal);
      } catch (error) {
        await mirrorAbort();
        throw error;
      }
    };
    // After an approval no message is being received, and the reply names the one it answers.
    const answered = this.current?.id ?? message.inReplyTo;
    const publish = (
      entry: OutboxEntry,
      release: PreparedPublication,
      /** The access that a delivery by reference has opened. */
      opened?: readonly PodGrant[],
    ) => {
      refuseRelease(releaseRefusal(entry));
      const out = this.outboundFromEntry(entry, message);
      const publication: NonNullable<AgentRuntime["releasePublication"]> = {
        id: entry.id,
        recorded: false,
        trace: [],
      };
      // The message can go out from here, so this is the last part of the final write.
      const commit = () => {
        if (!publication.recorded)
          throw new Error("The outbound release decision was not recorded");
        // Link a committed response before handing its trace to the presentation sink.
        const seen = answered ? this.state.seen[answered] : undefined;
        let saved = opened !== undefined;
        const linked =
          answered && seen && !seen.responses.includes(message.id)
            ? { [answered]: { ...seen, responses: [...seen.responses, message.id] } }
            : {};
        const waiting = this.state.domain[`_agreementWait:${entry.id}`];
        const publishing =
          !opts.provisional &&
          !entry.namedApproval &&
          (this.publishingStep?.conversation === entry.conversation || opts.after !== undefined);
        // A change can overtake this step before a binding takes it, so a host must find it.
        const follow =
          !opts.provisional &&
          !!conv.agreement &&
          ["invoke", "deliver", "receipt", "challenge"].includes(message.kind) &&
          this.commitments02(entry.conversation) &&
          !(message.kind === "receipt" && this.acceptanceAnswer(message));
        const followed = (domain: RuntimeState["domain"]) =>
          follow
            ? {
                ...domain,
                [`_agreementDue:${entry.id}`]: { owner: entry.conversation, value: true },
              }
            : domain;
        if (opened) {
          // Open access stays under cleanup until the delivery that needs it is saved.
          const pendingPodGrants = { ...this.state.pendingPodGrants };
          for (const { pointer } of opened) delete pendingPodGrants[pointer.id];
          const save = (domain: RuntimeState["domain"]) =>
            this.writing(() =>
              this.saveState({
                domain: followed(domain),
                pendingPodGrants,
                outbox: { ...this.state.outbox, [entry.id]: entry },
                seen: { ...this.state.seen, ...linked },
              }),
            );
          if (publishing)
            this.finishPublishingStep(entry.conversation, save, {
              id: entry.id,
              after: opts.after,
            });
          else save(this.state.domain);
          this.state.pendingPodGrants = pendingPodGrants;
        } else if (publishing) {
          this.finishPublishingStep(entry.conversation, undefined, {
            id: entry.id,
            after: opts.after,
          });
        }
        if (!opts.provisional) {
          this.state.outbox[entry.id] = entry;
          this.state.domain = followed(this.state.domain);
          if (
            message.kind === "receipt" &&
            (opts.held || waiting) &&
            this.commitments02(entry.conversation)
          )
            this.markEffectReceiptSent(message.body.activity, message.body.final);
        }
        Object.assign(this.state.seen, linked);
        if (message.inReplyTo && (message.kind === "receipt" || message.kind === "refuse")) {
          const offer = this.settlement(message.inReplyTo);
          if (offer && !offer.answer) {
            offer.answer = message.id;
            this.persist();
            saved = true;
          }
        }
        if (this.commitments02(message.conversation) && message.kind === "accept") {
          const agreement = this.formAcceptedOffer(conv, message);
          if (opts.acceptorPlan)
            this.setDomain(
              `_agreementAfter:${message.id}`,
              { agreement } as unknown as Json,
              conv.id,
            );
          this.persist();
          saved = true;
        }
        if (saved || opts.provisional || !this.inbound.roots) return;
        // With trust roots the host may close this runtime from its trace, so save first.
        try {
          this.saveState();
        } catch (error) {
          if (answered && seen) this.state.seen[answered] = seen;
          throw error;
        }
      };
      this.releasePublication = publication;
      try {
        // Record any pending delivery row before settling the gate decision.
        release.recordDelivery?.();
        release.announce(commit);
        this.commitContinuity();
        this.recordSent(entry.id, entry.conversation);
      } finally {
        this.releasePublication = undefined;
        // The go is recorded, so the message goes out whatever fails from here.
        if (publication.recorded) {
          staged = false;
          this.releasing.delete(message.id);
        }
      }
      for (const present of publication.trace) present();
      const response = this.current?.directHttpResponse;
      if (opts.provisional && response && message.inReplyTo === this.current?.id) {
        provisionalReplies.set(response, {
          entry: copyData(entry),
          controlSequence: this.principalControl().sequence,
        });
      } else if (opts.provisional && this.commitments02(entry.conversation)) {
        this.provisionalAnswers.delete(out.id);
        this.provisionalAnswers.set(out.id, entry);
        for (const id of this.provisionalAnswers.keys()) {
          if (this.provisionalAnswers.size <= 256) break;
          this.provisionalAnswers.delete(id);
        }
      }
      return out;
    };

    const stageRelease = async <T>(
      finish: (entry: OutboxEntry, release: PreparedPublication) => T,
      pointers?: ReadonlyMap<string, EvidenceItem>,
    ): Promise<T> => {
      if (opts.compactJws && pointers)
        throw new MessageReleaseError(
          this.result("rejected", { reason: "unsupported-configuration", outbound: [] }),
        );
      if (pointers) {
        let count = 0;
        const evidence = (message.evidence ?? []).map((item) => {
          if (!isClaimEvidence(item)) return item;
          const id = String(unverifiedEvidenceClaim(item).id);
          const pointer = pointers.get(id);
          if (!pointer) return item;
          if (digestBytes(item.value) !== this.options.gates?.accessPod?.stored(id)?.digest)
            throw new Error("The protected item differs from the stored statement");
          count++;
          return pointer;
        });
        if (count !== pointers.size || evidence.filter(isAccessPointer).length !== pointers.size)
          throw new Error("The delivery does not match the checked grants");
        message = { ...copyData(message), evidence: copyData(evidence) };
        prepared = await writeAttachmentDocument(this.messageNode(message), {
          limits: nativeDocumentLimits(this.limits),
        });
        message = new MessageNode(message.id, prepared.dataset).live;
        if (approvalBindingRecord)
          approvalBindingRecord = {
            ...approvalBindingRecord,
            messageDigest: await documentDigest(prepared.document, suite),
          };
      }
      const replyState = checkReplyTransition();
      let compact: WireMessage | undefined;
      if (opts.compactJws) {
        const key = this.keysByAlg.get(signing.alg);
        if (!key) throw new Error(`no actor key for ${signing.alg}`);
        const jws = await signCompact(key, TYP.message, message);
        if (Buffer.byteLength(jws) > this.limits.maxEnvelopeBytes)
          throw new MessageReleaseError(
            this.result("rejected", { reason: "bounds-exceeded", outbound: [] }),
          );
        compact = { format: "awp-jws-compact/0.1", jws };
      }
      if (!relayed && !pointers && !withdrawal && opts.intent?.purpose)
        this.setDomain(`_purpose:${conv.id}`, opts.intent.purpose, conv.id);
      let nextConversation = replyState;
      // A refusal of a superseded offer is a final answer without a transition
      // in the exchange that holds its successor.
      const settledRefusal =
        message.kind === "refuse" &&
        message.inReplyTo &&
        this.commitments02(conv.id) &&
        this.settlement(message.inReplyTo)?.refusalReason;
      if (
        !settledRefusal &&
        !opts.provisional &&
        !replyState &&
        (!opts.force || !isTerminal(conv.phase))
      ) {
        const next = transition(
          conv,
          {
            type: "message",
            direction: "out",
            message,
            at: message.createdAt,
            challengedRequest: opts.challengedRequest,
            refusedInbound: opts.refusedInbound,
            agreementByDigest: this.commitments02(conv.id),
            agreementDelivery: conv.operation
              ? this.handlers.get(operationKey(conv.operation))?.agreementDelivery
              : undefined,
          },
          this.limits,
        );
        if (!next.ok) {
          if (next.reason === "round-limit" && !opts.force) stopAtRoundLimit();
          if (!opts.force)
            throw new Error(`internal: outbound ${kind} violates state machine: ${next.detail}`);
        } else if (pointers || relayed || withdrawal) nextConversation = next.state;
        else this.saveConversation(next.state);
      }
      let wire: WireMessage;
      if (compact) {
        wire = compact;
      } else if (anonymousRequester) {
        if (!cfg.unsignedRequestKinds.includes(kind))
          throw new Error(`internal: anonymous requester cannot send ${kind}`);
        wire = {
          format: "awp-jsonld/0.1",
          jsonld: JSON.stringify(prepared.document),
          attachments: prepared.attachments,
        };
      } else {
        if (signing.status !== "selected") throw new Error("No selected message signature");
        const key = this.keysByAlg.get(signing.alg);
        if (!key) throw new Error(`no actor key for ${signing.alg}`);
        const signed = await signDocument(prepared.document, {
          suite,
          key,
          verificationMethod: "urn:awp:key:" + key.kid,
          created: message.createdAt,
          limits: nativeDocumentLimits(this.limits),
        });
        wire = {
          format: "awp-jsonld/0.1",
          jsonld: JSON.stringify(signed),
          attachments: prepared.attachments,
        };
      }
      if (isMessagePacket(wire)) {
        const read = await readAttachmentDocument(wire.jsonld, wire.attachments, {
          suite,
          limits: nativeDocumentLimits(this.limits),
        });
        if (!read.ok) throw new Error(`internal: signed document refused: ${read.detail}`);
        await rememberMessagePacket(wire, new MessageNode(read.root, read.dataset));
      }
      const rememberOffer = () => {
        if (kind === "propose")
          this.setDomain(offerKey, (body as JsonObject).terms as Json, conversationId);
      };
      if (!relayed) rememberOffer();
      const entry: OutboxEntry = {
        id: message.id,
        conversation: conversationId,
        kind,
        ...(conv.peer.actor ? { toActor: conv.peer.actor } : {}),
        wire,
        message: copyData(message),
        createdAt: message.createdAt,
        ...(release.authorities ? { authorities: release.authorities } : {}),
        ...(relayed
          ? { sources: bindings.flatMap(({ sources }) => sources.map(({ at, ...asked }) => asked)) }
          : {}),
        ...(opts.intent ? { intent: opts.intent } : {}),
        ...(this.mandate ? { mandate: mandateIdentity(this.mandate) } : {}),
        ...(opts.held
          ? {
              approval: actionDigest(opts.held.intent),
              approvedMessage: preparedDigest,
              ...(this.outboundRoots && { approvedIntent: copyData(opts.held.intent) }),
              ...(opts.authoredText
                ? {
                    heldRelease: {
                      intent: opts.held.intent,
                      ...(opts.held.rule
                        ? {
                            rule: opts.held.rule,
                            ruleText: opts.held.ruleText,
                            ruleDigest: opts.held.ruleDigest,
                          }
                        : {}),
                    },
                  }
                : {}),
            }
          : {}),
        ...(opts.conditions ? { conditions: opts.conditions } : {}),
      };
      const deliveryRecord = {
        id: message.id,
        kind,
        conversation: conversationId,
        digest: digestOf(message),
        at: message.createdAt,
        // Bind the approved scope to this exact release without adding a separate ledger event.
        ...(approvalBindingRecord ? { approvalBinding: approvalBindingRecord } : {}),
        // The payload-free authorisation basis of a protected disclosure (kind + reference).
        ...(opts.conditions ? { conditions: opts.conditions } : {}),
      };
      const recordDelivery = () => this.record({ type: "message-out", ...deliveryRecord });
      const recordWithdrawal = () => {
        if (withdrawal && message.kind === "refuse") {
          this.record({
            type: "offer-withdrawn",
            conversation: conv.id,
            offer: message.body.ref,
            termsDigest: message.body.termsDigest,
            by: "self",
            withdrawal: message.id,
            at: this.now(),
          });
        }
      };
      refuseRelease(stopRefusal());
      const mirroredRelease = !pointers && this.hasRecordMirror;
      staged = true;
      if (pointers || mirroredRelease) {
        const intended = this.record({ type: "message-release-intended", ...deliveryRecord });
        this.releasing.set(message.id, {
          kind: "release",
          conversation: conversationId,
          since: intended.at,
        });
      }
      if (pointers) {
        refuseRelease(bindingRefusal(await ensureRecord()));
      } else if (!mirroredRelease) recordDelivery();
      if (relayed) {
        // Mirror the write-ahead record before committing any release state or ledger entries.
        refuseRelease(bindingRefusal(await ensureRecord()));
      }
      if (pointers || relayed) refuseRelease(stopRefusal());
      // Evidence and the write-ahead record must succeed before the outbox can expose it.
      const budget = this.taskBudget(conversationId);
      const previousActions = [...budget.actions];
      const previousIdentifiers = this.state.knownIdentifiers[conversationId];
      undoReservation = () => {
        budget.actions = previousActions;
        if (previousIdentifiers === undefined) delete this.state.knownIdentifiers[conversationId];
        else this.state.knownIdentifiers[conversationId] = previousIdentifiers;
      };
      // Before the accountability verdict: no go or pass is recorded for a recipient that ended.
      refuseRelease(releaseRefusal(entry));
      if (!opts.provisional) this.countAction(conversationId);
      const sealed = this.outbound.seal(message, wire, {
        vocabulary,
        known,
        ...(opts.intent ? { intent: opts.intent } : {}),
        ...(opts.held ? { held: opts.held.intent } : {}),
        ...(releaseOperation ? { operation: releaseOperation } : {}),
      });
      const { announce } = sealed;
      payment = sealed.payment;
      if (relayed) {
        this.recordItemTransfer(message, conv, false);
        recordWithdrawal();
        // Signatures, reservations, transfers and withdrawals must reach the principal before carriage.
        let refusal = bindingRefusal(await ensureRecord());
        if (!refusal && mirroredRelease) {
          recordDelivery();
          // Require the principal's copy of the delivery row before exposing the packet.
          refusal = bindingRefusal(await ensureRecord());
        }
        await refuseStagedRelease(refusal ?? releaseRefusal(entry));
        rememberOffer();
      }
      if (pointers) {
        this.record({
          type: "message-release-sealed",
          ...deliveryRecord,
          wireDigest: digestOf(wire),
        });
      }
      if (!opts.provisional) this.gateMemory.rememberIdentifiers(message.conversation, message);
      if (opts.intent) {
        const standing = this.standingAccess(opts.intent);
        if (standing?.ok)
          for (const duty of standing.rule.duties)
            for (const recipient of duty.notify) {
              const id = digestOf({ use: message.id, rule: standing.rule.id, recipient });
              if (!this.state.notificationDuties[id]) {
                this.state.notificationDuties[id] = {
                  id,
                  rule: standing.rule.id,
                  use: message.id,
                  recipient,
                  due: new Date(Date.parse(this.now()) + 3600000).toISOString(),
                  status: "pending",
                };
                this.record({
                  type: "duty-created",
                  ...this.state.notificationDuties[id],
                  ...this.inConversation(conv.id),
                  at: this.now(),
                });
              }
            }
      }
      if (!opts.provisional && (isMessagePacket(wire) || wire.format === "awp-jws-compact/0.1"))
        this.state.recordMessages[message.id] = {
          direction: "out",
          conversation: message.conversation,
          digest: digestOf(message),
          jws: isMessagePacket(wire) ? encodeMessageProof(wire) : wire.jws,
          recordedAt: message.createdAt,
          envelopeDigest: digestBytes(isMessagePacket(wire) ? wire.jsonld : wire.jws),
        };
      if (!opts.provisional) this.retainedMessageViews.set(message.id, message);
      // Releases without relayed content mirror their staged records here.
      if (!relayed) {
        this.recordItemTransfer(message, conv, false);
        recordWithdrawal();
        // Mirror the staged records before exposing the message to carriage.
        if (!(await ensureRecord())) {
          // Nothing left: give back the action slot and any payment held for this release.
          const { failure, record } = stopRefusal() ?? {
            failure: { reason: "record-unavailable" },
          };
          try {
            // Restore the prior phase for a withdrawal or a held release that can retry.
            // Otherwise recovery settles an owed receipt against the phase it reached.
            const retryHeld = !!opts.held && this.commitments02(conv.id);
            abandonRelease(failure, {
              keepConversation: !withdrawal && !retryHeld,
              record,
              aborted: withdrawal || !!pointers || retryHeld,
            });
          } catch {
            // Report the mirror failure, not a ledger that also refuses the compensating row.
          }
          throw new MessageReleaseError(this.result("rejected", { ...failure, outbound: [] }));
        }
        if (this.outboundRoots) await this.outboundRoots.refresh();
        if (withdrawal) await refuseStagedRelease(releaseRefusal(entry));
      }
      if (pointers) refuseRelease(releaseRefusal(entry));
      if (pointers || relayed || withdrawal) {
        if (opts.intent?.purpose)
          this.setDomain(`_purpose:${conv.id}`, opts.intent.purpose, conv.id);
        if (nextConversation) this.saveConversation(nextConversation);
      }
      if (replyState) this.saveConversation(replyState);
      // Publish without yielding after the last binding recheck. The go is recorded there, once
      // nothing that can fail remains to be staged.
      return finish(entry, {
        ...(pointers || (mirroredRelease && !relayed) ? { recordDelivery } : {}),
        announce,
      });
    };
    // After a wait for the record the release starts again, so this attempt has no decision.
    const failureOf = (error: unknown): ReleaseFailure => ({
      reason: error instanceof RecordRecovered ? "record-unavailable" : this.failureReason(error),
    });
    const prepareRelease: typeof stageRelease = async (finish, pointers) => {
      try {
        return await stageRelease(finish, pointers);
      } catch (error) {
        // A release by reference is ended below, with its grants.
        if (staged && !pointers) {
          try {
            abandonRelease(failureOf(error));
          } catch {
            // Report the first failure. The state is restored, and only a row is missing.
          }
          if (relayed) await mirrorAbort();
        }
        throw error;
      }
    };

    if (!pod || kind !== "deliver" || !opts.intent || opts.intent.parameters.access === undefined)
      return prepareRelease(publish);

    const grants = copyData(this.outbound.accessGrants(opts.intent));
    let out: OutboundMessage;
    let published = false;
    try {
      if (
        !grants?.length ||
        message.kind !== "deliver" ||
        message.body.basis.kind !== "agreement" ||
        grants.some(
          ({ pointer }) =>
            message.kind !== "deliver" ||
            message.body.basis.kind !== "agreement" ||
            pointer.agreement !== message.body.basis.agreement ||
            pointer.reader.actor !== message.to?.actor ||
            pointer.reader.party !== message.to?.party ||
            Date.parse(pointer.validUntil) <= Date.parse(this.now()),
        )
      )
        throw new Error("The delivery does not match the authorized pod grants");
      const [entry, release] = await pod.grantAndRelease(
        grants,
        actionDigest(opts.intent),
        (event) => this.record({ ...event, ...this.inConversation(conv.id) }),
        (pointers) => prepareRelease((...prepared) => prepared, pointers),
        {
          prepare: (attempt) => {
            const id = attempt.grant.pointer.id;
            if (this.state.pendingPodGrants[id]) throw new Error("An earlier grant needs cleanup");
            // Rules are written one after another, so each needs a status that is still current.
            if (this.stopped) {
              this.outbound.stopWaitingRelease(message.id, conv.id);
              throw new MessageReleaseError(
                this.result("rejected", { reason: "stopped-by-principal", outbound: [] }),
              );
            }
            const unshown = status?.refusal(statusOf);
            if (unshown) {
              this.outbound.refuseQueuedRelease(message, this.outbound.statusRefusal(unshown));
              throw new MessageReleaseError(
                this.result("rejected", { reason: unshown.reason, outbound: [] }),
              );
            }
            this.state.pendingPodGrants[id] = attempt;
            this.persist(); // The rule and its cleanup are durable before the conditional PUT.
          },
          clear: (id) => {
            delete this.state.pendingPodGrants[id];
            this.persist();
          },
        },
      );
      for (const grant of grants)
        this.dutyExecutor().add({
          kind: "withdraw-access",
          grant,
          source: grant.pointer.agreement,
          items: [grant.pointer.item.id],
          due: grant.pointer.validUntil,
        });
      this.recordRateRefusals();
      try {
        out = publish(entry, release, grants);
      } finally {
        published = this.state.outbox[entry.id] === entry;
      }
    } catch (error) {
      if (published) throw error;
      const failure = failureOf(error);
      if (!abandoned) abandonRelease(failure);
      // Access that is already open is closed again. What fails now is tried again by `recover`.
      await this.reconcilePodGrants().catch(() => undefined);
      if (error instanceof RecordRecovered || error instanceof MessageReleaseError) throw error;
      throw new MessageReleaseError(
        this.result("rejected", { ...failure, conversation: conv.id, outbound: [] }),
      );
    }
    this.persist();
    return out;
  }

  /** A combined yes binds the unchanged action digest and the purpose under
   * which its document actually leaves. The two can differ in usage-control 0.2. */
  private approvedReplyPurpose(intent: ActionIntent) {
    const ref = intent.parameters.inReplyTo;
    if (typeof ref === "string" && this.replyPurpose02(intent.conversation))
      return this.purposeOf(intent.conversation, ref) ?? intent.purpose;
    return intent.purpose;
  }

  private replyPurpose02(id: Iri) {
    const configuration = this.state.conversations[id]?.configuration;
    return !!configuration && this.usageControl(configuration)?.version === "0.2";
  }

  private replyRequestPurpose(conversation: Iri, request: Iri) {
    const recorded = this.state.recordMessages[request];
    if (recorded?.conversation === conversation && recorded.direction === "in")
      return (
        recorded.requestPurpose ?? declaredPurpose(this.retainedMessageViews.get(request)?.body)
      );
  }

  private purposeOf(id: Iri, replyTo?: Iri): Iri | undefined {
    const conv = this.state.conversations[id];
    const agreement = conv?.agreement ? this.state.agreements[conv.agreement] : undefined;
    if (replyTo && this.replyPurpose02(id)) {
      const purpose = this.replyRequestPurpose(id, replyTo);
      if (purpose) return purpose;
      return agreement && this.currentAgreement(agreement.id, id)?.status === "in-effect"
        ? declaredPurpose(agreement.terms)
        : undefined;
    }
    const plan = this.getDomain(`_start:${id}`) as unknown as StartPlan | undefined;
    const purpose =
      agreement?.terms.purpose ??
      plan?.purpose ??
      plan?.terms?.purpose ??
      this.getDomain(`_purpose:${id}`);
    return typeof purpose === "string" ? purpose : undefined;
  }

  /** The operation a conversation is about (the start plan's, before the first proposal). */
  private operationOf(conv: ConversationState): Iri | undefined {
    if (conv.operation) return conv.operation.id;
    const plan = this.getDomain(`_start:${conv.id}`) as unknown as StartPlan | undefined;
    return plan?.operation.id;
  }

  private outboundFromEntry(
    entry: OutboxEntry,
    message?: AnyMessage,
    endpoints?: readonly string[],
  ): OutboundMessage {
    let msg = message ?? peekWire(entry.wire) ?? entry.message;
    if (!msg && isMessagePacket(entry.wire)) throw new Error("Missing retained document rendering");
    if (!msg) {
      const text =
        entry.wire.format === "awp-unsigned-json/0.1"
          ? entry.wire.payload
          : Buffer.from(
              (entry.wire as { jws: string }).jws.split(".")[1] ?? "",
              "base64url",
            ).toString("utf8");
      msg = decodeAdapterJson(text) as AnyMessage;
    }
    return {
      id: entry.id,
      conversation: entry.conversation,
      kind: entry.kind as MessageKind,
      ...(entry.toActor ? { toActor: entry.toActor } : {}),
      endpoints: endpoints
        ? [...new Set(endpoints)]
        : entry.toActor && !entry.namedApproval
          ? this.trust.actorEndpoints(entry.toActor, this.now())
          : [],
      wire: entry.wire,
      message: copyData(msg!),
    };
  }

  private async replyClose(
    conv: ConversationState,
    msg: AnyMessage,
    kind: "refuse" | "unsupported" | "indeterminate",
    reason: ReasonCode,
    detail?: string,
  ) {
    this.admission?.refuse(reason, detail);
    this.record({
      type: "refusal",
      conversation: conv.id,
      kind,
      reason,
      ...(detail ? { detail } : {}),
      ref: msg.id,
      at: this.now(),
    });
    const body = { ref: msg.id, reason: contextReasonOf(reason) };
    const local = { reason, ...(detail ? { detail } : {}) };
    if (kind === "refuse" && msg.kind === "accept" && this.ownOffer(msg)) {
      const { outbound } = await this.settleOffer(msg, reason);
      return { disposition: "accepted" as const, outbound, ...local };
    }
    const current = this.mustConversation(conv.id);
    const provisional = kind === "indeterminate" && msg.kind === "accept" && this.ownOffer(msg);
    if (isTerminal(current.phase) && !provisional)
      return { disposition: "accepted" as const, outbound: [], ...local };
    if (
      !provisional &&
      (current.phase === "open" || current.phase === "discovering") &&
      current !== conv
    ) {
      const out = await this.emit(conv.id, kind, body, {
        inReplyTo: msg.id,
        force: true,
        configuration: conv.configuration,
        refusedInbound: msg.id,
      });
      if (!isTerminal(this.mustConversation(conv.id).phase))
        this.closeLocally(conv.id, kind === "refuse" ? "refused" : kind, reason);
      return { disposition: "accepted" as const, outbound: [out], ...local };
    }
    if (!provisional && (current.phase === "open" || current.phase === "discovering")) {
      this.closeLocally(current.id, kind === "refuse" ? "refused" : kind, reason);
      return { disposition: "accepted" as const, outbound: [], ...local };
    }
    // Diagnostic prose stays local. A registry code is enough for a peer to act on.
    const out = await this.emit(conv.id, kind, body, {
      inReplyTo: msg.id,
      configuration: conv.configuration,
      refusedInbound: msg.id,
      ...(provisional && { provisional: true, force: true }),
    });
    return { disposition: "accepted" as const, outbound: [out], ...local };
  }

  /** A challenge answers a candidate that never entered the conversation. */
  private async replyChallenge(
    candidate: ConversationState,
    msg: AnyMessage,
    question: {
      reason: ReasonCode;
      detail: string;
      approval?: { approval: Iri; label: string };
      claim?: string;
      incomplete?: string;
    },
  ) {
    const target = challengeTarget(candidate, msg);
    const provisional = !target && msg.kind === "accept" && this.ownOffer(msg);
    if (!target && !provisional) throw new Error("Missing challenge target");
    const conversation = candidate.id;
    const purpose =
      msg.kind === "invoke"
        ? (this.purposeOf(conversation) ?? msg.body.purpose)
        : this.purposeOf(conversation, msg.kind === "deliver" ? msg.body.ref : undefined);
    const challengedRequest: ChallengedRequest | undefined = target && {
      ...target,
      ...(purpose && { purpose }),
      expected: challengeState(this.mustConversation(conversation)),
    };
    const { approval, claim, incomplete, reason } = question;
    const detail = approval ? `needs ${approval.label}` : question.detail;
    const explanation = claim === undefined ? detail : incomplete;
    const needs = {
      ...(approval ?? { claim: claim ?? detail }),
      id: this.newId(),
      nonce: this.newId(),
      expiresAt: new Date(this.clock().getTime() + 5 * 60_000).toISOString(),
    };
    if (approval)
      this.record({
        type: "challenge",
        conversation,
        reason,
        approval: approval.approval,
        ref: msg.id,
        at: this.now(),
      });
    const out = await this.emit(
      conversation,
      "challenge",
      { ref: msg.id, reason, ...(explanation && { detail: explanation }), needs },
      {
        inReplyTo: msg.id,
        challengedRequest,
        ...(provisional && {
          provisional: true,
          force: true,
          configuration: candidate.configuration,
        }),
        ...(incomplete && { gateText: incomplete }),
      },
    );
    return { disposition: "accepted" as const, outbound: [out], reason, detail };
  }

  private closeLocally(
    id: Iri,
    phase: "refused" | "unsupported" | "indeterminate" | "failed",
    reason: string,
  ): void {
    const conv = this.mustConversation(id);
    this.saveConversation({ ...conv, phase, closedReason: reason, updatedAt: this.now() });
    this.record({ type: "closed-locally", conversation: conv.id, phase, reason, at: this.now() });
  }

  // ---------------------------------------------------------------- helpers

  private usableCarriedEvidence(items: readonly EvidenceItem[]): readonly EvidenceItem[] {
    const admission = this.admission;
    return admission ? items.filter((item) => admission.allowsEvidence(item)) : items;
  }

  private handlerFact(id: string, digest: string, purpose?: Iri): boolean {
    const fact = this.gateMemory.facts.get(id);
    if (!fact || fact.digest !== digest) return false;
    if (!this.inbound.roots) return true;
    return this.inbound.assessFactUse(fact, { purpose, at: this.now() }).usable;
  }

  private claimId(claim: ReturnType<typeof unverifiedEvidenceClaim>, digest: string): string {
    return String(claim.id ?? digest);
  }

  private coreEvidence(items: readonly EvidenceItem[]): EvidenceItem[] {
    return this.usableCarriedEvidence(items).filter((item) => {
      if (this.options.gates?.accessPod && isAccessPointer(item)) return false;
      if (!isClaimEvidence(item)) return true;
      try {
        const claim = unverifiedEvidenceClaim(item);
        const digest = digestOf(claim);
        return this.handlerFact(this.claimId(claim, digest), digest, this.admission?.purpose);
      } catch {
        return false;
      }
    });
  }

  /**
   * What the gate tells a handler about evidence it did not admit: whether the signature
   * verified, the labels of a statement whose signature did, and the gate's reason. The
   * claim's value is never included.
   */
  private async refusedEvidence(
    conversation: Iri,
    items: readonly EvidenceItem[],
  ): Promise<RefusedEvidence[]> {
    const kept = new Set(this.coreEvidence(items));
    const out: RefusedEvidence[] = [];
    for (const item of items) {
      if (kept.has(item) || !isClaimEvidence(item)) continue;
      let protectedObject: string;
      let valid: boolean;
      if (item.format === "selective-disclosure+jws") {
        const check = await verifySelectivePresentation(
          item,
          this.trust,
          this.now(),
          this.identity.actor,
        );
        protectedObject = check.verification.protectedObject;
        valid = check.verification.outcome === "valid";
      } else {
        const v = await verifyCompact(item.value, {
          resolve: this.inbound.roots
            ? (this.admission?.issuerMethod(item.value) ?? (() => undefined))
            : this.trust.resolver(
                "issuer",
                undefined,
                this.trust.receiptTime(digestBytes(item.value), this.now()),
              ),
          typ: TYP.statement,
          allowedAlgs: ["EdDSA", "ES256"],
          limits: this.limits,
        });
        protectedObject = v.digest;
        valid = v.outcome === "valid";
      }
      let claim: JsonObject | undefined;
      try {
        claim = valid ? unverifiedEvidenceClaim(item) : undefined;
      } catch {
        claim = undefined;
      }
      if (!claim) {
        out.push({ integrity: "invalid", protectedObject, reason: "evidence-invalid" });
        continue;
      }
      const reason =
        this.gateMemory.refusals[`statement:${String(claim.id ?? digestOf(claim))}`] ??
        "evidence-invalid";
      out.push({
        integrity: "valid",
        protectedObject,
        reason,
        ...(typeof claim.id === "string" ? { id: claim.id as Iri } : {}),
        ...(typeof claim.claimType === "string" ? { claimType: claim.claimType } : {}),
        ...(typeof claim.issuer === "string" ? { issuer: claim.issuer as Iri } : {}),
        ...(reason === "source-not-authoritative" || reason === "source-unknown"
          ? { sourceAuthority: "not-accepted" as const }
          : {}),
      });
    }
    // The summaries are gate output: a receipt may carry their labels back to the sender.
    this.gateMemory.rememberIdentifiers(conversation, out as unknown as Json);
    return out;
  }

  private context(
    conv: ConversationState,
    message?: AnyMessage,
    representation?: RepresentationAssessment,
  ): HandlerContext {
    // Every call of a handler starts here.
    this.assertOpen();
    // Preserve the existing state-store key independently of the tool identifier encoding.
    this.selectConversation(conv.id);
    const opKey = conv.operation ? `${conv.operation.id}@${conv.operation.version}` : "_";
    return {
      self: this.identity,
      peer: conv.peer,
      conversation: conv,
      now: this.now(),
      ...(message
        ? { message: { ...message, evidence: this.coreEvidence(message.evidence ?? []) } }
        : {}),
      ...(message && this.kidOf(message) ? { signerKid: this.kidOf(message) as string } : {}),
      ...(representation ? { representation } : {}),
      trust: this.trust,
      mintIdentifier: () => this.newId(),
      admittedStatement: (id, digest) => this.handlerFact(id, digest, this.admission?.purpose),
      ...(this.options.gates?.accessPod
        ? {
            referenceResource: (id: string, agreedDays: number) => {
              const pod = this.options.gates!.accessPod!;
              const stored = pod.actor === this.identity.actor ? pod.stored(id) : undefined;
              return (
                stored && {
                  resource:
                    this.options.gates?.referenceResource?.(stored.resource) ?? stored.resource,
                  retentionDays: this.outbound.referenceRetentionDays(agreedDays),
                }
              );
            },
            pendingReferences: Object.keys(this.state.domain)
              .filter((key) => key.startsWith("_reference:"))
              .map(
                (key) =>
                  this.getDomain(key) as unknown as {
                    pointer: AccessPointer;
                    conversation: string;
                  },
              )
              .filter((entry) => entry.conversation === conv.id)
              .map((entry) => entry.pointer),
          }
        : {}),
      refusedEvidence: () => this.refusedEvidence(conv.id, message?.evidence ?? []),
      evaluateRule: (rule, subject, purpose) => {
        const result = evaluateRule({
          configuration: activeConfiguration(this.options.gates),
          rules: this.options.gates?.rules ?? [],
          rule,
          memory: this.gateMemory,
          task: this.options.gates?.taskId ?? conv.id,
          subject,
          purpose,
          deriver: this.identity.actor,
          at: this.now(),
          reliance: this.options.gates?.reliance,
          sources: this.options.gates?.sourceAliases,
          ...(this.inbound.roots && {
            canRead: (item: ContextItem) => this.handlerFact(item.id, item.digest, purpose),
          }),
        });
        this.record({
          type: "rule-evaluation",
          rule,
          ...this.inConversation(conv.id),
          subject,
          purpose,
          result: result.ok
            ? {
                ok: true,
                statement: result.statement,
                inputs: result.inputs.map((i) => ({ id: i.id, digest: i.digest })),
              }
            : result,
          at: this.now(),
        });
        return result;
      },
      identifierFor: (value) => this.registerIdentifier(derivedUrn("domain-item", value)),
      assessRepresentation: (jws, expect) => {
        if (this.inbound.roots)
          throw new RejectError(
            "unsupported-configuration",
            "Trust roots representation checks are unavailable.",
          );
        return this.inbound.assessRepresentation(jws, expect);
      },
      getState: <T extends Json>(key: string) => {
        const value = this.getDomain(`${opKey}:${key}`);
        if (value !== undefined)
          this.gateMemory.enter(this.options.gates?.taskId ?? conv.id, {
            id: derivedUrn("memory", { operation: opKey, key, digest: digestOf(value) }),
            kind: "memory",
            identifiers: identifiersIn(value),
            digest: digestOf(value),
            label: `Memory entry ${key}`,
            claimType: `memory:${key}`,
            source: this.identity.actor,
            subject: this.identity.party ?? "unknown",
          });
        return copyData(value) as T | undefined;
      },
      setState: (key: string, value: Json, owner?: Iri | null) =>
        this.setDomain(`${opKey}:${key}`, value, owner === null ? undefined : (owner ?? conv.id)),
      record: (r) => {
        if (r.type === "implementation-statement")
          throw new RejectError("unsupported-operation", "the implementation record is gate-owned");
        const named = this.inConversation(conv.id);
        // Under a record policy these decide how long other entries are kept.
        if (named.conversation && isGateOwned(r.type))
          throw new RejectError("unsupported-operation", `a ${r.type} entry is gate-owned`);
        this.record({ ...r, ...named, producer: "core" });
      },
      verify: async (jws, o) => {
        const roots = this.inbound.roots;
        const resolve =
          roots &&
          o.typ === TYP.statement &&
          o.role === "issuer" &&
          this.admission?.subject === message?.id
            ? this.admission?.issuerMethod(jws)
            : undefined;
        if (roots && !resolve)
          throw new RejectError(
            "unsupported-configuration",
            "Only the admitted issuer's statement can be checked.",
          );
        const selective =
          this.options.gates?.selectiveAnnual &&
          o.typ === TYP.statement &&
          o.role === "issuer" &&
          jws.startsWith("{")
            ? await verifySelectivePresentation(
                { role: "credential", format: "selective-disclosure+jws", value: jws },
                this.trust,
                this.now(),
                this.identity.actor,
              )
            : undefined;
        const projected = selective?.payload ? o.schema.safeParse(selective.payload) : undefined;
        const check = selective
          ? { ...selective, payload: projected?.success ? projected.data : undefined }
          : await verifyStatement(jws, {
              ...(resolve && { resolve }),
              trust: this.trust,
              typ: o.typ,
              role: o.role,
              schema: o.schema,
              limits: this.limits,
              verifier: this.identity.actor,
              at: this.now(),
            });
        this.record({ ...check.verification, ...this.inConversation(conv.id) });
        this.gateMemory.rememberIdentifiers(conv.id, check.verification);
        if (check.payload) this.gateMemory.rememberIdentifiers(conv.id, check.payload);
        return check;
      },
      assessSource: (input) => {
        const query = { evaluator: this.identity.actor, at: this.now(), ...input };
        if (this.inbound.roots) {
          if (!this.admission || this.admission.subject !== message?.id)
            throw new RejectError("unsupported-configuration", "No current trust roots admission.");
          const assessment = this.admission.assessRootSource(query);
          this.record(assessment);
          return assessment;
        }
        const { assessment, resolution } = assessSourceAuthority(
          query,
          this.trust,
          this.options.gates?.resolver,
        );
        this.record({ ...assessment, ...this.inConversation(conv.id) });
        this.admission?.sourceAssessed(
          assessment,
          resolution && resolutionTrace(resolution, this.options.gates ?? {}),
        );
        return assessment;
      },
    };
  }

  /** Mint outside a handler without giving the caller a way to choose identifier words. */
  mintIdentifier(): Promise<Iri> {
    return this.exclusive(async () => {
      const id = this.newId();
      this.persist();
      return id;
    });
  }

  private registerIdentifier(id: Iri): Iri {
    this.gateMemory.rememberIdentifiers("*", [id]);
    return id;
  }

  private selfRef() {
    return {
      actor: this.identity.actor,
      ...(this.identity.party ? { onBehalfOf: this.identity.party } : {}),
      ...(this.identity.operator ? { operator: this.identity.operator } : {}),
    };
  }

  private messageNode(message: AnyMessage) {
    return MessageNode.toNode(
      message,
      undefined,
      undefined,
      this.commitmentsVersion02(message.configuration),
    );
  }

  private commitments02(conversation: string) {
    return this.commitmentsVersion02(this.state.conversations[conversation]?.configuration);
  }

  private commitmentsVersion02(wireId?: string) {
    return selectsCommitments02(activeConfiguration(this.options.gates, wireId));
  }

  private hasCommitments02() {
    return this.options.accepted.some((id) => this.commitmentsVersion02(id));
  }

  private agreementRefusal(
    name: string,
    conversation: string,
    configuration = this.state.conversations[conversation]?.configuration,
  ) {
    if (!this.commitmentsVersion02(configuration)) return;
    const status = this.currentAgreement(name, conversation)?.status;
    if (status === "in-effect") return;
    const reason =
      status === "pending"
        ? "pending-agreement"
        : status === "expired"
          ? "expired"
          : "no-agreement";
    return { reason, detail: `Agreement ${name} is ${status ?? "unknown"}.` } as const;
  }

  /** Whether an acceptance under version 0.2 no longer waits for its final answer. */
  private answeredAcceptance(message: AnyMessage) {
    return (
      message.kind === "accept" &&
      this.commitmentsVersion02(message.configuration) &&
      !this.repeatedCommitment(message)
    );
  }

  private repeatedCommitment(message: AnyMessage) {
    if (!this.commitmentsVersion02(message.configuration)) return false;
    if (message.kind === "receipt" || message.kind === "refuse")
      return (
        this.settlement(message.inReplyTo ?? "")?.answer === message.id ||
        (message.kind === "receipt" && !!this.acceptanceAnswer(message))
      );
    if (message.kind !== "accept") return false;
    const conv = this.state.conversations[message.conversation];
    const agreement = this.state.agreements[message.body.agreement];
    return (
      agreement?.acceptance === message.id &&
      this.agreementLive(agreement.id, message.conversation) &&
      // A pending agreement holds back its steps also after its own end, but nothing repeats it.
      !this.recordedAgreements().pastEnd(agreement.id, message.conversation) &&
      conv?.agreement === agreement.id &&
      conv.peerAcknowledgedAgreement !== agreement.id &&
      this.state.recordMessages[message.id]?.digest === digestOf(message)
    );
  }

  private messageAgreementRefusal(
    message: AnyMessage,
  ): { reason: "pending-agreement" | ReasonCode; detail: string } | undefined {
    const conv = this.state.conversations[message.conversation];
    if (!(conv ? this.commitments02(conv.id) : this.commitmentsVersion02(message.configuration)))
      return;
    if (message.kind === "propose" && this.state.outbox[message.id]) {
      const reason = this.changeRefusal(
        message.conversation,
        message.body.terms,
        message.to?.party,
        "propose",
      );
      if (reason) return { reason, detail: "The proposed change can no longer be made." };
    }
    if (message.kind === "accept") {
      if (this.state.outbox[message.id]) {
        if (this.repeatedCommitment(message)) return;
        if (this.recordedAgreements().pastEnd(message.body.agreement, message.conversation))
          return { reason: "no-agreement", detail: "The agreement has ended by its own terms." };
        return this.agreementRefusal(
          message.body.agreement,
          message.conversation,
          message.configuration,
        );
      }
      const terms = this.acceptanceTerms(message.body, message.id);
      if (!terms) return { reason: "no-agreement", detail: "The offer can no longer be accepted." };
      const reason = this.acceptanceRefusal(
        message.conversation,
        message.body.proposal,
        terms,
        conv?.peer.party,
      );
      return reason ? { reason, detail: "The offer can no longer be accepted." } : undefined;
    }
    if (message.kind === "receipt" && this.acceptanceAnswer(message)) return;
    if (message.kind === "invoke" || message.kind === "deliver") {
      if (
        message.body.basis.kind === "agreement" &&
        (!conv?.agreement || message.body.basis.agreement !== conv.agreementDigest)
      )
        return { reason: "no-agreement", detail: "The message must name the agreed terms." };
      if (conv?.agreement) {
        const blocked = this.agreementRefusal(conv.agreement, conv.id);
        if (blocked) return blocked;
        const purpose = declaredPurpose(message.body);
        const agreed = this.state.agreements[conv.agreement]?.terms.purpose;
        const configuration = activeConfiguration(this.options.gates, conv.configuration);
        if (
          purpose !== undefined &&
          configuration &&
          !agreementAllowsPurpose(configuration, purpose, agreed)
        )
          return {
            reason: "purpose-not-permitted",
            detail: "The purpose is outside the agreed terms.",
          };
        return;
      }
    }
    if (message.kind === "receipt" && conv?.agreement && message.body.ref !== conv.agreementDigest)
      return { reason: "no-agreement", detail: "The receipt must name the agreed terms." };
    if (conv?.agreement && ["receipt", "challenge"].includes(message.kind))
      return this.agreementRefusal(conv.agreement, conv.id);
  }

  private waitForAgreement(
    message: AnyMessage,
    opts: Parameters<AgentRuntime["releaseMessage"]>[3],
  ) {
    const key = `_agreementWait:${message.id}`;
    if (this.state.domain[key]) return;
    const held = opts.held && { ...opts.held, refusal: undefined };
    this.setDomain(
      key,
      copyData({
        message,
        intent: opts.intent,
        challengedRequest: opts.challengedRequest,
        conditions: opts.conditions,
        approved: opts.approved,
        compactJws: opts.compactJws,
        replyDigest: opts.replyDigest,
        document: opts.resumePacket,
        after: opts.after,
        acceptorPlan: opts.acceptorPlan,
        opens: opts.opens,
        force: opts.force,
        yesNeeded: opts.yesNeeded,
        ...(held && { held }),
      } satisfies WaitingStep) as unknown as Json,
      message.conversation,
    );
    this.finishPublishingStep(message.conversation);
  }

  private async resumeAgreementSteps(
    run: PlanRun = { outbound: [] },
    only?: ReadonlySet<Iri>,
  ): Promise<PlanRun> {
    for (const key of Object.keys(this.state.domain)) {
      if (!key.startsWith("_agreementWait:")) continue;
      const step = this.getDomain(key) as unknown as WaitingStep;
      const { message, held, document, ...options } = step;
      if (only && !only.has(message.id)) continue;
      // A stop holds back every step, but one that expired meanwhile ends all the same.
      if (this.stopped && !(only && !instantBefore(this.now(), message.expiresAt))) continue;
      const { conversation } = message;
      this.publishingStep = { key, conversation, after: step.after, run };
      const refuse = (reason: string) => {
        if (step.opens) this.closeStoppedOpening(conversation, reason);
        this.finishPublishingStep(conversation);
      };
      try {
        const conv = this.selectConversation(conversation);
        if (!conv || isTerminal(conv.phase)) {
          this.recordAcceptanceFailure(message.id, conversation, "conversation-closed");
          delete this.state.domain[key];
          this.persist();
          continue;
        }
        const at = this.now();
        const expired = !instantBefore(at, messageDeadline(message));
        const refusal = expired
          ? { reason: "expired", detail: "The waiting step expired before settlement." }
          : this.messageAgreementRefusal(message);
        if (refusal?.reason === "pending-agreement") continue;
        if (refusal) {
          this.outbound.refuseQueuedRelease(message, refusal);
          refuse(refusal.reason);
        } else {
          const check = async () => {
            if (held) return this.heldReleaseRefusal(step, message, held);
            if (options.intent) await this.statusAnswers?.readAction(options.intent, conversation);
            return this.actionRefusal({ ...options, evidence: message.evidence });
          };
          const failure = await check();
          if (failure) {
            if (!this.passingPlanFailure(failure.reason)) refuse(failure.reason);
          } else {
            run.outbound.push(
              await this.emit(conversation, message.kind, message.body, {
                ...options,
                resume: message,
                ...(document ? { resumePacket: document } : {}),
                ...(held ? { held: { ...held, refusal: check } } : {}),
                ...(options.replyDigest ? { authoredText: true } : {}),
              }),
            );
          }
        }
      } catch (error) {
        if (error === this.lostWrite || error instanceof RecordRecovered) throw error;
        const reason = error instanceof RejectError ? error.reason : this.failureReason(error);
        if (
          !(
            error instanceof MessageReleaseError && error.result.disposition === "pending-agreement"
          ) &&
          !this.passingPlanFailure(reason)
        )
          refuse(reason);
        if (!(error instanceof MessageReleaseError || error instanceof RejectError))
          this.recordAcceptanceFailure(message.id, conversation, reason);
      } finally {
        this.publishingStep = undefined;
      }
      this.persist();
    }
    for (const key of Object.keys(this.state.domain)) {
      // A released message that expired before a binding took it. What an earlier attempt left
      // uncertain stays on its record.
      if (!key.startsWith("_agreementDue:")) continue;
      const id = key.slice("_agreementDue:".length);
      const entry = this.state.outbox[id];
      if (!entry || this.inFlight.has(id) || (only && !only.has(id))) continue;
      const { message } = this.outboundFromEntry(entry);
      if (instantBefore(this.now(), message.expiresAt)) continue;
      this.outbound.refuseQueuedRelease(message, {
        reason: "expired",
        detail: `message expired at ${message.expiresAt}`,
      });
      delete this.state.domain[key];
      this.persist();
    }
    for (const key of Object.keys(this.state.domain)) {
      if (!key.startsWith("_agreementAfter:") || this.stopped) continue;
      if (only && !only.has(key.slice("_agreementAfter:".length))) continue;
      const { plan, agreement } = this.getDomain(key) as unknown as AgreementContinuation;
      await this.runSavedPlan(key, plan, agreement, agreement.conversation, run);
    }
    return run;
  }

  private recordedAgreements() {
    if (!this.ledgerAuditTrusted) return new RecordedAgreements(this.auditEntries(), this.now());
    this.agreementFold = this.agreementFold.read(this.ledger, this.now());
    return this.agreementFold;
  }

  private currentAgreement(name: string, conversation: string) {
    return this.recordedAgreements().state(name, conversation);
  }

  private agreementsBetween(digest: string, party: string) {
    const localParty = this.identity.party;
    if (!localParty) return [];
    return this.recordedAgreements()
      .between(digest, localParty, party)
      .filter(
        (a) =>
          a.version === "0.2" || (a.version === undefined && this.commitments02(a.conversation)),
      );
  }

  private changeRefusal(
    conversation: string,
    terms: { replaces?: unknown; nothingFurtherDue?: unknown },
    party: string | undefined,
    kind: "propose" | "receive" | "accept",
    configuration = this.state.conversations[conversation]?.configuration,
  ): ReasonCode | undefined {
    if (!this.commitmentsVersion02(configuration)) return;
    if (
      party &&
      this.agreementsBetween(digestOf(terms), party).some(
        ({ state }) => state.status === "in-effect" || state.status === "pending",
      )
    )
      return "protocol-violation";
    const { replaces, nothingFurtherDue } = terms;
    if (replaces === undefined && nothingFurtherDue === undefined) return;
    if (
      !Array.isArray(replaces) ||
      !replaces.length ||
      new Set(replaces).size !== replaces.length ||
      replaces.some(
        (digest) => typeof digest !== "string" || !/^sha-256:[0-9a-f]{64}$/.test(digest),
      ) ||
      (nothingFurtherDue !== undefined && nothingFurtherDue !== true)
    )
      return "invalid-terms";
    const missing = kind === "accept" ? "no-agreement" : "protocol-violation";
    if (!this.identity.party || !party) return missing;
    for (const digest of replaces) {
      let found =
        kind !== "propose" &&
        replaces.some((next) =>
          this.agreementsBetween(next, party).some(
            (a) =>
              a.state.status === "in-effect" &&
              Array.isArray(a.replaces) &&
              a.replaces.includes(digest),
          ),
        );
      for (const { state } of this.agreementsBetween(digest, party)) {
        if (state.status !== "in-effect" && state.status !== "pending") continue;
        found = true;
        if (state.status === "pending" && kind === "accept") {
          // Only a proposal naming both sides of the outstanding change can supersede it.
          const next = replaces
            .flatMap((d) => this.agreementsBetween(d, party))
            .find(
              (a) =>
                a.acceptance &&
                a.state.status === "pending" &&
                a.state.acceptDigest === state.acceptDigest,
            );
          if (
            !next ||
            !Array.isArray(next.replaces) ||
            !next.replaces.every((d) => replaces.includes(d))
          )
            return "no-agreement";
        }
      }
      if (!found) return missing;
    }
  }

  /** The named agreement can supply the signed terms after deletion of the offer entry. */
  private acceptanceTerms(
    { proposal, agreement, termsDigest }: Message<"accept">["body"],
    acceptance?: Iri,
  ) {
    const offered = this.getDomain(`_offer:${proposal}`) as JsonObject | undefined;
    if (offered !== undefined) return digestOf(offered) === termsDigest ? offered : undefined;
    const formed = this.state.agreements[agreement];
    if (
      acceptance &&
      formed?.offer === proposal &&
      formed.acceptance === acceptance &&
      formed.termsDigest === termsDigest &&
      formed.terms &&
      digestOf(formed.terms) === termsDigest
    )
      return formed.terms;
  }

  private acceptanceRefusal(
    conversation: string,
    offer: string,
    terms: { validUntil?: unknown; replaces?: unknown; nothingFurtherDue?: unknown },
    party?: string,
  ) {
    if (!this.commitments02(conversation)) return;
    return this.offerLapsed(offer, terms)
      ? "expired"
      : this.changeRefusal(conversation, terms, party, "accept");
  }

  /** A sent acceptance and its crossing marker share the outbox checkpoint. */
  private formAcceptedOffer(conv: ConversationState, accept: Message<"accept">) {
    const { proposal, agreement: id, termsDigest, selection } = accept.body;
    const terms = this.acceptanceTerms(accept.body, accept.id);
    if (!conv.operation || !terms) throw new Error("Missing accepted offer");
    // The admitted offer says for whom the peer made it, whatever we knew when we opened.
    const offered = this.admittedOffer(conv.id, proposal);
    const party = offered ? offered.party : conv.peer.party;
    const agreement: Agreement = {
      type: "agreement",
      id,
      conversation: conv.id,
      operation: conv.operation,
      offer: proposal,
      acceptance: accept.id,
      termsDigest,
      terms,
      ...(selection ? { selection } : {}),
      offeror: {
        ...(conv.peer.actor ? { actor: conv.peer.actor } : {}),
        ...(party ? { onBehalfOf: party } : {}),
      },
      acceptor: this.selfRef(),
      formedAt: this.now(),
    };
    this.formAgreement(agreement, accept, true);
    return agreement;
  }

  private formAgreement(agreement: Agreement, accept: Message<"accept">, offeree: boolean) {
    this.state.agreements[agreement.id] = offeree
      ? { ...agreement, crossingEligible: true }
      : agreement;
    const handler = this.handlers.get(operationKey(agreement.operation));
    const expiresAt =
      this.commitments02(agreement.conversation) &&
      !agreement.terms.nothingFurtherDue &&
      handler?.agreementEnd
        ? handler.agreementEnd(NamedValuesNode.from(agreement.terms, agreement.id))
        : undefined;
    this.record({
      ...agreement,
      ...(this.commitments02(agreement.conversation) && { commitmentsVersion: "0.2" }),
      ...(expiresAt ? { expiresAt } : {}),
    });
    if (this.commitments02(agreement.conversation) && agreement.terms.replaces) {
      this.recordChange(agreement, digestOf(accept), offeree ? undefined : agreement.formedAt);
      if (offeree || agreement.terms.nothingFurtherDue) return;
    }
    this.installAgreementDuties(agreement);
  }

  /** The peer's last admitted offer, when it is this one. */
  private admittedOffer(conversation: Iri, offer: Iri) {
    const saved = this.getDomain(`_offerParty:${conversation}`) as
      | { offer: Iri; party?: Iri }
      | undefined;
    return saved?.offer === offer ? saved : undefined;
  }

  /** The parties tell the sides apart only when one actor is on both. */
  private offeredByUs({ offeror, acceptor }: Agreement): boolean {
    if (offeror.actor !== acceptor.actor) return offeror.actor === this.identity.actor;
    // We can be reopened with no configured party, so the saved one counts.
    const saved = this.getDomain(PRINCIPAL_KEY) as { party?: unknown } | undefined;
    return offeror.onBehalfOf === (this.identity.party ?? saved?.party);
  }

  /** Each sender numbers its own messages, so the peer's new offer can have the ID of ours. */
  private isPeersAgreedOffer(agreement: Agreement, offer: Iri): boolean {
    return offer === agreement.offer && !this.offeredByUs(agreement);
  }

  private agreementPeerParty(agreement: Agreement) {
    return (this.offeredByUs(agreement) ? agreement.acceptor : agreement.offeror).onBehalfOf;
  }

  private recordChange(agreement: Agreement, acceptDigest: string, effectiveAt?: string) {
    const party = this.agreementPeerParty(agreement);
    const settling = effectiveAt && agreement.acceptor.actor === this.identity.actor;
    const row = this.record({
      type: effectiveAt ? "agreement-settled" : "agreement-pending",
      ...(!settling && {
        replacedConversations: (agreement.terms.replaces as string[]).flatMap((d) =>
          this.agreementsBetween(d, party!).map((a) => a.conversation),
        ),
      }),
      agreement: agreement.id,
      conversation: agreement.conversation,
      acceptDigest,
      replaces: agreement.terms.replaces,
      ...(agreement.terms.nothingFurtherDue ? { nothingFurtherDue: true } : {}),
      ...(effectiveAt ? { effectiveAt } : {}),
    });
    if (!effectiveAt)
      this.options.gates?.sink?.emit({
        part: "record",
        kind: "record",
        ...this.linkedRecord(row),
        caption: "The change is pending. Both agreements wait for the offeror’s receipt.",
      });
  }

  private isAcceptanceReceipt(
    agreement: Agreement,
    message: Message<"receipt">,
    checkPrincipal = true,
  ) {
    return (
      message.conversation === agreement.conversation &&
      message.from.actor === agreement.offeror.actor &&
      (message.from.onBehalfOf === agreement.offeror.onBehalfOf ||
        (!checkPrincipal &&
          agreement.offeror.onBehalfOf !== undefined &&
          !this.offeredByUs(agreement))) &&
      message.inReplyTo === agreement.acceptance &&
      message.body.ref === this.state.recordMessages[agreement.acceptance]?.digest &&
      message.body.activity === agreement.id &&
      message.body.outcome === "completed"
    );
  }

  private acceptanceAnswer(message: Message<"receipt">) {
    const agreement = this.state.agreements[message.body.activity];
    return agreement && this.isAcceptanceReceipt(agreement, message);
  }

  private restoreClosedOffer(msg: AnyMessage) {
    const at = this.now();
    // The signed offer can outlive the exchange's working state.
    this.state.conversations[msg.conversation] = {
      ...openConversation({
        id: msg.conversation,
        role: "initiator",
        peer: { actor: msg.from.actor, party: msg.from.onBehalfOf },
        configuration: msg.configuration,
        at,
      }),
      phase: "expired",
      closedReason: "compacted",
    };
  }

  private acceptanceWaiting(msg: Message<"accept">) {
    const other = (held: AnyMessage) =>
      held.kind === "accept" && held.body.proposal === msg.body.proposal && held.id !== msg.id;
    return (
      Object.values(this.state.trustHolds).some(({ message }) => other(message)) ||
      Object.values(this.state.configurationHolds ?? {}).some(
        ({ messageId, intent }) => messageId !== msg.id && intent.conversation === msg.conversation,
      ) ||
      [...this.retainedMessageViews.values()].some(
        (held) => other(held) && this.state.recordMessages[held.id]?.direction === "in",
      )
    );
  }

  /** Only the original offer's addressee can obtain its final answer. */
  private ownOffer(message: Message<"accept">): boolean {
    const id = message.body.proposal;
    const offer = this.state.outbox[id]?.message ?? this.retainedMessageViews.get(id);
    return (
      this.commitmentsVersion02(message.configuration) &&
      this.state.recordMessages[id]?.direction === "out" &&
      offer?.kind === "propose" &&
      offer.conversation === message.conversation &&
      offer.configuration === message.configuration &&
      offer.to?.actor === message.from.actor &&
      offer.to?.party === message.from.onBehalfOf &&
      (this.state.outbox[id] !== undefined ||
        this.holdsLiveOffer(this.state.recordMessages[id]!) ||
        this.ledger
          .entries()
          .some(
            ({ record }) =>
              record.type === "message-out" && record.kind === "propose" && record.id === id,
          ))
    );
  }

  /** The same binding governs the envelope exception, the exchange and settlement. */
  private finalAnswer(message: AnyMessage, checkReceiptPrincipal = true): Agreement | undefined {
    if (message.kind !== "receipt" && message.kind !== "refuse") return;
    const conv = this.state.conversations[message.conversation];
    if (
      !conv?.agreement ||
      !this.commitments02(conv.id) ||
      conv.peerAcknowledgedAgreement === conv.agreement ||
      message.configuration !== conv.configuration
    )
      return;
    const agreement = this.state.agreements[conv.agreement];
    if (
      !agreement ||
      agreement.acceptor.actor !== this.identity.actor ||
      agreement.offeror.actor !== message.from.actor
    )
      return;
    if (
      message.kind === "receipt"
        ? this.isAcceptanceReceipt(agreement, message, checkReceiptPrincipal)
        : message.from.onBehalfOf === agreement.offeror.onBehalfOf &&
          message.body.termsDigest === undefined &&
          message.body.ref === agreement.acceptance &&
          (!message.inReplyTo || message.inReplyTo === agreement.acceptance)
    )
      return agreement;
  }

  private rememberAnswer(id: Iri) {
    const record = this.state.recordMessages[id];
    if (record) this.state.recordMessages[id] = { ...record, acceptanceReceipt: true };
  }

  private repeatedAnswer(message: AnyMessage): boolean {
    if (message.kind !== "receipt" && message.kind !== "refuse") return false;
    const record = this.state.recordMessages[message.id];
    return !!record?.acceptanceReceipt && record.digest === digestOf(message);
  }

  private agreementId(proposal: Iri, termsDigest: string, selection?: JsonObject): Iri {
    return this.registerIdentifier(
      derivedUrn("agreement", { proposal, termsDigest, selection: selection ?? null }),
    );
  }

  /** Continuations can start a new turn or run during recovery. Select the exchange
   * before any gate reads its rules, even if another exchange ran earlier in this turn. */
  private selectConversation(id: Iri): ConversationState | undefined {
    const conversation = this.state.conversations[id];
    if (conversation) this.carriage = conversation.configuration;
    return conversation;
  }

  private mustConversation(id: Iri): ConversationState {
    const c = this.selectConversation(id);
    if (!c) throw new Error(`unknown conversation ${id}`);
    return c;
  }

  private saveConversation(c: ConversationState): ConversationState {
    this.state.conversations[c.id] = c;
    return c;
  }

  private apply(
    conv: ConversationState,
    event: ConversationEvent,
    conversations = this.state.conversations,
  ): ConversationState {
    const r = transition(conv, event, this.limits);
    if (!r.ok) throw new Error(`internal transition failure: ${r.detail}`);
    conversations[conv.id] = r.state;
    return r.state;
  }

  private expireIfIdle(
    conv: ConversationState,
    conversations = this.state.conversations,
  ): ConversationState {
    const idleLimit = conv.peer.actor ? this.limits.conversationTtlMs : ANONYMOUS_IDLE_MS;
    const at = this.now();
    if (
      !isTerminal(conv.phase) &&
      Date.parse(at) - Date.parse(conv.updatedAt) > idleLimit &&
      !(
        this.commitments02(conv.id) &&
        conv.agreement &&
        this.currentAgreement(conv.agreement, conv.id)?.status === "pending"
      )
    )
      return this.apply(conv, { type: "expire", at }, conversations);
    return conv;
  }

  private guardCapacity(): void {
    // Anonymous peers have a short idle limit so they cannot pin the conversation budget.
    for (const conv of Object.values(this.state.conversations)) this.expireIfIdle(conv);
    const open = Object.values(this.state.conversations).filter((c) => !isTerminal(c.phase)).length;
    if (open >= this.limits.maxOpenConversations)
      this.reject("capacity", "too many open conversations");
    // Retained history is bounded too: compact, and if protected (unresolved) state still
    // exceeds the budget, refuse new work rather than dropping anything unresolved.
    const report = this.compactNow();
    if (report.overCapacity)
      this.reject("capacity", `retained state over capacity: ${report.overCapacity}`);
    const retained =
      Object.keys(this.state.conversations).length + Object.keys(this.state.tasks).length;
    if (retained >= this.retention.maxRetainedConversations) {
      this.reject(
        "capacity",
        "no room for another conversation within the retention budget (unresolved state is never dropped)",
      );
    }
  }

  private pruneSeen(now: number): void {
    for (const id of Object.keys(this.state.seen))
      if (!this.liveReplay(id, now)) this.forgetReplay(id);
    if (!this.hasCommitments02()) return;
    const offers = new Set(
      this.ledger
        .entries()
        .flatMap(({ record }) =>
          record.type === "message-out" && record.kind === "propose" ? [String(record.id)] : [],
        ),
    );
    for (const [id, offer] of Object.entries(this.state.recordMessages)) {
      if (
        !offer.settledAccept ||
        offers.has(id) ||
        this.state.outbox[id] ||
        this.holdsLiveOffer(offer)
      )
        continue;
      if (offer.answer) delete this.state.outbox[offer.answer];
      delete this.state.recordMessages[id];
      this.retainedMessageViews.delete(id);
    }
  }

  private replaySetFull(): boolean {
    return Object.keys(this.state.seen).length >= this.limits.maxSeenMessages;
  }

  private forgetReplay(id: string) {
    const seen = this.state.seen[id];
    if (seen?.wireDigest) this.seenByWireDigest.delete(seen.wireDigest);
    delete this.state.seen[id];
  }

  private getDomain(key: string): Json | undefined {
    return domainValue(this.state.domain[key]);
  }

  private setDomain(key: string, value: Json, owner?: Iri): void {
    this.state.domain[key] = owner === undefined ? value : { owner, value };
  }

  private appendSealedRecord<T extends LedgerRecord>(
    record: T,
    at: string,
    statement: string,
  ): LedgerEntry {
    this.assertOpen();
    const entry = this.ledger.append(record, at, statement);
    if (entry.sealVersion !== 2 || entry.statement !== statement)
      throw new Error("The ledger did not seal the implementation statement digest");
    return entry;
  }

  private appendImplementation(implementation: SignedImplementation): void {
    const { statement, digest, jws } = implementation;
    const at = this.now();
    const { kty, crv, x, y } = this.#implementationKey.publicJwk;
    const entry = this.appendSealedRecord(
      {
        type: "implementation-statement",
        id: statement.id,
        digest,
        jws,
        kid: this.#implementationKey.kid,
        publicJwk: { kty, crv, x, ...(y ? { y } : {}) },
        at,
      },
      at,
      digest,
    );
    if (!this.recordPolicy) return;
    const { period, timeForClaims } = this.recordPolicy;
    this.options.gates?.sink?.emit({
      part: "record",
      kind: "record",
      ...this.linkedRecord(entry),
      caption: `The description now in force publishes the record policy: each entry is kept for at least ${durationWords(period)}, with ${timeForClaims.given ? `${durationWords(timeForClaims.duration)} given` : "no time given"} for claims.`,
    });
  }

  private writeImplementation(): void {
    // First, so that a record that states the policy also shows the claims it began with.
    this.writeEarlierRanges();
    if (this.#implementationPending) {
      this.appendImplementation(this.#implementation);
      this.#implementationPending = false;
    }
  }

  private writeEarlierRanges(): void {
    if (!this.earlierRanges.length) return;
    const entries = this.ledger.entries();
    const shown = new Set(
      entries.flatMap(({ record }) =>
        record.type === "record-range-filed" && record.producer !== "core"
          ? [canonicalJson([record.forum, record.case, record.segment] as Json)]
          : [],
      ),
    );
    const at = this.now();
    // The statement in force until this agent's own is written, if there is one yet.
    const statement = entries.at(-1)?.statement;
    for (const { range, lastHash } of this.earlierRanges) {
      // A range that is not in this record holds nothing here: it was removed, or the claim is
      // about a record this agent kept before.
      if (
        !entries.some(({ seq, hash }) => seq === range.through && hash === lastHash) ||
        shown.has(canonicalJson([range.forum, range.case, range.segment]))
      )
        continue;
      const record = { type: "record-range-filed", ...range, at };
      if (statement === undefined) this.ledger.append(record, at);
      else this.appendSealedRecord(record, at, statement);
    }
    this.earlierRanges.length = 0;
    this.filedRanges = undefined;
  }

  /**
   * Perform the ledger recovery normally done on the first record write. Writer hosts
   * can call this after opening the runtime to settle the ledger before accepting work.
   * Recovery verifies the saved prefix before removing the uncommitted suffix. It throws
   * if the prefix cannot be recovered and leaves startup records for the next write.
   */
  recoverRecord(): void {
    this.assertOpen();
    if (this.ledgerAuditTrusted || !this.ledger.recoverUncommittedSuffix) return;
    const head = this.ledger.head();
    const saved = this.state.ledgerAuditHead;
    if (
      !saved ||
      !head ||
      head.seq < saved.seq ||
      (head.seq === saved.seq && !this.ledger.hasIncompleteTail)
    )
      throw new Error("Cannot resume the evidence ledger without a valid saved prefix");
    this.ledger.recoverUncommittedSuffix(saved);
    this.ledgerAuditTrusted = true;
  }

  /**
   * With trust roots, nothing is saved, written or sent after `close()`: another runtime may own
   * the state and the record by then. The other configurations keep what they always did.
   */
  private get ended(): boolean {
    return this.closed && this.inbound.roots !== undefined;
  }

  private assertOpen(): void {
    if (this.ended) throw new Error("runtime is closed");
  }

  /** Take rows back, unless the record is no longer this runtime's to change. */
  private takeBack(head: LedgerHead): void {
    if (!this.ended) this.ledger.takeBack(head);
  }

  private ensureRecordWritable(): void {
    this.recoverRecord();
    this.writeImplementation();
    this.settleInterruptedStep();
    for (
      let pending = this.deferredMandateRecords[0];
      pending;
      pending = this.deferredMandateRecords[0]
    ) {
      const entry = this.appendSealedRecord(
        jointLogView(pending.record),
        pending.at,
        this.#implementation.digest,
      );
      this.deferredMandateRecords.shift();
      pending.onRecorded?.(entry);
    }
  }

  /**
   * Save the record's head before the mirror can hold rows past it. The rest of the snapshot
   * stays as last saved, so a crash still undoes the step while the record keeps its rows.
   */
  private saveRecordHead(): void {
    this.ensureRecordWritable();
    const head = this.auditHeadToSave();
    const saved = this.savedState ?? this.store.load();
    const from = (saved.ledgerAuditHead ?? LEDGER_GENESIS).seq;
    if (!head || head.seq === from) return;
    const earlier = domainValue(saved.domain[INTERRUPTED_KEY]) as InterruptedStep | undefined;
    const step: InterruptedStep = { after: earlier?.after ?? from, until: head.seq };
    const next = {
      ...saved,
      ledgerAuditHead: head,
      domain: { ...saved.domain, [INTERRUPTED_KEY]: step },
    };
    this.saveSnapshot(next);
    this.committedHead = this.ledger.head();
    this.savedState = next;
  }

  /** Rows written since the last whole save, when a crash lost the step that wrote them. */
  private interruptedEntries(): LedgerEntry[] {
    const step = this.getDomain(INTERRUPTED_KEY) as InterruptedStep | undefined;
    if (!step) return [];
    return this.auditEntries().filter(
      ({ seq, record }) => seq > step.after && record.producer !== "core",
    );
  }

  /**
   * Nothing the interrupted step released was saved for carriage, so say so: give back its
   * payments, transfers and notification duties, then abort its messages. Rows already compensated are skipped,
   * because a crash here can repeat the settlement.
   */
  private settleInterruptedStep(): void {
    const step = this.getDomain(INTERRUPTED_KEY) as InterruptedStep | undefined;
    if (!step) return;
    const payments = new Map<string, LedgerEntry>();
    const transfers = new Map<string, LedgerEntry["record"]>();
    const notices = new Map<string, LedgerEntry["record"]>();
    const messages = new Set<string>();
    const entries = this.interruptedEntries();
    for (const entry of entries) {
      const { seq, record } = entry;
      const { type, id, releaseId, period, item, message, use } = record;
      const payment = canonicalJson([releaseId, period]);
      const transfer = canonicalJson([message, item]);
      if (type === "payment-reservation-released") payments.delete(payment);
      else if (type === "item-release-aborted") transfers.delete(transfer);
      else if (type === "duty-cancelled") notices.delete(String(id));
      else if (type === "message-release-aborted") messages.delete(String(id));
      // Later rows belong to steps that were saved whole.
      else if (seq > step.until) continue;
      else if (type === "payment-reserved") payments.set(payment, entry);
      else if (type === "item-released") transfers.set(transfer, record);
      // Only a duty that a release brought with it names its use.
      else if (type === "duty-created" && use) notices.set(String(id), record);
      else if (type === "message-release-intended") messages.add(String(id));
    }
    // An outcome says which message, question, rule and configuration it is about (CORE-R-2).
    const about = (message: unknown, reserved?: LedgerEntry): JsonObject => {
      const last = (is: (record: LedgerEntry["record"], seq: number) => boolean) =>
        entries.findLast(({ record, seq }) => is(record, seq))?.record;
      const checked =
        last((r) => r.type === "gate-check" && r.messageId === message) ??
        // The payment of an effect is reserved straight after the checks of its action.
        (reserved &&
          last(
            (r, seq) => r.type === "gate-check" && r.gate === "outbound-gate" && seq < reserved.seq,
          ));
      const intended = last((r) => r.type === "message-release-intended" && r.id === message);
      const fields = {
        conversation: this.keepsRecordByPolicy()
          ? (reserved?.record.conversation ?? intended?.conversation ?? checked?.conversation)
          : undefined,
        actionDigest: checked?.actionDigest,
        messageDigest: checked?.messageDigest ?? intended?.digest,
        digestBasis: checked?.digestBasis,
        check: checked?.check,
        rule: checked?.rule,
        appliedRule: checked?.appliedRule,
        appliedRuleId: checked?.appliedRuleId,
        configuration: checked?.configuration,
      };
      return Object.fromEntries(
        Object.entries(fields).flatMap(([name, value]) =>
          typeof value === "string" ? [[name, value]] : [],
        ),
      );
    };
    const reason = "execution-failed";
    const at = this.now();
    const append = <T extends LedgerRecord>(record: T) =>
      this.appendSealedRecord(record, at, this.#implementation.digest);
    for (const reserved of payments.values()) {
      const { releaseId, period, amountMinor } = reserved.record;
      append({
        type: "payment-reservation-released",
        ...about(releaseId, reserved),
        releaseId,
        period,
        amountMinor,
        totalMinor: this.state.paymentTotals[String(period)] ?? 0,
        reason,
        at,
      });
    }
    for (const { item, message, conversation } of transfers.values())
      append({
        type: "item-release-aborted",
        item,
        message,
        ...about(message),
        ...this.inConversation(typeof conversation === "string" ? conversation : undefined),
        reason,
        at,
      });
    for (const { id, use, conversation } of notices.values())
      append({
        type: "duty-cancelled",
        id,
        use,
        ...about(use),
        ...this.inConversation(typeof conversation === "string" ? conversation : undefined),
        reason,
        at,
      });
    const detail = "The agent stopped before it saved this message, so it was never sent.";
    for (const id of messages)
      append({ type: "message-release-aborted", id, ...about(id), reason, detail });
    delete this.state.domain[INTERRUPTED_KEY];
  }

  private record<T extends LedgerRecord>(record: T): LedgerEntry {
    return this.writing(() => {
      this.ensureRecordWritable();
      return this.appendSealedRecord(jointLogView(record), this.now(), this.#implementation.digest);
    });
  }

  private writing<T>(write: () => T): T {
    try {
      return write();
    } catch (error) {
      this.lostWrite = error;
      throw error;
    }
  }

  /** Why a release that failed ends. A row that cannot be written is no verdict (CORE-OUT-9a). */
  private failureReason(cause: unknown): string {
    if (cause instanceof MessageReleaseError && cause.result.reason) return cause.result.reason;
    return cause !== undefined && cause === this.lostWrite
      ? "record-unavailable"
      : "execution-failed";
  }

  /**
   * Record a row that ends or takes back a release. One lost write must not leave the record
   * without that outcome, so it is tried again, unless the ledger failed after it took the row.
   */
  private recordEnding<T extends LedgerRecord>(record: T): LedgerEntry {
    const before = this.ledger.head()?.seq ?? 0;
    try {
      return this.record(record);
    } catch {
      const last = this.ledger.entries().at(-1);
      const written =
        !!last &&
        last.seq > before &&
        Object.entries(jointLogView(record)).every(
          ([name, value]) =>
            value === undefined || digestOf(last.record[name] ?? null) === digestOf(value),
        );
      return written ? last : this.record(record);
    }
  }

  /**
   * CORE-C-1d: every evaluation ends in one decision. This is the one place that ends an outbound
   * run whose release failed or was given up before the gate decided. A decided run stays as it is.
   */
  private endUnfinishedRun(subject: string, cause: unknown): void {
    try {
      this.outbound.stopUnfinished(subject, this.failureReason(cause), true);
    } catch {
      // The record cannot be written at all. Report what failed first.
    }
  }

  private trustedAuditHead(): LedgerHead | undefined {
    return this.ledgerAuditTrusted ? this.ledger.head() : this.state.ledgerAuditHead;
  }

  private auditEntries(): readonly LedgerEntry[] {
    const entries = this.ledger.entries();
    const checkpoint = this.state.ledgerAuditHead;
    if (this.ledgerAuditTrusted || !checkpoint) return entries;
    if (checkpoint.seq === LEDGER_GENESIS.seq) return [];
    const end = entries.findIndex(
      ({ seq, hash }) => seq === checkpoint.seq && hash === checkpoint.hash,
    );
    return end < 0 ? entries : entries.slice(0, end + 1);
  }

  /** Refusals are counted in memory; write the count before a save marks them as kept. */
  private recordRateRefusals(): void {
    if (this.pendingRateRefusals) {
      const { count, firstAt, lastAt, sizeCount, details } = this.pendingRateRefusals;
      this.record({
        type: "rejection",
        reason: "bounds-exceeded",
        count,
        dropped: count - details.length,
        firstAt,
        lastAt,
        sizeCount,
        refusals: details,
        at: this.now(),
      });
      this.pendingRateRefusals = undefined;
    }
  }
  private persist(): void {
    this.assertOpen();
    this.recordRateRefusals();
    const prune =
      this.ledger.requiresTrustedCheckpoint && this.ledgerAuditTrusted
        ? this.ledger.preparePruning?.(
            this.now(),
            this.#implementationPending ? undefined : this.#implementation.digest,
          )
        : undefined;
    this.saveState();
    prune?.();
  }

  private auditHeadToSave(): LedgerHead | undefined {
    if (
      (this.hasCommitments02() || this.ledger.requiresTrustedCheckpoint) &&
      this.ledgerAuditTrusted
    )
      return this.trustedAuditHead();
    return this.ledger.reloaded !== undefined ? this.ledger.head() : this.state.ledgerAuditHead;
  }

  private saveSnapshot(state: RuntimeState): void {
    // A save that is skipped must not look like one that was made.
    this.assertOpen();
    this.store.save(state);
  }

  /** Save the state, with `changes` that become visible in it only after the save. */
  private saveState(
    changes?: Partial<RuntimeState>,
    state = this.state,
    staged?: GateMemory,
  ): void {
    // A lookup on any step can end a saved issuer or mandate path, even on refusal.
    const memory = this.inbound.roots && this.checkpointRootPaths(state, staged);
    const paths = memory && {
      contextItems: memory.contexts,
      knownIdentifiers: memory.identifiers,
      statementRefusals: memory.refusals,
      relianceHolds: memory.relianceHolds,
      relianceBindings: memory.relianceBindings,
      precedenceHolds: memory.precedenceHolds,
    };
    const head = this.auditHeadToSave();
    if (head) state.ledgerAuditHead = head;
    if (this.inboundWindows) state.senderWindows = this.inboundWindows;
    const saved = copyData({ ...state, ...changes, ...paths });
    this.saveSnapshot(saved);
    this.committedHead = this.ledger.head();
    this.inbound.roots?.savedEnds();
    if (memory) this.gateMemory.commit(memory);
    if (this.hasRecordMirror) this.savedState = saved;
    if (!this.inbound.roots) this.captureSavedApprovals();
    this.inboundCheckpointPending = false;
  }

  private captureSavedApprovals() {
    if (!this.options.retainApprovalPrompts) return;
    this.savedPending = { ...this.state.pending };
    this.savedConfigurationHolds = { ...this.state.configurationHolds };
  }

  private result(
    disposition: Disposition,
    fields: Omit<StepResult, "disposition" | "decisions">,
  ): StepResult {
    return { disposition, decisions: [...this.decisions], ...fields };
  }

  /** Public key material for introduction cards (no private components). */
  publicKeys(): ReadonlyArray<{ kid: string; alg: KeyAlg; publicJwk: JWK }> {
    return [...this.keysByAlg.values()].map((k) => ({
      kid: k.kid,
      alg: k.alg,
      publicJwk: k.publicJwk,
    }));
  }
}

/** Register entries carried by admitted `register.entry` statements; malformed ones are skipped. */
function registerAnswers(
  facts: Iterable<import("../gates/common.js").AdmittedFact>,
): import("../trust/resolver.js").AnsweredEntry[] {
  const out: import("../trust/resolver.js").AnsweredEntry[] = [];
  for (const fact of facts) {
    const s = fact.statement;
    if (fact.claimType !== "register.entry" || !s || !fact.subject) continue;
    const strings = (v: unknown) =>
      Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : undefined;
    const authorizedFor = strings(s.authorizedFor);
    const claimTypes = s.claimTypes === undefined ? [] : strings(s.claimTypes);
    const status = s.status;
    const signedAt = typeof s.issuedAt === "string" ? s.issuedAt : fact.asOf;
    if (
      !signedAt ||
      !authorizedFor ||
      !claimTypes ||
      (status !== "authorized" && status !== "suspended" && status !== "withdrawn")
    )
      continue;
    out.push({
      register: fact.source,
      signedAt,
      ...(typeof s.validUntil === "string" ? { validUntil: s.validUntil } : {}),
      entry: {
        party: fact.subject,
        authorizedFor,
        claimTypes,
        status,
        id: typeof s.entry === "string" ? s.entry : fact.id,
      },
    });
  }
  return out;
}

/**
 * The task a signed budget exception names. A configured task ID that is not an IRI (the
 * daemon uses plain ids) is mapped to a stable derived URN, so the exception stays signable.
 */
function budgetTaskIri(task: string): string {
  return paymentTaskBudgetSchema.shape.task.safeParse(task).success
    ? task
    : derivedUrn("task", task);
}
