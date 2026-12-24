// AUTHORED-BY Codex GPT-6.3-Astra
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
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
/** All HTTP uses the caller's guarded, authenticated fetch. */
export interface RolesOptions extends RoleContext {
  fetch: typeof globalThis.fetch;
  kind?: ResourceKind;
  /** Bounds ancestor discovery. Defaults to the resource's origin root. */
  root?: string;
}
/**
 * `notify: true` announces new or changed WebID roles (setGrants, addGrant), direct role
 * removals (removeGrant) and changes per folder scope (setScopedGrants). Delivery through the
 * required notifier follows all writes, for applied URLs only. `message` becomes the content.
 */
export interface GrantMutationOptions extends RolesOptions {
  webId: string;
  /**
   * `addGrant` only, for access the owner gives here on purpose: when a WAC agent already holds the
   * role only through rules copied from a shared folder, also write a direct rule, so that the
   * access stays when the folder's sharing ends. Without it such a call changes nothing. Leave it
   * out for access that follows something else and is taken back with it.
   */
  ownRule?: boolean;
  notify?: boolean;
  message?: string;
  /**
   * The SDK-APP-07 notifier (`createNotify` from `./notify`), required with `notify: true`
   * (TypeError before any I/O otherwise). No default is built from `fetch`, which may carry the
   * session's credentials to the origins recipients' profiles name.
   */
  notifier?: Notify;
}
/** One share announcement and its delivery outcome; delivery failures never throw. */
export interface ShareDelivery {
  url: string;
  agent: string;
  /** The granted role, or the former direct role for a removal. */
  role: Role;
  /** Present on removeGrant and setScopedGrants. "inherited" means a direct role was
   * removed but the same WebID still has inherited permissions in that scope. */
  outcome?: "granted" | "changed" | "removed" | "inherited";
  /** Former direct role when an existing scoped grant changes to another role. */
  previousRole?: Role;
  scope?: "resource" | "folder-and-contents" | "folder" | "contents";
  /** The remaining inherited role, when those permissions express a role. */
  inheritedRole?: Role;
  /** The WebID still has inherited access to the separate comments container. */
  inheritedComments?: true;
  result: NotifyResult;
}
/** Optional read-modify-write baseline; a version map must cover every selected URL. */
export interface SetGrantsOptions extends GrantMutationOptions {
  expected?: GrantSnapshot | Readonly<Record<string, GrantSnapshot["version"]>>;
  /**
   * Replace/create own access, including empty ACP selections, without copying WAC defaults.
   * Also removes inert residue (WAC rules with no principal or no `acl:Authorization` type, ACP
   * policies that match nobody). It seals the selected URL only: in a `commentsContainer` it
   * removes the Append of each commenter the selection drops (erasing a rule left with no
   * principal) and keeps every principal that holds no commenter role on the selected URL.
   */
  ownOnly?: boolean;
  /**
   * Also write the caller's securing mark (`pa:securingBy`, see `isSecuring`) into each own access
   * document this call writes, in the same conditional write; `sealAccess` removes it. A document
   * that would otherwise be unchanged is written to add the mark.
   */
  securing?: boolean;
}
/** A batch is not atomic. A failed URL may have earlier successful auxiliary writes. */
export interface SetGrantsResult {
  applied: string[];
  failed: { url: string; error: unknown }[];
  notification: {
    requested: boolean;
    message?: string;
    /** True only when at least one announcement was sent and every one was delivered. */
    delivered: boolean;
    /** Present when requested, one entry per announced (agent, resource, scope). */
    deliveries?: ShareDelivery[];
  };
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
    | "partial-approval";
  url: string;
  feature: "accessControl";
}
