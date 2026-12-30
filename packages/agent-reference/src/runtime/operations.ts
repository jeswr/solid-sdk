// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
/**
 * Domain adapters plug into the runtime as OPERATION HANDLERS.
 *
 * The split preserved from the M1 Reader / Actor / outbox design:
 *  - the runtime's inbound pipeline is the READER: it verifies, bounds and validates
 *    input and holds no effect credentials;
 *  - a handler is the PROPOSER: pure domain logic that turns verified input into a
 *    reply or a plan, each consequential step carrying an {@link ActionIntent};
 *  - the runtime's executor is the EXECUTOR: it evaluates every intent against the owner
 *    mandate (and approvals) and alone holds the {@link EffectAdapter}s.
 * A handler cannot send, sign or execute anything itself.
 */
import type { z } from "zod";
import type { ConversationState, Side } from "../core/conversation.js";
import type {
  ActionIntent,
  Agreement,
  AnyMessage,
  DeliverBody,
  EvidenceItem,
  InvokeBody,
  Iri,
  Json,
  JsonObject,
  OperationRef,
  OutcomeConclusion,
  ProposeBody,
  ReasonCode,
  ReceiptBody,
  RepresentationAssessment,
  SourceAuthorityAssessment,
  VerificationResult,
} from "../core/types.js";
import type { StatementCheck } from "../mechanisms/statements.js";
import type { KeyRole, TrustStore } from "../mechanisms/trust.js";
import type { ContentProfile } from "../profile/content.js";
import type { OperationDescription } from "../profile/description.js";

/**
 * The AUTHORISATION BASIS of a protected disclosure, kept with the outbound message: a typed,
 * payload-free, durable reference (e.g. an access-grant id and expiry, a purpose-store release).
 * Every transmission re-evaluates it through the checker the hosting role registered for
 * `kind` (see {@link DisclosureCheck}); an unknown kind fails closed. Public metadata (a
 * description, a public catalogue, a refusal) carries no condition.
 */
export interface DisclosureCondition {
  readonly kind: string;
  readonly ref: JsonObject;
}

/**
 * Re-decides one condition NOW. MUST NOT create effects (it may record decision evidence).
 * Never implemented by re-running the handler that produced the message.
 */
export type DisclosureCheck = (
  ref: JsonObject,
  at: string,
) => { readonly ok: true } | { readonly ok: false; readonly reason: string };

export type HandlerReply =
  | {
      readonly type: "accept";
      readonly selection?: JsonObject;
      /**
       * To ask for both parts, name the recipient, purpose, parameters.evidence and
       * parameters.output. Not used when `intent` is the adapter call that the agreement
       * prescribes: that question names no delivery, and the mandate decides about it separately.
       */
      readonly delivery?: ActionIntent;
      /** Omit to leave delivery evidence unspecified. An empty list specifies no handler evidence. */
      readonly deliveryEvidence?: readonly EvidenceItem[];
      readonly intent: ActionIntent;
      readonly evidence?: readonly EvidenceItem[];
    }
  | { readonly type: "counter"; readonly terms: JsonObject; readonly intent: ActionIntent }
  | {
      readonly type: "refuse" | "unsupported" | "indeterminate";
      readonly reason: ReasonCode;
      readonly detail?: string;
    }
  | {
      readonly type: "deliver";
      readonly output: JsonObject;
      readonly intent?: ActionIntent;
      readonly evidence?: readonly EvidenceItem[];
      /** The authorisation basis re-checked before every transmission of this delivery. */
      readonly conditions?: readonly DisclosureCondition[];
    }
  | {
      readonly type: "receipt";
      readonly activity: Iri;
      readonly outcome: OutcomeConclusion;
      readonly observed?: JsonObject;
      readonly final: boolean;
    }
  | { readonly type: "none" };

/** An external effect the executor performs after authorising `intent`. */
export interface EffectPlan {
  readonly adapter: string;
  /** Stable idempotency key; the same key never produces a second effect. */
  readonly key: string;
  readonly params: JsonObject;
  readonly intent: ActionIntent;
  readonly activityType: string;
  /** Send a receipt to the peer when the effect concludes. */
  readonly receipt?: { readonly final: boolean };
}

/** A follow-up message the runtime should emit (after authorising its intent). */
export interface OutboundPlan {
  readonly kind: "deliver" | "invoke" | "receipt";
  readonly body: JsonObject;
  readonly intent?: ActionIntent;
  readonly evidence?: readonly EvidenceItem[];
}

/** A prose answer to one admitted peer request in its own conversation. */
export interface ReplyPlan {
  readonly kind: "reply";
  readonly inReplyTo: Iri;
  /** The digest recorded when the engine admitted the request. */
  readonly digest: string;
  readonly text: string;
  readonly intent: ActionIntent;
  readonly evidence?: readonly EvidenceItem[];
  readonly conditions?: readonly DisclosureCondition[];
}

export type FollowUpPlan = OutboundPlan | ReplyPlan;

export interface AgreementPlan {
  readonly requiredOutcomes: readonly Side[];
  readonly effects?: readonly EffectPlan[];
  readonly messages?: readonly FollowUpPlan[];
}

export interface VerifiedEvidence {
  readonly item: EvidenceItem;
  readonly verification?: VerificationResult;
}

/** What a handler may know about evidence the inbound gate refused (CORE-IN-20). */
export interface RefusedEvidence {
  readonly integrity: "valid" | "invalid";
  readonly protectedObject: string;
  readonly reason: string;
  readonly id?: Iri;
  readonly claimType?: string;
  readonly issuer?: Iri;
  readonly sourceAuthority?: "not-accepted";
}

export interface HandlerContext {
  readonly self: { readonly actor: Iri; readonly party?: Iri; readonly operator?: Iri };
  readonly peer: { readonly actor?: Iri; readonly party?: Iri };
  readonly conversation: ConversationState;
  readonly now: string;
  readonly message?: AnyMessage;
  /** Thumbprint of the pinned key that signed `message` (for proof-of-possession checks). */
  readonly signerKid?: string;
  readonly representation?: RepresentationAssessment;
  readonly trust: TrustStore;
  /** Runtime-minted identifiers are registered before any outgoing classification. */
  mintIdentifier(): Iri;
  admittedStatement(id: Iri, digest: string): boolean;
  referenceResource?(
    id: Iri,
    retentionDays: number,
  ): { resource: string; retentionDays: number } | undefined;
  readonly pendingReferences?: readonly import("../mechanisms/access-pointer.js").AccessPointer[];
  /**
   * Gate-written summaries of evidence in this message that the inbound gate did not admit.
   * Labels and the reason only: the refused claim's value never reaches a handler
   * (CORE-IN-20). Labels are given only where the signature verified.
   */
  refusedEvidence?(): Promise<readonly RefusedEvidence[]>;
  evaluateRule?(rule: Iri, subject: Iri, purpose: Iri): import("../derive/rules.js").DerivedResult;
  /** A fixed-namespace, digest-derived identifier; the input cannot supply IRI words. */
  identifierFor(value: Json): Iri;
  /** Handler-owned persistent state for this operation (JSON only). */
  getState<T extends Json>(key: string): T | undefined;
  /** Defaults to this conversation's ownership; null explicitly retains shared operation state. */
  setState(key: string, value: Json, owner?: Iri | null): void;
  /** Append a handler-produced record (source authority, appraisal, access decision). */
  record<T extends { readonly type: string }>(record: T): void;
  /** Verify a protected statement against pinned keys of `role` (records the result). */
  verify<T>(
    jws: string,
    options: { typ: string; role: KeyRole; schema: z.ZodType<T> },
  ): Promise<StatementCheck<T>>;
  /** Source-authority assessment against the local rules (records the result). */
  assessSource(input: { source: Iri; claimType: string; subject?: Iri }): SourceAuthorityAssessment;
  /**
   * Assess a (possibly relayed) representation statement for a named actor and operation,
   * verified against the pinned PARTY key (records the result).
   */
  assessRepresentation(
    jws: string,
    expect: { actor: Iri; party?: Iri; operation: Iri; actorKid?: string },
  ): Promise<RepresentationAssessment>;
}

export interface ReferenceReadReceipt {
  readonly type: "receipt";
  readonly activity: Iri;
  readonly outcome: "completed";
  readonly final: false;
  readonly observed: {
    readonly stage: "received-and-checked";
    readonly missing: string[];
    readonly completeness: "incomplete" | "all-requested-types-accepted";
  };
}

export interface OperationHandler {
  readonly description: OperationDescription;
  /** Vocabulary and purpose boundaries of this operation's installed domain profile. */
  readonly contentProfile?: ContentProfile;
  /** Validates proposal terms (negotiate) or invocation input (invoke). */
  readonly termsSchema?: z.ZodType<JsonObject>;
  readonly inputSchema?: z.ZodType<JsonObject>;
  readonly referenceEvidenceSchema?: z.ZodType;
  eraseReferenceCopy?(item: Iri, grant: Iri): boolean;
  /**
   * The peer shows a representation statement covering this operation with each `propose`,
   * `accept` and `invoke`: one shown earlier does not stand in for it. A later `deliver` or
   * `receipt` rests on the one accepted earlier, unless it shows another (AU-7).
   */
  readonly requiresRepresentation: boolean;
  /**
   * Responder: the approval level the principal's approval must reach for this operation,
   * shown by a statement of `claimType` from an accepted source (CORE-IN-8). Absent: the
   * signed mandate is enough.
   */
  readonly requiredApproval?: {
    readonly level: Iri;
    readonly label: string;
    readonly claimType: string;
  };
  /**
   * Which agreed role supplies a direct result, declared by both local handlers.
   * Without this obligation, delivery requires an explicit invocation.
   */
  readonly agreementDelivery?: "offeror" | "acceptor";

  /** Describe the offered terms for the principal’s approval question. */
  renderTerms?(terms: import("../model/named-values.js").NamedValuesNode): string;

  /** The end of performance stated by these terms, independent of the offer deadline. */
  agreementEnd?(terms: import("../model/named-values.js").NamedValuesNode): string | undefined;

  /** Initiator: the intent evaluated before sending an opening proposal. */
  intentForProposal?(ctx: HandlerContext, terms: JsonObject): ActionIntent;
  /** Initiator: the intent evaluated before sending an invocation. */
  intentForInvoke?(ctx: HandlerContext, input: JsonObject): ActionIntent | undefined;
  onProposal?(ctx: HandlerContext, body: ProposeBody): Promise<HandlerReply> | HandlerReply;
  /** Offeror: check the acceptor's selection is one the offer permitted. */
  validateSelection?(terms: JsonObject, selection: JsonObject | undefined): string | undefined;
  onAgreement?(
    ctx: HandlerContext,
    agreement: Agreement,
    role: "offeror" | "acceptor",
  ): Promise<AgreementPlan> | AgreementPlan;
  onInvoke?(
    ctx: HandlerContext,
    body: InvokeBody,
    evidence: readonly EvidenceItem[],
  ): Promise<HandlerReply> | HandlerReply;
  onReferenceRead?(
    ctx: HandlerContext,
    pointer: import("../mechanisms/access-pointer.js").AccessPointer,
    fact: import("../gates/common.js").AdmittedFact,
  ): ReferenceReadReceipt | undefined | Promise<ReferenceReadReceipt | undefined>;
  onDeliver?(
    ctx: HandlerContext,
    body: DeliverBody,
    evidence: readonly EvidenceItem[],
  ): Promise<HandlerReply> | HandlerReply;
  onReceipt?(ctx: HandlerContext, body: ReceiptBody): Promise<HandlerReply> | HandlerReply;
  onClosed?(
    ctx: HandlerContext,
    kind: "refuse" | "challenge" | "unsupported" | "indeterminate",
    reason: ReasonCode,
  ): void;
  /**
   * Initiator: inspect the peer's (untrusted, advisory) description before proceeding,
   * e.g. required discovery properties. Returns a problem to stop, or undefined.
   */
  vetDescription?(
    ctx: HandlerContext,
    description: JsonObject,
  ): { reason: ReasonCode; detail: string } | undefined;
  /** Extra description content visible to this requester (e.g. a restricted catalogue). */
  describeFor?(
    ctx: HandlerContext,
    evidence: readonly EvidenceItem[],
  ): Promise<JsonObject | undefined> | JsonObject | undefined;
}

export type EffectResult =
  | { readonly conclusion: "completed"; readonly observed: JsonObject }
  /** An adapter says why in `reason`. The runtime keeps that as `detail`, beside a reason code. */
  | { readonly conclusion: "not-executed"; readonly reason: string; readonly detail?: string }
  | { readonly conclusion: "uncertain"; readonly reason: string; readonly detail?: string };

/**
 * An external effect adapter. `execute` MUST be idempotent per key (a second call with a
 * key that already produced an effect returns that effect). `reconcile` MUST NOT create an
 * effect: it reports what exists for the key, or `not-executed` only when the adapter can
 * state authoritatively that nothing was done.
 */
export interface EffectAdapter {
  /** Host-installed plain-text email boundary: exact parameters, endpoint pins, context and approval. */
  readonly plainTextEmail?: boolean;
  readonly bindsParameters?: boolean;
  /**
   * A record release binds all actual parameters and includes runtime-owned disclosure labels.
   * An adapter that files with a forum concludes `not-executed` when the forum took no claim,
   * and `completed` whenever a claim may exist, even one the forum refused on its merits. Under
   * a record policy only the first lets go of the filed range without a decision.
   */
  readonly releasesRecord?: boolean;
  readonly recordRecipient?: Iri;
  readonly recordRangeOnly?: boolean;
  /**
   * Brief 31 §2.9: a release no counterpart asked for (a publication to a host with no gate).
   * As for a record release, what it may disclose is the claims its declared purpose names.
   */
  readonly purposeScoped?: boolean;
  /** Resolve the actual publication destination from the parameters the adapter will execute. */
  readonly publicationRecipient?: (
    params: import("../model/named-values.js").NamedValuesNode,
  ) => Iri | undefined;
  readonly id: string;
  execute(key: string, params: JsonObject): Promise<EffectResult>;
  /**
   * What exists for `key` at the provider. `params` are the planned effect's parameters, so
   * an adapter can check that a record it finds is the one this effect requested; missing or
   * contradictory evidence must be reported `uncertain`, never completed or not-executed.
   */
  /** After erasure only the original parameters’ digest is available. */
  reconcile(key: string, params?: JsonObject, erasedParamsDigest?: string): Promise<EffectResult>;
}

/** The gate's signed inventory uses exact operation versions and effect adapter IDs. */
export interface ImplementationTools {
  readonly operations: readonly string[];
  readonly effects: readonly string[];
}

export function operationKey(ref: OperationRef): string {
  // Only the final unescaped @ separates the operation ID and version.
  return `${ref.id}@${ref.version.replaceAll("%", "%25").replaceAll("@", "%40")}`;
}
