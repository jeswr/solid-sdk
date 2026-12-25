// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { WorkbookSummary } from "./contract";

/** What each account's list last showed, so coming back to it doesn't start from nothing. */
const lists = new Map<string, readonly WorkbookSummary[]>();

export const shownList = {
  get: (account: string) => lists.get(account),
  set: (account: string, rows: readonly WorkbookSummary[]) => void lists.set(account, rows),
  /** What a spreadsheet was called there, for its page to show while it opens. */
  title(container: string, account?: string) {
    if (account !== undefined)
      return lists.get(account)?.find((row) => row.container === container)?.title;
    for (const rows of lists.values())
      for (const row of rows) if (row.container === container) return row.title;
    return undefined;
  },
  forget: (account: string) => lists.delete(account),
  /** A deleted spreadsheet must not be there for a moment when the list opens. */
  drop(container: string) {
    for (const [account, rows] of lists)
      lists.set(
        account,
        rows.filter((row) => row.container !== container),
      );
  },
};
