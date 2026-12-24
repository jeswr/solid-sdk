// AUTHORED-BY Claude Opus 5.6
import { shareRoleRank } from "@jeswr/suite-ui/sharing";
import { ShareError, type SharingAdapter, type SharingState } from "../../../shell/share/types";
import type { CommentAccess, CommentRole, CommentRoles } from "./data/comment-access";

const commentRole = (role: string | null): CommentRole | undefined =>
  role === "commenter" || role === "editor" ? role : undefined;

/**
 * Shares a presentation's comments along with it. Someone who can comment can view the
 * presentation itself, and add to its comments; the presentation's own access rules know
 * viewers and editors only. Viewers, and people with just the link, don't see comments.
 */
export class CommentSharingAdapter implements SharingAdapter {
  readonly supportsCommenter = true;
  readonly supportsGeneralCommenter = false;
  /** Removed from the presentation while the comments' access couldn't be read. */
  private readonly unsure = new Set<string>();
  constructor(
    private readonly deck: SharingAdapter,
    private readonly comments: Pick<CommentAccess, "read" | "write">,
  ) {}
  async load(url: string, signal: AbortSignal): Promise<SharingState> {
    return (await this.both(url, signal)).state;
  }
  /** `known` is false when the comments' own access couldn't be read. */
  private async both(url: string, signal: AbortSignal) {
    const state = await this.deck.load(url, signal);
    let roles: CommentRoles;
    try {
      roles = await this.comments.read();
    } catch {
      signal.throwIfAborted();
      const grantDisabledReason =
        state.grantDisabledReason ??
        "Access to the comments couldn't be checked. You can still remove people.";
      const { unsure } = this;
      const updateWarning = unsure.size
        ? `${[...unsure].join(", ")} may still see the comments. Open Share again later to check.`
        : undefined;
      return {
        known: false,
        state: { ...state, grantDisabledReason, ...(updateWarning ? { updateWarning } : {}) },
      };
    }
    this.unsure.clear();
    const people = state.people.map((person) =>
      person.role === "viewer" && roles.get(person.webId) === "commenter"
        ? { ...person, role: "commenter" as const }
        : person,
    );
    const left = [...roles.keys()].filter(
      (webId) => !people.some((person) => person.webId === webId),
    );
    const updateWarning = [
      state.updateWarning,
      left.length &&
        `Some people can still see the comments, but not the presentation: ${left.join(", ")}. This is put right the next time you change who has access.`,
    ]
      .filter(Boolean)
      .join(" ");
    return {
      known: true,
      state: { ...state, people, ...(updateWarning ? { updateWarning } : {}) },
    };
  }
  async setPerson(...[url, webId, role, opts]: Parameters<SharingAdapter["setPerson"]>) {
    const signal = opts?.signal ?? new AbortController().signal;
    const { known, state } = await this.both(url, signal);
    const deck = () =>
      this.deck.setPerson(url, webId, role === "commenter" ? "viewer" : role, opts);
    if (!known) {
      if (role !== null) throw new ShareError("dependents-unavailable");
      await deck();
      this.unsure.add(webId);
      return;
    }
    const before = state.people.find((person) => person.webId === webId)?.role;
    const wanted = new Map<string, CommentRole>();
    for (const person of [
      ...state.people.filter((entry) => entry.webId !== webId),
      { webId, role },
    ]) {
      const held = commentRole(person.role);
      if (held) wanted.set(person.webId, held);
    }
    const comments = () => this.comments.write(wanted);
    // Whoever loses access loses the comments first, and whoever gains it gets them last: a step
    // that fails is then still there to be done again.
    const narrows = before && (role === null || shareRoleRank[role] <= shareRoleRank[before]);
    for (const step of narrows ? [comments, deck] : [deck, comments]) {
      signal.throwIfAborted();
      await step();
    }
  }
  setGeneral(...change: Parameters<SharingAdapter["setGeneral"]>) {
    return this.deck.setGeneral(...change);
  }
}
