// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/** Solid request sending (request, requestAccess), inbox and forward-only, conditional WAC/CSS ACP approval pipeline. */
export { accessModel, roleFor, UnsupportedAccessModelError } from "./acl.js";
export type {
  DecideOptions,
  DecisionPreview,
  DecisionResult,
  DecisionTarget,
  RecordedChoices,
  RequestDecision,
} from "./approval.js";
export { decide, deriveGrantId, previewDecision } from "./approval.js";
export { accmAliases, accmTerm, canonicalizeAccmDataset } from "./canonical-vocab.js";
export { ApprovalRevokedError, DecisionPreviewConflictError } from "./errors.js";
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
export { listRequests } from "./listing.js";
export type { ReceiptGrantSnapshot, ReceiptOptions } from "./receipts.js";
export { MAX_RECEIPT_RECORDS, MAX_RECORD_READS, readGrantsWithReceipts } from "./receipts.js";
export type { RequestOptions, RequestResult, SolidAccessRequest } from "./request.js";
export {
  MAX_PURPOSE_LENGTH,
  MAX_REQUEST_TARGETS,
  request,
  requestTurtle,
} from "./request.js";
export type {
  AccessRequestErrorCode,
  RequestAccessOptions,
  RequestAccessResult,
} from "./request-access.js";
export { AccessRequestError, MAX_REQUEST_TEXT, requestAccess } from "./request-access.js";
export type { UnreadableDenial } from "./unreadable.js";
export { denyUnreadable } from "./unreadable.js";
export { ACCM, ACL, DCT, DPV, FOAF, LDP, ODRL, PIM, PROV, RDF, RDFS, SOLID, XSD } from "./vocab.js";
