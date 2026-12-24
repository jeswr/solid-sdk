// AUTHORED-BY Claude Opus 5.6
import { CELL_INKS } from "@jeswr/solid-sheets";

/** What a new drop-down list offers until somebody types over it. */
export const FIRST_OPTION = "Option 1";

/** What the app's own menus can ask the spreadsheet engine to do to the selection or sheet. */
const COMMANDS = {
  undo: ["univer.command.undo"],
  redo: ["univer.command.redo"],
  cut: ["univer.command.cut"],
  copy: ["univer.command.copy"],
  paste: ["univer.command.paste"],
  // These ask first where an array formula would lose a part.
  deleteRows: ["sheet.command.remove-row-confirm"],
  deleteColumns: ["sheet.command.remove-col-confirm"],
  rowAbove: ["sheet.command.insert-row-before", { value: 1 }],
  rowBelow: ["sheet.command.insert-row-after", { value: 1 }],
  columnLeft: ["sheet.command.insert-col-before", { value: 1 }],
  columnRight: ["sheet.command.insert-col-after", { value: 1 }],
  newSheet: ["sheet.command.insert-sheet"],
  sum: ["formula-ui.operation.insert-function", { value: "SUM" }],
  average: ["formula-ui.operation.insert-function", { value: "AVERAGE" }],
  count: ["formula-ui.operation.insert-function", { value: "COUNT" }],
  min: ["formula-ui.operation.insert-function", { value: "MIN" }],
  max: ["formula-ui.operation.insert-function", { value: "MAX" }],
  moreFunctions: ["formula-ui.operation.more-functions"],
  freezeRow: ["sheet.command.set-first-row-frozen"],
  freezeColumn: ["sheet.command.set-first-column-frozen"],
  freezeSelection: ["sheet.command.set-selection-frozen"],
  unfreeze: ["sheet.command.cancel-frozen"],
  gridlines: ["sheet.command.toggle-gridlines"],
  bold: ["sheet.command.set-range-bold"],
  italic: ["sheet.command.set-range-italic"],
  underline: ["sheet.command.set-range-underline"],
  strikethrough: ["sheet.command.set-range-stroke"],
  alignLeft: ["sheet.command.set-horizontal-text-align", { value: 1 }],
  alignCentre: ["sheet.command.set-horizontal-text-align", { value: 2 }],
  alignRight: ["sheet.command.set-horizontal-text-align", { value: 3 }],
  overflowText: ["sheet.command.set-text-wrap", { value: 1 }],
  clipText: ["sheet.command.set-text-wrap", { value: 2 }],
  wrapText: ["sheet.command.set-text-wrap", { value: 3 }],
  borders: [
    "sheet.command.set-border-basic",
    { value: { type: "all", color: CELL_INKS.Black, style: 1 } },
  ],
  noBorders: [
    "sheet.command.set-border-basic",
    { value: { type: "none", color: CELL_INKS.Black, style: 0 } },
  ],
  merge: ["sheet.command.add-worksheet-merge-all"],
  unmerge: ["sheet.command.remove-worksheet-merge"],
  moreDecimals: ["sheet.command.numfmt.add.decimal.command"],
  fewerDecimals: ["sheet.command.numfmt.subtract.decimal.command"],
  numberFormats: ["sheet.operation.open.numfmt.panel"],
  clearFormatting: ["sheet.command.clear-selection-format"],
  conditionalFormatting: ["sheet.operation.open.conditional.formatting.panel", { value: 2 }],
  newFormattingRule: ["sheet.operation.open.conditional.formatting.panel", { value: 3 }],
  // Univer ignores this one unless it is given an object, even an empty one.
  dataValidation: ["data-validation.operation.open-validation-panel", {}],
  // What a rule leaves out comes from the engine's own first rule, a number of 100.
  dropDownList: [
    "data-validation.command.addRuleAndOpen",
    {
      rule: {
        type: "list",
        operator: undefined,
        formula1: `${FIRST_OPTION},Option 2`,
        formula2: "",
        renderMode: 2,
      },
    },
  ],
  tickBoxes: [
    "data-validation.command.insert-quick-rule",
    {
      rule: { type: "checkbox", operator: undefined, formula1: undefined, formula2: undefined },
    },
  ],
} as const satisfies Record<string, readonly [string, object?]>;

export type SheetAction = keyof typeof COMMANDS;
/** Undo and redo act on this person's own edits, which a view-only sheet has none of. */
export const sheetCommand = (action: SheetAction): readonly [string, object?] => COMMANDS[action];

/** One change to how the selected cells look; null takes their own colour away. */
export type CellLook =
  | { readonly fill: string | null }
  | { readonly text: string | null }
  | { readonly size: number };
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 18, 24, 36] as const;
export const lookCommand = (look: CellLook): readonly [string, object?] => {
  if ("size" in look) return ["sheet.command.set-range-fontsize", { value: look.size }];
  const [name, value] =
    "fill" in look ? ["background-color", look.fill] : ["range-text-color", look.text];
  return value === null
    ? [`sheet.command.reset-${name}`]
    : [`sheet.command.set-${name}`, { value }];
};

/** Number formats as a file stores them, by the name the Format menu shows. */
export const NUMBER_FORMATS = {
  Automatic: "",
  "Plain text": "@",
  Number: "#,##0.00",
  Percent: "0.00%",
  "Currency (£)": '"£"#,##0.00',
  "Currency (€)": '"€"#,##0.00',
  "Currency ($)": '"$"#,##0.00',
  Date: "yyyy-mm-dd",
  Time: "hh:mm",
  "Date and time": "yyyy-mm-dd hh:mm",
} as const;
export type NumberFormat = keyof typeof NUMBER_FORMATS;
