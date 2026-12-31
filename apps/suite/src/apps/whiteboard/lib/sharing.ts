// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import { wacView } from "../../../lib/wac-view";
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import {
  ShareError,
  type ShareRole,
  type SharingAdapter,
  type SharingState,
} from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";
import type { Board } from "./drawing-io";
import { remarksOf } from "./remarks";
import { setVersionAccess } from "./version-access";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];

/** The one canvas that is shared with a board: `<id>.excalidraw` beside its `<id>.ttl`. */
export const canvasOf = (descriptor: string) => descriptor.replace(/\.ttl$/, ".excalidraw");
const LINK = "anyone with the link";
/** Whether a board can be shared: storage that names files itself can't say which are its own. */
export const canShare = ({ descriptor, blob }: Pick<Board, "descriptor" | "blob">) =>
  descriptor.endsWith(".ttl") && blob === canvasOf(descriptor);

/**
 * One board's access, together with that of the folder that people who only view it leave their
 * comments in. The board's file and the folder have access documents of their own, and
 * {@link VerifiedWacSharingAdapter} keeps the two in step once both are there. Everything else
 * goes through `files`.
 */
class BoardWithRemarks implements SharingAdapter {
  private talk: SharingAdapter | undefined;
  constructor(
    private readonly board: string,
    private readonly session: Session,
    private readonly files: SharingAdapter,
  ) {}
  /** Whether there is a place for comments, which is known once the board has been loaded. */
  get ready() {
    return this.talk !== undefined;
  }
  private async prepare(signal: AbortSignal) {
    if (this.talk) return;
    const folder = remarksOf(this.board);
    const fetch = wacView(this.session.fetch, this.session.storageUrl);
    const { status } = await fetch(folder, { method: "HEAD", cache: "no-store", signal });
    if (status === 404) {
      // A board that can't be shared needs no folder.
      await this.files.load(this.board, signal);
      const made = await fetch(folder, {
        method: "PUT",
        headers: {
          "content-type": "text/turtle",
          "if-none-match": "*",
          link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
        signal,
      });
      if (!made.ok && made.status !== 412) return;
    }
    // Gives a folder without an access document its own, for its owner alone. One that has it is
    // read together with the board: on its own it is not one that sharing understands.
    // Rules that can't be read stop the sharing: taking someone off the board would leave them here.
    const own = await fetch(`${folder}.acl`, { method: "HEAD", cache: "no-store", signal });
    if (!own.ok && own.status !== 404) throw new ShareError("dependents-unavailable");
    if (own.status === 404)
      try {
        await this.files.load(folder, signal);
      } catch {
        // Its access can't be told apart from that of the boards folder. Nobody has been let into it
        // to comment, so the board is shared without that.
        signal.throwIfAborted();
        return;
      }
    this.talk = new VerifiedWacSharingAdapter({ ...this.session, commentsUrl: folder });
  }
  private at(url: string) {
    return (url === this.board && this.talk) || this.files;
  }
  async load(url: string, signal: AbortSignal) {
    // Before there is a folder nobody can have been let into it, so a pod that won't make one
    // still shares its boards.
    if (url === this.board) await this.prepare(signal);
    return this.at(url).load(url, signal);
  }
  setPerson(...args: Parameters<SharingAdapter["setPerson"]>) {
    return this.at(args[0]).setPerson(...args);
  }
  setGeneral(...args: Parameters<SharingAdapter["setGeneral"]>) {
    return this.at(args[0]).setGeneral(...args);
  }
}
/**
 * Shares one board with its canvas file through the shell's {@link DependentSharingAdapter}
 * (sst-af5c): a board is a descriptor document plus a canvas (`.excalidraw`) the descriptor
 * names, and a reader needs both. A grant first widens the canvas, then the descriptor; a
 * revocation narrows the descriptor first, then the canvas.
 *
 * The shell's adapter only ever gives viewer access to a dependent. Drawing on a board writes its
 * canvas, so an editor is given that here, before the board itself is widened.
 *
 * Someone who may comment views the board and may add to its folder of comments. An editor gets
 * the folder too, to see what is waiting there and take it into the board.
 *
 * A co-editor can change which canvas a descriptor names, so only the canvas with the board's own
 * file name is ever shared with it.
 */
export class BoardSharingAdapter extends DependentSharingAdapter {
  private readonly files: SharingAdapter;
  private readonly remarks: BoardWithRemarks | undefined;
  private readonly board: string;
  private readonly session: Session;
  private readonly uncertain = new Set<string>();
  /** Canvases that could not be put back after a change that failed, by who was let in. */
  private readonly loose = new Map<string, Set<string>>();
  constructor(board: Pick<Board, "descriptor" | "blob">, session: Session, files?: SharingAdapter) {
    const plain = files ?? new VerifiedWacSharingAdapter(session);
    const remarks = files ? undefined : new BoardWithRemarks(board.descriptor, session, plain);
    const access = remarks ?? plain;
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
    this.remarks = remarks;
    this.board = board.descriptor;
    this.session = session;
  }
  override async load(...args: Parameters<DependentSharingAdapter["load"]>) {
    const state = await super.load(...args);
    if (this.uncertain.size)
      state.updateWarning ??=
        "The pod couldn’t confirm who can add earlier drawings. Check access to the versions folder in your pod.";
    this.supportsCommenter = this.remarks?.ready ?? false;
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
  private async roleOf(webId: string, signal: AbortSignal = new AbortController().signal) {
    const { people } = await this.files.load(this.board, signal);
    return people.find((person) => person.webId === webId)?.role as ShareRole | undefined;
  }
  /** Lets someone who may see the board add comments to it. */
  private async letComment(
    webId: string,
    options: Parameters<DependentSharingAdapter["setPerson"]>[3],
  ) {
    const before = await this.roleOf(webId, options?.signal);
    if (before === "commenter") return;
    // Less than drawing on the board, but more than anything else.
    if (options?.narrowOnly && before !== "editor") throw new ShareError("would-grant");
    if (before !== "viewer") await this.setPerson(this.board, webId, "viewer", options);
    await this.files.setPerson(this.board, webId, "commenter", {
      ...(options?.signal && { signal: options.signal }),
    });
  }
  /** Shares the board with an editor, who may also see and add to the comments beside it. */
  private async shareWithEditor(args: Parameters<DependentSharingAdapter["setPerson"]>) {
    const [, webId, , options] = args;
    if (!this.supportsCommenter) return super.setPerson(...args);
    const before = await this.roleOf(webId, options?.signal);
    try {
      // The folder's access is left as it is when a commenter becomes an editor.
      if (before !== "editor" && before !== "commenter")
        await this.files.setPerson(this.board, webId, "commenter", options);
      await super.setPerson(...args);
    } catch (error) {
      if (before !== "editor")
        await this.files
          .setPerson(this.board, webId, before ?? null, { narrowOnly: true })
          .catch(() => {});
      throw error;
    }
  }
  override async setPerson(...args: Parameters<DependentSharingAdapter["setPerson"]>) {
    const [url, webId, role, options] = args;
    if (role === "commenter" && this.supportsCommenter && url === this.board)
      return this.letComment(webId, options);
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
        () => this.shareWithEditor(args),
        options?.signal,
      );
    } else await super.setPerson(...args);
    // Only a successful, explicit invitation grants Append. Never let a
    // problem with a history folder prevent taking the board itself back.
    if (this.remarks && !(role === "editor" && options?.narrowOnly)) {
      try {
        // After the board itself is withdrawn, finish taking access back
        // even if closing Share cancelled its original request.
        const signal = (role === "editor" && options?.signal) || new AbortController().signal;
        await setVersionAccess(
          this.session,
          this.board,
          webId,
          role === "editor",
          signal,
          async (check) => (await this.roleOf(webId, check)) === "editor",
        );
        this.uncertain.delete(webId);
      } catch {
        this.uncertain.add(webId);
      }
    }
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
