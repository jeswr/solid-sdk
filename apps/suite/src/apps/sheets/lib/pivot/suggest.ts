// AUTHORED-BY Claude Opus 5.6
// The first idea for a pivot table: words down the side, and a column of amounts added up.
import { BY_NAME, type PivotSettings, type PivotSource } from "./model";

export interface ProfileCell {
  value: string | number | boolean | null;
  pattern?: string | undefined;
}
export interface ColumnProfile {
  /** Counted from 0, on the sheet. */
  index: number;
  letter: string;
  /** Empty when the data has no header row. */
  heading: string;
  kind: "empty" | "text" | "number" | "date";
  /** Filled cells, and how many different things they hold. */
  filled: number;
  distinct: number;
}

/** Whether a number written this way is a day. */
export const isDatePattern = (pattern: string | undefined) =>
  /[dy]/i.test((pattern ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ""));

export function profile(
  index: number,
  letter: string,
  heading: string,
  cells: readonly ProfileCell[],
): ColumnProfile {
  const filled = cells.filter(({ value }) => value !== null && value !== "");
  const numbers = filled.filter(({ value }) => typeof value === "number");
  const dates = numbers.filter(({ pattern }) => isDatePattern(pattern));
  const kind = !filled.length
    ? "empty"
    : numbers.length * 2 <= filled.length
      ? "text"
      : dates.length * 2 > numbers.length
        ? "date"
        : "number";
  return {
    index,
    letter,
    heading,
    kind,
    filled: filled.length,
    distinct: new Set(filled.map(({ value }) => String(value).toLowerCase())).size,
  };
}

/** Numbers that name something, which nobody adds up. */
const NAMES = /\b(?:id|no|nr|number|year|code|zip|postcode|phone)\b|#/i;

export function suggestPivot(
  source: PivotSource,
  header: boolean,
  columns: readonly ColumnProfile[],
): PivotSettings {
  const filled = columns.filter(({ kind }) => kind !== "empty");
  const words = filled.filter(({ kind }) => kind === "text");
  const repeats = ({ distinct, filled: cells }: ColumnProfile) => distinct < cells;
  const row = words.find(repeats) ?? filled.find(({ kind }) => kind === "date") ?? words[0];
  const amounts = filled.filter(
    (column) => column.kind === "number" && column !== row && !NAMES.test(column.heading),
  );
  // Amounts most often come last, after what they are about.
  const amount = amounts.at(-1);
  const field = row ?? filled.find((column) => column !== amount) ?? columns[0];
  const column = field?.index ?? source.startColumn;
  return {
    source,
    header,
    rows: [field?.kind === "date" ? { column, group: "month" } : { column }],
    columns: [],
    values: [amount ? { column: amount.index, summary: "sum" } : { column, summary: "count" }],
    filters: [],
    totals: "grand",
    rowOrder: BY_NAME,
    columnOrder: BY_NAME,
  };
}
