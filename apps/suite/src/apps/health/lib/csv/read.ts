// AUTHORED-BY Claude Opus 5.6
import {
  type DateOrder,
  fileOrder,
  type NumericDate,
  readsTwoWays,
} from "@jeswr/pod-connectors/core/date-order";
import { readNumber } from "@/lib/amounts";
import { canonicalValue, isUnusual, NO_TIME } from "../data/metrics";
import { METRICS, type Measurement, type MetricKind } from "../model";
import { pause } from "../pause";
import { type ColumnChoice, type ColumnRole, type CsvUnit, UNIT_CHOICES, unitIn } from "./columns";
import type { CsvTable } from "./table";
import { numericDate, readWhen } from "./when";

export interface CsvReading {
  readonly line: number;
  readonly at: Date;
  /** One value, or systolic and diastolic, which stay together. In stored units. */
  readonly values: readonly { readonly kind: MetricKind; readonly value: number }[];
  /** Whether the row says a time as well as a day. */
  readonly timed: boolean;
  /** Outside the limits that the form asks about too, or written in a way that may mean another. */
  readonly unusual: boolean;
  /** How a value was read that can be read two ways. */
  readonly doubt?: string;
  /** What makes it this reading and no other, whatever the file is called. */
  readonly identity: string;
}
export interface CsvReadings {
  readonly readings: readonly CsvReading[];
  readonly problems: readonly { readonly line: number; readonly reason: string }[];
  /** Rows with a date and nothing measured. */
  readonly empty: number;
  /** Rows that say the same as one before them. */
  readonly repeated: number;
  /** A date that can be read two ways. Nothing is read until somebody says which is right. */
  readonly unclearDate?: { readonly written: string; readonly date: NumericDate };
  /** Columns whose unit nothing says. Their values are held back until somebody does. */
  readonly needsUnit: readonly number[];
}
export interface CsvMapping {
  readonly columns: readonly ColumnChoice[];
  readonly order?: DateOrder | undefined;
}

const NAMES: Partial<Record<ColumnRole, string>> = {
  weight: "Weight",
  steps: "Steps",
  sleep: "Sleep",
  heartRate: "Heart rate",
  systolic: "Systolic",
  diastolic: "Diastolic",
  pressure: "Blood pressure",
  glucose: "Blood glucose",
  temperature: "Body temperature",
  oxygen: "Blood oxygen",
  height: "Height",
};
const NOTHING = /^(?:|[-–—]+|n\/?a|null|none|nan)$/i;
const POUNDS_IN_A_STONE = 14;
const INCHES_IN_A_FOOT = 12;
/** "97%" and "36.6 °C" without the sign, which says nothing that the column doesn't. */
const withoutSign = (kind: MetricKind, cell: string) =>
  kind === "oxygen"
    ? cell.replace(/ ?%$/, "")
    : kind === "temperature"
      ? cell.replace(/ ?[°º] ?/, " ").trim()
      : cell;
/** "7 h 30 min" and "7:30", as seconds. */
function duration(cell: string): number | undefined {
  const clock = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(cell);
  const said = /^(?:(\d+) ?h(?:ours?|rs?)?)? ?(?:(\d+) ?m(?:in(?:ute)?s?)?)?$/i.exec(cell);
  const found = clock ?? (said?.[1] || said?.[2] ? said : undefined);
  return found
    ? Number(found[1] ?? 0) * 3600 + Number(found[2] ?? 0) * 60 + Number(found[3] ?? 0)
    : undefined;
}
const inUnit = (kind: MetricKind, value: number, unit: CsvUnit): number =>
  unit === "st"
    ? canonicalValue(kind, value * POUNDS_IN_A_STONE, "lb")
    : canonicalValue(kind, value, unit);
/** Kinds whose readings come in more than one unit. */
type WithUnit = "weight" | "sleep" | "glucose" | "temperature" | "height";
const hasUnits = (kind: MetricKind): kind is WithUnit => UNIT_CHOICES[kind] !== undefined;
/** What may follow a number whose unit is never in doubt: "16 kPa" and "8O" aren't readings. */
const SUFFIX: Record<Exclude<MetricKind, WithUnit>, RegExp> = {
  systolic: /^(?:mm ?hg|sys\p{L}*)$/iu,
  diastolic: /^(?:mm ?hg|dia\p{L}*)$/iu,
  heartRate: /^(?:bpm|beats(?: per |\/)min(?:ute)?|\/min)$/i,
  steps: /^steps?$/i,
  oxygen: /^(?:sp)?o2$/i,
};
type Cell = { value: number; doubt?: string } | { problem: string } | "needs-unit";
function readValue(kind: MetricKind, cell: string, unit: CsvUnit | undefined): Cell {
  const unreadable = { problem: `${NAMES[kind]} “${cell}” isn't a number Health can read.` };
  if (kind === "sleep") {
    const seconds = duration(cell);
    if (seconds !== undefined) return { value: seconds };
  }
  if (kind === "weight") {
    const stones = /^(\d+) ?st(?:ones?)? ?(\d+(?:[.,]\d+)?) ?(?:lbs?|pounds?)?$/i.exec(cell);
    if (stones) {
      const pounds = Number(stones[1]) * POUNDS_IN_A_STONE;
      return { value: inUnit(kind, pounds + Number(String(stones[2]).replace(",", ".")), "lb") };
    }
  }
  if (kind === "height") {
    const feet =
      /^(\d) ?(?:ft\.?|feet|foot|['’′]) ?(?:(\d{1,2}(?:[.,]\d+)?) ?(?:in(?:ch(?:es)?|\.)?|["”″]|''|’’)?)?$/i.exec(
        cell,
      );
    const inches = Number(feet?.[2]?.replace(",", ".") ?? 0);
    if (feet && inches < INCHES_IN_A_FOOT)
      return { value: inUnit(kind, Number(feet[1]) * INCHES_IN_A_FOOT + inches, "in") };
  }
  const [, digits = "", suffix = ""] =
    /^([^\p{L}]*?)\s*(\p{L}[\p{L}/ .[\]]*)?$/u.exec(withoutSign(kind, cell)) ?? [];
  // Only a night in minutes or seconds, and steps, can reach a thousand.
  const long = kind === "steps" || (kind === "sleep" && unit !== "h");
  const read = readNumber(digits, kind === "steps" ? { digits: 0 } : { thousands: long });
  if (read.kind === "unreadable") return unreadable;
  const value = Number(read.kind === "unclear" ? read.whole : read.value);
  if (value < 0) return unreadable;
  if (kind === "steps" && !Number.isInteger(value))
    return { problem: `Steps “${cell}” isn't a whole number.` };
  if (!hasUnits(kind)) {
    if (suffix && !SUFFIX[kind].test(suffix.trim())) return unreadable;
    // A spreadsheet shows 0.97 as 97% and may save either.
    return {
      value: kind === "oxygen" && value <= 1 ? Number((value * 100).toPrecision(12)) : value,
    };
  }
  const own = unitIn(kind, suffix);
  if (suffix && !own) return unreadable;
  const said = own ?? unit;
  if (!said) return "needs-unit";
  return {
    value: inUnit(kind, value, said),
    ...(looksLikeTwoParts(digits, said) ? { doubt: `“${cell}” read as a decimal` } : {}),
  };
}
/** "11.10" stones is 11 st 10 lb to many people, and "5.11" feet is 5 ft 11 in; never to a calculator. */
const looksLikeTwoParts = (digits: string, unit: CsvUnit) => {
  const per = unit === "st" ? POUNDS_IN_A_STONE : unit === "ft" ? INCHES_IN_A_FOOT : 0;
  const rest = Number(/^\d+[.,](\d{1,2})$/.exec(digits)?.[1] ?? 0);
  return rest > 0 && rest < per;
};
/**
 * The cells that each row has room for, by the columns that have a name or a role, and how many
 * empty ones may follow. A row with more has a comma that isn't between two cells, and nobody can
 * tell which: 9,876 steps would be read as 9.
 */
function widths({ header, rows }: CsvTable, columns: readonly ColumnChoice[]) {
  const narrowest = rows.reduce((least, { cells }) => Math.min(least, cells.length), Infinity);
  const named = header.length ? header.findLastIndex(Boolean) + 1 : narrowest;
  const filled = Math.max(named, columns.findLastIndex(({ role }) => role !== "skip") + 1);
  // Some exports end every row with a comma.
  return { filled, all: Math.max(filled, header.length, narrowest) };
}
const TOO_WIDE =
  "This row has more cells than there are columns. A number or note with a comma in it needs quotes: “9,876”.";

/** Totals: a file made later that day says more, so what it says isn't part of which one it is. */
const TOTALS = new Set<ColumnRole>(["steps", "sleep"]);
const ROWS_AT_ONCE = 1000;
/** Reads every row as the columns say. `now` tells times that are still to come. */
export async function readReadings(
  table: CsvTable,
  { columns, order }: CsvMapping,
  now: Date,
  signal?: AbortSignal,
): Promise<CsvReadings> {
  const { rows } = table;
  const width = widths(table, columns);
  const at = (role: ColumnRole) => columns.findIndex((column) => column.role === role);
  const [date, time, offset, high, low, both] = [
    at("date"),
    at("time"),
    at("offset"),
    at("systolic"),
    at("diastolic"),
    at("pressure"),
  ];
  const single = columns.flatMap(({ role, unit }, index) =>
    role in METRICS && role !== "systolic" && role !== "diastolic"
      ? [{ kind: role as MetricKind, unit, index }]
      : [],
  );
  const readings: CsvReading[] = [];
  const problems: { line: number; reason: string }[] = [];
  const needsUnit = new Set<number>();
  let empty = 0;
  let repeated = 0;
  const rest = async (index: number) => {
    if (index % ROWS_AT_ONCE !== 0) return;
    await pause();
    signal?.throwIfAborted();
  };

  const numeric: NumericDate[] = [];
  let unclearDate: CsvReadings["unclearDate"];
  for (const [index, { cells }] of rows.entries()) {
    await rest(index);
    const written = cells[date] ?? "";
    const found = numericDate(written);
    if (!found) continue;
    numeric.push(found);
    if (!unclearDate && readsTwoWays(found)) unclearDate = { written, date: found };
  }
  const shown = order ?? fileOrder(numeric);
  if (unclearDate && !shown)
    return { readings, problems, empty, repeated, unclearDate, needsUnit: [] };

  const seen = new Map<string, number>();
  const exacts = new Set<string>();
  for (const [index, { line, cells }] of rows.entries()) {
    await rest(index);
    const cell = (column: number) => {
      const text = cells[column] ?? "";
      return NOTHING.test(text) ? "" : text;
    };
    const wrong = (reason: string) => problems.push({ line, reason });
    if (cells.length > width.all || cells.findLastIndex(Boolean) >= width.filled) {
      wrong(TOO_WIDE);
      continue;
    }
    const doubts = new Map<ColumnRole, string>();
    const found: { name: ColumnRole; values: { kind: MetricKind; value: number }[] }[] = [];
    /** Undefined for a cell that says nothing, or something that was dealt with here. */
    const value = (kind: MetricKind, text: string, unit?: CsvUnit, column?: number) => {
      const read = text ? readValue(kind, text, unit) : undefined;
      if (read === "needs-unit") needsUnit.add(column as number);
      else if (read && "problem" in read) wrong(read.problem);
      // A day with none is how many exports write a day that wasn't measured.
      else if (read?.value) {
        if (read.doubt) doubts.set(kind, read.doubt);
        return read.value;
      }
      return undefined;
    };
    const before = problems.length;
    for (const { kind, unit, index: column } of single) {
      const one = value(kind, cell(column), unit, column);
      if (one !== undefined) found.push({ name: kind, values: [{ kind, value: one }] });
    }
    const [above = "", below = ""] =
      both < 0
        ? [cell(high), cell(low)]
        : cell(both)
            .split("/")
            .map((text) => text.trim());
    if (above || below) {
      const systolic = value("systolic", above);
      const diastolic = value("diastolic", below);
      if (systolic && diastolic)
        found.push({
          name: "pressure",
          values: [
            { kind: "systolic", value: systolic },
            { kind: "diastolic", value: diastolic },
          ],
        });
      else if (problems.length === before)
        wrong("Blood pressure needs a systolic and a diastolic value.");
    }
    const when = readWhen(cell(date), cell(time), shown ?? "day-first", now, offset >= 0);
    if ("problem" in when) {
      // One reason is enough for a row that can't be placed anyway.
      problems.length = before;
      wrong(when.problem);
      continue;
    }
    if (!found.length) {
      if (problems.length === before && !needsUnit.size) empty++;
      continue;
    }
    for (const { name, values } of found) {
      const exact = [name, when.key, ...values.map((entry) => entry.value)].join("|");
      if (exacts.has(exact)) {
        repeated++;
        continue;
      }
      exacts.add(exact);
      // The parts of a day's total have only their order to tell them apart.
      const key = TOTALS.has(name) ? `${name}|${when.key}` : exact;
      const times = seen.get(key) ?? 0;
      seen.set(key, times + 1);
      const [upper, lower] = values;
      const swapped = !!upper && !!lower && upper.value <= lower.value;
      const unclear = doubts.get(name);
      readings.push({
        line,
        at: when.at,
        values,
        timed: when.timed,
        unusual: swapped || !!unclear || values.some((entry) => isUnusual(entry.kind, entry.value)),
        ...(unclear ? { doubt: unclear } : {}),
        identity: times ? `${key}|${times + 1}` : key,
      });
    }
  }
  return { readings, problems, empty, repeated, needsUnit: [...needsUnit] };
}

/** The readings as they are saved, each at the same address whenever its file is imported. */
export async function toMeasurements(
  readings: readonly CsvReading[],
  options: {
    base: string;
    source: string;
    fingerprint: (identity: string) => Promise<string>;
  },
): Promise<Measurement[]> {
  const result: Measurement[] = [];
  for (const [index, { at, values, identity, timed }] of readings.entries()) {
    if (index % ROWS_AT_ONCE === 0) await pause();
    const id = `csv-${await options.fingerprint(identity)}`;
    for (const { kind, value } of values)
      result.push({
        // The ending is what keeps a blood pressure pair together, as for one typed in.
        iri: `${options.base}observations/import#${values.length > 1 ? `${id}-${kind}` : id}`,
        kind,
        at,
        value,
        source: options.source,
        // Noon stands in for the time, and nobody should take it for one. A day's total has none.
        ...(timed || TOTALS.has(kind) ? {} : { note: NO_TIME }),
      });
  }
  return result;
}
