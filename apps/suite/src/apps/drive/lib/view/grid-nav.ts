// AUTHORED-BY Claude Opus 5.5
/**
 * Arrow Up/Down in a grouped grid (04-drive §2.2, Recent day groups): each section is its own
 * grid, so a step of one row cannot be counted on the flattened list once a section's last row
 * is partly filled. These steps stay in the card's column, crossing into the next or previous
 * section's grid with that grid's own column count.
 */

export interface GridSection {
  /** Cards in this section. */
  readonly size: number;
  /** Columns its grid renders (at least 1). */
  readonly columns: number;
}

/**
 * The flattened index one row below (`direction` 1) or above (-1) `index`; `index` itself when
 * there is no row that way. Empty sections are skipped.
 */
export function gridRowStep(
  sections: readonly GridSection[],
  index: number,
  direction: 1 | -1,
): number {
  let start = 0;
  let current = -1;
  for (let s = 0; s < sections.length; s += 1) {
    const size = (sections[s] as GridSection).size;
    if (index >= start && index < start + size) {
      current = s;
      break;
    }
    start += size;
  }
  if (current < 0) return index;
  const here = sections[current] as GridSection;
  const columns = Math.max(1, here.columns);
  const position = index - start;
  const column = position % columns;
  const row = Math.floor(position / columns);
  const lastRow = Math.floor((here.size - 1) / columns);
  if (direction === 1 && row < lastRow)
    return start + Math.min((row + 1) * columns + column, here.size - 1);
  if (direction === -1 && row > 0) return start + (row - 1) * columns + column;
  // Cross into the nearest non-empty section that way.
  let offset = start;
  if (direction === 1) {
    offset += here.size;
    for (let s = current + 1; s < sections.length; s += 1) {
      const next = sections[s] as GridSection;
      if (next.size > 0)
        return offset + Math.min(column, Math.max(1, next.columns) - 1, next.size - 1);
    }
    return index;
  }
  for (let s = current - 1; s >= 0; s -= 1) {
    const previous = sections[s] as GridSection;
    offset -= previous.size;
    if (previous.size === 0) continue;
    const width = Math.max(1, previous.columns);
    const last = Math.floor((previous.size - 1) / width) * width;
    return offset + Math.min(last + column, previous.size - 1);
  }
  return index;
}
