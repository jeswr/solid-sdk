// AUTHORED-BY Claude Opus 5.6
import type { Snapshot } from "../contract";

interface Cell {
  f?: string | null;
  v?: unknown;
}
interface Sheet {
  name?: string;
  cellData?: Record<string, Record<string, Cell | null>>;
}

const sheetsOf = (book: Snapshot) => (book.sheets ?? {}) as Record<string, Sheet>;

/** What each filled cell says: its formula, or else its value. A format alone says nothing. */
function filled(sheet: Sheet | undefined): Map<string, string> {
  const cells = new Map<string, string>();
  for (const [row, columns] of Object.entries(sheet?.cellData ?? {}))
    for (const [column, cell] of Object.entries(columns)) {
      const said = cell?.f || (cell?.v ?? "");
      if (said !== "") cells.set(`${row},${column}`, String(said));
    }
  return cells;
}

/** How a version differs from the spreadsheet now, in a line a person can choose by. */
export function compareWithNow(version: Snapshot, now: Snapshot): string {
  const [before, after] = [sheetsOf(version), sheetsOf(now)];
  const names: string[] = [];
  let different = 0;
  for (const id of new Set([...Object.keys(after), ...Object.keys(before)])) {
    const [old, current] = [filled(before[id]), filled(after[id])];
    let count = 0;
    for (const at of new Set([...old.keys(), ...current.keys()]))
      if (old.get(at) !== current.get(at)) count++;
    if (count) names.push((after[id] ?? before[id])?.name ?? "Sheet");
    different += count;
  }
  if (!different) return "Every cell says the same as now.";
  const cells = different === 1 ? "1 cell is" : `${different.toLocaleString("en-GB")} cells are`;
  const more = names.length - 3;
  const where = [...names.slice(0, 3), ...(more > 0 ? [`${more} more`] : [])];
  const last = where.pop() as string;
  return `${cells} different now, in ${where.length ? `${where.join(", ")} and ${last}` : last}.`;
}
