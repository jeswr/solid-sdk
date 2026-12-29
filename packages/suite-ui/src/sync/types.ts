// AUTHORED-BY Codex GPT-6.1-Sol
export type CapabilityKey =
  | "realtimeCollab"
  | "liveUpdates"
  | "serverSearch"
  | "accessRequests"
  | "versioning"
  | "trash"
  | "publicLinks"
  | "grantExpiry"
  | "grantPurpose"
  | "authenticatedAgentGrants"
  | "move"
  | "notifyAgents"
  | "selfRegistration";
export type Capabilities = Partial<Record<CapabilityKey, boolean>>;
export interface OutboxItem {
  id: string;
  label: string;
  where: string;
  queuedAt: Date;
  state: "pending" | "failed";
  /** Why it failed or, while it is still pending, why the last try did not work. */
  error?: string;
  /**
   * The app that queued it replays it itself (not the shell outbox): the sheet's Retry all does
   * nothing for it, so it shows only when another waiting item can be retried.
   */
  appQueued?: boolean;
}
export interface SyncConflict {
  id: string;
  name: string;
  where: string;
  summary: string;
  changedAt: Date;
}
/**
 * A saved record the outbox can neither show nor send, because its stored details are
 * unreadable (solid-offline's quarantined records). Nothing about its content is known, so it
 * carries only an ID and whether it was a conflict, which still holds its file until discarded.
 */
export interface UnreadableRecord {
  id: string;
  conflict: boolean;
}
export interface SyncSnapshot {
  online: boolean;
  reconnecting: boolean;
  pending: readonly OutboxItem[];
  conflicts: readonly SyncConflict[];
  /** Records that can only be discarded; absent means none. */
  unreadable?: readonly UnreadableRecord[];
  lastSyncedAt?: Date;
}
export type SyncStatusKind = "hidden" | "offline" | "reconnecting" | "waiting" | "conflict";
