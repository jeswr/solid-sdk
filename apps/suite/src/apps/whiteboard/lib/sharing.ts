// AUTHORED-BY Claude Opus 5.5
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import type { SharingAdapter } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";
import type { Board } from "./drawing-io";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];

/**
 * Shares one board with its canvas file through the shell's {@link DependentSharingAdapter}
 * (sst-af5c): a board is a descriptor document plus a canvas (`.excalidraw`) the descriptor
 * names, and a reader needs both. A grant first gives every reader view access to the canvas,
 * then widens the descriptor; a revocation narrows the descriptor first, then the canvas.
 * The descriptor names its canvas and a co-editor can change it, so only a canvas file in the
 * board's own folder (not a folder, never the descriptor) is ever shared with it.
 *
 * Not wired to any Share button yet. Two limits must be resolved before it is (dec16 review L6
 * and security L6):
 * - Roles: the shell adapter grants every dependent Viewer, so an Editor of the board could
 *   write the descriptor but not save the canvas. Boards need the dependent to follow the
 *   target's role, which needs a per-dependent role option in `DependentSharingAdapter`.
 * - Binding: every board's descriptor and canvas live in one folder, so "the board's own
 *   folder" admits any other board's `.excalidraw`. A co-editor who repoints the descriptor
 *   could make the owner's next share grant view of another board's canvas. The caller must
 *   pass the canvas its own session created or last wrote for this board (from the owner's
 *   board record), not the one the descriptor currently names.
 */
export class BoardSharingAdapter extends DependentSharingAdapter {
  constructor(
    board: Pick<Board, "descriptor" | "blob">,
    session: Session,
    access: SharingAdapter = new VerifiedWacSharingAdapter(session),
  ) {
    const folder = new URL(".", board.descriptor).href;
    super(
      {
        target: board.descriptor,
        dependents: [board.blob],
        storage: folder,
        dependentAllowed: (url) =>
          new URL(".", url).href === folder && /\.excalidraw$/i.test(new URL(url).pathname),
        noun: "Canvas",
      },
      access,
    );
  }
}
