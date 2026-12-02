// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/** Solid request sending (requestAccess), inbox and forward-only, conditional WAC/CSS ACP approval pipeline. */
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
export type {
  AccessRequestErrorCode,
  RequestAccessOptions,
  RequestAccessResult,
} from "./request-access.js";
export { AccessRequestError, MAX_REQUEST_TEXT, requestAccess } from "./request-access.js";
export type { UnreadableDenial } from "./unreadable.js";
export { denyUnreadable } from "./unreadable.js";
export { ACCM, ACL, DCT, DPV, FOAF, LDP, ODRL, PIM, PROV, RDF, RDFS, SOLID, XSD } from "./vocab.js";
