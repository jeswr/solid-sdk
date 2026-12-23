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

/**
 * No row may sit more than one level below the row it is nested in, and the first is never
 * indented. Rows that shared a parent still share one afterwards.
 */
export function levelRows<T extends DepthRow>(rows: readonly T[]): T[] {
  // The rows the current one may be nested in, with the depth each had and has now.
  const above: { from: number; to: number }[] = [];
  return rows.map((row) => {
    while (above.length && (above.at(-1) as { from: number }).from >= row.depth) above.pop();
    const depth = above.length ? (above.at(-1) as { to: number }).to + 1 : 0;
    above.push({ from: row.depth, to: depth });
    return depth === row.depth ? row : { ...row, depth };
  });
}

const none = () => false;

/** The row that one put in front of `at` at `depth` would be nested in, or -1. */
function parentOf(rows: readonly DepthRow[], at: number, depth: number): number {
  let parent = at - 1;
  while (parent >= 0 && (rows[parent] as DepthRow).depth >= depth) parent -= 1;
  return parent;
}

/** `at`, or the nearest place before it where the row would not be nested in a hidden one. */
function outsideHidden<T extends DepthRow>(
  rows: readonly T[],
  at: number,
  depth: number,
  hidden: (row: T) => boolean,
): number {
  let place = at;
  for (;;) {
    const parent = parentOf(rows, place, depth);
    if (parent < 0 || !hidden(rows[parent] as T)) return place;
    place = parent;
  }
}

/**
 * Move a row and its nested rows in front of the row now at `before` (or to the end), at `depth`.
 * A target inside the moved rows only changes their depth. Rows that are `hidden` from view are
 * never moved, and never become the parent of the moved row.
 */
export function moveRows<T extends DepthRow>(
  rows: readonly T[],
  from: number,
  before: number,
  depth: number,
  hidden: (row: T) => boolean = none,
): T[] {
  return moveBlock(rows, from, before, depth, hidden).rows;
}

function moveBlock<T extends DepthRow>(
  rows: readonly T[],
  from: number,
  before: number,
  depth: number,
  hidden: (row: T) => boolean,
): { rows: T[]; index: number } {
  const end = blockEnd(rows, from);
  const target = before > from && before < end ? from : before;
  const shift = depth - (rows[from] as T).depth;
  const block = rows.slice(from, end).map((row) => ({ ...row, depth: row.depth + shift }));
  const rest = [...rows.slice(0, from), ...rows.slice(end)];
  const index = outsideHidden(rest, target >= end ? target - (end - from) : target, depth, hidden);
  rest.splice(index, 0, ...block);
  return { rows: levelRows(rest), index };
}

export type RowStep = "up" | "down" | "indent" | "outdent";

/**
 * One keyboard step of the row at `index`, or undefined when there is nowhere to go. A step
 * passes `hidden` rows on its way, so that every step can be seen.
 */
export function stepRows<T extends DepthRow>(
  rows: readonly T[],
  index: number,
  step: RowStep,
  hidden: (row: T) => boolean = none,
): { rows: T[]; index: number } | undefined {
  const { depth } = rows[index] as T;
  if (step === "outdent")
    return depth ? moveBlock(rows, index, index, depth - 1, hidden) : undefined;
  if (step === "indent") {
    const at = outsideHidden(rows, index, depth + 1, hidden);
    const parent = rows[parentOf(rows, at, depth + 1)];
    if (parent?.depth !== depth) return undefined;
    return moveBlock(rows, index, at, depth + 1, hidden);
  }
  if (step === "up") {
    // Pass the whole item above, with what is nested in it, unless this row is nested in it too.
    let target = index - 1;
    while (target >= 0 && ((rows[target] as T).depth > depth || hidden(rows[target] as T)))
      target -= 1;
    return target < 0 ? undefined : moveBlock(rows, index, target, depth, hidden);
  }
  let after = blockEnd(rows, index);
  while (after < rows.length && hidden(rows[after] as T)) after = blockEnd(rows, after);
  if (after >= rows.length) return undefined;
  return moveBlock(rows, index, blockEnd(rows, after), depth, hidden);
}
