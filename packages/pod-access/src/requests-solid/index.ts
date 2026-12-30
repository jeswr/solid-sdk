// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/** Solid request sending (request), inbox and forward-only, conditional WAC/CSS ACP approval pipeline. */
export { accessModel, roleFor, UnsupportedAccessModelError } from "./acl.js";
export type {
  Companion,
  DecideOptions,
  DecisionPreview,
  DecisionResult,
  DecisionTarget,
  DenialResult,
  RecordedChoices,
  RequestDecision,
} from "./approval.js";
export {
  decide,
  deny,
  deriveGrantId,
  PROJECTION_VERSION,
  previewDecision,
  recordsRefused,
} from "./approval.js";
export type {
  ApprovalAudit,
  ApprovalAuditFinding,
  ApprovalAuditReason,
  ApprovalAuditTarget,
} from "./audit.js";
export { auditClassApprovals, MAX_AUDIT_RECORDS } from "./audit.js";
export { accmAliases, accmTerm, canonicalizeAccmDataset } from "./canonical-vocab.js";
export {
  ApprovalRevokedError,
  DecisionPreviewConflictError,
  MixedRequestError,
  RequestControlDocumentError,
  RequestTargetMissingError,
} from "./errors.js";
// AUTHORED-BY GPT-6.3 Astra
export type { PolicyEvidence, PolicyEvidenceOptions, StorageOwner } from "./evidence.js";
export { readPolicyEvidence, verifyStorageOwner } from "./evidence.js";
export {
  MAX_MEMBERS,
  MAX_NOTIFICATION_BYTES,
  publicHttpsUrl,
  publicTransport,
  RequestConflictError,
  requireStrongEtag,
} from "./http.js";
export type {
  AccessRequestEntry,
  ListRequestsOptions,
  RequestMode,
  RequestStatus,
} from "./inbox.js";
export { listRequests, requestsInbox } from "./listing.js";
export type { ReceiptGrantSnapshot, ReceiptOptions } from "./receipts.js";
export { MAX_RECEIPT_RECORDS, MAX_RECORD_READS, readGrantsWithReceipts } from "./receipts.js";
export type {
  AccessRequestErrorCode,
  RequestOptions,
  RequestResult,
  SolidAccessRequest,
} from "./request.js";
export {
  AccessRequestError,
  MAX_PURPOSE_LENGTH,
  MAX_REQUEST_TARGETS,
  MAX_REQUEST_TEXT,
  request,
  requestTurtle,
} from "./request.js";
export { isMixedRequest, requestedResources } from "./resources.js";
export type { UnreadableDenial } from "./unreadable.js";
export { denyUnreadable } from "./unreadable.js";
export { ACCM, ACL, DCT, DPV, FOAF, LDP, ODRL, PIM, PROV, RDF, RDFS, SOLID, XSD } from "./vocab.js";
