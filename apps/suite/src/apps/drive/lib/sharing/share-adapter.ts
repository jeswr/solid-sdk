// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// The shell ShareDialog's adapter over Drive's snapshot sharing (`adapter.ts`). Every write
// is a full selection applied conditionally on the snapshot the dialog showed, so Drive's
// safety properties hold: conflicts against that snapshot, post-write verification, fail
// closed on access systems the role layer cannot read, and no write without a snapshot.
import type { AgentRef } from "@jeswr/pod-access/roles";
import { clearInside, type InsideOptions } from "../../../../shell/share/inside-access";
import {
  ShareError,
  type ShareErrorCode,
  type SharePerson,
  type ShareRole,
  type ShareWriteOptions,
  type SharingAdapter,
  type SharingState as ShellSharingState,
} from "../../../../shell/share/types";
import {
  applySharing,
  isPartialScope,
  loadSharing,
  SharingConflictError,
  SharingIncompleteError,
  SharingRefreshError,
  type SharingSession,
  type SharingSnapshot,
} from "./adapter";
import { SharingError } from "./rdf";
import type { SharingRole, SharingSelection, SharingState } from "./types";

/** A shell ShareError carrying Drive's own, more specific copy. */
export class DriveShareError extends ShareError {
  constructor(code: ShareErrorCode, message: string, options?: ErrorOptions) {
    super(code);
    this.message = message;
    if (options) this.cause = options.cause;
  }
}
export const READ_ONLY = "You can view access. Only an owner with Control can change sharing.";
const RELOAD =
  "Sharing changed since you opened it. Reload to see the current access before making changes.";
const RANK: Record<SharingRole | "none", number> = {
  none: 0,
  viewer: 1,
  commenter: 2,
  editor: 3,
  owner: 4,
};

export interface DriveSharingAdapterOptions {
  /** Opt in only with an app-specific reader and writer for a comments folder. */
  supportsCommenter?: boolean;
  load?: (session: SharingSession, resource: string) => Promise<SharingSnapshot>;
  apply?: (
    session: SharingSession,
    snapshot: SharingSnapshot,
    selection: SharingSelection,
    signal?: AbortSignal,
  ) => Promise<SharingSnapshot>;
  /** A write that may have stored access: verified, verified but not as chosen, or unconfirmed. */
  onChanged?: (outcome: "saved" | "incomplete" | "unconfirmed") => void;
  /**
   * Each load's snapshot, or undefined once a load or write left no trustworthy snapshot.
   * `message` says why a write dropped it.
   */
  onSnapshot?: (url: string, snapshot: SharingSnapshot | undefined, message?: string) => void;
  /** A folder load failed only because its own and contents access differ. */
  onPartialScope?: (url: string) => void;
  /** The load error to show for such a folder, e.g. when an editor for each scope is shown. */
  partialScopeMessage?: string;
  /** Why writes are refused right now, if they are. */
  blocked?: () => string | undefined;
}

/** Project a Drive snapshot into the shell dialog's state. */
export function toShellState(snapshot: SharingSnapshot): ShellSharingState {
  const { state } = snapshot;
  const people: SharePerson[] = state.people.map((person) => ({
    webId: person.webId,
    role: person.role === "owner" ? "owner" : person.role,
    ...(person.inherited
      ? {
          inherited: {
            from: person.sources[0] ?? snapshot.resource,
            fromName: person.sources.join(", ") || snapshot.resource,
          },
        }
      : {}),
  }));
  return {
    ...(state.groups ? { groups: state.groups } : {}),
    people,
    general: state.link === "none" ? { mode: "restricted" } : { mode: "link", role: state.link },
    canManage: snapshot.canManage,
    ...(snapshot.canManage ? {} : { grantDisabledReason: snapshot.readOnly ?? READ_ONLY }),
  };
}

export class DriveSharingAdapter implements SharingAdapter {
  get supportsCommenter(): boolean {
    return !!(this.options.supportsCommenter && this.options.load && this.options.apply);
  }
  readonly supportsGeneralCommenter = false;
  private readonly snapshots = new Map<string, SharingSnapshot>();
  private writes = 0;
  constructor(
    private readonly session: SharingSession,
    private readonly options: DriveSharingAdapterOptions = {},
  ) {}

  /** A write is in flight; dismissing the dialog would hide its outcome. */
  get saving(): boolean {
    return this.writes > 0;
  }

  /** The snapshot the dialog shows; writes are conditional on it. */
  snapshot(url: string): SharingSnapshot | undefined {
    return this.snapshots.get(url);
  }

  private store(url: string, snapshot: SharingSnapshot | undefined, message?: string) {
    if (snapshot) this.snapshots.set(url, snapshot);
    else this.snapshots.delete(url);
    this.options.onSnapshot?.(url, snapshot, message);
  }

  async load(url: string, signal: AbortSignal): Promise<ShellSharingState> {
    let snapshot: SharingSnapshot;
    try {
      snapshot = await (this.options.load ?? loadSharing)(this.session, url);
    } catch (reason) {
      // A failed read revokes the previous snapshot's write permission.
      if (!signal.aborted) this.store(url, undefined);
      if (isPartialScope(reason)) {
        if (!signal.aborted) this.options.onPartialScope?.(url);
        // A partial-scope refusal is an SDK error (or Drive's mapping of one): it has a message.
        throw new DriveShareError(
          "unsupported",
          this.options.partialScopeMessage ?? (reason as Error).message,
          { cause: reason },
        );
      }
      if (reason instanceof SharingError)
        throw new DriveShareError("unsupported", reason.message, { cause: reason });
      throw new DriveShareError("network", "Couldn't load sharing. Try again.", { cause: reason });
    }
    signal.throwIfAborted();
    this.store(url, snapshot);
    const state = toShellState(snapshot);
    // A refusal the app knows about (read-only, offline) locks the controls it reloads.
    const blocked = this.options.blocked?.();
    return blocked ? { ...state, canManage: false, grantDisabledReason: blocked } : state;
  }

  async setPerson(
    url: string,
    webId: string,
    role: ShareRole | null,
    opts: ShareWriteOptions & { expires?: Date; purpose?: string } = {},
  ): Promise<void> {
    if (
      opts.expires ||
      opts.purpose ||
      role === "manager" ||
      (role === "commenter" && !this.supportsCommenter)
    )
      throw new ShareError("unsupported");
    const snapshot = this.current(url);
    const before = snapshot.state.people.find((person) => person.webId === webId);
    if (opts.narrowOnly && role && RANK[role] > RANK[before?.role ?? "none"])
      throw new ShareError("would-grant");
    const people = snapshot.state.people
      .filter((person) => person.webId !== webId)
      .map(({ webId, role }) => ({ webId, role }));
    await this.write(
      url,
      snapshot,
      {
        people: role ? [...people, { webId, role }] : people,
        link: snapshot.state.link,
        public: snapshot.state.public,
      },
      opts.signal,
    );
  }

  async setGeneral(
    url: string,
    general: ShellSharingState["general"],
    opts: ShareWriteOptions = {},
  ): Promise<void> {
    if (general.mode === "signed-in" || general.role === "commenter")
      throw new ShareError("unsupported");
    const snapshot = this.current(url);
    const link: SharingState["link"] =
      general.mode === "restricted" ? "none" : (general.role ?? "viewer");
    if (opts.narrowOnly && RANK[link] > RANK[snapshot.state.link])
      throw new ShareError("would-grant");
    await this.write(
      url,
      snapshot,
      {
        people: snapshot.state.people.map(({ webId, role }) => ({ webId, role })),
        link,
        public: link === "none" ? "none" : "viewer",
      },
      opts.signal,
    );
  }

  clearInside(url: string, agent: AgentRef, opts?: InsideOptions) {
    return clearInside([url], agent, this.session, opts);
  }

  /**
   * Save the shown access as it is, e.g. to make an item's parts match. `signal` (the dialog
   * stopped waiting) aborts the save's requests, so a timed-out repair stops writing.
   */
  async repair(url: string, signal?: AbortSignal): Promise<void> {
    const snapshot = this.current(url);
    await this.write(url, snapshot, snapshot.state, signal);
  }

  private current(url: string): SharingSnapshot {
    const blocked = this.options.blocked?.();
    if (blocked) throw new DriveShareError("forbidden", blocked);
    const snapshot = this.snapshots.get(url);
    if (!snapshot) throw new DriveShareError("conflict", RELOAD);
    return snapshot;
  }

  private async write(
    url: string,
    snapshot: SharingSnapshot,
    selection: SharingSelection,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    this.writes += 1;
    const session = this.session;
    let stop: (() => void) | undefined;
    try {
      const transport: SharingSession = signal
        ? {
            ...session,
            fetch: (input, init) => {
              signal.throwIfAborted();
              const other = init?.signal ?? (input instanceof Request && input.signal);
              return session.fetch(input, {
                ...init,
                signal: other ? AbortSignal.any([signal, other]) : signal,
              });
            },
          }
        : session;
      const pending = this.options.apply
        ? this.options.apply(transport, snapshot, selection, signal)
        : applySharing(transport, snapshot, selection);
      // The storage may already have received a write. Release the dialog on
      // timeout even if the transport ignores abort, invalidate the snapshot
      // and never let a late answer replace the result of a subsequent reload.
      const fresh = await (signal
        ? new Promise<SharingSnapshot>((resolve, reject) => {
            pending.then(resolve, reject);
            stop = () => reject(signal.reason);
            if (signal.aborted) stop();
            else signal.addEventListener("abort", stop, { once: true });
          })
        : pending);
      signal?.throwIfAborted();
      this.store(url, fresh);
      if (fresh !== snapshot) this.options.onChanged?.("saved");
    } catch (reason) {
      throw this.failure(url, signal?.aborted ? new SharingRefreshError(reason, false) : reason);
    } finally {
      if (stop) signal?.removeEventListener("abort", stop);
      this.writes -= 1;
    }
  }

  private failure(url: string, reason: unknown): Error {
    if (reason instanceof SharingConflictError) {
      this.store(url, reason.snapshot, reason.message);
      return new DriveShareError("conflict", reason.message, { cause: reason });
    }
    // Part of the selection, or all of it, may be stored: never report "not saved".
    if (reason instanceof SharingIncompleteError) {
      this.store(url, reason.snapshot);
      this.options.onChanged?.("incomplete");
      return new DriveShareError("conflict", reason.message, { cause: reason });
    }
    if (reason instanceof SharingRefreshError) {
      this.store(url, undefined, reason.message);
      this.options.onChanged?.("unconfirmed");
      return new DriveShareError("network", reason.message, { cause: reason });
    }
    if (reason instanceof Error)
      return new DriveShareError("unsupported", reason.message, { cause: reason });
    return new DriveShareError("network", "Couldn't save sharing. Try again.", { cause: reason });
  }
}
