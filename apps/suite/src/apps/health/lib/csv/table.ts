// AUTHORED-BY Claude Opus 5.6
import { parseCsvRows } from "@jeswr/pod-connectors/core/csv";
import { pause } from "../pause";
import { isHeader, measuresIn } from "./columns";
import { hasDate } from "./when";

/** One row, and the line of the file it starts on, as a text editor counts them. */
export interface CsvRecord {
  readonly line: number;
  readonly cells: readonly string[];
}
export interface CsvTable {
  /** What the file calls it, for a file with several tables: "Body", "Sleep". */
  readonly title: string;
  /** Empty when the file starts with its first row of readings. */
  readonly header: readonly string[];
  readonly rows: readonly CsvRecord[];
}

const LINE = /([^\r\n]*)(\r\n|\r|\n|$)/y;
const MOST_LINES = 50;
const oddQuotes = (text: string) => (text.split('"').length - 1) % 2 === 1;
/** Each row that says something. A quoted cell may go on over several lines. */
export function* csvRecords(text: string, delimiter: string): Generator<CsvRecord> {
  let at = text.startsWith("\uFEFF") ? 1 : 0;
  let line = 1;
  const next = () => {
    LINE.lastIndex = at;
    const found = LINE.exec(text) as RegExpExecArray;
    at = LINE.lastIndex;
    return found;
  };
  while (at < text.length) {
    const [whole, first = ""] = next();
    const start = line++;
    let raw = first;
    // Only a quote that starts a cell opens one: 5" in a note doesn't.
    const opens = first.startsWith('"') || first.includes(`${delimiter}"`);
    if (oddQuotes(raw) && !opens) raw = first.replaceAll('"', "");
    else if (oddQuotes(raw)) {
      const after = at;
      raw = whole;
      while (oddQuotes(raw) && at < text.length && line - start < MOST_LINES) {
        raw += next()[0];
        line++;
      }
      // One that never closes must not swallow the rows below it.
      if (oddQuotes(raw)) {
        raw = first.replaceAll('"', "");
        at = after;
        line = start + 1;
      }
    }
    const cells = (parseCsvRows(raw, delimiter)[0] ?? []).map((cell) => cell.trim());
    if (cells.some(Boolean)) yield { line: start, cells };
  }
}

const DELIMITERS = [",", ";", "\t", "|"];
const LOOK_AT = 40;
/** The delimiter that shows named columns best, then the one that shows dates beside other cells. */
export function findDelimiter(text: string): string {
  const scores = DELIMITERS.map((delimiter) => {
    let named = 0;
    let dated = 0;
    let seen = 0;
    for (const { cells } of csvRecords(text, delimiter)) {
      if (seen++ === LOOK_AT) break;
      if (isHeader(cells)) named = Math.max(named, 1 + measuresIn(cells));
      if (cells.length > 1 && cells.some(hasDate)) dated++;
    }
    return { delimiter, score: named * LOOK_AT * 2 + dated };
  });
  return scores.reduce((best, next) => (next.score > best.score ? next : best)).delimiter;
}

const ROWS_AT_ONCE = 2000;
/** The tables in a file. Some exports put a few in one file, each under its own row of names. */
export async function readTables(text: string, signal?: AbortSignal): Promise<CsvTable[]> {
  const tables: { title: string; header: readonly string[]; rows: CsvRecord[] }[] = [];
  let current = { title: "", header: [] as readonly string[], rows: [] as CsvRecord[] };
  let read = 0;
  for (const record of csvRecords(text, findDelimiter(text))) {
    if (isHeader(record.cells)) {
      // A line with one cell right above the names is what the table is called.
      const above = current.rows.at(-1)?.cells.filter(Boolean) ?? [];
      const title = above.length === 1 ? (above[0] as string) : "";
      if (title) current.rows.pop();
      current = { title, header: record.cells, rows: [] };
      tables.push(current);
    } else current.rows.push(record);
    if (++read % ROWS_AT_ONCE === 0) {
      await pause();
      signal?.throwIfAborted();
    }
  }
  if (tables.length) {
    const useful = tables.filter(({ header }) => measuresIn(header));
    return useful.length ? useful : tables;
  }
  // No row names its columns in words Health knows: names it doesn't, or none at all.
  const [first, second] = current.rows;
  if (first && second && !first.cells.some(hasDate) && second.cells.some(hasDate))
    return [{ ...current, header: first.cells, rows: current.rows.slice(1) }];
  return first ? [current] : [];
}
