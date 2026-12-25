// AUTHORED-BY Claude Opus 5.6
/** Rows that repeat an earlier one. Capitals make no difference, as in pivot tables. */
export function duplicateRows(rows: readonly (readonly unknown[])[]): number[] {
  const seen = new Set<string>();
  const found: number[] = [];
  for (const [at, cells] of rows.entries()) {
    // Empty rows inside a table are gaps, not repeats of each other.
    if (cells.every((cell) => cell === null || cell === undefined || cell === "")) continue;
    const key = JSON.stringify(
      cells.map((cell) => (typeof cell === "string" ? cell.toLowerCase() : (cell ?? ""))),
    );
    if (seen.has(key)) found.push(at);
    else seen.add(key);
  }
  return found;
}

/** Text without spaces round it, and with single spaces in it. Line breaks stay. */
export const trimmed = (text: string) =>
  text
    .replace(/[^\S\r\n]+/g, " ")
    .replace(/ ?(\r?\n) ?/g, "$1")
    .trim();
