// AUTHORED-BY Claude Opus 5.6
// PIVOTBY for the spreadsheet engine, which has GROUPBY but not this one. The arguments are Excel's,
// except that a function can only be one of those named here.
import {
  ArrayValueObject,
  BaseFunction,
  type BaseValueObject,
  BooleanValueObject,
  ErrorType,
  ErrorValueObject,
  NumberValueObject,
  StringValueObject,
} from "@univerjs/preset-sheets-core";
import type { Summary } from "./model";
import { type PivotCell, type PivotLayout, pivotTable } from "./table";

export interface PlacedPivot extends PivotLayout {
  sheetId: string;
  row: number;
  column: number;
  rows: number;
  columns: number;
}
/** The pivot tables worked out last, by unit, sheet and cell. */
export type PivotLayouts = Map<string, PlacedPivot>;
export const pivotKey = (unitId: string, sheetId: string, row: number, column: number) =>
  `${unitId} ${sheetId} ${row} ${column}`;

/** What is used of a node of the engine's syntax tree. */
interface Node {
  getToken(): string;
  getChildren(): Node[];
}
type Variant = BaseValueObject & { toArrayValueObject?: () => ArrayValueObject };

const SUMMARIES: Record<string, Summary> = {
  // biome-ignore-start lint/style/useNamingConvention: the names of spreadsheet functions
  SUM: "sum",
  COUNTA: "count",
  AVERAGE: "average",
  MIN: "min",
  MAX: "max",
  // biome-ignore-end lint/style/useNamingConvention: the names of spreadsheet functions
};
const nameOf = (node: Node) =>
  node
    .getToken()
    .toUpperCase()
    .replace(/^_XL(?:FN|ETA)\./, "");
const mentions = (node: Node, name: string): boolean =>
  nameOf(node) === name || node.getChildren().some((child) => mentions(child, name));

/** The functions named in an argument: they are names here, not values. */
function summariesOf(node: Node): Summary[] | undefined {
  const name = nameOf(node);
  if (name === "HSTACK") {
    const all = node.getChildren().map(summariesOf);
    return all.includes(undefined) ? undefined : all.flatMap((each) => each as Summary[]);
  }
  // Counting different values has no function of its own.
  if (name === "LAMBDA" && mentions(node, "UNIQUE")) return ["distinct"];
  const summary = SUMMARIES[name];
  return summary && [summary];
}

/** An argument's cells, by row. Undefined for one that was left out. */
function cellsOf(variant: Variant | null): PivotCell[][] | undefined | ErrorValueObject {
  if (!variant || (!variant.isReferenceObject() && variant.isNull())) return undefined;
  const value = (
    variant.isReferenceObject() && variant.toArrayValueObject
      ? variant.toArrayValueObject()
      : variant
  ) as BaseValueObject;
  if (value.isError()) return value as ErrorValueObject;
  if (!value.isArray()) return [[cellOf(value)]];
  const array = value as ArrayValueObject;
  return Array.from({ length: array.getRowCount() }, (_, row) =>
    Array.from({ length: array.getColumnCount() }, (__, column) =>
      cellOf(array.get(row, column) ?? null),
    ),
  );
}
function cellOf(value: BaseValueObject | null | undefined): PivotCell {
  if (!value || value.isNull()) return { value: null };
  if (value.isError()) return { value: { error: (value as ErrorValueObject).getErrorType() } };
  return {
    value: value.getValue() as string | number | boolean,
    pattern: value.getPattern() || undefined,
  };
}
function resultOf({ value, pattern }: PivotCell): BaseValueObject {
  // The engine would write an empty result as 0.
  if (value === null) return StringValueObject.create("");
  if (typeof value === "string") return StringValueObject.create(value);
  if (typeof value === "boolean") return BooleanValueObject.create(value);
  if (typeof value === "object") return ErrorValueObject.create(value.error as ErrorType);
  const number = NumberValueObject.create(value);
  if (pattern) number.setPattern(pattern);
  return number;
}

const numbers = (cells: PivotCell[][] | undefined) =>
  (cells ?? []).flat().flatMap(({ value }) => (typeof value === "number" && value ? [value] : []));

/** The function, which notes in `layouts` where each table's headings and totals are. */
export function pivotFunction(layouts: PivotLayouts) {
  return class PivotBy extends BaseFunction {
    override needsAstChildren = true;
    override needsReferenceObject = true;
    override minParams = 4;
    override maxParams = 11;

    override calculateAst(
      children: Parameters<BaseFunction["calculateAst"]>[0],
      getVariant: Parameters<BaseFunction["calculateAst"]>[1],
    ) {
      const wrong = () => ErrorValueObject.create(ErrorType.VALUE);
      const args = children.map((node, at) =>
        at === 3 ? undefined : cellsOf(getVariant(node) as Variant | null),
      );
      for (const arg of args) if (arg && !Array.isArray(arg)) return arg;
      const [
        rows,
        columns,
        values,
        ,
        headers,
        rowTotals,
        rowOrder,
        columnTotals,
        columnOrder,
        keep,
      ] = args as (PivotCell[][] | undefined)[];
      const nodes = children as unknown as Node[];
      const named = summariesOf(nodes[3] as Node);
      if (!values || !named || (!rows && !columns)) return wrong();
      const width = (values[0] as PivotCell[]).length;
      const summaries =
        named.length === 1 ? Array.from({ length: width }, () => named[0] as Summary) : named;
      // Several functions of one column of values.
      const wide =
        width === 1 && named.length > 1
          ? values.map(([cell]) => named.map(() => cell as PivotCell))
          : values;
      if ((wide[0] as PivotCell[]).length !== summaries.length) return wrong();
      for (const arg of [rows, columns, keep])
        if (arg && arg.length !== values.length) return wrong();
      const dated = (cells: PivotCell[][] | undefined, node: Node | undefined) => {
        if (!cells || !node) return Array.from(values, (): PivotCell[] => []);
        const fields = nameOf(node) === "HSTACK" ? node.getChildren() : [node];
        // The panel turns dates into the first day of their month: show them as months.
        const months = fields.map((field) => mentions(field, "DAY") && mentions(field, "ISNUMBER"));
        if (!months.includes(true) || fields.length !== cells[0]?.length) return cells;
        return cells.map((row) =>
          row.map((cell, at) => (months[at] ? { ...cell, pattern: "mmm yyyy" } : cell)),
        );
      };
      const detected =
        typeof values[0]?.[0]?.value === "string" && typeof values[1]?.[0]?.value === "number"
          ? 3
          : 0;
      const header = headers ? Number(headers[0]?.[0]?.value) : detected;
      const amount = (cells: PivotCell[][] | undefined) =>
        cells ? Number(cells[0]?.[0]?.value) || 0 : 1;
      const table = pivotTable({
        rows: dated(rows, nodes[0]),
        columns: dated(columns, nodes[1]),
        values: wide,
        summaries,
        header: header === 1 || header === 3,
        names: header >= 2,
        rowTotals: amount(rowTotals),
        columnTotals: amount(columnTotals),
        rowOrder: numbers(rowOrder),
        columnOrder: numbers(columnOrder),
        keep:
          keep &&
          ((row) => {
            const value = keep[row]?.[0]?.value;
            return typeof value !== "object" && !!value;
          }),
      });
      const place = { row: this.row, column: this.column };
      const { cells, ...layout } = table;
      const columnCount = Math.max(...cells.map((row) => row.length));
      layouts.set(
        pivotKey(this.unitId as string, this.subUnitId as string, place.row, place.column),
        {
          ...layout,
          ...place,
          sheetId: this.subUnitId as string,
          rows: cells.length,
          columns: columnCount,
        },
      );
      return ArrayValueObject.create({
        calculateValueList: cells.map((row) => row.map(resultOf)),
        rowCount: cells.length,
        columnCount,
        unitId: this.unitId as string,
        sheetId: this.subUnitId as string,
        row: this.row,
        column: this.column,
      });
    }
  };
}

/** How a cell of a pivot table is drawn: its headings and totals stand out. */
export function pivotLook(
  { row, column, rows, columns, headerRows, totalRows, totalColumns }: PlacedPivot,
  atRow: number,
  atColumn: number,
): "heading" | "total" | undefined {
  const [down, across] = [atRow - row, atColumn - column];
  if (down < 0 || across < 0 || down >= rows || across >= columns) return undefined;
  if (down < headerRows) return "heading";
  return totalRows.includes(down) || totalColumns.includes(across) ? "total" : undefined;
}
