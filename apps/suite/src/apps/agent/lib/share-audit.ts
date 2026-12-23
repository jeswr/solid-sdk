// AUTHORED-BY Claude Opus 5.5
/**
 * "Share with an auditor" (A-021): one share dialog over the four containers an independent
 * audit reads. `audit/` and `mandates/` per spec §10.6, plus `proposals/` and `approvals/`,
 * because the auditor's chain walk starts from a proposal and checks its approval. An auditor
 * only ever gets view access (acl:Read on each container and its members), and removing an
 * auditor removes all four grants. A change that lands on some containers and not others is
 * reported by name, never shown as saved: a failed grant is rolled back, and a failed removal
 * names what the auditor can still read. Rollback only narrows: it never writes a role above
 * view access, and the owner's own access is never changed here.
 */

import type { AgentRef } from "@jeswr/pod-access/roles";
import {
  type ShareCapabilities,
  ShareError,
  type SharePerson,
  type ShareRole,
  type SharingAdapter,
  type SharingState,
  wacShareCapabilities,
} from "../../../shell/share";
import {
  clearInside,
  type InsideAccess,
  type InsideOptions,
  type InsideSession,
} from "../../../shell/share/inside-access";
import type { ShareErrorCode, ShareWriteOptions } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";
import type { agentPaths } from "./paths";

export interface AuditShareTarget {
  /** A container URL in the agent workspace. */
  readonly url: string;
  /** What it holds, in words the dialog and its messages use. */
  readonly label: string;
}

/** The containers an auditor reads, in grant order. The first is the dialog's own URL. */
export function auditShareTargets(
  paths: Pick<ReturnType<typeof agentPaths>, "audit" | "mandates" | "proposals" | "approvals">,
): AuditShareTarget[] {
  return [
    { url: paths.audit, label: "activity records" },
    { url: paths.mandates, label: "permissions" },
    { url: paths.proposals, label: "proposals" },
    { url: paths.approvals, label: "approvals" },
  ];
}

/** Auditors view; no public links, expiry or notifications on this storage. */
export const auditShareCapabilities: ShareCapabilities = {
  ...wacShareCapabilities,
  publicLinks: false,
};
/** The only role the dialog offers. */
export const AUDIT_SHARE_ROLES: readonly ShareRole[] = ["viewer"];

const list = (targets: readonly AuditShareTarget[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(targets.map((t) => t.label));

/** A ShareError whose message says which containers were and weren't changed. */
export class AuditShareError extends ShareError {
  constructor(code: ShareErrorCode, message: string) {
    super(code);
    this.message = message;
  }
}
const codeOf = (error: unknown): ShareErrorCode =>
  error instanceof ShareError ? error.code : "network";
const rank = { viewer: 0, commenter: 1, editor: 2, manager: 3, owner: 4 } as const;

export class AuditSharingAdapter implements SharingAdapter {
  readonly supportsCommenter = false;
  readonly supportsGeneralCommenter = false;
  /** Each target's last loaded access, for rollback and the partial-access warning. */
  private loaded = new Map<string, SharingState>();
  constructor(
    readonly targets: readonly AuditShareTarget[],
    private readonly inner: SharingAdapter,
    private readonly session?: InsideSession,
  ) {
    if (!targets.length) throw new ShareError("unsupported");
  }
  /** The URL the dialog is opened for. */
  get url(): string {
    return (this.targets[0] as AuditShareTarget).url;
  }
  private assertUrl(url: string) {
    if (url !== this.url) throw new ShareError("unsupported");
  }
  async load(url: string, signal: AbortSignal): Promise<SharingState> {
    this.assertUrl(url);
    const states: SharingState[] = [];
    for (const target of this.targets) {
      const state = await this.inner.load(target.url, signal);
      this.loaded.set(target.url, state);
      states.push(state);
    }
    return this.merge(states);
  }
  private merge(states: SharingState[]): SharingState {
    const byPerson = new Map<string, (SharePerson | undefined)[]>();
    states.forEach((state, index) => {
      for (const person of state.people) {
        const rows = byPerson.get(person.webId) ?? states.map(() => undefined);
        rows[index] = person;
        byPerson.set(person.webId, rows);
      }
    });
    const people: SharePerson[] = [];
    const partial: string[] = [];
    for (const [webId, rows] of byPerson) {
      const present = rows.filter((row): row is SharePerson => !!row);
      const roles = new Set(present.map((row) => row.role));
      const same = present.length === rows.length && roles.size === 1;
      if (!same) {
        const covered = this.targets.filter((_target, index) => rows[index]?.role === "viewer");
        partial.push(
          covered.length
            ? `${webId} can read only ${list(covered)}. Remove their access and share again.`
            : `${webId} has access that differs between ${list(this.targets)}. Remove their access and share again.`,
        );
      }
      // The widest role shown keeps unexpected access visible, so it can be removed.
      const role = [...roles].reduce((a, b) => (rank[b] > rank[a] ? b : a));
      people.push({ webId, role: role === "owner" && !same ? "editor" : role });
    }
    const general =
      states.find((state) => state.general.mode !== "restricted")?.general ?? states[0]?.general;
    const readOnly = states.some((state) => state.readOnly === "forbidden")
      ? "forbidden"
      : states.some((state) => state.readOnly === "offline")
        ? "offline"
        : undefined;
    const groups = [...new Set(states.flatMap((state) => state.groups ?? []))];
    const warnings = [
      ...partial,
      ...(general?.mode !== "restricted"
        ? [`Anyone with the link can read some of ${list(this.targets)}. Set it to Restricted.`]
        : []),
      ...states.flatMap((state) => (state.updateWarning ? [state.updateWarning] : [])),
    ];
    const grantDisabledReason = states.find(
      (state) => state.grantDisabledReason,
    )?.grantDisabledReason;
    const warning = states.find((state) => state.warning)?.warning;
    return {
      people,
      general: general as SharingState["general"],
      canManage: states.every((state) => state.canManage),
      ...(groups.length ? { groups } : {}),
      ...(readOnly ? { readOnly } : {}),
      ...(warning ? { warning } : {}),
      ...(states.some((state) => state.pendingAccess) ? { pendingAccess: true } : {}),
      ...(grantDisabledReason ? { grantDisabledReason } : {}),
      ...(warnings.length ? { updateWarning: warnings.join(" ") } : {}),
    };
  }
  private roleAt(target: AuditShareTarget, webId: string) {
    return this.loaded.get(target.url)?.people.find((person) => person.webId === webId)?.role;
  }
  async setPerson(
    url: string,
    webId: string,
    role: ShareRole | null,
    opts?: ShareWriteOptions & { expires?: Date; purpose?: string },
  ): Promise<void> {
    this.assertUrl(url);
    if ((role !== null && role !== "viewer") || opts?.expires || opts?.purpose)
      throw new ShareError("unsupported");
    // The owner's own access is never narrowed or removed from here.
    if (this.targets.some((target) => this.roleAt(target, webId) === "owner"))
      throw new AuditShareError(
        "forbidden",
        `${webId} owns these records. Their access can't be changed here.`,
      );
    if (role === null) return this.revoke(webId);
    const before = new Map(this.targets.map((target) => [target, this.roleAt(target, webId)]));
    const done: AuditShareTarget[] = [];
    for (const target of this.targets) {
      try {
        await this.inner.setPerson(target.url, webId, "viewer", opts);
        done.push(target);
      } catch (error) {
        throw new AuditShareError(codeOf(error), await this.rollback(webId, target, done, before));
      }
    }
  }
  /**
   * Undo a part-way grant, newest first, including the container whose write threw (it may have
   * landed with only the response lost). Rollback only ever narrows: a container the auditor had
   * no access to before is cleared with a narrow-only removal; one where they had view access is
   * left alone; one where they had a wider role is left at view access, never re-granted from a
   * snapshot that may be stale. Returns a message that names every container not back where it
   * was.
   */
  private async rollback(
    webId: string,
    failed: AuditShareTarget,
    done: readonly AuditShareTarget[],
    before: ReadonlyMap<AuditShareTarget, SharePerson["role"] | undefined>,
  ): Promise<string> {
    const kept: AuditShareTarget[] = [];
    const narrowed: AuditShareTarget[] = [];
    const unknown: AuditShareTarget[] = [];
    for (const target of [...done, failed].toReversed()) {
      const previous = before.get(target);
      if (previous === undefined) {
        try {
          await this.inner.setPerson(target.url, webId, null, { narrowOnly: true });
        } catch {
          (target === failed ? unknown : kept).unshift(target);
        }
      } else if (previous !== "viewer") (target === failed ? unknown : narrowed).unshift(target);
    }
    const parts = [
      `Couldn't share ${failed.label}.`,
      ...(kept.length ? [`${webId} can still read ${list(kept)}.`] : []),
      ...(narrowed.length ? [`${webId} now has view access only to ${list(narrowed)}.`] : []),
      ...(unknown.length ? [`Couldn't confirm ${webId}'s access to ${list(unknown)}.`] : []),
    ];
    if (parts.length === 1) return `${parts[0]} Nothing was shared. Try again.`;
    return [
      ...parts,
      kept.length || unknown.length ? "Remove their access and try again." : "Try again.",
    ].join(" ");
  }
  async clearInside(url: string, agent: AgentRef, opts?: InsideOptions): Promise<InsideAccess> {
    this.assertUrl(url);
    if (!this.session) return { changed: [], remaining: [], unchecked: [] };
    const urls = this.targets.map((target) => target.url);
    return clearInside(urls, agent, this.session, opts);
  }
  private async revoke(webId: string) {
    const kept: AuditShareTarget[] = [];
    let code: ShareErrorCode | undefined;
    // Every container is tried, so one failure never leaves the others shared.
    for (const target of this.targets) {
      try {
        await this.inner.setPerson(target.url, webId, null, { narrowOnly: true });
      } catch (error) {
        kept.push(target);
        code ??= codeOf(error);
      }
    }
    if (code)
      throw new AuditShareError(
        code,
        `Couldn't remove all access. ${webId} can still read ${list(kept)}. Try again.`,
      );
  }
  async setGeneral(
    url: string,
    general: SharingState["general"],
    opts?: ShareWriteOptions,
  ): Promise<void> {
    this.assertUrl(url);
    if (general.mode !== "restricted") throw new ShareError("unsupported");
    const kept: AuditShareTarget[] = [];
    let code: ShareErrorCode | undefined;
    for (const target of this.targets) {
      try {
        await this.inner.setGeneral(target.url, general, { ...opts, narrowOnly: true });
      } catch (error) {
        kept.push(target);
        code ??= codeOf(error);
      }
    }
    if (code)
      throw new AuditShareError(
        code,
        `Couldn't restrict all access. Anyone with the link can still read ${list(kept)}. Try again.`,
      );
  }
}

/** The adapter the activity screen opens: the suite's verified WAC sharing on each container. */
export function auditSharingAdapter(
  session: ConstructorParameters<typeof VerifiedWacSharingAdapter>[0],
  paths: Parameters<typeof auditShareTargets>[0],
): AuditSharingAdapter {
  return new AuditSharingAdapter(
    auditShareTargets(paths),
    new VerifiedWacSharingAdapter(session),
    session,
  );
}
