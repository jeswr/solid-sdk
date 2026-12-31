// AUTHORED-BY GPT-6.3 Astra
/** The editor stores the leading cell only. Markdown and PowerPoint also have
 * a position for every column in every row, including covered cells. */
import type { TextNode } from "./markdown";

export interface Span {
  x: number;
  y: number;
  colspan: number;
  rowspan: number;
}

/** Only a rectangle of actual, empty cells may be covered. Check the bounds against
 * the input before iterating. A corrupt span must never allocate a table of its size. */
export function joinTable(rows: TextNode[][], spans: Span[]): TextNode | undefined {
  const joined = new Map<TextNode, TextNode>();
  const covered = new Set<TextNode>();
  for (const { x, y, colspan, rowspan } of spans) {
    if (
      ![colspan, rowspan].every((n) => Number.isSafeInteger(n) && n >= 1) ||
      x + colspan > (rows[y] as TextNode[]).length ||
      y + rowspan > rows.length
    )
      return;
    for (let row = y; row < y + rowspan; row++) {
      for (let col = x; col < x + colspan; col++) {
        const cell = (rows[row] as TextNode[])[col] as TextNode;
        if (covered.has(cell) || joined.has(cell)) return;
        if (row === y && col === x) {
          joined.set(cell, { ...cell, attrs: { ...cell.attrs, colspan, rowspan } });
        } else {
          if ((cell.content as TextNode[]).some((line) => (line.content as TextNode[]).length))
            return;
          covered.add(cell);
        }
      }
    }
  }
  return {
    type: "table",
    content: rows.map((row) => ({
      type: "tableRow",
      content: row.filter((cell) => !covered.has(cell)).map((cell) => joined.get(cell) ?? cell),
    })),
  };
}

interface Slot {
  cell: TextNode;
  dx: number;
  dy: number;
  colspan: number;
  rowspan: number;
}

/** Expand validated or editor-made cells. Offsets say which borders a slot shares. */
export function tableGrid(rows: readonly TextNode[]) {
  const grid: Slot[][] = rows.map(() => []);
  rows.forEach((row, y) => {
    const own = grid[y] as Slot[];
    let x = 0;
    for (const cell of row.content ?? []) {
      while (own[x]) x++;
      const { colspan = 1, rowspan = 1 } = (cell.attrs ?? {}) as Record<string, number>;
      for (const [dy, slots] of grid.slice(y, y + rowspan).entries()) {
        for (let dx = 0; dx < colspan; dx++) slots[x + dx] = { cell, dx, dy, colspan, rowspan };
      }
    }
  });
  return grid;
}
