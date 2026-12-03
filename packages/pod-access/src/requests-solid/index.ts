// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
/** Solid request inbox and forward-only, conditional WAC/CSS ACP approval pipeline. */
export { accessModel, roleFor, UnsupportedAccessModelError } from "./acl.js";
export type {
  DecideOptions,
  DecisionPreview,
  DecisionResult,
  DecisionTarget,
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
export { listRequests } from "./inbox.js";
export type { RequestOptions, SolidAccessRequest } from "./request.js";
export { MAX_REQUEST_PURPOSE_LENGTH, MAX_REQUEST_TYPES, request } from "./request.js";
export { ACCM, ACL, DCT, DPV, FOAF, LDP, ODRL, PIM, PROV, RDF, RDFS, SOLID, XSD } from "./vocab.js";
