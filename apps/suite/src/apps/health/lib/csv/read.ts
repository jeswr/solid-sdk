// AUTHORED-BY Claude Opus 5.6
import {
  type DateOrder,
  fileOrder,
  type NumericDate,
  readsTwoWays,
} from "@jeswr/pod-connectors/core/date-order";
import { readNumber } from "@/lib/amounts";
import { canonicalValue, isUnusual } from "../data/metrics";
import type { Measurement, MetricKind } from "../model";
import { pause } from "../pause";
import { type ColumnChoice, type ColumnRole, type CsvUnit, unitIn } from "./columns";
import type { CsvTable } from "./table";
import { numericDate, readWhen } from "./when";

export interface CsvReading {
  readonly line: number;
  readonly at: Date;
  /** One value, or systolic and diastolic, which stay together. In stored units. */
  readonly values: readonly { readonly kind: MetricKind; readonly value: number }[];
  /** Outside the limits that the form asks about too. */
  readonly unusual: boolean;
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
};
const NOTHING = /^(?:|[-–—]+|n\/?a|null|none|nan)$/i;
const POUNDS_IN_A_STONE = 14;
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
/** What may follow a number whose unit is never in doubt: "16 kPa" and "8O" aren't readings. */
const SUFFIX: Record<Exclude<MetricKind, "weight" | "sleep">, RegExp> = {
  systolic: /^(?:mm ?hg|sys\p{L}*)$/iu,
  diastolic: /^(?:mm ?hg|dia\p{L}*)$/iu,
  heartRate: /^(?:bpm|beats(?: per |\/)min(?:ute)?|\/min)$/i,
  steps: /^steps?$/i,
};
type Cell = { value: number } | { problem: string } | "needs-unit";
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
  const [, digits = "", suffix = ""] = /^([^\p{L}]*?)\s*(\p{L}[\p{L}/ .[\]]*)?$/u.exec(cell) ?? [];
  // Only a night in minutes or seconds, and steps, can reach a thousand.
  const long = kind === "steps" || (kind === "sleep" && unit !== "h");
  const read = readNumber(digits, kind === "steps" ? { digits: 0 } : { thousands: long });
  if (read.kind === "unreadable") return unreadable;
  const value = Number(read.kind === "unclear" ? read.whole : read.value);
  if (value < 0) return unreadable;
  if (kind === "steps" && !Number.isInteger(value))
    return { problem: `Steps “${cell}” isn't a whole number.` };
  if (kind !== "weight" && kind !== "sleep")
    return !suffix || SUFFIX[kind].test(suffix.trim()) ? { value } : unreadable;
  const own = unitIn(kind, suffix);
  if (suffix && !own) return unreadable;
  const said = own ?? unit;
  return said ? { value: inUnit(kind, value, said) } : "needs-unit";
}

/** Totals: a file made later that day says more, so what it says isn't part of which one it is. */
const TOTALS = new Set<ColumnRole>(["steps", "sleep"]);
const ROWS_AT_ONCE = 1000;
/** Reads every row as the columns say. `now` tells times that are still to come. */
export async function readReadings(
  { rows }: CsvTable,
  { columns, order }: CsvMapping,
  now: Date,
  signal?: AbortSignal,
): Promise<CsvReadings> {
  const at = (role: ColumnRole) => columns.findIndex((column) => column.role === role);
  const [date, time, high, low, both] = [
    at("date"),
    at("time"),
    at("systolic"),
    at("diastolic"),
    at("pressure"),
  ];
  const single = columns.flatMap(({ role, unit }, index) =>
    role === "weight" || role === "steps" || role === "sleep" || role === "heartRate"
      ? [{ kind: role, unit, index }]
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
  for (const [index, { line, cells }] of rows.entries()) {
    await rest(index);
    const cell = (column: number) => {
      const text = cells[column] ?? "";
      return NOTHING.test(text) ? "" : text;
    };
    const wrong = (reason: string) => problems.push({ line, reason });
    const found: { name: ColumnRole; values: { kind: MetricKind; value: number }[] }[] = [];
    /** Undefined for a cell that says nothing, or something that was dealt with here. */
    const value = (kind: MetricKind, text: string, unit?: CsvUnit, column?: number) => {
      const read = text ? readValue(kind, text, unit) : undefined;
      if (read === "needs-unit") needsUnit.add(column as number);
      else if (read && "problem" in read) wrong(read.problem);
      // A day with none is how many exports write a day that wasn't measured.
      else if (read?.value) return read.value;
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
    const when = readWhen(cell(date), cell(time), shown ?? "day-first", now);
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
      const total = TOTALS.has(name);
      const key = [name, when.key, ...(total ? [] : values.map((entry) => entry.value))].join("|");
      const times = seen.get(key) ?? 0;
      seen.set(key, times + 1);
      if (times && !total) {
        repeated++;
        continue;
      }
      readings.push({
        line,
        at: when.at,
        values,
        unusual: values.some((entry) => isUnusual(entry.kind, entry.value)),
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
  for (const [index, { at, values, identity }] of readings.entries()) {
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
      });
  }
  return result;
}
