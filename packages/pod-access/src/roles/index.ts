// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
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
export type { RemoveCopiedGrantsOptions, RemoveCopiedGrantsResult } from "./copies.js";
export { removeCopiedGrants } from "./copies.js";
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
} from "./types.js";
