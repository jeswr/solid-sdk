// AUTHORED-BY Claude Opus 5.6
/**
 * Other people's spreadsheets this account has opened on this device, so that the list can offer
 * them again. It holds addresses and names only: opening one asks its own storage as the first
 * time, and nothing is written to either person's.
 */
import { safeHttpIri } from "@jeswr/rdf-serialize";

export interface OpenedWorkbook {
  container: string;
  title: string;
  /** When it was last opened here, in milliseconds. */
  opened: number;
}
const LIMIT = 50;
const TITLE_LIMIT = 200;
const place = (account: string) => `suite.sheets.opened.v1:${account}`;

/** What is stored may be anything, so each entry is checked on the way out. */
function entry(value: unknown): OpenedWorkbook[] {
  const { container, title, opened } = Object(value);
  if (typeof container !== "string" || typeof title !== "string") return [];
  if (!container.endsWith("/") || safeHttpIri(container) !== container) return [];
  return Number.isFinite(opened) ? [{ container, title, opened }] : [];
}

export function openedWorkbooks(account: string): OpenedWorkbook[] {
  try {
    return (JSON.parse(localStorage.getItem(place(account)) ?? "[]") as unknown[]).flatMap(entry);
  } catch {
    // Blocked or damaged device storage: nothing to offer again.
    return [];
  }
}

const save = (account: string, books: OpenedWorkbook[]) => {
  try {
    if (books.length) localStorage.setItem(place(account), JSON.stringify(books.slice(0, LIMIT)));
    else localStorage.removeItem(place(account));
  } catch {
    // The spreadsheet still opens from its link.
  }
  return books;
};

export function forgetWorkbook(account: string, container: string): OpenedWorkbook[] {
  return save(
    account,
    openedWorkbooks(account).filter((book) => book.container !== container),
  );
}

/** Puts a spreadsheet first, under the name it has now. */
export function rememberWorkbook(account: string, container: string, title: string): void {
  const others = openedWorkbooks(account).filter((book) => book.container !== container);
  save(account, [{ container, title: title.slice(0, TITLE_LIMIT), opened: Date.now() }, ...others]);
}
