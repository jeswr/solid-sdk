// AUTHORED-BY Claude Opus 5.5
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import {
  ShareError,
  type ShareRole,
  type SharingAdapter,
  type SharingState,
} from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";
import type { Board } from "./drawing-io";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];

/** The one canvas that is shared with a board: `<id>.excalidraw` beside its `<id>.ttl`. */
export const canvasOf = (descriptor: string) => descriptor.replace(/\.ttl$/, ".excalidraw");
const LINK = "anyone with the link";
/** Whether a board can be shared: storage that names files itself can't say which are its own. */
export const canShare = ({ descriptor, blob }: Pick<Board, "descriptor" | "blob">) =>
  descriptor.endsWith(".ttl") && blob === canvasOf(descriptor);

/**
 * Shares one board with its canvas file through the shell's {@link DependentSharingAdapter}
 * (sst-af5c): a board is a descriptor document plus a canvas (`.excalidraw`) the descriptor
 * names, and a reader needs both. A grant first widens the canvas, then the descriptor; a
 * revocation narrows the descriptor first, then the canvas.
 *
 * The shell's adapter only ever gives viewer access to a dependent. Drawing on a board writes its
 * canvas, so an editor is given that here, before the board itself is widened.
 *
 * A co-editor can change which canvas a descriptor names, so only the canvas with the board's own
 * file name is ever shared with it.
 */
export class BoardSharingAdapter extends DependentSharingAdapter {
  private readonly files: SharingAdapter;
  private readonly board: string;
  /** Canvases that could not be put back after a change that failed, by who was let in. */
  private readonly loose = new Map<string, Set<string>>();
  constructor(
    board: Pick<Board, "descriptor" | "blob">,
    session: Session,
    access: SharingAdapter = new VerifiedWacSharingAdapter(session),
  ) {
    super(
      {
        target: board.descriptor,
        dependents: [board.blob],
        storage: new URL(".", board.descriptor).href,
        dependentAllowed: (url) => canShare(board) && url === canvasOf(board.descriptor),
        noun: "Canvas",
      },
      access,
    );
    this.files = access;
    this.board = board.descriptor;
  }
  override async load(...args: Parameters<DependentSharingAdapter["load"]>) {
    const state = await super.load(...args);
    if (!this.loose.size) return state;
    const warning = `Someone may still be able to change the drawing: ${[...new Set([...this.loose.values()].flatMap((urls) => [...urls]))].join(", ")}`;
    return { ...state, updateWarning: state.updateWarning ?? warning };
  }
  /**
   * Lets a new editor write the canvas, then shares the board. The policy is read first, as the
   * write is based on it. When the board can't be shared the canvas goes back to how it was, since
   * the owner sees only the board's people and could not tell that someone may write it.
   */
  private async widenCanvases(
    who: string,
    needed: (state: SharingState) => boolean,
    widen: (url: string) => Promise<void>,
    restore: (url: string, before: SharingState) => Promise<void>,
    share: () => Promise<void>,
    signal: AbortSignal = new AbortController().signal,
  ) {
    const widened: [string, SharingState][] = [];
    for (const url of this.dependents) {
      const state = await this.files.load(url, signal);
      if (state.readOnly || !state.canManage) throw new ShareError("dependents-unavailable");
      if (needed(state)) widened.push([url, state]);
    }
    try {
      for (const [url] of widened) await widen(url);
      await share();
    } catch (error) {
      // An answer that got lost can hide a change that was made.
      const board = await this.files
        .load(this.board, new AbortController().signal)
        .catch(() => null);
      if (!board || needed(board))
        for (const [url, before] of widened)
          await restore(url, before).catch(() =>
            this.loose.set(who, (this.loose.get(who) ?? new Set()).add(url)),
          );
      throw error;
    }
  }
  /** Tries again to take back what could not be, and keeps the warning about any that is left. */
  private async settle(who: string, narrow: (url: string) => Promise<void>) {
    const left = this.loose.get(who);
    if (!left) return;
    for (const url of left)
      await narrow(url).then(
        () => left.delete(url),
        () => {},
      );
    if (!left.size) this.loose.delete(who);
  }
  override async setPerson(...args: Parameters<DependentSharingAdapter["setPerson"]>) {
    const [url, webId, role, options] = args;
    if (role === "editor" && !options?.narrowOnly) {
      // Checked before any write: a board that can't be shared leaves its canvas as it was.
      await this.load(url, options?.signal ?? new AbortController().signal);
      await this.widenCanvases(
        webId,
        ({ people }) => people.find((person) => person.webId === webId)?.role !== "editor",
        (canvas) => this.files.setPerson(canvas, webId, "editor", options),
        (canvas, { people }) => {
          const role = people.find((person) => person.webId === webId)?.role;
          return this.files.setPerson(canvas, webId, (role as ShareRole) ?? null, {
            narrowOnly: true,
          });
        },
        () => super.setPerson(...args),
        options?.signal,
      );
    } else await super.setPerson(...args);
    if (role === "viewer")
      await this.settle(webId, (canvas) =>
        this.files.setPerson(canvas, webId, "viewer", { narrowOnly: true }),
      );
    else this.loose.delete(webId);
  }
  override async setGeneral(...args: Parameters<DependentSharingAdapter["setGeneral"]>) {
    const [url, general, options] = args;
    if (general.mode === "link" && general.role === "editor" && !options?.narrowOnly) {
      await this.load(url, options?.signal ?? new AbortController().signal);
      await this.widenCanvases(
        LINK,
        (state) => state.general.mode !== "link" || state.general.role !== "editor",
        (canvas) => this.files.setGeneral(canvas, general, options),
        (canvas, before) => this.files.setGeneral(canvas, before.general, { narrowOnly: true }),
        () => super.setGeneral(...args),
        options?.signal,
      );
    } else await super.setGeneral(...args);
    if (general.mode === "link" && general.role !== "editor")
      await this.settle(LINK, (canvas) =>
        this.files.setGeneral(canvas, general, { narrowOnly: true }),
      );
    else this.loose.delete(LINK);
  }
}
