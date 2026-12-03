// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import type { StorageClient } from "@jeswr/storage-client";
import type { Notify, NotifyResult } from "../notify.js";
import type { Mode, PodImplementation } from "../types.js";

/** Application roles, ordered by the permissions they require. */
export type Role = "viewer" | "commenter" | "editor" | "manager";
/** Resource semantics determine whether editing requires Write or Append. */
export type ResourceKind = "resource" | "folder" | "document" | "chatroom";
/** Protocol-neutral identity; app identities map to ACP client matchers. */
export type AgentRef =
  | { type: "webid"; id: string }
  | { type: "public" }
  | { type: "authenticated" }
  | { type: "group"; id: string }
  | { type: "app"; id: string };
/** Effective role and contributing access document. Inherited rows are read-only. */
export interface RoleGrant {
  agent: AgentRef;
  role: Role;
  expiresAt?: Date;
  purpose?: string;
  inherited: boolean;
  source: string;
}
declare const grantVersion: unique symbol;
/** Opaque JSON-serialisable read token. Preserve it verbatim; do not construct or parse it. */
export interface GrantSnapshot {
  readonly url: string;
  grants: RoleGrant[];
  readonly version: string & { readonly [grantVersion]: true };
  /** Solid `receipts` only: grant records were left unread, so annotations may be missing. */
  readonly receiptsTruncated?: true;
}
/** One principal's raw, unprojected modes. */
export interface PrincipalModes {
  agent: AgentRef;
  modes: Mode[];
}
/** Raw per-principal modes on a resource and, for a container, on what its members inherit. */
export interface AccessModesSnapshot {
  readonly url: string;
  resource: PrincipalModes[];
  members: PrincipalModes[];
  /**
   * WAC: the resource whose own access document applies, `url` itself or the nearest ancestor it
   * inherits from; null when no document applies. ACP: `url`, whose own control resource applies
   * (with member controls collected from its ancestors).
   */
  readonly governedBy: string | null;
  readonly version: GrantSnapshot["version"];
}
/**
 * A folder's roles per scope: on the folder itself and on its contents (members). `version` is
 * the same opaque read token as `GrantSnapshot.version`.
 */
export interface ScopedGrantSnapshot {
  readonly url: string;
  folder: RoleGrant[];
  contents: RoleGrant[];
  readonly version: GrantSnapshot["version"];
}
/** The full desired role set for each scope of one folder. */
export interface ScopedGrantSelection {
  folder: RoleGrant[];
  contents: RoleGrant[];
}
/** Separate permission targets: resource body, comments container, and own ACR. */
export interface RoleModes {
  resource: readonly Mode[];
  comments: readonly Mode[];
  acr: readonly Mode[];
}
/** Mapping context; WAC is the default. */
export interface RoleContext {
  /**
   * The access model. For role mapping it selects the dialect (WAC by default). Given to a
   * function that reads or writes access documents, it pins the model: a resource whose detected
   * model differs is refused with an `unsupported` RoleError before anything is written.
   * Leave it unset to work with whichever model the resource uses.
   */
  model?: "wac" | "acp";
  commentsContainer?: string;
  /** Trusted dialect, default CSS: resource Control; ESS: own-ACR Read+Write; NSS: WAC defaultForNew. */
  implementation?: PodImplementation;
}
/**
 * Mapping context for LWS ODRL grants (`accessControl.detail.model === "odrl-grants"`): Read,
 * Write (LWS modify) and Append (LWS create) only. Manager is `unsupported`, as LWS grants
 * cannot express Control.
 */
export interface OdrlRoleContext {
  model: "odrl-grants";
  commentsContainer?: string;
}
/** All HTTP uses the caller's guarded, authenticated fetch. */
export interface RolesOptions extends RoleContext {
  fetch: typeof globalThis.fetch;
  kind?: ResourceKind;
  /** Bounds ancestor discovery. Defaults to the resource's origin root. */
  root?: string;
  /**
   * Read-only: annotate direct WebID rows with `purpose` and `expiresAt` from the owner's
   * consent receipts under `<storage>settings/access-records/` (written by `./requests-solid`
   * `decide`, looked up through `accm:grantRef`), when the consented actions map to the row's
   * current role. WAC and ACP never enforce that expiry.
   * Unreadable or mismatched records leave rows unannotated. Remove both fields before passing
   * rows to `setGrants`, which still refuses them on Solid.
   */
  receipts?: {
    storage: string;
    /**
     * Called when grant records were left unread (more than 200 live or 1,000 listed records),
     * so some rows may lack an annotation they would otherwise show. `readGrants` also sets
     * `receiptsTruncated` on its snapshot.
     */
    onTruncated?: () => void;
  };
}
/**
 * With `notify`, `setGrants` and `addGrant` announce each new or changed role to its WebID
 * agent through `./notify` once that resource's access was written. Delivery never changes
 * access and never fails the batch: every attempt is reported in `notification.deliveries`.
 */
export interface GrantMutationOptions extends RolesOptions {
  webId: string;
  notify?: boolean;
  /** Sent as the announcement's `as:content`. */
  message?: string;
  /**
   * The session's notifier (`createNotify` from `./notify`), created for `webId`. Defaults to
   * `createNotify({ webId, fetch })`; pass one to supply `pinningFetch`, `recipientProtocol` or
   * development options.
   */
  notifier?: Notify;
}
/** Optional read-modify-write baseline; a version map must cover every selected URL. */
export interface SetGrantsOptions extends GrantMutationOptions {
  expected?: GrantSnapshot | Readonly<Record<string, GrantSnapshot["version"]>>;
  /** Replace/create own access, including empty ACP selections, without copying WAC defaults. */
  ownOnly?: boolean;
}
/** A batch is not atomic. A failed URL may have earlier successful auxiliary writes. */
export interface SetGrantsResult {
  applied: string[];
  failed: { url: string; error: unknown }[];
  notification: {
    requested: boolean;
    message?: string;
    /** True when at least one announcement was sent and every attempt was delivered. */
    delivered: boolean;
    /**
     * Every announcement attempt. This package always sets it; it is optional only so results
     * built by callers (test doubles written before delivery existed) keep type-checking.
     */
    deliveries?: ShareDelivery[];
  };
}
/** One share announcement attempt. `unavailable` means no notifier or sender WebID was given. */
export interface ShareDelivery {
  url: string;
  agent: string;
  role: Role;
  delivered: boolean;
  inbox: string | null;
  reason?: NonNullable<NotifyResult["reason"]> | "unavailable";
}
/**
 * Role operations over an LWS storage whose access control is `odrl-grants`. Grants are read
 * and written through the storage's advertised AccessGrantService (`share`/`revoke`).
 */
export interface LwsRolesOptions {
  storage: StorageClient;
  /** Canonical storage identifier (`description.id`); it can differ from `storage.root`. */
  storageId: string;
  kind?: ResourceKind;
  commentsContainer?: string;
}
/** LWS full-set options. `webId` and `notifier` are needed only to deliver announcements. */
export interface LwsSetGrantsOptions extends LwsRolesOptions {
  webId?: string;
  notify?: boolean;
  message?: string;
  notifier?: Notify;
  expected?: GrantSnapshot | Readonly<Record<string, GrantSnapshot["version"]>>;
}
/** Typed refusals without an exported mutable error prototype. */
export interface RoleError extends Error {
  code:
    | "comments-container-required"
    | "unsupported"
    | "invalid-response"
    | "scope"
    | "conflict"
    | "precondition-required"
    | "owner-lockout"
    | "partial-scope"
    | "inherited-grant"
    | "approval-failed";
  url: string;
  feature: "accessControl";
}
