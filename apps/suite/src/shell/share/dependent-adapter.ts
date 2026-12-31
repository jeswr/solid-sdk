// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { shareRoleRank } from "@jeswr/suite-ui/sharing";
import {
  ShareError,
  type ShareErrorCode,
  type ShareRole,
  type ShareWriteOptions,
  type SharingAdapter,
  type SharingState,
} from "./types";

export interface DependentSharingOptions {
  /** The one resource the dialog shares (a note, a deck, a drawing). Nothing else is accepted. */
  target: string;
  /**
   * Files the target cannot be read without (embedded images, linked drawings). Whoever can read
   * the target is given read access to each; revoking the target narrows each again. Each is
   * canonicalised; containers (a path ending in `/`), URLs with a query or fragment part or
   * userinfo, non-HTTP(S) URLs, the target itself and anything outside the dependent scope are
   * dropped: a folder grant would reach its members, and dependents are often parsed from
   * content a co-editor can change, so they must not reach unrelated files of the owner.
   */
  dependents: readonly string[];
  /**
   * The storage root the target lives in. Dependents must be below it; without it they must be
   * in the target's own folder or below.
   */
  storage?: string | undefined;
  /** Further checks on the target, for example that it is a direct child of the app's folders. */
  targetAllowed?: (url: string) => boolean;
  /**
   * Further checks on each canonical dependent, for example that it is in the app's media folder.
   * A dependent it rejects, or that it throws on, is dropped.
   */
  dependentAllowed?: (url: string) => boolean;
  /**
   * Whether a change to who can open the target may give anyone access to this dependent.
   * `target` is who can open the target now, `next` who will, and `dependent` who can open the
   * dependent now. One it refuses keeps the access it has. Removing access always covers them all.
   */
  mayWiden?: (
    url: string,
    access: { target: SharingState; next: SharingState; dependent: SharingState },
  ) => boolean | Promise<boolean>;
  /** Capitalised name of the dependents in messages, e.g. "Image". Defaults to "Linked file". */
  noun?: string;
  /** The error thrown when a dependent's policy cannot be read before a grant. */
  unavailable?: Extract<ShareErrorCode, "images-unavailable" | "dependents-unavailable">;
}

type Revoked = (state: SharingState) => boolean;
const newSignal = () => new AbortController().signal;
const listedRole = (role: ShareRole | null): role is "viewer" | "editor" =>
  role === "viewer" || role === "editor";

/** The canonical form of an HTTP(S) URL, or undefined if it is not one. */
function canonical(url: string): URL | undefined {
  try {
    const parsed = new URL(url);
    return safeHttpIri(parsed.href) === parsed.href ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The canonical dependents of `options.target` that may be shared with it (review M3): files
 * only, with no query, fragment or userinfo, inside the scope, and passing `dependentAllowed`.
 * Anything that cannot be checked is dropped.
 */
function scopedDependents(options: DependentSharingOptions): string[] {
  const target = canonical(options.target);
  if (!target) return [];
  const scope = canonical(options.storage ?? new URL(".", target).href);
  if (!scope || scope.origin !== target.origin || !scope.href.endsWith("/")) return [];
  if (!target.href.startsWith(scope.href)) return [];
  const kept = new Set<string>();
  for (const raw of options.dependents) {
    const url = canonical(raw);
    if (!url || url.username || url.password || /[?#]/.test(url.href)) continue;
    const { href } = url;
    if (href === target.href || href.endsWith("/") || !href.startsWith(scope.href)) continue;
    try {
      if (options.dependentAllowed && !options.dependentAllowed(href)) continue;
    } catch {
      continue;
    }
    kept.add(href);
  }
  return [...kept];
}

/**
 * Shares a file together with the files it depends on, through any per-resource adapter
 * (normally {@link VerifiedWacSharingAdapter}). Order keeps a partial failure from exposing a
 * reader to a broken file or leaving access behind:
 *
 * - A grant first reads every dependent's policy (all must be manageable), gives each new
 *   reader view access to every dependent, and only then widens the target.
 * - A revocation narrows the target first (`narrowOnly`), confirms it by reading it back, and
 *   then narrows each dependent independently. A dependent that could not be confirmed is
 *   reported in `updateWarning` until a later change for the same person or link settles it.
 *
 * Only viewer and editor people and restricted or link access are supported; dependents are
 * only ever given viewer access.
 */
export class DependentSharingAdapter implements SharingAdapter {
  /** Set by a subclass that has somewhere for comments to go. */
  supportsCommenter = false;
  readonly supportsGeneralCommenter = false;
  readonly dependents: readonly string[];
  private readonly noun: string;
  private readonly unavailable: ShareErrorCode;
  private ready = false;
  /** Unconfirmed dependents, keyed by the change that left them ("general" or "person:<id>"). */
  private readonly unconfirmed = new Map<string, Set<string>>();

  constructor(
    private readonly options: DependentSharingOptions,
    private readonly access: SharingAdapter,
  ) {
    this.dependents = Object.freeze(scopedDependents(options));
    this.noun = options.noun ?? "Linked file";
    this.unavailable = options.unavailable ?? "dependents-unavailable";
  }

  private checkTarget(url: string) {
    const { target, targetAllowed } = this.options;
    if (url !== target || (targetAllowed && !targetAllowed(url)))
      throw new ShareError("unsupported");
  }

  private async manageable(url: string, signal: AbortSignal): Promise<SharingState> {
    const state = await this.access.load(url, signal);
    if (state.readOnly || !state.canManage) throw new ShareError("forbidden");
    return state;
  }

  private async loadTarget(url: string, signal: AbortSignal) {
    this.ready = false;
    this.checkTarget(url);
    const state = await this.manageable(url, signal);
    this.ready = true;
    return state;
  }

  /** Every dependent's current policy, or the `unavailable` error if any cannot be managed. */
  private async dependentStates(signal: AbortSignal) {
    const states: [string, SharingState][] = [];
    try {
      for (const url of this.dependents) states.push([url, await this.manageable(url, signal)]);
    } catch {
      signal.throwIfAborted();
      throw new ShareError(this.unavailable);
    }
    return states;
  }

  async load(url: string, signal: AbortSignal): Promise<SharingState> {
    const state = await this.loadTarget(url, signal);
    const extra: Partial<SharingState> = {};
    try {
      await this.dependentStates(signal);
    } catch {
      signal.throwIfAborted();
      extra.grantDisabledReason = `${this.noun} access couldn't be checked. You can still remove or reduce access.`;
    }
    const pending = new Set<string>();
    for (const urls of this.unconfirmed.values()) for (const url of urls) pending.add(url);
    if (pending.size)
      extra.updateWarning = `${this.noun} access couldn't be confirmed: ${[...pending].join(", ")}`;
    return { ...state, ...extra };
  }

  /** Give every current reader of the target view access to every dependent. */
  async shareDependents(signal: AbortSignal) {
    const target = await this.loadTarget(this.options.target, signal);
    await this.widenDependents(target, target, signal);
  }

  private async widenDependents(now: SharingState, target: SharingState, signal: AbortSignal) {
    // All policies are read before the first write, so a dependent that cannot be managed
    // blocks the whole grant instead of leaving it half done.
    const { mayWiden } = this.options;
    const states: [string, SharingState][] = [];
    for (const [url, dependent] of await this.dependentStates(signal)) {
      if (!mayWiden || (await mayWiden(url, { target: now, next: target, dependent })))
        states.push([url, dependent]);
      signal.throwIfAborted();
    }
    const readers = target.people.filter((person) => listedRole(person.role as ShareRole));
    for (const [url, current] of states) {
      for (const reader of readers)
        if (!current.people.some((person) => person.webId === reader.webId))
          await this.access.setPerson(url, reader.webId, "viewer", { signal });
      if (target.general.mode === "link" && current.general.mode === "restricted")
        await this.access.setGeneral(url, { mode: "link", role: "viewer" }, { signal });
    }
  }

  private async narrowDependents(
    key: string,
    revoked: Revoked,
    narrow: (url: string) => Promise<void>,
  ) {
    const left = new Set<string>();
    for (const url of this.dependents) {
      try {
        if (revoked(await this.manageable(url, newSignal()))) continue;
        await narrow(url);
        if (!revoked(await this.manageable(url, newSignal()))) left.add(url);
      } catch {
        // A write that committed but could not be read back stays unconfirmed.
        left.add(url);
      }
    }
    if (left.size) this.unconfirmed.set(key, left);
    else this.unconfirmed.delete(key);
  }

  private async narrow(
    key: string,
    writeTarget: () => Promise<void>,
    revoked: Revoked,
    narrow: (url: string) => Promise<void>,
  ) {
    const before = this.unconfirmed.get(key);
    // The target write may commit and then fail while reading back: count every dependent as
    // unconfirmed until this change is reconciled.
    this.unconfirmed.set(key, new Set(this.dependents));
    let writeError: unknown;
    let failed = false;
    try {
      await writeTarget();
    } catch (error) {
      if (error instanceof ShareError && error.code === "would-grant") {
        // A typed refusal made no write: restore the earlier record and report the grant.
        if (before) this.unconfirmed.set(key, before);
        else this.unconfirmed.delete(key);
        throw error;
      }
      failed = true;
      writeError = error;
    }
    let after: SharingState;
    try {
      after = await this.loadTarget(this.options.target, newSignal());
    } catch (error) {
      throw failed ? writeError : error;
    }
    // An unchanged target cannot settle a failed write, which may still land later.
    if (!revoked(after)) throw failed ? writeError : new ShareError("conflict");
    await this.narrowDependents(key, revoked, narrow);
  }

  private assertReady(url: string) {
    this.checkTarget(url);
    if (!this.ready) throw new ShareError("unsupported");
  }

  async setPerson(
    url: string,
    webId: string,
    role: ShareRole | null,
    opts?: ShareWriteOptions & { expires?: Date; purpose?: string },
  ) {
    this.assertReady(url);
    if ((role !== null && !listedRole(role)) || opts?.expires || opts?.purpose)
      throw new ShareError("unsupported");
    // A cancelled grant stops before its next write. A revocation, once its target write has
    // started, still narrows every dependent so no linked access is left behind.
    const signal = opts?.signal ?? newSignal();
    const state = await this.loadTarget(url, signal);
    const existing = state.people.find((person) => person.webId === webId);
    if (existing?.role === "owner" || existing?.inherited) throw new ShareError("forbidden");
    const widens =
      role !== null && (!existing || shareRoleRank[role] > shareRoleRank[existing.role]);
    if (widens) {
      if (opts?.narrowOnly) throw new ShareError("would-grant");
      const people = state.people.filter((person) => person.webId !== webId);
      await this.widenDependents(state, { ...state, people: [...people, { webId, role }] }, signal);
      await this.access.setPerson(url, webId, role, { signal });
      return;
    }
    await this.narrow(
      `person:${webId}`,
      () => this.access.setPerson(url, webId, role, { narrowOnly: true, signal }),
      (current) => {
        const person = current.people.find((entry) => entry.webId === webId);
        return !person || (role !== null && shareRoleRank[person.role] <= shareRoleRank[role]);
      },
      (dependent) => this.access.setPerson(dependent, webId, role, { narrowOnly: true }),
    );
  }

  /** One symbolic group only. A picture needs Read even when the group edits the document. */
  async setGroup(
    url: string,
    id: string,
    role: "viewer" | "editor" | null,
    opts?: ShareWriteOptions,
  ) {
    this.assertReady(url);
    const write = this.access.setGroup?.bind(this.access);
    if (!write) throw new ShareError("unsupported");
    const signal = opts?.signal ?? newSignal();
    const current = (state: SharingState) => {
      const value = state.groupRoles?.get(id);
      if (!state.groupRoles || (!value && state.groups?.includes(id)))
        throw new ShareError("unsupported");
      return value;
    };
    const state = await this.loadTarget(url, signal);
    const prior = current(state);
    if (role && (!prior || shareRoleRank[role] > shareRoleRank[prior])) {
      if (opts?.narrowOnly) throw new ShareError("would-grant");
      const next = { ...state, groupRoles: new Map(state.groupRoles).set(id, role) };
      const pending: string[] = [];
      for (const [picture, dependent] of await this.dependentStates(signal)) {
        if (current(dependent)) continue;
        if (
          this.options.mayWiden &&
          !(await this.options.mayWiden(picture, { target: state, next, dependent }))
        )
          continue;
        pending.push(picture);
      }
      for (const picture of pending) await write(picture, id, "viewer", { signal });
      await write(url, id, role, { signal });
      return;
    }
    await this.narrow(
      `group:${id}`,
      () => write(url, id, role, { narrowOnly: true, signal }),
      (state) => {
        const held = current(state);
        // An Editor retry must leave a picture's deliberately smaller Viewer grant alone.
        return !held || (role !== null && shareRoleRank[held] <= shareRoleRank[role]);
      },
      (picture) => write(picture, id, role ? "viewer" : null, { narrowOnly: true }),
    );
  }

  async setGeneral(url: string, general: SharingState["general"], opts?: ShareWriteOptions) {
    this.assertReady(url);
    const roleOk = general.role === undefined || listedRole(general.role as ShareRole);
    if ((general.mode !== "restricted" && general.mode !== "link") || !roleOk)
      throw new ShareError("unsupported");
    const signal = opts?.signal ?? newSignal();
    const state = await this.loadTarget(url, signal);
    const rank = (access: SharingState["general"]) => shareRoleRank[access.role ?? "viewer"];
    const widens =
      general.mode === "link" &&
      (state.general.mode !== "link" || rank(general) > rank(state.general));
    if (widens) {
      if (opts?.narrowOnly) throw new ShareError("would-grant");
      await this.widenDependents(state, { ...state, general }, signal);
      await this.access.setGeneral(url, general, { signal });
      return;
    }
    await this.narrow(
      "general",
      () => this.access.setGeneral(url, general, { narrowOnly: true, signal }),
      (current) =>
        current.general.mode === "restricted" ||
        (general.mode === "link" &&
          current.general.mode === "link" &&
          rank(current.general) <= rank(general)),
      (dependent) => this.access.setGeneral(dependent, general, { narrowOnly: true }),
    );
  }
}
