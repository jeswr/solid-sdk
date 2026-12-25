// AUTHORED-BY Claude Opus 5.6
import type { Snapshot } from "../contract";
import { columnToIndex } from "../refs/notation";
import { cellText, sheetsOf } from "./compare";
import type { SheetVersion, VersionHistory } from "./index";

export interface CellPlace {
  sheetId: string;
  /** In A1 notation. Of a range, its first cell counts. */
  cell: string;
}
/** What the cell said in one version: undefined where that version had no such sheet. */
export type CellSaying =
  | { version: SheetVersion; said: string | undefined }
  | { version: SheetVersion; failed: true };

export const firstCell = (range: string): string => range.replace(/:.*$/, "").replaceAll("$", "");

/** What a cell says in a workbook; undefined when the workbook has no such sheet. */
export function cellIn(book: Snapshot, { sheetId, cell }: CellPlace): string | undefined {
  const sheet = sheetsOf(book)[sheetId];
  if (!sheet) return undefined;
  const [, letters, row] = /^([A-Za-z]+)([1-9]\d*)$/.exec(firstCell(cell)) ?? [];
  if (!letters) return "";
  return cellText(sheet.cellData?.[String(Number(row) - 1)]?.[columnToIndex(letters) - 1], book);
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
      saying = { version, said: cellIn(await history.load(version.url), place) };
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
  return here.said !== older.said;
}
