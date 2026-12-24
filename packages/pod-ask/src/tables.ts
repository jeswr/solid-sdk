// AUTHORED-BY Claude Opus 5.6
/** The tables of a spreadsheet, with what each row is called and what each column holds. */
import { type Calendar, daysBetween, MONTHS, WEEKDAYS } from "./calendar.js";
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

/** "Tue", "tues" and "Tuesday" as "tuesday", and a month in the same way. */
export function dayName(text: string): string | undefined {
  const word = fold(text).trim();
  return word.length >= 3 && !/^(?:mar(?:k|r)|may[^ ]|sept?$)/u.test(word)
    ? [...WEEKDAYS, ...MONTHS].find((name) => name.startsWith(word))
    : word === "sep" || word === "sept"
      ? "september"
      : undefined;
}
export const PART_OF_DAY = /^(?:mornings?|afternoons?|evenings?|nights?|am|pm)$/iu;
/** A heading for the people who do something. */
export const WHO =
  /^(?:who|names?|person|people|volunteers?|helpers?|hosts?|hosting|cook|driver|cleaner|on duty|assigned(?: to)?|(?:\p{L}+ )?by)$/iu;
/** "Total" and "Total costs" add up the others. "Total Eclipse" is a book. */
const TOTAL =
  /^(?:grand |sub-?\s?)?totals?(?:$|\W*(?:costs?|income|expenses|expenditure|spen[dt]|spending|sales|hours|outgoings|paid|owed|due|amount|balance|for|so far|of|per|left)\b)|\b(?:net|grand|sub-?|the|week|month|overall)\s?total$/iu;

const SLASHED = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})$/u;
/**
 * "21/12/2026" with its month as a word. Which number is the month shows only when a day in the
 * same column is past the twelfth; until then the column stays as it is written.
 */
function spelledDays(rows: PodTable["rows"]): PodTable["rows"] {
  const orders = new Map<number, "day" | "month" | "unclear">();
  for (const cells of rows)
    cells.forEach((cell, at) => {
      const [, first, second] = SLASHED.exec(cell) ?? [];
      const order =
        Number(first) > 12 ? "day" : Number(second) > 12 ? "month" : (undefined as undefined);
      const before = orders.get(at);
      if (order) orders.set(at, before && before !== order ? "unclear" : order);
    });
  if (!orders.size) return rows;
  return rows.map((cells) =>
    cells.map((cell, at) => {
      const order = orders.get(at);
      const [, first, second, year = ""] = SLASHED.exec(cell) ?? [];
      const [date, month] = order === "month" ? [second, first] : [first, second];
      const name = MONTHS[Number(month) - 1];
      return !order || order === "unclear" || !date || !name || Number(date) > 31
        ? cell
        : `${Number(date)} ${name[0]?.toUpperCase()}${name.slice(1)} ${year.padStart(4, "20")}`;
    }),
  );
}

/** Whether another column has some of the same words in its cells. */
const isShared = (lines: PodTable["rows"], at: number) => {
  const own = new Set(
    lines.map((cells) => cells[at]).filter((cell) => cell && /\p{L}/u.test(cell)),
  );
  return lines.some((cells) =>
    cells.some(
      (cell, other) => other !== at && own.has(cell) && !/^(?:yes|no|n\/?a|tbc)$/iu.test(cell),
    ),
  );
};

/**
 * The day of each row. "27 December" and then "3 January" are days that follow each other, so a
 * column without years is read as one run of days, and the run is the one that is nearest to now.
 */
export function daysIn(
  { rows }: Sheet,
  { at }: Column,
  calendar: Calendar,
): ReadonlyMap<Row, string> {
  const days = new Map<Row, string>();
  for (const row of rows) {
    const day = dayIn(row.cells[at], calendar);
    if (day) days.set(row, day);
  }
  const bare = [...days].filter(([row]) => !/\d{4}/u.test(row.cells[at] ?? ""));
  if (!bare.length || bare.length < days.size) return days;
  const { today } = calendar;
  const inYear = (day: string, year: number) => `${year}${day.slice(4)}`;
  const run: (readonly [Row, string, number])[] = [];
  let year = 0;
  for (const [row, day] of bare) {
    const before = run.at(-1)?.[1];
    const gap = before ? daysBetween(inYear(before, 2024), inYear(day, 2024)) : 0;
    year += gap < -183 ? 1 : gap > 183 ? -1 : 0;
    run.push([row, day, year]);
  }
  const from = (base: number) => run.map(([, day, more]) => inYear(day, base + more));
  const sample = from(2024);
  const isRun =
    sample.every((day, one) => !one || day >= (sample[one - 1] as string)) ||
    sample.every((day, one) => !one || day <= (sample[one - 1] as string));
  // Birthdays and the like, in no order, are each a day of their own.
  if (!isRun) return days;
  const now = Number(today.slice(0, 4));
  const away = (dates: readonly string[]) => {
    const [first = "", last = ""] = [[...dates].sort()[0], [...dates].sort().at(-1)];
    if (first <= today && today <= last) return 0;
    // A year of payments that has just ended is behind us.
    return first > today
      ? daysBetween(today, first)
      : daysBetween(last, today) / (daysBetween(first, last) > 120 ? 4 : 1);
  };
  const [best = []] = [now - 2, now - 1, now, now + 1, now + 2]
    .map(from)
    .sort((a, b) => away(a) - away(b));
  return new Map(run.map(([row], one) => [row, best[one] as string]));
}

const known = new WeakMap<PodTable, Sheet>();
function sheetOf(table: PodTable): Sheet {
  const before = known.get(table);
  if (before) return before;
  const lines = spelledDays(table.rows.slice(0, MAX_ROWS));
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
  const wordy = columns
    .slice(1, 4)
    .filter(({ holds, name }) => holds === "text" && !dayName(name) && !PART_OF_DAY.test(name));
  const what =
    // Who does it is asked for, and is not what it is called. Nor is one of two columns that hold
    // the same things: "Main hall" beside "Small hall", or "Driver" beside "Snacks".
    wordy.find(({ name, at }) => !WHO.test(name) && !isShared(lines, at)) ??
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
      total: TOTAL.test(text),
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
