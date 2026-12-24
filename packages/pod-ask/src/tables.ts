// AUTHORED-BY Claude Opus 5.6
/** The tables of a spreadsheet, with what each row is called and what each column holds. */
import type { Calendar } from "./calendar.js";
import type { PodItem, PodTable } from "./items.js";
import { readPeriod } from "./period.js";
import { fold, stems } from "./words.js";

/** A long table is read this far, so that one huge file cannot stall an answer. */
const MAX_ROWS = 2000;
export const MAX_COLUMNS = 40;

export interface Column {
  readonly at: number;
  readonly name: string;
  readonly stems: readonly string[];
  /** What nearly all of its cells are. */
  readonly holds: "number" | "time" | "day" | "text";
}
export interface Row {
  readonly cells: readonly string[];
  /** What the row is called: "Design", or "10:00, Gate and tea". */
  readonly label: string;
  readonly labelStems: readonly string[];
  /** The words in all of its cells that are not numbers. */
  readonly stems: ReadonlySet<string>;
  /** "Total, 21150": a sum of the others, and not one of them. */
  readonly total: boolean;
}
export interface Sheet {
  readonly name?: string;
  readonly columns: readonly Column[];
  readonly rows: readonly Row[];
  /** The columns that say what a row is called. */
  readonly label: readonly number[];
  /** Every word of the cells that are not numbers. */
  readonly words: ReadonlySet<string>;
  /** Set when the table is longer than what is read of it. */
  readonly cut: boolean;
}

/** "£1,200.50", "-479.5" or "12%" as a number. A date, a time or a phone number is none. */
export function numberIn(cell: string | undefined): number | undefined {
  const [, sign, digits] =
    /^([-−]?)\s?[£$€]?\s?((?:\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.\d+)?)\s?%?$/u.exec(cell ?? "") ?? [];
  return digits === undefined ? undefined : Number(digits.replaceAll(",", "")) * (sign ? -1 : 1);
}
/** What a number counts: a currency, a percentage, or nothing that is said. */
export const unitIn = (cell: string | undefined): string =>
  /^[-−]?\s?([£$€])/u.exec(cell ?? "")?.[1] ?? (/%$/u.test(cell ?? "") ? "%" : "");
/** "8:30" as "08:30", so that times sort as they are written. */
export function timeIn(cell: string | undefined): string | undefined {
  const [, hours, minutes] = /^(\d{1,2}):(\d{2})(?::\d{2})?$/u.exec(cell ?? "") ?? [];
  return hours && Number(hours) < 24 && Number(minutes) < 60
    ? `${hours.padStart(2, "0")}:${minutes}`
    : undefined;
}
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\p{L}{0,6}";
const DAY = new RegExp(
  `^(?:\\d{4}-\\d{2}-\\d{2}|(?:\\p{L}{3,9},? )?\\d{1,2}(?:st|nd|rd|th)? ${MONTH}(?: \\d{4})?|(?:\\p{L}{3,9},? )?${MONTH} \\d{1,2}(?:, \\d{4})?)$`,
  "u",
);
/** "20 November" as the last one that there was. */
export function dayIn(cell: string | undefined, calendar: Calendar): string | undefined {
  const text = fold(cell ?? "");
  if (!DAY.test(text)) return undefined;
  const { period, rest } = readPeriod(`on ${text}`, calendar, true);
  return period?.from &&
    period.from === period.to &&
    !/[\p{L}\p{N}]/u.test(rest.replace(/\bon\b/u, ""))
    ? period.from
    : undefined;
}

const known = new WeakMap<PodTable, Sheet>();
function sheetOf(table: PodTable): Sheet {
  const before = known.get(table);
  if (before) return before;
  const lines = table.rows.slice(0, MAX_ROWS);
  const columns = table.columns.slice(0, MAX_COLUMNS).map((name, at): Column => {
    const filled = lines.map((cells) => cells[at] ?? "").filter(Boolean);
    const most = (test: (cell: string) => boolean) =>
      filled.length > 0 && filled.filter(test).length >= filled.length * 0.6;
    return {
      at,
      name,
      stems: stems(name.replace(/\([^)]*\)/gu, " ")),
      holds: most((cell) => numberIn(cell) !== undefined)
        ? "number"
        : most((cell) => timeIn(cell) !== undefined)
          ? "time"
          : most((cell) => DAY.test(fold(cell)))
            ? "day"
            : "text",
    };
  });
  const [first, second] = columns;
  // "1, 2, 3" only counts the rows.
  const counted = lines.length > 1 && lines.every((cells, at) => cells[0] === String(at + 1));
  // "14 January, French": the first words after a day or a time say what is then.
  const what =
    columns.slice(1, 4).find(({ holds }) => holds === "text") ??
    (second?.holds === "time" ? second : undefined);
  const label = !second
    ? [0]
    : counted
      ? [1]
      : what && (first?.holds === "time" || first?.holds === "day")
        ? [0, what.at]
        : [0];
  const rows = lines.map((cells): Row => {
    const text = label
      .map((at) => cells[at] ?? "")
      .filter(Boolean)
      .join(", ");
    return {
      cells,
      label: text,
      // "10:00, Gate and tea" is asked for as the gate and tea.
      labelStems: stems(
        label
          .map((at) => cells[at] ?? "")
          .filter((cell) => label.length === 1 || !timeIn(cell))
          .join(" . "),
      ),
      stems: new Set(
        stems(
          cells
            .slice(0, MAX_COLUMNS)
            .filter((cell) => numberIn(cell) === undefined)
            .join(" . "),
        ),
      ),
      total: /^(?:grand |sub-?)?totals?\b|\b(?:sub-?|grand )?total$/iu.test(text),
    };
  });
  const sheet: Sheet = {
    ...(table.name ? { name: table.name } : {}),
    columns,
    label,
    rows,
    words: new Set(rows.flatMap(({ stems }) => [...stems])),
    cut: table.rows.length > MAX_ROWS,
  };
  known.set(table, sheet);
  return sheet;
}
export const sheetsOf = (item: PodItem): readonly Sheet[] => (item.tables ?? []).map(sheetOf);
