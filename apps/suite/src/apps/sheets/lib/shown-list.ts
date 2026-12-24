// AUTHORED-BY Claude Opus 5.6
import type { WorkbookSummary } from "./contract";

/** What each account's list last showed, so coming back to it doesn't start from nothing. */
const lists = new Map<string, readonly WorkbookSummary[]>();

export const shownList = {
  get: (account: string) => lists.get(account),
  set: (account: string, rows: readonly WorkbookSummary[]) => void lists.set(account, rows),
  /** A deleted spreadsheet must not be there for a moment when the list opens. */
  drop(container: string) {
    for (const [account, rows] of lists)
      lists.set(
        account,
        rows.filter((row) => row.container !== container),
      );
  },
};
