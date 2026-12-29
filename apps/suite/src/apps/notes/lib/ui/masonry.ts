// AUTHORED-BY Claude Opus 5.6
/** Space between cards, matching the grid's gap in notes.css. */
export const CARD_GAP = { wide: 16, narrow: 12 } as const;
const CARD_MIN_WIDTH = 240;

/** How the grid divides `width`: two columns on a phone, as many readable ones as fit elsewhere. */
export function gridColumns(width: number): { columns: number; gap: number; column: number } {
  const narrow = width < 600;
  const gap = narrow ? CARD_GAP.narrow : CARD_GAP.wide;
  const columns = narrow
    ? width < 330
      ? 1
      : 2
    : Math.max(1, Math.floor((width + gap) / (CARD_MIN_WIDTH + gap)));
  return { columns, gap, column: (width - gap * (columns - 1)) / columns };
}

/**
 * Pack cards of the given heights: each goes to the column that ends highest, the leftmost of
 * equals. A card therefore never starts above one before it, so the page still reads in document
 * order, which is also the order of Tab and of screen readers.
 */
export function packCards(heights: readonly number[], columns: number, gap: number) {
  const ends = Array.from({ length: columns }, () => 0);
  const places = heights.map((height) => {
    const column = ends.indexOf(Math.min(...ends));
    const top = ends[column] as number;
    ends[column] = top + height + gap;
    return { column, top };
  });
  return { places, height: Math.max(0, Math.max(...ends) - gap) };
}
