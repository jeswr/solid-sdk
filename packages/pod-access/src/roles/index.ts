// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
/** Role mapping and conditional Solid sharing; the offline root API remains independent. */

export type { LwsReadEvidence, LwsReadIssue } from "../types.js";
export {
  addGrant,
  grantsWithRoles,
  readAccessModes,
  readGrants,
  readScopedGrants,
  removeGrant,
  setGrants,
  setScopedGrants,
} from "./client.js";
export type {
  RemoveCopiedGrantsCursor,
  RemoveCopiedGrantsOptions,
  RemoveCopiedGrantsResult,
} from "./copies.js";
export { removeCopiedGrants } from "./copies.js";
export type {
  LwsDecideOptions,
  LwsDecision,
  LwsDecisionGrant,
  LwsDecisionResult,
  LwsRequestEntry,
  LwsRequestedTarget,
  LwsRequestListing,
} from "./decide.js";
export {
  decideLwsRequest,
  dismissLwsRequest,
  listLwsRequests,
  MAX_LWS_REQUESTS,
  readLwsRequest,
} from "./decide.js";
export { isRoleError } from "./errors.js";
export type {
  LwsGrantSnapshot,
  LwsKeptGrant,
  LwsRolesOptions,
  LwsSetGrantsOptions,
  LwsSetGrantsResult,
} from "./lws.js";
export { readLwsGrants, setLwsGrants } from "./lws.js";
export { modesToRole, rolesToModes } from "./mapping.js";
export type {
  MovePreservingAccessError,
  MovePreservingAccessOptions,
  MovePreservingAccessResult,
} from "./move.js";
export { movePreservingAccess } from "./move.js";
export type { PrivateAccessSession, PrivateContainerOptions } from "./private-access.js";
export { ensurePrivateContainerAccess, verifyPrivateDemoAccess } from "./private-access.js";
export { MATERIALIZED_FROM } from "./rdf.js";
export { isSealed, isSecuring, sealAccess, sealDataset, unsealAccess } from "./seal.js";
export { isGrantableTarget } from "./targets.js";
export type {
  AccessModesSnapshot,
  AgentRef,
  GrantMutationOptions,
  GrantSnapshot,
  PrincipalModes,
  ResourceKind,
  Role,
  RoleContext,
  RoleError,
  RoleGrant,
  RoleModes,
  RolesOptions,
  ScopedGrantSelection,
  ScopedGrantSnapshot,
  SetGrantsOptions,
  SetGrantsResult,
  ShareDelivery,
} from "./types.js";
