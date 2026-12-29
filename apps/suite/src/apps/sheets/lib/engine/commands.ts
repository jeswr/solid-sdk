// AUTHORED-BY Claude Opus 5.6

/** What the app's own menus can ask the spreadsheet engine to do to the selection or sheet. */
const COMMANDS = {
  undo: ["univer.command.undo"],
  redo: ["univer.command.redo"],
  repeat: ["sheet.command.repeat-last-action"],
  copy: ["univer.command.copy"],
  cut: ["univer.command.cut"],
  paste: ["univer.command.paste"],
  pasteValues: ["sheet.command.paste-value"],
  pasteFormat: ["sheet.command.paste-format"],
  pasteFormula: ["sheet.command.paste-formula"],
  pasteWidths: ["sheet.command.paste-col-width"],
  selectAll: ["sheet.command.select-all"],
  clearValues: ["sheet.command.clear-selection-content"],
  deleteRows: ["sheet.command.remove-row-confirm"],
  deleteColumns: ["sheet.command.remove-col-confirm"],
  deleteCellsLeft: ["sheet.command.delete-range-move-left-confirm"],
  deleteCellsUp: ["sheet.command.delete-range-move-up-confirm"],
  insertCellsRight: ["sheet.command.insert-range-move-right-confirm"],
  insertCellsDown: ["sheet.command.insert-range-move-down-confirm"],
  hideRows: ["sheet.command.hide-row-confirm"],
  hideColumns: ["sheet.command.hide-col-confirm"],
  showRows: ["sheet.command.set-selected-rows-visible"],
  showColumns: ["sheet.command.set-selected-cols-visible"],
  fitRows: ["sheet.command.set-row-is-auto-height"],
  fitColumns: ["sheet.command.set-col-auto-width"],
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
  alignTop: ["sheet.command.set-vertical-text-align", { value: 1 }],
  alignMiddle: ["sheet.command.set-vertical-text-align", { value: 2 }],
  alignBottom: ["sheet.command.set-vertical-text-align", { value: 3 }],
  paintFormat: ["ui.operation.activate-format-painter"],
  /** Stays on until it is chosen again or Escape is pressed. */
  keepPaintingFormat: ["ui.operation.continuous-format-painter"],
  biggerText: ["sheet.command.set-range-font-increase"],
  smallerText: ["sheet.command.set-range-font-decrease"],
  noTextColour: ["sheet.command.reset-text-color"],
  noFillColour: ["sheet.command.reset-background-color"],
  stackText: ["sheet.command.set-text-rotation", { value: "v" }],
  overflowText: ["sheet.command.set-text-wrap", { value: 1 }],
  clipText: ["sheet.command.set-text-wrap", { value: 2 }],
  wrapText: ["sheet.command.set-text-wrap", { value: 3 }],
  merge: ["sheet.command.add-worksheet-merge-all"],
  mergeAcross: ["sheet.command.add-worksheet-merge-horizontal"],
  mergeDown: ["sheet.command.add-worksheet-merge-vertical"],
  unmerge: ["sheet.command.remove-worksheet-merge"],
  moreDecimals: ["sheet.command.numfmt.add.decimal.command"],
  fewerDecimals: ["sheet.command.numfmt.subtract.decimal.command"],
  numberFormats: ["sheet.operation.open.numfmt.panel"],
  clearFormatting: ["sheet.command.clear-selection-format"],
  conditionalFormatting: ["sheet.operation.open.conditional.formatting.panel", { value: 2 }],
  newFormattingRule: ["sheet.operation.open.conditional.formatting.panel", { value: 3 }],
  // Univer ignores this one unless it is given an object, even an empty one.
  dataValidation: ["data-validation.operation.open-validation-panel", {}],
} as const satisfies Record<string, readonly [string, object?]>;

export type SheetAction = keyof typeof COMMANDS;
/** Undo and redo act on this person's own edits, which a view-only sheet has none of. */
export const sheetCommand = (action: SheetAction): readonly [string, object?] => COMMANDS[action];

/** What a view-only spreadsheet still allows. */
export const READING: ReadonlySet<SheetAction> = new Set<SheetAction>(["copy", "selectAll"]);

export const BORDERS = {
  all: "All borders",
  inside: "Inner borders",
  horizontal: "Horizontal borders",
  vertical: "Vertical borders",
  outside: "Outer border",
  left: "Left border",
  top: "Top border",
  right: "Right border",
  bottom: "Bottom border",
  none: "No borders",
} as const;
export type BorderPlace = keyof typeof BORDERS;
/** The engine's numbers for the ways a border can be drawn. */
export const BORDER_LINES = {
  Thin: 1,
  Medium: 8,
  Thick: 13,
  Dashed: 4,
  Dotted: 3,
  Double: 7,
} as const;
export type BorderLine = keyof typeof BORDER_LINES;

/** A change to the selected cells that needs a value. */
export type SheetChange =
  | { kind: "font"; name: string }
  | { kind: "fontSize"; size: number }
  | { kind: "textColour"; colour: string }
  | { kind: "fillColour"; colour: string }
  | { kind: "borders"; place: BorderPlace; line: BorderLine; colour: string }
  /** Degrees, upwards when positive. */
  | { kind: "rotate"; degrees: number }
  | { kind: "insertRows"; side: "above" | "below"; count: number }
  | { kind: "insertColumns"; side: "left" | "right"; count: number }
  | { kind: "rowHeight"; pixels: number }
  | { kind: "columnWidth"; pixels: number }
  | { kind: "showSheet"; id: string };

export const FONT_SIZE = { min: 6, max: 400 };
const between = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(value)));

export function changeCommand(
  change: SheetChange,
  sheet: { unitId: string; subUnitId: string },
): readonly [string, object] {
  switch (change.kind) {
    case "font":
      return ["sheet.command.set-range-font-family", { value: change.name }];
    case "fontSize":
      return [
        "sheet.command.set-range-fontsize",
        { value: between(change.size, FONT_SIZE.min, FONT_SIZE.max) },
      ];
    case "textColour":
      return ["sheet.command.set-range-text-color", { value: change.colour }];
    case "fillColour":
      return ["sheet.command.set-background-color", { value: change.colour }];
    case "borders":
      return [
        "sheet.command.set-border-basic",
        {
          ...sheet,
          value: {
            type: change.place,
            style: BORDER_LINES[change.line],
            color: change.colour,
          },
        },
      ];
    case "rotate":
      // The engine turns text clockwise.
      return ["sheet.command.set-text-rotation", { value: -change.degrees }];
    case "insertRows":
      return [
        `sheet.command.insert-multi-rows-${change.side === "above" ? "above" : "after"}`,
        { value: change.count },
      ];
    case "insertColumns":
      return [
        `sheet.command.insert-multi-cols-${change.side === "left" ? "before" : "right"}`,
        { value: change.count },
      ];
    case "rowHeight":
      return ["sheet.command.set-row-height", { value: between(change.pixels, 2, 2000) }];
    case "columnWidth":
      return ["sheet.command.set-worksheet-col-width", { value: between(change.pixels, 2, 2000) }];
    case "showSheet":
      return ["sheet.command.set-worksheet-show", { ...sheet, subUnitId: change.id }];
  }
}
