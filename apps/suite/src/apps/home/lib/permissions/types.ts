// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type {
  AccessSystem,
  EffectivePolicy,
  Mode,
  PodImplementation,
  Subject,
} from "@jeswr/pod-access";
import type { DatasetCore } from "@rdfjs/types";
import type { Classification } from "../model/domains";

export type AgentKind = "person" | "group" | "app" | "public" | "authenticated";
export type RoleId = "viewer" | "commenter" | "editor" | "manager";
export type ModeId = Mode;
export interface PermissionResource {
  url: string;
  /** What it calls itself, such as a document's title. */
  name?: string;
  isContainer: boolean;
  modes: ModeId[];
  inherited: boolean;
  inheritedFrom?: string;
  source: string;
  node: string;
  /** Retained for safe writes, including origin-constrained WAC clauses. */
  subject?: Subject;
  /** Original policy conjunction retained for display and precise revocation. */
  clause?: Subject[];
  /** Canonical principal expression and modes for matching parser-local WAC nodes. */
  signature?: string;
  /** Original authorization graph, including metadata, for exact WAC matching. */
  authorization?: string;
  /** `lws`: an LWS grant record (`node` and `source` are the record's URL). */
  system?: AccessSystem | "lws";
  /** Trusted discovery dialect retained for WAC revoke revalidation. */
  implementation?: PodImplementation;
  scope?: "resource" | "members";
  /** The folder this access was copied from, when that folder no longer gives it. */
  leftOver?: string;
}
export interface PermissionLine {
  key: string;
  dataType: { id: string; label: string } | undefined;
  domainId: string;
  resources: PermissionResource[];
  role: RoleId;
  modes: ModeId[];
  expiresAt?: string;
  purpose?: { iri?: string; label: string };
  /** Conjunctive policy metadata; unknown condition enforcement never hides exposure. */
  conditions?: Subject[];
  conditionEnforcement?: "ignored" | "unknown";
  /** Labels separate grants on a folder's own resource and member scopes. */
  folderScope?: "resource" | "members";
  inherited: boolean;
  /** The one thing all of `resources` belong to, when several places hold it (`joined.ts`). */
  item?: PermissionItem;
}
/**
 * A document with its folder of edits, pictures and comments; `parts`, that folder without the
 * document; a chat room; a form with its answers; a website; an album with its photos; or a photo.
 */
export interface PermissionItem {
  kind: "document" | "parts" | "room" | "form" | "site" | "album" | "photo";
  /** The document's, the room's or the item's address. */
  url: string;
  name?: string;
  /** Follows the room's member list, so it is taken away in Chat. */
  inChat?: true;
  /** The check stopped early or couldn't read part of it, so this access may include more than was found. */
  unsure?: true;
}
export interface AgentRow {
  members?: string[];
  key: string;
  kind: AgentKind;
  id: string;
  name?: string;
  since?: string;
  lastChanged?: string;
  lines: PermissionLine[];
}
export interface PermissionsSnapshot {
  rows: AgentRow[];
  failures: { url: string; reason: "forbidden" | "not-found" | "unreadable" | "unsupported" }[];
  warnings?: { url: string; reason: "condition-enforcement-unknown"; conditions: Subject[] }[];
  truncated: boolean;
  /** Folders and files the check did not reach, when `truncated`. */
  unchecked?: string[];
  /** The access records folder isn't proven owner-only, so its records were not used. */
  recordsUntrusted?: boolean;
  /** The server lets everyone read what is in the pod, whatever its own rules say. */
  openToAll?: boolean;
  summary: {
    apps: number;
    people: number;
    publicItems: number;
    /** How many of `publicItems` every account has public, such as the profile (`set-up.ts`). */
    publicSetUp?: number;
    /** Anyone can read the account's profile. */
    publicProfile?: true;
  };
}
export interface GrantRecord {
  created?: string;
  modified?: string;
  expiresAt?: string;
  purpose?: { iri?: string; label: string };
  /** Approval snapshot fields used only for unambiguous metadata attribution. */
  agents?: string[];
  targets?: string[];
  modes?: ModeId[];
  grantRefs?: string[];
  purposeSource?: "receipt";
}
export type GrantRecordIndex = ReadonlyMap<string, GrantRecord>;
/** One resource and its nearest governing document, before display compaction. */
export interface WalkedAccess {
  url: string;
  isContainer: boolean;
  policy: EffectivePolicy;
  system: AccessSystem | "lws";
  /** Trusted caller assertion, never inferred from editable access-control RDF. */
  implementation?: PodImplementation;
  /** Where this resource's own access document is, or would be. */
  document?: string;
  inherited: boolean;
  inheritedFrom?: string;
  classification?: Classification;
  /** Metadata on authorization nodes, overridden by linked consent records. */
  records?: GrantRecordIndex;
  /** Original ACL graph when available; retained only while aggregating. */
  dataset?: DatasetCore;
}
