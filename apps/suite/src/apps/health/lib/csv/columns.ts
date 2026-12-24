// AUTHORED-BY Claude Opus 5.6
import type { MetricKind } from "../model";
import { hasDate, hasOnlyTime } from "./when";

/**
 * What a column holds. "pressure" is both blood pressure values in one cell: 120/80. "offset" is how
 * far the reader's clock was ahead of UTC, in a file whose times are in UTC.
 */
export type ColumnRole = "skip" | "date" | "time" | "offset" | "pressure" | MetricKind;
export type CsvUnit =
  | "kg"
  | "lb"
  | "st"
  | "h"
  | "min"
  | "s"
  | "mmol/L"
  | "mg/dL"
  | "Cel"
  | "[degF]"
  | "cm"
  | "m"
  | "ft"
  | "in";
export interface ColumnChoice {
  readonly role: ColumnRole;
  /** Unset while nothing says which one it is: a person has to. */
  readonly unit?: CsvUnit | undefined;
}
export const UNIT_CHOICES: Partial<Record<ColumnRole, readonly CsvUnit[]>> = {
  weight: ["kg", "lb", "st"],
  sleep: ["h", "min", "s"],
  glucose: ["mmol/L", "mg/dL"],
  temperature: ["Cel", "[degF]"],
  // The in of "Height in feet" is no inch, so it is looked for last.
  height: ["cm", "m", "ft", "in"],
};

/** "Average heart_rate (bpm)" is "average heart rate"; "com.maker.weight" is "weight". */
function nameOf(header: string): string {
  const plain = header
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/₂/g, "2")
    .replace(/º/g, "°")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .trim();
  const own = /^[a-z][\w.]*\.\w+$/.test(plain) ? plain.slice(plain.lastIndexOf(".") + 1) : plain;
  return own.replace(/[_\s]+/g, " ").trim();
}
/** In the order they are preferred: a reading is noted when it is taken or begins. */
const DATES = [
  /^(?:date|day|datum|fecha|data|timestamp|date ?\/? ?time|date (?:and|&) time|(?:measurement|reading|measured|recorded) (?:date|time|at|on)|date (?:of )?(?:measurement|reading))$/,
  /^start(?: ?(?:date|time))?$/,
  /^end(?: ?(?:date|time))?$/,
];
const TIME = /^(?:time|time of (?:day|measurement)|uhrzeit|heure|hora|ora)$/;
const OFFSET = /^(?:(?:time ?)?zone|time|utc) ?offset$/;
/** One column of the day's figures: not its extremes, targets or what else a scale works out. */
const OTHER =
  /\b(?:max|min|maximum|minimum|highest|lowest|goal|target|change|difference|variability|fat|muscle|bone|lean|water|pressure pulse|pulse pressure|fall(?:ing)? asleep)\b/;
const MEASURES: [Exclude<ColumnRole, "skip" | "date" | "time" | "offset">, RegExp][] = [
  ["systolic", /systol|sistol|^(?:sys|sbp)\b/],
  ["diastolic", /diastol|^(?:dia|dbp)\b/],
  ["pressure", /^(?:blood pressure|bp|blutdruck|reading|tension arterielle)$/],
  // Before the pulse, which a pulse oximeter gives as well.
  [
    "oxygen",
    /\bspo ?2\b|\b(?:oxygen|o2) sat|\bblood oxygen\b|\bpulse ox|^oxygen$|^sauerstoffsattigung/,
  ],
  // The hr of "sleep hr" may as well be hours.
  ["heartRate", /\b(?:pulse|puls|pouls|pulso|heart ?rate|bpm|herzfrequenz)\b|^(?!.*sleep).*\bhr\b/],
  ["weight", /\b(?:weight|gewicht|poids|peso)\b/],
  [
    "steps",
    /^(?:(?:total |daily |number of )?steps?(?: ?count| taken)?|schritte|pas|pasos|passi)$/,
  ],
  ["glucose", /\b(?:glucose|blood sugar|blutzucker|glycemie|glucosa|glucemia|glicemia)\b/],
  // Of the body: a room and a wrist have temperatures too.
  [
    "temperature",
    /^(?:(?:body|oral|ear|forehead|core) )?temp(?:erature)?(?: ?°?[cf]| celsius| fahrenheit)?$|^(?:korpertemperatur|fieber|temperature corporelle|temperatura corporal)$/,
  ],
  // "Taille" is left to the person: it is height in French, and the waist in French and German.
  ["height", /^(?:body )?height\b|^(?:korper)?gro(?:ss|ß)e$|^(?:altura|estatura|statura)$/],
  ["sleep", /\basleep\b|\bslept\b|^(?:total )?sleep(?: duration| time)?$|^hours of sleep$|^schlaf/],
];
const dateRank = (header: string) => DATES.findIndex((pattern) => pattern.test(nameOf(header)));
function measureOf(header: string) {
  const name = nameOf(header);
  return OTHER.test(name) ? undefined : MEASURES.find(([, pattern]) => pattern.test(name))?.[0];
}
/** Whether a row names columns: one is the date, or the time, and there are others. */
export const isHeader = (cells: readonly string[]): boolean =>
  cells.filter(Boolean).length > 1 &&
  !cells.some(hasDate) &&
  cells.some((cell) => dateRank(cell) >= 0 || TIME.test(nameOf(cell)));
/** How many columns are measurements Health keeps. */
export const measuresIn = (header: readonly string[]): number =>
  new Set(header.map(measureOf).filter(Boolean)).size;

const UNITS: [CsvUnit, RegExp][] = [
  ["kg", /^(?:kgs?|kilo(?:gram)?s?)$/],
  ["lb", /^(?:lbs?|pounds?)$/],
  ["st", /^(?:st|stones?)$/],
  ["h", /^(?:h|hrs?|hours?|stunden|std)$/],
  ["min", /^(?:m|mins?|minutes?|minuten)$/],
  ["s", /^(?:s|secs?|seconds?)$/],
  ["mmol/L", /^mmol/],
  ["mg/dL", /^mg/],
  ["Cel", /^(?:c|celsius|centigrade)$/],
  ["[degF]", /^(?:f|fahrenheit)$/],
  ["cm", /^(?:cms?|centimet(?:re|er)s?)$/],
  ["m", /^(?:m|met(?:re|er)s?)$/],
  ["ft", /^(?:ft|feet|foot)$/],
  ["in", /^(?:in|inch(?:es)?)$/],
];
/** The unit some text names, if it is one that this kind of reading can have. */
export function unitIn(role: ColumnRole, text: string): CsvUnit | undefined {
  const words = text
    .toLowerCase()
    .replace(/º/g, " ")
    .split(/[^\p{L}]+/u);
  return UNIT_CHOICES[role]?.find((unit) =>
    words.some((word) => UNITS.some(([code, names]) => code === unit && names.test(word))),
  );
}

const PRESSURE = /^\d{2,3}[^\d/]*\/\s*\d{2,3}(?!\s*[/\d])/;
const SAMPLE = 20;
/** The best guess at what each column holds, for a person to check. */
export function guessColumns(
  header: readonly string[],
  rows: readonly { readonly cells: readonly string[] }[],
): ColumnChoice[] {
  const sample = rows.slice(0, SAMPLE);
  const width = Math.max(header.length, ...sample.map(({ cells }) => cells.length));
  const columns = Array.from({ length: width }, (_, index) => ({
    index,
    name: header[index] ?? "",
    cells: sample.map(({ cells }) => cells[index] ?? "").filter(Boolean),
  }));
  const roles = new Map<number, ColumnRole>();
  const taken = new Set<ColumnRole>();
  const give = (index: number | undefined, role: ColumnRole) => {
    if (index === undefined || taken.has(role) || roles.has(index)) return;
    roles.set(index, role);
    taken.add(role);
  };
  const measured = new Set(columns.map(({ name }) => measureOf(name)).filter(Boolean)).size;
  for (const { index, name, cells } of columns) {
    const measure = measureOf(name);
    // A scale's file repeats the height somebody once gave it in every row.
    if (measure === "height" && measured > 1 && cells.length > 1 && new Set(cells).size === 1)
      continue;
    const both = cells.filter((cell) => PRESSURE.test(cell)).length;
    // A name is worth more than a cell or two with a slip in it.
    if (measure === "pressure" ? both : measure) give(index, measure as ColumnRole);
    else if (!header.length && both && both === cells.length) give(index, "pressure");
  }
  if (taken.has("systolic") || taken.has("diastolic"))
    for (const [index, role] of roles) if (role === "pressure") roles.delete(index);
  // A night belongs to the morning somebody woke, so sleep is noted when it ends.
  const order = taken.has("sleep") && !taken.has("steps") ? [0, 2, 1] : [0, 1, 2];
  for (const rank of order)
    give(columns.find(({ name }) => dateRank(name) === rank)?.index, "date");
  const time = columns.find(({ name }) => TIME.test(nameOf(name)));
  if (time?.cells.some(hasDate)) give(time.index, "date");
  give(columns.find(({ index, cells }) => !roles.has(index) && cells.some(hasDate))?.index, "date");
  give(time?.index, "time");
  give(columns.find(({ name }) => OFFSET.test(nameOf(name)))?.index, "offset");
  if (!header.length)
    give(
      columns.find(({ index, cells }) => !roles.has(index) && cells.some(hasOnlyTime))?.index,
      "time",
    );
  return columns.map(({ index, name }) => {
    const role = roles.get(index) ?? "skip";
    return { role, unit: unitIn(role, name) };
  });
}
/** A person's own choice for a column. Each role is one column's, so another one gives it up. */
export function chooseColumn(
  columns: readonly ColumnChoice[],
  index: number,
  role: ColumnRole,
  header: string,
): ColumnChoice[] {
  return columns.map((column, at) => {
    if (at === index) return { role, unit: unitIn(role, header) };
    const givesUp =
      role !== "skip" &&
      (column.role === role ||
        (role === "pressure" && (column.role === "systolic" || column.role === "diastolic")) ||
        (column.role === "pressure" && (role === "systolic" || role === "diastolic")));
    return givesUp ? { role: "skip" } : column;
  });
}
/** What still has to be chosen before the rows can be read. */
export function missingColumn(columns: readonly ColumnChoice[]): string | undefined {
  const has = (role: ColumnRole) => columns.some((column) => column.role === role);
  if (!has("date")) return "Choose the column that has the dates.";
  if (has("systolic") !== has("diastolic"))
    return "Blood pressure needs two columns: choose systolic and diastolic.";
  if (columns.every(({ role }) => ["skip", "date", "time", "offset"].includes(role)))
    return "Choose at least one column with readings.";
  return undefined;
}
