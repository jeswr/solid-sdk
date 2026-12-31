// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35e)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)

// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import { minorUnits } from "../core/money.js";
import {
  accessRequests,
  deadline,
  referenceAgreement,
  referenceGrant,
  referenceTerms,
} from "../mechanisms/access-pointer.js";
import {
  type TranslationTerms,
  translateTerms,
  withinTerms,
} from "../mechanisms/access-translation.js";
import { jointInputKinds, jointPolicy } from "../mechanisms/joint-attestation.js";
import type { MandateStatusFailure } from "../mechanisms/mandate-status.js";
import { LASTING_KINDS, MANDATE_STATUS_RULE } from "../mechanisms/mandate-status-answer.js";
import { isClaimEvidence, unverifiedEvidenceClaim } from "../mechanisms/selective.js";
import { tightenUsage } from "../mechanisms/usage-model.js";
import { MessageEnvelopeNode } from "../model/envelope.js";
import { IntentScopeNode } from "../model/intent.js";
import { ActionIntentNode, MessageNode } from "../model/message-nodes.js";
import { PaymentAccountNode, PaymentFacts } from "../model/payment.js";
import { StatementQualityNode } from "../model/quality.js";
import { SettlementError } from "../settlement/adapter.js";
import { carry } from "../settlement/carried.js";
import { selectedSettlement } from "../settlement/configurations.js";
import type {
  PaymentApprovalBinding,
  PaymentTaskBudget,
  ProtocolObjects,
  SettlementSuite,
} from "../settlement/types.js";
import { type PodGrant, WITHDRAW_ACCESS } from "../standins/pod-access.js";
import { negotiatedRequestMatches } from "../suites/meaning-negotiated.js";
import { profileVersion } from "../suites/registry.js";
import {
  actionSubject,
  attemptSubject,
  type GateSubject,
  type MessageDigestBasis,
  messageSubject,
  subjectIs,
} from "../trace/gate-subject.js";
import { termsLinks } from "../trace/linked.js";
import { approvalPart } from "../wire/approval-release.js";
import { inspectEvidenceEnvelope, inspectEvidenceJws } from "../wire/evidence-jws.js";
import { decodeJws } from "../wire/inspect.js";
import { documentConfiguration, isMessagePacket, packetProofInfo } from "../wire/message-packet.js";
import { originLocator } from "../wire/origin-hosted.js";
import { paymentDocumentIn, paymentTrace } from "../wire/payment.js";
import {
  type ApprovalState,
  type ApprovalsRule,
  DESIGNATED_APPROVER_FAILURE,
} from "./approvals.js";
import { activeConfiguration } from "./common.js";
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j)
/**
 * The outbound gate. Every action and disclosure the core proposes is checked before anything
 * leaves: mandate, recipient, disclosure, data terms, limits and approval, evidence, in that
 * order. The gate answers go, ask the principal, or stop. The first check that fails stops the
 * release; no later check can make up for it.
 *
 * The mandate decision itself is the pilot's (`evaluateIntent`); the gate reads it, adds the
 * checks around it, and builds the request the principal sees from the rule and the facts.
 */

import type { OdrlRule } from "@jeswr/solid-odrl";
import { canonicalJson, digestOf } from "../core/canonical.js";
import type {
  ActionIntent,
  AnyMessage,
  AudienceRef,
  AuthorisationDecision,
  EvidenceItem,
  Iri,
  JsonObject,
} from "../core/types.js";
import { ruleInputs } from "../derive/rules.js";
import { contributorUpperBound } from "../derive/verification.js";
import type { FixedJointSession } from "../derive/verifiers.js";
import {
  type AcceptedTermFailure,
  actionDigest,
  canCombineReplyApproval,
  evaluateIntent,
  evaluateMandatePolicy,
  isPayeeScopedRule,
  type MandateRule,
  type MatchedMandatePermission,
  mandateWindowFailure,
  NO_MANDATE_GRANT,
  type OwnerMandate,
  PILOT_ODRL_SUBSET,
  subsetIssues,
  termLimitFailure,
} from "../mechanisms/mandate.js";
import {
  type EngineRequest,
  type PolicyEngine,
  policyReason,
  solidOdrlEngine,
  termsPriority,
  undecidedPolicy,
} from "../mechanisms/policy-engine.js";
import { OWN_STATUS_KEY } from "../mechanisms/status-key.js";
import type { TrustStore } from "../mechanisms/trust.js";
import { configurationById } from "../profile/configurations.js";
import {
  CORE_CONTENT_VOCABULARY,
  type ContentProfile,
  type ContentVocabulary,
  dataClaims,
  freeMessageStrings,
  freeStrings,
  hasOpenPublicData,
  identifiersIn,
  type KnownContent,
  releaseClaims,
} from "../profile/content.js";
import type { WireMessage } from "../store/state.js";
import { packetView } from "../trace/packet.js";
import type { TraceObservation, TraceSink } from "../trace/recorder.js";
import type { OutboundCheck, OutboundOutcome, TraceEventInput, Verdict } from "../trace/types.js";
import { isAuthorityIri, type Resolution } from "../trust/resolver.js";
import { rootTrace } from "../trust/roots/inbound.js";
import type { FactRefusal, OutboundRoots } from "../trust/roots/outbound.js";
import {
  type AdmittedFact,
  type AuthorityRefusal,
  alternativeInstalled,
  type CheckVerdict,
  type ContextItem,
  checkRefs,
  claimRequest,
  defaultName,
  factAuthorities,
  type GateContext,
  type GateMemory,
  type ItemTerms,
  idWords,
  NOT_APPLICABLE,
  PASS_CODE,
  recheckRetainedAuthorities,
  refsFor,
  resolutionTrace,
  ruleText,
} from "./common.js";
import {
  checkPayment,
  type PaymentLimit,
  type PaymentRecord,
  paymentBinding,
  paymentDigest,
  verifiedPaymentPayee,
} from "./payment.js";
import {
  carriesDeletableItem,
  distinctSubjects,
  evaluateDerivationTerms,
  evaluateItemTerms,
  fitnessOf,
  type TermsVerdict,
  termsForForwarding,
  termsSummary,
  termsVerdictPriority,
  textProhibition,
} from "./quality.js";

type RetainedRefusal = AuthorityRefusal & Partial<FactRefusal>;

/** Where the core took a proposed action from, when it came from a received message. */
export interface ProposalOrigin {
  /** The message id. */
  readonly message: string;
  /** Message kind ("receipt"). */
  readonly kind: string;
  /** Sender, by display name. */
  readonly from: string;
  /** The free text the core read. */
  readonly text: string;
}
/** A data-terms verdict that may also hold an undecided use for the principal (brief 31). */
/** What the mandate says about passing an item on, and the target of the rule that said it. */
interface Conveyance {
  readonly answer:
    | "allows"
    /** Only with the principal's approval. */
    | "approval"
    /** Only with the approval of someone the rule names, whom a message cannot ask. */
    | "approver"
    | "prohibited"
    | "undecided"
    | "none";
  readonly target?: Iri;
  readonly reason?: string;
  /** The rule that said it. A mandate that cannot be decided names none. */
  readonly rule?: MandateRule;
}

/** A statement in a message, and what the mandate says about passing it on. */
interface CarriedStatement extends Conveyance {
  readonly id: string | undefined;
  readonly label: string;
  /** Allowed because the people whom its rule names approved exactly this action. */
  readonly byApprover?: boolean;
}

function conveyanceReason(item: Conveyance): string | undefined {
  if (item.answer === "prohibited") return "prohibited";
  if (item.answer === "undecided") return item.reason ?? "indeterminate-policy";
  if (item.answer === "none") return "not-authorised";
  if (item.answer !== "allows") return "approval-required";
}

/** To whom, for what and in which conversation a statement would be passed on. */
interface ConveyanceScope {
  readonly purpose?: Iri;
  readonly recipient?: Iri;
  readonly conversation: Iri;
}

/** The action that a message stands for, as the message stage knows it. */
interface MessageAction {
  readonly intent?: ActionIntent;
  readonly intentApproved?: boolean;
  /** Whether the people a rule names have approved exactly this action. */
  readonly intentApprovedBy?: (rule: ApprovalsRule) => boolean;
  readonly operation?: Iri;
  readonly opening?: Pick<ActionIntent, "operation" | "purpose" | "target">;
  /** An approval of this exact message. */
  readonly approved?: boolean;
}

type PrincipalUseVerdict = Omit<TermsVerdict, "verdict"> & {
  readonly verdict: TermsVerdict["verdict"] | "ask-principal";
};

/** An offer that an action or a message would accept. */
interface AcceptedOffer {
  readonly operation?: Iri;
  readonly termsDigest: string;
}
type HeldPayment = Pick<PaymentRecord, "agreement" | "proofsVerified" | "inEffect" | "ordered"> & {
  offeror?: string;
};

type ToolKind = keyof import("../runtime/operations.js").ImplementationTools;

export interface MandateStatusRefusal {
  readonly reason: MandateStatusFailure;
  /** Whose mandate: this agent's principal, or the party it acts for in the conversation. */
  readonly party: Iri;
}

/** Why a message that was checked earlier must not be handed over now. */
type RefusalDetails = {
  /** The reason in the record, where a binding gets a more general one. */
  readonly gateReason?: string;
  readonly detail: string;
  readonly block?: Resolution;
  readonly recipient?: boolean;
  /** The mandate's limit on an offer's terms that this `accept` no longer meets. */
  readonly term?: AcceptedTermFailure;
  /** The check that says no, when it is not the recipient or the evidence. */
  readonly check?: "mandate" | "limits-approval" | "disclosure" | "data-terms";
  /** Where the check did not fail but could not be decided. */
  readonly verdict?: "indeterminate";
  /** A statement that the message carries decided it. */
  readonly carriedItem?: true;
  /** What the body says decided it. Outside, the reason is `not-authorised`. */
  readonly bodyClaim?: true;
  /** The path that decided it under trust roots. */
  readonly path?: FactRefusal["path"];
};

export type ReleaseRefusal = RefusalDetails &
  (
    | { readonly statusRule: true; readonly reason: MandateStatusFailure }
    | { readonly statusRule?: never; readonly reason?: string }
  );
export interface PaymentRuleBasis {
  readonly paymentRule?: Iri;
  readonly paymentRuleDigest?: string;
  readonly paymentMatchedRuleDigest?: string;
}

/** Money reserved for one release. It is held in memory until the runtime next saves its state. */
export interface PaymentHold extends PaymentRuleBasis {
  /** The decision whose rule the payment is charged to. */
  readonly decision: AuthorisationDecision;
  readonly paymentRule: Iri;
  /** Put back the totals and the order. Safe to repeat. */
  undo(): void;
  /** Undo, then record why the money was given back. */
  release(reason: string): void;
}

export interface OutboundDeps {
  readonly roots?: OutboundRoots;
  readonly listedTool?: (kind: ToolKind, tool: string) => boolean;
  readonly stopped?: () => boolean;
  /** Set by the runtime: do this under another configuration that it has installed. */
  readonly withConfiguration?: <T>(id: string, run: () => T) => T;
  readonly recordStopped?: (subject: string, conversation?: Iri) => void;
  readonly settlement?: SettlementSuite;
  readonly referencePeer?: (conversation: string) => { actor: string; party: string } | undefined;
  readonly referenceAgreementId?: (intent: ActionIntent) => string | undefined;
  readonly recordRelease?: (intent: ActionIntent) => boolean;
  readonly recordReleaseItem?: (intent: ActionIntent, id: string) => AdmittedFact | undefined;
  readonly authoredProofSupports?: (
    intent: ActionIntent,
    item: EvidenceItem,
    claimType: string,
  ) => { readonly until?: string } | undefined;
  /** Brief 32: whether the agent's own record supports a record-backed outgoing statement. */
  readonly recordBacks?: (claim: Readonly<Record<string, unknown>>, recipient: string) => boolean;
  readonly identity: { readonly actor: Iri; readonly party?: Iri };
  readonly now: () => string;
  readonly mandate: () => OwnerMandate | undefined;
  /**
   * `mandate-signed` 0.2: why the mandates an action rests on are not shown to be in force,
   * read from the status fetched for this action (its digest, or the id of a message).
   */
  readonly mandateStatus?: (action: string) => MandateStatusRefusal | undefined;
  readonly gate: GateContext;
  readonly memory: GateMemory;
  readonly policyEngine?: PolicyEngine;
  /** The trust store's answer about a source, used when no resolver is installed. */
  readonly assessSource?: TrustStore["assessSource"];
  readonly knownParty?: (iri: string) => boolean;
  /** Whether `party` opened this conversation (a reply to its verified agent). */
  readonly isReplyTo: (conversation: Iri, party: Iri) => boolean;
  /**
   * The offered terms with this digest, as received in this agent's conversations. With `agreed`,
   * a saved agreement is read too, because it outlives the offer's own entry.
   */
  readonly offerTerms: (termsDigest: string, agreed?: true) => JsonObject | undefined;
  /** The offer that the action under review accepts, in words for the principal. */
  readonly answeredOffer?: () => string | undefined;
  readonly conversationPurpose?: (conversation: Iri, replyTo?: Iri) => Iri | undefined;
  /** The operation that a conversation is about. An action in it can be another operation. */
  readonly conversationOperation?: (conversation: Iri) => Iri | undefined;
  readonly conversationRetentionDays?: (conversation: Iri) => number | undefined;
  /** A stronger approval the recipient asked for in a challenge to this kind of action. */
  readonly anonymousConversation?: (id: string) => boolean;
  /** Whether a pinned key, or the key verified in this conversation, belongs to this recipient. */
  readonly recipientBound?: (actor: string, party?: string, conversation?: Iri) => boolean;
  /** The party a directory bound to this actor's key, for an actor who wrote in `conversation`. */
  readonly discoveredParty?: (actor: Iri, conversation?: Iri) => Iri | undefined;
  readonly recipientPinned?: (
    party: string,
    purpose: string | undefined,
    recipient?: { actor?: Iri; party?: Iri },
  ) => boolean;
  readonly paymentApprovalMatches?: (
    facts: PaymentFacts,
    intent: ActionIntent,
    at?: string,
  ) => boolean;
  readonly paymentRecord?: (
    facts: PaymentFacts,
    intent: ActionIntent,
    releaseId?: string,
  ) => HeldPayment;
  readonly paymentSpent?: (
    rule: string,
    currency: string,
    intent: ActionIntent,
    at: string,
    releaseId?: string,
  ) => number;
  readonly consumeApproval?: (intent: ActionIntent, always?: boolean, kind?: string) => void;
  readonly reservePayment?: (intent: ActionIntent, releaseId: string) => PaymentHold | undefined;
  readonly organisationApprovals?: (
    intent: ActionIntent,
    rule: ApprovalsRule,
    at: string,
    /** The mandate rule that asks for them, as the verdicts name it. */
    ruleId: string,
  ) => ApprovalState;
  readonly requestNamedApproval?: (intent: ActionIntent, people: readonly Iri[]) => void;
  /**
   * The checked input that the tool gets if this exact action goes ahead: as text for the person
   * who approves it, with the names of its fields, and the key when the approval binds it too.
   */
  readonly effectInput?: (
    intent: ActionIntent,
  ) =>
    | { readonly text: string; readonly fields: readonly string[]; readonly key?: string }
    | undefined;
  readonly personApproved?: (intent: ActionIntent, at?: string) => boolean;
  /** The principal must answer this action, also when a rule's named people have approved it. */
  readonly ownAnswerDue?: (intent: ActionIntent) => boolean;
  readonly demandedApproval?: (
    intent: ActionIntent,
    at?: string,
  ) =>
    | {
        readonly approval: Iri;
        readonly label: string;
        /** The principal's signed approval of this exact action, once given. */
        readonly approvedBy?: Iri;
      }
    | undefined;
}

export interface Release extends PaymentRuleBasis {
  readonly outcome: OutboundOutcome;
  readonly verdicts: readonly CheckVerdict[];
  /** The decision the runtime acts on (limits can turn an autonomous permit into an ask). */
  readonly decision: AuthorisationDecision;
  /** Only the principal's plain yes is missing; the built message will ask for it. */
  readonly yesNeeded?: {
    readonly rule: { readonly id: string; readonly text: string; readonly digest: string };
    readonly actionDigest: string;
  };
  readonly paymentBudget?: PaymentTaskBudget;
  readonly ownerApprovalRequired?: boolean;
  readonly designatedApprovalRequired?: boolean;
}

type ActionApproval = { id: Iri; decision: "approve" | "deny"; payment?: PaymentApprovalBinding };
type PaymentMandateRule = MandateRule & { readonly limit?: PaymentLimit };

const OUTCOME_VERDICT: Record<OutboundOutcome, Verdict> = {
  "ask-more": "ask-more",
  go: "pass",
  "ask-principal": "ask-principal",
  stop: "fail",
};

/**
 * The one purpose a message is signed and checked under (UNS-1). The action intent and the
 * message body must name the same purpose when both name one: disagreeing purposes refuse the
 * release instead of choosing one. For a 0.2 reply the request or agreement takes priority.
 */
export function releasePurpose(
  intentPurpose: unknown,
  conversationPurpose: unknown,
  bodyPurpose: unknown,
  reply = false,
): { readonly ok: true; readonly purpose?: Iri } | { readonly ok: false } {
  const named = (purpose: unknown) => (typeof purpose === "string" ? purpose : undefined);
  const intended = named(intentPurpose);
  const declared = named(bodyPurpose);
  if (intended !== undefined && declared !== undefined && intended !== declared)
    return { ok: false };
  const purpose =
    (reply ? named(conversationPurpose) : undefined) ??
    intended ??
    declared ??
    named(conversationPurpose);
  return purpose === undefined ? { ok: true } : { ok: true, purpose };
}

/**
 * The purpose a message body declares for its own release: its `purpose` field. A proposal's
 * `terms.purpose` is not read: it names the purpose of the agreement being negotiated, which
 * may differ from the purpose of the proposer's own action (a lender's counter-proposal for a
 * mortgage application is sent under its credit-assessment purpose).
 */
export function declaredPurpose(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const { purpose } = body as { purpose?: unknown };
  return typeof purpose === "string" ? purpose : undefined;
}

function protectedValues(item: ContextItem): string[] {
  const value =
    item.statement?.value === undefined ? item.statement?.[item.claimType] : item.statement.value;
  const literal =
    value === undefined ? undefined : typeof value === "string" ? value : canonicalJson(value);
  const bytes = item.kind === "content" ? item.statement?.bytes : undefined;
  const rawText =
    typeof bytes === "string"
      ? bytes
      : Array.isArray(bytes)
        ? new TextDecoder().decode(Uint8Array.from(bytes))
        : undefined;
  return [literal, rawText].filter((text): text is string => !!text);
}

function repeatsValue(item: ContextItem, texts: readonly string[], minimumLength: number): boolean {
  return protectedValues(item).some(
    (value) =>
      value.length >= minimumLength && texts.some((text) => text.includes(value.toLowerCase())),
  );
}

// CORE-C-3a: approval cannot waive a prohibition on a repeated value.
function repeatedProhibition(
  texts: readonly string[],
  context: readonly ContextItem[],
  request: Omit<Parameters<typeof textProhibition>[1], "target">,
  engine: PolicyEngine,
  configuration: ReturnType<typeof activeConfiguration>,
) {
  const current = profileVersion(configuration, "usage-control") === "0.2";
  let result:
    | { item: ContextItem; reason: NonNullable<ReturnType<typeof textProhibition>> }
    | undefined;
  for (const item of context) {
    const longRepetition = repeatsValue(item, texts, 4);
    if (!longRepetition && !(current && repeatsValue(item, texts, 1))) continue;
    const reason = textProhibition(
      item.terms,
      { ...request, target: item.id, admittedAt: item.admittedAt },
      engine,
      configuration,
    );
    if (
      reason === "prohibited" ||
      (reason && longRepetition && termsPriority(reason) > termsPriority(result?.reason))
    )
      result = { item, reason };
    if (reason === "prohibited") break;
  }
  if (!result) return;
  const verdictReason =
    result.reason === "prohibited" && current ? "terms-not-acceptable" : result.reason;
  return { ...result, verdictReason };
}

const prohibitionDetails = {
  "unsupported-term": "A term on this item is unsupported.",
  "missing-context": "A prohibition needs context the request does not supply.",
  "indeterminate-policy": "A prohibition has an unreadable time.",
};

function quotedText(text: string): string {
  return `\n\nProposed text:\n> ${text.split(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/u).join("\n> ")}\n\n`;
}

function article(word: string): string {
  return /^[aeiou]/.test(word) ? "an" : "a";
}

function mandateReason(decision: AuthorisationDecision, email = false): string {
  if (
    [
      "source-unknown",
      "excessive-scope",
      "expired",
      "mandate-withdrawn",
      "lookup-failed",
      "unsupported-configuration",
    ].includes(decision.reason)
  )
    return decision.reason;
  if (decision.reason.includes(OWN_STATUS_KEY)) return "representation-invalid";
  if (decision.reason.startsWith("mandate-invalid")) return "mandate-invalid";
  if (decision.outcome === "indeterminate") return policyReason(decision.reason);
  if (email && decision.reason.startsWith("prohibited (")) return "prohibited";
  return "not-authorised";
}

const RECORD_UNAVAILABLE = {
  id: "CORE-OUT-9a",
  text: "An action that cannot be recorded is not released.",
};

/** An action waited for the record, which is back. It has to be evaluated again (CORE-OUT-9a). */
export class RecordRecovered extends Error {}

/** What `work` gives, or false when it takes longer than `ms`. */
async function within(work: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export class OutboundGate {
  /** Releases that ended in go, waiting for the message or effect that carries them out. */
  private activeAction: Pick<TraceEventInput, "actionDigest" | "actionScope"> = {};
  private recordSubject?: GateSubject;

  bindMessage(
    message: AnyMessage,
    digest: string = digestOf(message),
    basis: MessageDigestBasis = "message-object",
  ): GateSubject {
    this.recordSubject = {
      ...messageSubject(digest, basis, message.id),
      conversation: message.conversation,
      configuration: message.configuration,
    };
    return this.recordSubject;
  }

  /**
   * A stop helper records the subject it was given (PR 885 review M3): the bound subject is
   * kept only when it is that subject; otherwise the record names an attempt on the argument.
   */
  private bindStopSubject(subject: string, conversation?: Iri): void {
    if (!subjectIs(this.recordSubject, subject))
      this.recordSubject = attemptSubject("evaluate-release", subject, conversation);
  }

  clearRecordSubject(): void {
    this.recordSubject = undefined;
  }

  private releaseObservation(intent: ActionIntent, value: unknown): TraceObservation {
    const support = intent.parameters.support;
    return {
      kind: "payload",
      value,
      ...(Array.isArray(support)
        ? { support: support.filter((id): id is string => typeof id === "string") }
        : {}),
    };
  }

  private setAction(intent: ActionIntent): void {
    const { action, target, operation, conversation, recipient, purpose, parameters } = intent;
    // What an action answers and what it hands over are no terms of it: each part of a two-part
    // approval has a scope of its own.
    const {
      evidence,
      acceptance: _acceptance,
      delivery: _delivery,
      output: _output,
      ...otherParameters
    } = parameters;
    const digest = actionDigest(intent);
    if (this.activeAction.actionDigest !== digest) this.askingRule = undefined;
    this.activeAction = {
      actionDigest: digest,
      actionScope: {
        action,
        target,
        operation,
        conversation,
        recipient,
        purpose,
        evidence: Array.isArray(evidence) ? evidence.map(String) : [],
        ...(Array.isArray(evidence)
          ? { otherParametersDigest: digestOf({ ...intent, parameters: otherParameters }) }
          : {}),
      },
    };
    this.recordSubject = { ...actionSubject(digest), conversation };
  }

  private readonly pendingGo = new Map<
    string,
    {
      readonly authorities: readonly Iri[];
      readonly ends: readonly string[];
      readonly ownerApproval: boolean;
    }
  >();
  private authorities?: Set<Iri>;
  private ends?: Set<string>;
  private relianceBinding?: { subject: string; digest: string };

  /** The authorities relied on by the successful check of this exact action. */
  actionAuthorities(intent: ActionIntent): readonly Iri[] {
    return this.pendingGo.get(actionDigest(intent))?.authorities ?? [];
  }

  /** When the facts that the successful check of this exact action chose stop being usable. */
  actionEnds(intent: ActionIntent): readonly string[] {
    return this.pendingGo.get(actionDigest(intent))?.ends ?? [];
  }

  /** Whether the successful check of this exact action counted on the owner's approval. */
  needsOwnerApproval(intent: ActionIntent): boolean {
    return this.pendingGo.get(actionDigest(intent))?.ownerApproval ?? false;
  }

  /** A check passes on something that ends then. A wait for the record lasts no longer. */
  private relyUntil(end: unknown): void {
    if (typeof end === "string") this.ends?.add(end);
  }

  private relyOnResolution(resolution: Resolution | undefined): void {
    if (resolution?.outcome === "accepted")
      for (const authority of resolution.authorities ?? []) this.authorities?.add(authority);
  }

  private relyOnFact(fact: AdmittedFact, at: string, purpose?: Iri): RetainedRefusal | undefined {
    if (!this.deps.roots) return this.relyOnRetainedAuthorities(factAuthorities(fact), at);
    const failure = this.deps.roots.factRefusal(fact, purpose);
    if (failure)
      return { ...failure, detail: "The issuer path for this statement is no longer current." };
    this.relyUntil(fact.issuerAnswer?.result.reuseUntil);
    return;
  }

  private relyOnRetainedAuthorities(authorities: readonly Iri[] | undefined, at: string) {
    const refusal = recheckRetainedAuthorities(this.deps.gate.resolver, authorities, at);
    if (!refusal) for (const party of authorities ?? []) this.authorities?.add(party);
    return refusal;
  }

  private refuseRetainedSource(
    verdicts: CheckVerdict[],
    subject: string,
    refusal: RetainedRefusal,
  ) {
    const reason = refusal.reason ?? "source-not-authoritative";
    const caption = refusal.detail;
    this.verdict(
      verdicts,
      subject,
      "evidence",
      refusal.path?.verdict === "indeterminate" ? "indeterminate" : "fail",
      caption,
      {
        reason,
        ...(refusal.path && rootTrace(refusal.path)),
        ...(refusal.block ? resolutionTrace(refusal.block, this.deps.gate) : {}),
      },
    );
    this.decide("stop", caption, reason);
    return reason;
  }

  /** CORE-K-3 for the authorities an effect or release relies on. */
  checkAuthorityBlocks(
    authorities: readonly Iri[],
    at: string,
    question?: (party: Iri) => string | undefined,
  ) {
    if (!authorities.length) return undefined;
    if (this.deps.roots) return { detail: "An additional authority has no current path." };
    const resolver = this.deps.gate.resolver;
    if (!resolver)
      return { detail: "The current own-list policy is unavailable for the retained authorities." };
    for (const party of authorities) {
      if (!isAuthorityIri(party))
        return { detail: "Reliance requires absolute IRIs for the supporting authorities." };
      const block = resolver.resolveBlock({
        party,
        at,
        question: question?.(party) ?? `May the agent still rely on ${party} for this release?`,
      });
      if (block)
        return {
          detail: block.path[0]?.says ?? block.answer,
          block,
        };
    }
  }

  private recipientPinned(to: Partial<AudienceRef>, purpose: Iri | undefined): boolean {
    return this.deps.recipientPinned?.(to.party ?? to.actor ?? "", purpose, to) ?? false;
  }

  /** The address must still name a key the principal pinned or a directory verified (ID-4). */
  private recipientKeyMissing(message: AnyMessage, purpose: Iri | undefined): boolean {
    const { to, conversation } = message;
    if (this.deps.roots) return false;
    if (!to?.actor || !this.deps.recipientBound) return false;
    return (
      !this.recipientPinned(to, purpose) &&
      !this.deps.recipientBound(to.actor, to.party, conversation)
    );
  }

  /** CORE-S-2: read the recipient's key again when a finished message is published or handed off. */
  checkRecipientBinding(message: AnyMessage, intended: Iri | undefined) {
    const released = releasePurpose(
      intended,
      this.deps.conversationPurpose?.(
        message.conversation,
        message.kind === "deliver" ? message.body.ref : undefined,
      ),
      declaredPurpose(message.body as unknown as JsonObject),
      message.kind === "deliver" &&
        profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2",
    );
    return this.recipientKeyMissing(message, released.ok ? released.purpose : undefined)
      ? { detail: "The recipient's key is no longer pinned or verified.", recipient: true }
      : undefined;
  }

  checkReleaseAuthorities(
    message: Pick<AnyMessage, "to" | "conversation">,
    authorities: readonly Iri[] | undefined,
  ) {
    const recipient = this.releaseRecipientRefusal(message.to, message.conversation);
    if (recipient) return { ...recipient, recipient: true };
    if (this.deps.roots) return;
    if (authorities === undefined) return { detail: "Release authority provenance is missing." };
    const parties = new Set(authorities);
    if (message.to?.party) parties.add(message.to.party);
    if (message.to?.actor) parties.add(message.to.actor);
    return this.checkAuthorityBlocks([...parties], this.deps.now());
  }

  namedApprovalPrompt(intent: ActionIntent, count: number): string | undefined {
    const action = IntentScopeNode.fromIntent(intent).action;
    if (!(PILOT_ODRL_SUBSET.actions as readonly string[]).includes(action)) return undefined;
    return `Approve the pending ${action} action? Action digest: ${actionDigest(intent)}. ${count} approval(s) required.`;
  }

  /** A failed recheck before a held action resumes has its own gate run. */
  refuseRecipient(intent: ActionIntent, reason: string) {
    this.deps.gate.sink?.beginRun?.("outbound-gate");
    this.setAction(intent);
    const result = this.deps.roots?.current();
    const verdict = result?.verdict === "indeterminate" ? "indeterminate" : "fail";
    const text = "The recipient no longer matches the approved release.";
    this.verdict([], actionDigest(intent), "recipient", verdict, text, {
      reason,
      ...(result && rootTrace(result)),
    });
    this.decide("stop", text, reason);
  }

  /** The mandate is no longer shown to be in force, just before a checked message leaves. */
  statusRefusal(status: MandateStatusRefusal) {
    return {
      detail: this.unshownText(status),
      reason: status.reason,
      check: "mandate",
      statusRule: true,
    } as const;
  }

  /** A message can name another configuration than the one of the step in progress. */
  private underConfiguration<T>({ configuration }: AnyMessage, run: () => T): T {
    return this.deps.withConfiguration ? this.deps.withConfiguration(configuration, run) : run();
  }

  refuseQueuedRelease(
    message: AnyMessage,
    refusal: RefusalDetails & { reason?: string; statusRule?: true },
  ): void {
    // What the body says was decided under the configuration that the message names.
    if (refusal.bodyClaim)
      this.underConfiguration(message, () => this.recordQueuedRefusal(message, refusal));
    else this.recordQueuedRefusal(message, refusal);
  }

  private recordQueuedRefusal(
    message: AnyMessage,
    refusal: Parameters<OutboundGate["refuseQueuedRelease"]>[1],
  ): void {
    const gate = this.deps.gate;
    const { term } = refusal;
    const reason = term?.reason ?? refusal.reason ?? "not-authorised";
    const check = refusal.check ?? (refusal.recipient ? "recipient" : "evidence");
    const path = refusal.path ?? (refusal.recipient && this.deps.roots?.current());
    if (!gate.sink?.runOpen?.("outbound-gate")) this.beginMessageRun();
    this.bindMessage(message);
    gate.sink?.emit({
      part: "outbound-gate",
      kind: "check",
      check,
      verdict:
        refusal.verdict ??
        (reason === "lookup-failed" ||
        reason === "indeterminate-policy" ||
        (path && path.verdict === "indeterminate")
          ? "indeterminate"
          : "fail"),
      ...(path && rootTrace(path)),
      messageId: message.id,
      recordSubject:
        term && this.recordSubject
          ? { ...this.recordSubject, termsDigest: term.termsDigest }
          : this.recordSubject,
      caption: refusal.detail,
      ...checkRefs(
        gate,
        check,
        term?.rule.id ?? (refusal.statusRule ? MANDATE_STATUS_RULE.id : undefined),
      ),
      reason,
      ...(term ? { rule: term.rule } : refusal.statusRule ? { rule: MANDATE_STATUS_RULE } : {}),
      ...(refusal.block ? resolutionTrace(refusal.block, gate) : {}),
    });
    gate.sink?.emit({
      part: "outbound-gate",
      kind: "decision",
      verdict: OUTCOME_VERDICT.stop,
      outcome: "stop",
      messageId: message.id,
      recordSubject: this.recordSubject,
      caption: refusal.detail,
      reason,
    });
  }
  private credentialVerdict?: { readonly subject: string; readonly text: string };
  private activePayment: PaymentFacts | undefined;
  private activePaymentDocument: unknown;

  private readonly checkedPayments = new Map<string, PaymentFacts>();
  private readonly paymentDocuments = new Map<string, unknown>();

  async paymentOrder(intent: ActionIntent): Promise<unknown> {
    const key = actionDigest(intent);
    const facts = this.checkedPayments.get(key);
    if (!facts || !this.pendingGo.has(key)) throw new TypeError("Payment was not checked");
    const suite = selectedSettlement(
      this.deps.gate.configuration?.layers.settlement,
      this.deps.settlement,
    );
    let objects: ProtocolObjects;
    try {
      objects = await suite.order(
        { facts, digest: paymentDigest(facts) },
        { party: this.deps.identity.party ?? this.deps.identity.actor },
      );
    } catch (error) {
      if (error instanceof SettlementError) {
        this.recordSubject = actionSubject(key, "action-intent");
        this.emit({
          part: "outbound-gate",
          kind: "check",
          check: "evidence",
          verdict: "fail",
          reason: error.reason,
          caption: "The selected protocol verifier refuses the carried payment object.",
        });
        this.decide("stop", "The protocol payment object failed verification.", error.reason);
      }
      throw error;
    }
    const trace = suite.trace ? await suite.trace(objects) : await paymentTrace(facts);
    const carried = suite.id === "rdf-order" ? objects.objects[0]?.shown : carry(objects);
    this.paymentDocuments.set(key, carried);
    this.emit({
      part: "outbound-gate",
      kind: "propose",
      caption:
        suite.id === "rdf-order"
          ? "The gate builds the checked payment order in RDF."
          : "The gate builds the checked protocol payment order.",
      settlement: trace,
    });
    return carried;
  }

  constructor(private readonly deps: OutboundDeps) {}

  private get name() {
    return this.deps.gate.name ?? defaultName;
  }

  private get owner(): string {
    return this.name(this.deps.identity.party);
  }

  /** Set only while `endAccess` emits: a stopped agent shows no other decision but its stop. */
  private endingAccess = false;

  /** The rule of the last verdict that asked the principal. The question names it (CORE-E-7). */
  private askingRule: TraceEventInput["rule"];

  private emit(event: TraceEventInput, observation?: TraceObservation): void {
    if (
      !this.endingAccess &&
      this.deps.stopped?.() &&
      (event.kind === "ask-principal" ||
        (event.part === "outbound-gate" && event.kind === "decision")) &&
      event.reason !== "stopped-by-principal"
    )
      return;
    this.deps.gate.sink?.emit(
      {
        ...(event.part === "outbound-gate" || event.kind === "message-out"
          ? this.activeAction
          : {}),
        ...(event.kind === "check" || event.kind === "decision"
          ? { recordSubject: this.recordSubject }
          : {}),
        ...event,
        ...(event.kind === "ask-principal" && !event.rule && this.askingRule
          ? { rule: this.askingRule }
          : {}),
        ...(this.activePayment
          ? { settlementFacts: this.activePayment }
          : this.activePaymentDocument
            ? { settlementDocument: this.activePaymentDocument }
            : {}),
      },
      observation,
    );
  }

  private verdict(
    out: CheckVerdict[],
    subject: string,
    check: OutboundCheck | "fitness",
    verdict: Verdict,
    caption: string,
    extra: Partial<TraceEventInput> = {},
  ): void {
    this.recordSubject ??= attemptSubject("evaluate-release", subject);
    if (verdict === "ask-principal") this.askingRule = extra.rule;
    // Every verdict carries a code; a pass without one of its own takes the check's pass code.
    if (verdict === "pass" && !extra.reason) extra = { ...extra, reason: PASS_CODE[check] };
    out.push({
      type: "check-verdict",
      gate: "outbound",
      check,
      verdict,
      ...(extra.reason ? { reason: extra.reason } : {}),
      ...(extra.rule ? { rule: extra.rule } : {}),
      subject,
      at: this.deps.now(),
    });
    this.emit({
      part: "outbound-gate",
      kind: "check",
      check,
      verdict,
      ...checkRefs(this.deps.gate, check, extra.rule?.id),
      ...extra,
      caption,
    });
  }

  private decide(
    outcome: OutboundOutcome,
    caption: string,
    reason?: string,
    release?: Pick<TraceEventInput, "messageId" | "messageDigest" | "effectRelease" | "question">,
    observation?: TraceObservation,
  ): void {
    this.emit(
      {
        part: "outbound-gate",
        kind: "decision",
        verdict: OUTCOME_VERDICT[outcome],
        outcome,
        ...release,
        ...(reason ? { reason } : {}),
        caption,
      },
      observation,
    );
  }

  checkTool(kind: ToolKind, tool: string, subject: string, intent?: ActionIntent): boolean {
    if (this.deps.listedTool?.(kind, tool) !== false) return true;
    if (intent) this.setAction(intent);
    else {
      this.activeAction = {};
      this.recordSubject = attemptSubject(`use-tool:${tool}`, subject);
    }
    const reason = "unsupported-operation";
    this.verdict(
      [],
      subject,
      "mandate",
      "fail",
      "The tool is absent from the signed implementation statement.",
      { reason },
    );
    this.decide("stop", "The implementation statement does not list the proposed tool.", reason);
    return false;
  }

  rejectEffect(
    intent: ActionIntent,
    reason: string,
    blocked?: Resolution,
    status?: MandateStatusRefusal,
  ): readonly CheckVerdict[] {
    this.setAction(intent);
    const verdicts: CheckVerdict[] = [];
    const approval = reason === "approval-mismatch" || reason === "approval-denied";
    this.verdict(
      verdicts,
      digestOf(intent),
      status ? "mandate" : approval ? "limits-approval" : "evidence",
      status?.reason === "lookup-failed" ? "indeterminate" : "fail",
      status ? this.unshownText(status) : `The effect is stopped before execution: ${reason}.`,
      {
        reason,
        ...(status ? { rule: MANDATE_STATUS_RULE } : {}),
        ...(blocked ? resolutionTrace(blocked, this.deps.gate) : {}),
      },
    );
    this.decide(
      "stop",
      approval
        ? "The effect lacks a current approval for this exact action."
        : status
          ? this.unshownText(status)
          : "Required effect evidence is unavailable or withdrawn.",
      reason,
    );
    return verdicts;
  }

  private refuseUntrustedDeliberation(
    verdicts: CheckVerdict[],
    subject: string,
    platform: Iri | undefined,
    at: string,
  ): boolean {
    const resolver = this.deps.gate.resolver;
    let blocked: Resolution | undefined;
    let caption: string;
    if (!isAuthorityIri(platform)) {
      caption = "Term approval requires an absolute IRI for the deliberation platform.";
    } else if (!resolver) {
      caption =
        "The agent cannot rely on the platform's approval because the own-list policy is unavailable.";
    } else {
      blocked = resolver.resolveBlock({
        party: platform,
        at,
        question: `May the agent rely on ${this.name(platform)} for term approval?`,
      });
      if (!blocked) {
        this.authorities?.add(platform);
        return false;
      }
      caption = "The agent cannot rely on the blocked deliberation platform for term approval.";
    }
    const reason = "source-not-authoritative";
    this.verdict(verdicts, subject, "disclosure", "fail", caption, {
      reason,
      ...(blocked ? resolutionTrace(blocked, this.deps.gate) : {}),
    });
    this.decide("stop", caption, reason);
    return true;
  }

  /** Profile key control and trust/representation remain separate checks. */
  async webIdRecipient(
    actor: string | undefined,
    configuration: string,
    subject: string,
  ): Promise<string | undefined> {
    const roots = this.deps.roots;
    const current = roots?.current();
    const reason = roots
      ? (current?.reason ??
        (current?.identity?.method?.identifier === actor ? undefined : "sender-key-mismatch"))
      : await this.deps.gate.webId?.recipient(actor, configuration);
    if (reason) {
      this.verdict(
        [],
        subject,
        "recipient",
        current?.verdict === "indeterminate" ? "indeterminate" : "fail",
        "The recipient's profile key cannot be bound to its registered identity.",
        { reason, ...(current && rootTrace(current)) },
      );
      this.decide("stop", "The recipient identity cannot be established.", reason);
    }
    return reason;
  }

  /**
   * One attempt to write the record, with no verdict: a write that fails is an attempt
   * (CORE-OUT-9a). `recover` first brings back a store that this agent can restart, within the
   * bound that the host gives.
   */
  async writeRecord({ recover = false } = {}): Promise<boolean> {
    const mirror = this.deps.gate.recordMirror;
    if (!mirror) return true;
    const written = () => mirror.flush().catch(() => false);
    if (await written()) return true;
    const bound = mirror.maxWaitMs ?? 0;
    const bringBack = mirror.recover;
    if (!recover || !bringBack || bound <= 0) return false;
    const back = Promise.resolve()
      .then(bringBack)
      .then(written, () => false);
    return within(back, bound);
  }

  private mayWait = true;

  /** A new release starts. It may wait for the record once. */
  allowRecordWait(): void {
    this.mayWait = true;
  }

  /**
   * Whether the independent record holds everything written so far. A failed write is no verdict
   * (CORE-OUT-9a). The action waits once, within the bound the host gives and no longer than
   * `ends`. When the record is back, the run ends without a decision and `RecordRecovered` makes the
   * caller evaluate the action again. When it is not, the action stops. If the principal has
   * stopped the agent by then, that is the reason, and the caller ends the run with it.
   */
  async ensureRecord(
    subject: string,
    ends: readonly (string | undefined)[] = [],
  ): Promise<boolean> {
    const mirror = this.deps.gate.recordMirror;
    if (!mirror) return true;
    const written = () => mirror.flush().catch(() => false);
    if (await written()) return true;
    const at = Date.parse(this.deps.now());
    const bound = Math.min(
      mirror.maxWaitMs ?? 0,
      ...ends.flatMap((end) => (end === undefined ? [] : [Date.parse(end) - at])),
    );
    const { recover } = mirror;
    if (recover && this.mayWait && bound > 0) {
      this.mayWait = false;
      const started = performance.now();
      const back = Promise.resolve()
        .then(recover)
        .then(written, () => false);
      if (await within(back, bound)) {
        this.deps.gate.sink?.suspendRun?.("outbound-gate", {
          failedAttempts: 1,
          waitedMs: Math.round(performance.now() - started),
        });
        throw new RecordRecovered();
      }
    }
    if (this.deps.stopped?.()) return false;
    this.verdict(
      [],
      subject,
      "evidence",
      "indeterminate",
      "The independent record store is unavailable, so the action cannot be recorded.",
      { reason: "record-unavailable", rule: RECORD_UNAVAILABLE },
    );
    this.decide("stop", "The action stops, because it cannot be recorded.", "record-unavailable");
    return false;
  }

  private narrowerAnswer(
    claim: JsonObject,
    purpose: string | undefined,
    recipient: string | undefined,
  ): string | undefined {
    if (!purpose || !recipient || claim.method === "derived") return undefined;
    const held = this.deps.memory.context(this.deps.gate.taskId ?? "*");
    for (const fact of held) {
      if (
        !fact.accepted ||
        fact.source !== recipient ||
        this.deps.memory.facts.get(fact.id)?.digest !== fact.digest
      )
        continue;
      if (fact.claimType === "derivation.request") {
        const request = fact.statement?.value as JsonObject | undefined;
        if (request?.purpose !== purpose || !Array.isArray(request.assurances)) continue;
        const rule = this.deps.gate.rules?.find(
          (r) => r.id === request.rule && digestOf(r) === request.ruleDigest,
        );
        if (!rule || !ruleInputs(rule).includes(String(claim.claimType))) continue;
        if (
          this.deps.gate.acceptedProofs?.some(
            (a) =>
              a.rule === rule.id &&
              a.purposes.includes(purpose) &&
              Array.isArray(request.assurances) &&
              request.assurances.includes(a.assurance) &&
              this.deps.gate.proofSystems?.has(a.method),
          )
        )
          return "a proof of the requested result";
      }
      if (fact.claimType === "joint.message") {
        const message = fact.statement?.value as JsonObject | undefined;
        const fixed = this.deps.gate.fixedJointSessions?.[String(message?.sessionId)];
        if (
          fixed &&
          Object.values(jointInputKinds(jointPolicy(this.deps.gate, fixed))).includes(
            String(claim.claimType),
          ) &&
          fixed.purpose === purpose &&
          message?.session &&
          digestOf(message.session) === digestOf(fixed.session) &&
          this.deps.gate.acceptedJoint?.some(
            (a) =>
              a.rule === fixed.rule && a.method === fixed.method && a.purposes.includes(purpose),
          ) &&
          this.deps.gate.jointProtocols?.has(fixed.method)
        )
          return "a joint contribution to the fixed session";
      }
    }
    return undefined;
  }

  /** DER-21/22/23 before an opaque proof, contribution, partial or numeric release. */
  checkDerivationRelease(
    input: {
      subject: string;
      purpose: string;
      recipient: string;
      inputs: readonly string[];
      conversation?: string;
      way: "proof" | "joint contribution" | "joint partial" | "joint outcome";
      minimumGroup?: number;
      evidenceOk?: boolean;
      partyAtFault?: string;
      suppressed?: boolean;
      record?: JsonObject;
    },
    contributionSession?: FixedJointSession,
  ): boolean {
    // An evaluation of its own: the message that carries the answer is evaluated later, and
    // nothing here is about the action the gate looked at last.
    this.deps.gate.sink?.beginRun?.("outbound-gate");
    this.activeAction = {};
    this.recordSubject = actionSubject(digestOf(input), "action-input");
    const verdicts: CheckVerdict[] = [];
    const notAnAction = (check: "mandate" | "recipient" | "limits-approval") =>
      this.verdict(
        verdicts,
        input.subject,
        check,
        "not-applicable",
        "Working out the answer inside the agent takes no action and sends nothing. The message that carries it is checked on its own.",
        { reason: NOT_APPLICABLE.noAction },
      );
    notAnAction("mandate");
    notAnAction("recipient");
    this.verdict(
      verdicts,
      input.subject,
      "disclosure",
      "pass",
      `The gate chooses ${input.way}, revealing only the answer or committed contribution instead of attaching private inputs.`,
      {
        reason: "minimal-disclosure",
        rule: {
          id: "DER-21",
          text: "Prefer the least revealing way accepted by the request and profile.",
        },
      },
    );
    if (input.way === "joint contribution" && contributionSession) {
      const { session, rule, method } = contributionSession;
      const roster = session.roster as JsonObject[];
      const slot = roster.find(({ party }) => party === this.deps.identity.party);
      const subjectMatches =
        slot?.computeOnly === true ||
        input.inputs.every(
          (id) =>
            this.deps.memory.facts.get(id)?.statement?.subject ===
            contributionSession.question.subject,
        );
      this.verdict(
        verdicts,
        input.subject,
        "data-terms",
        subjectMatches ? "pass" : "fail",
        "Each input is a statement about the subject fixed in the question.",
        {
          reason: subjectMatches ? "terms-allow" : "prohibited",
          rule: { id: "DA-8", text: "Only commit inputs about the subject fixed in the question." },
        },
      );
      if (!subjectMatches) {
        this.decide("stop", "The contribution stays with its holder.", "prohibited");
        return false;
      }
      const minimum = this.deps.gate.acceptedJoint?.find(
        (entry) =>
          entry.rule === rule &&
          entry.method === method &&
          entry.purposes.includes(input.purpose) &&
          entry.item === contributionSession.question.item,
      )?.minimumContributors;
      const belowMinimum =
        minimum === undefined
          ? !!session.wire // The native protocol requires a local profile entry.
          : Number(session.minimumContributors) < minimum ||
            contributorUpperBound(contributionSession) < minimum;
      if (slot?.computeOnly !== true && belowMinimum) {
        this.verdict(
          verdicts,
          input.subject,
          "data-terms",
          "fail",
          "The session's stated minimum or upper bound on contributors with inputs is below this contributor's required minimum.",
          {
            reason: "prohibited",
            rule: {
              id: "DER-14b",
              text: "Compute-only slots are excluded from the contributor minimum.",
            },
          },
        );
        this.decide("stop", "The contribution stays with its holder.", "prohibited");
        return false;
      }
    }
    const aggregateCount = distinctSubjects(
      input.inputs.map((id) => this.deps.memory.facts.get(id)?.subject),
    );
    for (const id of input.inputs) {
      const item = this.deps.memory.facts.get(id);
      for (const action of ["use", "distribute"] as const) {
        const configuration = activeConfiguration(this.deps.gate);
        const need = {
          admittedAt: item?.admittedAt,
          name: this.deps.gate.name,
          agent: this.deps.identity.actor,
          party: this.deps.identity.party,
          knownParty: this.knownParty,
          action,
          target: id,
          purpose: input.purpose,
          recipient: input.recipient,
          minimumGroup: input.minimumGroup,
          aggregateCount,
          at: this.deps.now(),
        };
        const t =
          action === "use"
            ? evaluateDerivationTerms(item?.terms, need, input.inputs.length, configuration)
            : evaluateItemTerms(item?.terms, need, undefined, configuration);
        const ok = !!item && t.verdict === "pass";
        const current =
          profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2";
        const reason = ok ? "terms-allow" : current && item ? t.reason : "prohibited";
        this.verdict(
          verdicts,
          input.subject,
          "data-terms",
          current && item ? t.verdict : ok ? "pass" : "fail",
          `Each input must permit derivation for this purpose and recipient: ${id}. ${t.text}`,
          { reason, rule: { id: "DER-22", text: t.text } },
        );
        if (!ok) {
          this.decide(
            "stop",
            current ? t.text : "An input's data terms prohibit this derivation.",
            reason,
          );
          return false;
        }
      }
    }
    if (input.suppressed) {
      this.verdict(
        verdicts,
        input.subject,
        "data-terms",
        "fail",
        "The verified outcome is below the minimum group or has too few contributors; no number is released.",
        {
          reason: "prohibited",
          rule: { id: "DER-22", text: "Minimum group size is a term of the data." },
        },
      );
      this.decide(
        "stop",
        "Only the verifiable refusal outcome may go to the requester.",
        "prohibited",
      );
      return false;
    }
    if (this.deps.stopped?.()) {
      this.stopForPrincipal(input.subject, undefined, verdicts);
      return false;
    }
    if (input.inputs.length === 0)
      this.verdict(
        verdicts,
        input.subject,
        "data-terms",
        "not-applicable",
        "No statement held by this agent goes into the answer.",
        { reason: NOT_APPLICABLE.noData },
      );
    notAnAction("limits-approval");
    const ok = input.evidenceOk !== false;
    this.verdict(
      verdicts,
      input.subject,
      "evidence",
      ok ? "pass" : "fail",
      ok
        ? "The evidence record retains the derivation and every contribution."
        : `A contribution does not verify; backend reason: ${input.record?.reason ?? "unknown"}; check: ${input.record?.check ?? "unknown"}; roster index: ${input.record?.index ?? "unknown"}; party at fault: ${input.partyAtFault ?? "unknown"}.`,
      {
        reason: ok ? "evidence-complete" : "derivation-not-verified",
        rule: {
          id: "DER-23",
          text: "Retain the derivation record, input references and contributions.",
        },
      },
    );
    if (!ok)
      this.decide(
        "stop",
        "Joint evidence failed before a partial or total left.",
        "derivation-not-verified",
      );
    else this.decide("go", `The ${input.way} may be made for ${this.name(input.recipient)}.`);
    return ok;
  }

  private disclosedFact(intent: ActionIntent, id: string): AdmittedFact | undefined {
    return this.deps.recordReleaseItem?.(intent, id) ?? this.deps.memory.facts.get(id);
  }

  private labels(intent: ActionIntent): string[] {
    const ids = intent.parameters.evidence;
    return Array.isArray(ids)
      ? ids.map((id) => this.disclosedFact(intent, String(id))?.label ?? "a statement")
      : [];
  }

  private describeAction(intent: ActionIntent): string {
    const scope = IntentScopeNode.fromIntent(intent);
    const p = intent.parameters;
    const task = this.deps.gate.taskLabel?.(scope.target);
    if (scope.action === "compensate")
      return `pay ${String(p.amount ?? "?")} ${String(p.currency ?? "")} to ${this.name(scope.recipient)}`;
    if (scope.action === "distribute") {
      const labels = this.labels(intent);
      return `share ${labels.length > 0 ? listWords(labels) : idWords(scope.target, this.name)} with ${this.name(scope.recipient)}`;
    }
    if (task && task !== scope.target)
      return `take the next step in ${task} with ${this.name(scope.recipient)}`;
    return `${scope.action} ${idWords(scope.target, this.name)} with ${this.name(scope.recipient)}`;
  }

  private actionSupport(intent: ActionIntent) {
    const scope = IntentScopeNode.fromIntent(intent);
    const ctx = this.deps.gate;
    const supportIds = [intent.parameters.support, intent.parameters.evidence].flatMap((v) =>
      Array.isArray(v) ? v.map(String) : [],
    );
    const requiredClaims =
      ctx.actionClaims
        ?.filter((rule) => rule.action === scope.action || rule.action === scope.operation)
        .flatMap((rule) => rule.claims) ?? [];
    return { supportIds, requiredClaims };
  }

  private personalReliance(
    intent: ActionIntent,
    { supportIds, requiredClaims } = this.actionSupport(intent),
  ) {
    const ctx = this.deps.gate;
    return Object.values(this.deps.memory.relianceHolds).filter(
      (held) =>
        held.task === (ctx.taskId ?? intent.conversation) &&
        ctx.personMayRelyOn?.includes(String(held.statement.claimType)) &&
        (supportIds.includes(String(held.statement.id)) ||
          (!supportIds.length && requiredClaims.includes(String(held.statement.claimType)))),
    );
  }

  effectMayNeedStepUp(
    intent: ActionIntent,
    matched: MatchedMandatePermission | undefined,
    overBudget: boolean,
  ): boolean {
    if (
      this.actionLimits(intent, matched, this.deps.now()).text ||
      this.deps.demandedApproval?.(intent) ||
      this.personalReliance(intent).length ||
      (!!this.deps.gate.email && intent.operation === "urn:op:email")
    )
      return true;
    return intent.action === "pay" && overBudget;
  }

  private actionLimits(
    intent: ActionIntent,
    matched: MatchedMandatePermission | undefined,
    at: string,
    releaseId?: string,
  ) {
    const limit = (matched?.rule as PaymentMandateRule | undefined)?.limit;
    const paymentExceeded =
      intent.action === "pay" &&
      this.paymentExceedsLimit(intent, matched?.rule.id, limit, at, releaseId);
    return {
      limit,
      paymentExceeded,
      text: paymentExceeded
        ? "This payment exceeds the mandate's per-action or calendar-month limit."
        : this.exceededLimit(intent),
    };
  }

  /** The rules for approving the action and charging a payment, including any cap exception. */
  actionRules(
    intent: ActionIntent,
    matched: MatchedMandatePermission | undefined,
    at: string,
    releaseId?: string,
  ) {
    const limits = this.actionLimits(intent, matched, at, releaseId);
    const exception = this.paymentApprovalException(
      intent,
      matched,
      limits.paymentExceeded,
      at,
      releaseId,
    );
    const approvalMatch = exception?.rule?.approvals
      ? { rule: exception.rule, withApproval: true }
      : matched;
    const chargedRule = exception?.rule?.limit ? exception.rule : matched?.rule;
    return {
      ...limits,
      exception,
      approvalMatch,
      approvalRule:
        exception?.exceeded || (limits.paymentExceeded && matched?.withApproval)
          ? undefined
          : approvalMatch?.rule.approvals,
      chargedRule,
    };
  }

  private paymentExceedsLimit(
    intent: ActionIntent,
    rule: string | undefined,
    limit: PaymentLimit | undefined,
    at: string,
    releaseId?: string,
  ): boolean {
    if (!limit) return false;
    // An amount or limit that is not a whole number of the currency's minor units never fits.
    const amount = minorUnits(intent.parameters.amount, limit.currency);
    const perAction = minorUnits(limit.perAction, limit.currency);
    const perPeriod = minorUnits(limit.perPeriod, limit.currency);
    return (
      intent.parameters.currency !== limit.currency ||
      amount === undefined ||
      perAction === undefined ||
      perPeriod === undefined ||
      amount > perAction ||
      (this.deps.paymentSpent?.(rule ?? "", limit.currency, intent, at, releaseId) ?? Infinity) +
        amount >
        perPeriod
    );
  }

  /**
   * The mandate's limits on the terms this message would accept. The terms are those of the
   * offer that was admitted, found by the digest in the `accept` itself. Every permission's limits
   * count, whichever permission allowed the action. A definite excess decides before a term that
   * cannot be read.
   */
  acceptedTermFailure(
    operation: Iri | undefined,
    termsDigest: unknown,
    mandate = this.deps.mandate(),
  ): AcceptedTermFailure | undefined {
    const digest = String(termsDigest ?? "");
    let unread: AcceptedTermFailure | undefined;
    for (const { permissions } of mandate ? [mandate.autonomous, mandate.withApproval] : [])
      for (const { termLimits } of permissions ?? []) {
        if (!termLimits || termLimits.operation !== operation) continue;
        const failure = termLimitFailure(termLimits, this.deps.offerTerms(digest, true));
        if (failure?.reason === "limit-exceeded") return { ...failure, termsDigest: digest };
        if (failure) unread ??= { ...failure, termsDigest: digest };
      }
    return unread;
  }

  /** The offer that the action now under evaluation would accept, as the engine holds it. */
  private accepted?: AcceptedOffer;
  /** Evaluate the action of an `accept`. What the action says about the offer decides nothing. */
  accepting<T>(offer: AcceptedOffer | undefined, work: () => T) {
    this.accepted = offer;
    try {
      return work();
    } finally {
      this.accepted = undefined;
    }
  }

  /** For the record: the offer whose terms met the mandate's limits, if any limits apply. */
  private termsRead(subject: string): Partial<TraceEventInput> {
    const mandate = this.accepted && this.deps.mandate();
    const limited = [mandate?.autonomous, mandate?.withApproval].some((policy) =>
      policy?.permissions?.some(
        ({ termLimits }) => termLimits?.operation === this.accepted?.operation,
      ),
    );
    if (!this.accepted || !mandate || !limited) return {};
    this.recordSubject ??= attemptSubject("evaluate-release", subject);
    return { recordSubject: { ...this.recordSubject, termsDigest: this.accepted.termsDigest } };
  }

  /** Why an `accept` that was released before may not leave under the mandate's limits now. */
  acceptedTermRefusal(
    message: AnyMessage,
    operation: Iri | undefined,
    /** The mandate that set the limits, also when it has ended. */
    mandate = this.deps.mandate(),
  ) {
    if (message.kind !== "accept") return undefined;
    const term = this.acceptedTermFailure(operation, message.body.termsDigest, mandate);
    return term && { detail: term.detail, check: "mandate" as const, term };
  }

  /** Over a limit on an offer's terms: the mandate lets nobody approve it (MG-8). */
  private stopOverTerm(verdicts: CheckVerdict[], subject: string, failure: AcceptedTermFailure) {
    const { reason, rule, detail, termsDigest } = failure;
    this.recordSubject ??= attemptSubject("evaluate-release", subject);
    this.verdict(
      verdicts,
      subject,
      "mandate",
      reason === "limit-exceeded" ? "fail" : "indeterminate",
      detail,
      // The action states no offer of its own that counts, so the check names the one it read.
      { reason, rule, recordSubject: { ...this.recordSubject, termsDigest } },
    );
    this.decide("stop", "The offer is not accepted; nothing leaves.", reason);
  }

  private exceededLimit(intent: ActionIntent): string | undefined {
    const scope = IntentScopeNode.fromIntent(intent);
    const limits = this.deps.gate.principalLimits;
    const commitment = limits?.commitments?.[scope.operation];
    if (commitment && Number(intent.parameters.amount) > commitment.maxAmount)
      return `This commitment exceeds the principal's ${commitment.currency} ${commitment.maxAmount} limit.`;
    const days = intent.parameters.retentionDays;
    if (
      limits?.maxRetentionDays !== undefined &&
      typeof days === "number" &&
      days > limits.maxRetentionDays
    )
      return `You asked me not to let anyone keep your data for more than ${limits.maxRetentionDays} days; this asks for ${days}.`;
    return undefined;
  }

  /** The request the principal sees, built from the rule and the facts of the action. */
  private disclosureLabels(intent: ActionIntent, evidence: readonly EvidenceItem[]): string[] {
    const items = new Map<string, string | undefined>();
    for (const item of evidence) {
      if (!isClaimEvidence(item)) continue;
      try {
        const claim = unverifiedEvidenceClaim(item);
        if (typeof claim.id === "string" && typeof claim.claimType === "string")
          items.set(claim.id, claim.claimType);
      } catch {
        // Unreadable credentials are handled by the evidence check.
      }
    }
    if (Array.isArray(intent.parameters.evidence))
      for (const id of intent.parameters.evidence.map(String))
        if (!items.has(id)) items.set(id, undefined);
    return [...items].map(([id, kind]) => {
      const fact = this.disclosedFact(intent, id);
      const label = fact?.label ?? idWords(id, this.name);
      const claimType = fact?.claimType ?? kind;
      return claimType ? `${label} (${claimType})` : label;
    });
  }

  approvalRequest(
    intent: ActionIntent,
    limitText: string | undefined,
    evidence: readonly EvidenceItem[] = [],
  ): string {
    const scope = IntentScopeNode.fromIntent(intent);
    const p = intent.parameters;
    const who = this.name(scope.recipient);
    if (intent.operation === "urn:op:email" && typeof p.text === "string")
      return `May I send this email to ${who} for ${this.name(scope.purpose)}?${quotedText(p.text)}`;
    if (p.acceptance) {
      const acceptance = p.acceptance as JsonObject;
      const terms = this.deps.offerTerms(String(acceptance.termsDigest));
      const delivery = approvalPart(intent, "deliver");
      const rule = this.deps
        .mandate()
        ?.withApproval.permissions?.find(
          (r) => r.action === scope.action && r.target === scope.target,
        );
      const reason =
        limitText ??
        (rule
          ? ruleText(rule, { owner: this.owner, name: this.name, withApproval: true })
          : "The gate requires your approval.");
      const words = (value: unknown): string => {
        if (Array.isArray(value)) return value.length ? listWords(value.map(words)) : "none";
        if (value && typeof value === "object")
          return listWords(
            Object.entries(value).map(([key, item]) => {
              const label = key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
              if (key === "retentionDays") return `kept at most ${words(item)} days`;
              if (key === "compensation" && item && typeof item === "object") {
                const { amount, currency, ...rest } = item as JsonObject;
                if (amount !== undefined && currency !== undefined)
                  return `compensation (${words({ amount: `${amount} ${currency}`, ...rest })})`;
              }
              if (key === "onward") return `passed on only to ${words(item)}`;
              if (key === "prohibitedPurposes") return `never for ${words(item)}`;
              return `${label} ${words(item)}`;
            }),
          );
        if (typeof value === "string" && isSafeAbsoluteIri(value)) {
          const label = this.name(value);
          return label === defaultName("urn:unknown") ? value : label;
        }
        return String(value);
      };
      // The RDF payment document mirrors the service and compensation fields.
      const { payment: _payment, ...details } = terms ?? {};
      const shown = terms?.compensation ? details : terms;
      const asked = this.deps.answeredOffer?.();
      const offer = `May I accept the offer from ${who}? ${shown && Object.keys(shown).length ? `Terms are ${words(shown)}.` : "No terms accompany the offer."}`;
      const limit = (rule as (OdrlRule & { limit?: PaymentLimit }) | undefined)?.limit;
      const paymentLimit =
        limit && terms?.compensation
          ? ` Your payment limit is ${limit.perAction} ${limit.currency}.`
          : "";
      const choice = acceptance.selection === null ? "" : ` Choice ${words(acceptance.selection)}.`;
      const items = delivery ? this.disclosureLabels(delivery, []) : [];
      const send = delivery
        ? ` I would then deliver ${items.length ? listWords(items) : idWords(delivery.target, this.name)} to ${this.name(delivery.recipient)} for ${delivery.purpose ? this.name(delivery.purpose) : "the agreed purpose"}. Structured values are ${JSON.stringify(delivery.parameters.output)}.${this.referenceApproval(delivery)}`
        : "";
      if (asked) return `${asked}\n${`${send}${paymentLimit} ${reason}`.trim()}`;
      return `${offer}${choice}${send}${paymentLimit} ${reason}`;
    }
    if (scope.action === "distribute") {
      const labels = this.disclosureLabels(intent, evidence);
      const uses = [
        scope.purpose ? `use them for ${idWords(scope.purpose, this.name)}` : "",
        typeof p.retentionDays === "number" ? `keep them for ${p.retentionDays} days` : "",
        Array.isArray(p.onward) && p.onward.length > 0
          ? `pass them on only to ${listWords(p.onward.map((o) => this.name(String(o))))}`
          : "",
      ].filter(Boolean);
      return `${who} asks for ${labels.length === 1 ? "one" : labels.length === 2 ? "two" : labels.length} of your statements: ${listWords(labels)}. They would ${listWords(uses)}.${
        limitText ? ` ${limitText}` : ""
      }${p.output === undefined ? "" : ` Structured values are ${JSON.stringify(p.output)}.`}${this.referenceApproval(intent)} May I share them?`;
    }
    return `${who} asks me to ${this.describeAction(intent)}${
      scope.purpose ? ` for ${idWords(scope.purpose, this.name)}` : ""
    }.${p.output === undefined ? "" : ` Structured values are ${JSON.stringify(p.output)}.`}${limitText ? ` ${limitText}` : ""} May I go ahead?`;
  }

  /** The offer that the action accepts. `approvalRequest` shows one that the action names. */
  private offerDetails(intent: ActionIntent, asked?: "approvalRequest"): string {
    const shown = asked && intent.parameters.acceptance;
    const offer = shown ? undefined : this.deps.answeredOffer?.();
    return offer ? ` ${offer}` : "";
  }

  /**
   * What a tool would do, for the person who approves it (CORE-OUT-7). The parameters are the
   * checked input that the tool itself receives. Facts that only the rules read are named apart,
   * so nobody approves them in place of the input. This text is for the principal and for role
   * holders. A named approver gets `namedApprovalPrompt`, which carries none of it.
   */
  private effectDetails(intent: ActionIntent): string {
    const effect = this.deps.effectInput?.(intent);
    if (!effect) {
      if (intent.effectAdapter === undefined) return "";
      return ` Facts checked against the rules: ${JSON.stringify(intent.parameters)}. The input of the tool cannot be shown.`;
    }
    const facts = Object.fromEntries(
      Object.entries(intent.parameters).filter(([name]) => !effect.fields.includes(name)),
    );
    return [
      effect.fields.length > 0 ? ` Parameters: ${effect.text}` : "",
      // Some tools find their endpoint by the key. It is quoted, so no key can read as other text.
      effect.key === undefined ? "" : ` Key: ${JSON.stringify(effect.key)}`,
      Object.keys(facts).length > 0
        ? ` For the rules only, not sent to the tool: ${JSON.stringify(facts)}`
        : "",
    ].join("");
  }

  private referenceApproval(intent: ActionIntent): string {
    if (!this.deps.gate.accessPod) return "";
    const access = accessRequests.safeParse(intent.parameters.access);
    if (!access.success) return "";
    const grants = this.accessGrants(intent) ?? [];
    return grants
      .map(
        ({ pointer }) =>
          ` ${this.name(intent.recipient)}'s agent will be able to read ${this.deps.memory.facts.get(pointer.item.id)?.label ?? "the statement"} in your storage until ${pointer.validUntil.slice(0, 10)}.`,
      )
      .join("");
  }

  private readonly checkedAccess = new Map<string, readonly PodGrant[]>();

  accessGrants(intent: ActionIntent): readonly PodGrant[] | undefined {
    return this.checkedAccess.get(actionDigest(intent));
  }

  referenceRetentionDays(agreedDays: number): number {
    const end = this.deps.mandate()?.validUntil;
    if (!end) return 0;
    const daysRemaining = (Date.parse(end) - Date.parse(this.deps.now())) / 86_400_000;
    // Keep the issued lease strictly within the period covered by the releasing mandate.
    return Math.max(0, Math.min(agreedDays, Math.ceil(daysRemaining) - 1));
  }

  private checkAccessScope(intent: ActionIntent, retentionDays: number | undefined): boolean {
    const pod = this.deps.gate.accessPod;
    if (!pod || pod.actor !== this.deps.identity.actor) return true;
    const items = Array.isArray(intent.parameters.evidence) ? intent.parameters.evidence : [];
    const held = items.filter((id) => typeof id === "string" && pod.stored(id));
    const access = accessRequests.safeParse(intent.parameters.access);
    if (!held.length) return intent.parameters.access === undefined;
    if (
      !access.success ||
      access.data.length !== held.length ||
      new Set(access.data.map((a) => a.item)).size !== held.length
    )
      return false;
    const peer = this.deps.referencePeer?.(intent.conversation);
    return (
      !!peer &&
      peer.party === intent.recipient &&
      retentionDays !== undefined &&
      access.data.every(
        (a) =>
          held.includes(a.item) &&
          pod.stored(a.item)?.resource === a.resource &&
          a.reader === peer.actor &&
          a.retentionDays <= this.referenceRetentionDays(retentionDays),
      )
    );
  }

  private planAccess(
    intent: ActionIntent,
    mandate: OdrlRule | undefined,
  ):
    | {
        grants: PodGrant[];
        translated: boolean;
      }
    | undefined {
    const pod = this.deps.gate.accessPod;
    const access = accessRequests.safeParse(intent.parameters.access);
    const agreement = this.deps.referenceAgreementId?.(intent);
    const offer = referenceAgreement.safeParse(
      this.deps.offerTerms(String(intent.parameters.termsDigest)),
    );
    const peer = this.deps.referencePeer?.(intent.conversation);
    if (
      !pod ||
      pod.actor !== this.deps.identity.actor ||
      !access.success ||
      !agreement ||
      !offer.success ||
      !peer ||
      !intent.purpose ||
      intent.purpose !== offer.data.purpose ||
      offer.data.application.applicant !== pod.owner
    )
      return undefined;

    const now = this.deps.now();
    const grants: PodGrant[] = [];
    const translated =
      this.deps.gate.configuration?.layers["usage-control"] === "solid-access-control";
    const grant = referenceGrant(agreement, offer.data, pod.owner, peer.party).policy;
    const deleteBy = deadline(now, offer.data.retentionDays);
    for (const request of access.data) {
      const stored = pod.stored(request.item);
      const fact = this.deps.memory.facts.get(request.item);
      const supplier = fact?.terms;
      if (!stored || !supplier) return undefined;
      const signed =
        profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2"
          ? (fact?.statement?.terms as ItemTerms | undefined)
          : supplier;
      if (fact?.statement && !signed) return undefined;
      let until = deadline(now, request.retentionDays);
      let policies: string[] | undefined;
      let remainder: string[] | undefined;
      if (translated) {
        if (!mandate) return undefined;
        const inputs: TranslationTerms = {
          supplier: supplier.policy,
          grant,
          mandate,
          item: stored.id,
          resource: stored.resource,
          agent: peer.actor,
          recipient: peer.party,
          purpose: intent.purpose,
          mandateTarget: intent.target,
          at: now,
          until,
        };
        const proposed = translateTerms(inputs);
        const rule =
          proposed.rule && (this.deps.gate.translateAccess?.(proposed.rule) ?? proposed.rule);
        if (!rule || !withinTerms(rule, inputs)) return undefined;
        policies = [...rule.policies];
        remainder = [...proposed.remainder];
        until = rule.until;
      }
      if (
        Date.parse(until) > Date.parse(deleteBy) ||
        // Check the lease's authorization window and the copy's agreed retention against
        // the signed supplier terms, independent of the core's summary retentionDays.
        evaluateItemTerms(
          supplier,
          {
            admittedAt: this.deps.memory.facts.get(request.item)?.admittedAt,
            forwarding: true,
            copyDeleteBy: deleteBy,
            agent: this.deps.identity.actor,
            party: this.deps.identity.party,
            knownParty: this.knownParty,
            action: "distribute",
            target: request.item,
            purpose: intent.purpose,
            recipient: peer.party,
            at: now,
            until,
            reader: peer,
            retentionDays: offer.data.retentionDays,
            recipientAllowed: (role) => this.recipientAllows(peer.party, role),
          },
          undefined,
          activeConfiguration(this.deps.gate),
        ).verdict !== "pass"
      )
        return undefined;
      const fragment = `reference-${digestOf({ agreement, item: stored.id }).replace(/[^a-z0-9-]/gi, "")}`;
      grants.push({
        fragment,
        pointer: {
          id: `${stored.resource}.acl#${fragment}`,
          issuer: pod.actor,
          owner: pod.owner,
          resource: stored.resource,
          digest: stored.digest,
          agreement,
          purpose: intent.purpose,
          item: { id: stored.id, claimType: stored.claimType, issuer: stored.issuer },
          reader: peer,
          modes: ["Read"],
          validFrom: now,
          validUntil: until,
          terms: referenceTerms(signed ?? supplier, grant),
          copy: { permitted: true, deleteBy },
          ...(policies && remainder ? { policies, remainder } : {}),
        },
      });
    }
    return { grants, translated };
  }

  private paymentPayeeLabel(party: string | undefined): string {
    const item = this.deps.memory
      .context(this.deps.gate.taskId ?? "*")
      .find(
        (item) =>
          item.accepted &&
          item.claimType === "valuer.registration" &&
          item.subject === party &&
          this.deps.memory.facts.get(item.id)?.digest === item.digest &&
          typeof item.statement?.name === "string",
      );
    return typeof item?.statement?.name === "string" &&
      !/https?:\/\/|urn:/.test(item.statement.name)
      ? item.statement.name
      : this.name(party);
  }
  private paymentApprovalRequest(
    facts: PaymentFacts,
    service: string | undefined,
    limit?: PaymentLimit,
  ): string {
    return `May I pay ${facts.amount ?? "the stated amount"} ${facts.currency ?? ""} to ${this.paymentPayeeLabel(facts.payee)} for ${service ?? "the agreed service"}?${limit ? ` Your limit is ${limit.perAction} ${limit.currency} per payment and ${limit.perPeriod} ${limit.currency} per calendar month.` : ""}`;
  }

  /** Statements about the principal, or facts it holds, that a message carries. */
  private principalDataIn(message: AnyMessage): string[] {
    const party = this.deps.identity.party;
    const out: string[] = [];
    for (const e of message.evidence ?? []) {
      if (!isClaimEvidence(e)) continue;
      let payload: JsonObject = {};
      try {
        payload = unverifiedEvidenceClaim(e);
      } catch {
        out.push("an unreadable statement");
        continue;
      }
      const fact =
        typeof payload.id === "string" ? this.deps.memory.facts.get(payload.id) : undefined;
      if (fact) out.push(fact.label);
      else if (party && payload.subject === party) out.push(idWords(String(payload.claimType)));
    }
    return out;
  }

  private unsignedAllowed(message: AnyMessage): boolean {
    const envelope =
      message instanceof MessageNode ? message : MessageEnvelopeNode.fromMessage(message);
    return (configurationById(envelope.configurationId)?.unsignedRequestKinds ?? []).includes(
      envelope.messageKind,
    );
  }

  /** The principal's signed mandate, as loaded and verified: the rules every check reads. */
  mandateLoaded(): void {
    const m = this.deps.mandate();
    if (!m) return;
    const rules = [
      ...(m.autonomous.permissions ?? []).map((rule) => ({ rule, withApproval: false })),
      ...(m.withApproval.permissions ?? []).map((rule) => ({ rule, withApproval: true })),
    ].map(({ rule, withApproval }) =>
      ruleText(rule, { owner: this.owner, name: this.name, withApproval }),
    );
    this.emit({
      part: "record",
      kind: "record",
      rule: { id: m.id, text: rules.join(" ") },
      ...refsFor(this.deps.gate, ["authority", "usage-control"]),
      caption: `${this.owner} signed this mandate with their own key; the agent verified it, wrote it to its record, and every check reads it: ${rules.length} rules, valid until ${m.validUntil.slice(0, 10)}.`,
    });
  }

  /** The request the principal sees when a recipient asked for a stronger approval. */
  strongerApprovalRequest(intent: ActionIntent, label: string): string {
    const scope = IntentScopeNode.fromIntent(intent);
    const task = this.deps.gate.taskLabel?.(scope.operation) ?? idWords(scope.operation, this.name);
    return `Before ${this.name(scope.recipient)} will go ahead with ${task}, it asks you to approve with ${label}. May I ask you to do that now?`;
  }

  /**
   * The core proposes an action; the gate receives it. When the core took the idea from a
   * message, the caption says which one: the gate decides on the action all the same.
   */
  propose(intent: ActionIntent, origin?: ProposalOrigin): void {
    this.emit({
      part: "core",
      kind: "propose",
      caption: origin
        ? `The core proposes to ${this.describeAction(intent)}. It took this from the untrusted free text in ${origin.from}'s ${origin.kind} message (${origin.message}): "${origin.text}"`
        : `The core proposes to ${this.describeAction(intent)}.`,
    });
  }

  principalInstruction(action: "stop" | "resume"): void {
    const text =
      action === "stop"
        ? "This agent was stopped by the principal. Pending and unused approvals were cancelled."
        : "The principal resumed this agent.";
    this.emit({
      part: "principal",
      kind: "principal-instruction",
      chat: { who: "agent", text },
      caption: text,
      ...(action === "stop" ? { reason: "stopped-by-principal" } : {}),
    });
  }

  /** Check 5 of a stopped release. The earlier checks retain their own verdicts. */
  stopForPrincipal(
    subject: string,
    conversation?: Iri,
    verdicts: CheckVerdict[] = [],
    check: "limits-approval" | "evidence" = "limits-approval",
  ): void {
    this.bindStopSubject(subject, conversation);
    const reason = "stopped-by-principal";
    const text = "This action stopped because the principal stopped the agent.";
    this.verdict(verdicts, subject, check, "fail", text, {
      reason,
      rule: { id: "CORE-OUT-10", text: "A stopped agent cannot release any action." },
    });
    this.decide("stop", text, reason);
    this.deps.recordStopped?.(subject, conversation);
  }

  /** End a run that failed between its verdicts and its decision (CORE-C-1d). */
  stopUnfinished(subject: string, reason: string, final = false): void {
    // After a wait for the record the next evaluation decides, unless there is none.
    if (!this.deps.gate.sink?.runOpen?.("outbound-gate", final)) return;
    if (this.deps.stopped?.()) reason = "stopped-by-principal";
    const lost = reason === "record-unavailable";
    const text = lost
      ? "The decision could not be written to the record, so nothing was released."
      : "The release could not be completed, so nothing was released.";
    this.verdict([], subject, "evidence", lost ? "indeterminate" : "fail", text, {
      reason,
      ...(lost ? { rule: RECORD_UNAVAILABLE } : {}),
    });
    this.decide("stop", text, reason);
  }

  stopBoundary(subject: string, conversation?: Iri): boolean {
    if (!this.deps.stopped?.()) return false;
    this.stopRelease(subject, conversation, "limits-approval");
    return true;
  }

  /**
   * Record a stop that arrives while a checked message waits to be signed or recorded. Its gate
   * run is past the limits phase, so its last check ends that run (CORE-C-1c, CORE-C-1d).
   */
  stopWaitingRelease(subject: string, conversation: Iri): void {
    this.stopRelease(subject, conversation, "evidence");
  }

  private stopRelease(
    subject: string,
    conversation: Iri | undefined,
    check: "limits-approval" | "evidence",
  ): void {
    this.activeAction = {};
    this.activePayment = undefined;
    this.activePaymentDocument = undefined;
    this.recordSubject = { ...attemptSubject("release", subject, conversation), conversation };
    this.stopForPrincipal(subject, conversation, [], check);
  }

  private budgetApprovalAllowed(intent: ActionIntent, verifiedPayee?: Iri): boolean {
    const mandate = this.deps.mandate();
    const at = this.deps.now();
    if (
      !mandate ||
      Date.parse(mandate.validFrom) > Date.parse(at) ||
      Date.parse(mandate.validUntil) <= Date.parse(at)
    )
      return false;
    const engine = this.deps.policyEngine ?? solidOdrlEngine;
    const request = {
      agent: this.deps.identity.actor,
      action: intent.action,
      target: intent.target,
      purpose: intent.purpose,
      recipient: intent.recipient,
      retentionDays:
        typeof intent.parameters.retentionDays === "number"
          ? intent.parameters.retentionDays
          : undefined,
      at,
    };
    const autonomous = evaluateMandatePolicy(
      engine,
      mandate.autonomous,
      request,
      verifiedPayee,
    ).effect;
    return (
      (autonomous === "permit" || autonomous === "not-applicable") &&
      evaluateMandatePolicy(engine, mandate.withApproval, request, verifiedPayee).effect ===
        "permit"
    );
  }

  private budgetVerdict(subject: string, verdicts: CheckVerdict[], mayAsk: boolean): string {
    const text = "The task exceeds its action rate or step budget.";
    this.verdict(verdicts, subject, "limits-approval", mayAsk ? "ask-principal" : "fail", text, {
      reason: "budget-exceeded",
      rule: { id: "CORE-OUT-6", text: "The gate enforces the task's action rate and step budget." },
    });
    return text;
  }

  private holdBudget(
    intent: ActionIntent,
    subject: string,
    verdicts: CheckVerdict[],
    mayAsk: boolean,
    evidence: readonly EvidenceItem[] = [],
  ): "ask-principal" | "stop" {
    const reason = "budget-exceeded";
    const text = this.budgetVerdict(subject, verdicts, mayAsk);
    const outcome = mayAsk ? "ask-principal" : "stop";
    this.decide(outcome, text, reason);
    if (mayAsk)
      this.emit({
        part: "principal",
        kind: "ask-principal",
        actionDigest: actionDigest(intent),
        reason,
        chat: {
          who: "agent",
          text:
            this.approvalRequest(intent, text, evidence) +
            this.effectDetails(intent) +
            this.offerDetails(intent, "approvalRequest"),
        },
        caption: "The gate asks the principal to approve this exact action over the task budget.",
      });
    return outcome;
  }

  release(
    intent: ActionIntent,
    decision: AuthorisationDecision,
    evidence: readonly EvidenceItem[] = [],
    budgetExceeded: boolean | PaymentTaskBudget = false,
    approval?: ActionApproval,
    mayAskBudget = true,
    actionApprovalUnavailable?: string,
    matched?: MatchedMandatePermission,
    recheck = false,
    proseReply = false,
  ): Release {
    const subject = actionDigest(intent);
    this.pendingGo.delete(subject);
    const recordSubject = this.recordSubject;
    const effects: (() => void)[] = [];
    const sink = this.deps.gate.sink;
    const request = this.deps.requestNamedApproval;
    const check = this.actionEvaluator(
      this.deps.now,
      sink && {
        agent: sink.agent,
        linked: sink.linked,
        observePayloads: sink.observePayloads,
        emit: (event, observation) => effects.push(() => sink.emit(event, observation)),
      },
      request && ((intent, people) => effects.push(() => request(intent, people))),
    );
    const authorities = new Set<Iri>();
    check.authorities = authorities;
    const ends = new Set<string>();
    check.ends = ends;
    check.emailContext = this.emailContext;
    check.accepted = this.accepted;
    check.emailContextVerdicts = this.emailContextVerdicts;
    const previousAccess = this.checkedAccess.get(subject);
    if (previousAccess) check.checkedAccess.set(subject, previousAccess);
    const checked = check.checkAction(
      intent,
      decision,
      evidence,
      budgetExceeded,
      approval,
      mayAskBudget && actionApprovalUnavailable === undefined,
      actionApprovalUnavailable,
      matched,
      undefined,
      proseReply,
    );
    this.activeAction = check.activeAction;
    this.recordSubject = check.recordSubject;
    this.activePayment = check.activePayment;
    this.activePaymentDocument = check.activePaymentDocument;
    this.emailContext = check.emailContext;
    this.emailContextVerdicts = check.emailContextVerdicts;
    const access = check.checkedAccess.get(subject);
    if (access) this.checkedAccess.set(subject, access);
    else this.checkedAccess.delete(subject);
    const payment = check.checkedPayments.get(subject);
    if (payment) this.checkedPayments.set(subject, payment);
    const binding = check.relianceBinding;
    if (binding) this.deps.memory.relianceBindings[binding.subject] = binding.digest;
    // A recheck asks whether an action that is evaluated elsewhere is still allowed. While the
    // answer is yes it decides nothing and leaves no verdicts. Otherwise it is an evaluation of
    // its own, in its own gate run, and ends in the decision that stops or holds the action.
    if (
      recheck &&
      checked.outcome !== "go" &&
      !this.deps.stopped?.() &&
      sink?.runOpen?.("outbound-gate")
    ) {
      // The evaluation it was asked for is still open, so that one ends here (CORE-C-1d).
      this.recordSubject = recordSubject;
      const failed = checked.verdicts.findLast(({ verdict }) => verdict !== "pass");
      const status = this.deps.mandateStatus?.(subject);
      if (status && failed?.reason === status.reason)
        this.rejectEffect(intent, status.reason, undefined, status);
      else this.stopUnfinished(subject, failed?.reason ?? checked.decision.reason);
      return checked;
    }
    if (!recheck || checked.outcome !== "go" || this.deps.stopped?.()) {
      sink?.beginRun?.("outbound-gate");
      for (const apply of effects) apply();
    }
    if (!this.deps.stopped?.()) {
      if (checked.outcome === "go" || checked.yesNeeded) {
        this.pendingGo.set(subject, {
          authorities: [...authorities],
          ends: [...ends],
          ownerApproval: "ownerApprovalRequired" in checked && !!checked.ownerApprovalRequired,
        });
      }
      return checked;
    }
    const verdicts = [...checked.verdicts];
    this.stopForPrincipal(subject, intent.conversation, verdicts);
    return {
      outcome: "stop",
      verdicts,
      decision: { ...checked.decision, outcome: "deny", reason: "stopped-by-principal" },
    };
  }

  private actionEvaluator(
    now: OutboundDeps["now"],
    sink?: TraceSink,
    requestNamedApproval?: OutboundDeps["requestNamedApproval"],
    withoutMandateStatus = false,
  ): OutboundGate {
    const deps = { ...this.deps };
    if (withoutMandateStatus) delete deps.mandateStatus;
    return new OutboundGate({
      ...deps,
      now,
      gate: { ...this.deps.gate, sink },
      requestNamedApproval,
    });
  }

  /** Check a staged effect without recording or changing what the live gate has staged. */
  checkEffectRelease(
    intent: ActionIntent,
    decision: AuthorisationDecision,
    evidence: readonly EvidenceItem[],
    budgetExceeded: boolean | PaymentTaskBudget,
    approval: ActionApproval | undefined,
    mayAskBudget: boolean,
    matched: MatchedMandatePermission | undefined,
    releaseId?: string,
    emailContext?: { text: string; approved: boolean },
    withoutMandateStatus = false,
  ): Release {
    const gate = this.actionEvaluator(
      () => decision.at,
      undefined,
      undefined,
      withoutMandateStatus,
    );
    gate.holdEmailContext(emailContext);
    return gate.checkAction(
      intent,
      decision,
      evidence,
      budgetExceeded,
      approval,
      mayAskBudget,
      undefined,
      matched,
      releaseId,
    );
  }

  paymentPayee(intent: ActionIntent, at: string): Iri | undefined {
    if (intent.action !== "pay") return undefined;
    const facts = PaymentFacts.fromIntent(
      intent,
      this.deps.identity.party ?? this.deps.identity.actor,
      at,
    );
    return this.heldPaymentPayee(facts, intent, this.deps.paymentRecord?.(facts, intent), at);
  }

  private heldPaymentPayee(
    facts: PaymentFacts,
    intent: ActionIntent,
    held: HeldPayment | undefined,
    at = this.deps.now(),
  ): Iri | undefined {
    if (!held) return undefined;
    return verifiedPaymentPayee(facts, {
      ...held,
      now: at,
      payer: this.deps.identity.party ?? this.deps.identity.actor,
      purpose: intent.purpose,
    });
  }

  /** The with-approval permission can replace an autonomous cap, subject to its own limits. */
  private paymentApprovalException(
    intent: ActionIntent,
    matched: MatchedMandatePermission | undefined,
    paymentExceeded: boolean,
    at: string,
    releaseId?: string,
  ): { rule?: PaymentMandateRule; exceeded: boolean } | undefined {
    if (!paymentExceeded || matched?.withApproval) return undefined;
    const mandate = this.deps.mandate();
    if (!mandate) return undefined;
    const request = {
      agent: this.deps.identity.actor,
      action: intent.action,
      target: intent.target,
      purpose: intent.purpose,
      recipient: intent.recipient,
      retentionDays:
        typeof intent.parameters.retentionDays === "number"
          ? intent.parameters.retentionDays
          : undefined,
      at,
    };
    const verdict = evaluateMandatePolicy(
      this.deps.policyEngine ?? solidOdrlEngine,
      mandate.withApproval,
      request,
      this.paymentPayee(intent, at),
    );
    if (verdict.effect !== "permit") return undefined;
    const rule = verdict.matchedPermission as PaymentMandateRule | undefined;
    return {
      rule,
      exceeded: this.paymentExceedsLimit(intent, rule?.id, rule?.limit, at, releaseId),
    };
  }

  private unshownText({ reason, party }: MandateStatusRefusal): string {
    if (reason === "lookup-failed")
      return `No fresh signed answer says whether the mandate from ${this.name(party)} is still in force.`;
    return reason === "mandate-withdrawn"
      ? `The mandate from ${this.name(party)} that this action rests on has been withdrawn.`
      : `The mandate ${this.name(party)} signed does not cover this agent's key and this time.`;
  }

  /** Checks 1 to 5 for a proposed action, around the pilot's mandate decision. */
  private checkAction(
    intent: ActionIntent,
    decision: AuthorisationDecision,
    evidence: readonly EvidenceItem[],
    budgetExceeded: boolean | PaymentTaskBudget,
    approval: ActionApproval | undefined,
    mayAskBudget: boolean,
    actionApprovalUnavailable?: string,
    matched?: MatchedMandatePermission,
    releaseId?: string,
    proseReply = false,
  ): Release {
    this.setAction(intent);
    const selected =
      this.deps.gate.carriage?.() ?? this.deps.gate.configuration?.pilotConfiguration;
    if (selected && !alternativeInstalled(this.deps.gate, selected))
      decision = { ...decision, outcome: "deny", reason: "unsupported-configuration" };
    const statusFailure =
      decision.policy.evaluator === "grant-withdrawal"
        ? undefined
        : (this.deps.gate.mandateCredential?.outbound() ??
          this.deps.gate.authorizationGrant?.outbound?.());
    if (statusFailure) decision = { ...decision, outcome: "deny", reason: statusFailure };
    const status =
      decision.policy.evaluator === "grant-withdrawal"
        ? undefined
        : this.deps.mandateStatus?.(actionDigest(intent));
    // An action the mandate denies outright stays denied, whatever its status.
    const unshown =
      status?.reason === "lookup-failed" && decision.outcome === "deny" ? undefined : status;
    if (unshown)
      decision = {
        ...decision,
        outcome: unshown.reason === "lookup-failed" ? "indeterminate" : "deny",
        reason: unshown.reason,
      };
    const scope = IntentScopeNode.fromIntent(intent);
    this.activePayment = undefined;
    this.activePaymentDocument = undefined;
    const subject = actionDigest(intent);
    const verdicts: CheckVerdict[] = [];
    /**
     * Stop where the gate would otherwise ask. The record keeps the check that asked and its
     * reason; the caller still learns that an approval it cannot ask for is what is missing.
     */
    const stopForRequiredApproval = (
      detail: string,
      fact?: string,
      reason = "approval-required",
      check: OutboundCheck = "limits-approval",
    ): Release => {
      if (fact) this.verdict(verdicts, subject, check, "fail", `${fact} ${detail}`, { reason });
      this.decide("stop", detail, reason);
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: "approval-required" },
      };
    };
    const ctx = this.deps.gate;
    const at = this.deps.now();
    const {
      limit,
      paymentExceeded,
      text: limitText,
      exception,
      chargedRule,
      approvalMatch,
    } = this.actionRules(intent, matched, at, releaseId);
    const designatedException = exception?.rule?.approvals;
    const paymentRule = chargedRule?.id;
    const approvals = approvalMatch?.rule.approvals;
    const ownerLimitText = designatedException ? this.exceededLimit(intent) : limitText;
    const emailDecision = !!ctx.email && scope.operation === "urn:op:email";
    const person = ctx.personDecisions?.some(({ action }) => action === scope.action);
    const hasNamedApprover = !!approvals?.people?.length;
    const designatedStepUp = !!approvals && (hasNamedApprover || approvalMatch?.withApproval);
    const ruleRef = matched?.rule.id
      ? {
          rule: {
            id: matched.rule.id ?? decision.policy.id,
            text: ruleText(matched.rule, {
              owner: this.owner,
              name: this.name,
              withApproval: matched.withApproval,
            }),
          },
        }
      : {};
    let verifiedPayee: Iri | undefined;
    let askPayment: ((budget?: PaymentTaskBudget, roleNotice?: string) => Release) | undefined;
    let paymentApprovalReason: string | undefined;
    let paymentApproved = false;
    let paymentApprovalNeeded = false;
    if (scope.action === "pay") {
      let bindingRefusal: AuthorityRefusal | undefined;
      const facts = PaymentFacts.fromIntent(
        intent,
        this.deps.identity.party ?? this.deps.identity.actor,
        this.deps.now(),
      );
      this.activePayment = facts;
      const held = this.deps.paymentRecord?.(facts, intent, releaseId);
      if (held?.agreement) facts.attachAgreement(held.agreement);
      verifiedPayee = this.heldPaymentPayee(facts, intent, held, at);
      const payeeScoped = isPayeeScopedRule(matched?.rule);
      const canAsk = !!exception && !exception.exceeded;
      const requiresLimitApproval = canAsk && payeeScoped;
      // Even an exception approved for this exact order needs a representable balance.
      const amount = minorUnits(facts.amount, facts.currency);
      const spent = this.deps.paymentSpent?.(
        paymentRule ?? "",
        facts.currency ?? "",
        intent,
        at,
        releaseId,
      );
      const unsafeTotal =
        spent !== undefined &&
        amount !== undefined &&
        (!Number.isSafeInteger(spent) || spent < 0 || !Number.isSafeInteger(spent + amount));
      const paymentCapRefused =
        unsafeTotal || (paymentExceeded && (matched?.withApproval || exception?.exceeded));
      paymentApprovalNeeded =
        (requiresLimitApproval && !designatedException) ||
        decision.basis === "owner-approval" ||
        (decision.outcome === "approval-required" && !designatedStepUp) ||
        ((person || emailDecision) && !approvals);
      paymentApproved =
        (this.deps.personApproved?.(intent, at) === true || decision.basis === "owner-approval") &&
        this.deps.paymentApprovalMatches?.(facts, intent, at) === true;
      const result = checkPayment(facts, {
        now: this.deps.now(),
        payer: this.deps.identity.party ?? this.deps.identity.actor,
        purpose: scope.purpose,
        agreement: held?.agreement,
        proofsVerified: held?.proofsVerified ?? false,
        inEffect: held?.inEffect ?? false,
        ...(payeeScoped ? { payeeScope: { verifiedPayee } } : {}),
        protocolScoped:
          (ctx.configuration?.layers.settlement ?? "rdf-order") ===
          (this.deps.settlement?.id ?? "rdf-order"),
        ordered: held?.ordered ?? (() => false),
        accountBindings: this.deps.memory
          .context(ctx.taskId ?? scope.conversation)
          .filter(
            (item) =>
              item.accepted === true &&
              item.claimType === "payee-account" &&
              this.deps.memory.facts.get(item.id)?.digest === item.digest &&
              item.statement?.account === facts.account &&
              (!item.statement?.validUntil ||
                Date.parse(String(item.statement.validUntil)) > Date.parse(this.deps.now())) &&
              typeof item.statement?.payee === "string",
          )
          .map((item) =>
            PaymentAccountNode.create(
              String(item.statement?.payee),
              String(item.statement?.account),
            ),
          ),
        binding: () =>
          paymentBinding(
            intent,
            this.deps.memory,
            ctx.taskId ?? scope.conversation,
            this.deps.now(),
            this.deps.identity.actor,
            (label) => this.recipientAllows(scope.recipient, label),
            (fact) => {
              const current = this.deps.memory.facts.get(fact.id);
              bindingRefusal = this.relyOnRetainedAuthorities(
                current ? factAuthorities(current) : undefined,
                this.deps.now(),
              );
              this.relyUntil(current?.statement?.validUntil);
              return bindingRefusal ? "source-not-authoritative" : undefined;
            },
            activeConfiguration(ctx),
          ),
        mandate: () =>
          decision.outcome === "deny" || decision.outcome === "indeterminate"
            ? { reason: unshown?.reason ?? mandateReason(decision) }
            : paymentCapRefused
              ? { reason: "limit-exceeded" }
              : requiresLimitApproval
                ? { requiresApproval: true }
                : paymentExceeded && !paymentApproved && !designatedException
                  ? { reason: "limit-exceeded", ask: canAsk }
                  : {},
        approval: () =>
          decision.reason === "approval-denied"
            ? "denied"
            : paymentApproved
              ? "approved"
              : paymentApprovalNeeded
                ? "required"
                : "unneeded",
      });
      for (const v of result.verdicts)
        this.verdict(
          verdicts,
          subject,
          v.check === "receipt" ? "receipt" : v.check,
          v.ok
            ? "pass"
            : v.ask && !actionApprovalUnavailable
              ? "ask-principal"
              : unshown?.reason === "lookup-failed" && v.reason === unshown.reason
                ? "indeterminate"
                : "fail",
          unshown && v.reason === unshown.reason
            ? this.unshownText(unshown)
            : ((v.check === "P4" ? bindingRefusal?.detail : undefined) ?? v.fact),
          {
            reason: v.reason ?? PASS_CODE[v.check],
            ...(unshown && v.reason === unshown.reason ? { rule: MANDATE_STATUS_RULE } : {}),
            ...(v.check === "P4" && bindingRefusal?.block
              ? resolutionTrace(bindingRefusal.block, ctx)
              : {}),
          },
        );
      if (result.ok) {
        this.checkedPayments.set(subject, facts);
        this.relyUntil(facts.validUntil);
      } else if (result.ask && actionApprovalUnavailable) {
        return stopForRequiredApproval(actionApprovalUnavailable, undefined, result.reason);
      } else if (result.ask) {
        paymentApprovalReason = result.reason ?? "approval-required";
      } else {
        // A failed account or reference check cannot be cured by a person's approval.
        // Only the mandate's unstructured-evidence branch may ask for more (CORE-OUT-15).
        this.decide(
          "stop",
          bindingRefusal?.detail ?? result.verdicts.at(-1)?.fact ?? "The payment is stopped.",
          result.reason,
        );
        if (result.reason === "amount-differs")
          this.emit({
            part: "principal",
            kind: "propose",
            caption: "The gate explains the difference in the requested fee.",
            chat: {
              who: "agent",
              text: `The agreed fee is ${held?.agreement?.duty?.constraint?.amount} ${held?.agreement?.duty?.constraint?.currency}. The invoice asks for ${facts.amount} ${facts.currency}. I have stopped the payment.`,
            },
          });
        return {
          outcome: "stop",
          verdicts,
          decision: {
            ...decision,
            outcome: "deny",
            reason: result.reason ?? "protocol-violation",
          },
        };
      }
      // The payment gate supplies the exact-order ask once the generic checks allow it.
      askPayment = (budget, roleNotice) => {
        const detail = budget
          ? this.budgetVerdict(subject, verdicts, true)
          : (result.verdicts.at(-1)?.fact ?? "This payment requires approval.");
        // One question covers both, and the first check that asked gives its reason (CORE-C-3a).
        // `paymentBudget` says that the question also covers the budget.
        const reason =
          verdicts.find(({ verdict }) => verdict === "ask-principal")?.reason ??
          paymentApprovalReason ??
          "approval-required";
        const heldDecision: AuthorisationDecision = {
          ...decision,
          outcome: "approval-required",
          reason,
        };
        const text =
          this.paymentApprovalRequest(facts, held?.agreement?.service, limit) +
          this.effectDetails(intent) +
          this.offerDetails(intent);
        const budgetNotice = budget
          ? `This also goes over the task budget of ${budget.maxSteps} proposal steps and ${budget.maxActions} actions per ${budget.actionWindowMs / 1000} seconds. This exception covers this exact payment once in any action window until the approval expires. Do you also approve this exception?`
          : undefined;
        const demanded = this.deps.demandedApproval?.(intent, at);
        const strongerNotice =
          demanded && !demanded.approvedBy
            ? `After you approve, ${demanded.label} is still required.`
            : undefined;
        this.decide("ask-principal", detail, reason);
        this.emit({
          part: "principal",
          kind: "ask-principal",
          actionDigest: subject,
          rule: ruleRef.rule ?? {
            id: heldDecision.policy.id,
            text: "The mandate requires approval for the agreement and this exact payment order.",
          },
          caption: budget
            ? "The gate asks for approval of the agreement, exact order and task budget exception."
            : "The gate asks for approval of the agreement and exact order.",
          chat: {
            who: "agent",
            text: [text, budgetNotice, roleNotice, strongerNotice].filter(Boolean).join(" "),
          },
        });
        return {
          outcome: "ask-principal",
          verdicts,
          decision: heldDecision,
          ...(budget ? { paymentBudget: budget } : {}),
        };
      };
    }

    // A confirmed source prohibition decides even when the mandate is pending.
    if (decision.outcome === "indeterminate" && this.emailContext) {
      const { text, approved } = this.emailContext;
      const checks = this.emailChecks(intent, text, approved, true);
      if (checks.length) {
        this.emailContext = undefined;
        this.emailContextVerdicts = checks;
        verdicts.push(...checks);
        return {
          outcome: "stop",
          verdicts,
          decision: { ...decision, outcome: "deny", reason: "prohibited" },
        };
      }
    }
    // 1. Mandate. A limit on the offer's terms says more than that no rule allows the action, but
    // less than that the mandate itself has ended or could not be looked up. A term that can't be
    // read decides nothing, so it leaves a denial and the policy's exact reason in place (UC-4a).
    const refused = decision.outcome === "deny" || decision.outcome === "indeterminate";
    const own = mandateReason(decision);
    const overTerm =
      this.accepted && !status
        ? this.acceptedTermFailure(this.accepted.operation, this.accepted.termsDigest)
        : undefined;
    if (
      overTerm &&
      (!refused ||
        own === "indeterminate-policy" ||
        (overTerm.reason === "limit-exceeded" &&
          ["not-authorised", "missing-context", "unsupported-term"].includes(own)))
    ) {
      this.stopOverTerm(verdicts, subject, overTerm);
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: overTerm.reason },
      };
    }
    if (decision.outcome === "deny" || decision.outcome === "indeterminate") {
      const reason = unshown?.reason ?? mandateReason(decision, !!this.emailContext);
      this.verdict(
        verdicts,
        subject,
        "mandate",
        decision.outcome === "deny" ? "fail" : "indeterminate",
        unshown
          ? this.unshownText(unshown)
          : decision.outcome === "deny"
            ? `${this.owner}'s mandate does not allow this: ${this.describeAction(intent)}.`
            : "The mandate cannot be decided for this action, so it is not allowed.",
        {
          reason,
          rule: unshown
            ? MANDATE_STATUS_RULE
            : {
                id: decision.policy.id,
                text: `No rule in ${this.owner}'s mandate lets the agent ${this.describeAction(intent)}${
                  scope.purpose ? ` for ${idWords(scope.purpose, this.name)}` : ""
                } (${decision.reason}).`,
              },
        },
      );
      this.decide("stop", "The action is stopped; nothing leaves.", reason);
      return { outcome: "stop", verdicts, decision };
    }
    this.verdict(
      verdicts,
      subject,
      "mandate",
      "pass",
      decision.policy.evaluator === "grant-withdrawal"
        ? "The original grant authorizes removal of its own access rule at expiry."
        : `${this.owner}'s mandate covers this action${matched?.withApproval ? ", with approval" : ""}.${
            this.deps.mandateStatus && scope.operation !== WITHDRAW_ACCESS
              ? " A fresh signed answer says it is still in force."
              : ""
          }`,
      { ...ruleRef, ...this.termsRead(subject) },
    );
    // Each statement that goes with the action is put to the mandate too, by its own identifier.
    const passesOn = scope.action === "distribute";
    const about = this.deps.conversationOperation?.(scope.conversation);
    const carriedPurpose = scope.purpose ?? this.deps.conversationPurpose?.(scope.conversation);
    let kept: CarriedStatement | undefined;
    for (const item of this.carriedStatements(
      evidence,
      {
        conversation: scope.conversation,
        ...(carriedPurpose ? { purpose: carriedPurpose } : {}),
        ...(scope.recipient ? { recipient: scope.recipient } : {}),
      },
      passesOn ? [] : [scope.target, scope.operation, ...(about ? [about] : [])],
    )) {
      const { id, answer } = item;
      // The verdict above is about the action's own target.
      if (passesOn && id === scope.target) continue;
      if (answer === "allows") this.conveyanceVerdict(verdicts, subject, item);
      // The approval that this rule needs is a question for the limits and approval check.
      if (answer === "approver" && passesOn)
        this.verdict(
          verdicts,
          subject,
          "mandate",
          "pass",
          `${item.label}: ${this.owner}'s mandate lets it go, with approval.`,
          { reason: "within-mandate", ...this.statementRule(item.rule, false) },
        );
      // Without a purpose or a recipient, only the built message can answer the rest.
      const known = !!carriedPurpose && !!scope.recipient;
      if (answer === "prohibited" || (answer === "undecided" && known)) {
        if (!kept || termsPriority(conveyanceReason(item)) > termsPriority(conveyanceReason(kept)))
          kept = item;
        if (answer === "prohibited") break;
      }
    }
    if (kept) {
      const reason = this.conveyanceVerdict(verdicts, subject, kept);
      this.decide("stop", "The action carries a statement that may not go.", reason);
      return { outcome: "stop", verdicts, decision: { ...decision, outcome: "deny", reason } };
    }

    if (!this.commitmentShape(intent))
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: "malformed" },
      };

    const taskItems = this.deps.memory.context(ctx.taskId ?? scope.conversation);
    const actionSupport = this.actionSupport(intent);
    const { requiredClaims } = actionSupport;
    const reliance = this.personalReliance(intent, actionSupport);
    const relianceIds = new Set(reliance.map((h) => String(h.statement.id)));

    // Check the evidence actually offered when a receiver requested a less revealing answer.
    // A raw input does not become suitable support merely because a required result is absent.
    const narrower =
      requiredClaims.length > 0 &&
      evidence.some((item) => {
        if (!isClaimEvidence(item)) return false;
        try {
          return this.narrowerAnswer(unverifiedEvidenceClaim(item), scope.purpose, scope.recipient);
        } catch {
          return false; // The message gate refuses uninspectable evidence.
        }
      });
    if (narrower) {
      this.verdict(
        verdicts,
        subject,
        "disclosure",
        "fail",
        "The receiver's request and profile allow a less revealing answer than the proposed evidence.",
        {
          reason: "excessive-scope",
          rule: {
            id: "DER-21",
            text: "Prefer an available proof to disclosing its private inputs.",
          },
        },
      );
      this.decide(
        "stop",
        "The private input is held for the less revealing answer.",
        "excessive-scope",
      );
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: "excessive-scope" },
      };
    }

    const denyRetainedSource = (block: RetainedRefusal): Release => {
      const reason = this.refuseRetainedSource(verdicts, subject, block);
      return { outcome: "stop", verdicts, decision: { ...decision, outcome: "deny", reason } };
    };
    // A held self-report may be put to the principal without admitting it as a fact.
    // Apply the own-list veto to its issuer wherever an own-list policy is installed.
    if (ctx.resolver)
      for (const held of reliance) {
        const block = this.relyOnRetainedAuthorities([String(held.statement.issuer)], at);
        if (block) return denyRetainedSource(block);
      }
    // The first request for a structured form. It waits until every kind was checked, because a
    // kind that failed or never arrived stops the action (CORE-C-3a, CORE-OUT-15).
    let formRequest: { readonly source: string; readonly claimType: string } | undefined;
    for (const claimType of requiredClaims) {
      let blocked: RetainedRefusal | undefined;
      const admitted = [...this.deps.memory.facts.values()].find((fact) => {
        if (fact.claimType !== claimType || !fact.statement) return false;
        const fitness = fitnessOf(
          StatementQualityNode.from({
            ...fact.statement,
            method: fact.method ?? fact.statement.method,
          } as unknown as import("./quality.js").QualityClaim),
          ctx.reliance,
          at,
        );
        if (
          !taskItems.some(
            (item) => item.id === fact.id && item.accepted && item.digest === fact.digest,
          ) ||
          fitness.verdict !== "pass" ||
          evaluateItemTerms(
            fact.terms,
            {
              admittedAt: fact.admittedAt,
              name: this.deps.gate.name,
              agent: this.deps.identity.actor,
              action: "use",
              target: fact.id,
              purpose: scope.purpose,
              at,
            },
            undefined,
            activeConfiguration(this.deps.gate),
          ).verdict !== "pass"
        )
          return false;
        const block = this.relyOnFact(fact, at, scope.purpose);
        blocked ??= block;
        if (!block) this.relyUntil(fitness.until);
        return !block;
      });
      if (
        !admitted &&
        !evidence.some((item) => {
          const support = this.deps.authoredProofSupports?.(intent, item, claimType);
          this.relyUntil(support?.until);
          return support;
        })
      ) {
        if (reliance.some((h) => h.statement.claimType === claimType)) continue;
        if (blocked) return denyRetainedSource(blocked);
        const refusal = Object.entries(this.deps.memory.refusals).find(([key]) =>
          key.startsWith(`${ctx.taskId ?? scope.conversation}|${claimType}|`),
        )?.[1];
        if (refusal) {
          this.verdict(
            verdicts,
            subject,
            "fitness",
            "fail",
            `Required ${claimType} was refused: ${refusal}.`,
            { reason: refusal },
          );
          this.decide("stop", "A refused source cannot authorize the action.", refusal);
          return {
            outcome: "stop",
            verdicts,
            decision: { ...decision, outcome: "deny", reason: refusal },
          };
        }
        const acceptedFor = (kind: string, source: string | undefined, about?: string) => {
          if (!source || ctx.claimSources?.[kind]?.includes(source) === false) return false;
          const lookup = {
            evaluator: this.deps.identity.actor,
            source,
            claimType: kind,
            ...(about ? { subject: about } : {}),
            at: this.deps.now(),
            purpose: scope.purpose,
          };
          const assessed = ctx.resolver?.resolveSource(lookup) ?? this.deps.assessSource?.(lookup);
          return assessed?.outcome === "accepted";
        };
        // CORE-OUT-15, branch 4: unstructured content counts for a kind only when something links
        // it to that kind and it came from a source accepted for that kind. A reading counts
        // through whoever made it, or through the content it was made from. Prose from a mailbox
        // comes from the party whose own admitted contact statement names that mailbox.
        const contentSource = (source: string | undefined) =>
          [...this.deps.memory.facts.values()].find(
            (fact) =>
              fact.claimType === "contact.mailbox" &&
              fact.statement?.mailbox === source &&
              fact.source === fact.subject &&
              !fact.supersededBy,
          )?.source ?? source;
        const originalOf = (item: ContextItem) =>
          taskItems.find((i) => i.digest === item.statement?.originalDigest);
        // What links content to a kind is a reading of it as that kind. Content that nobody read
        // is linked only when its source may state exactly one of the kinds this action needs.
        // A reading names its original by the signed statement or by the content inside it.
        const linkedFrom = (
          original: readonly unknown[],
          source: string | undefined,
          about?: string,
        ) => {
          const readings = taskItems.filter(
            ({ kind, statement }) =>
              kind === "reading" &&
              typeof statement?.originalDigest === "string" &&
              original.includes(statement.originalDigest),
          );
          const kinds = readings.length
            ? readings.map((i) => i.claimType)
            : [...new Set(requiredClaims)].filter(
                (kind) => kind !== "unstructured-content" && acceptedFor(kind, source, about),
              );
          return (
            (readings.length > 0 || kinds.length === 1) &&
            kinds.includes(claimType) &&
            acceptedFor(claimType, source, about)
          );
        };
        const letter = taskItems.find((item) => {
          if (
            item.kind !== "statement" ||
            !item.accepted ||
            item.claimType !== "unstructured-content"
          )
            return false;
          const fact = this.deps.memory.facts.get(item.id);
          return (
            fact?.digest === item.digest &&
            linkedFrom([fact.digest, fact.statement?.contentDigest], item.source, item.subject)
          );
        });
        const reading = taskItems.find(
          (i) =>
            i.kind === "reading" &&
            i.claimType === claimType &&
            [i.source, contentSource(originalOf(i)?.source)].some((source) =>
              acceptedFor(claimType, source, i.subject),
            ),
        );
        // What a part says, and about whom, is not known until it is read.
        const content = taskItems.find(
          (i) => i.kind === "content" && linkedFrom([i.digest], contentSource(i.source)),
        );
        if (!reading && !letter && !content) {
          this.verdict(verdicts, subject, "fitness", "fail", claimRequest(ctx, claimType), {
            reason: "evidence-missing",
          });
          this.decide("stop", "Required evidence is missing.", "evidence-missing");
          return {
            outcome: "stop",
            verdicts,
            decision: { ...decision, outcome: "deny", reason: "evidence-missing" },
          };
        }
        const acceptedSources = (ctx.claimSources?.[claimType] ?? []).filter((source) =>
          acceptedFor(claimType, source, reading?.subject),
        );
        const requestSource =
          letter?.source ??
          acceptedSources[0] ??
          contentSource((content ?? originalOf(reading!) ?? reading!).source)!;
        const request = letter
          ? `Ask ${requestSource} for structured evidence. ${claimRequest(ctx, claimType, [requestSource])}`
          : `Structured form required: ${claimType}; request source ${requestSource}; original ${reading?.statement?.originalDigest}. ${claimRequest(ctx, claimType, acceptedSources)}`;
        this.verdict(verdicts, subject, "fitness", "ask-more", request, {
          reason: "structured-form-required",
        });
        formRequest ??= { source: requestSource, claimType };
      }
    }

    // Labels, not the core's confidence, determine whether support is admitted (CORE-IN-16).
    const support = [intent.parameters.support, intent.parameters.evidence].flatMap((v) =>
      Array.isArray(v) ? v : [],
    );
    for (const id of support) {
      const fact = this.disclosedFact(intent, String(id));
      if (!fact) continue;
      const block = this.relyOnFact(fact, at, scope.purpose);
      if (block) return denyRetainedSource(block);
    }
    if (
      support.some(
        (id) =>
          !this.disclosedFact(intent, String(id)) &&
          !relianceIds.has(String(id)) &&
          // Support that the request above asks for has not arrived yet. Support that arrived and
          // was refused stops the action.
          (!formRequest ||
            (this.deps.memory.refusals[`statement:${String(id)}`] !== undefined &&
              !taskItems.some((i) => i.id === id && ["reading", "content"].includes(i.kind)))),
      )
    ) {
      const unacceptedReading = taskItems.find(
        (i) => i.kind === "reading" && support.includes(i.id),
      );
      const failed = support
        .map((id) => this.deps.memory.refusals[`statement:${String(id)}`])
        .find(Boolean);
      const reason = failed ?? (unacceptedReading ? "method-not-accepted" : "evidence-invalid");
      this.verdict(
        verdicts,
        subject,
        unacceptedReading ? "fitness" : "evidence",
        "fail",
        "The proposed action relies on a statement that was not admitted.",
        { reason },
      );
      this.decide("stop", "Unaccepted support cannot authorize an action.", reason);
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason },
      };
    }

    if (
      ctx.originHosted &&
      scope.action === "distribute" &&
      Array.isArray(intent.parameters.evidence) &&
      intent.parameters.evidence.some(
        (id) => typeof id === "string" && ctx.originHosted?.nonTransferable(id),
      )
    ) {
      this.verdict(
        verdicts,
        subject,
        "evidence",
        "fail",
        "A source-hosted unsigned record cannot be forwarded as transferable evidence.",
        { reason: "evidence-invalid" },
      );
      this.decide(
        "stop",
        "The unsigned origin observation stays in the verifier’s own record.",
        "evidence-invalid",
      );
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: "evidence-invalid" },
      };
    }
    if (formRequest) {
      this.decide(
        "ask-more",
        `Ask source ${formRequest.source} for ${formRequest.claimType}.`,
        "structured-form-required",
      );
      return {
        outcome: "ask-more",
        verdicts,
        decision: { ...decision, outcome: "ask-more", reason: "structured-form-required" },
      };
    }
    const relianceDigest = digestOf(reliance.map((h) => h.digest).sort());
    const relianceApproved = this.deps.personApproved?.(intent, at) === true;
    const approvalState = approvals
      ? (this.deps.organisationApprovals?.(
          intent,
          approvals,
          decision.at,
          approvalMatch?.rule.id ?? subject,
        ) ?? "missing")
      : "pass";
    const mayAskOverBudget =
      !!budgetExceeded && mayAskBudget && this.budgetApprovalAllowed(intent, verifiedPayee);
    /**
     * The stops of the limits part, in their order. They come before any question, so nobody is
     * asked to approve what the same run stops anyway (CORE-C-3a).
     */
    const stopBeforeAsking = (): Release | undefined => {
      if (reliance.length) {
        const unsafe =
          scope.action === "pay" ||
          ((scope.action === "distribute" ||
            (Array.isArray(intent.parameters.evidence) && intent.parameters.evidence.length > 0)) &&
            reliance.some((h) => scope.recipient !== h.statement.issuer));
        const termsFailure = reliance
          .map((h) => {
            const configuration = activeConfiguration(this.deps.gate);
            const fact = this.deps.memory.facts.get(String(h.statement.id));
            const admitted =
              fact?.digest === h.digest && profileVersion(configuration, "usage-control") === "0.2"
                ? fact
                : undefined;
            return evaluateItemTerms(
              admitted?.terms ?? (h.statement.terms as ItemTerms | undefined),
              {
                // A held assessment may never have been admitted. Without a matching
                // fact an elapsed constraint still needs context (UC-4a).
                admittedAt: admitted?.admittedAt,
                name: this.deps.gate.name,
                agent: this.deps.identity.actor,
                action: "use",
                target: String(h.statement.id),
                purpose: scope.purpose,
                at: this.deps.now(),
              },
              undefined,
              configuration,
            );
          })
          .find((v) => v.verdict !== "pass");
        const changed =
          relianceApproved && this.deps.memory.relianceBindings[subject] !== relianceDigest;
        if (unsafe || termsFailure || changed) {
          const reason = unsafe
            ? "not-authorised"
            : changed
              ? "approval-denied"
              : (termsFailure?.reason ?? "terms-not-acceptable");
          this.verdict(
            verdicts,
            subject,
            "limits-approval",
            "fail",
            "Personal reliance cannot override this action's safety, evidence binding or terms.",
            { reason },
          );
          this.decide("stop", "The action cannot rely on this statement.", reason);
          return { outcome: "stop", verdicts, decision: { ...decision, outcome: "deny", reason } };
        }
      }
      if (approvalState === "invalid" || approvalState === "mismatch") {
        const reason =
          approvalState === "mismatch"
            ? "approval-mismatch"
            : hasNamedApprover
              ? "approval-denied"
              : "not-authorised";
        this.verdict(
          verdicts,
          subject,
          "limits-approval",
          "fail",
          approvalState === "mismatch"
            ? "An approval names a different action digest."
            : hasNamedApprover
              ? DESIGNATED_APPROVER_FAILURE
              : "An approver lacks a current admitted role or is the requester.",
          { reason },
        );
        this.decide("stop", "The separation of duties requirement is not met.", reason);
        return { outcome: "stop", verdicts, decision: { ...decision, outcome: "deny", reason } };
      }
      if (paymentExceeded && !exception) {
        this.verdict(
          verdicts,
          subject,
          "limits-approval",
          "fail",
          limitText ?? "Payment limit exceeded.",
          { reason: "limit-exceeded" },
        );
        this.decide(
          "stop",
          "The mandate does not allow approval beyond this limit.",
          "limit-exceeded",
        );
        return {
          outcome: "stop",
          verdicts,
          decision: { ...decision, outcome: "deny", reason: "limit-exceeded" },
        };
      }
      if (
        budgetExceeded &&
        (askPayment
          ? !mayAskOverBudget || typeof budgetExceeded !== "object"
          : !mayAskOverBudget && !actionApprovalUnavailable)
      ) {
        this.holdBudget(intent, subject, verdicts, false);
        return {
          outcome: "stop",
          verdicts,
          decision: { ...decision, outcome: "deny", reason: "budget-exceeded" },
        };
      }
    };

    // 2. Recipient.
    const recipientFailure = this.recipientFailure(
      verdicts,
      subject,
      { party: scope.recipient },
      scope.operation,
      scope.conversation,
      scope.purpose,
    );
    if (recipientFailure) {
      this.decide(
        "stop",
        "The action is stopped: the recipient is not accepted.",
        recipientFailure,
      );
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: recipientFailure },
      };
    }

    if (
      ctx.negotiatedMeaning &&
      scope.operation === ctx.negotiatedMeaning.operation &&
      scope.action === "distribute"
    ) {
      const at = this.deps.now();
      const approved =
        negotiatedRequestMatches(
          this.deps.offerTerms(String(intent.parameters.termsDigest ?? "")),
          ctx.negotiatedMeaning.term,
        ) &&
        ctx.negotiatedMeaning.approved(
          scope.conversation,
          this.deps.identity.party,
          scope.recipient,
          at,
        );
      if (
        approved &&
        this.refuseUntrustedDeliberation(verdicts, subject, ctx.negotiatedMeaning.platform, at)
      )
        return {
          outcome: "stop",
          verdicts,
          decision: { ...decision, outcome: "deny", reason: "source-not-authoritative" },
        };
      const unapproved =
        "The agents agreed on irregular income, but no person’s approval of this definition is on record for this exchange.";
      if (!approved) {
        const stopped = stopBeforeAsking();
        if (stopped) return stopped;
        if (actionApprovalUnavailable)
          return stopForRequiredApproval(
            actionApprovalUnavailable,
            unapproved,
            "approval-required",
            "disclosure",
          );
      }
      this.verdict(
        verdicts,
        subject,
        "disclosure",
        approved ? "pass" : "ask-principal",
        approved
          ? "The principals approved this exact definition of irregular income for this exchange."
          : unapproved,
        { reason: approved ? "minimal-disclosure" : "approval-required" },
      );
      if (!approved) {
        this.decide(
          "ask-principal",
          "Approval of the proposed definition is required before relying on it.",
          "approval-required",
        );
        return {
          outcome: "ask-principal",
          verdicts,
          decision: { ...decision, outcome: "approval-required", reason: "approval-required" },
        };
      }
    }

    // 3. Disclosure, then 4. data terms: either can stop the release.
    // An email's context checks come first in that position (brief 31 §2.4).
    const email = this.emailContext;
    this.emailContext = undefined;
    if (email) {
      const context = this.checkEmailContext(intent, email.text, email.approved);
      verdicts.push(...context);
      this.emailContextVerdicts = context;
      const failed = context.find(
        ({ verdict }) => verdict === "fail" || verdict === "indeterminate",
      );
      if (failed)
        return {
          outcome: "stop",
          verdicts,
          decision: { ...decision, outcome: "deny", reason: failed.reason ?? "prohibited" },
        };
    }
    const currentTerms = profileVersion(activeConfiguration(ctx), "usage-control") === "0.2";
    const termApproval = currentTerms
      ? {
          carried: new Set(
            evidence.filter(isClaimEvidence).flatMap((item) => this.statementIds(item)),
          ),
          approved: (approvals && approvalState === "pass") || decision.basis === "owner-approval",
          asked: false,
        }
      : undefined;
    const blocked =
      ctx.configuration ||
      currentTerms ||
      this.deps.recordRelease?.(intent) ||
      this.deps.stopped?.()
        ? (this.disclosure(verdicts, subject, intent) ??
          this.dataTerms(verdicts, subject, intent, termApproval, matched?.rule))
        : undefined;
    if (
      blocked &&
      (!termApproval?.asked || (!approvals && decision.outcome !== "approval-required"))
    ) {
      this.decide("stop", "The action is stopped; nothing leaves.", blocked);
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: blocked },
      };
    }

    if (
      ctx.recordBackedClaims?.length &&
      evidence.some((item) => {
        if (!isClaimEvidence(item)) return false;
        let claim: JsonObject;
        try {
          claim = unverifiedEvidenceClaim(item);
        } catch {
          // Verification of malformed credentials still happens at release.
          return false;
        }
        return this.missingRecordSupport(claim, scope.recipient);
      })
    ) {
      this.stopEvidence(subject, "evidence-invalid", verdicts);
      return {
        outcome: "stop",
        verdicts,
        decision: { ...decision, outcome: "deny", reason: "evidence-invalid" },
      };
    }

    if (this.deps.stopped?.()) return { outcome: "stop", verdicts, decision };

    const stopped = stopBeforeAsking();
    if (stopped) return stopped;

    if (reliance.length) {
      if (!relianceApproved) {
        if (actionApprovalUnavailable)
          return stopForRequiredApproval(
            actionApprovalUnavailable,
            "Only the principal may choose whether to rely on this self-made statement.",
            "method-not-accepted",
          );
        this.relianceBinding = { subject, digest: relianceDigest };
        const request =
          `Action: ${JSON.stringify(intent)}. Action digest: ${subject}.${this.effectDetails(intent)} ` +
          reliance
            .map(
              (h) =>
                `Statement: ${JSON.stringify(h.statement)}. Made by: ${String(h.statement.issuer)}. Nobody vouches for this statement. It was not admitted. Statement digest: ${h.digest}.`,
            )
            .join(" ") +
          this.offerDetails(intent) +
          " Do you choose to rely on it for this exact action only?";
        this.verdict(
          verdicts,
          subject,
          "limits-approval",
          "ask-principal",
          "The principal may choose whether to rely on this self-made statement.",
          {
            reason: "method-not-accepted",
            rule: {
              id: "RL-8",
              text: "The profile permits personal reliance for this kind of claim only.",
            },
          },
        );
        this.decide(
          "ask-principal",
          "The gate holds this exact action for the person's decision.",
          "method-not-accepted",
        );
        this.emit({
          part: "principal",
          kind: "ask-principal",
          actionDigest: subject,
          reason: "method-not-accepted",
          chat: { who: "agent", text: request },
          caption:
            "The gate shows the self-made statement, its author and its lack of anyone vouching for it.",
        });
        return {
          outcome: "ask-principal",
          verdicts,
          decision: { ...decision, outcome: "approval-required", reason: "method-not-accepted" },
        };
      }
    }

    // 5. Limits and approval. Each applicable requirement must pass.
    let paymentBudgetToAsk: PaymentTaskBudget | undefined;
    if (
      askPayment &&
      typeof budgetExceeded === "object" &&
      (!paymentApproved ||
        approval?.decision !== "approve" ||
        !approval.payment?.taskBudget ||
        digestOf(approval.payment.taskBudget) !== digestOf(budgetExceeded))
    )
      paymentBudgetToAsk = budgetExceeded;
    const holdPayment = paymentApprovalReason || paymentBudgetToAsk ? askPayment : undefined;
    const principalDecision =
      (person && !approvals && decision.outcome === "approval-required") ||
      (emailDecision && !this.deps.personApproved?.(intent, at));
    if ((approvalState === "missing" && approvals) || principalDecision) {
      if (actionApprovalUnavailable)
        return stopForRequiredApproval(
          actionApprovalUnavailable,
          "The required people must decide this exact action.",
        );
      const roles = approvals?.roles ?? [];
      const people = approvals?.people ?? [];
      const approvers = [...roles, ...people];
      const ruleText = `Requires ${approvals?.count ?? 1} approval(s) from ${approvers.join(", ") || "the principal"}.`;
      // Only the checked action class and the binding leave for a named approver.
      // No parameter, evidence item, label, or recipient of the underlying action is released.
      const namedPrompt = people.length && this.namedApprovalPrompt(intent, approvals?.count ?? 1);
      const request =
        namedPrompt ||
        `${roles.length ? `To ${roles.join(", ")}: ` : ""}${this.approvalRequest(intent, undefined, evidence)} Action digest: ${subject}.${this.effectDetails(intent) || ` Parameters: ${JSON.stringify(intent.parameters)}`}${this.offerDetails(intent, "approvalRequest")}`;
      if (namedPrompt) this.deps.requestNamedApproval?.(intent, people);
      this.verdict(
        verdicts,
        subject,
        "limits-approval",
        "ask-principal",
        "The required people must decide this exact action.",
        {
          reason: "approval-required",
          rule: {
            id: approvalMatch?.rule.id ?? subject,
            text: ruleText,
          },
        },
      );
      if (holdPayment) {
        const roleNotice = approvers.length
          ? people.length
            ? `Approval from ${approvers.join(", ")} is also required.`
            : `After you approve, approval from ${roles.join(", ")} is still required.`
          : undefined;
        return holdPayment(paymentBudgetToAsk, roleNotice);
      }
      this.decide(
        "ask-principal",
        "The action is held for the named decision makers.",
        "approval-required",
      );
      this.emit({
        part: "principal",
        kind: "ask-principal",
        actionDigest: subject,
        reason: "approval-required",
        chat: {
          who: "agent",
          text: request,
        },
        caption: "The gate built this request from the action and the approval rule.",
      });
      return {
        outcome: "ask-principal",
        verdicts,
        decision: { ...decision, outcome: "approval-required", reason: "approval-required" },
      };
    }

    const designatedApproved = !!designatedStepUp;
    if (designatedApproved && decision.outcome === "approval-required")
      decision = { ...decision, outcome: "permit", reason: "approval-given" };

    const limitRule =
      ctx.principalLimits && ownerLimitText ? { id: ctx.principalLimits.id } : undefined;
    // CORE-OUT-8: the recipient asked for a stronger approval; ask the principal in that form.
    const demanded = this.deps.demandedApproval?.(intent, at);
    const demandText =
      demanded && !demanded.approvedBy
        ? `${this.name(scope.recipient)} asked for ${demanded.label} before it will do this.`
        : undefined;
    let effective =
      paymentExceeded && !designatedException && this.deps.personApproved?.(intent, at)
        ? { ...decision, basis: "owner-approval" as const }
        : decision;
    if (
      decision.outcome === "permit" &&
      (decision.basis === "autonomous" || designatedApproved) &&
      ownerLimitText &&
      !this.deps.personApproved?.(intent, at)
    ) {
      effective = {
        ...decision,
        outcome: "approval-required",
        reason: `principal limit: ${ownerLimitText}`,
      };
    } else if (
      decision.outcome === "permit" &&
      designatedApproved &&
      this.deps.ownAnswerDue?.(intent)
    ) {
      effective = { ...decision, outcome: "approval-required", reason: "approval-required" };
    } else if (
      decision.outcome === "permit" &&
      (decision.basis === "autonomous" || designatedApproved) &&
      demandText
    ) {
      effective = {
        ...decision,
        outcome: "approval-required",
        reason: `stronger approval asked for: ${demanded?.approval}`,
      };
    }
    if (
      effective.outcome === "approval-required" &&
      (!budgetExceeded || ownerLimitText || demandText)
    ) {
      const reason = ownerLimitText ? "limit-exceeded" : "approval-required";
      if (
        proseReply &&
        canCombineReplyApproval(intent) &&
        actionApprovalUnavailable &&
        !ownerLimitText &&
        !demandText &&
        !budgetExceeded &&
        matched?.withApproval &&
        !matched.rule.approvals
      ) {
        const rule = {
          id: matched.rule.id ?? digestOf(matched.rule),
          digest: digestOf(matched.rule),
          text: ruleText(matched.rule, { owner: this.owner, name: this.name, withApproval: true }),
        };
        this.verdict(
          verdicts,
          subject,
          "limits-approval",
          "ask-principal",
          `The mandate says to ask ${this.owner} first.`,
          { reason, rule },
        );
        // Only the message stage has the document that the principal must see.
        return {
          outcome: "ask-principal",
          verdicts,
          decision: effective,
          yesNeeded: { rule, actionDigest: subject },
        };
      }
      if (actionApprovalUnavailable)
        return stopForRequiredApproval(
          actionApprovalUnavailable,
          ownerLimitText
            ? `This is outside ${this.owner}'s limits.`
            : (demandText ?? `The mandate says to ask ${this.owner} first.`),
          reason,
        );
      const request =
        (demandText && demanded
          ? this.strongerApprovalRequest(intent, demanded.label)
          : this.approvalRequest(intent, ownerLimitText, evidence)) +
        this.effectDetails(intent) +
        this.offerDetails(intent, demandText && demanded ? undefined : "approvalRequest");
      this.verdict(
        verdicts,
        subject,
        "limits-approval",
        "ask-principal",
        ownerLimitText
          ? `This is outside ${this.owner}'s limits, so the gate asks ${this.owner}.`
          : demandText
            ? `${demandText} The gate asks ${this.owner} to approve in that form.`
            : `The mandate says to ask ${this.owner} first.`,
        {
          reason,
          rule: {
            id: limitRule?.id ?? demanded?.approval ?? matched?.rule.id ?? decision.policy.id,
            text: [ruleRef.rule?.text, ownerLimitText ?? demandText].filter(Boolean).join(" "),
          },
        },
      );
      if (holdPayment) return holdPayment(paymentBudgetToAsk);
      this.decide("ask-principal", `The gate holds the action and asks ${this.owner}.`, reason);
      this.emit({
        part: "principal",
        kind: "ask-principal",
        actionDigest: subject,
        chat: { who: "agent", text: request },
        caption: `${this.owner} is asked to approve this exact action; the approval will be bound to its digest.`,
      });
      return { outcome: "ask-principal", verdicts, decision: effective };
    }
    if (budgetExceeded) {
      if (askPayment && paymentBudgetToAsk) return askPayment(paymentBudgetToAsk);
      if (mayAskOverBudget && approval?.decision === "approve") {
        decision = {
          ...effective,
          outcome: "permit",
          basis: "owner-approval",
          approval: approval.id,
        };
        effective = decision;
      } else {
        const outcome = this.holdBudget(intent, subject, verdicts, mayAskOverBudget, evidence);
        return {
          outcome,
          verdicts,
          decision: {
            ...effective,
            outcome: outcome === "ask-principal" ? "approval-required" : "deny",
            reason: "budget-exceeded",
          },
        };
      }
    }
    if (holdPayment) {
      this.verdict(
        verdicts,
        subject,
        "limits-approval",
        "ask-principal",
        "The gate still needs approval of the agreed terms and exact payment order.",
        { reason: paymentApprovalReason, ...ruleRef },
      );
      return holdPayment();
    }
    const approvalRequirements = {
      designatedApprovalRequired: !!approvals,
      paymentRule,
      ...(intent.action === "pay" && {
        paymentRuleDigest: chargedRule && digestOf([chargedRule, exception?.rule ?? null]),
        paymentMatchedRuleDigest: matched && digestOf(matched),
      }),
      ownerApprovalRequired:
        effective.basis === "owner-approval" ||
        !!demanded?.approvedBy ||
        !!ownerLimitText ||
        !!reliance.length ||
        emailDecision ||
        paymentApprovalNeeded ||
        !!budgetExceeded,
    };
    if (demanded?.approvedBy) {
      this.verdict(
        verdicts,
        subject,
        "limits-approval",
        "pass",
        `${this.owner} approved this exact action with ${demanded.label}, as ${this.name(scope.recipient)} asked; the attestation goes with the request.`,
        {
          reason: "approval-given",
          rule: {
            id: demanded.approvedBy,
            text: `${this.owner}'s signed approval, bound to digest ${subject.slice(0, 16)}….`,
          },
        },
      );
      return { outcome: "go", verdicts, decision, ...approvalRequirements };
    }
    this.verdict(
      verdicts,
      subject,
      "limits-approval",
      "pass",
      designatedApproved && effective.basis !== "owner-approval"
        ? "The required designated approval covers this exact action."
        : effective.basis === "owner-approval"
          ? demanded
            ? `${this.owner} approved this exact action with ${demanded.label}, as ${this.name(scope.recipient)} asked.`
            : `${this.owner} approved this exact action.`
          : `Inside what the agent may do on its own, and within ${this.owner}'s limits.`,
      (effective.basis === "owner-approval" || designatedApproved) && !decision.approval
        ? { reason: "approval-given" }
        : decision.approval
          ? {
              reason: "approval-given",
              rule: {
                id: decision.approval,
                text: `${this.owner}'s signed approval, bound to digest ${subject.slice(0, 16)}….`,
              },
            }
          : {},
    );
    return { outcome: "go", verdicts, decision, ...approvalRequirements };
  }

  /**
   * CORE-K-3: the own-list block of a recipient named by party, by actor, or both. A named
   * party is the selected binding; an actor-only address with several bound parties, one of
   * them blocked, is refused as ambiguous (see `TrustResolver.resolveAddressBlock`).
   */
  private recipientBlock(
    address: Partial<AudienceRef> | undefined,
    conversation: Iri | undefined,
  ): { party: Iri; resolution: Resolution } | undefined {
    const { party, actor } = address ?? {};
    const resolver = this.deps.gate.resolver;
    // An address that names only the actor also reaches the party a directory bound it to.
    const discovered =
      party || !actor ? undefined : this.deps.discoveredParty?.(actor, conversation);
    for (const named of discovered ? [party, discovered] : [party]) {
      const label = named ?? actor;
      if (!resolver || !label) return undefined;
      const resolution = resolver.resolveAddressBlock({
        ...(named ? { party: named } : {}),
        ...(actor ? { actor } : {}),
        at: this.deps.now(),
      });
      if (resolution) return { party: label, resolution };
    }
    return undefined;
  }

  private releaseRecipientRefusal(
    address: Partial<AudienceRef> | undefined,
    conversation: Iri | undefined,
  ) {
    if (this.deps.roots) {
      const result = this.deps.roots.resolveRecipient(
        address?.party ?? address?.actor,
        address?.actor,
      );
      if (result?.verdict === "pass") return;
      return {
        detail: "The recipient path is no longer current.",
        reason: result?.reason ?? "lookup-failed",
        path: result,
      };
    }
    if (!address?.party && !address?.actor) return undefined;
    if (!this.deps.gate.resolver)
      return { detail: "The current own-list policy is unavailable for the recipient." };
    const blocked = this.recipientBlock(address, conversation);
    if (blocked)
      return {
        detail: blocked.resolution.path[0]?.says ?? blocked.resolution.answer,
        block: blocked.resolution,
      };
  }

  /** Recipient: looked up through the trust resolver. Returns the reason when it does not pass. */
  private recipientFailure(
    verdicts: CheckVerdict[],
    subject: string,
    address: Partial<AudienceRef> | undefined,
    task: Iri | undefined,
    conversation?: Iri,
    purpose?: Iri,
  ): string | undefined {
    const gate = this.deps.gate;
    const resolver = gate.resolver;
    const party = address?.party ?? address?.actor;
    if (this.deps.roots) {
      const result = this.deps.roots.resolveRecipient(party, address?.actor, task, purpose);
      if (!result) {
        this.verdict(
          verdicts,
          subject,
          "recipient",
          "fail",
          "The recipient does not match the checked scope.",
          { reason: "sender-key-mismatch" },
        );
        return "sender-key-mismatch";
      }
      const reason = result.reason;
      this.verdict(
        verdicts,
        subject,
        "recipient",
        result.verdict,
        reason
          ? "The trust roots could not establish this recipient."
          : "The recipient's key and scope are verified.",
        { ...rootTrace(result), ...(reason && { reason }) },
      );
      if (result.verdict === "pass") this.relyUntil(result.reuseUntil);
      return reason;
    }
    // CORE-K-3: the principal's block is read first, also when no task is known and the
    // recipient would otherwise pass on its introduced key alone.
    const block = this.recipientBlock(address, conversation);
    if (party && block) {
      this.verdict(
        verdicts,
        subject,
        "recipient",
        "fail",
        `${this.name(party)}: ${block.resolution.answer}`,
        { reason: "not-authorised", ...resolutionTrace(block.resolution, gate) },
      );
      return "not-authorised";
    }
    if (resolver && party) this.authorities?.add(party);
    const needsRegistration =
      !!party && !!this.deps.recipientPinned && !this.deps.recipientPinned(party, purpose);
    if (needsRegistration && (!gate.trust?.levels.includes("register") || !resolver || !task)) {
      this.verdict(
        verdicts,
        subject,
        "recipient",
        "fail",
        "The recipient has no own-list pin for this party, purpose and current time.",
        { reason: "source-unknown" },
      );
      return "source-unknown";
    }
    if (!party) {
      this.verdict(
        verdicts,
        subject,
        "recipient",
        "not-applicable",
        "The message goes to no one in particular.",
        {
          reason: NOT_APPLICABLE.noPrincipal,
        },
      );
      return undefined;
    }
    if (!resolver || !task) {
      this.verdict(
        verdicts,
        subject,
        "recipient",
        "pass",
        `${this.name(party)}'s agent is reached through the key pinned when the two were introduced.`,
      );
      return undefined;
    }
    const label = gate.taskLabel?.(task) ?? idWords(task, this.name);
    const r = resolver.resolveRecipient({
      party,
      task,
      taskLabel: label,
      at: this.deps.now(),
      purpose,
      ...(needsRegistration ? { registeredRole: true } : {}),
    });
    const resolution = resolutionTrace(r, this.deps.gate);
    if (r.outcome === "accepted") {
      this.relyOnResolution(r);
      this.verdict(verdicts, subject, "recipient", "pass", `${this.name(party)}: ${r.answer}`, {
        ...resolution,
        ...(r.rule ? { rule: { id: r.rule.id, text: r.path.at(-1)?.says ?? r.answer } } : {}),
      });
      return undefined;
    }
    if (
      r.outcome === "no-route" &&
      !needsRegistration &&
      conversation &&
      this.deps.isReplyTo(conversation, party)
    ) {
      this.verdict(
        verdicts,
        subject,
        "recipient",
        "pass",
        `A reply to ${this.name(party)}'s verified agent, which opened this conversation; no register lists private persons.`,
        {
          ...resolution,
          rule: { id: conversation, text: "Replies go to the verified sender of the request." },
        },
      );
      return undefined;
    }
    if (r.outcome === "no-route") {
      this.verdict(
        verdicts,
        subject,
        "recipient",
        "indeterminate",
        `${this.name(party)}: ${r.answer}`,
        {
          reason: "lookup-failed",
          ...resolution,
        },
      );
      return "lookup-failed";
    }
    this.verdict(verdicts, subject, "recipient", "fail", `${this.name(party)}: ${r.answer}`, {
      reason: "not-authorised",
      ...resolution,
    });
    return "not-authorised";
  }

  private registeredRecipient(actor?: Iri, party?: Iri, task?: Iri): boolean {
    const gate = this.deps.gate;
    if (
      !actor ||
      !party ||
      !task ||
      this.deps.recipientBound?.(actor, party) !== true ||
      !gate.trust?.levels.includes("register")
    )
      return false;
    const resolution = gate.resolver?.resolveRecipient({
      party,
      task,
      taskLabel: gate.taskLabel?.(task) ?? idWords(task, this.name),
      registeredRole: true,
      at: this.deps.now(),
    });
    this.relyOnResolution(resolution);
    return resolution?.outcome === "accepted";
  }

  /** Disclosure: is what goes out what the request and the purpose need, and no more? */
  private disclosure(
    verdicts: CheckVerdict[],
    subject: string,
    intent: ActionIntent,
  ): string | undefined {
    const scope = IntentScopeNode.fromIntent(intent);
    const p = intent.parameters;
    if (scope.action === "distribute" && Array.isArray(p.evidence)) {
      const offer =
        typeof p.termsDigest === "string" ? this.deps.offerTerms(p.termsDigest) : undefined;
      const requested = this.deps.recordRelease?.(intent)
        ? this.deps.gate.purposes?.[scope.purpose ?? ""]
        : Array.isArray(offer?.evidenceRequest)
          ? offer.evidenceRequest.map((r) => String((r as JsonObject).claimType))
          : undefined;
      const items = p.evidence.map((id) => this.disclosedFact(intent, String(id)));
      if (
        this.deps.gate.selectiveAnnual &&
        items.some(
          (item) =>
            item && !this.deps.gate.purposes?.[scope.purpose ?? ""]?.includes(item.claimType),
        )
      ) {
        this.verdict(
          verdicts,
          subject,
          "disclosure",
          "fail",
          "The requested private claim is outside the principal’s permitted disclosure scope; it is withheld.",
          { reason: "excessive-scope" },
        );
        return "excessive-scope";
      }
      if (!requested) {
        this.verdict(
          verdicts,
          subject,
          "disclosure",
          "indeterminate",
          "What the request needs cannot be found.",
          {
            reason: "missing-context",
          },
        );
        return "missing-context";
      }
      if (
        !this.checkAccessScope(
          intent,
          typeof offer?.retentionDays === "number" ? offer.retentionDays : undefined,
        )
      ) {
        this.verdict(
          verdicts,
          subject,
          "disclosure",
          "fail",
          "The requested pod grant exceeds the agreed resource, reader or retention.",
          { reason: "excessive-scope" },
        );
        return "excessive-scope";
      }
      const extra = items.filter((f) => !f || !requested.includes(f.claimType));
      const missing = requested.filter((t) => !items.some((f) => f?.claimType === t));
      const rule = {
        id: String(p.termsDigest),
        text: `The request asks for ${listWords(requested.map((t) => idWords(t)))}; ${p.access ? "a pod grant covers only an agreed statement, the verified reader and the agreed retention" : "by value is the only form in this configuration"}.`,
      };
      if (extra.length > 0) {
        this.verdict(
          verdicts,
          subject,
          "disclosure",
          "fail",
          `${extra.length} item(s) would go that the request does not need.`,
          { reason: "excessive-scope", rule },
        );
        return "excessive-scope";
      }
      this.verdict(
        verdicts,
        subject,
        "disclosure",
        "pass",
        `Only what the request needs goes: ${listWords(this.labels(intent))}${
          missing.length > 0 ? ` (nothing held for ${listWords(missing)})` : ""
        }.`,
        { reason: "minimal-disclosure", rule },
      );
      return;
    }
    this.verdict(
      verdicts,
      subject,
      "disclosure",
      "not-applicable",
      "This action passes on no personal data.",
      {
        reason: NOT_APPLICABLE.noPersonalData,
      },
    );
  }

  /**
   * UNS-1: re-evaluate an item's distribution terms at the current time, exactly as the data
   * terms check does, for the last recheck of a relayed part after the release's waits.
   */
  distributionTerms(
    terms: ItemTerms | undefined,
    use: { target: Iri; purpose?: Iri; recipient?: Iri; retentionDays?: number },
  ): TermsVerdict {
    return this.distributionTermsWithRecipient(terms, use).terms;
  }

  private hasAttachedTerms(fact: AdmittedFact | undefined) {
    return (
      !!fact?.admittedAt &&
      !!fact.terms &&
      !!fact.statement &&
      digestOf(fact.terms) !== digestOf(fact.statement?.terms ?? null)
    );
  }

  private knownParty = (iri: string) =>
    this.deps.knownParty?.(iri) || this.deps.gate.resolver?.knowsParty(iri) === true;

  private isIssuer(claim: { issuer?: unknown }) {
    return (
      claim.issuer === this.deps.identity.actor ||
      (!!this.deps.identity.party && claim.issuer === this.deps.identity.party)
    );
  }

  /** Rebuild the holder's terms from the admitted fact, including earlier holders' limits. */
  private holderTerms(claim: {
    id?: unknown;
    issuer?: unknown;
    terms?: unknown;
  }): ItemTerms | undefined {
    if (this.isIssuer(claim)) return;
    const fact = this.deps.memory.facts.get(String(claim.id ?? digestOf(claim)));
    if (!fact?.terms) {
      if (
        claim.terms &&
        digestOf(termsForForwarding(claim.terms as unknown as ItemTerms, "")) !==
          digestOf(claim.terms)
      )
        throw new TypeError("Missing admission time.");
      return undefined;
    }
    const rewritten = termsForForwarding(fact.terms, fact.admittedAt ?? "");
    return digestOf(rewritten) === digestOf(claim.terms ?? null) ? undefined : rewritten;
  }

  attachHolderTerms(items: readonly EvidenceItem[]): EvidenceItem[] {
    return items.map(({ terms: _untrusted, ...item }) => {
      if (!isClaimEvidence(item)) return item;
      try {
        const terms = this.holderTerms(unverifiedEvidenceClaim(item));
        return terms ? { ...item, terms: terms as unknown as JsonObject } : item;
      } catch {
        // The final gate refuses an uninspectable statement or an unexpressible deadline.
        return item;
      }
    });
  }

  private distributionTermsWithRecipient(
    terms: ItemTerms | undefined,
    use: { target: Iri; purpose?: Iri; recipient?: Iri; retentionDays?: number },
  ) {
    let recipientBlock: Resolution | undefined;
    const verdict = evaluateItemTerms(
      terms,
      {
        admittedAt: this.deps.memory.facts.get(use.target)?.admittedAt,
        name: this.deps.gate.name,
        agent: this.deps.identity.actor,
        party: this.deps.identity.party,
        knownParty: this.knownParty,
        action: "distribute",
        target: use.target,
        ...(use.purpose ? { purpose: use.purpose } : {}),
        ...(use.recipient ? { recipient: use.recipient } : {}),
        ...(use.retentionDays === undefined ? {} : { retentionDays: use.retentionDays }),
        at: this.deps.now(),
        recipientAllowed: (role) => {
          const resolution = this.recipientRole(use.recipient, role);
          if (resolution?.outcome === "blocked") recipientBlock = resolution;
          return resolution?.outcome === "accepted";
        },
      },
      undefined,
      activeConfiguration(this.deps.gate),
    );
    return { terms: verdict, recipientBlock };
  }

  private recipientRole(
    party: string | undefined,
    role: string,
    record = true,
  ): Resolution | undefined {
    if (!party) return undefined;
    if (this.deps.roots) {
      const result = this.deps.roots.resolveRecipient(party, undefined, role);
      if (result?.verdict !== "pass" || result.authority.root?.kind === "direct-party") return;
      return {
        outcome: "accepted",
        path: [],
        question: role,
        answer: "Registered",
        checkedAt: result.checkedAt,
      };
    }
    const resolution = this.deps.gate.resolver?.resolveRecipient({
      party,
      task: role,
      taskLabel: idWords(role, this.name),
      registeredRole: true,
      at: this.deps.now(),
    });
    if (record) this.relyOnResolution(resolution);
    return resolution;
  }

  private recipientAllows(party: string | undefined, role: string): boolean {
    return this.recipientRole(party, role)?.outcome === "accepted";
  }

  private missingRecipientRole(
    terms: ItemTerms | undefined,
    recipient: Iri | undefined,
  ): { block?: Resolution } | undefined {
    if (terms?.recipientMustBe) {
      const resolution = this.recipientRole(recipient, terms.recipientMustBe.task);
      if (resolution?.outcome !== "accepted")
        return { block: resolution?.outcome === "blocked" ? resolution : undefined };
    }
    for (const inherited of terms?.inherited ?? []) {
      const missing = this.missingRecipientRole(inherited.terms ?? undefined, recipient);
      if (missing) return missing;
    }
  }

  /** Data terms: do the terms on each item allow this use and this recipient? */
  private modelTerms(rules: TermsVerdict, intent: ActionIntent, item: string): TermsVerdict {
    if (this.deps.gate.configuration?.layers["usage-control"] !== "odrl-model-tighten")
      return rules;
    if (rules.verdict !== "pass") return rules;
    const model = this.deps.gate.usageModel;
    if (!model)
      return {
        verdict: "indeterminate",
        reason: "unsupported-configuration",
        text: "The configured usage model is unavailable.",
      };
    const action = intent instanceof ActionIntentNode ? intent : ActionIntentNode.toNode(intent);
    const termsDigest = action.live.parameters.termsDigest;
    const request = typeof termsDigest === "string" ? this.deps.offerTerms(termsDigest) : undefined;
    const input = Object.freeze({
      action: canonicalJson(action.toObject()),
      actionDigest: actionDigest(intent),
      operation: action.operation,
      ...(action.purpose ? { purpose: action.purpose } : {}),
      ...(action.recipient ? { recipient: action.recipient } : {}),
      item,
      ...(request ? { request: canonicalJson(request) } : {}),
      at: this.deps.now(),
    });
    const reviewed = tightenUsage(rules, input, model);
    if (reviewed.opinion)
      this.emit({
        part: "record",
        kind: "record",
        caption: "The model's opinion is recorded after the rules permit this use.",
        fact: {
          id: actionDigest(intent),
          label: "The model's opinion about this use",
          claimType: "usage-model.opinion",
          subject: item,
          source: model.id,
          value: {
            input,
            rules: { ...rules },
            opinion: reviewed.opinion,
            at: this.deps.now(),
          },
        },
      });
    return reviewed.terms;
  }

  /**
   * What the principal's mandate says about passing one item on. Sending is an action whether or
   * not the message asks for anything (CORE-E-5), so the question is asked for the item and not
   * only for the action the message proposes. A rule that names the item decides before one for
   * the operation. A prohibition or a rule that cannot be decided counts wherever it is found.
   *
   * With no `targets` the action stage has decided the operation, and only the item is left.
   */
  private conveyance(
    item: string | undefined,
    scope: ConveyanceScope,
    targets: readonly Iri[] = [],
    m = this.deps.mandate(),
  ): Conveyance {
    const at = this.deps.now();
    if (!m || mandateWindowFailure(m, at)) return { answer: "none" };
    const ask = (target: Iri) => {
      let rule: MandateRule | undefined;
      const { outcome, reason } = evaluateIntent({
        loaded: { mandate: m, digest: digestOf(m) },
        intent: {
          action: "distribute",
          target,
          operation: target,
          conversation: scope.conversation,
          ...(scope.purpose ? { purpose: scope.purpose } : {}),
          ...(scope.recipient ? { recipient: scope.recipient } : {}),
          parameters: {},
        },
        decider: this.deps.identity.actor,
        at,
        requiresPerson: this.deps.gate.personDecisions?.some(
          ({ action }) => action === "distribute",
        ),
        engine: this.deps.policyEngine,
        onMatchedPermission: (match) => {
          rule = match.rule;
        },
        onMatchedProhibition: (matched) => {
          rule = matched;
        },
      });
      const answer: Conveyance["answer"] =
        outcome === "indeterminate"
          ? "undecided"
          : outcome === "permit"
            ? rule?.approvals
              ? "approver"
              : "allows"
            : outcome === "approval-required" || reason === "approval-required"
              ? rule?.approvals
                ? "approver"
                : "approval"
              : reason === NO_MANDATE_GRANT
                ? "none"
                : "prohibited";
      return {
        answer,
        ...(answer === "undecided" ? { reason: policyReason(reason) } : {}),
        target,
        ...(rule ? { rule } : {}),
        named: rule ? rule.target === target : answer === "approval",
      };
    };
    const own = item === undefined ? undefined : ask(item);
    if (own?.answer === "prohibited") return own;
    let restricted = own?.answer === "undecided" ? own : undefined;
    const others: ReturnType<typeof ask>[] = [];
    for (const target of new Set(targets)) {
      const candidate = ask(target);
      if (candidate.answer === "prohibited") return candidate;
      if (
        candidate.answer === "undecided" &&
        (!restricted ||
          termsPriority(conveyanceReason(candidate)) > termsPriority(conveyanceReason(restricted)))
      )
        restricted = candidate;
      others.push(candidate);
    }
    return (
      restricted ??
      (own?.named ? own : undefined) ??
      others.find(({ answer }) => answer === "approver") ??
      others.find(({ answer }) => answer === "approval") ??
      others.find(({ answer }) => answer === "allows") ?? { answer: "none" }
    );
  }

  /**
   * What the mandate says about passing on a paper that supports the action, such as a membership
   * or an authorization. Such a paper goes with the action, so only a rule about the paper itself
   * counts, or a prohibition that names no target and so covers every paper (CORE-E-13). With no
   * such rule for this recipient and purpose the answer is `none`.
   */
  private paperConveyance(id: string | undefined, scope: ConveyanceScope): Conveyance {
    const m = this.deps.mandate();
    if (!m) return { answer: "none" };
    const about = (policy: OwnerMandate["autonomous"]): OwnerMandate["autonomous"] => ({
      ...policy,
      permissions: (policy.permissions ?? []).filter(({ target }) => !!id && target === id),
      prohibitions: (policy.prohibitions ?? []).filter(({ target }) => !target || target === id),
    });
    return this.conveyance(id ?? "urn:awp:unnamed-paper", scope, [], {
      ...m,
      autonomous: about(m.autonomous),
      withApproval: about(m.withApproval),
    });
  }

  /**
   * The evidence of an opening that a `describe` may carry: only what leaves without a question.
   * The rest waits for the action itself, where the principal is asked once.
   * `allowed` is whether the mandate allows that action without a question. It decides for the
   * papers that support the action, where no rule applies to the paper itself.
   */
  describable(
    evidence: readonly EvidenceItem[],
    opening: ActionIntent,
    allowed: boolean,
  ): readonly EvidenceItem[] {
    return evidence.filter((item) => {
      const supporting = item.role !== "credential";
      const ids = this.statementIds(item);
      if (ids.length === 0 && !supporting) return false;
      const scope = IntentScopeNode.fromIntent(opening);
      return (ids.length > 0 ? ids : [undefined]).every((id) => {
        const { answer } = supporting
          ? this.paperConveyance(id, scope)
          : this.conveyance(id, scope, [scope.target, scope.operation]);
        if (supporting && answer === "none") return allowed;
        const own = id && this.principalUse(this.deps.memory.facts.get(id), scope, false);
        return (!own || own.verdict === "pass") && answer === "allows";
      });
    });
  }

  /**
   * What the mandate says about each statement that a message carries, whatever its kind or role.
   */
  private conveyedItems(
    message: AnyMessage,
    {
      intent,
      intentApproved,
      intentApprovedBy,
      operation = "urn:awp:send-message",
      opening,
    }: MessageAction,
    purpose: Iri | undefined,
    saved: boolean,
  ) {
    // An action that passes data on was decided for its operation in the action stage.
    const decided = intent?.action === "distribute";
    const named = [intent?.target, intent?.parameters.evidence].flat();
    const scope = {
      conversation: message.conversation,
      ...((purpose ?? opening?.purpose) ? { purpose: purpose ?? opening?.purpose } : {}),
      ...(message.to ? { recipient: message.to.party ?? message.to.actor } : {}),
    };
    const targets = decided
      ? []
      : [(intent ?? opening)?.target ?? operation, operation, opening?.operation ?? operation];
    const conveyed: CarriedStatement[] = [];
    for (const item of this.carriedStatements(message.evidence ?? [], scope, targets, saved)) {
      const { id, answer, rule } = item;
      // Only a yes to the exact action that names this statement also covers the statement.
      const approved =
        decided &&
        named.includes(id ?? null) &&
        (answer === "approval"
          ? intentApproved === true
          : answer === "approver" && !!rule?.approvals && !!intentApprovedBy?.(rule.approvals));
      conveyed.push(
        approved
          ? { ...item, answer: "allows", ...(answer === "approver" && { byApprover: true }) }
          : item,
      );
      if (answer === "prohibited") break;
    }
    return conveyed;
  }

  carriedItemDecision(
    message: AnyMessage,
    opts: MessageAction,
    purpose: Iri | undefined,
    saved?: { readonly retentionDays?: number; readonly relayed?: boolean },
  ) {
    const conveyed = this.conveyedItems(message, opts, purpose, saved !== undefined);
    const ruled = conveyed.filter(({ answer }) => answer === "approval");
    let kept: CarriedStatement | undefined;
    for (const item of conveyed) {
      const { answer } = item;
      if (
        answer === "allows" ||
        (message.kind !== "describe" && (answer === "none" || answer === "approval"))
      )
        continue;
      if (!kept || termsPriority(conveyanceReason(item)) > termsPriority(conveyanceReason(kept)))
        kept = item;
      if (answer === "prohibited") break;
    }
    return {
      conveyed,
      ruled,
      kept,
      reason: kept
        ? conveyanceReason(kept)
        : ((saved && this.carriedTermsRefusal(message, opts, purpose, ruled[0], saved)) ??
          (ruled.length > 0 && !opts.approved ? "approval-required" : undefined)),
    };
  }

  private carriedTermsRefusal(
    message: AnyMessage,
    opts: MessageAction,
    purpose: Iri | undefined,
    ruled: CarriedStatement | undefined,
    { retentionDays, relayed }: { readonly retentionDays?: number; readonly relayed?: boolean },
  ): string | undefined {
    const current = profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2";
    const operation = this.messageReleaseOperation(message, opts);
    const intent: ActionIntent = {
      action: "distribute",
      operation,
      target: ruled?.target ?? opts.intent?.target ?? operation,
      recipient: message.to?.party ?? message.to?.actor,
      purpose,
      conversation: message.conversation,
      parameters: {},
    };
    for (const evidence of message.evidence ?? []) {
      if (!isClaimEvidence(evidence) && evidence.format !== "origin-hosted") continue;
      try {
        const claim = this.carriedClaim(evidence, true);
        if (!claim) continue;
        if (relayed && message.content?.some(({ digest }) => digest === claim.contentDigest))
          continue;
        const id = String(claim.id ?? digestOf(claim));
        const fact = this.deps.memory.facts.get(id);
        const own = current && this.isIssuer(claim);
        if (fact?.digest && fact.digest !== digestOf(claim)) return "evidence-invalid";
        if (current && isClaimEvidence(evidence) && !this.holderTermsMatch(evidence, claim))
          return "terms-not-acceptable";
        const terms = this.carriedClaimTerms(evidence, claim, fact, intent, current);
        if (
          (terms?.verdict === "indeterminate" && !current) ||
          ((terms?.reason === "prohibited" || terms?.prohibited) && (fact || current))
        )
          return terms.reason ?? "indeterminate-policy";
        if (!fact && !own) {
          if (claim.issuer !== this.deps.identity.party) return "evidence-invalid";
          continue;
        }
        const { blocked } = this.carriedCredentialTerms(
          undefined,
          message.id,
          intent,
          opts,
          fact ?? this.issuerFact(claim),
          retentionDays,
          current,
        );
        if (blocked) return blocked;
      } catch {
        return "evidence-invalid";
      }
    }
  }

  /** The claim in an item. A saved message can also rest on the hosted fact that was admitted. */
  private carriedClaim(evidence: EvidenceItem, saved = false) {
    if (evidence.format !== "origin-hosted") return unverifiedEvidenceClaim(evidence);
    const hosted = this.deps.gate.originHosted?.claim(evidence.value);
    if (hosted) return hosted.live as ReturnType<typeof unverifiedEvidenceClaim>;
    if (!saved) return;
    const locator = originLocator(evidence.value);
    const statement = this.deps.memory.facts.get(locator.string("recordId")!)?.statement;
    if (
      statement?.issuer === locator.string("source") &&
      statement?.method === "published-by-lender"
    )
      return statement;
  }

  private issuerFact(claim: ReturnType<typeof unverifiedEvidenceClaim>): AdmittedFact {
    return {
      id: String(claim.id ?? digestOf(claim)),
      label: String(claim.claimType),
      source: String(claim.issuer),
      claimType: String(claim.claimType),
      statement: claim,
    };
  }

  private holderTermsMatch(
    evidence: EvidenceItem,
    claim: ReturnType<typeof unverifiedEvidenceClaim>,
  ) {
    try {
      return digestOf(this.holderTerms(claim) ?? null) === digestOf(evidence.terms ?? null);
    } catch {
      return false;
    }
  }

  private carriedClaimTerms(
    evidence: EvidenceItem,
    claim: ReturnType<typeof unverifiedEvidenceClaim>,
    fact: AdmittedFact | undefined,
    intent: ActionIntent,
    current: boolean,
  ) {
    if (!claim.terms || (current && this.isIssuer(claim))) return;
    return evaluateItemTerms(
      claim.terms as unknown as ItemTerms,
      {
        admittedAt: fact?.admittedAt,
        forwarding: !isClaimEvidence(evidence),
        name: this.deps.gate.name,
        agent: this.deps.identity.actor,
        party: this.deps.identity.party,
        knownParty: this.knownParty,
        action: "distribute",
        target: String(claim.id ?? digestOf(claim)),
        purpose: intent.purpose,
        recipient: intent.recipient,
        at: this.deps.now(),
      },
      undefined,
      activeConfiguration(this.deps.gate),
    );
  }

  private carriedCredentialTerms(
    verdicts: CheckVerdict[] | undefined,
    subject: string,
    intent: ActionIntent,
    opts: MessageAction,
    fact: AdmittedFact,
    retentionDays: number | undefined,
    current: boolean,
  ) {
    const release = {
      fact,
      carried: new Set([fact.id]),
      approved:
        opts.approved === true ||
        (current &&
          opts.intent?.action === "distribute" &&
          Array.isArray(opts.intent.parameters.evidence) &&
          opts.intent.parameters.evidence.includes(fact.id) &&
          (opts.intentApproved === true ||
            (!!opts.intentApprovedBy && this.canApproveTerms(opts.intent, opts.intentApprovedBy)))),
      asked: false,
      prohibited: false,
    };
    const blocked = this.dataTerms(
      verdicts,
      subject,
      {
        ...intent,
        action: "distribute",
        parameters: {
          evidence: [fact.id],
          ...(retentionDays === undefined ? {} : { retentionDays }),
        },
      },
      release,
    );
    return { blocked, asked: release.asked, prohibited: release.prohibited };
  }

  private messageReleaseOperation(message: AnyMessage, opts: MessageAction): Iri {
    return (
      opts.operation ??
      (message.kind === "deliver" &&
      profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2"
        ? message.body.operation.id
        : "urn:awp:send-message")
    );
  }

  /** The statements in these items that the mandate decides about, each with its answer. */
  private *carriedStatements(
    evidence: readonly EvidenceItem[],
    scope: ConveyanceScope,
    targets: readonly Iri[],
    saved = false,
  ): IterableIterator<CarriedStatement> {
    for (const item of evidence) {
      const supporting = item.role !== "credential";
      const ids = this.statementIds(item, saved);
      if (saved && item.format === "origin-hosted" && ids.length === 0) continue;
      for (const id of ids.length > 0 ? ids : [undefined]) {
        const result = supporting
          ? this.paperConveyance(id, scope)
          : this.conveyance(id, scope, targets);
        if (supporting && result.answer === "none") continue;
        yield {
          ...result,
          id,
          label:
            (id === undefined ? undefined : this.deps.memory.facts.get(id)?.label) ?? "a statement",
        };
      }
    }
  }

  /**
   * Record what the mandate says about a carried statement, with the rule that says it. Only the
   * approval that a statement lacks is a question for the approval check (CORE-OUT-7).
   */
  private conveyanceVerdict(out: CheckVerdict[], subject: string, item: CarriedStatement): string {
    const { answer, label, rule } = item;
    const [verdict, says] = (
      {
        allows: ["pass", "lets it go"],
        prohibited: ["fail", "forbids passing it on"],
        undecided: ["indeterminate", "cannot be decided for passing it on"],
        none: ["fail", "has no rule that lets it go"],
        approval: ["fail", "lets it go only with an approval that is missing"],
        approver: ["fail", "lets it go only with an approval that is missing"],
      } as const
    )[answer];
    const reason = conveyanceReason(item) ?? "within-mandate";
    this.verdict(
      out,
      subject,
      reason === "approval-required" ? "limits-approval" : "mandate",
      verdict,
      `${label}: ${this.owner}'s mandate ${says}.`,
      { reason, ...this.statementRule(rule, answer === "approval") },
    );
    return reason;
  }

  private statementRule(rule: MandateRule | undefined, withApproval: boolean) {
    return rule?.id
      ? {
          rule: {
            id: rule.id,
            text: ruleText(rule, { owner: this.owner, name: this.name, withApproval }),
          },
        }
      : {};
  }

  /** The identifiers of the statements in a carried item, or none when it cannot be read. */
  private statementIds(item: EvidenceItem, saved = false): readonly string[] {
    try {
      const { format, value } = item;
      const ids =
        format === "origin-hosted"
          ? [this.carriedClaim(item, saved)?.id]
          : isClaimEvidence({ ...item, role: "credential" })
            ? [unverifiedEvidenceClaim(item).id]
            : value.startsWith("{") || value.startsWith("[")
              ? inspectEvidenceEnvelope(value, format).credentials.map(
                  (jws) => inspectEvidenceJws(jws).payload.id,
                )
              : [inspectEvidenceJws(value, format).payload.id];
      return ids.filter((id): id is string => typeof id === "string");
    } catch {
      return [];
    }
  }

  /**
   * The principal's mandate governs the issuer's own releases in 0.2 and
   * the principal's unqualified statements under human-approval in 0.1.
   * A permit or prohibition decides the use. Otherwise ask the
   * principal, whose approval binds the held message's digest, recipient, purpose and expiry.
   * Items anyone else supplied keep the default terms (refused unless their terms allow it).
   */
  private principalUse(
    fact: AdmittedFact | undefined,
    scope: ReturnType<typeof IntentScopeNode.fromIntent>,
    approved: boolean,
  ): PrincipalUseVerdict | undefined {
    const principal = this.deps.identity.party;
    if (!principal || !fact) return;
    const current = profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2";
    if (
      current
        ? !fact.statement || !this.isIssuer(fact.statement)
        : this.deps.gate.configuration?.layers["usage-control"] !== "human-approval" ||
          fact.terms ||
          fact.source !== principal
    )
      return;
    const m = this.deps.mandate();
    const now = Date.parse(this.deps.now());
    if (!m || Date.parse(m.validFrom) > now || Date.parse(m.validUntil) <= now)
      return {
        verdict: "fail",
        reason: "not-authorised",
        text: `There is no current mandate from ${this.owner} to decide this use.`,
      };
    const results = [...new Set([scope.target, fact.id])].map((target) =>
      evaluateIntent({
        loaded: { mandate: m, digest: digestOf(m) },
        intent: {
          action: "distribute",
          target,
          operation: scope.operation,
          conversation: scope.conversation,
          ...(scope.purpose ? { purpose: scope.purpose } : {}),
          ...(scope.recipient ? { recipient: scope.recipient } : {}),
          parameters: {},
        },
        decider: this.deps.identity.actor,
        at: this.deps.now(),
        engine: this.deps.policyEngine,
      }),
    );
    const prohibited = results.some(
      (v) => v.outcome === "deny" && v.reason.startsWith("prohibited"),
    );
    if (!prohibited) {
      let undecided: string | undefined;
      for (const result of results) {
        if (result.outcome !== "indeterminate") continue;
        const reason = policyReason(result.reason);
        if (termsPriority(reason) > termsPriority(undecided)) undecided = reason;
      }
      if (undecided)
        return {
          verdict: "indeterminate",
          reason: undecided,
          text: `${this.owner}'s mandate cannot be decided for this use.`,
        };
    }
    if (prohibited || results.some((v) => v.outcome === "deny" && v.reason !== NO_MANDATE_GRANT))
      return {
        verdict: "fail",
        reason: prohibited ? "prohibited" : "not-authorised",
        text: `${this.owner}'s mandate forbids this use of ${this.owner}'s own statement.`,
      };
    if (
      results.some((v) => v.outcome === "permit") &&
      !results.some((v) => v.outcome === "approval-required")
    )
      return {
        verdict: "pass",
        text: `${this.owner}'s mandate allows this use of ${this.owner}'s own statement.`,
      };
    return approved
      ? {
          verdict: "pass",
          reason: "approval-given",
          text: `${this.owner} approved this exact release of ${this.owner}'s own statement.`,
        }
      : {
          verdict: "ask-principal",
          reason: "approval-required",
          text: `No rule in ${this.owner}'s mandate decides this use of ${this.owner}'s own statement, so ${this.owner} decides.`,
        };
  }

  private canApproveTerms(
    intent: ActionIntent,
    approved?: (rule: ApprovalsRule) => boolean,
  ): boolean {
    const mandate = this.deps.mandate();
    if (!mandate) return false;
    let rule: ApprovalsRule | undefined;
    const decision = evaluateIntent({
      loaded: { mandate, digest: digestOf(mandate) },
      intent,
      decider: this.deps.identity.actor,
      at: this.deps.now(),
      engine: this.deps.policyEngine,
      requiresPerson: this.deps.gate.personDecisions?.some(
        ({ action }) => action === intent.action,
      ),
      onMatchedPermission: (match) => {
        rule = match.rule.approvals;
      },
    });
    if (approved) return !!rule && approved(rule);
    return decision.outcome === "approval-required" || !!rule;
  }

  private dataTerms(
    verdicts: CheckVerdict[] | undefined,
    subject: string,
    intent: ActionIntent,
    release?: {
      readonly approved: boolean;
      asked?: boolean;
      prohibited?: boolean;
      carried?: ReadonlySet<string>;
      fact?: AdmittedFact;
    },
    mandate?: OdrlRule,
  ): string | undefined {
    const scope = IntentScopeNode.fromIntent(intent);
    const p = intent.parameters;
    const configuration = activeConfiguration(this.deps.gate);
    const current = profileVersion(configuration, "usage-control") === "0.2";
    const at = this.deps.now();
    const issuerTerms =
      scope.action === "distribute" &&
      typeof p.attachedTerms === "string" &&
      (!current ||
        !Array.isArray(p.evidence) ||
        p.evidence.every((id) => {
          const fact = this.disclosedFact(intent, String(id));
          return !!fact && fact.source === this.deps.identity.party && !fact.terms;
        })) &&
      !this.deps.recordRelease?.(intent)
        ? p.attachedTerms
        : undefined;
    // Issuer-authored text cannot hide unsupported machine terms on the actual items.
    let screened: TermsVerdict | undefined;
    for (const id of scope.action === "distribute" && Array.isArray(p.evidence) ? p.evidence : []) {
      const fact = this.disclosedFact(intent, String(id));
      if (!fact?.terms || current) continue;
      if (this.hasAttachedTerms(fact) && !screened)
        screened = {
          verdict: "fail",
          reason: "terms-not-acceptable",
          text: "The message cannot carry the holder's terms.",
        };
      const checked = evaluateItemTerms(fact.terms, {
        name: this.deps.gate.name,
        agent: this.deps.identity.actor,
        action: "distribute",
        target: fact.id,
        purpose: scope.purpose,
        recipient: scope.recipient,
        at,
      });
      if (checked.reason === "prohibited") {
        // Ordinary releases record the prohibition with the item's full context below.
        screened = issuerTerms === undefined ? undefined : checked;
        break;
      }
      if (
        checked.verdict === "indeterminate" &&
        (!screened || termsPriority(checked.reason) > termsPriority(screened.reason))
      )
        screened = checked;
    }
    if (screened) {
      if (verdicts)
        this.verdict(verdicts, subject, "data-terms", screened.verdict, screened.text, {
          reason: screened.reason,
        });
      return screened.reason ?? "unsupported-term";
    }
    if (issuerTerms !== undefined) {
      // An issuer releasing its own statement: the terms it attaches travel with it.
      if (verdicts)
        this.verdict(
          verdicts,
          subject,
          "data-terms",
          "pass",
          `${this.owner}'s own terms go with it: ${issuerTerms}`,
          typeof p.termsId === "string" ? { rule: { id: p.termsId, text: issuerTerms } } : {},
        );
      return undefined;
    }
    if (scope.action !== "distribute" || !Array.isArray(p.evidence)) {
      if (verdicts)
        this.verdict(
          verdicts,
          subject,
          "data-terms",
          "not-applicable",
          "This action passes on no personal data.",
          {
            reason: NOT_APPLICABLE.noPersonalData,
          },
        );
      return undefined;
    }
    if (p.evidence.length === 0 && typeof p.recordFrom === "number") {
      // Brief 31 item 4: a range record release that discloses no fact still records the
      // check. Whole-record releases keep their recorded rows (fee-dispute is unchanged).
      if (verdicts)
        this.verdict(verdicts, subject, "data-terms", "not-applicable", "Nothing is disclosed.", {
          reason: NOT_APPLICABLE.noData,
        });
      return undefined;
    }
    let blocked: string | undefined;
    const access = verdicts && this.deps.gate.accessPod && p.access !== undefined;
    const requests = access ? accessRequests.safeParse(p.access).data : undefined;
    const ruledItems: {
      id: string;
      fact?: AdmittedFact;
      terms?: ItemTerms;
      t: TermsVerdict;
      recipientBlock?: Resolution;
    }[] = [];
    for (const id of p.evidence) {
      const fact = release?.fact ?? this.disclosedFact(intent, String(id));
      const issuer = current && fact?.statement && this.isIssuer(fact.statement);
      const terms: ItemTerms | undefined = issuer ? undefined : fact?.terms;
      let recipientBlock: Resolution | undefined;
      const t: TermsVerdict = issuer
        ? { verdict: "pass", text: "The issuer's terms apply to the recipient." }
        : evaluateItemTerms(
            terms,
            {
              admittedAt: fact?.admittedAt,
              forwarding:
                !release?.carried?.has(String(id)) &&
                !requests?.some((request) => request.item === id),
              name: this.deps.gate.name,
              agent: this.deps.identity.actor,
              party: this.deps.identity.party,
              knownParty: this.knownParty,
              action: "distribute",
              target: String(id),
              ...(scope.purpose ? { purpose: scope.purpose } : {}),
              ...(scope.recipient ? { recipient: scope.recipient } : {}),
              ...(typeof p.retentionDays === "number" &&
              !requests?.some((request) => request.item === id)
                ? { retentionDays: p.retentionDays }
                : {}),
              at,
              recipientAllowed: (role) => {
                const resolution = this.recipientRole(scope.recipient, role, !!verdicts);
                if (resolution?.outcome === "blocked") recipientBlock = resolution;
                return resolution?.outcome === "accepted";
              },
            },
            undefined,
            configuration,
          );
      ruledItems.push({ id: String(id), fact, terms, t, recipientBlock });
      if (t.reason === "prohibited" || t.prohibited) break;
    }
    const allRulesPermit = ruledItems.every(({ t }) => t.verdict === "pass");
    const accessPlan = access && allRulesPermit ? this.planAccess(intent, mandate) : undefined;
    if (access) this.checkedAccess.delete(subject);

    for (const { id, fact, terms, t: rules, recipientBlock: blockedRole } of ruledItems) {
      const own =
        release && !(current && rules.verdict === "fail") && rules.reason !== "prohibited"
          ? this.principalUse(fact, scope, release.approved)
          : undefined;
      const t: PrincipalUseVerdict =
        own ?? (verdicts && allRulesPermit ? this.modelTerms(rules, intent, id) : rules);
      let verdict = t.verdict;
      let text = t.text;
      let reason = t.reason;
      let recipientBlock = blockedRole;
      if (
        current &&
        verdict === "indeterminate" &&
        fact?.source === this.deps.identity.party &&
        this.deps.identity.party &&
        !terms?.inherited &&
        this.canApproveTerms(intent) &&
        !textProhibition(
          terms,
          {
            agent: this.deps.identity.actor,
            party: this.deps.identity.party,
            knownParty: this.knownParty,
            admittedAt: fact?.admittedAt,
            action: "distribute",
            target: id,
            purpose: scope.purpose,
            recipient: scope.recipient,
            at,
          },
          this.deps.policyEngine ?? solidOdrlEngine,
          configuration,
        )
      ) {
        verdict = release?.approved ? "pass" : "ask-principal";
      }
      if (verdict === "pass" && terms?.recipientMustBe && scope.recipient) {
        const resolution = this.recipientRole(
          scope.recipient,
          terms.recipientMustBe.task,
          !!verdicts,
        );
        if (resolution?.outcome !== "accepted") {
          if (resolution?.outcome === "blocked") recipientBlock = resolution;
          verdict = "fail";
          reason = "not-authorised";
          text = `Its terms allow sharing only with ${terms.recipientMustBe.label}; ${this.name(scope.recipient)} is not shown to be one.`;
        } else {
          text = `${text} ${this.name(scope.recipient)} is ${terms.recipientMustBe.label} (sector register).`;
        }
      }
      if (access && verdict === "pass" && requests?.some((a) => a.item === id)) {
        if (!accessPlan) {
          verdict = "fail";
          reason = "prohibited";
          text = "The proposed access rule grants more than the terms and mandate allow.";
        } else if (accessPlan.translated) {
          text +=
            " The access rule was translated from the bank's terms and the agreement and grants no more than they allow.";
        }
      }
      // An undecided own-statement use is held only when no other item already stops it.
      if (verdict === "ask-principal") {
        if (!blocked && release) {
          blocked = "approval-required";
          release.asked = true;
        }
      } else if (verdict !== "pass") {
        if (release?.asked) {
          blocked = undefined;
          release.asked = false;
        }
        const failure = reason ?? "indeterminate-policy";
        if (rules.prohibited || !blocked || termsPriority(failure) > termsPriority(blocked)) {
          blocked = failure;
          if (release) release.prohibited = rules.prohibited || failure === "prohibited";
        }
      }
      if (!verdicts) continue;
      const { resolution, linkedInputs: trustInputs } = recipientBlock
        ? resolutionTrace(recipientBlock, this.deps.gate)
        : {};
      if (resolution)
        text = "The principal blocked the authority for the recipient's registration.";
      const { linkedInputs: termsInputs } = termsLinks(this.deps.gate.sink?.linked, terms);
      this.verdict(
        verdicts,
        subject,
        "data-terms",
        verdict,
        `${fact?.label ?? "An item"}: ${lower(text)}`,
        {
          ...(reason ? { reason } : {}),
          ...(resolution ? { resolution } : {}),
          ...(termsInputs || trustInputs
            ? { linkedInputs: [...(termsInputs ?? []), ...(trustInputs ?? [])] }
            : {}),
          rule: {
            id: t.rule ?? terms?.policy?.id ?? "default-terms",
            text: current
              ? text
              : terms
                ? `The issuer's terms: ${termsSummary(terms, this.name)}. They go out with the data.`
                : text,
          },
        },
      );
      if (t.reason === "prohibited" || t.prohibited) break;
    }
    if (!blocked && accessPlan) this.checkedAccess.set(subject, accessPlan.grants);
    return blocked;
  }

  private missingRecordSupport(
    claim: Readonly<Record<string, unknown>>,
    recipient?: string,
  ): boolean {
    return (
      this.deps.gate.recordBackedClaims?.includes(String(claim.claimType)) === true &&
      !this.deps.recordBacks?.(claim, recipient ?? "")
    );
  }

  needsStructuredClaim(intent: ActionIntent, content?: ContentProfile): boolean {
    const kind = intent.parameters.claimType;
    if (typeof kind === "string") return kind !== "unstructured-content";
    const required = this.deps.gate.actionClaims
      ?.filter((rule) => rule.action === intent.action || rule.action === intent.operation)
      .flatMap((rule) => rule.claims);
    if (required?.length) return required.some((claim) => claim !== "unstructured-content");
    const claims =
      intent.purpose &&
      (this.deps.gate.purposes?.[intent.purpose] ?? content?.purposes?.[intent.purpose]);
    return !!claims?.length && !claims.includes("unstructured-content");
  }

  /** The message, its action intent and its conversation name different purposes. */
  stopPurposeConflict(subject: string, verdicts: CheckVerdict[] = []): void {
    this.bindStopSubject(subject);
    this.verdict(
      verdicts,
      subject,
      "disclosure",
      "fail",
      "The message and its action name different purposes.",
      { reason: "purpose-not-permitted" },
    );
    this.decide(
      "stop",
      "A release is checked under one purpose; conflicting purposes cannot leave.",
      "purpose-not-permitted",
    );
  }

  stopEvidence(
    subject: string,
    reason = "evidence-invalid",
    verdicts: CheckVerdict[] = [],
    path?: FactRefusal["path"],
  ): void {
    this.bindStopSubject(subject);
    const structured = reason === "structured-form-required";
    this.verdict(
      verdicts,
      subject,
      "evidence",
      path?.verdict === "indeterminate" ? "indeterminate" : "fail",
      structured
        ? "The action needs a structured claim; prose or a reading cannot supply it."
        : reason === "evidence-invalid"
          ? "The outgoing credential was not verified."
          : "The outgoing credential is ineligible for this release.",
      { reason, ...(path && rootTrace(path)) },
    );
    this.decide(
      "stop",
      structured
        ? "Ask the source for the structured claim."
        : reason === "evidence-invalid"
          ? "Unverified evidence cannot leave."
          : "Ineligible evidence cannot leave.",
      reason,
    );
  }
  stopAgreementCredential(subject: string, reason: string): void {
    this.bindStopSubject(subject);
    this.verdict(
      [],
      subject,
      "evidence",
      "fail",
      "The valuation credential or its current signed status does not authorize acceptance.",
      { reason },
    );
    this.decide("stop", "The acceptance stays inside the gate.", reason);
  }

  async checkAgreementCredential(
    message: MessageNode,
    offer: MessageNode | undefined,
    trust: TrustStore,
  ): Promise<boolean> {
    this.credentialVerdict = undefined;
    const protocol = this.deps.gate.agreementCredential;
    if (!protocol) return true;
    this.bindMessage(message.live);
    const checked = await protocol.check(message, offer, trust, this.deps.now());
    if (checked.state === "not-applicable") return true;
    if (checked.state === "invalid") {
      this.stopAgreementCredential(message.id, checked.reason ?? "evidence-invalid");
      return false;
    }
    // The accountability check comes last (CORE-C-1c): `seal` records this verdict.
    this.credentialVerdict = {
      subject: message.id,
      text:
        checked.state === "agreement"
          ? "The final credential carrier contains both verified proofs over exactly the approved valuation terms."
          : "The final credential carrier is an authentic offer; it creates no agreement without the acceptor's proof.",
    };
    return true;
  }

  stopLimit(subject: string, reason: "round-limit"): void {
    this.bindStopSubject(subject);
    this.verdict(
      [],
      subject,
      "limits-approval",
      "fail",
      "The proposal would exceed the conversation's round limit.",
      { reason },
    );
    this.decide("stop", "The round limit stops the message before release.", reason);
  }

  /** The action that would go now is not the one that the principal approved. */
  unapproved(intent: ActionIntent): void {
    this.beginMessageRun();
    this.setAction(intent);
    this.pendingGo.delete(actionDigest(intent));
    this.verdict(
      [],
      actionDigest(intent),
      "limits-approval",
      "fail",
      `The action that would go now is not the one that ${this.owner} approved.`,
      { reason: "approval-mismatch" },
    );
    this.decide("stop", `This is not the action that ${this.owner} approved.`, "approval-mismatch");
  }

  /** The principal declined a held action: it stops. */
  declined(intent: ActionIntent): void {
    this.setAction(intent);
    if (intent.action === "pay") {
      this.activePayment = PaymentFacts.fromIntent(
        intent,
        this.deps.identity.party ?? this.deps.identity.actor,
        this.deps.now(),
      );
      this.verdict(
        [],
        actionDigest(intent),
        "P6",
        "fail",
        `${this.owner} declined this exact payment and its agreement terms.`,
        { reason: "approval-denied" },
      );
    }
    this.pendingGo.delete(actionDigest(intent));
    this.decide("stop", `${this.owner} declined; the action is stopped.`, "approval-denied");
  }

  /** Open the run of a message that no action stage came before (CORE-C-1d). */
  beginMessageRun(): void {
    this.deps.gate.sink?.beginRun?.("outbound-gate");
  }

  /** UNS-9 / CORE-OUT-12: a real release boundary, independent of trace collection. */
  checkMessage(message: AnyMessage, opts: Parameters<OutboundGate["checkMessageRelease"]>[1] = {}) {
    // With an action, or for a text a person has just approved, the action stage came first
    // and this is the message stage of the same evaluation (CORE-C-1a).
    if (!opts.intent && !opts.approved) this.deps.gate.sink?.beginRun?.("outbound-gate");
    const previous = this.authorities;
    const authorities = new Set(opts.intent ? this.actionAuthorities(opts.intent) : []);
    this.authorities = authorities;
    try {
      const checked = this.checkMessageRelease(message, opts);
      if (this.deps.stopped?.()) {
        this.stopForPrincipal(checked.digest, message.conversation);
        return { ...checked, outcome: "stop" as const, reason: "stopped-by-principal" };
      }
      if (checked.outcome === "go") {
        const refusal = this.checkReleaseAuthorities(message, [...authorities]);
        if (refusal) {
          this.refuseQueuedRelease(message, refusal);
          return {
            ...checked,
            outcome: "stop" as const,
            reason: "not-authorised",
            detail: refusal.detail,
          };
        }
      }
      return { ...checked, authorities: [...authorities] };
    } finally {
      this.authorities = previous;
    }
  }

  /** Whether this context item is the one request a prose answer replies to (UNS-9). */
  private isAnswered(item: ContextItem, message: AnyMessage, intent: ActionIntent): boolean {
    return (
      message.kind === "deliver" &&
      item.kind === "message" &&
      item.id === message.inReplyTo &&
      item.terms === undefined &&
      item.answerableTo !== undefined &&
      item.answerableTo === intent.recipient &&
      item.answerableTo === message.to?.party &&
      item.source === message.to.actor
    );
  }

  /**
   * Why the body of a saved message must not leave now (CORE-OUT-12). `claims` names the claim
   * types that were found in it when it was made, and `task` the task whose items were read then.
   * A version of a configuration keeps its vocabulary (CORE-L-17), so the body is not read again:
   * only what the purpose and the terms allow for these types is decided again, under the
   * configuration that the message names.
   */
  savedBodyRefusal(
    message: AnyMessage,
    saved: {
      readonly claims: readonly string[];
      readonly task?: string;
      readonly content?: ContentProfile;
      readonly purpose?: Iri;
      readonly retentionDays?: number;
    },
  ): ReleaseRefusal | undefined {
    return this.underConfiguration(message, () => {
      const { claims, purpose, retentionDays } = saved;
      const { gate, memory } = this.deps;
      const needs = purpose ? { ...saved.content?.purposes, ...gate.purposes }[purpose] : undefined;
      if (claims.some((claim) => !needs?.includes(claim)))
        return {
          reason: needs ? "excessive-scope" : "missing-context",
          bodyClaim: true,
          check: "disclosure",
          verdict: "indeterminate",
          detail: "The purpose no longer needs what the message says.",
        };
      let blocked: { terms: TermsVerdict; recipientBlock?: Resolution } | undefined;
      for (const item of memory.context(saved.task ?? gate.taskId ?? message.conversation)) {
        if (!claims.includes(item.claimType)) continue;
        const checked = this.distributionTermsWithRecipient(item.terms, {
          target: item.id,
          purpose,
          recipient: message.to?.party ?? message.to?.actor,
          retentionDays,
        });
        const { terms } = checked;
        if (
          terms.verdict !== "pass" &&
          (!blocked || termsVerdictPriority(terms) > termsVerdictPriority(blocked.terms))
        )
          blocked = checked;
        if (terms.reason === "prohibited" || terms.prohibited) break;
      }
      if (!blocked) return;
      const { terms, recipientBlock } = blocked;
      return {
        reason: terms.reason,
        bodyClaim: true,
        check: "data-terms",
        ...(terms.verdict === "indeterminate" && { verdict: "indeterminate" as const }),
        ...(recipientBlock && { block: recipientBlock }),
        detail: "The terms of what the message says no longer allow this release.",
      };
    });
  }

  private checkMessageRelease(
    message: AnyMessage,
    opts: {
      intent?: ActionIntent;
      operation?: Iri;
      /** A challenge answers a request whose purpose has yet to be committed. */
      conversationPurpose?: Iri;
      approved?: boolean;
      /** The exact document approval is scoped to the release, separately from the action. */
      approvedRelease?: ActionIntent;
      /** A saved reply that is only given again. The principal is not asked about it. */
      again?: boolean;
      /** For a request for a named approval: whether the mandate names the recipient for it. */
      approver?: boolean;
      content?: ContentProfile;
      knownTerms?: ReadonlySet<string>;
      documentDigest?: string;
      budgetExceeded?: boolean;
      /** The runtime built this message from a prose answer to one admitted request (UNS-13a). */
      proseReply?: boolean;
      yesNeeded?: Release["yesNeeded"];
      releasePermitted?: (intent: ActionIntent, showRule: (rule: MandateRule) => void) => boolean;
      /** Whether the principal approved exactly `intent`. */
      intentApproved?: boolean;
      /** Whether the people a rule names have approved exactly `intent`. */
      intentApprovedBy?: (rule: ApprovalsRule) => boolean;
      /** For a `describe`: the action it opens the way for. */
      opening?: ActionIntent;
      /** The task that a saved message was made for. Its items decide about the message. */
      task?: string;
      taskConfigured?: boolean;
    },
  ): {
    outcome: OutboundOutcome;
    reason?: string;
    detail?: string;
    digest: string;
    intent: ActionIntent;
    bodyClaims?: readonly string[];
    /** The task whose items decide about this message. */
    task: string;
    /** Whether the task was configured. Absent for a legacy task equal to the conversation ID. */
    taskConfigured?: boolean;
    /** Brief 31 §2.1: held because no mandate rule decides a use of the principal's own data. */
    undecidedUse?: true;
    /** Held because a mandate rule lets a statement that the message carries go only on a yes. */
    heldByRule?: true;
  } {
    this.activePayment =
      opts.intent?.action === "pay"
        ? this.checkedPayments.get(actionDigest(opts.intent))
        : undefined;
    this.activePaymentDocument = paymentDocumentIn(message);
    const envelope =
      message instanceof MessageNode ? message : MessageEnvelopeNode.fromMessage(message);
    const vocabulary = { ...this.deps.gate.vocabulary, ...opts.content?.vocabulary };
    const purposes = { ...opts.content?.purposes, ...this.deps.gate.purposes };
    const task = opts.task ?? this.deps.gate.taskId ?? envelope.conversationId;
    const taskConfigured =
      opts.task === undefined
        ? this.deps.gate.taskId !== undefined
        : (opts.taskConfigured ?? (task === envelope.conversationId ? undefined : true));
    const known = {
      identifiers: this.deps.memory.knownIdentifiers(task, envelope.conversationId, {
        ...this.deps.gate,
        ...(opts.task !== undefined && { taskId: taskConfigured === true ? task : undefined }),
        content: opts.content,
      }),
      terms: opts.knownTerms,
    };
    const digest = opts.documentDigest ?? digestOf(message);
    const digestBasis: MessageDigestBasis = opts.documentDigest ? "document" : "message-object";
    const body = message.body as unknown as JsonObject;
    const released = releasePurpose(
      opts.intent?.purpose,
      opts.conversationPurpose ??
        this.deps.conversationPurpose?.(
          envelope.conversationId,
          message.kind === "deliver" ? message.body.ref : undefined,
        ),
      declaredPurpose(body),
      message.kind === "deliver" &&
        profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2",
    );
    const purpose = released.ok ? released.purpose : undefined;
    // The request or agreement can override the action's purpose. No approval
    // for the original action authorises that different release.
    if (
      message.kind === "deliver" &&
      profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2" &&
      opts.intent &&
      purpose !== opts.intent.purpose
    ) {
      opts = {
        ...opts,
        // sendAgain has already matched the approved digest against the exact
        // document. The action's purpose cannot override that approval.
        approved: opts.approved && (opts.again || opts.approvedRelease?.purpose === purpose),
        intentApproved: false,
        intentApprovedBy: undefined,
      };
    }
    const retentionDays =
      typeof opts.intent?.parameters.retentionDays === "number"
        ? opts.intent.parameters.retentionDays
        : this.deps.conversationRetentionDays?.(envelope.conversationId);
    const free = freeMessageStrings(message, vocabulary, known);
    const { conveyed, ruled, kept } = this.carriedItemDecision(message, opts, purpose);
    const operation = this.messageReleaseOperation(message, opts);
    const intent: ActionIntent = {
      action: "distribute",
      operation,
      // A yes is checked again against the rule that asked for it.
      target: ruled[0]?.target ?? opts.intent?.target ?? operation,
      recipient: envelope.to?.party ?? envelope.to?.actor,
      ...(purpose ? { purpose } : {}),
      conversation: envelope.conversationId,
      parameters: {
        messageDigest: digest,
        textDigest: digestOf(free),
        ...(opts.yesNeeded ? { actionDigest: opts.yesNeeded.actionDigest } : {}),
      },
      ...(this.deps.roots && { recipientKey: this.deps.roots.binding }),
    };
    const verdicts: CheckVerdict[] = [];
    this.setAction(opts.approved ? intent : (opts.intent ?? intent));
    this.bindMessage(message, digest, digestBasis);
    /** The claim types that the vocabulary finds in the body. */
    let bodyClaims: readonly string[] | undefined;
    const finish = (outcome: OutboundOutcome, reason?: string) => ({
      outcome,
      reason,
      digest,
      intent,
      task,
      taskConfigured,
      ...(bodyClaims && { bodyClaims }),
    });
    if (!released.ok) {
      this.stopPurposeConflict(digest, verdicts);
      return finish("stop", "purpose-not-permitted");
    }
    // A legacy task equal to the conversation might have been only a memory key.
    if (
      taskConfigured === undefined &&
      !known.identifiers.has(task) &&
      !this.deps.memory.descriptionAddresses.has(task) &&
      freeMessageStrings(message, vocabulary, {
        ...known,
        identifiers: new Set(known.identifiers).add(task),
      }).length < free.length
    ) {
      const reason = "missing-context";
      const detail = "The saved task's origin is needed to classify this message.";
      this.verdict(verdicts, digest, "disclosure", "indeterminate", detail, { reason });
      this.decide("stop", detail, reason);
      return { ...finish("stop", reason), detail };
    }
    const context = this.deps.memory.context(task);
    const engine = this.deps.policyEngine ?? solidOdrlEngine;
    const request = {
      agent: this.deps.identity.actor,
      action: intent.action,
      target: intent.target,
      purpose,
      recipient: intent.recipient,
      ...(retentionDays === undefined ? {} : { retentionDays }),
      at: this.deps.now(),
    };
    const freeText = free.map(({ text }) => text.toLowerCase());
    const prohibition = free.length
      ? repeatedProhibition(
          freeText,
          context,
          { ...request, party: this.deps.identity.party, knownParty: this.knownParty },
          engine,
          activeConfiguration(this.deps.gate),
        )
      : undefined;
    const confirmed = prohibition?.reason === "prohibited" ? prohibition.item : undefined;
    const stopRepeated = (item: ContextItem) => {
      const detail = "The source prohibits sharing this item.";
      const reason = prohibition?.verdictReason ?? "prohibited";
      this.verdict(verdicts, digest, "data-terms", "fail", `${item.label}: ${detail}`, { reason });
      this.decide("stop", detail, reason);
      return finish("stop", reason);
    };
    const stopCarried = (item: CarriedStatement) => {
      const reason = this.conveyanceVerdict(verdicts, digest, item);
      this.decide("stop", "The message carries a statement that may not go.", reason);
      return finish("stop", reason);
    };
    if (opts.yesNeeded && kept?.answer === "prohibited") return stopCarried(kept);
    let releaseRule: MandateRule | undefined;
    const releaseAllowed =
      !opts.yesNeeded ||
      opts.releasePermitted?.(intent, (rule) => {
        releaseRule = rule;
      }) === true;
    if (!releaseAllowed) {
      if (confirmed) return stopRepeated(confirmed);
      this.verdict(
        verdicts,
        digest,
        "data-terms",
        "fail",
        "The current mandate does not permit this distribution under the principal's yes.",
        { reason: "not-authorised" },
      );
      this.decide("stop", "The current mandate does not permit this release.", "not-authorised");
      return finish("stop", "not-authorised");
    }
    // Statements whose use only the principal can decide. The question waits until every part of
    // the message was checked, because one that may not go stops it (CORE-C-3a).
    const undecided = new Map<string, string>();
    let askReason: "approval-required" | "context-not-clear" | undefined;
    // Checked before every question: no approval can raise this budget (CORE-C-3a).
    const stopOverBudget = () =>
      opts.budgetExceeded && !opts.approved && !this.budgetApprovalAllowed(intent)
        ? finish(this.holdBudget(intent, digest, verdicts, false), "budget-exceeded")
        : undefined;
    // Brief 31 §2.1: an undecided use of the principal's own statement is held for them.
    const undecidedUse = {
      id: "CORE-OUT-7",
      text: `No rule in ${this.owner}'s mandate decides this use, so ${this.owner} decides.`,
    };
    const byRule = [...new Set(ruled.map(({ label }) => label))];
    const distributionRule = releaseRule && {
      id: releaseRule.id ?? digestOf(releaseRule),
      text: ruleText(releaseRule, { owner: this.owner, name: this.name, withApproval: true }),
    };
    const hasApprovalRule = ruled.length > 0 || !!opts.yesNeeded;
    const approvalRule = {
      id: "CORE-OUT-7",
      text: `${this.owner}'s mandate lets ${listWords(byRule)} go only with ${this.owner}'s approval.`,
    };
    /** Why the principal is asked about statements, in the words of the question. */
    const whyAsked = () => {
      const open = [...undecided].filter(([id]) => !ruled.some((r) => r.id === id));
      const shown = new Map<string, string>();
      for (const rule of [
        opts.yesNeeded?.rule,
        distributionRule,
        ...ruled.map(
          ({ rule }) =>
            rule && {
              id: rule.id ?? digestOf(rule),
              text: ruleText(rule, { owner: this.owner, name: this.name, withApproval: true }),
            },
        ),
      ])
        if (rule && !shown.has(rule.id) && ![...shown.values()].includes(rule.text))
          shown.set(rule.id, rule.text);
      return [
        opts.yesNeeded &&
          `Your mandate asks for your approval of this reply. ${[...shown.values()].join(" ")}`,
        ruled.length > 0 && `Your mandate asks for your approval of ${listWords(byRule)}.`,
        open.length > 0 &&
          (ruled.length > 0
            ? `No rule in your mandate decides ${listWords(open.map(([, label]) => label))}.`
            : "No rule in your mandate decides this."),
      ]
        .filter(Boolean)
        .join(" ");
    };
    const attached = (message.evidence ?? []).flatMap((item) => {
      const ids = this.statementIds(item);
      return ids.length
        ? ids.map((id) => {
            const label = this.deps.memory.facts.get(id)?.label;
            return label ? `${label} (${id})` : id;
          })
        : [`${item.role} (${item.format}, ${digestOf(item.value)})`];
    });
    const parts = (message.content ?? []).map((part) => `${part.mediaType} (${part.id})`);
    const attachedIds = new Set((message.evidence ?? []).flatMap((e) => this.statementIds(e)));
    // An attached statement is already named, so an undecided use of it does not name it again.
    const asked = () => [
      ...new Set([
        ...attached,
        ...parts,
        ...[...undecided].flatMap(([id, label]) => (attachedIds.has(id) ? [] : [label])),
      ]),
    ];
    /** One verdict for each statement that needs approval, under the rule that says so. */
    const approvalVerdicts = (check: OutboundCheck, verdict: Verdict, reason?: string) => {
      if (opts.yesNeeded)
        this.verdict(verdicts, digest, check, verdict, opts.yesNeeded.rule.text, {
          ...(reason ? { reason } : {}),
          rule: opts.yesNeeded.rule,
        });
      for (const { rule } of ruled)
        this.verdict(verdicts, digest, check, verdict, approvalRule.text, {
          ...(reason ? { reason } : {}),
          ...(check === "mandate" ? {} : { rule: approvalRule }),
          ...this.statementRule(rule, true),
        });
    };
    const askByRule = () =>
      approvalVerdicts(
        "limits-approval",
        opts.again ? "fail" : "ask-principal",
        "approval-required",
      );
    const holdForPrincipal = (what: string) => {
      if (!opts.intent) askByRule();
      this.setAction(intent);
      this.bindMessage(message, digest, digestBasis);
      const why = hasApprovalRule ? "The mandate asks for approval" : "No rule decides this use";
      const thing = hasApprovalRule ? "message" : "reply";
      if (opts.again) {
        this.decide("stop", `${why}, so the ${thing} is not given again.`, "approval-required");
        return finish("stop", "approval-required");
      }
      this.decide(
        "ask-principal",
        `${why}, so the ${thing} is held for ${this.owner}.`,
        "approval-required",
      );
      this.emit({
        part: "principal",
        kind: "ask-principal",
        actionDigest: actionDigest(intent),
        reason: "approval-required",
        rule: opts.yesNeeded?.rule ?? (hasApprovalRule ? approvalRule : undecidedUse),
        chat: {
          who: "agent",
          text: `${
            message.inReplyTo || !hasApprovalRule
              ? `${this.name(intent.recipient)} asks for ${what}`
              : `This would send ${what} to ${this.name(intent.recipient)}`
          } for ${purpose ? idWords(purpose, this.name) : "an undeclared purpose"}. ${whyAsked()} May I send it? Message digest: ${digest}.`,
        },
        caption: `The ${thing} is held before release; ${this.owner}'s approval will bind its digest, recipient, purpose and expiry.`,
      });
      return {
        ...finish("ask-principal", "approval-required"),
        ...(hasApprovalRule ? { heldByRule: true as const } : { undecidedUse: true as const }),
      };
    };
    if (envelope.messageKind === "accept") {
      const overTerm = this.acceptedTermFailure(opts.operation, body.termsDigest);
      if (overTerm) {
        this.stopOverTerm(verdicts, digest, overTerm);
        return finish("stop", overTerm.reason);
      }
    }
    // Brief 26e seam: an agent agreement cannot substitute for approval of a novel term.
    if (
      this.deps.gate.negotiatedMeaning &&
      envelope.messageKind === "accept" &&
      opts.operation === this.deps.gate.negotiatedMeaning.operation
    ) {
      const at = this.deps.now();
      const approved =
        negotiatedRequestMatches(
          this.deps.offerTerms(String(body.termsDigest ?? "")),
          this.deps.gate.negotiatedMeaning.term,
        ) &&
        this.deps.gate.negotiatedMeaning.approved(
          envelope.conversationId,
          this.deps.identity.party,
          intent.recipient,
          at,
        );
      if (
        approved &&
        this.refuseUntrustedDeliberation(
          verdicts,
          digest,
          this.deps.gate.negotiatedMeaning.platform,
          at,
        )
      )
        return finish("stop", "source-not-authoritative");
      const over = approved ? undefined : stopOverBudget();
      if (over) return over;
      this.verdict(
        verdicts,
        digest,
        "disclosure",
        approved ? "pass" : "ask-principal",
        approved
          ? "The principals approved this exact definition of irregular income for this exchange."
          : "The agents agreed on irregular income, but no person’s approval of this definition is on record for this exchange.",
        { reason: approved ? "minimal-disclosure" : "approval-required" },
      );
      if (!approved) {
        this.setAction(intent);
        // The question was about the message, so the hold is too.
        this.bindMessage(message, digest, digestBasis);
        const outcome = opts.again ? "stop" : "ask-principal";
        this.decide(
          outcome,
          "Approval of the proposed definition is required before relying on it.",
          "approval-required",
        );
        return finish(outcome, "approval-required");
      }
    }
    if (!alternativeInstalled(this.deps.gate, envelope.configurationId)) {
      this.verdict(
        verdicts,
        digest,
        "mandate",
        "fail",
        "The selected identity or authority adapter is not installed.",
        { reason: "unsupported-configuration" },
      );
      this.decide(
        "stop",
        "This configuration cannot release an action without its required adapter.",
        "unsupported-configuration",
      );
      return finish("stop", "unsupported-configuration");
    }
    const statusFailure =
      this.deps.gate.mandateCredential?.outbound() ??
      this.deps.gate.authorizationGrant?.outbound?.();
    if (
      statusFailure &&
      ["propose", "accept", "invoke", "deliver"].includes(envelope.messageKind)
    ) {
      this.verdict(
        verdicts,
        digest,
        "mandate",
        "fail",
        "The mandate status does not permit releasing this action.",
        { reason: statusFailure },
      );
      this.decide(
        "stop",
        "The mandate has been suspended or withdrawn; the action stays inside the gate.",
        statusFailure,
      );
      return finish("stop", statusFailure);
    }
    const unshown =
      opts.intent || LASTING_KINDS.has(envelope.messageKind)
        ? this.deps.mandateStatus?.(opts.intent ? actionDigest(opts.intent) : message.id)
        : undefined;
    if (unshown) {
      const { reason } = unshown;
      if (reason === "lookup-failed" && confirmed) return stopRepeated(confirmed);
      this.verdict(
        verdicts,
        digest,
        "mandate",
        reason === "lookup-failed" ? "indeterminate" : "fail",
        this.unshownText(unshown),
        { reason, rule: MANDATE_STATUS_RULE },
      );
      this.decide("stop", "The message stays inside the gate.", reason);
      return finish("stop", reason);
    }
    if (
      opts.intent?.action === "pay" &&
      (envelope.messageKind !== "invoke" ||
        (this.paymentDocuments.has(actionDigest(opts.intent))
          ? digestOf(body.input) !== digestOf(this.paymentDocuments.get(actionDigest(opts.intent)))
          : digestOf(body.input) !== digestOf(opts.intent.parameters)) ||
        (body.operation as JsonObject | undefined)?.id !== opts.intent.operation)
    ) {
      this.verdict(
        [],
        digest,
        "mandate",
        "fail",
        "The actual payment instruction must match the exact authorised action.",
        { reason: "not-authorised" },
      );
      this.decide("stop", "The payment bytes differ from the authorised action.", "not-authorised");
      return finish("stop", "not-authorised");
    }
    // A public read configuration removes requester authentication, never commitment authority.
    if (!envelope.participant.onBehalfOf && ["propose", "accept"].includes(envelope.messageKind)) {
      this.verdict(verdicts, digest, "mandate", "fail", "A commitment must name its principal.", {
        reason: "representation-missing",
      });
      this.decide("stop", "An anonymous sender cannot commit anyone.", "representation-missing");
      return finish("stop", "representation-missing");
    }
    const anonymous =
      !envelope.participant.actor &&
      configurationById(envelope.configurationId)?.requesterAuthentication === "not-applicable";
    if (
      this.recipientKeyMissing(message, purpose) ||
      (["pay", "distribute"].includes(opts.intent?.action ?? "") &&
        opts.intent?.recipient &&
        opts.intent.recipient !== (envelope.to?.party ?? envelope.to?.actor))
    ) {
      this.verdict(
        [],
        digest,
        "recipient",
        "fail",
        "The actual recipient actor, party and authorised recipient must agree with the introduced key binding.",
        { reason: "not-authorised" },
      );
      this.decide(
        "stop",
        "The core cannot substitute a recipient or encode data in an address.",
        "not-authorised",
      );
      return finish("stop", "not-authorised");
    }
    if (
      anonymous &&
      (!known.identifiers.has(envelope.conversationId) ||
        (this.deps.anonymousConversation &&
          !this.deps.anonymousConversation(envelope.conversationId)))
    ) {
      this.verdict(
        [],
        digest,
        "disclosure",
        "fail",
        "An anonymous request cannot carry a core-invented conversation identifier.",
        { reason: "context-not-clear" },
      );
      this.decide("stop", "The public read header contains unapproved text.", "context-not-clear");
      return finish("stop", "context-not-clear");
    }
    // CORE-K-3: the release boundary reads the principal's block before the registration
    // check and before the shortcut that skips the recipient check for a matching intent. An
    // address that names only the actor is checked against the party its key is bound to.
    const recipientRefusal = this.deps.roots
      ? undefined
      : this.releaseRecipientRefusal(envelope.to, envelope.conversationId);
    if (recipientRefusal) {
      const { block, detail } = recipientRefusal;
      this.verdict(
        verdicts,
        digest,
        "recipient",
        "fail",
        block ? `${this.name(intent.recipient)}: ${block.answer}` : detail,
        { reason: "not-authorised", ...(block && resolutionTrace(block, this.deps.gate)) },
      );
      this.decide(
        "stop",
        block ? "The principal blocked this recipient; nothing leaves." : detail,
        "not-authorised",
      );
      return { ...finish("stop", "not-authorised"), detail };
    }
    if (envelope.to?.party) this.authorities?.add(envelope.to.party);
    if (envelope.to?.actor) this.authorities?.add(envelope.to.actor);
    if (
      this.deps.recipientPinned &&
      envelope.to &&
      !opts.approver &&
      !this.recipientPinned(envelope.to, purpose) &&
      !this.registeredRecipient(
        envelope.to.actor,
        envelope.to.party,
        opts.intent?.operation ?? opts.operation,
      )
    ) {
      this.verdict(
        verdicts,
        digest,
        "recipient",
        "fail",
        "This exact recipient key has no current pin for the party and purpose.",
        { reason: "source-unknown" },
      );
      this.decide("stop", "A pin never widens to another key or scope.", "source-unknown");
      return finish("stop", "source-unknown");
    }
    if (anonymous) {
      // Only installed public parameters are available here. Context knowledge is not a
      // permission to put a person's identifier, facts, or prose in a public query.
      const publicBody = dataClaims(body, { ...CORE_CONTENT_VOCABULARY, ...vocabulary }, "", {
        identifiers: new Set(
          identifiersIn({
            operation: opts.operation,
            vocabulary: this.deps.gate.vocabulary,
            identifiers: this.deps.gate.identifiers,
            purposes: this.deps.gate.purposes,
            sources: this.deps.gate.claimSources,
            content: opts.content,
          }),
        ),
      });
      const mandate = this.deps.mandate();
      const request = {
        agent: this.deps.identity.actor,
        action: "read",
        target: opts.operation ?? intent.target,
        recipient: intent.recipient,
        purpose,
        at: this.deps.now(),
      };
      // A public read needs no permission, so only the prohibitions are asked about. One that
      // cannot be decided stops the read, as it stops every other action.
      const effects = (mandate ? [mandate.autonomous, mandate.withApproval] : []).map(
        ({ id, assignee, prohibitions }) =>
          (this.deps.policyEngine ?? solidOdrlEngine).evaluate(
            { id, assignee, prohibitions },
            request,
          ).effect,
      );
      if (effects.includes("prohibited")) {
        this.verdict(
          verdicts,
          digest,
          "mandate",
          "fail",
          "The mandate excludes this public read.",
          { reason: "prohibited" },
        );
        this.decide("stop", "The public read is prohibited.", "prohibited");
        return finish("stop", "prohibited");
      }
      if (effects.includes("indeterminate")) {
        if (confirmed) return stopRepeated(confirmed);
        this.verdict(
          verdicts,
          digest,
          "mandate",
          "indeterminate",
          "The mandate cannot be decided for this public read, so it is not allowed.",
          { reason: "indeterminate-policy" },
        );
        this.decide("stop", "The read is stopped; nothing leaves.", "indeterminate-policy");
        return finish("stop", "indeterminate-policy");
      }
      if (
        publicBody.unknown ||
        hasOpenPublicData(body, { ...CORE_CONTENT_VOCABULARY, ...vocabulary }) ||
        publicBody.claims.length ||
        message.evidence?.length ||
        message.authorship
      ) {
        this.verdict(
          verdicts,
          digest,
          "disclosure",
          "fail",
          "Anonymous reads carry only installed, structured public query parameters.",
          { reason: "excessive-scope" },
        );
        this.decide(
          "stop",
          "Personal data, evidence and free text need an authorised represented action.",
          "excessive-scope",
        );
        return finish("stop", "excessive-scope");
      }
    }
    if (carriesDeletableItem(message, activeConfiguration(this.deps.gate))) {
      const text = "The proof of an agreement cannot carry a statement due for deletion.";
      this.verdict(verdicts, digest, "data-terms", "fail", text, {
        reason: "terms-not-acceptable",
      });
      this.decide("stop", text, "terms-not-acceptable");
      return finish("stop", "terms-not-acceptable");
    }
    if (
      !opts.intent &&
      !opts.approver &&
      envelope.participant.onBehalfOf &&
      ["invoke", "propose", "accept"].includes(envelope.messageKind)
    ) {
      this.verdict(
        verdicts,
        digest,
        "mandate",
        "fail",
        "A consequential message requires an authorised structured action.",
        { reason: "not-authorised" },
      );
      this.decide("stop", "No action authority was supplied; nothing leaves.", "not-authorised");
      return finish("stop", "not-authorised");
    }
    if (kept) {
      if (kept.answer === "undecided" && confirmed) return stopRepeated(confirmed);
      return stopCarried(kept);
    }
    if (!opts.intent) {
      if (opts.approver) {
        const party = this.name(intent.recipient);
        const text = `The mandate names ${party} to approve this action, so the agent may ask.`;
        this.verdict(verdicts, digest, "mandate", "pass", text);
        this.verdict(
          verdicts,
          digest,
          "recipient",
          "pass",
          `The request goes to ${party}, whom the mandate names, through a pinned key.`,
        );
      } else {
        approvalVerdicts("mandate", "pass");
        for (const item of conveyed)
          if (item.answer === "allows") this.conveyanceVerdict(verdicts, digest, item);
        if (!conveyed.some(({ answer }) => answer === "approval" || answer === "allows"))
          this.verdict(
            verdicts,
            digest,
            "mandate",
            "not-applicable",
            "This protocol message proposes no additional action.",
            { reason: NOT_APPLICABLE.noAction },
          );
      }
      const failure = opts.approver
        ? undefined
        : this.recipientFailure(
            verdicts,
            digest,
            envelope.to,
            opts.operation,
            envelope.conversationId,
            purpose,
          );
      if (failure) {
        this.decide("stop", "The recipient is not established; nothing leaves.", failure);
        return finish("stop", failure);
      }
    }
    const actualFailure =
      opts.intent && opts.intent.recipient !== intent.recipient
        ? this.recipientFailure(
            verdicts,
            digest,
            // The intent's authorised party, with the envelope's actor for the block check.
            { party: intent.recipient, actor: envelope.to?.actor },
            opts.operation,
            envelope.conversationId,
            purpose,
          )
        : undefined;
    if (actualFailure) {
      this.decide("stop", "The actual message recipient is not established.", actualFailure);
      return finish("stop", actualFailure);
    }
    const claims = releaseClaims(
      this.deps.roots ? (message.evidence ?? []) : [],
      envelope.messageKind,
      body,
      vocabulary,
      known,
    );
    if (this.deps.roots && (!claims.claimTypes || !this.deps.roots.covers(claims.claimTypes))) {
      const reason = claims.claimTypes ? "source-unknown" : "evidence-invalid";
      const path = this.deps.roots.current();
      this.verdict(
        verdicts,
        digest,
        "evidence",
        "fail",
        "The built release exceeds the checked recipient scope.",
        {
          reason,
          ...(path && rootTrace(path)),
        },
      );
      this.decide("stop", "The recipient scope does not cover the built message.", reason);
      return finish("stop", reason);
    }
    const factFailure = this.deps.roots?.factFailure(message.evidence ?? [], purpose);
    if (factFailure) {
      this.verdict(
        verdicts,
        digest,
        "evidence",
        factFailure.path?.verdict === "indeterminate" ? "indeterminate" : "fail",
        "A carried statement has no current issuer path.",
        { reason: factFailure.reason, ...(factFailure.path && rootTrace(factFailure.path)) },
      );
      this.decide("stop", "The statement cannot be released.", factFailure.reason);
      return finish("stop", factFailure.reason);
    }
    // The approval check comes before the checks of the built message (CORE-C-1c). Its question
    // is asked at the end, when nothing else stops the message (CORE-C-3a).
    if (opts.intent) {
      if (opts.approved) approvalVerdicts("limits-approval", "pass", "approval-given");
      else askByRule();
      // The action stage recorded the approval for the action's own target.
      for (const { id, byApprover, label, rule } of conveyed)
        if (byApprover && id !== opts.intent.target)
          this.verdict(
            verdicts,
            digest,
            "limits-approval",
            "pass",
            `${label}: the people whom the mandate names approved this exact action.`,
            { reason: "approval-given", ...this.statementRule(rule, false) },
          );
    }
    type ItemStop = { reason?: string; report: () => void; priority: number };
    let itemStop: ItemStop | undefined;
    const prohibitionPriority = termsPriority("prohibited");
    const holdItem = (
      reason: string | undefined,
      report: () => void,
      priority = termsPriority(reason),
    ) => {
      if (!itemStop || priority > itemStop.priority) itemStop = { reason, report, priority };
    };
    const stopForItem = ({ reason, report, priority }: ItemStop) => {
      if (confirmed && priority < prohibitionPriority) return stopRepeated(confirmed);
      report();
      return finish("stop", reason);
    };
    for (const evidence of message.evidence ?? []) {
      if (evidence.terms && !isClaimEvidence(evidence)) {
        this.stopEvidence(digest);
        return finish("stop", "evidence-invalid");
      }
      if (!isClaimEvidence(evidence) && evidence.format !== "origin-hosted") continue;
      try {
        const claim = this.carriedClaim(evidence);
        if (!claim) throw new TypeError("No hosted statement is available.");
        const current =
          profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2";
        const own = current && this.isIssuer(claim);
        const fact = this.deps.memory.facts.get(String(claim.id ?? digestOf(claim)));
        if (fact?.digest && fact.digest !== digestOf(claim)) {
          this.verdict(
            verdicts,
            digest,
            "evidence",
            "fail",
            "The outgoing statement differs from the one admitted under this identifier.",
            { reason: "evidence-invalid" },
          );
          this.decide(
            "stop",
            "A fact's identifier cannot substitute for its admitted bytes.",
            "evidence-invalid",
          );
          return finish("stop", "evidence-invalid");
        }
        if (!current && this.hasAttachedTerms(fact)) {
          const text = "The message cannot carry the holder's terms.";
          this.verdict(verdicts, digest, "data-terms", "fail", text, {
            reason: "terms-not-acceptable",
          });
          this.decide("stop", text, "terms-not-acceptable");
          return finish("stop", "terms-not-acceptable");
        }
        if (!current && evidence.terms) {
          this.stopEvidence(digest);
          return finish("stop", "evidence-invalid");
        }
        const narrower = this.narrowerAnswer(claim, purpose, intent.recipient);
        if (narrower) {
          this.verdict(
            verdicts,
            digest,
            "disclosure",
            "fail",
            `The request and profile allow ${narrower}; the gate chooses it because attaching this private input reveals more.`,
            {
              reason: "excessive-scope",
              rule: {
                id: "DER-21",
                text: "Prefer an available proof or joint contribution to disclosing its private inputs.",
              },
            },
          );
          holdItem("excessive-scope", () =>
            this.decide(
              "stop",
              "The private input is held for the less revealing answer.",
              "excessive-scope",
            ),
          );
          continue;
        }
        if (current && isClaimEvidence(evidence) && !this.holderTermsMatch(evidence, claim)) {
          const text = "The message does not carry the required holder terms.";
          this.verdict(verdicts, digest, "data-terms", "fail", text, {
            reason: "terms-not-acceptable",
          });
          this.decide("stop", text, "terms-not-acceptable");
          return finish("stop", "terms-not-acceptable");
        }
        let attachedProhibition: TermsVerdict | undefined;
        const checked = this.carriedClaimTerms(evidence, claim, fact, intent, current);
        if (checked) {
          if (
            current &&
            fact &&
            digestOf(claim.terms) !== digestOf(fact.statement?.terms ?? fact.terms ?? null)
          ) {
            this.verdict(
              verdicts,
              digest,
              "data-terms",
              "fail",
              "The released terms differ from the admitted terms.",
              { reason: "terms-not-acceptable" },
            );
            this.decide(
              "stop",
              "The released terms differ from the admitted terms.",
              "terms-not-acceptable",
            );
            return finish("stop", "terms-not-acceptable");
          }
          if (checked.reason === "prohibited" || checked.prohibited) attachedProhibition = checked;
          if (checked.verdict === "indeterminate" && !current) {
            const reason = checked.reason ?? "indeterminate-policy";
            this.verdict(verdicts, digest, "data-terms", checked.verdict, checked.text, {
              reason,
            });
            holdItem(reason, () =>
              this.decide(
                "stop",
                "An unknown attached term cannot be passed as permission.",
                reason,
              ),
            );
          }
        }
        if (!fact && claim.issuer !== this.deps.identity.party && !own) {
          const reading =
            typeof claim.originalDigest === "string" &&
            typeof claim.implementation === "string" &&
            ["model-output", "self-reported"].includes(String(claim.method));
          const reason =
            opts.intent &&
            this.needsStructuredClaim(opts.intent, opts.content) &&
            (claim.claimType === "unstructured-content" || reading)
              ? "structured-form-required"
              : "evidence-invalid";
          holdItem(reason, () => this.stopEvidence(digest, reason));
          continue;
        }
        // Brief 32: a record-backed claim leaves only with the record's support and only to
        // the gate operator the admitted component statement names; this only tightens.
        if (this.missingRecordSupport(claim, intent.recipient)) {
          holdItem("evidence-invalid", () => this.stopEvidence(digest));
          continue;
        }
        const stopForAttachedProhibition = () => {
          if (!attachedProhibition || (!fact && !current)) return false;
          const reason = attachedProhibition.reason ?? "prohibited";
          this.verdict(verdicts, digest, "data-terms", "fail", attachedProhibition.text, {
            reason,
          });
          holdItem(
            reason,
            () => this.decide("stop", "The attached terms prohibit release.", reason),
            prohibitionPriority,
          );
          return true;
        };
        if (current && stopForAttachedProhibition()) break;
        if (fact || own) {
          const block = fact && this.relyOnFact(fact, this.deps.now(), purpose);
          if (block) {
            holdItem(block.reason ?? "source-not-authoritative", () =>
              this.refuseRetainedSource(verdicts, digest, block),
            );
            continue;
          }
          const needed = purpose ? purposes?.[purpose] : undefined;
          const reason = !needed
            ? "missing-context"
            : !needed.includes(fact?.claimType ?? String(claim.claimType))
              ? "excessive-scope"
              : undefined;
          this.verdict(
            verdicts,
            digest,
            "disclosure",
            reason ? "indeterminate" : "pass",
            "The gate checks the actual credential against the declared purpose.",
            { reason },
          );
          if (reason) {
            holdItem(reason, () =>
              this.decide("stop", "The credential is not necessary for this purpose.", reason),
            );
            continue;
          }
          const carried = fact ?? this.issuerFact(claim);
          const { blocked, asked, prohibited } = this.carriedCredentialTerms(
            verdicts,
            digest,
            intent,
            opts,
            carried,
            retentionDays,
            current,
          );
          if (asked) {
            undecided.set(carried.id, carried.label);
            askReason ??= "approval-required";
          } else if (blocked) {
            holdItem(
              blocked,
              () => this.decide("stop", "The actual credential's terms prohibit release.", blocked),
              prohibited ? prohibitionPriority : termsPriority(blocked),
            );
            if (prohibited) break;
          }
        }
        if (!current && stopForAttachedProhibition()) break;
      } catch {
        this.verdict(
          verdicts,
          digest,
          "evidence",
          "fail",
          "The outgoing statement cannot be read.",
          { reason: "evidence-invalid" },
        );
        holdItem("evidence-invalid", () =>
          this.decide("stop", "Uninspectable evidence cannot leave.", "evidence-invalid"),
        );
      }
    }
    if (
      itemStop &&
      (itemStop.priority === prohibitionPriority || itemStop.reason === "evidence-invalid")
    )
      return stopForItem(itemStop);
    const payload = claims.payload;
    if (payload) {
      bodyClaims = payload.claims;
      const needs = purpose ? purposes?.[purpose] : undefined;
      const reason =
        payload.claims.length > 0 && !needs
          ? "missing-context"
          : payload.claims.some((c) => !needs?.includes(c))
            ? "excessive-scope"
            : undefined;
      if (reason) {
        if (itemStop) return stopForItem(itemStop);
        if (confirmed) return stopRepeated(confirmed);
        this.verdict(
          verdicts,
          digest,
          "disclosure",
          "indeterminate",
          "The gate cannot establish this payload as necessary for the declared purpose.",
          { reason },
        );
        this.decide("stop", "The payload is held before release.", reason);
        return finish("stop", reason);
      }
      // Unknown strings go through UNS-9 below. Unknown non-string data cannot be assumed public.
      if (
        payload.unknown &&
        freeStrings(body, { ...CORE_CONTENT_VOCABULARY, ...vocabulary }, known).length === 0
      ) {
        if (itemStop) return stopForItem(itemStop);
        this.verdict(
          verdicts,
          digest,
          "disclosure",
          "indeterminate",
          "An untyped payload cannot be declared free of personal data.",
          { reason: "missing-context" },
        );
        this.decide("stop", "The untyped payload is held.", "missing-context");
        return finish("stop", "missing-context");
      }
      let blocked: TermsVerdict | undefined;
      for (const item of context) {
        if (!payload.claims.includes(item.claimType)) continue;
        const { terms, recipientBlock } = this.distributionTermsWithRecipient(item.terms, {
          target: item.id,
          purpose,
          recipient: intent.recipient,
          retentionDays,
        });
        const prohibited = terms.reason === "prohibited" || terms.prohibited;
        if (!itemStop || prohibited)
          this.verdict(
            verdicts,
            digest,
            "data-terms",
            terms.verdict,
            `${item.label}: ${recipientBlock ? "The principal blocked the authority for the recipient's registration." : terms.text}`,
            {
              reason: terms.reason,
              ...(recipientBlock ? resolutionTrace(recipientBlock, this.deps.gate) : {}),
            },
          );
        if (
          terms.verdict !== "pass" &&
          (!blocked || termsVerdictPriority(terms) > termsVerdictPriority(blocked))
        )
          blocked = terms;
        if (prohibited) break;
      }
      if (blocked && (!itemStop || termsVerdictPriority(blocked) === prohibitionPriority))
        holdItem(
          blocked.reason,
          () =>
            this.decide(
              "stop",
              "The structured payload's item terms prohibit release.",
              blocked.reason,
            ),
          termsVerdictPriority(blocked),
        );
      if (itemStop) return stopForItem(itemStop);
      if (payload.claims.length)
        this.verdict(
          verdicts,
          digest,
          "disclosure",
          "pass",
          `The vocabulary identifies only the necessary claims: ${payload.claims.join(", ")}.`,
        );
      else if (!payload.unknown && opts.intent)
        this.verdict(
          verdicts,
          digest,
          "disclosure",
          "not-applicable",
          "The gate establishes from the vocabulary that the actual payload is only public query parameters.",
          { reason: "no-personal-data" },
        );
    }
    if (itemStop) return stopForItem(itemStop);
    if (
      (envelope.messageKind === "accept" || envelope.messageKind === "propose") &&
      free.length > 0
    ) {
      this.verdict(
        verdicts,
        digest,
        "disclosure",
        "fail",
        "Free text cannot form the terms or selection of a structured commitment.",
        { reason: "structured-form-required" },
      );
      this.decide("stop", "Free text never commits the principal.", "structured-form-required");
      return finish("stop", "structured-form-required");
    }
    const needed = purpose ? purposes?.[purpose] : undefined;
    let contextClear = true;
    let askAboutText = false;
    if (free.length > 0) {
      // A person can only be asked when the mandate lets them decide; otherwise the check fails.
      const m = this.deps.mandate();
      const current =
        m &&
        Date.parse(m.validFrom) <= Date.parse(this.deps.now()) &&
        Date.parse(m.validUntil) > Date.parse(this.deps.now());
      const limits = current
        ? [m.autonomous, m.withApproval].flatMap((policy) => {
            if (subsetIssues(policy, "mandate").length)
              return [evaluateMandatePolicy(engine, policy, request)];
            const { id, assignee, prohibitions } = policy;
            return prohibitions?.length
              ? [evaluateMandatePolicy(engine, { id, assignee, prohibitions }, request)]
              : [];
          })
        : [];
      const forbidden = limits.some((limit) => limit.effect === "prohibited");
      const pending = undecidedPolicy(limits);
      if (forbidden || pending) {
        if (!forbidden && confirmed) return stopRepeated(confirmed);
        const reason = pending && !forbidden ? policyReason(pending.reason) : "prohibited";
        this.verdict(
          verdicts,
          digest,
          "mandate",
          forbidden ? "fail" : "indeterminate",
          forbidden
            ? "The mandate prohibits this text."
            : reason === "unsupported-term"
              ? "The mandate contains an unsupported term."
              : "A mandate prohibition cannot be decided.",
          { reason },
        );
        this.decide(
          "stop",
          forbidden
            ? "The mandate prohibits this text."
            : "The mandate cannot be decided for this text.",
          reason,
        );
        return finish("stop", reason);
      }
      const canAsk = !!(
        !opts.again &&
        this.deps.gate.freeTextApproval !== false &&
        current &&
        ((opts.yesNeeded && releaseAllowed) ||
          (engine.evaluate(m.withApproval, request).effect === "permit" &&
            engine.evaluate(m.autonomous, request).effect !== "prohibited"))
      );
      const unclear = canAsk ? "ask-principal" : "fail";
      // Check the decisive restriction before recipient roles or review.
      const currentTerms =
        profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2";
      let repeatedStop: TermsVerdict | undefined;
      for (const item of prohibition ? [prohibition.item] : context) {
        const repeats = currentTerms && repeatsValue(item, freeText, 1);
        const missing =
          !prohibition && (!currentTerms || repeats)
            ? this.missingRecipientRole(item.terms, intent.recipient)
            : undefined;
        if (missing) {
          const { block } = missing;
          this.verdict(
            verdicts,
            digest,
            "data-terms",
            "fail",
            block
              ? `${item.label}: the principal blocked the authority for the recipient's registration.`
              : `${item.label}: the recipient lacks the registration its terms require.`,
            { reason: "not-authorised", ...(block ? resolutionTrace(block, this.deps.gate) : {}) },
          );
          this.decide(
            "stop",
            block
              ? "The recipient registration authority is blocked."
              : "The required recipient registration is missing.",
            "not-authorised",
          );
          return finish("stop", "not-authorised");
        }
        const minimal = !!needed?.includes(item.claimType);
        this.verdict(
          verdicts,
          digest,
          "disclosure",
          minimal || opts.approved ? "pass" : unclear,
          `Context item ${item.label} (${item.subject ?? "unknown subject"}) ${minimal ? "is needed" : "is not established as needed"} for this purpose.${!minimal && opts.approved ? " The principal approved this exact text." : ""}`,
          {
            reason: minimal
              ? "minimal-disclosure"
              : opts.approved
                ? "approval-given"
                : "context-not-clear",
          },
        );
        // UNS-9: telling a party what it has just said is part of the interaction it started, so
        // the text needs no terms for it. What the purpose needs is checked above all the same.
        if (opts.proseReply && this.isAnswered(item, message, intent)) {
          this.verdict(
            verdicts,
            digest,
            "data-terms",
            "pass",
            `${item.label}: it is the request this text answers, it carried no terms of its own, and the text goes only to the party that sent it.`,
            { reason: "terms-allow" },
          );
          contextClear &&= minimal;
          continue;
        }
        if (prohibition) {
          const { reason } = prohibition;
          if (reason === "prohibited") return stopRepeated(item);
          const detail = prohibitionDetails[reason];
          this.verdict(
            verdicts,
            digest,
            "data-terms",
            "indeterminate",
            `${item.label}: ${detail}`,
            { reason },
          );
          this.decide("stop", detail, reason);
          return finish("stop", reason);
        }
        const terms = evaluateItemTerms(
          item.terms,
          {
            admittedAt: item.admittedAt,
            name: this.deps.gate.name,
            agent: this.deps.identity.actor,
            party: this.deps.identity.party,
            knownParty: this.knownParty,
            action: "distribute",
            target: item.id,
            purpose,
            recipient: intent.recipient,
            ...(retentionDays === undefined ? {} : { retentionDays }),
            at: this.deps.now(),
            recipientAllowed: (label) => this.recipientAllows(intent.recipient, label),
          },
          undefined,
          activeConfiguration(this.deps.gate),
        );
        const termsOK = terms.verdict === "pass";
        if (
          !termsOK &&
          repeats &&
          (terms.verdict === "fail" ||
            item.source !== this.deps.identity.party ||
            !this.canApproveTerms(intent))
        ) {
          this.verdict(verdicts, digest, "data-terms", terms.verdict, terms.text, {
            reason: terms.reason,
          });
          if (!repeatedStop || termsVerdictPriority(terms) > termsVerdictPriority(repeatedStop))
            repeatedStop = terms;
          continue;
        }
        this.verdict(
          verdicts,
          digest,
          "data-terms",
          termsOK || opts.approved ? "pass" : unclear,
          `${item.label}: ${terms.text}${!termsOK && opts.approved ? " The principal approved this exact text." : ""}`,
          {
            reason: termsOK
              ? "terms-allow"
              : opts.approved
                ? "approval-given"
                : "context-not-clear",
          },
        );
        contextClear &&= minimal && termsOK;
      }
      if (repeatedStop) {
        this.decide("stop", repeatedStop.text, repeatedStop.reason);
        return finish("stop", repeatedStop.reason);
      }
      if (!contextClear && !opts.approved) {
        if (!canAsk) {
          this.decide(
            "stop",
            "The task context is not clear for this text, recipient and purpose.",
            "context-not-clear",
          );
          return finish("stop", "context-not-clear");
        }
        askAboutText = true;
      }
      if (context.length === 0 || opts.approved) {
        this.verdict(
          verdicts,
          digest,
          "disclosure",
          "pass",
          opts.approved
            ? "The principal approved these exact bytes for this recipient and purpose."
            : "No restricted item entered this task's context.",
          { reason: opts.approved ? "approval-given" : "minimal-disclosure" },
        );
        this.verdict(verdicts, digest, "data-terms", "pass", "The context rule permits this text.");
      }
    }
    if (askAboutText) askReason ??= "context-not-clear";
    // Actual relayed statements are checked even when the core supplied no action intent.
    const carried =
      profileVersion(activeConfiguration(this.deps.gate), "usage-control") === "0.2"
        ? []
        : this.principalDataIn(message);
    const ids = (message.evidence ?? [])
      .filter((e) => e.role === "credential")
      .map((e) => {
        try {
          return e.format === "origin-hosted"
            ? (this.deps.gate.originHosted?.claim(e.value)?.string("id") ?? "unknown")
            : String(unverifiedEvidenceClaim(e).id);
        } catch {
          return "unknown";
        }
      })
      // What the principal has to decide was found necessary above, and has its verdict.
      .filter((id) => !undecided.has(id));
    if (!opts.intent && carried.length > 0 && (ids.length > 0 || undecided.size === 0)) {
      const items = ids.map((id) => this.deps.memory.facts.get(id));
      const reason = !needed
        ? "missing-context"
        : items.some((f) => !f || !needed.includes(f.claimType))
          ? "excessive-scope"
          : undefined;
      this.verdict(
        verdicts,
        digest,
        "disclosure",
        reason ? "indeterminate" : "pass",
        "The gate checks the carried statements against the conversation's purpose.",
        { reason: reason ?? "minimal-disclosure" },
      );
      const release: { approved: boolean; asked?: boolean; carried: ReadonlySet<string> } = {
        approved: opts.approved === true,
        carried: new Set(ids),
      };
      const termsReason =
        reason ??
        this.dataTerms(verdicts, digest, { ...intent, parameters: { evidence: ids } }, release);
      if (release.asked) {
        for (const [i, id] of ids.entries()) undecided.set(id, items[i]?.label ?? id);
        askReason ??= "approval-required";
      } else if (termsReason) {
        this.decide(
          "stop",
          "The message's disclosure is not permitted; nothing leaves.",
          termsReason,
        );
        return finish("stop", termsReason);
      }
    } else if (undecided.size > 0) {
      // The question about these statements is all that is left to decide.
    } else if (askAboutText) {
      // The question about the text is all that is left to decide.
    } else if (!opts.intent && bodyClaims?.length) {
      this.verdict(
        verdicts,
        digest,
        "data-terms",
        "pass",
        "The vocabulary identifies original structured data for this interaction; matching context terms were checked.",
      );
    } else if (!opts.intent && free.length === 0) {
      this.verdict(
        verdicts,
        digest,
        "disclosure",
        envelope.messageKind === "description" ? "pass" : "not-applicable",
        "The gate finds no personal data in this protocol message.",
        {
          reason:
            envelope.messageKind === "description"
              ? "minimal-disclosure"
              : NOT_APPLICABLE.noPersonalData,
        },
      );
      this.verdict(
        verdicts,
        digest,
        "data-terms",
        envelope.messageKind === "description" ? "pass" : "not-applicable",
        "The gate finds no data terms to apply.",
        {
          reason:
            envelope.messageKind === "description" ? "terms-allow" : NOT_APPLICABLE.noPersonalData,
        },
      );
    }
    if (this.deps.stopped?.()) return finish("stop", "stopped-by-principal");
    const over = stopOverBudget();
    if (over) return over;
    const asksByRule = hasApprovalRule && !opts.approved;
    if (askAboutText || ((asksByRule || undecided.size > 0) && free.length > 0)) {
      if (!opts.intent) askByRule();
      this.setAction(intent);
      this.bindMessage(message, digest, digestBasis);
      this.decide(
        "ask-principal",
        askAboutText
          ? "The task context is not clear for this text, recipient and purpose."
          : "The mandate asks for approval of this exact reply.",
        askReason ?? "approval-required",
      );
      const proposedText = free.map((f) => f.text).join("\n");
      const quote = quotedText(proposedText);
      const items = asked();
      const reasons = [
        whyAsked(),
        askAboutText && "The task context is not clear for this text, recipient and purpose.",
      ]
        .filter(Boolean)
        .join(" ");
      this.emit({
        part: "principal",
        kind: "ask-principal",
        actionDigest: actionDigest(intent),
        reason: askReason ?? "approval-required",
        rule:
          askReason === "context-not-clear"
            ? {
                id: "UNS-9",
                text: "Free text leaves without approval only when every item behind it could be sent too.",
              }
            : (opts.yesNeeded?.rule ?? undecidedUse),
        chat: {
          who: "agent",
          text: `May I send this exact text to ${this.name(intent.recipient)} for ${purpose ? this.name(purpose) : "an undeclared purpose"}?${quote}${items.length ? `It goes with ${listWords(items)}. ` : ""}${reasons}`,
        },
        caption: `The text is held before release; approval binds message digest ${digest}.`,
      });
      return finish("ask-principal", askReason ?? "approval-required");
    }
    if (undecided.size > 0 || asksByRule) return holdForPrincipal(listWords(asked()));
    if (opts.budgetExceeded && !opts.approved)
      return finish(this.holdBudget(intent, digest, verdicts, true), "budget-exceeded");
    if (!opts.intent)
      this.verdict(
        verdicts,
        digest,
        "limits-approval",
        opts.approved ? "pass" : "not-applicable",
        "The message release check is complete.",
        { reason: opts.approved ? "approval-given" : NOT_APPLICABLE.noAction },
      );
    return finish("go");
  }

  /** UNS-9/9a at an unsigned email boundary; the profile always requires exact-send approval. */
  private emailContext?: { text: string; approved: boolean };
  private emailContextVerdicts: readonly CheckVerdict[] = [];
  /** The context verdicts the last email release recorded, for the agent's record. */
  takeEmailContextVerdicts(): readonly CheckVerdict[] {
    const verdicts = this.emailContextVerdicts;
    this.emailContextVerdicts = [];
    return verdicts;
  }
  /** The exact email text whose context the next release checks, with its approval state. */
  holdEmailContext(context: { text: string; approved: boolean } | undefined): void {
    this.emailContext = context;
  }
  checkEmailContext(intent: ActionIntent, text: string, approved = false): readonly CheckVerdict[] {
    return this.emailChecks(intent, text, approved, false);
  }

  private emailChecks(
    intent: ActionIntent,
    text: string,
    approved: boolean,
    onlyConfirmed: boolean,
  ): readonly CheckVerdict[] {
    const scope = IntentScopeNode.fromIntent(intent);
    const verdicts: CheckVerdict[] = [],
      subject = actionDigest(intent),
      needed = scope.purpose ? this.deps.gate.purposes?.[scope.purpose] : undefined;
    this.recordSubject = actionSubject(subject);
    const context = this.deps.memory.context(this.deps.gate.taskId ?? scope.conversation);
    const texts = [text.toLowerCase()];
    const request = {
      agent: this.deps.identity.actor,
      action: "distribute" as const,
      purpose: scope.purpose,
      recipient: scope.recipient,
      at: this.deps.now(),
    };
    const configuration = activeConfiguration(this.deps.gate);
    const match = repeatedProhibition(
      texts,
      context,
      { ...request, party: this.deps.identity.party, knownParty: this.knownParty },
      this.deps.policyEngine ?? solidOdrlEngine,
      configuration,
    );
    if (onlyConfirmed && match?.reason !== "prohibited") return [];
    let repeatedStop: TermsVerdict | undefined;
    for (const item of match ? [match.item] : context) {
      const minimal = item.accepted === true && !!needed?.includes(item.claimType);
      this.verdict(
        verdicts,
        subject,
        "disclosure",
        minimal || approved ? "pass" : "ask-principal",
        `Email context: ${item.label}; ${item.accepted === true ? "admitted source" : "unstructured or unaccepted source"}.`,
        {
          reason: approved
            ? "approval-given"
            : minimal
              ? "minimal-disclosure"
              : "context-not-clear",
        },
      );
      const prohibition = match?.reason;
      if (prohibition && prohibition !== "prohibited") {
        this.verdict(
          verdicts,
          subject,
          "data-terms",
          "indeterminate",
          `The email repeats ${item.label}'s value. ${prohibitionDetails[prohibition]}`,
          {
            reason: prohibition,
          },
        );
        this.decide("stop", "The terms cannot be decided for this email.", prohibition);
        return verdicts;
      }
      if (prohibition === "prohibited") {
        const reason = match?.verdictReason ?? "prohibited";
        this.verdict(
          verdicts,
          subject,
          "data-terms",
          "fail",
          `The ${approved ? "approved " : ""}text repeats ${item.label}'s value verbatim, and its source explicitly prohibits this recipient or purpose. The principal cannot approve past that prohibition.`,
          {
            reason,
            rule: {
              id: "UNS-9",
              text: "Exact-text review cannot waive a source's explicit prohibition on the item itself.",
            },
          },
        );
        this.decide(
          "stop",
          "The source's explicit prohibition stops this email before release.",
          reason,
        );
        return verdicts;
      }
      const repeats = repeatsValue(item, texts, 1);
      const recipientBlocks = new Map<string, Resolution>();
      const terms = evaluateItemTerms(
        item.terms,
        {
          ...request,
          admittedAt: item.admittedAt,
          party: this.deps.identity.party,
          knownParty: this.knownParty,
          target: item.id,
          name: this.deps.gate.name,
          recipientAllowed: (role) => {
            const resolution = this.recipientRole(scope.recipient, role);
            if (resolution && resolution.outcome !== "accepted")
              recipientBlocks.set(role, resolution);
            return resolution?.outcome === "accepted";
          },
        },
        undefined,
        configuration,
      );
      if (
        profileVersion(configuration, "usage-control") === "0.2" &&
        repeats &&
        terms.verdict !== "pass" &&
        (terms.verdict === "fail" ||
          item.source !== this.deps.identity.party ||
          !this.canApproveTerms(intent))
      ) {
        const recipientBlock =
          terms.failedRecipientRole === undefined
            ? undefined
            : recipientBlocks.get(terms.failedRecipientRole);
        this.verdict(verdicts, subject, "data-terms", terms.verdict, terms.text, {
          reason: terms.reason,
          ...(recipientBlock ? resolutionTrace(recipientBlock, this.deps.gate) : {}),
        });
        if (!repeatedStop || termsVerdictPriority(terms) > termsVerdictPriority(repeatedStop))
          repeatedStop = terms;
        continue;
      }
      const missing = repeats ? this.missingRecipientRole(item.terms, scope.recipient) : undefined;
      if (missing) {
        const { block } = missing;
        this.verdict(
          verdicts,
          subject,
          "data-terms",
          "fail",
          block
            ? `The email repeats ${item.label}'s value and the principal blocked the authority for the recipient's registration.`
            : `The email repeats ${item.label}'s value and the recipient lacks the registration its terms require.`,
          { reason: "not-authorised", ...(block ? resolutionTrace(block, this.deps.gate) : {}) },
        );
        this.decide(
          "stop",
          block
            ? "The recipient registration authority is blocked."
            : "The required recipient registration is missing.",
          "not-authorised",
        );
        return verdicts;
      }
      this.verdict(
        verdicts,
        subject,
        "data-terms",
        terms.verdict === "pass" || approved ? "pass" : "ask-principal",
        approved
          ? `The principal reviewed this exact text against ${item.label}'s restriction: ${terms.text} The approval confirms these bytes after that review.`
          : `The exact email needs a person to review this item's restrictions: ${item.label}.`,
        {
          reason: approved
            ? "approval-given"
            : terms.verdict === "pass"
              ? "terms-allow"
              : "context-not-clear",
        },
      );
    }
    if (repeatedStop) {
      this.decide("stop", repeatedStop.text, repeatedStop.reason);
      return verdicts;
    }
    this.emit({
      part: "core",
      kind: "propose",
      caption: "Agent-written plain text for exact principal review.",
      chat: { who: "agent", text },
    });
    return verdicts;
  }
  checkEffect(intent: ActionIntent, parameters: JsonObject): boolean {
    this.recordSubject = actionSubject(actionDigest(intent));
    const scope = IntentScopeNode.fromIntent(intent);
    if (!this.commitmentShape(intent)) return false;
    const bounded = !!this.deps.gate.principalLimits?.commitments?.[scope.operation];
    if (
      (!bounded && scope.action !== "pay") ||
      digestOf(parameters) === digestOf(intent.parameters)
    )
      return true;
    const verdicts: CheckVerdict[] = [];
    this.verdict(
      verdicts,
      actionDigest(intent),
      "mandate",
      "fail",
      "The actual adapter parameters differ from the authorised action.",
      { reason: "not-authorised" },
    );
    this.decide("stop", "The actual effect was not authorised.", "not-authorised");
    return false;
  }

  private commitmentShape(intent: ActionIntent): boolean {
    const scope = IntentScopeNode.fromIntent(intent);
    const cap = this.deps.gate.principalLimits?.commitments?.[scope.operation];
    if (!cap) return true;
    const amount = intent.parameters.amount;
    if (
      typeof amount === "number" &&
      minorUnits(amount, cap.currency) !== undefined &&
      intent.parameters.currency === cap.currency
    )
      return true;
    this.verdict(
      [],
      actionDigest(intent),
      "limits-approval",
      "fail",
      "A bounded commitment requires a nonnegative amount in the configured currency.",
      { reason: "malformed" },
    );
    this.decide("stop", "The bounded commitment is malformed.", "malformed");
    return false;
  }

  /** Give a staged payment back when the evidence for its release cannot be written. */
  private withReservation(payment: PaymentHold | undefined, write: () => void): void {
    try {
      write();
    } catch (error) {
      try {
        payment?.release("record-unavailable");
      } catch {
        // The totals are already restored. Report the first failure.
      }
      throw error;
    }
  }

  /**
   * The accountability check passes when its row, the decision and the use of the approval are
   * written, so they are written together (CORE-OUT-9a). A run that ends in another way holds no
   * pass from this check, and its approval is not used.
   */
  private decideOnRecord(write: () => void): void {
    const sink = this.deps.gate.sink;
    if (sink?.together) sink.together(write);
    else write();
  }

  /** Reserve now, and defer the evidence and the announcement until the message can be released. */
  seal(
    message: AnyMessage,
    wire: WireMessage,
    opts: {
      intent?: ActionIntent;
      approvalIntent?: ActionIntent;
      operation?: Iri;
      vocabulary?: ContentVocabulary;
      known?: KnownContent;
      /** The held message whose approval this release uses. */
      held?: ActionIntent;
    },
  ) {
    const envelope =
      message instanceof MessageNode ? message : MessageEnvelopeNode.fromMessage(message);
    if (
      this.recordSubject?.configuration !== message.configuration ||
      !("messageId" in this.recordSubject) ||
      this.recordSubject.messageId !== message.id
    )
      this.bindMessage(message);
    const verdicts: CheckVerdict[] = [];
    const payment = opts.intent ? this.deps.reservePayment?.(opts.intent, envelope.id) : undefined;
    this.discardPendingRelease(opts.intent);
    const signed =
      wire.format === "awp-jws-compact/0.1" ||
      (isMessagePacket(wire) && documentConfiguration(wire).signed);
    const header =
      wire.format === "awp-jws-compact/0.1" ? (decodeJws(wire.jws).header ?? {}) : { alg: "EdDSA" };
    const credential = this.credentialVerdict;
    this.credentialVerdict = undefined;
    const giveEvidence = () => {
      if (credential?.subject === envelope.id)
        this.verdict(verdicts, credential.subject, "evidence", "pass", credential.text, {
          rule: {
            id: "CM-6",
            text: "The credential's exact terms, parties, proofs and current status are checked before release.",
          },
        });
      this.verdict(
        verdicts,
        envelope.id,
        "evidence",
        signed || this.unsignedAllowed(message) ? "pass" : "fail",
        signed
          ? `${isMessagePacket(wire) && packetProofInfo(wire)?.summary.includes("eddsa-rdfc") ? "Signed with eddsa-rdfc-2022" : `Signed (JWS ${String(header.alg)})`} with ${this.name(this.deps.identity.actor)}'s pinned key, and written to the record.`
          : this.unsignedAllowed(message)
            ? "Sent unsigned and with no identifier, as the public read configuration requires; written to the record."
            : "Sent unsigned; written to the record.",
        {
          ...(signed || this.unsignedAllowed(message) ? {} : { reason: "evidence-missing" }),
          rule: {
            id: envelope.configurationId,
            text: "Every outgoing message is signed over its exact bytes and its decision appended to the hash-chained record.",
          },
        },
      );
    };
    /** `commit` is the last part of the write: when it fails, no decision was made. */
    const announce = (commit?: () => void) => {
      this.decideOnRecord(() => {
        giveEvidence();
        this.decide(
          "go",
          `The ${envelope.messageKind} message goes to ${this.name(envelope.to?.actor)}.`,
          undefined,
          { messageId: envelope.id, messageDigest: digestOf(message) },
          opts.intent && this.releaseObservation(opts.intent, opts.intent.parameters),
        );
        const approved = opts.approvalIntent ?? opts.intent;
        if (approved) this.deps.consumeApproval?.(approved, !!opts.approvalIntent, message.kind);
        if (opts.held) this.deps.consumeApproval?.(opts.held, true);
        commit?.();
      });
      this.emit(
        {
          part: "transport",
          kind: "message-out",
          messageId: envelope.id,
          packet: packetView(message, wire, {
            carriageSuite: this.deps.gate.configuration?.layers.transport ?? "unknown",
            carriageSummary: "Handed to the carriage.",
            name: this.name,
            vocabulary: opts.vocabulary ?? this.deps.gate.vocabulary,
            known: opts.known,
            jointPolicy: this.deps.gate,
          }),
          ...refsFor(this.deps.gate, ["transport", "data-access", "meaning"]),
          caption: `${this.name(envelope.participant.actor)} sends ${article(envelope.messageKind)} ${envelope.messageKind} message to ${this.name(envelope.to?.actor)}.`,
        },
        { kind: "payload", value: { message, wire } },
      );
    };
    return { announce, payment };
  }

  discardPendingRelease(intent: ActionIntent | undefined): void {
    if (intent) this.pendingGo.delete(actionDigest(intent));
  }

  stopDisclosure(subject: string, reason = "excessive-scope"): void {
    this.bindStopSubject(subject);
    this.verdict(
      [],
      subject,
      "disclosure",
      "fail",
      "The actual payload is outside the authorized item scope.",
      { reason },
    );
    this.decide("stop", "The disclosure is stopped before release.", reason);
  }

  /**
   * The gate run for ending access that this agent granted itself (CORE-E-11, CORE-OUT-10). It
   * is the only action a stopped agent may take. The caller has established from its own state
   * that the grant is this agent's and that one of the three reasons holds. Nothing here depends
   * on what a peer or the core asked for.
   *
   * The run is left open. The caller writes the decision to the record and then calls `finish`,
   * so that the run ends in go only when that write succeeded, and otherwise in stop
   * (CORE-OUT-9, CORE-OUT-9a). The last verdict and the decision are one write: when it fails,
   * the run is still `open` and `finish` can end it another way.
   */
  endAccess(
    intent: ActionIntent,
    why: "expiry" | "principal" | "release-failed",
    pointer: Iri,
    mandate?: Iri,
  ): {
    /** The checks before the record. A ledger that refuses one of them throws. */
    readonly check: () => readonly CheckVerdict[];
    readonly finish: (
      record: "written" | "unavailable",
      unchanged: boolean,
    ) => { readonly go: boolean; readonly verdict: CheckVerdict };
    readonly open: () => boolean;
  } {
    this.deps.gate.sink?.beginRun?.("outbound-gate");
    this.setAction(intent);
    const subject = actionDigest(intent);
    const verdicts: CheckVerdict[] = [];
    const clause = (text: string) => ({ rule: { id: "CORE-E-11", text } });
    const because = {
      expiry: "The grant has reached its end",
      principal: "The principal asked for the grant to end",
      "release-failed": "The action the grant was made for did not complete",
    }[why];
    const check = () => {
      this.endingAccess = true;
      try {
        this.verdict(
          verdicts,
          subject,
          "mandate",
          "pass",
          `${because}. ${mandate ? `The mandate it was made under (${mandate})` : "The mandate it was made under"} is authority enough to end it, even if that mandate has expired or been withdrawn.`,
          clause("An agent may end a grant of access that it made itself."),
        );
        this.verdict(
          verdicts,
          subject,
          "recipient",
          "pass",
          "The request goes only to the place that holds the grant.",
        );
        this.verdict(
          verdicts,
          subject,
          "disclosure",
          "pass",
          `It names the grant ${pointer} and carries nothing else of the principal's.`,
        );
        this.verdict(
          verdicts,
          subject,
          "data-terms",
          "not-applicable",
          "No data is used or passed on.",
          { reason: NOT_APPLICABLE.noPersonalData },
        );
        this.verdict(
          verdicts,
          subject,
          "limits-approval",
          "pass",
          this.deps.stopped?.()
            ? "The principal stopped the agent, and this action only takes access away."
            : "This action only takes access away.",
          clause("A stopped agent may end access that it granted itself, and do nothing else."),
        );
      } finally {
        this.endingAccess = false;
      }
      return verdicts;
    };
    return {
      check,
      open: () => !!this.deps.gate.sink?.runOpen?.("outbound-gate"),
      finish: (record, unchanged) => {
        const written = record === "written";
        const reason = !written ? "record-unavailable" : unchanged ? undefined : "evidence-invalid";
        this.setAction(intent);
        this.endingAccess = true;
        try {
          const last: CheckVerdict[] = [];
          this.decideOnRecord(() => {
            this.verdict(
              last,
              subject,
              "evidence",
              !written ? "indeterminate" : unchanged ? "pass" : "fail",
              !written
                ? "The decision could not be written to the record."
                : unchanged
                  ? "The activity is written to the record before it runs."
                  : "The grant changed while the decision was written to the record.",
              { ...(reason ? { reason } : {}), ...(written ? {} : { rule: RECORD_UNAVAILABLE }) },
            );
            this.decide(
              reason ? "stop" : "go",
              reason
                ? `The access rule ${pointer} stays in place until this can be tried again.`
                : `The action goes: the agent ends the access rule ${pointer}.`,
              reason,
              reason ? undefined : { effectRelease: true },
            );
          });
          return { go: !reason, verdict: last[0]! };
        } finally {
          this.endingAccess = false;
        }
      },
    };
  }

  /**
   * The last check of an effect (no message): the activity is recorded first. `announce` gives the
   * go once nothing more can refuse the effect.
   */
  sealEffect(intent: ActionIntent, releaseId: string, params: unknown) {
    this.setAction(intent);
    const payment = this.deps.reservePayment?.(intent, releaseId);
    this.pendingGo.delete(actionDigest(intent));
    const verdicts: CheckVerdict[] = [];
    const write = (commit?: () => void) => {
      this.verdict(
        verdicts,
        actionDigest(intent),
        "evidence",
        "pass",
        "The activity is written to the record before it runs.",
        {
          rule: {
            id: actionDigest(intent),
            text: "Write-ahead: the intended activity is recorded first.",
          },
        },
      );
      this.decide(
        "go",
        `The action goes: ${this.describeAction(intent)}.`,
        undefined,
        { effectRelease: true },
        this.releaseObservation(intent, [intent.parameters, params]),
      );
      this.deps.consumeApproval?.(intent, true);
      commit?.();
    };
    /** `commit` is the last part of the write: when it fails, no decision was made. */
    const announce = (commit?: () => void) => {
      this.setAction(intent);
      this.withReservation(payment, () => this.decideOnRecord(() => write(commit)));
    };
    return { payment, announce };
  }

  /** The principal starts something in chat. */
  instruction(text: string): void {
    this.emit({
      part: "principal",
      kind: "principal-instruction",
      chat: { who: "principal", text },
      caption: `${this.owner} asks the agent in chat. This starts a task; it authorizes nothing by itself: the mandate does.`,
    });
  }

  /** The principal's own words, as a chat line. */
  principal(
    text: string,
    caption: string,
    approval?: { actionDigest: string; decision: "approve" | "deny" },
  ): void {
    this.emit({
      part: "principal",
      kind: "principal-reply",
      ...(approval
        ? { actionDigest: approval.actionDigest, approvalDecision: approval.decision }
        : {}),
      chat: { who: "principal", text },
      caption,
    });
  }
}

function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "nothing";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function lower(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
