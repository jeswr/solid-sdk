// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5 (PR 885 review H1, M2, M4)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38e)
// AUTHORED-BY Claude Opus 5.5 (lead fix after the 60-38e review)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol
import { parseRdfSync, type Term } from "@jeswr/fetch-rdf";
import { isSafeAbsoluteIri, readLiteral, tryRead } from "@jeswr/model-runtime";
import { RequiredAs, TermFrom } from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { digestBytes, digestOf } from "../../core/canonical.js";
import { assertJsonBounds, resolveLimits } from "../../core/limits.js";
import type { Json, JsonObject } from "../../core/types.js";
import model, { entities } from "../../generated/model.js";
import { packageText } from "../../platform/index.js";
import { AWP, ODRL, PROV } from "../../profile/vocabulary.js";
import type { LedgerEntry, LedgerRangeEntry } from "../../store/ledger.js";
import { DIGEST_BASES } from "../../trace/gate-subject.js";
import { CONVERSATION_CHECK, INBOUND_CHECKS, OUTBOUND_CHECKS } from "../../trace/types.js";
import { CoreNode, type Field, registerModel } from "../core-node.js";
import { IndexedStore } from "../indexed-store.js";
import { NamedValuesNode, readValue, scopedId, writeValue, XSD } from "../named-values.js";
import { RdfNode } from "../nodes.js";

const { literal, namedNode } = DataFactory;
const VC = "https://www.w3.org/2018/credentials#";
const RECORD = AWP + "record";
const RECORD_TYPE = AWP + "recordType";
const VALUES = AWP + "recordValues";
const FIELD_ORDER = AWP + "recordFieldOrder";
const REASON = AWP + "reason";
const LEGACY_REASON = AWP + "reason/";
const EXPLANATION = AWP + "recordExplanation";
const CHECKS = AWP + "recordChecks";
const ORIGINAL_DIGESTS = AWP + "recordOriginalDigests";
const SUBJECT = AWP + "subject";
const TRANSFER_SUBJECT_TEXT = AWP + "transferSubjectText";
const ENTRY_SEAL_VERSION = AWP + "entrySealVersion";
const ENTRY_STATEMENT = AWP + "implementationStatementDigest";
const ENTRY_TIME = PROV + "generatedAtTime";
const APPROVAL_JWS = AWP + "approvalJws";
const APPROVAL_JWS_DIGEST = AWP + "approvalJwsDigest";
const UNTYPED = AWP + "UntypedRecord";
const GENESIS_HASH = "sha-256:genesis";
const DIGEST = /^sha-256:[a-f0-9]{64}$/;

/** Durable records allow larger audit objects than wire messages. Depth matches readValue. */
export const STORE_LIMITS = resolveLimits({
  maxJsonDepth: 32,
  maxJsonNodes: 50_000,
  maxStringLength: 1_048_576,
  maxArrayLength: 8192,
});

const field = (kind: Field["kind"], property: string, optional = false): Field => ({
  kind,
  term: property.includes(":") ? property : AWP + property,
  optional,
});
const enumeration = (
  property: string,
  prefix: string,
  values: readonly string[],
  optional = false,
): Field => ({ ...field("enum", property, optional), prefix: AWP + prefix + "/", values });
const text = (property: string, optional = false) => field("text", property, optional);
const iri = (property: string, optional = false) => field("iri", property, optional);
const open = (property: string, optional = false) => field("open", property, optional);
const list = (property: string, optional = false) => field("strings", property, optional);
const at = field("time", "at");
const ANS = "https://answerableagents.org/ns#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
const REASON_SCHEME = "https://answerableagents.org/ns/reason-codes";
class ReasonConcept extends RdfNode {
  get notation(): string | undefined {
    return this.text(SKOS + "notation");
  }
}

let reasons: { byCode: Map<string, string>; byIri: Map<string, string> } | undefined;
function reasonRegistry() {
  if (reasons) return reasons;
  const registry = parseRdfSync(packageText("vocab/answerable-registries.ttl"), {
    format: "text/turtle",
  });
  const byCode = new Map<string, string>();
  const byIri = new Map<string, string>();
  for (const scheme of [REASON_SCHEME, REASON_SCHEME + "/reference"]) {
    for (const term of registry.getSubjects(SKOS + "inScheme", scheme, null)) {
      const code = new ReasonConcept(term, registry).notation;
      if (!code) continue;
      if (byCode.has(code)) throw new TypeError(`Duplicate reason code ${code}`);
      byCode.set(code, term.value);
      byIri.set(term.value, code);
    }
  }
  reasons = { byCode, byIri };
  return reasons;
}

const reason = iri("reason", true);
// Old sealed entries omit gate attribution. Preserve that exact payload when decoding.
const gateAttribution = {
  gateRun: field("integer", "recordGateRun", true),
  messageId: iri("recordMessage", true),
  messageDigest: text("recordMessageDigest", true),
  actionId: iri("recordAction", true),
  actionDigest: text("recordActionDigest", true),
  // What the digest above is a digest of (PR 885 review M2). Older rows omit it.
  digestBasis: enumeration("recordDigestBasis", "digest-basis", DIGEST_BASES, true),
  // The specification clause. The applied rule or policy is separate (PR 885 review M4).
  rule: text("recordRule", true),
  appliedRule: iri("recordAppliedRule", true),
  appliedRuleId: text("recordAppliedRuleId", true),
  configuration: iri("recordConfiguration", true),
};
const representationStatuses = new Map<string, readonly [string, string]>([
  ["actor", ["anonymous", AWP + "representation-status/anonymous"]],
  ["party", ["unknown", AWP + "representation-status/unknown"]],
]);
const standIn = text("recordStandIn", true);

interface PayloadSpec {
  readonly className: string;
  readonly fields: Readonly<Record<string, Field>>;
}

/** Classes from the first model are named in the AWP namespace; later ones carry a full IRI. */
const classIri = ({ className }: PayloadSpec) =>
  className.includes(":") ? className : AWP + className;

const message: PayloadSpec = {
  className: "MessageRecord",
  fields: {
    id: iri("recordIdentifier"),
    kind: text("messageKind"),
    conversation: iri("conversation"),
    digest: text("digest"),
    from: iri(PROV + "wasAttributedTo", true),
    onBehalfOfClaim: iri(PROV + "actedOnBehalfOf", true),
    binding: text("recordBinding", true),
    actionId: gateAttribution.actionId,
    actionDigest: gateAttribution.actionDigest,
    stoppedActionId: iri("stoppedActionId", true),
    stoppedActionDigest: text("stoppedActionDigest", true),
    releaseDecision: field("integer", "releaseDecision", true),
    approvalBinding: open("recordApprovalBinding", true),
    conditions: field("value", "recordConditions", true),
    at,
  },
};
const transfer: PayloadSpec = {
  className: "ItemTransferRecord",
  fields: {
    item: iri("transferItem"),
    digest: text("digest"),
    subject: iri("subject", true),
    to: open("transferRecipient", true),
    agreement: iri("transferAgreement", true),
    duties: field("value", "transferDuties", true),
    message: iri("transferMessage", true),
    at,
  },
};
const check = enumeration("check", "check", [
  ...INBOUND_CHECKS,
  CONVERSATION_CHECK,
  ...OUTBOUND_CHECKS,
]);
const verdict = enumeration("verdict", "verdict", [
  "pass",
  "fail",
  "ask-more",
  "ask-principal",
  "not-applicable",
  "indeterminate",
]);
const approval: PayloadSpec = {
  className: "ApprovalRecord",
  fields: {
    id: iri("recordIdentifier", true),
    actionDigest: text("actionDigest", true),
    conversation: iri("conversation", true),
    decision: enumeration(
      "approvalDecision",
      "approval-decision",
      ["approve", "deny", "decline", "timeout"],
      true,
    ),
    issuer: iri(VC + "issuer", true),
    proofDigest: text("approvalProofDigest", true),
    detail: text("detail", true),
    jws: text(APPROVAL_JWS, true),
    at: field("time", "at", true),
    // What the question to a person is about, and what the answer decides (CORE-R-2). Older rows
    // give only the digest of the action above.
    messageId: gateAttribution.messageId,
    messageDigest: gateAttribution.messageDigest,
    actionId: gateAttribution.actionId,
    digestBasis: gateAttribution.digestBasis,
    check: { ...check, optional: true },
    verdict: { ...verdict, optional: true },
    reason,
    rule: gateAttribution.rule,
    appliedRule: gateAttribution.appliedRule,
    appliedRuleId: gateAttribution.appliedRuleId,
    configuration: gateAttribution.configuration,
    late: field("boolean", "recordLate", true),
  },
};

const evictionEntity = entities.ConfigurationMemoryEviction;
const evictionShape = model.manifest.entities.find(({ name }) => name === evictionEntity.name);
if (!evictionShape || evictionShape.kind === "composite")
  throw new TypeError("Expected a flat configuration memory eviction model");
// The ledger codec uses the generated predicates and preserves the sealed date-time spelling.
export const configurationEvictionFields = Object.fromEntries(
  evictionShape.fields.map(({ name, predicate, kind, minCount }) => [
    name,
    field(kind === "iri" ? "iri" : "time", predicate, !minCount),
  ]),
);
const subjectQueryEntity = entities.SubjectQueryRecord;
const subjectQueryShape = model.manifest.entities.find(
  ({ name }) => name === subjectQueryEntity.name,
);
if (!subjectQueryShape || subjectQueryShape.kind === "composite")
  throw new TypeError("Expected a flat subject query record model");
const subjectQueryFields = Object.fromEntries(
  subjectQueryShape.fields.map(({ name, predicate, minCount }) => [
    name,
    name === "reason" ? reason : text(predicate, !minCount),
  ]),
);

// These kinds were previously written as UntypedRecord in sealed ledger segments.
const formerlyUntypedPayloads = {
  "items-deleted": {
    className: "ItemsDeletedRecord",
    fields: {
      items: list("deletedItems"),
      conversation: iri("conversation", true),
      at,
    },
  },
  "question-dropped": {
    className: "QuestionDroppedRecord",
    fields: {
      conversation: iri("conversation"),
      actionDigest: gateAttribution.actionDigest,
      messageDigest: gateAttribution.messageDigest,
      actionId: gateAttribution.actionId,
      messageId: gateAttribution.messageId,
      digestBasis: gateAttribution.digestBasis,
      rule: gateAttribution.rule,
      configuration: gateAttribution.configuration,
      // The operator may give a free-text reason when closing a conversation.
      reason: text("questionDropReason"),
      at,
      expiresAt: field("time", "effectiveUntil", true),
    },
  },
  "offer-withdrawn": {
    className: "OfferWithdrawnRecord",
    fields: {
      conversation: iri("conversation"),
      offer: iri("withdrawnOffer"),
      termsDigest: text("termsDigest"),
      by: text("withdrawalBy"),
      withdrawal: iri("withdrawal"),
      at,
    },
  },
  derivation: {
    className: "DerivationRecord",
    fields: {
      rule: text("derivationRule"),
      outcome: enumeration("outcome", "derivation-outcome", ["completed", "refused"]),
      reason: { ...reason, optional: false },
      at,
    },
  },
  duplicate: {
    className: "DuplicateRecord",
    fields: {
      message: iri("recordIdentifier"),
      interrupted: field("boolean", "recordInterrupted"),
      at,
    },
  },
  rejection: {
    className: "RejectionRecord",
    fields: {
      reason: { ...reason, optional: false },
      detail: text("recordDetail", true),
      binding: text("recordBinding", true),
      digest: text("digest", true),
      conversation: iri("conversation", true),
      count: field("integer", "rejectionCount", true),
      dropped: field("integer", "rejectionDropped", true),
      firstAt: field("time", "rejectionFirstAt", true),
      lastAt: field("time", "rejectionLastAt", true),
      sizeCount: field("integer", "rejectionSizeCount", true),
      refusals: field("value", "rejectionRefusals", true),
      at,
    },
  },
  "principal-instruction": {
    className: "PrincipalInstructionRecord",
    fields: {
      action: enumeration("instructionAction", "instruction-action", ["stop", "resume"]),
      sequence: field("integer", "instructionSequence", true),
      issuer: iri(VC + "issuer", true),
      digest: text("digest", true),
      outcome: enumeration("outcome", "instruction-outcome", ["applied", "refused"]),
      reason,
      at,
    },
  },
  "action-stopped": {
    className: "ActionStoppedRecord",
    fields: {
      subject: text("recordStoppedSubject"),
      conversation: iri("conversation", true),
      reason: { ...reason, optional: false },
      at,
    },
  },
  "approval-refused": {
    className: "ApprovalRefusedRecord",
    fields: {
      actionId: gateAttribution.actionId,
      digestBasis: gateAttribution.digestBasis,
      messageId: gateAttribution.messageId,
      messageDigest: gateAttribution.messageDigest,
      check: { ...check, optional: true },
      rule: gateAttribution.rule,
      appliedRule: gateAttribution.appliedRule,
      appliedRuleId: gateAttribution.appliedRuleId,
      configuration: gateAttribution.configuration,
      // A challenge can expire without an answer.
      id: iri("recordIdentifier", true),
      issuer: iri(VC + "issuer", true),
      // What the principal signed. Older rows do not have it.
      decision: enumeration("approvalDecision", "approval-decision", ["approve", "deny"], true),
      // Older rows do not name the action.
      actionDigest: text("actionDigest", true),
      signer: iri("approvalSigner", true),
      reason: { ...reason, optional: false },
      at,
      conversation: iri("conversation", true),
    },
  },
  "mandate-revoked": {
    className: "MandateRevokedRecord",
    fields: {
      mandate: iri("recordIdentifier"),
      version: field("integer", "recordVersion", true),
      digest: text("digest", true),
      at: field("time", "at", true),
    },
  },
  "mandate-status-answer": {
    className: "MandateStatusAnswerRecord",
    fields: {
      place: iri("mandateStatusPlace", true),
      statement: text("protectedObject"),
      mandate: text("digest"),
      withdrawn: field("boolean", "mandateWithdrawn"),
      madeAt: field("time", PROV + "generatedAtTime"),
      validUntil: field("time", VC + "validUntil"),
      at,
    },
  },
} satisfies Readonly<Record<string, PayloadSpec>>;

const changeFields = {
  agreement: iri("agreement"),
  conversation: iri("conversation"),
  acceptDigest: text("acceptDigest"),
  replaces: list("replacedTerms"),
  replacedConversations: list("replacedConversations", true),
  nothingFurtherDue: field("boolean", "nothingFurtherDue", true),
};

const itemDeletion: PayloadSpec = {
  className: "ItemDeletionDutyRecord",
  fields: {
    id: text("deletionWork"),
    kind: text("deletionKind"),
    source: text("deletionDuty"),
    items: list("deletedItems"),
    itemDigests: list("deletionDigests"),
    due: field("time", "deletionDue"),
    status: text("deletionStatus"),
    missedAt: field("time", "deletionMissedAt", true),
    at,
  },
};

const payloads: Readonly<Record<string, PayloadSpec>> = {
  "duty-created": itemDeletion,
  "duty-cancelled": itemDeletion,
  "duty-missed": itemDeletion,
  "duty-discharged": itemDeletion,
  agreement: {
    className: "AgreementRecord",
    fields: {
      id: iri("recordIdentifier"),
      conversation: iri("conversation"),
      operation: open("operation"),
      offer: iri("offer"),
      acceptance: iri("acceptance"),
      termsDigest: text("termsDigest"),
      terms: open("terms"),
      selection: open("selection", true),
      offeror: open("offeror"),
      acceptor: open("acceptor"),
      formedAt: field("time", "formedAt"),
      commitmentsVersion: text("commitmentsVersion"),
      expiresAt: field("time", "expiresAt", true),
    },
  },
  "agreement-pending": {
    className: "AgreementPendingRecord",
    fields: changeFields,
  },
  "agreement-settled": {
    className: "AgreementSettledRecord",
    fields: { ...changeFields, effectiveAt: field("time", "effectiveAt") },
  },
  "agreement-condition-terms": {
    className: "AgreementConditionTermsRecord",
    fields: {
      agreement: iri("agreement"),
      claim: text("recordClaim", true),
      reason,
      verdict: text("recordVerdict"),
    },
  },
  "query-refusal": {
    className: "QueryRefusalRecord",
    fields: { gateRun: gateAttribution.gateRun, reason, publicReason: text("publicReason") },
  },
  "agreement-voided": {
    className: "AgreementVoidedRecord",
    fields: {
      agreement: iri("agreement"),
      conversation: iri("conversation"),
      withdrawal: iri("withdrawal"),
      effects: field("value", "voidedAgreementEffects"),
      duties: field("value", "voidedAgreementDuties"),
      released: list("voidedAgreementReleases"),
      at,
    },
  },
  "gate-check": {
    className: "GateCheckRecord",
    fields: {
      agent: iri("recordAgent"),
      gate: text("recordGate"),
      ...gateAttribution,
      // The one statement of the message that the check is about.
      statementDigest: text("recordStatementDigest", true),
      resolution: field("open", "trustResolution", true),
      check,
      verdict,
      reason,
      at,
      standIn,
      conversation: iri("conversation", true),
    },
  },
  "gate-decision": {
    className: "GateDecisionRecord",
    fields: {
      agent: iri("recordAgent"),
      gate: text("recordGate"),
      ...gateAttribution,
      outcome: enumeration("outcome", "gate-outcome", [
        "admit",
        "ask-more",
        "refuse",
        "go",
        "ask-principal",
        "stop",
      ]),
      reason,
      checks: list("recordChecks"),
      question: text("trustQuestion", true),
      principal: iri("principal", true),
      // Only a decision that rests on no check of its own states its question here.
      check: { ...check, optional: true },
      at,
      conversation: iri("conversation", true),
    },
  },
  verification: {
    className: "VerificationResult",
    fields: {
      protectedObject: text("protectedObject"),
      property: text("property"),
      mechanism: text("mechanism"),
      verificationMaterial: text("verificationMaterial", true),
      attributedTo: iri(PROV + "wasAttributedTo", true),
      verifier: iri("verifier"),
      outcome: enumeration("outcome", "verification-outcome", [
        "valid",
        "invalid",
        "unsupported",
        "unknown-key",
        "not-applicable",
      ]),
      limitations: list("recordLimitations"),
      at,
      // Written only under a record policy, for one a handler asked for (AC-4a).
      conversation: iri("conversation", true),
    },
  },
  "representation-assessment": {
    className: "RepresentationAssessment",
    fields: {
      deciderRole: text("deciderRole", true),
      evaluator: iri("evaluator"),
      actor: iri("actor"),
      party: iri("party"),
      operation: iri("operation", true),
      statement: iri("statement", true),
      outcome: enumeration("outcome", "assessment-outcome", [
        "accepted",
        "not-accepted",
        "unresolved",
      ]),
      reason,
      at,
      standIn,
    },
  },
  "authorisation-decision": {
    className: "AuthorisationDecision",
    fields: {
      decider: iri("decider"),
      actionDigest: text("actionDigest"),
      action: open(ODRL + "action"),
      policy: open("policy"),
      outcome: enumeration("outcome", "authorisation-outcome", [
        "permit",
        "deny",
        "approval-required",
        "indeterminate",
        "ask-more",
      ]),
      basis: text("basis", true),
      approval: iri("approval", true),
      matchedRule: text("matchedRule", true),
      reason: text(EXPLANATION),
      at,
      standIn,
      originalDigests: list(ORIGINAL_DIGESTS, true),
    },
  },
  grant: {
    className: "GrantRecord",
    fields: {
      id: iri("recordIdentifier"),
      kind: enumeration("kind", "grant-kind", [
        "owner-mandate",
        "data-use",
        "access",
        "onward-use",
        "delegation",
      ]),
      grantor: iri("grantor"),
      grantee: iri("grantee"),
      digest: text("digest"),
      validUntil: field("time", VC + "validUntil", true),
      derivedFrom: iri(PROV + "wasDerivedFrom", true),
      at,
    },
  },
  "message-in": message,
  "message-out": message,
  "approval-message-binding": message,
  "item-received": transfer,
  "item-released": transfer,
  "configuration-memory-evicted": {
    className: evictionEntity.name,
    fields: configurationEvictionFields,
  },
  "subject-query-consent": {
    className: subjectQueryEntity.name,
    fields: subjectQueryFields,
  },
  "approval-requested": approval,
  "approval-consumed": approval,
  "approval-handoff-held": approval,
  approval,
  ...formerlyUntypedPayloads,
  "ledger-checkpoint": {
    className: "RecordCheckpoint",
    fields: {
      prunedSegments: list("prunedSegments"),
      lastPrunedSeq: field("integer", "lastPrunedSeq"),
      lastPrunedHash: text("lastPrunedHash"),
      note: text("checkpointNote"),
      implementation: open("checkpointImplementation", true),
      // Written only when entries are removed under a record policy (AC-4a).
      statement: text(ANS + "keptStatement", true),
      recordPolicy: open(ANS + "keptRecordPolicy", true),
      witnessReceipts: list(ANS + "keptWitnessReceipts", true),
      endedAgreements: open(ANS + "keptAgreementEnds", true),
    },
  },
  "record-range-filed": {
    className: ANS + "RecordRangeFiled",
    fields: {
      case: iri(ANS + "forumCase"),
      forum: iri(ANS + "forum"),
      // Absent for a claim filed before the agent stated a policy.
      activity: iri(ANS + "filingActivity", true),
      conversation: iri("conversation"),
      from: field("integer", ANS + "rangeFrom"),
      through: field("integer", ANS + "rangeThrough"),
      segment: text(ANS + "rangeSegmentDigest"),
      at,
    },
  },
  "forum-claim-closed": {
    className: ANS + "ForumClaimClosed",
    fields: {
      case: iri(ANS + "forumCase"),
      forum: iri(ANS + "forum"),
      // The forum's admitted decision, or why the operator had the claim closed without one.
      decision: text(ANS + "forumDecisionDigest", true),
      closedBecause: text(ANS + "claimCloseReason", true),
      at,
    },
  },
  "record-range-released": {
    className: ANS + "RecordRangeReleased",
    fields: {
      case: iri(ANS + "forumCase"),
      forum: iri(ANS + "forum"),
      activity: iri(ANS + "filingActivity"),
      at,
    },
  },
  "agreement-ended": {
    className: ANS + "AgreementEnded",
    fields: {
      agreement: iri("agreement"),
      // Absent when the record names the agreement but doesn't hold its formation.
      conversation: iri("conversation", true),
      condition: text(ANS + "agreementEndCondition"),
      endedAt: field("time", ANS + "agreementEndedAt"),
      at,
    },
  },
  "witness-receipt-held": {
    className: ANS + "WitnessReceiptHeld",
    fields: {
      witness: iri(ANS + "witness"),
      party: iri("party"),
      seq: field("integer", ANS + "witnessedSequence"),
      hash: text(ANS + "witnessedHash"),
      receipt: text(ANS + "witnessReceipt"),
      at,
    },
  },
};

export const REQUIRED_TYPED_RECORDS: ReadonlyMap<string, string> = new Map(
  // Unversioned formations keep their original encoding.
  Object.entries(payloads)
    .filter(([type, spec]) => type !== "agreement" && spec !== itemDeletion)
    .map(([type, spec]) => [type, classIri(spec)]),
);

function setTerm(node: RdfNode, predicate: string, value: Term): void {
  RequiredAs.object(node, predicate, value, TermFrom.itself);
}

class RecordPayloadNode extends CoreNode<LedgerEntry["record"]> {
  readonly modelName: string;

  constructor(term: string | Term, dataset: Store, modelName: string) {
    super(term, dataset);
    this.modelName = modelName;
  }

  override getField(name: string): unknown {
    const descriptor = this.spec.fields[name];
    if (descriptor?.term === REASON || (descriptor?.term === EXPLANATION && this.one(REASON))) {
      const iri = this.reasonIri;
      if (iri === undefined && descriptor.optional) return undefined;
      const { byCode, byIri } = reasonRegistry();
      const code = iri === undefined ? undefined : byIri.get(iri);
      if (code) return code;
      if (iri?.startsWith(LEGACY_REASON)) {
        const legacy = iri.slice(LEGACY_REASON.length);
        if (byCode.has(legacy)) return legacy;
      }
      throw new TypeError(`Unknown ${name}`);
    }
    if (this.spec.fields[name]?.term === SUBJECT && this.one(TRANSFER_SUBJECT_TEXT))
      return this.text(TRANSFER_SUBJECT_TEXT);
    const value = super.getField(name);
    const status =
      this.modelName === "store/representation-assessment" && representationStatuses.get(name);
    return status && value === status[1] ? status[0] : value;
  }

  override setField(name: string, value: unknown): void {
    const descriptor = this.spec.fields[name];
    const status =
      this.modelName === "store/representation-assessment" && representationStatuses.get(name);
    if (status && value === status[0]) {
      super.setField(name, status[1]);
    } else if (typeof value === "string" && descriptor?.term === REASON) {
      const iri = reasonRegistry().byCode.get(value);
      if (!iri) throw new TypeError(`Unknown ${name}`);
      this.setIri(REASON, iri);
    } else if (typeof value === "string" && descriptor?.term === EXPLANATION) {
      const iri = reasonRegistry().byCode.get(value);
      if (iri) this.setIri(REASON, iri);
      else super.setField(name, value);
    } else if (
      descriptor?.term === SUBJECT &&
      typeof value === "string" &&
      !isSafeAbsoluteIri(value)
    ) {
      this.setText(TRANSFER_SUBJECT_TEXT, value);
    } else if (descriptor?.term === APPROVAL_JWS && typeof value === "string") {
      super.setField(name, value);
      this.setText(APPROVAL_JWS_DIGEST, digestBytes(value));
    } else if (value !== undefined && descriptor?.kind === "open") {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new TypeError("Expected a named object");
      this.setValues(descriptor.term, value as JsonObject);
    } else if (value !== undefined && descriptor?.kind === "strings") {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
        throw new TypeError("Expected an ordered list of strings");
      if (
        (descriptor.term === CHECKS || descriptor.term === ORIGINAL_DIGESTS) &&
        value.some((item) => !DIGEST.test(item))
      )
        throw new TypeError("Expected gate check digests");
      this.setStrings(descriptor.term, value);
    } else if (value !== undefined && descriptor?.kind === "value") {
      this.setValue(descriptor.term, value as Json);
    } else if (descriptor?.kind === "time" && typeof value === "string") {
      const time = literal(value, namedNode(XSD + "dateTime"));
      // Validate the datatype while preserving the spelling committed by the seal.
      if (tryRead(() => readLiteral(time)) === undefined)
        throw new TypeError(`Invalid record timestamp at ${descriptor.term}`);
      setTerm(this, descriptor.term, time);
    } else {
      super.setField(name, value);
    }
  }

  get reasonIri(): string | undefined {
    return this.iri(REASON);
  }

  private setStrings(predicate: string, values: string[]): void {
    const node = NamedValuesNode.from(
      values,
      scopedId(this.id, predicate),
      this.dataset,
      STORE_LIMITS,
    );
    for (const entry of node.entries) entry.domainValue = literal(entry.domainValue.value);
    this.setNode(predicate, node);
  }

  private setValue(predicate: string, value: Json): void {
    setTerm(
      this,
      predicate,
      writeValue(value, scopedId(this.id, predicate), this.dataset, STORE_LIMITS),
    );
  }

  setValues(predicate: string, value: JsonObject): void {
    this.setNode(
      predicate,
      NamedValuesNode.from(value, scopedId(this.id, predicate), this.dataset, STORE_LIMITS),
    );
  }

  values(predicate: string): JsonObject {
    const term = this.one(predicate);
    if (!term) throw new TypeError("Missing record values");
    const value = readValue(term, this.dataset);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new TypeError("Expected a named object");
    return value;
  }

  writeOrder(source: LedgerEntry["record"], nativeOrder: LedgerEntry["record"]): void {
    const expected = Object.keys(nativeOrder);
    const actual = Object.keys(source);
    if (actual.some((key, position) => key !== expected[position]))
      this.setStrings(FIELD_ORDER, actual);
  }

  readOrdered(): LedgerEntry["record"] {
    const result = this.toObject();
    const order = this.one(FIELD_ORDER);
    if (!order) return result;
    const keys = Object.keys(result);
    const ordered = readValue(order, this.dataset);
    if (
      !Array.isArray(ordered) ||
      new Set(ordered).size !== keys.length ||
      ordered.length !== keys.length ||
      ordered.some((key) => typeof key !== "string" || !Object.hasOwn(result, key))
    )
      throw new TypeError("Invalid record field order");
    return Object.fromEntries(
      ordered.map((key) => [key, result[key as string]]),
    ) as LedgerEntry["record"];
  }
}

registerModel(
  "store/untyped",
  {
    type: UNTYPED,
    fields: { values: open("recordValues") },
  },
  class extends RecordPayloadNode {
    constructor(term: string | Term, dataset: Store) {
      super(term, dataset, "store/untyped");
    }
  },
);

for (const [type, spec] of Object.entries(payloads)) {
  const model = "store/" + type;
  registerModel(
    model,
    {
      type: classIri(spec),
      fields: { type: { kind: "constant", term: RECORD_TYPE, constant: type }, ...spec.fields },
    },
    class extends RecordPayloadNode {
      constructor(term: string | Term, dataset: Store) {
        super(term, dataset, model);
      }
    },
  );
}

class RecordHeaderNode extends RdfNode {
  get at(): string {
    const time = this.one(ENTRY_TIME);
    if (!time || time.termType !== "Literal" || time.datatype.value !== XSD + "dateTime")
      throw new TypeError("Expected the entry timestamp");
    readLiteral(time);
    return time.value;
  }
  set at(value: string) {
    setTerm(this, ENTRY_TIME, literal(value, namedNode(XSD + "dateTime")));
    // Validate without canonicalizing the timestamp spelling committed by the seal.
    void this.at;
  }
  get seal(): Pick<LedgerRangeEntry, "sealVersion" | "statement"> {
    const version = this.text(ENTRY_SEAL_VERSION, XSD + "integer");
    const statement = this.text(ENTRY_STATEMENT);
    if (version === undefined && statement === undefined) return {};
    if (version !== "2" || statement === undefined || !DIGEST.test(statement))
      throw new TypeError("Invalid V2 record seal");
    return { sealVersion: 2, statement };
  }

  set seal({ sealVersion, statement }: Pick<LedgerRangeEntry, "sealVersion" | "statement">) {
    if (sealVersion === undefined && statement === undefined) return;
    if (sealVersion !== 2 || statement === undefined || !DIGEST.test(statement))
      throw new TypeError("Invalid V2 record seal");
    setTerm(this, ENTRY_SEAL_VERSION, literal("2", namedNode(XSD + "integer")));
    this.setText(ENTRY_STATEMENT, statement);
  }

  get payload(): string | undefined {
    return this.iri(RECORD);
  }
  get recordType(): string | undefined {
    return this.text(RECORD_TYPE);
  }
  set recordType(value: string) {
    // The native discriminator is part of the seal and must bypass text sanitization.
    setTerm(this, RECORD_TYPE, literal(value));
  }
}

export function recordGraphIri(hash: string): string {
  if (!DIGEST.test(hash)) throw new TypeError("Invalid entry hash");
  return "urn:awp:record:" + hash.slice("sha-256:".length);
}

function header(entry: LedgerRangeEntry, dataset: Store): RecordHeaderNode {
  const node = new RecordHeaderNode(recordGraphIri(entry.hash), dataset);
  const entity = entry.record === null ? entities.WithheldRecordEntry : entities.RecordEntry;
  const wrapper = new entity.Wrapper(node.id, dataset, DataFactory);
  wrapper.types.add(entity.typeIri);
  if (!Number.isSafeInteger(entry.seq) || entry.seq < 1)
    throw new TypeError("Invalid entry sequence");
  wrapper.sequence = entry.seq;
  wrapper.previousEntryHash = entry.prev;
  if (entry.prev !== GENESIS_HASH) wrapper.previousEntry = recordGraphIri(entry.prev);
  wrapper.entryHash = entry.hash;
  if (entry.recordDigest !== undefined) {
    if (!DIGEST.test(entry.recordDigest)) throw new TypeError("Invalid record digest");
    wrapper.recordDigest = entry.recordDigest;
  }
  node.at = entry.at;
  node.seal = entry;
  return node;
}

function recordPayload(
  record: LedgerEntry["record"],
  id: string,
  legacyUntyped: boolean,
): RecordPayloadNode {
  assertJsonBounds(record, STORE_LIMITS);
  if (typeof record.type !== "string") throw new TypeError("Expected a record type");
  const typed =
    record.type === "agreement" && record.commitmentsVersion === "0.2"
      ? classIri(payloads.agreement!)
      : payloads[record.type] === itemDeletion && record.itemDigests
        ? classIri(itemDeletion)
        : REQUIRED_TYPED_RECORDS.get(record.type);
  if (!legacyUntyped && typed) {
    const node = new RecordPayloadNode(id, new IndexedStore(), "store/" + record.type);
    try {
      node.types.add(typed);
      node.writeObject(record);
      const decoded = node.toObject();
      if (digestOf(decoded) === digestOf(record)) {
        node.writeOrder(record, decoded);
        return node;
      }
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
  }
  const node = new RecordPayloadNode(id, new IndexedStore(), "store/untyped");
  node.types.add(UNTYPED);
  node.setField("values", record);
  return node;
}

function namedEntry(dataset: Store, name: string): IndexedStore {
  const graph = namedNode(name);
  return new IndexedStore(
    [...dataset].map(({ subject, predicate, object }) =>
      DataFactory.quad(subject, predicate, object, graph),
    ),
  );
}

function encodeRecordEntry(entry: LedgerEntry, legacyUntyped: boolean): IndexedStore {
  const dataset = new IndexedStore();
  const root = header(entry, dataset);
  const wrapper = new entities.RecordEntry.Wrapper(root.id, dataset, DataFactory);
  const payload = recordPayload(entry.record, scopedId(root.id, "record"), legacyUntyped);
  root.recordType = entry.record.type;
  for (const quad of payload.dataset) dataset.addQuad(quad);
  wrapper.record = payload.id;
  return namedEntry(dataset, root.id);
}

export function recordEntryDataset(entry: LedgerEntry): IndexedStore {
  return encodeRecordEntry(entry, false);
}

export function rangeEntryDataset(entry: LedgerRangeEntry): IndexedStore {
  if (entry.record !== null) return recordEntryDataset(entry);
  const dataset = new IndexedStore();
  const root = header(entry, dataset);
  return namedEntry(dataset, root.id);
}

/** Decode one complete named graph. Compare against the encoder to reject ignored facts,
 * wrong datatypes, unexpected nodes, and noncanonical list or link structure.
 * Seal verification remains the caller's responsibility.
 */
export function recordEntryFrom(dataset: Store, graph: string): LedgerRangeEntry {
  const selected = new IndexedStore(dataset.getQuads(null, null, null, graph));
  // Wrapper type sets operate in the default graph. Read only the selected entry.
  const local = new IndexedStore(
    [...selected].map(({ subject, predicate, object }) =>
      DataFactory.quad(subject, predicate, object),
    ),
  );
  const root = new RecordHeaderNode(graph, local);
  const withheld = root.types.has(entities.WithheldRecordEntry.typeIri);
  const entity = withheld ? entities.WithheldRecordEntry : entities.RecordEntry;
  const wrapper = new entity.Wrapper(graph, local, DataFactory);
  const { sequence, previousEntryHash, entryHash, recordDigest } = wrapper;
  if (
    sequence === undefined ||
    previousEntryHash === undefined ||
    entryHash === undefined ||
    recordGraphIri(entryHash) !== graph
  )
    throw new TypeError("Malformed record entry header");
  let record: LedgerRangeEntry["record"] = null;
  let legacyUntyped = false;
  let legacyReason: { payload: string; term: string; canonical: string } | undefined;
  if (!withheld) {
    const { recordType, payload: id } = root;
    if (recordType === undefined || id === undefined || id !== scopedId(graph, "record"))
      throw new TypeError("Missing record payload");
    const type = new RdfNode(id, local).types.has(UNTYPED) ? "untyped" : recordType;
    const payload = new RecordPayloadNode(id, local, "store/" + type);
    record =
      type === "untyped"
        ? (payload.values(VALUES) as LedgerEntry["record"])
        : payload.readOrdered();
    if (record.type !== recordType) throw new TypeError("Record type mismatch");
    // Older segments used the generic encoding when these optional fields were unknown.
    legacyUntyped =
      type === "untyped" &&
      (Object.hasOwn(formerlyUntypedPayloads, recordType) ||
        recordType === "approval-consumed" ||
        (recordType === "agreement" && record.commitmentsVersion === "0.2") ||
        ((recordType === "gate-check" || recordType === "gate-decision") &&
          Object.hasOwn(record, "conversation")) ||
        (recordType === "approval" && Object.hasOwn(record, "late")));
    if (type !== "untyped" && typeof record.reason === "string") {
      const canonical = reasonRegistry().byCode.get(record.reason);
      const term = LEGACY_REASON + record.reason;
      if (canonical && canonical !== term && payload.reasonIri === term)
        legacyReason = { payload: id, term, canonical };
    }
  }
  const entry = {
    seq: sequence,
    at: root.at,
    prev: previousEntryHash,
    hash: entryHash,
    record,
    ...root.seal,
    ...(recordDigest === undefined ? {} : { recordDigest }),
  } as LedgerRangeEntry;
  const canonical = legacyUntyped
    ? encodeRecordEntry(entry as LedgerEntry, true)
    : rangeEntryDataset(entry);
  if (
    selected.size !== canonical.size ||
    [...canonical].some((quad) => {
      if (
        legacyReason &&
        quad.subject.value === legacyReason.payload &&
        quad.predicate.value === REASON &&
        quad.object.value === legacyReason.canonical
      )
        return (
          selected.countQuads(quad.subject, quad.predicate, legacyReason.term, quad.graph) !== 1
        );
      return !selected.has(quad);
    })
  )
    throw new TypeError("Malformed record entry graph");
  return entry;
}
