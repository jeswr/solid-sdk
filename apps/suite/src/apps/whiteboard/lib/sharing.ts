// AUTHORED-BY Claude Opus 5.5
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import { ShareError, type SharingAdapter, type SharingState } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";
import type { Board } from "./drawing-io";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];

/** The one canvas that is shared with a board: `<id>.excalidraw` beside its `<id>.ttl`. */
export const canvasOf = (descriptor: string) => descriptor.replace(/\.ttl$/, ".excalidraw");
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
  }
  /** Lets a new editor write the canvas. The policy is read first, as the write is based on it. */
  private async widenCanvases(
    needed: (state: SharingState) => boolean,
    widen: (url: string) => Promise<void>,
    signal: AbortSignal = new AbortController().signal,
  ) {
    for (const url of this.dependents) {
      const state = await this.files.load(url, signal);
      if (state.readOnly || !state.canManage) throw new ShareError("dependents-unavailable");
      if (needed(state)) await widen(url);
    }
  }
  override async setPerson(...args: Parameters<DependentSharingAdapter["setPerson"]>) {
    const [url, webId, role, options] = args;
    if (role === "editor" && !options?.narrowOnly) {
      // Checked before any write: a board that can't be shared leaves its canvas as it was.
      await this.load(url, options?.signal ?? new AbortController().signal);
      await this.widenCanvases(
        ({ people }) => people.find((person) => person.webId === webId)?.role !== "editor",
        (canvas) => this.files.setPerson(canvas, webId, "editor", options),
        options?.signal,
      );
    }
    await super.setPerson(...args);
  }
  override async setGeneral(...args: Parameters<DependentSharingAdapter["setGeneral"]>) {
    const [url, general, options] = args;
    if (general.mode === "link" && general.role === "editor" && !options?.narrowOnly) {
      await this.load(url, options?.signal ?? new AbortController().signal);
      await this.widenCanvases(
        (state) => state.general.mode !== "link" || state.general.role !== "editor",
        (canvas) => this.files.setGeneral(canvas, general, options),
        options?.signal,
      );
    }
    await super.setGeneral(...args);
  }
}
