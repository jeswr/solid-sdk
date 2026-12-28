// AUTHORED-BY Claude Opus 5.6
// The arithmetic of a pivot table: rows of cells in, the finished table out. Knows nothing of the
// spreadsheet engine.
import { type Summary, summaryLabel } from "./model";

export interface PivotError {
  error: string;
}
export type PivotScalar = string | number | boolean | null | PivotError;
export interface PivotCell {
  value: PivotScalar;
  /** How a number is written, such as `d mmm yyyy`. */
  pattern?: string | undefined;
}

export interface PivotInput {
  /** One entry for each source row, header included; in it, one cell for each field. */
  rows: PivotCell[][];
  columns: PivotCell[][];
  values: PivotCell[][];
  /** One for each value column. */
  summaries: Summary[];
  /** The first source row holds names. */
  header: boolean;
  /** Show the names of the fields and values above the table. */
  names: boolean;
  /** 0 none, 1 a grand total, 2 or more also subtotals; negative puts them first. */
  rowTotals: number;
  columnTotals: number;
  /** Columns to order by, counted from 1 over the fields and then the values; negative descends. */
  rowOrder: number[];
  columnOrder: number[];
  /** Which source rows count; all of them when left out. */
  keep?: ((row: number) => boolean) | undefined;
}
export interface PivotLayout {
  headerRows: number;
  /** Columns that name the groups. */
  labelColumns: number;
  /** Rows and columns of totals, counted from 0 in the result. */
  totalRows: number[];
  totalColumns: number[];
}
export interface PivotResult extends PivotLayout {
  cells: PivotCell[][];
}

export const BLANK = "(blank)";
export const GRAND_TOTAL = "Grand total";
const EMPTY: PivotCell = { value: null };

const isError = (value: PivotScalar): value is PivotError =>
  typeof value === "object" && value !== null;
const isEmpty = (value: PivotScalar) => value === null || value === "";

/** Values that look the same are one group, whatever their case. */
function keyOf(value: PivotScalar): string {
  if (isEmpty(value)) return "";
  if (isError(value)) return `error ${value.error}`;
  return `${typeof value} ${String(value).toLowerCase()}`;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Numbers, then words, then true and false, then errors, then what is empty. */
function rank(value: PivotScalar): number {
  if (isEmpty(value)) return 4;
  if (isError(value)) return 3;
  return typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2;
}
function compareLabels(a: PivotScalar, b: PivotScalar): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return rank(a) - rank(b) || collator.compare(String(a), String(b));
}

class Group {
  readonly children = new Map<string, Group>();
  constructor(
    readonly id: number,
    readonly depth: number,
    /** The cells that name it, from the outermost field on. */
    readonly labels: PivotCell[],
  ) {}
}

/** The groups of one side of the table, as a tree with a level for each field. */
class Groups {
  private count = 0;
  readonly root = this.group(0, []);

  private group(depth: number, labels: PivotCell[]): Group {
    return new Group(this.count++, depth, labels);
  }
  /** The groups that a source row is in, from all of it to the innermost. */
  path(cells: PivotCell[]): Group[] {
    const path = [this.root];
    let group = this.root;
    for (const cell of cells) {
      const key = keyOf(cell.value);
      let next = group.children.get(key);
      if (!next) {
        next = this.group(group.depth + 1, [...group.labels, cell]);
        group.children.set(key, next);
      }
      group = next;
      path.push(group);
    }
    return path;
  }
}

/** One number out of the cells of a group. */
export function summarise(summary: Summary, cells: readonly PivotScalar[]): PivotScalar {
  if (summary === "count") return cells.filter((value) => !isEmpty(value)).length;
  if (summary === "distinct") {
    const found = new Set(cells.map(keyOf));
    found.delete("");
    return found.size;
  }
  let sum = 0;
  let count = 0;
  let smallest = Number.POSITIVE_INFINITY;
  let largest = Number.NEGATIVE_INFINITY;
  for (const value of cells) {
    if (isError(value)) return value;
    if (typeof value !== "number") continue;
    sum += value;
    count++;
    smallest = Math.min(smallest, value);
    largest = Math.max(largest, value);
  }
  // Adding 0.1 and 0.2 leaves a trace in the 17th digit, which nobody wrote.
  const tidy = (value: number) => Number(value.toPrecision(15));
  if (summary === "sum") return tidy(sum);
  if (count === 0) return null;
  return summary === "average" ? tidy(sum / count) : summary === "min" ? smallest : largest;
}

interface Line {
  group: Group;
  total: boolean;
}

/** The groups in the order they are shown, with totals where they are wanted. */
function lines(
  groups: Groups,
  fields: number,
  totals: number,
  order: readonly number[],
  measure: (group: Group, value: number) => PivotScalar,
): Line[] {
  const byValue = order.find((item) => Math.abs(item) > fields);
  const descending = new Set(
    order.filter((item) => item < 0 && -item <= fields).map((item) => -item - 1),
  );
  const compare = (depth: number) => (a: Group, b: Group) => {
    const named = compareLabels(
      (a.labels[depth] as PivotCell).value,
      (b.labels[depth] as PivotCell).value,
    );
    if (byValue !== undefined) {
      const value = Math.abs(byValue) - fields - 1;
      const [left, right] = [measure(a, value), measure(b, value)];
      // Groups without a number come last either way.
      const numbers = Number(typeof right === "number") - Number(typeof left === "number");
      if (numbers) return numbers;
      const difference = compareLabels(left, right);
      return (byValue < 0 ? -difference : difference) || named;
    }
    return descending.has(depth) ? -named : named;
  };
  const found: Line[] = [];
  const visit = (group: Group) => {
    if (group.depth === fields) {
      found.push({ group, total: false });
      return;
    }
    // Depth 1 is the grand total, 2 the outermost groups, and so on.
    const total = Math.abs(totals) > group.depth ? { group, total: true } : undefined;
    if (total && totals < 0) found.push(total);
    for (const child of [...group.children.values()].sort(compare(group.depth))) visit(child);
    if (total && totals > 0) found.push(total);
  };
  if (fields === 0) return [{ group: groups.root, total: false }];
  visit(groups.root);
  return found;
}

const text = (cell: PivotCell | undefined) =>
  cell === undefined || isEmpty(cell.value) || isError(cell.value) ? "" : String(cell.value);
const shown = (cell: PivotCell): PivotCell => (isEmpty(cell.value) ? { value: BLANK } : cell);

/** The names above or beside a line, one for each field. */
function labelsOf({ group, total }: Line, fields: number): PivotCell[] {
  const labels = Array.from({ length: fields }, (): PivotCell => ({ value: "" }));
  for (const [at, cell] of group.labels.entries()) labels[at] = shown(cell);
  if (!total) return labels;
  if (group.depth === 0) labels[0] = { value: GRAND_TOTAL };
  // The outer names are repeated on every line, and the total stands where the inner ones would.
  else labels[group.depth] = { value: "Total" };
  return labels;
}

/** Quoted text, escaped characters and parts in brackets, which a format shows or reads whole. */
const WHOLE = '"[^"]*"|\\\\.|\\[[^\\]]*\\]';
/** Hours added up go past a day, where `hh:mm` would start again from 0. */
export function elapsed(pattern: string): string {
  const bare = pattern.replace(new RegExp(WHOLE, "g"), "");
  if (!/[hs]/i.test(bare) || /[dy]/i.test(bare) || /\[[hms]+\]/i.test(pattern)) return pattern;
  const first = ["h", "m", "s"].find((unit) => bare.toLowerCase().includes(unit)) as string;
  let found = false;
  return pattern
    .replace(/\s*(?:AM\/PM|A\/P)/gi, "")
    .replace(new RegExp(`${WHOLE}|${first}+`, "gi"), (part) => {
      if (found || part[0]?.toLowerCase() !== first) return part;
      found = true;
      return `[${first}]`;
    });
}

/** The format that most of a value's own cells share, which its sums are then shown in. */
function patternOf(cells: readonly PivotCell[]): string | undefined {
  return cells.find(({ value, pattern }) => typeof value === "number" && pattern)?.pattern;
}

export function pivotTable(input: PivotInput): PivotResult {
  const { summaries } = input;
  const first = Number(input.header);
  const rowFields = (input.rows[0] as PivotCell[]).length;
  const columnFields = (input.columns[0] as PivotCell[]).length;
  const rowGroups = new Groups();
  const columnGroups = new Groups();
  // The source rows behind each cell of the table, totals included.
  const members = new Map<string, number[]>();
  for (let row = first; row < input.values.length; row++) {
    if (input.keep && !input.keep(row)) continue;
    const rows = input.rows[row] as PivotCell[];
    const columns = input.columns[row] as PivotCell[];
    const values = input.values[row] as PivotCell[];
    // Empty rows at the end of a range that leaves room for more.
    if ([rows, columns, values].every((cells) => cells.every(({ value }) => isEmpty(value))))
      continue;
    const down = rowGroups.path(rows);
    const across = columnGroups.path(columns);
    for (const group of down)
      for (const other of across) {
        const key = `${group.id} ${other.id}`;
        const list = members.get(key);
        if (list) list.push(row);
        else members.set(key, [row]);
      }
  }
  const patterns = summaries.map((summary, value) => {
    if (summary === "count" || summary === "distinct") return undefined;
    const own = patternOf(input.values.slice(first).map((cells) => cells[value] as PivotCell));
    return own && summary === "sum" ? elapsed(own) : own;
  });
  const measure = (row: Group, column: Group, value: number): PivotScalar => {
    const list = members.get(`${row.id} ${column.id}`);
    if (!list) return null;
    return summarise(
      summaries[value] as Summary,
      list.map((at) => ((input.values[at] as PivotCell[])[value] as PivotCell).value),
    );
  };
  const down = lines(rowGroups, rowFields, input.rowTotals, input.rowOrder, (group, value) =>
    measure(group, columnGroups.root, value),
  );
  const across = lines(
    columnGroups,
    columnFields,
    // Subtotals across would hide the groups between them.
    Math.sign(input.columnTotals),
    input.columnOrder,
    (group, value) => measure(rowGroups.root, group, value),
  );

  const nameOf = (cells: PivotCell[][], at: number) => (input.header ? text(cells[0]?.[at]) : "");
  const valueNames = summaries.map((summary, at) =>
    summaryLabel(summary, nameOf(input.values, at)),
  );
  const labelColumns = Math.max(1, rowFields);
  const blanks = () => Array.from({ length: labelColumns }, (): PivotCell => ({ value: "" }));
  const cells: PivotCell[][] = [];
  const severalValues = summaries.length > 1;
  if (columnFields > 0) {
    if (input.names) {
      const title = blanks();
      if (!severalValues) title[0] = { value: valueNames[0] as string };
      const fields = Array.from({ length: columnFields }, (_, at) => nameOf(input.columns, at));
      const over = across.flatMap((_, at) =>
        summaries.map(
          (__, value): PivotCell => ({
            value: at + value === 0 ? fields.filter(Boolean).join(", ") : "",
          }),
        ),
      );
      cells.push([...title, ...over]);
    }
    for (let field = 0; field < columnFields; field++)
      cells.push([
        ...blanks(),
        ...across.flatMap((line) => {
          const label = labelsOf(line, columnFields)[field] as PivotCell;
          return summaries.map(() => label);
        }),
      ]);
  }
  if (severalValues || (columnFields === 0 && input.names))
    cells.push([
      ...blanks(),
      ...across.flatMap(() => valueNames.map((value): PivotCell => ({ value }))),
    ]);
  const headerRows = cells.length;
  const last = cells[headerRows - 1];
  if (last && input.names)
    for (let field = 0; field < rowFields; field++)
      last[field] = { value: nameOf(input.rows, field) };
  for (const line of down)
    cells.push([
      ...(rowFields === 0 ? [{ value: "Total" }] : labelsOf(line, rowFields)),
      ...across.flatMap((column) =>
        summaries.map((summary, at): PivotCell => {
          const value = measure(line.group, column.group, at);
          if (value === null) return EMPTY;
          const pattern =
            patterns[at] ??
            // An average of whole numbers rarely comes out whole.
            (summary === "average" && typeof value === "number" && !Number.isInteger(value)
              ? "#,##0.00"
              : undefined);
          return pattern ? { value, pattern } : { value };
        }),
      ),
    ]);
  return {
    cells,
    headerRows,
    labelColumns,
    totalRows: down.flatMap(({ total }, at) => (total ? [headerRows + at] : [])),
    totalColumns: across.flatMap(({ total }, at) =>
      total ? summaries.map((_, value) => labelColumns + at * summaries.length + value) : [],
    ),
  };
}
