// AUTHORED-BY Claude Opus 5.6
/**
 * A summary of a table on a sheet of its own: one row for each different value of a column, and
 * the sum, count or average of another. The totals are ordinary formulas, so they follow the
 * cells, work in Excel, and can be read and changed by whoever knows how.
 */
import { indexToColumn } from "../refs/notation";

export type SummaryKind = "sum" | "count" | "average";
export const summaryKinds: Record<SummaryKind, string> = {
  sum: "Sum",
  count: "Number of rows",
  average: "Average",
};

/** A table as it is in the workbook. Rows and columns count from 0. */
export interface SummarySource {
  sheet: string;
  startRow: number;
  /** One row of values for each row of the table, without its header and totals. */
  rows: readonly (readonly SummaryCell[])[];
  startColumn: number;
  headings: readonly string[];
}
export interface SummaryCell {
  v?: unknown;
  /** The cell's number format. */
  pattern?: string | undefined;
}
export interface SummaryChoice {
  /** Columns of the table, counted from its first. */
  by: number;
  across?: number | undefined;
  kind: SummaryKind;
  /** What to add up; a count needs none. */
  value: number;
}

interface NewCell {
  v?: string | number | boolean;
  f?: string;
  t?: number;
  s?: { bl?: 1; ht?: 3; n?: { pattern: string } };
}
export interface SummarySheet {
  name: string;
  cells: Record<number, Record<number, NewCell>>;
  /** Rows of the table with nothing to group them by. */
  leftOut: number;
}

/** As many rows and columns as a summary has. */
export const MAX_GROUPS = 1000;
export const MAX_ACROSS = 50;

const blank = (value: unknown) => value === undefined || value === null || value === "";
/** Excel, and formulas here, take "north" and "North" for the same, and nobody sees "7" from 7. */
const key = (value: unknown) => String(value).toLowerCase();

type Label = { v: string | number | boolean; pattern?: string | undefined };
function groups(rows: SummarySource["rows"], column: number): Label[] {
  const found = new Map<string, Label>();
  for (const row of rows) {
    const cell = row[column];
    if (!cell || blank(cell.v) || found.has(key(cell.v))) continue;
    found.set(key(cell.v), { v: cell.v as Label["v"], pattern: cell.pattern });
  }
  return [...found.values()].sort((a, b) =>
    typeof a.v === "string" || typeof b.v === "string"
      ? String(a.v).localeCompare(String(b.v), "en", { numeric: true })
      : Number(a.v) - Number(b.v),
  );
}

/**
 * Whether SUMIF would read a label as a pattern, a comparison, a number, a date or a yes or no
 * instead of as itself: to it "01", "1" and 1 are the same. The engine's own = reads patterns too,
 * so columns with such a label are compared with EXACT.
 */
const special = ({ v }: Label) =>
  typeof v === "string" &&
  /[*?~]|^[<>=]|^\W*\d|^\W*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\W*\d|^\s*(true|false)\s*$/i.test(
    v,
  );

/** The columns a summary of this table most likely wants. */
export function suggestSummary({ rows, headings }: SummarySource): SummaryChoice {
  const columns = headings.map((_, index) => {
    const cells = rows.map((row) => row[index]).filter((cell) => !blank(cell?.v));
    const numbers = cells.filter((cell) => typeof cell?.v === "number");
    const dates = numbers.filter((cell) => /[dy]/i.test(cell?.pattern ?? ""));
    return {
      index,
      numeric: numbers.length > cells.length / 2 && dates.length === 0,
      repeats: cells.length - new Set(cells.map((cell) => key(cell?.v))).size,
    };
  });
  const by =
    columns.filter(({ numeric }) => !numeric).sort((a, b) => b.repeats - a.repeats)[0] ??
    columns[0];
  // The last numbers are usually the amount; the first are often a number for the row itself.
  const value = columns.findLast(({ numeric, index }) => numeric && index !== by?.index);
  return { by: by?.index ?? 0, kind: value ? "sum" : "count", value: value?.index ?? 0 };
}

/** Throws, in words for the person, when there would be too much of it. */
export function summarySheet(source: SummarySource, choice: SummaryChoice): SummarySheet {
  const { rows, headings } = source;
  const { by, across, kind, value } = choice;
  const down = groups(rows, by);
  const along = across === undefined ? [] : groups(rows, across);
  const heading = (column: number) =>
    headings[column] || `Column ${indexToColumn(source.startColumn + column + 1)}`;
  if (down.length === 0) throw new Error(`There is nothing in ${heading(by)} to group by.`);
  if (down.length > MAX_GROUPS)
    throw new Error(
      `${heading(by)} has ${down.length.toLocaleString("en-GB")} different values. Choose a column with at most ${MAX_GROUPS.toLocaleString("en-GB")}.`,
    );
  if (along.length > MAX_ACROSS)
    throw new Error(
      `${heading(across as number)} has ${along.length} different values. Choose a column with at most ${MAX_ACROSS} for the columns.`,
    );
  const range = (column: number) => {
    const letter = indexToColumn(source.startColumn + column + 1);
    const from = source.startRow + 1;
    return `'${source.sheet.replace(/'/g, "''")}'!$${letter}$${from}:$${letter}$${from + rows.length - 1}`;
  };
  const exact = new Set<number | undefined>();
  if (down.some(special)) exact.add(by);
  if (along.some(special)) exact.add(across);
  /** One total, of the rows with these labels; without a label, of those with anything there. */
  const total = (conditions: { column: number; at?: string }[]) => {
    const values = range(value);
    if (conditions.some(({ column, at }) => at && exact.has(column))) {
      const test = conditions
        .map(({ column, at }) =>
          at ? `--EXACT(LOWER(${range(column)}),LOWER(${at}))` : `--(${range(column)}<>"")`,
        )
        .join(",");
      const sum = `SUMPRODUCT(${test},${values})`;
      return kind === "count"
        ? `=SUMPRODUCT(${test})`
        : kind === "sum"
          ? `=${sum}`
          : `=IFERROR(${sum}/SUMPRODUCT(${test},--ISNUMBER(${values})),"")`;
    }
    const tests = conditions.map(({ column, at }) => `${range(column)},${at ?? '"<>"'}`).join(",");
    return kind === "count"
      ? `=COUNTIFS(${tests})`
      : kind === "sum"
        ? `=SUMIFS(${values},${tests})`
        : `=IFERROR(AVERAGEIFS(${values},${tests}),"")`;
  };
  const pattern =
    kind === "count"
      ? undefined
      : (rows.map((row) => row[value]).find((cell) => typeof cell?.v === "number")?.pattern ??
        (kind === "average" ? "#,##0.00" : undefined));
  const text = (v: string, end = false): NewCell => ({ v, s: { bl: 1, ...(end && { ht: 3 }) } });
  // Without its type the engine would turn the text "01" into the number 1.
  const typed = ({ v }: Label): NewCell =>
    typeof v === "number" ? { v } : typeof v === "string" ? { v, t: 1 } : { v: Number(v), t: 3 };
  const named = (label: Label, end = false): NewCell => ({
    ...typed(label),
    s: { bl: 1, ...(end && { ht: 3 }), ...(label.pattern && { n: { pattern: label.pattern } }) },
  });
  const result = (f: string, bold = false): NewCell => ({
    f,
    s: { ...(bold && { bl: 1 }), ...(pattern && { n: { pattern } }) },
  });
  const title = kind === "count" ? "Number of rows" : `${summaryKinds[kind]} of ${heading(value)}`;
  const last = along.length + 1;
  const letter = (index: number) => indexToColumn(index + 1);
  // Every row counts, or in a table with columns every row that is in one of them.
  const anyBy = { column: by };
  const anyAcross = across === undefined ? [] : [{ column: across }];
  const head: Record<number, NewCell> = { 0: text(heading(by)) };
  along.forEach((label, index) => {
    head[index + 1] = named(label, true);
  });
  head[last] = text(along.length ? "Total" : title, true);
  const cells: SummarySheet["cells"] = { 0: head };
  down.forEach((label, index) => {
    const row = index + 1;
    const own = { column: by, at: `$A${row + 1}` };
    const line: Record<number, NewCell> = {
      0: { ...typed(label), s: label.pattern ? { n: { pattern: label.pattern } } : {} },
    };
    along.forEach((_, i) => {
      const top = { column: across as number, at: `${letter(i + 1)}$1` };
      line[i + 1] = result(total([own, top]));
    });
    line[last] = result(total([own, ...anyAcross]), along.length > 0);
    cells[row] = line;
  });
  const end = down.length + 1;
  const foot: Record<number, NewCell> = { 0: text("Total") };
  for (let index = 1; index <= last; index++) {
    const top = along[index - 1]
      ? [{ column: across as number, at: `${letter(index)}$1` }]
      : anyAcross;
    foot[index] = result(
      // An average of averages is not the average.
      kind === "average"
        ? total([anyBy, ...top])
        : `=SUM(${letter(index)}2:${letter(index)}${end})`,
      true,
    );
  }
  cells[end] = foot;
  return {
    name: `${heading(by)} summary`.replace(/[\\/?*[\]:]/g, " ").slice(0, 31),
    cells,
    leftOut: rows.filter(
      (row) => blank(row[by]?.v) || (across !== undefined && blank(row[across]?.v)),
    ).length,
  };
}
