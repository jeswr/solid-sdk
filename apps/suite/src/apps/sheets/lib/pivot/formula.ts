// AUTHORED-BY Claude Opus 5.6
// A pivot table is one PIVOTBY formula, written the way Excel reads it. This writes the formula for
// the panel's settings, and reads the settings back out of it.
import { formulaReferences } from "../refs/formula";
import type { AxisRange, Reference } from "../refs/model";
import { formatA1, parseA1 } from "../refs/notation";
import {
  ANY_ERROR,
  BY_NAME,
  type DateGroup,
  type PivotField,
  type PivotFilter,
  type PivotOrder,
  type PivotSettings,
  type PivotSource,
  type Summary,
} from "./model";

/** Counts different values, leaving out empty cells. */
export const DISTINCT = "LAMBDA(x,IFERROR(ROWS(UNIQUE(TOCOL(x,1))),0))";
const FUNCTIONS: Record<Summary, string> = {
  sum: "SUM",
  count: "COUNTA",
  distinct: DISTINCT,
  average: "AVERAGE",
  min: "MIN",
  max: "MAX",
};

const range = (start: number, end: number): AxisRange => ({
  start: { index: start + 1, absolute: true },
  end: { index: end + 1, absolute: true },
});
const columnRef = (source: PivotSource, column: number) =>
  formatA1({
    sheet: source.sheet,
    rows: range(source.startRow, source.endRow),
    columns: range(column, column),
  });

/** Dates become the first day of their month, or words that sort in order; anything else stays. */
const GROUPS: Record<DateGroup, (ref: string) => string> = {
  month: (ref) => `INT(${ref})-DAY(${ref})+1`,
  quarter: (ref) => `YEAR(${ref})&" Q"&ROUNDUP(MONTH(${ref})/3,0)`,
  year: (ref) => `YEAR(${ref})`,
};
const field = (source: PivotSource, { column, group }: PivotField) => {
  const ref = columnRef(source, column);
  return group ? `IF(ISNUMBER(${ref}),${GROUPS[group](ref)},${ref}&"")` : ref;
};
const beside = (parts: string[]) =>
  parts.length > 1 ? `HSTACK(${parts.join(",")})` : parts.join();
const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`;

/** Stands round each value of a filter. Nobody types it, and Excel can store it. */
const EDGE = "\u241f";
/** Excel takes no more than 255 characters between two quotes. */
const LONGEST = 200;
const longText = (text: string) =>
  Array.from({ length: Math.ceil(text.length / LONGEST) }, (_, at) =>
    quoted(text.slice(at * LONGEST, (at + 1) * LONGEST)),
  ).join("&");
/**
 * Looks each cell up in one text of all the values. XMATCH would do, but the engine takes a `*` or
 * `?` in the cell for a pattern, where Excel doesn't.
 */
const filterOf = (ref: string, values: readonly string[], except: boolean) =>
  `${except ? "ISERROR" : "ISNUMBER"}(FIND(LOWER("${EDGE}"&IFERROR(${ref}&"","${ANY_ERROR}")&"${EDGE}"),LOWER(${longText(`${EDGE}${values.join(EDGE)}${EDGE}`)})))`;
const filter = (source: PivotSource, { column, values, except }: PivotFilter) =>
  filterOf(columnRef(source, column), values, !!except);
const TEXT = '"(?:[^"]|"")*"';
const FILTER = new RegExp(
  `(ISNUMBER|ISERROR)\\(FIND\\(LOWER\\("${EDGE}"&IFERROR\\(([^"]*?)&"","${ANY_ERROR}"\\)&"${EDGE}"\\),LOWER\\((${TEXT}(?:&${TEXT})*)\\)\\)\\)`,
  "gi",
);
/** How filters were written until December 2026. */
const OLD_FILTER = new RegExp(
  `ISNUMBER\\(XMATCH\\(([^"]*?)&"",\\{(${TEXT}(?:,${TEXT})*)\\}\\)\\)`,
  "gi",
);
const textsOf = (list: string) =>
  [...list.matchAll(new RegExp(TEXT, "g"))].map(([text]) =>
    text.slice(1, -1).replaceAll('""', '"'),
  );

/** The column to order by, as PIVOTBY counts them: the fields first, and then the values. */
const orderOf = ({ by, descending }: PivotOrder, fields: number) => {
  const column = by === "label" ? 1 : fields + by + 1;
  return column === 1 && !descending ? "" : `${descending ? "-" : ""}${column}`;
};

export function writePivot(settings: PivotSettings): string {
  const { source, rows, columns, values, filters, totals } = settings;
  const part = (fields: PivotField[]) => beside(fields.map((each) => field(source, each)));
  const total = totals === "none" ? 0 : 1;
  const args = [
    part(rows),
    part(columns),
    beside(values.map(({ column }) => columnRef(source, column))),
    beside(values.map(({ summary }) => FUNCTIONS[summary])),
    settings.header ? "3" : "0",
    String(totals === "all" ? 2 : total),
    rows.length ? orderOf(settings.rowOrder, rows.length) : "",
    String(total),
    columns.length ? orderOf(settings.columnOrder, columns.length) : "",
    filters.map((each) => filter(source, each)).join("*"),
  ];
  while (args.at(-1) === "") args.pop();
  return `=PIVOTBY(${args.join(",")})`;
}

/** Split at the commas that are not inside brackets, braces or quotes. */
function split(text: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const [token] of text.matchAll(/"(?:[^"]|"")*"|'(?:[^']|'')*'|[\s\S]/g)) {
    if (token === "," && depth === 0) {
      parts.push("");
      continue;
    }
    if (/^[({]$/.test(token)) depth++;
    if (/^[)}]$/.test(token)) depth--;
    parts[parts.length - 1] += token;
  }
  return parts;
}
const inside = (text: string, name: string) =>
  text.toUpperCase().startsWith(`${name}(`) && text.endsWith(")")
    ? split(text.slice(name.length + 1, -1))
    : undefined;
const stacked = (text: string) => (text === "" ? [] : (inside(text, "HSTACK") ?? [text]));

export const isPivot = (formula: string | null | undefined): formula is string =>
  /^=\s*(?:_xlfn\.)?PIVOTBY\s*\(/i.test(formula ?? "");

/** One column's cells of one sheet, where the formula names nothing else. */
function columnOf(text: string): { ref: Reference; column: number } | undefined {
  const token = formulaReferences(`=${text}`)[0];
  if (!token) return undefined;
  const { ref } = token;
  if (!ref.sheet || !ref.rows || !ref.columns) return undefined;
  return ref.columns.start.index === ref.columns.end.index
    ? { ref, column: ref.columns.start.index - 1 }
    : undefined;
}

function readOrder(text: string, fields: number): PivotOrder {
  const column = Math.abs(Number(text));
  if (!column) return BY_NAME;
  return { by: column > fields ? column - fields - 1 : "label", descending: Number(text) < 0 };
}

/** References as `writePivot` spells them; the engine leaves out quotes it finds needless. */
function spelled(formula: string): string {
  let result = "";
  let end = 0;
  for (const { text, start, ref } of formulaReferences(formula)) {
    result += formula.slice(end, start) + formatA1(ref);
    end = start + text.length;
  }
  return result + formula.slice(end);
}

/**
 * The settings behind a pivot formula. Undefined for one that the panel could not have written,
 * such as a formula changed by hand or one whose data is gone.
 */
export function readPivot(written: string): PivotSettings | undefined {
  if (!isPivot(written)) return undefined;
  const formula = written.replace(OLD_FILTER, (_, ref: string, list: string) =>
    filterOf(ref, textsOf(list), false),
  );
  const args = inside(formula.replace(/^=\s*(?:_xlfn\.)?/i, ""), "PIVOTBY")?.map((arg) =>
    arg.trim(),
  );
  if (!args) return undefined;
  const at = (index: number) => args[index] ?? "";
  const columns = [at(0), at(1), at(2)].map((arg) => stacked(arg).map(columnOf));
  const first = columns.flat()[0];
  if (!first || columns.flat().includes(undefined)) return undefined;
  const all = columns.flat().map((each) => (each as typeof first).column);
  const rows = first.ref.rows as AxisRange;
  const fields = (arg: number): PivotField[] =>
    stacked(at(arg)).map((text, index) => {
      const column = columns[arg]?.[index]?.column as number;
      const group = /ROUNDUP\(/i.test(text)
        ? "quarter"
        : /-DAY\(/i.test(text)
          ? "month"
          : /YEAR\(/i.test(text)
            ? "year"
            : undefined;
      return group ? { column, group } : { column };
    });
  const summaries = stacked(at(3)).map((text) =>
    (Object.keys(FUNCTIONS) as Summary[]).find(
      (summary) =>
        FUNCTIONS[summary].toUpperCase() === text.replace(/^_xleta\.|\s/gi, "").toUpperCase(),
    ),
  );
  const filters = [...at(9).matchAll(FILTER)].map(([, test, ref, list]): PivotFilter => {
    const values = textsOf(list as string)
      .join("")
      .split(EDGE)
      .slice(1, -1);
    const column = columnOf(ref as string)?.column ?? -1;
    return { column, values, ...(/^ISERROR/i.test(test as string) && { except: true }) };
  });
  const rowFields = fields(0);
  const columnFields = fields(1);
  const settings: PivotSettings = {
    source: {
      sheet: first.ref.sheet as string,
      startRow: rows.start.index - 1,
      endRow: rows.end.index - 1,
      startColumn: Math.min(...all),
      endColumn: Math.max(...all),
    },
    header: at(4) === "3",
    rows: rowFields,
    columns: columnFields,
    values: (columns[2] as (typeof first)[]).map(({ column }, index) => ({
      column,
      summary: summaries[index] ?? "sum",
    })),
    filters,
    totals: at(5) === "2" ? "all" : at(5) === "0" ? "none" : "grand",
    rowOrder: readOrder(at(6), rowFields.length),
    columnOrder: readOrder(at(8), columnFields.length),
  };
  const plain = (text: string) =>
    spelled(text)
      .replace(/^=\s*(?:_xlfn\.)?/i, "=")
      .replace(/_xleta\./gi, "")
      .toUpperCase();
  try {
    return plain(formula) === plain(writePivot(settings)) ? settings : undefined;
  } catch {
    return undefined;
  }
}

/** The cells that a range typed as `A1:C9` or `Sheet!A1:C9` means; undefined if it isn't one. */
export function readSource(text: string, sheet: string): PivotSource | undefined {
  try {
    const { sheet: named = sheet, rows, columns } = parseA1(text.trim());
    if (!rows || !columns) return undefined;
    return {
      sheet: named,
      startRow: rows.start.index - 1,
      endRow: rows.end.index - 1,
      startColumn: columns.start.index - 1,
      endColumn: columns.end.index - 1,
    };
  } catch {
    return undefined;
  }
}
export const sourceText = (source: PivotSource): string =>
  formatA1({
    sheet: source.sheet,
    rows: relative(source.startRow, source.endRow),
    columns: relative(source.startColumn, source.endColumn),
  }).replace(/^'([A-Za-z_][A-Za-z0-9_]*)'!/, "$1!");
const relative = (start: number, end: number): AxisRange => ({
  start: { index: start + 1, absolute: false },
  end: { index: end + 1, absolute: false },
});
