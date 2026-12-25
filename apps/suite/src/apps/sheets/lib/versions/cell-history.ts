// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { Snapshot } from "../contract";
import { columnToIndex } from "../refs/notation";
import { cellText, entryAt, sheetsOf } from "./compare";
import type { SheetVersion, VersionHistory } from "./index";

export interface CellPlace {
  sheetId: string;
  /** In A1 notation. Of a range, its first cell counts. */
  cell: string;
}
/** What the cell said in one version: undefined where that version had no such sheet. */
interface Reading {
  said: string | undefined;
  /** The unrounded number when a format would hide an edit. */
  entered?: string;
}
export type CellSaying =
  | (Reading & { version: SheetVersion })
  | { version: SheetVersion; failed: true };

export const firstCell = (range: string): string => range.replace(/:.*$/, "").replaceAll("$", "");

/** What a cell says in a workbook; undefined when the workbook has no such sheet. */
function reading(book: Snapshot, { sheetId, cell }: CellPlace): Reading {
  const sheets = sheetsOf(book);
  const sheet = Object.hasOwn(sheets, sheetId) ? sheets[sheetId] : undefined;
  if (!sheet) return { said: undefined };
  const [, letters, row] = /^([A-Za-z]+)([1-9]\d*)$/.exec(firstCell(cell)) ?? [];
  if (!letters) return { said: "" };
  const entry = entryAt(sheet, Number(row) - 1, columnToIndex(letters) - 1);
  const said = cellText(entry, book);
  if (typeof entry?.v === "number" && !entry.f && entry.t !== 3 && said !== String(entry.v))
    return { said, entered: String(entry.v) };
  return { said };
}

export function cellIn(book: Snapshot, place: CellPlace): string | undefined {
  const { said, entered } = reading(book, place);
  return entered ? `${said} (${entered})`.trim() : said;
}

/**
 * Reads the cell from each of these versions. One at a time: each version is a whole workbook,
 * and only one is held. A version that can't be read doesn't hide the others.
 */
export async function readCell(
  history: Pick<VersionHistory, "load">,
  versions: readonly SheetVersion[],
  place: CellPlace,
  found: (saying: CellSaying) => void,
  signal: AbortSignal,
): Promise<void> {
  for (const version of versions) {
    let saying: CellSaying;
    try {
      saying = { version, ...reading(await history.load(version.url), place) };
    } catch {
      saying = { version, failed: true };
    }
    if (signal.aborted) return;
    found(saying);
  }
}

/** Whether the cell said something else in the version before this one, once both are known. */
export function changedHere(sayings: readonly CellSaying[], index: number): boolean {
  const here = sayings[index];
  const older = sayings.slice(index + 1).find((saying) => !("failed" in saying));
  if (!here || !older || "failed" in here || "failed" in older) return false;
  return (here.entered ?? here.said) !== (older.entered ?? older.said);
}
