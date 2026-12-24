// AUTHORED-BY Claude Opus 5.6
import type { Snapshot } from "../../src/apps/sheets/lib/contract";

const hex = (digits: string) => `#${digits}`;
const thin = (rgb: string, s = 1) => ({ s, cl: { rgb } });
const at = (startRow: number, startColumn: number, endRow = startRow, endColumn = startColumn) => ({
  startRow,
  endRow,
  startColumn,
  endColumn,
});
const resource = (name: string, data: unknown) => ({ name, data: JSON.stringify(data) });

/** A 1 by 1 blue picture. */
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==";

/** A sheet with one of everything that a person can see in a cell. */
export function printBook(): Snapshot {
  return {
    id: "print-book",
    name: "Print book",
    appVersion: "1.2.0",
    locale: "enUS",
    styles: {
      head: {
        bl: 1,
        fs: 14,
        ff: "Georgia",
        cl: { rgb: hex("ffffff") },
        bg: { rgb: hex("1a5fb4") },
        ht: 2,
        vt: 2,
      },
      money: { n: { pattern: '"£"#,##0.00' } },
      date: { n: { pattern: "dd/mm/yyyy" } },
      percent: { n: { pattern: "0.0%" } },
    },
    sheetOrder: ["one", "two", "hidden", "empty"],
    sheets: {
      one: {
        id: "one",
        name: "Costs",
        rowCount: 200,
        columnCount: 26,
        defaultColumnWidth: 88,
        defaultRowHeight: 24,
        freeze: { startRow: 1, startColumn: -1, ySplit: 1, xSplit: 0 },
        mergeData: [at(0, 0, 0, 3), at(8, 0, 9, 1)],
        rowData: { 0: { h: 40 }, 6: { h: 60 }, 7: { hd: 1 }, 12: { h: 90 } },
        columnData: { 0: { w: 140 }, 4: { hd: 1 } },
        cellData: {
          0: { 0: { v: "Costs for the year", s: "head" } },
          1: {
            0: { v: "Bold", s: { bl: 1 } },
            1: { v: "Italic", s: { it: 1, ht: 3 } },
            2: { v: "Under", s: { ul: { s: 1 } } },
            3: { v: "Struck", s: { st: { s: 1 }, cl: { rgb: hex("c01c28") } } },
            4: { v: "Hidden column" },
          },
          2: {
            0: { v: "Money, date, share" },
            1: { v: 1234.5, t: 2, s: "money" },
            2: { v: 46_054, t: 2, s: "date" },
            3: { v: 0.256, t: 2, s: "percent" },
          },
          3: {
            0: { v: "A long text that runs over the empty cells beside it" },
          },
          4: {
            0: { v: "A long text that is cut off by its neighbour", s: { tb: 1 } },
            1: { v: "Next" },
          },
          5: {
            0: { v: "A long text that is clipped to its own cell", s: { tb: 2 } },
          },
          6: {
            0: { v: "A long text that wraps onto as many lines as it needs", s: { tb: 3 } },
            1: { v: 123_456_789_012, t: 2, s: { n: { pattern: "#,##0.00" } } },
            2: { v: "Turned", s: { tr: { a: -45 } } },
            3: { v: "Up", s: { tr: { a: 0, v: 1 } } },
          },
          7: { 0: { v: "Hidden row" } },
          8: {
            0: {
              v: "Merged",
              s: {
                ht: 2,
                vt: 2,
                bd: {
                  t: thin(hex("000000")),
                  b: thin(hex("000000")),
                  l: thin(hex("000000")),
                  r: thin(hex("000000")),
                },
              },
            },
            1: { s: { bd: { t: thin(hex("000000")), r: thin(hex("000000")) } } },
            2: { v: 10, t: 2 },
            3: { v: 1, t: 3 },
          },
          9: {
            0: { s: { bd: { b: thin(hex("000000")), l: thin(hex("000000")) } } },
            1: { s: { bd: { b: thin(hex("000000")), r: thin(hex("000000")) } } },
            2: { v: 60, t: 2 },
            3: { v: 0, t: 3 },
          },
          10: {
            0: {
              p: {
                id: "link",
                body: {
                  dataStream: "See the guide\r\n",
                  textRuns: [{ st: 0, ed: 3, ts: { bl: 1 } }],
                  customRanges: [
                    {
                      startIndex: 8,
                      endIndex: 12,
                      rangeId: "guide",
                      rangeType: 0,
                      properties: { url: "https://example.org/guide" },
                    },
                  ],
                },
                documentStyle: {},
              },
            },
            1: { v: "Ready" },
            2: { v: 95, t: 2 },
          },
          11: {
            0: { v: 7, t: 2 },
            1: { v: 80, t: 2 },
            2: { v: "Double", s: { bd: { b: thin(hex("1a5fb4"), 7), t: thin(hex("c01c28"), 4) } } },
          },
          12: {
            0: {
              p: {
                id: "picture",
                body: {
                  dataStream: "\b\r\n",
                  customBlocks: [{ startIndex: 0, blockId: "dot" }],
                },
                documentStyle: {},
                drawings: {
                  dot: { source: PIXEL, docTransform: { size: { width: 60, height: 40 } } },
                },
              },
            },
          },
        },
      },
      two: {
        id: "two",
        name: "Notes",
        rowCount: 100,
        columnCount: 20,
        cellData: { 0: { 0: { v: "Second sheet" } } },
      },
      hidden: {
        id: "hidden",
        name: "Secret",
        hidden: 1,
        rowCount: 10,
        columnCount: 5,
        cellData: { 0: { 0: { v: "Hidden sheet" } } },
      },
      empty: { id: "empty", name: "Empty", rowCount: 10, columnCount: 5, cellData: {} },
    },
    resources: [
      resource("SHEET_CONDITIONAL_FORMATTING_PLUGIN", {
        one: [
          {
            cfId: "high",
            stopIfTrue: false,
            ranges: [at(8, 2, 10, 2)],
            rule: {
              type: "highlightCell",
              subType: "number",
              operator: "greaterThan",
              value: 50,
              style: { bg: { rgb: hex("f8d7da") }, cl: { rgb: hex("7a1020") } },
            },
          },
          {
            cfId: "bar",
            stopIfTrue: false,
            ranges: [at(11, 0, 11, 1)],
            rule: {
              type: "dataBar",
              isShowValue: true,
              config: {
                min: { type: "num", value: 0 },
                max: { type: "num", value: 100 },
                isGradient: false,
                positiveColor: hex("8ff0a4"),
                nativeColor: hex("f66151"),
              },
            },
          },
        ],
      }),
      resource("SHEET_DATA_VALIDATION_PLUGIN", {
        one: [
          { uid: "done", type: "checkbox", ranges: [at(8, 3, 9, 3)], formula1: "1", formula2: "0" },
          { uid: "state", type: "list", ranges: [at(10, 1)], formula1: "Ready,Waiting" },
        ],
      }),
    ],
  } as unknown as Snapshot;
}

/** Rows of numbers under a frozen first row. */
export function longBook(rows: number, columns = 6): Snapshot {
  const cellData: Record<number, Record<number, object>> = { 0: {} };
  for (let column = 0; column < columns; column++)
    (cellData[0] as Record<number, object>)[column] = { v: `Head ${column + 1}`, s: { bl: 1 } };
  for (let row = 1; row < rows; row++) {
    const cells: Record<number, object> = {};
    for (let column = 0; column < columns; column++) cells[column] = { v: row * 10 + column, t: 2 };
    cellData[row] = cells;
  }
  return {
    id: "long-book",
    name: "Long book",
    appVersion: "1.2.0",
    locale: "enUS",
    styles: {},
    sheetOrder: ["long"],
    sheets: {
      long: {
        id: "long",
        name: "Long",
        rowCount: rows + 100,
        columnCount: 26,
        defaultColumnWidth: 88,
        defaultRowHeight: 24,
        freeze: { startRow: 1, startColumn: -1, ySplit: 1, xSplit: 0 },
        cellData,
      },
    },
    resources: [],
  } as unknown as Snapshot;
}
