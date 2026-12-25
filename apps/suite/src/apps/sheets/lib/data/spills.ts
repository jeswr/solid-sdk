// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// One formula can fill many cells. The engine works the others out as it calculates and keeps them
// apart from the workbook, so a copy of the workbook holds only the first. This puts them back for
// whoever reads that copy: downloads, charts and projections.
import type { ICellData, IRange, IWorkbookData, IWorksheetData } from "@univerjs/core";
import type { Snapshot } from "../model/snapshot";
import { formulaReferences } from "../refs/formula";
import type { AxisRange } from "../refs/model";

type Cells = Record<number, Record<number, ICellData | null>>;
/** By sheet, the cells that formulas filled, and the ranges they fill. */
export interface Spills {
  cells: Record<string, Cells | null | undefined>;
  ranges: Record<string, Record<number, Record<number, IRange | null>> | null | undefined>;
}

/** The ranges that formulas fill, by the sheet's id; only for a workbook about to be written out. */
export const FILLED_RANGES = "filledRanges";
export const filledRanges = (snapshot: Snapshot) =>
  (snapshot[FILLED_RANGES] ?? {}) as unknown as Record<string, IRange[]>;

/** Univer keeps the reach of a formula also when it is one cell. */
const isWide = ({ startRow, endRow, startColumn, endColumn }: IRange) =>
  endRow > startRow || endColumn > startColumn;

/**
 * The workbook with every filled cell in its place. Sheets without such formulas are the same
 * objects as before; nothing of `snapshot` changes. `look` adds to a cell's style.
 */
export function withSpills(
  snapshot: Snapshot,
  { cells, ranges }: Spills,
  look: (sheetId: string, row: number, column: number) => ICellData["s"] | undefined = () =>
    undefined,
): Snapshot {
  const book = snapshot as unknown as IWorkbookData;
  const sheets = { ...book.sheets };
  const filled: Record<string, IRange[]> = {};
  for (const [id, rows] of Object.entries(ranges)) {
    const sheet = sheets[id];
    const found = Object.values(rows ?? {}).flatMap((row) =>
      Object.values(row).flatMap((range) => (range && isWide(range) ? [range] : [])),
    );
    if (!sheet || !found.length) continue;
    const cellData: Cells = { ...sheet.cellData };
    for (const range of found)
      for (let row = range.startRow; row <= range.endRow; row++) {
        const own = { ...cellData[row] };
        for (let column = range.startColumn; column <= range.endColumn; column++) {
          const result = cells[id]?.[row]?.[column];
          const own_ = own[column];
          const shown = look(id, row, column);
          if (!result && !shown) continue;
          const style = (value: ICellData["s"]) =>
            typeof value === "string" ? book.styles?.[value] : value;
          const styles = [style(result?.s), style(own_?.s), shown as object | undefined];
          own[column] = {
            ...(own_?.f ? own_ : { v: result?.v ?? null, ...(result?.t && { t: result.t }) }),
            ...(styles.some(Boolean) && { s: Object.assign({}, ...styles) }),
          };
        }
        cellData[row] = own;
      }
    sheets[id] = { ...sheet, cellData: cellData as IWorksheetData["cellData"] };
    filled[id] = found;
  }
  if (!Object.keys(filled).length) return snapshot;
  return { ...snapshot, sheets, [FILLED_RANGES]: filled } as unknown as Snapshot;
}

/** Functions whose result can fill many cells, whatever they are given. */
const FILLS =
  /^(?:PIVOTBY|GROUPBY|SORT|SORTBY|UNIQUE|FILTER|SEQUENCE|RANDARRAY|TRANSPOSE|HSTACK|VSTACK|TOCOL|TOROW|WRAPCOLS|WRAPROWS|TAKE|DROP|CHOOSECOLS|CHOOSEROWS|EXPAND|TEXTSPLIT|MAKEARRAY|MAP|SCAN|BYROW|BYCOL|FREQUENCY|MMULT|MINVERSE|MUNIT|LINEST|LOGEST|TREND|GROWTH|MODE\.MULT|OFFSET|INDIRECT)$/i;

/** Functions that make one value of all the cells they are given. */
const ONE_VALUE =
  /^(?:SUM|SUMPRODUCT|SUMSQ|PRODUCT|SUBTOTAL|AGGREGATE|COUNT|COUNTA|COUNTBLANK|AVERAGE|AVERAGEA|AVEDEV|DEVSQ|MINA?|MAXA?|MEDIAN|MODE|MODE\.SNGL|GEOMEAN|HARMEAN|TRIMMEAN|STDEV\w*(?:\.[SP])?|VAR(?:|A|P|PA|\.[SP])|SKEW|KURT|CORREL|COVAR|SLOPE|INTERCEPT|RSQ|NPV|X?IRR|XNPV|ROWS|COLUMNS|TEXTJOIN|CONCAT|AND|OR|XOR|D(?:SUM|COUNTA?|AVERAGE|GET|MAX|MIN|PRODUCT)|REDUCE|SPARKLINE)$/i;

/** Functions that look through cells: a result for each value looked for, which are these. */
const LOOKED_FOR: [RegExp, (at: number) => boolean][] = [
  [/^(?:X?MATCH|[VH]LOOKUP|LOOKUP|RANK(?:\.EQ|\.AVG)?|PERCENTRANK)$/i, (at) => at === 0],
  [
    /^(?:COUNTIF|SUMIF|AVERAGEIF|LARGE|SMALL|(?:PERCENTILE|QUARTILE)(?:\.INC|\.EXC)?)$/i,
    (at) => at === 1,
  ],
  [/^COUNTIFS$/i, (at) => at % 2 === 1],
  [/^(?:SUM|AVERAGE|MAX|MIN)IFS$/i, (at) => at > 0 && at % 2 === 0],
];

const WIDE = "A1:B2";
const reaches = (text: string) =>
  formulaReferences(`=${text}`)
    .map(({ ref: { rows, columns } }) => +!isOne(rows) + +!isOne(columns))
    .reduce((most, wide) => Math.max(most, wide), 0);

/** Whether a call gives many cells. The calls inside it have been worked out. */
function callFills(name: string, args: string[]): boolean {
  const [first = "", second = "", third = ""] = args.map((arg) => arg.trim());
  if (FILLS.test(name)) return true;
  if (ONE_VALUE.test(name)) return false;
  // One place in a list, or a row and a column of a table.
  if (/^INDEX$/i.test(name))
    return (
      !second ||
      second === "0" ||
      (reaches(first) > 1 && (!third || third === "0")) ||
      reaches(`${second}+${third || 0}`) > 0
    );
  // A whole row or column of a table answers.
  if (/^XLOOKUP$/i.test(name)) return reaches(first) > 0 || reaches(third) > 1;
  const looked = LOOKED_FOR.find(([names]) => names.test(name))?.[1];
  return args.some((arg, at) => (looked?.(at) ?? true) && reaches(arg) > 0);
}

/** Whether a formula may fill cells beside its own. Unsure ones do. */
export function mayFill(formula: string, names?: ReadonlyMap<string, string>): boolean {
  let left = formula
    .slice(1)
    .replace(/"(?:[^"]|"")*"/g, "1")
    .replace(/'(?:[^']|'')*'!/g, "S!")
    .replace(/\{[^}]*\}/g, WIDE);
  if (names?.size) {
    // Replace only whole names, never a quoted string, a sheet name or a function.
    left = left.replace(/[\p{L}_][\p{L}\p{N}_.]*/gu, (word, at: number) =>
      /^[!(]/.test(left.slice(at + word.length, at + word.length + 1))
        ? word
        : (names.get(word.toLowerCase()) ?? word),
    );
  }
  // From the inside out, each call becomes one cell or several.
  for (let before = ""; before !== left; ) {
    before = left;
    left = left.replace(/([\p{L}_][\p{L}\w.]*)?\(([^()]*)\)/gu, (_, name, inside: string) =>
      name ? (callFills(name, inside.split(",")) ? WIDE : "1") : ` ${inside} `,
    );
  }
  return reaches(left) > 0;
}
const isOne = (axis: AxisRange | null | undefined) => !!axis && axis.start.index === axis.end.index;

/** The dimensions of a named range count in an expression just as an A1 reference does. */
function namedRanges(book: Partial<IWorkbookData>) {
  const names = new Map<string, string>();
  const resource =
    Array.isArray(book.resources) &&
    book.resources.find((item) => item?.name === "SHEET_DEFINED_NAME_PLUGIN");
  if (!resource) return names;
  try {
    const parsed = JSON.parse(resource.data);
    for (const item of Object.values(parsed) as { name?: string; formulaOrRefString?: string }[]) {
      if (typeof item?.name !== "string" || typeof item.formulaOrRefString !== "string") continue;
      const wide = reaches(item.formulaOrRefString.replace(/^=/, ""));
      if (wide) names.set(item.name.toLowerCase(), wide > 1 ? WIDE : "A1:A2");
    }
  } catch {
    // An unreadable resource changes nothing about direct references.
  }
  return names;
}

/** Whether a stored workbook lacks cells that its formulas fill. */
export function lacksFilled(snapshot: Snapshot): boolean {
  const book = snapshot as unknown as Partial<IWorkbookData>;
  const names = namedRanges(book);
  return Object.values(book.sheets ?? {}).some((sheet) =>
    Object.values(sheet.cellData ?? {}).some((row) =>
      Object.values((row ?? {}) as Record<number, ICellData | null>).some(
        (cell) => typeof cell?.f === "string" && mayFill(cell.f, names),
      ),
    ),
  );
}

/**
 * The engine works out a formula as a workbook opens only if it has no result yet, and then the
 * cells that it filled besides its own stay empty. Take the results of such formulas away.
 */
export function forgetSpillResults(book: Partial<IWorkbookData>): Partial<IWorkbookData> {
  const names = namedRanges(book);
  for (const sheet of Object.values(book.sheets ?? {}))
    for (const row of Object.values(sheet.cellData ?? {}))
      for (const cell of Object.values((row ?? {}) as Record<number, ICellData | null>))
        if (typeof cell?.f === "string" && mayFill(cell.f, names)) {
          delete cell.v;
          delete cell.t;
        }
  return book;
}
