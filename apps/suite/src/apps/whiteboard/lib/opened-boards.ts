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
  /** When it was last opened, in milliseconds. */
  opened: number;
}
const PREFIX = "whiteboard.opened.v1:";
const MOST = 50;

export class OpenedBoards {
  private readonly key: string;
  constructor(
    private readonly webId: string,
    private readonly root: string,
  ) {
    this.key = `${PREFIX}${encodeURIComponent(webId)}:${encodeURIComponent(root)}`;
  }
  list(): OpenedBoard[] {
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
    return this.keep([{ url, title, opened }, ...this.list().filter((board) => board.url !== url)]);
  }
  forget(url: string): OpenedBoard[] {
    return this.keep(this.list().filter((board) => board.url !== url));
  }
  /** Whether this browser holds changes to it that its pod has not taken. */
  unsent(url: string): boolean {
    try {
      return new BoardDrafts(localStorage, this.webId, url).read().some(({ id }) => id === url);
    } catch {
      // Browser storage is blocked.
      return false;
    }
  }
}
