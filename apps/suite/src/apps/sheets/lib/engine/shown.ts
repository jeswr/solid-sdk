// AUTHORED-BY Claude Opus 5.6
/** One sheet cell by cell as the engine shows it, for printing. */
import {
  CellValueType,
  DataValidationRenderMode,
  DataValidationType,
  type ICellData,
  type IRange,
  type IStyleData,
  type Nullable,
  type Workbook,
} from "@univerjs/core";
import { iconMap } from "@univerjs/preset-sheets-conditional-formatting";
import { FormulaDataModel } from "@univerjs/preset-sheets-core";
import { SheetDataValidationModel } from "@univerjs/preset-sheets-data-validation";
import type { Univer } from "@univerjs/presets";
import { plainColour } from "../print/colour";
import type { ShownCell, ShownSheet } from "../print/source";

/** What conditional formats and validation add to a cell on its way to the screen. */
type Dressed = ICellData & {
  linkUrl?: string;
  coverable?: boolean;
  fontRenderExtension?: { isSkip?: boolean };
  dataBar?: ShownCell["bar"];
  iconSet?: { iconType: string; iconId: string };
};
/** How the engine's lists and checkboxes read their own rule. */
interface Validator {
  skipDefaultFontRender(rule: unknown, value: unknown, at: object): boolean;
  parseFormulaSync(rule: unknown, workbook: string, sheet: string): { formula1: unknown };
  getListWithColorMap(rule: unknown): Record<string, string>;
}

/** The engine's grey behind a chosen value that has no colour of its own. */
const GREY = "var(--surface-2)";

const visibleStyle = (style: Nullable<IStyleData>) =>
  !!style &&
  (!!style.bg?.rgb || Object.values(style.bd ?? {}).some((border) => border && border.s > 0));

function ends(count: number, size: (index: number) => number): Float64Array {
  const list = new Float64Array(count);
  let total = 0;
  for (let index = 0; index < count; index++) {
    total += size(index);
    list[index] = total;
  }
  return list;
}

export function shownSheet(
  workbook: Workbook,
  injector: ReturnType<Univer["__getInjector"]>,
  sheetId: string,
): ShownSheet | undefined {
  const sheet = workbook.getSheetBySheetId(sheetId);
  if (!sheet) return undefined;
  const book = workbook.getUnitId();
  const styles = workbook.getStyles();
  const rules = injector.get(SheetDataValidationModel);
  const spills = Object.values(
    injector.get(FormulaDataModel).getArrayFormulaRange()?.[book]?.[sheetId] ?? {},
  ).flatMap((row) => Object.values((row ?? {}) as Record<number, IRange>));

  let row = -1;
  let column = -1;
  const seen = (atRow: number, atColumn: number) => {
    row = Math.max(row, atRow);
    column = Math.max(column, atColumn);
  };
  const lastText = new Map<number, number>();
  const drawn = new Map<string, boolean>();
  const hasLook = (style: ICellData["s"]) => {
    if (typeof style !== "string") return visibleStyle(style);
    let known = drawn.get(style);
    if (known === undefined) {
      known = visibleStyle(styles.get(style));
      drawn.set(style, known);
    }
    return known;
  };
  sheet.getCellMatrix().forValue((atRow, atColumn, value) => {
    // It passes over cells that hold nothing at all.
    const cell = value as ICellData;
    const holds = (cell.v ?? "") !== "" || !!cell.p;
    if (holds || hasLook(cell.s)) seen(atRow, atColumn);
    if (!holds) return;
    // In order, so what is left is the last one of its row.
    if (cell.p || (typeof cell.v === "string" && cell.t !== CellValueType.NUMBER))
      lastText.set(atRow, atColumn);
    else lastText.delete(atRow);
  });
  for (const range of spills) if (range) seen(range.endRow, range.endColumn);

  const { startRow, startColumn, xSplit, ySplit } = sheet.getFreeze();
  const rule = (atRow: number, atColumn: number, cell: Dressed) => {
    const found = rules.getRuleByLocation(book, sheetId, atRow, atColumn);
    if (!found) return {};
    const reader = rules.getValidator(found.type) as unknown as Validator;
    const value = sheet.getCellRaw(atRow, atColumn)?.v ?? null;
    if (found.type === DataValidationType.CHECKBOX) {
      const at = { unitId: book, subUnitId: sheetId, row: atRow, column: atColumn };
      if (!reader.skipDefaultFontRender(found, value, at)) return {};
      const { formula1 } = reader.parseFormulaSync(found, book, sheetId);
      return { checkbox: String(value) === String(formula1), hideValue: true };
    }
    if (found.type !== DataValidationType.LIST && found.type !== DataValidationType.LIST_MULTIPLE)
      return {};
    // An arrow or plain text has its colour in the cell's own fill.
    const plain =
      found.renderMode === DataValidationRenderMode.TEXT ||
      found.renderMode === DataValidationRenderMode.ARROW;
    if (plain || (cell.v ?? "") === "") return { blocks: true };
    // The rule holds any text: only colours are drawn as colours.
    const colour = plainColour(reader.getListWithColorMap(found)[String(cell.v)]);
    return { blocks: true, chip: colour || GREY };
  };

  return {
    id: sheetId,
    name: sheet.getName(),
    rows: ends(sheet.getRowCount(), (index) =>
      sheet.getRowVisible(index) ? sheet.getRowHeight(index) : 0,
    ),
    columns: ends(sheet.getColumnCount(), (index) =>
      sheet.getColVisible(index) ? sheet.getColumnWidth(index) : 0,
    ),
    ...(ySplit > 0 && { frozenRows: { start: startRow - ySplit, end: startRow } }),
    ...(xSplit > 0 && { frozenColumns: { start: startColumn - xSplit, end: startColumn } }),
    gridlines: sheet.getConfig().showGridlines !== 0,
    merges: sheet.getMergeData(),
    ...(row >= 0 && { used: { row, column } }),
    lastText,
    cell(atRow, atColumn) {
      const cell = sheet.getCell(atRow, atColumn) as Nullable<Dressed>;
      const style = sheet.getComposedCellStyleByCellData(atRow, atColumn, cell);
      if (!cell && Object.keys(style).length === 0) return undefined;
      const { v, t, p, linkUrl, coverable, fontRenderExtension, dataBar, iconSet } =
        cell ?? ({} as Dressed);
      const icon =
        iconSet && iconMap[iconSet.iconType as keyof typeof iconMap]?.[Number(iconSet.iconId)];
      const checked = cell ? rule(atRow, atColumn, cell) : {};
      return {
        data: {
          ...(v !== undefined && { v }),
          ...(t !== undefined && { t }),
          ...(p !== undefined && { p }),
          ...(linkUrl !== undefined && { linkUrl }),
        },
        style,
        ...(coverable === false && { blocks: true }),
        ...((dataBar || iconSet) && fontRenderExtension?.isSkip && { hideValue: true }),
        ...(dataBar && plainColour(dataBar.color) && { bar: dataBar }),
        ...(icon && { icon }),
        ...checked,
      };
    },
  };
}
