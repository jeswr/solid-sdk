// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
import type { AgentRef } from "@jeswr/pod-access/roles";
import type { SharingGeneralAccess, SharingGrantRestrictions } from "@jeswr/suite-ui";
import type { InsideAccess, InsideOptions } from "./inside-access";

export type ShareRole = "viewer" | "commenter" | "editor" | "manager";
export type ShareKind = "file" | "folder" | "document" | "chatroom";
export interface SharePerson {
  webId: string;
  name?: string;
  photoUrl?: string;
  role: ShareRole | "owner";
  inherited?: { from: string; fromName: string };
  expires?: Date;
}
export interface SharingState extends SharingGrantRestrictions {
  groups?: readonly string[];
  /** Verified, directly editable group roles, when the file adapter supports setGroup. */
  groupRoles?: ReadonlyMap<string, "viewer" | "editor">;
  people: SharePerson[];
  general: SharingGeneralAccess;
  canManage: boolean;
  readOnly?: "forbidden" | "offline";
  /** Access is available even while the application's derived member list needs repair. */
  warning?: "members-sync";
  /**
   * People whose access to a related resource is less than shown here, for example because it was
   * taken away elsewhere. Loading never gives it back; `matchAccess` does, on a click.
   */
  behind?: { people: readonly string[]; resource: string };
  /** A lost write response is still being reconciled with the resource's folder access. */
  pendingAccess?: boolean;
}
export interface ShareCapabilities {
  publicLinks: boolean;
  authenticatedAgentGrants: boolean;
  grantExpiry: boolean;
  grantPurpose: boolean;
  notifyAgents: boolean;
  accessRequests: boolean;
  managerRole: boolean;
}
export interface SharingAdapter {
  /** A successful load reports every group with access to the item or its contents. */
  readonly listsAllGroups?: boolean;
  load(url: string, signal: AbortSignal): Promise<SharingState>;
  setPerson(
    url: string,
    webId: string,
    role: ShareRole | null,
    opts?: ShareWriteOptions & { expires?: Date; purpose?: string },
  ): Promise<void>;
  setGeneral(
    url: string,
    general: SharingState["general"],
    opts?: ShareWriteOptions,
  ): Promise<void>;
  setGroup?(
    url: string,
    id: string,
    role: "viewer" | "editor" | null,
    opts?: ShareWriteOptions,
  ): Promise<void>;
  /** Give the people reported as `behind` the access shown for them. */
  matchAccess?(url: string, webIds: readonly string[]): Promise<void>;
  notify?(url: string, webIds: string[], message?: string): Promise<void>;
  requestAccess?(
    url: string,
    req: { role: ShareRole; message?: string; purpose?: string },
  ): Promise<void>;
  /**
   * AUTHORED-BY Claude Opus 5.6: for a folder whose access for `agent` was just removed or
   * reduced, take the copies of it off items inside that have their own access document.
   */
  clearInside?(folder: string, agent: AgentRef, opts?: InsideOptions): Promise<InsideAccess>;
  /**
   * AUTHORED-BY Claude Opus 5.6: the folder `clearInside` looks through when it isn't the shared
   * item itself, e.g. a Tasks project's task folder.
   */
  readonly contents?: string;
  /** An adapter may narrow roles further, e.g. a document without a comments resource. */
  supportsCommenter?: boolean;
  supportsGeneralCommenter?: boolean;
  /** AUTHORED-BY Claude Opus 5.6: false when only named people may edit, never the link. */
  supportsGeneralEditor?: boolean;
}
export interface ShareWriteOptions {
  /** Refuse unless the resulting policy is a subset of the snapshot used for this write. */
  narrowOnly?: boolean;
  /**
   * AUTHORED-BY Claude Opus 5.5: aborted when the dialog gives up on the write (it timed out or
   * the dialog closed). An adapter should stop before its next request; a write the storage has
   * already received may still land, so the dialog reloads to show the outcome.
   */
  signal?: AbortSignal;
}
export type ShareErrorCode =
  | "forbidden"
  | "network"
  | "conflict"
  | "unsupported"
  | "members-sync"
  | "images-unavailable"
  | "dependents-unavailable"
  | "would-grant";
export class ShareError extends Error {
  constructor(
    public readonly code: ShareErrorCode,
    options?: ErrorOptions,
  ) {
    super(
      {
        forbidden: "You can't change who has access to this",
        network: "Can't reach your storage. Try again.",
        "members-sync": "Access was saved, but the project's member list wasn't updated.",
        "images-unavailable": "Image access couldn't be checked. Try again before granting access.",
        "dependents-unavailable":
          "Linked file access couldn't be checked. Try again before granting access.",
        "would-grant": "Sharing changed. This would grant access. Review sharing and try again.",
        conflict: "Sharing changed somewhere else. Review the updated access and try again.",
        unsupported: "Not available on this storage",
      }[code],
      options,
    );
  }
}
