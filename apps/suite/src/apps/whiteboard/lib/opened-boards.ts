// AUTHORED-BY Claude Opus 5.6
/**
 * The boards in other people's pods that this account has opened on this device, so they can be
 * found without their link. Only addresses and names: opening one still asks its pod.
 */
import { BoardDrafts } from "./drafts";
import { sharedBoardFiles } from "./shared-board";

export interface OpenedBoard {
  url: string;
  title: string;
  /** When it was last opened, in milliseconds, if this browser still knows. */
  opened: number | null;
}
const PREFIX = "whiteboard.opened.v1:";
const DRAFTS = "whiteboard.drafts.v1:";
const MOST = 50;

export class OpenedBoards {
  private readonly key: string;
  constructor(
    private readonly webId: string,
    private readonly root: string,
  ) {
    this.key = `${PREFIX}${encodeURIComponent(webId)}:${encodeURIComponent(root)}`;
  }
  /** With the boards whose changes only this browser has, though the rest goes at sign-out. */
  list(): OpenedBoard[] {
    const boards = this.stored();
    return [...boards, ...this.unsentBeside(new Set(boards.map(({ url }) => url)))];
  }
  private unsentBeside(known: ReadonlySet<string>): OpenedBoard[] {
    try {
      const own = `${DRAFTS}${encodeURIComponent(this.webId)}:`;
      const urls = new Set<string>();
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) as string;
        // A draft of someone else's board is kept under that board's own address.
        if (key.startsWith(own))
          urls.add(decodeURIComponent(key.slice(own.length).split(":")[0] as string));
      }
      return [...urls]
        .filter((url) => !known.has(url) && sharedBoardFiles(url, this.root) !== null)
        .flatMap((url) => {
          const draft = this.draftOf(url);
          return draft ? [{ url, title: draft.title, opened: null }] : [];
        });
    } catch {
      return [];
    }
  }
  private draftOf(url: string) {
    return new BoardDrafts(localStorage, this.webId, url).read().find(({ id }) => id === url);
  }
  private stored(): OpenedBoard[] {
    try {
      const stored = JSON.parse(localStorage.getItem(this.key) ?? "[]") as OpenedBoard[];
      return stored
        .filter(
          (entry) =>
            typeof entry?.url === "string" &&
            sharedBoardFiles(entry.url, this.root) !== null &&
            typeof entry.title === "string" &&
            Number.isFinite(entry.opened),
        )
        .slice(0, MOST);
    } catch {
      // Browser storage is blocked, or holds something else.
      return [];
    }
  }
  private keep(boards: OpenedBoard[]): OpenedBoard[] {
    try {
      localStorage.setItem(this.key, JSON.stringify(boards.slice(0, MOST)));
    } catch {
      // The board still opens from its link.
    }
    return this.list();
  }
  /** Puts a board first. */
  remember(url: string, title: string, opened = Date.now()): OpenedBoard[] {
    return this.keep([
      { url, title, opened },
      ...this.stored().filter((board) => board.url !== url),
    ]);
  }
  forget(url: string): OpenedBoard[] {
    return this.keep(this.stored().filter((board) => board.url !== url));
  }
  /** Whether this browser holds changes to it that its pod has not taken. */
  unsent(url: string): boolean {
    try {
      return this.draftOf(url) !== undefined;
    } catch {
      // Browser storage is blocked.
      return false;
    }
  }
}
