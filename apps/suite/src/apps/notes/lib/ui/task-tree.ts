// AUTHORED-BY Claude Opus 5.6
/** Checklist rows as a flat list with depths: the one model behind reordering and indenting. */
export interface DepthRow {
  readonly depth: number;
}

/** The row after the last descendant of the row at `index`. */
export function blockEnd(rows: readonly DepthRow[], index: number): number {
  const depth = (rows[index] as DepthRow).depth;
  let end = index + 1;
  while (end < rows.length && (rows[end] as DepthRow).depth > depth) end += 1;
  return end;
}

/** No row may sit more than one level below the row before it, and the first is never indented. */
export function levelRows<T extends DepthRow>(rows: readonly T[]): T[] {
  let previous = -1;
  return rows.map((row) => {
    const depth = Math.max(0, Math.min(row.depth, previous + 1));
    previous = depth;
    return depth === row.depth ? row : { ...row, depth };
  });
}

/**
 * Move a row and its nested rows in front of the row now at `before` (or to the end), at `depth`.
 * A target inside the moved rows only changes their depth.
 */
export function moveRows<T extends DepthRow>(
  rows: readonly T[],
  from: number,
  before: number,
  depth: number,
): T[] {
  const end = blockEnd(rows, from);
  const target = before > from && before < end ? from : before;
  const shift = depth - (rows[from] as T).depth;
  const block = rows.slice(from, end).map((row) => ({ ...row, depth: row.depth + shift }));
  const rest = [...rows.slice(0, from), ...rows.slice(end)];
  const at = target >= end ? target - (end - from) : target;
  rest.splice(at, 0, ...block);
  return levelRows(rest);
}

export type RowStep = "up" | "down" | "indent" | "outdent";

/** One keyboard step of the row at `index`, or undefined when there is nowhere to go. */
export function stepRows<T extends DepthRow>(
  rows: readonly T[],
  index: number,
  step: RowStep,
): { rows: T[]; index: number } | undefined {
  const { depth } = rows[index] as T;
  const end = blockEnd(rows, index);
  if (step === "indent" || step === "outdent") {
    const above = rows[index - 1];
    const next = depth + (step === "indent" ? 1 : -1);
    if (next < 0 || (step === "indent" && (!above || next > above.depth + 1))) return undefined;
    return { rows: moveRows(rows, index, index, next), index };
  }
  if (step === "up") {
    if (index === 0) return undefined;
    // Pass the whole item above, with what is nested in it, unless this row is nested in it too.
    let target = index - 1;
    while (target > 0 && (rows[target] as T).depth > depth) target -= 1;
    return { rows: moveRows(rows, index, target, depth), index: target };
  }
  if (end >= rows.length) return undefined;
  const after = blockEnd(rows, end);
  const moved = moveRows(rows, index, after, depth);
  return { rows: moved, index: after - (end - index) };
}
