// AUTHORED-BY Claude Opus 5.6
/** One sheet as the engine shows it now, for printing. No DOM and no engine in here. */
import type { ICellData, IStyleData } from "@univerjs/core";

/** Rows and columns count from 0; the ends are included. */
export interface CellRange {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

/** A cell with its format, conditional formatting and validation already worked out. */
export interface ShownCell {
  /** `v` is the text that the cell's number format gives. */
  data: Pick<ICellData, "v" | "t" | "p"> & { linkUrl?: string };
  style: IStyleData;
  /** Text beside it can't run over it, even where it shows nothing. */
  blocks?: boolean;
  /** A checkbox instead of its value. */
  checkbox?: boolean;
  /** The colour behind a value chosen from a list. */
  chip?: string;
  /** The bar and icon that a conditional format draws, and whether the value is left out. */
  bar?: { color: string; value: number; startPoint: number; isGradient: boolean };
  icon?: string;
  hideValue?: boolean;
}

export interface ShownSheet {
  id: string;
  name: string;
  /** Where each row and column ends, in pixels at 100%. Hidden and filtered ones have no size. */
  rows: ArrayLike<number>;
  columns: ArrayLike<number>;
  /** Frozen rows and columns; undefined when there are none. */
  frozenRows?: { start: number; end: number };
  frozenColumns?: { start: number; end: number };
  gridlines: boolean;
  merges: readonly CellRange[];
  /** The last row and column that hold something to see, or undefined for an empty sheet. */
  used?: { row: number; column: number };
  /** The rows whose last cell holds a text, which can run over the cells after it. */
  lastText: ReadonlyMap<number, number>;
  cell(row: number, column: number): ShownCell | undefined;
}
