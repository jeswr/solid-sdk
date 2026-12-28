// AUTHORED-BY Codex GPT-6.1-Sol

export { dpvPurposeLabel } from "@/shell/lib/dpv-labels";
export { aggregateHoldings, classifyAgent, modeLabel, roleLabel } from "./aggregate";
export { type ClientMetadata, isClientIdDocument, resolveClientName } from "./client";
export { endsGroupSharing, isGroupsFolderGrant, splitGroupsFolder } from "./groups-folder";
export {
  CLOSE_PROFILE,
  holdsProfile,
  isProfileLine,
  isProfileRead,
  keepProfileReadable,
  makeProfileReadable,
  PROFILE_STAYS_PUBLIC,
  ProfileNotKeptError,
  profileLines,
  profileReadable,
} from "./public-profile";
export { readGrantRecords } from "./records";
export {
  AclConflictError,
  applyRevoke,
  LockoutError,
  PartialRevokeError,
  planRevoke,
  RestoreConflictError,
  type RestoreDelta,
  type RevokeChange,
  type RevokePlan,
  removalUnsupported,
  UncheckedAccessError,
} from "./revoke";
export { roleForModes } from "./roles";
export type {
  AgentKind,
  AgentRow,
  GrantRecord,
  GrantRecordIndex,
  ModeId,
  PermissionLine,
  PermissionResource,
  PermissionsSnapshot,
  RoleId,
  WalkedAccess,
} from "./types";
export { UnsupportedAccessError } from "./vocab";
export { type LoadPermissionsOptions, loadPermissions } from "./walk";
