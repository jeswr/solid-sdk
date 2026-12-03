// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
/** Role mapping and conditional Solid sharing; the offline root API remains independent. */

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
  LwsApprovalError,
  LwsApprovedGrant,
  LwsDecideOptions,
  LwsDecision,
  LwsDecisionResult,
} from "./decide.js";
export { decide } from "./decide.js";
export { isRoleError } from "./errors.js";
export { modesToRole, rolesToModes } from "./mapping.js";
export type {
  MovePreservingAccessError,
  MovePreservingAccessOptions,
  MovePreservingAccessResult,
} from "./move.js";
export { movePreservingAccess } from "./move.js";
export type { PrivateAccessSession, PrivateContainerOptions } from "./private-access.js";
export { ensurePrivateContainerAccess, verifyPrivateDemoAccess } from "./private-access.js";
export { isSealed, sealAccess, sealDataset, unsealAccess } from "./seal.js";
export { isGrantableTarget } from "./targets.js";
export type {
  AccessModesSnapshot,
  AgentRef,
  GrantMutationOptions,
  GrantSnapshot,
  LwsRolesOptions,
  LwsSetGrantsOptions,
  OdrlRoleContext,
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
