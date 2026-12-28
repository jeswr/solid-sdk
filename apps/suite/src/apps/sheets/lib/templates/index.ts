// AUTHORED-BY Claude Opus 5.6
/**
 * The ready-made spreadsheets. Each is a whole workbook: formulas, formats, drop-downs and a few
 * example rows to type over. Dates start from today, in the order the reader writes them.
 */

import { dateLocale } from "@/lib/dates";
import type { Snapshot } from "../model/snapshot";
import { indexToColumn } from "../refs/notation";
import { CONDITIONAL_FORMATS, VALIDATIONS } from "../xlsx/rules";
import { COLOURS } from "./colours";

interface Style {
  [key: string]: Style | string | number;
}
interface Cell {
  v?: string | number;
  f?: string;
  s?: string;
}
type Value = Cell | string | number | undefined;
interface Range {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}
interface Rule {
  ranges: Range[];
  rule: Record<string, unknown>;
}

const EDGE = { s: 1, cl: { rgb: COLOURS.edge } };
const style = {
  title: { fs: 20, bl: 1, vt: 2 },
  hint: { cl: { rgb: COLOURS.quiet }, vt: 2 },
  head: { bl: 1, bg: { rgb: COLOURS.heading }, cl: { rgb: COLOURS.headingText }, vt: 2 },
  headEnd: { bl: 1, bg: { rgb: COLOURS.heading }, cl: { rgb: COLOURS.headingText }, ht: 3, vt: 2 },
  label: { bl: 1 },
  end: { ht: 3 },
  wrap: { tb: 3, vt: 1 },
  money: { n: { pattern: "#,##0.00" } },
  total: { bl: 1, bd: { t: EDGE } },
  totalMoney: { bl: 1, bd: { t: EDGE }, n: { pattern: "#,##0.00" } },
  percent: { n: { pattern: "0%" } },
  number: { n: { pattern: "0000" }, ht: 1 },
  time: { n: { pattern: "hh:mm" }, cl: { rgb: COLOURS.quiet }, ht: 3, vt: 1 },
} satisfies Record<string, Style>;

/** The numbers of a date in the reader's order: 24/12/2026, 12/24/2026 or 24.12.2026. */
export function datePattern(locale = dateLocale()): string {
  const names = { day: "dd", month: "mm", year: "yyyy" } as Record<string, string>;
  const parts = new Intl.DateTimeFormat(locale, {
    calendar: "gregory",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(0);
  const pattern = parts
    .map(
      ({ type, value }) =>
        names[type] ?? (type === "literal" && /^[-./ ]+$/.test(value) ? value : ""),
    )
    .join("");
  return /^[dmy]+[-./ ]+[dmy]+[-./ ]+[dmy]+\.?$/.test(pattern) ? pattern : "yyyy-mm-dd";
}

/** The day a week starts on for the reader, as `Date` counts them: 0 is Sunday. */
export function firstWeekday(locale = dateLocale()): number {
  const { language, region } = new Intl.Locale(
    locale ?? new Intl.DateTimeFormat().resolvedOptions().locale,
  ).maximize();
  type Weeks = { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } };
  const known = new Intl.Locale(`${language}-${region}`) as Weeks;
  return (known.getWeekInfo?.() ?? known.weekInfo ?? { firstDay: 1 }).firstDay % 7;
}

const DAY = 86_400_000;
/** A day as the grid counts them. */
const serial = (day: Date) =>
  (Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - Date.UTC(1899, 11, 30)) / DAY;

/** One sheet, written from the top. */
class Page {
  private readonly cells: Record<number, Record<number, Cell>> = {};
  private readonly heights: Record<number, { h: number }> = {};
  private readonly validations: Record<string, unknown>[] = [];
  private readonly formats: Record<string, unknown>[] = [];
  private frozen = 0;
  constructor(
    private readonly name: string,
    private readonly widths: number[],
  ) {}

  /** Rows count from 1, as they do on screen. */
  row(row: number, values: Value[], styles: (string | undefined)[] = [], height?: number) {
    const cells: Record<number, Cell> = {};
    this.cells[row - 1] = cells;
    for (let column = 0; column < Math.max(values.length, styles.length); column++) {
      const value = values[column];
      const s = styles[column];
      const cell = typeof value === "object" ? value : value === undefined ? {} : { v: value };
      if (s || Object.keys(cell).length) cells[column] = { ...(s && { s }), ...cell };
    }
    if (height) this.heights[row - 1] = { h: height };
    return this;
  }
  heading(title: string, hint: Value) {
    return this.row(1, [title], ["title"], 40).row(2, [hint], ["hint"], 24);
  }
  /** The row of column names, which stays in view. */
  head(row: number, names: Value[], ends: number[] = []) {
    this.frozen = row;
    const styles = names.map((_, column) => (ends.includes(column) ? "headEnd" : "head"));
    return this.row(row, names, styles, 28);
  }
  /** Only these choices, from a drop-down. */
  choices(column: number, [first, last]: [number, number], choices: string[]) {
    this.validations.push({
      uid: `choices-${column}`,
      type: "list",
      ranges: [rows(column, column, first, last)],
      formula1: choices.join(","),
      allowBlank: true,
      showDropDown: true,
      errorStyle: 1,
      showErrorMessage: true,
      error: `Choose ${choices.join(", ")}.`,
    });
    return this;
  }
  format(ranges: Range[], rule: Rule["rule"]) {
    this.formats.push({ cfId: `format-${this.formats.length}`, ranges, stopIfTrue: false, rule });
    return this;
  }
  when(ranges: Range[], formula: string, look: Style) {
    return this.format(ranges, {
      type: "highlightCell",
      subType: "formula",
      value: `=${formula}`,
      style: look,
    });
  }
  snapshot(date: string): Snapshot {
    const id = "sheet1";
    const resource = (name: string, rules: unknown[]) =>
      rules.length ? [{ name, data: JSON.stringify({ [id]: rules }) }] : [];
    return {
      id: "template",
      name: this.name,
      appVersion: "",
      locale: "enUS",
      styles: { ...style, date: { n: { pattern: date }, ht: 1 } },
      sheetOrder: [id],
      sheets: {
        [id]: {
          id,
          name: this.name,
          rowCount: 1000,
          columnCount: 26,
          cellData: this.cells,
          rowData: this.heights,
          columnData: Object.fromEntries(this.widths.map((w, column) => [column, { w }])),
          freeze: { xSplit: 0, ySplit: this.frozen, startRow: this.frozen, startColumn: -1 },
        },
      },
      resources: [
        ...resource(CONDITIONAL_FORMATS, this.formats),
        ...resource(VALIDATIONS, this.validations),
      ],
    } as unknown as Snapshot;
  }
}
/** Columns count from 0 and rows from 1; both ends are included. */
const rows = (startColumn: number, endColumn: number, first: number, last: number): Range => ({
  startRow: first - 1,
  endRow: last - 1,
  startColumn,
  endColumn,
});
const between = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

const RED = { cl: { rgb: COLOURS.warning } };
const chip = ({ text, fill }: { text: string; fill: string }): Style => ({
  cl: { rgb: text },
  bg: { rgb: fill },
});
const DONE = chip(COLOURS.done);
const DOING = chip(COLOURS.doing);
const STUCK = chip(COLOURS.stuck);

interface Today {
  date: string;
  today: number;
  /** The first day of this week. */
  week: number;
}

function budget({ date }: Today) {
  const [first, last] = [10, 49];
  const examples: [string, string, number, number][] = [
    ["Salary", "Income", 2800, 2800],
    ["Housing", "Expense", 950, 950],
    ["Food", "Expense", 320, 285],
    ["Transport", "Expense", 120, 134],
    ["Energy and water", "Expense", 140, 128],
    ["Phone and internet", "Expense", 45, 45],
    ["Going out", "Expense", 100, 72],
    ["Savings", "Expense", 300, 300],
  ];
  const page = new Page("Budget", [210, 110, 120, 120, 120]);
  page
    .heading("Monthly budget", "Type over the examples. The totals follow.")
    .row(
      4,
      ["Summary", undefined, "Planned", "Actual", "Difference"],
      ["label", undefined, "end", "end", "end"],
    );
  const sum = (kind: string, column: 2 | 3) => ({
    f: `=SUMIF($B$${first}:$B$${last},"${kind}",${indexToColumn(column + 1)}$${first}:${indexToColumn(column + 1)}$${last})`,
    v: examples.reduce((total, row) => total + (row[1] === kind ? (row[column] as number) : 0), 0),
  });
  const [inPlan, inReal] = [sum("Income", 2), sum("Income", 3)];
  const [outPlan, outReal] = [sum("Expense", 2), sum("Expense", 3)];
  const money = [undefined, undefined, "money", "money", "money"];
  page
    .row(5, ["Income", undefined, inPlan, inReal, { f: "=D5-C5", v: inReal.v - inPlan.v }], money)
    .row(
      6,
      ["Expenses", undefined, outPlan, outReal, { f: "=C6-D6", v: outPlan.v - outReal.v }],
      money,
    )
    .row(
      7,
      [
        "Left over",
        undefined,
        { f: "=C5-C6", v: inPlan.v - outPlan.v },
        { f: "=D5-D6", v: inReal.v - outReal.v },
        { f: "=D7-C7", v: inReal.v - outReal.v - inPlan.v + outPlan.v },
      ],
      ["total", "total", "totalMoney", "totalMoney", "totalMoney"],
    )
    .head(9, ["Category", "Type", "Planned", "Actual", "Difference"], [2, 3, 4]);
  for (const row of between(first, last)) {
    const example = examples[row - first];
    const [, kind, planned = 0, actual = 0] = example ?? [];
    page.row(
      row,
      [
        ...(example ?? [undefined, undefined, undefined, undefined]),
        {
          f: `=IF(AND(C${row}="",D${row}=""),"",IF(B${row}="Income",D${row}-C${row},C${row}-D${row}))`,
          v: example ? (kind === "Income" ? actual - planned : planned - actual) : "",
        },
      ],
      money,
    );
  }
  return page
    .choices(1, [first, last], ["Income", "Expense"])
    .when([rows(4, 4, 5, 7), rows(4, 4, first, last)], "AND(ISNUMBER($E5),$E5<0)", RED)
    .snapshot(date);
}

function todo({ date, today }: Today) {
  const [first, last] = [5, 104];
  const examples: Value[][] = [
    ["Book the dentist", "Done", "High", today - 1],
    ["Renew the insurance", "Doing", "High", today + 2],
    ["Buy a birthday present", "To do", "Medium", today + 5],
    ["Sort the photos", "To do", "Low"],
  ];
  const page = new Page("To-do list", [300, 110, 110, 120, 260]);
  page
    .heading("To-do list", {
      f: `=COUNTIF(B${first}:B${last},"Done")&" of "&COUNTA(A${first}:A${last})&" done"`,
      v: "1 of 4 done",
    })
    .head(4, ["Task", "Status", "Priority", "Due", "Notes"]);
  for (const row of between(first, last))
    page.row(row, examples[row - first] ?? [], [undefined, undefined, undefined, "date"]);
  const all = (from: number, to = from) => [rows(from, to, first, last)];
  return page
    .choices(1, [first, last], ["To do", "Doing", "Done"])
    .choices(2, [first, last], ["High", "Medium", "Low"])
    .when(all(1), `$B${first}="Done"`, DONE)
    .when(all(1), `$B${first}="Doing"`, DOING)
    .when(all(0), `$B${first}="Done"`, { cl: { rgb: COLOURS.quiet }, st: { s: 1 } })
    .when(all(2), `AND($C${first}="High",$B${first}<>"Done")`, { ...RED, bl: 1 })
    .when(all(3), `AND($D${first}<>"",$D${first}<TODAY(),$B${first}<>"Done")`, { ...RED, bl: 1 })
    .snapshot(date);
}

function invoice({ date, today }: Today) {
  const [first, last] = [12, 26];
  const examples: [string, number, number][] = [
    ["Service, by the hour", 8, 45],
    ["Materials", 1, 120],
  ];
  const page = new Page("Invoice", [300, 100, 130, 130]);
  const end = [undefined, undefined, "label"];
  page
    .row(1, ["Invoice"], ["title"], 40)
    .row(3, ["From", undefined, "Invoice number", 1], ["label", undefined, "label", "number"])
    .row(4, ["Your name or business", undefined, "Date", today], [...end, "date"])
    .row(5, ["Your address", undefined, "Due", { f: "=D4+30", v: today + 30 }], [...end, "date"])
    .row(7, ["To"], ["label"])
    .row(8, ["Your customer's name"])
    .row(9, ["Your customer's address"])
    .head(11, ["Item", "Quantity", "Unit price", "Amount"], [1, 2, 3]);
  for (const row of between(first, last)) {
    const example = examples[row - first];
    page.row(
      row,
      [
        ...(example ?? [undefined, undefined, undefined]),
        {
          f: `=IF(OR(B${row}="",C${row}=""),"",B${row}*C${row})`,
          v: example ? example[1] * example[2] : "",
        },
      ],
      [undefined, undefined, "money", "money"],
    );
  }
  const net = examples.reduce((total, [, count, price]) => total + count * price, 0);
  return page
    .row(
      27,
      [undefined, undefined, "Subtotal", { f: `=SUM(D${first}:D${last})`, v: net }],
      [undefined, undefined, "total", "totalMoney"],
    )
    .row(
      28,
      [undefined, "Tax", 0.2, { f: "=ROUND(D27*C28,2)", v: net * 0.2 }],
      [undefined, "end", "percent", "money"],
    )
    .row(
      29,
      [undefined, undefined, "Total", { f: "=D27+D28", v: net * 1.2 }],
      [undefined, undefined, "total", "totalMoney"],
    )
    .row(31, ["Pay to"], ["label"])
    .row(32, ["Your bank and account number"])
    .snapshot(date);
}

function schedule({ date, week }: Today) {
  const columns = between(1, 7);
  const page = new Page("Weekly schedule", [120, ...columns.map(() => 130)]);
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  // Day 1 of the grid's count was a Sunday.
  const nameOf = (day: number) => names[(day - 1) % 7] as string;
  page
    .heading("Weekly schedule", "Change the first day to plan another week.")
    .row(3, ["Week starting", week], ["label", "date"])
    .head(5, [
      "Time",
      ...columns.map((column) => ({
        f: `=TEXT(${indexToColumn(column + 1)}6,"dddd")`,
        v: nameOf(week + column - 1),
      })),
    ]);
  page.row(
    6,
    [
      undefined,
      ...columns.map((column) => ({
        f: column === 1 ? "=B3" : `=${indexToColumn(column)}6+1`,
        v: week + column - 1,
      })),
    ],
    [undefined, ...Array(7).fill("date")],
  );
  for (const hour of between(7, 21)) {
    const lunch = (column: number) =>
      hour === 12 && !/^S/.test(nameOf(week + column - 1)) ? "Lunch" : undefined;
    page.row(hour, [hour / 24, ...columns.map(lunch)], ["time", ...Array(7).fill("wrap")], 32);
  }
  return page.snapshot(date);
}

function tracker({ date, today }: Today) {
  const [first, last] = [5, 104];
  const examples: Value[][] = [
    ["Agree what to do", undefined, "Done", today - 14, today - 10, 1],
    ["First draft", undefined, "In progress", today - 9, today + 2, 0.6],
    ["Ask for comments", undefined, "Not started", today + 3, today + 9, 0],
    ["Finish", undefined, "Not started", today + 10, today + 14, 0],
  ];
  const page = new Page("Project tracker", [260, 130, 120, 115, 115, 70, 110]);
  page
    .heading("Project tracker", {
      f: `=COUNTIF(C${first}:C${last},"Done")&" of "&COUNTA(A${first}:A${last})&" done"`,
      v: "1 of 4 done",
    })
    .head(4, ["Task", "Owner", "Status", "Start", "End", "Days", "Progress"], [5, 6]);
  for (const row of between(first, last)) {
    const [task, owner, status, start, finish, progress] = examples[row - first] ?? [];
    page.row(
      row,
      [
        task,
        owner,
        status,
        start,
        finish,
        {
          f: `=IF(OR(D${row}="",E${row}=""),"",E${row}-D${row}+1)`,
          v: finish === undefined ? "" : Number(finish) - Number(start) + 1,
        },
        progress,
      ],
      [undefined, undefined, undefined, "date", "date", undefined, "percent"],
    );
  }
  const all = (column: number) => [rows(column, column, first, last)];
  return page
    .choices(2, [first, last], ["Not started", "In progress", "Blocked", "Done"])
    .when(all(2), `$C${first}="Done"`, DONE)
    .when(all(2), `$C${first}="In progress"`, DOING)
    .when(all(2), `$C${first}="Blocked"`, STUCK)
    .when(all(4), `AND($E${first}<>"",$E${first}<TODAY(),$C${first}<>"Done")`, { ...RED, bl: 1 })
    .format(all(6), {
      type: "dataBar",
      isShowValue: true,
      config: {
        min: { type: "num", value: 0 },
        max: { type: "num", value: 1 },
        isGradient: false,
        positiveColor: COLOURS.bar,
        nativeColor: COLOURS.bar,
      },
    })
    .snapshot(date);
}

const TEMPLATES: Record<string, (now: Today) => Snapshot> = {
  "sheets-budget": budget,
  "sheets-todo": todo,
  "sheets-invoice": invoice,
  "sheets-weekly-schedule": schedule,
  "sheets-project-tracker": tracker,
};

/** A new workbook from one of `BUILTIN_TEMPLATES`, for somebody who writes dates as `locale` does. */
export function templateSnapshot(id: string, now = new Date(), locale = dateLocale()): Snapshot {
  const build = TEMPLATES[id];
  if (!build) throw new Error("Unknown spreadsheet template");
  const today = serial(now);
  return build({
    date: datePattern(locale),
    today,
    week: today - ((now.getDay() - firstWeekday(locale) + 7) % 7),
  });
}
