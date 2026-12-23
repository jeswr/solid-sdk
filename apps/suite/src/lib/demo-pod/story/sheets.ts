// AUTHORED-BY Claude Opus 5.6

import { ensureTypeRegistrations } from "@/apps/docs/lib/model/type-index";
import {
  createSheetStorage,
  csvToGrid,
  inferDescriptor,
  type JsonValue,
  type Snapshot,
  SPREADSHEET_CLASS,
} from "@/apps/sheets/lib/model";
import { serializeCsv } from "@/apps/sheets/lib/univer-spike/csv";
import { slug } from "@/apps/sheets/lib/workbook/layout";
import { daysAgo, type StoryContext } from "./context";
import { LINKS, shortDay } from "./facts";

/** A text or number, or a formula with the result it has when the workbook is first opened. */
type Cell = string | number | { readonly formula: string; readonly value: number | string };
interface Sheet {
  name: string;
  widths: number[];
  /** Columns shown as pounds. */
  money: number[];
  rows: Cell[][];
  /** Rows, besides the first, that are set in bold. */
  bold?: number[];
}
const POUNDS = { pattern: '"£"#,##0.00' };

function cell(value: Cell, bold: boolean, money: boolean, header: boolean): JsonValue {
  const style = {
    ...(bold ? { bl: 1 } : {}),
    ...(header ? { bg: { rgb: "#e8eef7" }, cl: { rgb: "#1f2937" } } : {}),
    ...(money && !header ? { n: POUNDS } : {}),
  };
  const content =
    typeof value === "object"
      ? { f: value.formula, v: value.value, t: typeof value.value === "number" ? 2 : 1 }
      : { v: value, t: typeof value === "number" ? 2 : 1 };
  return { ...content, ...(Object.keys(style).length ? { s: style } : {}) };
}
function workbook(id: string, title: string, sheets: Sheet[]): Snapshot {
  return {
    id,
    name: title,
    appVersion: "1.2.0",
    locale: "enUS",
    styles: {},
    sheetOrder: sheets.map((_, index) => `sheet${index + 1}`),
    sheets: Object.fromEntries(
      sheets.map((sheet, index) => [
        `sheet${index + 1}`,
        {
          id: `sheet${index + 1}`,
          name: sheet.name,
          rowCount: 1000,
          columnCount: 26,
          freeze: { startRow: 1, startColumn: 0, xSplit: 0, ySplit: 1 },
          columnData: Object.fromEntries(sheet.widths.map((w, column) => [column, { w }])),
          cellData: Object.fromEntries(
            sheet.rows.map((row, r) => [
              r,
              Object.fromEntries(
                row.map((value, c) => [
                  c,
                  cell(
                    value,
                    r === 0 || !!sheet.bold?.includes(r),
                    sheet.money.includes(c),
                    r === 0,
                  ),
                ]),
              ),
            ]),
          ),
        },
      ]),
    ),
  };
}
const sum = (rows: Cell[][], column: number) =>
  rows.reduce((total, row) => total + (typeof row[column] === "number" ? row[column] : 0), 0);
const total = (rows: Cell[][], column: number, letter: string): Cell => ({
  formula: `=SUM(${letter}2:${letter}${rows.length + 1})`,
  value: sum(rows, column),
});

/**
 * Writes the resources that saving a workbook writes, with the same storage. The app's own
 * `create` would also load the spreadsheet engine, which is too much to download just to
 * open the demo.
 */
export async function seedSheets(story: StoryContext): Promise<void> {
  const { dates, now, session } = story;
  const storage = createSheetStorage(session.fetch, session.storageUrl);
  const root = `${session.storageUrl}sheets/`;
  const create = async (ago: number, title: string, sheets: Sheet[]) => {
    story.setClock(daysAgo(now, ago));
    const container = `${root}${slug(title)}/`;
    await storage.saveSnapshot(container, workbook(crypto.randomUUID(), title, sheets), {
      ifNoneMatch: "*",
    });
    for (const [index, sheet] of sheets.entries()) {
      const csv = serializeCsv(
        sheet.rows.map((row) =>
          row.map((value) => String(typeof value === "object" ? value.value : value)),
        ),
      );
      await storage.saveCsv(container, index + 1, csv);
      await storage.saveDescriptor(
        container,
        index + 1,
        inferDescriptor(sheet.name, csvToGrid(csv)),
      );
    }
    await storage.saveIndex(
      container,
      {
        title,
        created: story.clock(),
        modified: story.clock(),
        creator: session.webId,
        sheets: sheets.map(({ name }, index) => ({ number: index + 1, name })),
      },
      { ifNoneMatch: "*" },
    );
  };

  const budget: Cell[][] = [
    ["Research", 2400, 2310],
    ["Design", 6800, 6150],
    ["Build", 9200, 7480],
    ["Testing on real phones", 900, 420],
    ["Launch day", 350, 45],
    ["Fixes after launch", 1500, 0],
  ].map(([name, planned, spent], index) => [
    name as string,
    planned as number,
    spent as number,
    { formula: `=B${index + 2}-C${index + 2}`, value: (planned as number) - (spent as number) },
  ]);
  const left = sum(budget, 1) - sum(budget, 2);
  await create(2.5, LINKS.projectBudget.label, [
    {
      name: "Budget",
      widths: [210, 110, 110, 110],
      money: [1, 2, 3],
      bold: [budget.length + 1],
      rows: [
        ["Part", "Planned", "Spent", "Left"],
        ...budget,
        [
          "Total",
          total(budget, 1, "B"),
          total(budget, 2, "C"),
          { formula: `=B${budget.length + 2}-C${budget.length + 2}`, value: left },
        ],
      ],
    },
    {
      name: "Hours",
      widths: [130, 90, 90, 90],
      money: [],
      rows: [
        ["Week", "Alice", "Bob", "Sam"],
        ["Four weeks ago", 24, 30, 8],
        ["Three weeks ago", 18, 32, 6],
        ["Two weeks ago", 27, 35, 7],
        ["Last week", 30, 34, 10],
      ],
    },
  ]);

  const costs: Cell[][] = [
    ["Flights", "Alice", 408],
    ["Flat, three nights", "Alice", 330],
    ["Museum tickets", "Bob", 24],
    ["Airport train", "Maya", 13.5],
  ];
  const spent = sum(costs, 2);
  const each = spent / 3;
  const paid = (name: string) =>
    sum(
      costs.filter((row) => row[1] === name),
      2,
    );
  await create(1.2, LINKS.tripCosts.label, [
    {
      name: "Costs",
      widths: [190, 110, 110],
      money: [2],
      bold: [costs.length + 1],
      rows: [["What", "Paid by", "Amount"], ...costs, ["Total", "", total(costs, 2, "C")]],
    },
    {
      name: "Who owes what",
      widths: [120, 110, 130, 150],
      money: [1, 2, 3],
      rows: [
        ["Person", "Paid", "Fair share", "Still to pay"],
        ...["Alice", "Maya", "Bob"].map((name, index): Cell[] => [
          name,
          {
            formula: `=SUMIF(Costs!B2:B${costs.length + 1},A${index + 2},Costs!C2:C${costs.length + 1})`,
            value: paid(name),
          },
          { formula: `=Costs!C${costs.length + 2}/3`, value: each },
          { formula: `=C${index + 2}-B${index + 2}`, value: each - paid(name) },
        ]),
      ],
    },
  ]);

  await create(2.4, LINKS.rota.label, [
    {
      name: `Rota ${shortDay(dates.openDay)}`,
      widths: [130, 170, 130, 130],
      money: [],
      rows: [
        ["Time", "Job", "First", "Second"],
        ["09:00", "Set up tables", "Alice", "Alex"],
        ["10:00", "Gate and tea", "Alex", "Priya"],
        ["11:00", "Children's planting", "Dana", "Alice"],
        ["12:30", "Soup and bread", "Priya", "Tomas"],
        ["13:30", "Garden walk", "Dana", "Gap"],
        ["14:30", "Seed swap", "Tomas", "Gap"],
        ["15:00", "Tidy up", "Everyone", ""],
      ],
    },
  ]);
  await ensureTypeRegistrations({
    webId: session.webId,
    podRoot: session.storageUrl,
    fetchImpl: session.fetch,
    registrations: [{ forClass: SPREADSHEET_CLASS, container: root }],
  });
}
