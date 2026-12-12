// AUTHORED-BY Claude Opus 5.5
/**
 * Per-resource sharing — the read/write model behind the Sharing panel.
 *
 * All access-control I/O goes through `@jeswr/pod-access/roles`: discovery
 * (`Link: rel="acl"`), WAC and ACP parsing, inheritance, conditional writes
 * (`If-Match` / `If-None-Match: *`, no silent 412 retry), materialisation of
 * inherited WAC rules on the first change, and the caller-lockout preflight.
 * This module only maps that role model onto the panel's plain-language levels
 * and turns its typed refusals into copy the UI can show.
 *
 * What the role model deliberately cannot express (and so the panel does not
 * offer): append-only or other partial mode sets (never shown, never rounded
 * up — an edit that would drop one is refused), `acl:origin` restrictions or
 * other conditional rules (the read is refused), folders whose own access
 * differs between the folder and its contents (`partial-scope`: shown read-only
 * as raw modes, never edited), and removing
 * inherited access from a single item (`inherited-grant`: change it on the
 * folder). Refusals are fail-closed and reach the UI as {@link SharingError}.
 */
import {
  type AccessModesSnapshot,
  type AgentRef,
  addGrant,
  type GrantMutationOptions,
  type GrantSnapshot,
  isRoleError,
  type Role,
  type RoleGrant,
  readAccessModes,
  readGrants,
  removeGrant,
  type SetGrantsResult,
  setGrants,
} from "@jeswr/pod-access/roles";
import { NotAuthenticatedError, SharingError, type SharingErrorCode } from "./errors.js";

/** The levels the panel offers: pod-access roles without the comments role. */
export type AccessLevel = Exclude<Role, "commenter">;

/** Who a row is about. `app` (an ACP client matcher) is shown read-only. */
export type SubjectKind = "agent" | "group" | "public" | "authenticated" | "app";

/** A subject the panel can address: a who + how-it-is-named. */
export interface AccessSubject {
  kind: SubjectKind;
  /** WebID, group IRI or app client id; empty for public / authenticated. */
  id: string;
}

/** Where a row's access is set relative to the resource being shared. */
export type AccessSource = "direct" | "inherited";

/** One row in the "who has access" view for a resource. */
export interface AccessEntry {
  subject: AccessSubject;
  /** The subject's effective role on the resource. */
  level: AccessLevel;
  /** `direct` when the resource's own access document grants it. */
  source: AccessSource;
  /** The access document that grants it (an ancestor's when inherited). */
  sourceUrl: string;
}

/** A raw WAC/ACP access mode, as `@jeswr/pod-access/roles` reports it. */
export type RawMode = "read" | "append" | "write" | "control";

/**
 * A subject whose access on this resource is not exactly a level (for example
 * Read+Append, append-only or Control-only). Shown read-only, with its modes in
 * plain words, so the panel never presents such a subject as having no access.
 */
export interface CustomAccessEntry {
  subject: AccessSubject;
  modes: RawMode[];
  /** `inherited` when the governing access document is an ancestor's. */
  source: AccessSource;
}

/** The effective-access read model for one resource. */
export interface ResourceAccess {
  resourceUrl: string;
  /** True when every row comes from an ancestor (no access set here yet). */
  inherited: boolean;
  /** One row per subject, highest level first. */
  entries: AccessEntry[];
  /** Subjects with access that matches no level; read-only in the panel, removable. */
  custom: CustomAccessEntry[];
  /**
   * True when the item's own access document applies and inherited rows still add to it
   * (ACP member policies). Such inherited access cannot be lowered here (int10 630 P-4).
   */
  additiveInheritance?: boolean;
  /**
   * `partial-scope`: a folder whose own access differs between the folder and its contents
   * (the stock CSS pod root, say). Its raw access is shown read-only, with what its contents
   * get in {@link contents}; every edit is refused (int10 630 P-7).
   */
  readOnly?: "partial-scope";
  /** For a read-only folder: what its contents inherit, as raw modes. */
  contents?: CustomAccessEntry[];
  /**
   * The pod-access read token. Edits pass it as `expected`, so a change made
   * elsewhere since this read is refused as a `conflict`, never overwritten.
   */
  snapshot: GrantSnapshot;
}

/** The per-resource sharing backend the panel talks to. */
export interface ResourceSharingBackend {
  read(resourceUrl: string): Promise<ResourceAccess>;
  /**
   * Set one subject's level. Adding or raising touches only that subject
   * (`addGrant`); lowering is a full-set edit conditional on `access.snapshot`.
   */
  setAccess(access: ResourceAccess, subject: AccessSubject, level: AccessLevel): Promise<void>;
  /** Remove one subject's access set on this resource. */
  removeAccess(access: ResourceAccess, subject: AccessSubject): Promise<void>;
}

// ─── Subject ⇄ AgentRef ───────────────────────────────────────────────────────

/** Stable key per subject; public/authenticated are singletons. */
export function subjectKey(s: AccessSubject): string {
  return s.kind === "public" || s.kind === "authenticated" ? s.kind : `${s.kind}|${s.id}`;
}

function subjectOf(agent: AgentRef): AccessSubject {
  switch (agent.type) {
    case "webid":
      return { kind: "agent", id: agent.id };
    case "group":
      return { kind: "group", id: agent.id };
    case "app":
      return { kind: "app", id: agent.id };
    case "public":
    case "authenticated":
      return { kind: agent.type, id: "" };
  }
}

function agentOf(subject: AccessSubject): AgentRef {
  switch (subject.kind) {
    case "agent":
      return { type: "webid", id: subject.id };
    case "group":
      return { type: "group", id: subject.id };
    case "app":
      return { type: "app", id: subject.id };
    case "public":
    case "authenticated":
      return { type: subject.kind };
  }
}

/** Without a comments container no row is a commenter; never round one up. */
function levelOf(role: Role): AccessLevel {
  return role === "commenter" ? "viewer" : role;
}

const LEVEL_RANK: Record<AccessLevel, number> = { manager: 0, editor: 1, viewer: 2 };
const KIND_RANK: Record<SubjectKind, number> = {
  agent: 0,
  group: 1,
  app: 2,
  authenticated: 3,
  public: 4,
};

/** Project a pod-access snapshot onto one row per subject. */
export function toResourceAccess(
  resourceUrl: string,
  snapshot: GrantSnapshot,
  raw?: AccessModesSnapshot,
): ResourceAccess {
  const bySubject = new Map<string, AccessEntry>();
  for (const grant of snapshot.grants) {
    const subject = subjectOf(grant.agent);
    const key = subjectKey(subject);
    const existing = bySubject.get(key);
    // pod-access reports the principal's effective role on every contributing
    // source; prefer the direct row so `source` says where it can be edited.
    if (existing && (existing.source === "direct" || grant.inherited)) continue;
    bySubject.set(key, {
      subject,
      level: levelOf(grant.role),
      source: grant.inherited ? "inherited" : "direct",
      sourceUrl: grant.source,
    });
  }
  const entries = [...bySubject.values()].sort(
    (a, b) =>
      LEVEL_RANK[a.level] - LEVEL_RANK[b.level] ||
      KIND_RANK[a.subject.kind] - KIND_RANK[b.subject.kind] ||
      a.subject.id.localeCompare(b.subject.id),
  );
  return {
    resourceUrl,
    inherited: entries.length > 0 && entries.every((e) => e.source === "inherited"),
    entries,
    custom: customEntries(resourceUrl, snapshot, raw),
    snapshot,
    // WAC: an own document replaces inheritance, so no inherited row coexists with it.
    // ACP: the own control resource always governs and ancestors' member policies add.
    ...(raw?.governedBy === resourceUrl && snapshot.grants.some((g) => g.inherited)
      ? { additiveInheritance: true }
      : {}),
  };
}

/** Principals with modes in the raw read but no role row: access no level describes. */
function customEntries(
  resourceUrl: string,
  snapshot: GrantSnapshot,
  raw: AccessModesSnapshot | undefined,
): CustomAccessEntry[] {
  if (!raw) return [];
  const shown = new Set(snapshot.grants.map((g) => subjectKey(subjectOf(g.agent))));
  const source: AccessSource = raw.governedBy === resourceUrl ? "direct" : "inherited";
  return rawEntries(raw.resource, source, shown);
}

/** One entry per principal with any modes, merging repeated principals' modes. */
function rawEntries(
  principals: AccessModesSnapshot["resource"],
  source: AccessSource,
  shown: ReadonlySet<string> = new Set(),
): CustomAccessEntry[] {
  const out = new Map<string, CustomAccessEntry>();
  for (const principal of principals) {
    const subject = subjectOf(principal.agent);
    const key = subjectKey(subject);
    if (shown.has(key) || principal.modes.length === 0) continue;
    const existing = out.get(key);
    const modes = new Set<RawMode>([...(existing?.modes ?? []), ...principal.modes]);
    out.set(key, { subject, modes: [...modes], source });
  }
  return [...out.values()];
}

/** Plain-language summary of a raw mode set, for example "Can view and add". */
export function describeCustomModes(modes: readonly RawMode[]): string {
  const set = new Set(modes);
  const parts: string[] = [];
  if (set.has("read")) parts.push("view");
  if (set.has("write")) parts.push("change");
  else if (set.has("append")) parts.push("add");
  if (set.has("control")) parts.push("manage sharing");
  if (parts.length === 0) return "No access";
  const last = parts.pop() as string;
  return `Can ${parts.length > 0 ? `${parts.join(", ")} and ` : ""}${last}`;
}

// ─── Self-lockout guard ─────────────────────────────────────────────────────

/**
 * Would `change` take Owner (manager) away from the signed-in user? The panel
 * checks this before offering a change; pod-access independently refuses any
 * write that leaves the caller without Control (`owner-lockout`).
 */
export function wouldLockOutOwner(
  access: ResourceAccess,
  ownerWebId: string,
  change: { subject: AccessSubject; level: AccessLevel } | { subject: AccessSubject; remove: true },
): boolean {
  const owner = subjectKey({ kind: "agent", id: ownerWebId });
  if (subjectKey(change.subject) !== owner) return false;
  const current = access.entries.find((e) => subjectKey(e.subject) === owner);
  if (current?.level !== "manager") return false;
  return "remove" in change || change.level !== "manager";
}

// ─── Errors ─────────────────────────────────────────────────────────────────

const MESSAGES: Record<SharingErrorCode, string> = {
  "owner-lockout": "That would remove your own ability to manage this. Keep yourself as Owner.",
  conflict:
    "The access settings changed while you were editing. The latest settings are shown — try again.",
  "inherited-grant":
    "This access comes from the folder this item is in. Change or remove it on that folder.",
  "partial-scope":
    "This folder's access is set differently for the folder and for what's inside it, so it can't be shown or changed here safely.",
  unsupported:
    "These access settings use rules this panel can't show or change safely (for example app-origin or conditional rules).",
  "precondition-required":
    "The pod didn't provide a version tag for the access settings, so they can't be changed safely.",
  scope: "These access settings live outside your pod, so they can't be changed here.",
  "invalid-response":
    "The pod refused the request or answered unexpectedly. You may not have permission to manage sharing here.",
  "comments-container-required": "Comment access isn't available for this item.",
  "partial-approval":
    "Only part of the access request was approved before something went wrong. Check the access shown and try again.",
  failed: "Couldn't reach the access settings. Check your connection and try again.",
};

/** Wrap any sharing failure as a {@link SharingError} with plain-language copy. */
export function toSharingError(error: unknown): SharingError {
  if (error instanceof SharingError) return error;
  // pod-access reports document shapes it can't read (other agent classes, unknown
  // constructs) as a TypeError from its parser; those are refusals, not network faults.
  const code: SharingErrorCode = isRoleError(error)
    ? error.code
    : error instanceof TypeError && !/fetch|network|load failed/i.test(error.message)
      ? "unsupported"
      : "failed";
  return new SharingError(code, MESSAGES[code], { cause: error });
}

/** A read-only access view (see {@link ResourceAccess.readOnly}) is never edited. */
function refuseReadOnly(access: ResourceAccess): void {
  if (access.readOnly) throw new SharingError(access.readOnly, MESSAGES[access.readOnly]);
}

/** A single-URL batch either applied or carries its refusal; surface the latter. */
function settle(result: SetGrantsResult): void {
  const failure = result.failed[0];
  if (failure) throw toSharingError(failure.error);
}

// ─── Backend ────────────────────────────────────────────────────────────────

/** {@link ResourceSharingBackend} over `@jeswr/pod-access/roles`. */
export class RoleResourceSharingBackend implements ResourceSharingBackend {
  /**
   * @param ownerWebId - the signed-in user's WebID (the lockout-protected caller).
   * @param fetchImpl - the session's authenticated `podFetch`.
   * @param podRoot - the active storage root; bounds ancestor discovery.
   */
  constructor(
    private readonly ownerWebId: string,
    private readonly fetchImpl: typeof fetch,
    private readonly podRoot?: string,
  ) {
    if (!ownerWebId) throw new NotAuthenticatedError();
  }

  private options(resourceUrl: string): GrantMutationOptions {
    return {
      fetch: this.fetchImpl,
      webId: this.ownerWebId,
      // A folder's level covers the folder and everything inside it.
      kind: resourceUrl.endsWith("/") ? "folder" : "resource",
      ...(this.podRoot && resourceUrl.startsWith(this.podRoot) ? { root: this.podRoot } : {}),
    };
  }

  async read(resourceUrl: string): Promise<ResourceAccess> {
    try {
      const options = this.options(resourceUrl);
      // The role projection hides access that is not exactly a level, so the raw
      // modes are read alongside it. Both reads must describe the same document
      // state; a change between them is retried once, then refused.
      for (let attempt = 0; attempt < 2; attempt++) {
        const [snapshot, raw] = await Promise.all([
          readGrants(resourceUrl, options),
          readAccessModes(resourceUrl, options),
        ]);
        if (snapshot.version === raw.version) return toResourceAccess(resourceUrl, snapshot, raw);
      }
      throw new SharingError("conflict", MESSAGES.conflict);
    } catch (error) {
      if (isRoleError(error) && error.code === "partial-scope")
        return this.readPartialScope(resourceUrl);
      throw toSharingError(error);
    }
  }

  /**
   * A folder whose own access differs between the folder and its contents can't be shown as
   * levels, but its raw access can still be shown, read-only, so it is never hidden (P-7).
   */
  private async readPartialScope(resourceUrl: string): Promise<ResourceAccess> {
    try {
      const raw = await readAccessModes(resourceUrl, this.options(resourceUrl));
      const snapshot: GrantSnapshot = { url: resourceUrl, grants: [], version: raw.version };
      const source: AccessSource = raw.governedBy === resourceUrl ? "direct" : "inherited";
      return {
        ...toResourceAccess(resourceUrl, snapshot, raw),
        readOnly: "partial-scope",
        contents: rawEntries(raw.members, source),
      };
    } catch (error) {
      throw toSharingError(error);
    }
  }

  async setAccess(
    access: ResourceAccess,
    subject: AccessSubject,
    level: AccessLevel,
  ): Promise<void> {
    refuseReadOnly(access);
    if (wouldLockOutOwner(access, this.ownerWebId, { subject, level })) {
      throw new SharingError("owner-lockout", MESSAGES["owner-lockout"]);
    }
    const key = subjectKey(subject);
    if (access.custom.some((c) => subjectKey(c.subject) === key)) {
      // Adding a level on top would silently keep (or no-op against) the access
      // the panel can't describe; make the owner remove it first.
      throw new SharingError(
        "unsupported",
        "This already has access that isn't one of the levels (see Custom access). Remove it first, then choose a level.",
      );
    }
    const grant: RoleGrant = {
      agent: agentOf(subject),
      role: level,
      inherited: false,
      source: "",
    };
    const current = access.entries.find((e) => subjectKey(e.subject) === key);
    // A lower own grant cannot override additive inherited access: it would report
    // success and change nothing. Point the owner at the folder instead.
    // That holds whether or not the subject also has an own grant: the row shows the
    // own grant, but the snapshot still carries the inherited one.
    const inheritedAbove = access.snapshot.grants.some(
      (g) =>
        g.inherited &&
        subjectKey(subjectOf(g.agent)) === key &&
        LEVEL_RANK[level] > LEVEL_RANK[levelOf(g.role)],
    );
    if (access.additiveInheritance && inheritedAbove) {
      throw new SharingError("inherited-grant", MESSAGES["inherited-grant"]);
    }
    const options = this.options(access.resourceUrl);
    try {
      if (!current || LEVEL_RANK[level] < LEVEL_RANK[current.level]) {
        // Add/raise only this subject; every other grant (including partial
        // ones the panel cannot show) is kept exactly as it is.
        settle(await addGrant([access.resourceUrl], grant, options));
        return;
      }
      // Lowering: a full-set edit against the snapshot the user saw. Other rows
      // pass back unchanged (pod-access keeps their exact modes), inherited rows
      // only validate their source, and a change made elsewhere since the read
      // is refused as a conflict. pod-access also refuses (`unsupported`) when
      // the edit would silently drop a partial grant it cannot represent.
      const grants = access.snapshot.grants.filter(
        (g) => g.inherited || subjectKey(subjectOf(g.agent)) !== key,
      );
      grants.push(grant);
      settle(
        await setGrants([access.resourceUrl], grants, { ...options, expected: access.snapshot }),
      );
    } catch (error) {
      throw toSharingError(error);
    }
  }

  async removeAccess(access: ResourceAccess, subject: AccessSubject): Promise<void> {
    refuseReadOnly(access);
    if (wouldLockOutOwner(access, this.ownerWebId, { subject, remove: true })) {
      throw new SharingError("owner-lockout", MESSAGES["owner-lockout"]);
    }
    try {
      settle(
        await removeGrant([access.resourceUrl], agentOf(subject), this.options(access.resourceUrl)),
      );
    } catch (error) {
      throw toSharingError(error);
    }
  }
}

// ─── Copy ───────────────────────────────────────────────────────────────────

/** Plain-language label per level — access-control jargon never reaches the UI. */
export const LEVEL_LABEL: Record<AccessLevel, string> = {
  viewer: "Can view",
  editor: "Can edit",
  manager: "Owner",
};

/** A one-line description of what a level lets the subject do. */
export const LEVEL_DESCRIPTION: Record<AccessLevel, string> = {
  viewer: "Read this, but not change it.",
  editor: "Read and make changes.",
  manager: "Full control, including who else can access it.",
};

/** Plain-language label per subject kind, for the "who" column. */
export function subjectLabel(subject: AccessSubject): string {
  switch (subject.kind) {
    case "public":
      return "Anyone on the web";
    case "authenticated":
      return "Anyone signed in";
    case "group":
      return "A group";
    case "app":
      return "An app";
    case "agent":
      return subject.id;
  }
}
