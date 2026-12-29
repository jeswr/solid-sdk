// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** Solid/LWS sharing, WAC/ACP translation and bounded access proofs. */
export { isWithinPodRoot } from "@jeswr/guarded-fetch";
export type { SignedInAbove } from "./above.js";
export { createAccessClient } from "./access.js";
export {
  type DetectedAccessControl,
  detectAccessControl,
  isOwnerOnlyConflictError,
  type OwnerOnlyConflict,
  type UndecidedReason,
} from "./access-detect.js";
export { listedResources } from "./listed-resources.js";
export {
  type AudienceResult,
  checkAudienceWithin,
  checkOwnerOnly,
  checkOwnerOnlyAuto,
  checkPresetAccess,
  createOwnerOnlySweep,
  type OwnerOnlyAutoResult,
  type OwnerOnlyOptions,
  type OwnerOnlyReason,
  type OwnerOnlyResult,
  type OwnerOnlySweep,
} from "./owner-only.js";
export {
  assertNotWider,
  effectiveMembers,
  effectivePolicy,
  emptyPolicy,
  ownerPolicy,
  type ProofContext,
  policiesEqual,
  scopePolicy,
  subjectKey,
  unionPolicies,
} from "./policy.js";
export {
  createOwnerOnlyDestinationChecks,
  createOwnerOnlyDestinationVerifier,
  type MutationGuard,
} from "./private-destination.js";
export {
  ACL,
  ACP,
  FOAF,
  modeIri,
  modes,
  parent,
  RDF,
  readModes,
  safeIri,
  serialize,
} from "./rdf.js";
export { type AcpDialect, isPolicyTooComplex, readAcp, writeAcp } from "./systems/acp.js";
export { readWac, writeWac } from "./systems/wac.js";
export {
  optionDescriptions,
  reportItem,
  type TranslationContext,
  translatePolicy,
} from "./translation.js";
export type {
  AccessClient,
  AccessClientOptions,
  AccessClientWithListings,
  AccessDocument,
  AccessGrant,
  AccessMode,
  AccessRequest,
  AccessRequestListing,
  AccessSystem,
  Denial,
  EffectivePolicy,
  Grant,
  LwsReadEvidence,
  LwsReadIssue,
  Mode,
  OptionId,
  PodImplementation,
  ReportItem,
  ReportKind,
  ReportOption,
  Resolutions,
  RevocationKey,
  Subject,
} from "./types.js";
export { createWacView, type WacViewOptions, wacViewRefusal } from "./wac-view.js";
