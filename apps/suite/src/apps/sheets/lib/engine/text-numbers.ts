// AUTHORED-BY Claude Opus 5.6
/**
 * A number kept as text is not added up, so its cell has a green corner and an offer to turn it
 * into a number. The engine marks times and dates typed as text too, which made a plain rota look
 * full of mistakes: those are left alone.
 */
import {
  CellValueType,
  type ICellData,
  type ICommandService,
  IConfigService,
  type IDisposable,
  type Injector,
  InterceptorEffectEnum,
  IUniverInstanceService,
  isRealNum,
  isTextFormat,
  type Nullable,
  UniverInstanceType,
  type Workbook,
} from "@univerjs/core";
import { INTERCEPTOR_POINT, type SheetInterceptorService } from "@univerjs/sheets";

/** The engine's own settings, which its preset does not let an app choose. */
const SETTINGS = "sheets-ui.config";
const MARK = { size: 6, color: `#${"409f11"}` };

function numberAsText(cell: Nullable<ICellData>, book: Workbook): boolean {
  if (cell?.t !== CellValueType.STRING && cell?.t !== CellValueType.FORCE_STRING) return false;
  if (!isRealNum(cell.v)) return false;
  return !isTextFormat(book.getStyles().getStyleByCell(cell)?.n?.pattern);
}

export function markNumbersAsText(
  injector: Pick<Injector, "get">,
  interceptors: Pick<SheetInterceptorService, "intercept">,
  selected: () => { book: Workbook; cell: Nullable<ICellData> },
): { dispose(): void } {
  const settings = injector.get(IConfigService);
  settings.setConfig(SETTINGS, {
    ...settings.getConfig<object>(SETTINGS),
    disableForceStringMark: true,
    /** The engine reads this each time another cell is selected. */
    get disableForceStringAlert() {
      const { book, cell } = selected();
      return !numberAsText(cell, book);
    },
  });
  return interceptors.intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
    effect: InterceptorEffectEnum.Style,
    handler: (cell, { rawData, workbook }, next) =>
      next(
        numberAsText(rawData, workbook)
          ? { ...cell, markers: { ...cell?.markers, tl: MARK } }
          : cell,
      ),
  }) as { dispose(): void };
}

/**
 * Bold or a border on a number kept as text made the engine read it again as a number, so a phone
 * number lost its first 0. Only a new value or number format may change what kind of value it is.
 */
export function keepNumbersAsText(
  injector: Pick<Injector, "get">,
  commands: Pick<ICommandService, "beforeCommandExecuted">,
): IDisposable {
  return commands.beforeCommandExecuted(({ id, params }, options) => {
    if (id !== "sheet.mutation.set-range-values" || options?.fromCollab) return;
    const change = params as {
      unitId: string;
      subUnitId: string;
      cellValue?: Record<number, Record<number, Nullable<ICellData>>>;
    };
    const sheet = injector
      .get(IUniverInstanceService)
      .getUnit<Workbook>(change.unitId, UniverInstanceType.UNIVER_SHEET)
      ?.getSheetBySheetId(change.subUnitId);
    for (const [row, cells] of Object.entries(change.cellValue ?? {}))
      for (const [column, cell] of Object.entries(cells)) {
        if (!cell || cell.v !== undefined || cell.t) continue;
        if (typeof cell.s === "object" && cell.s?.n) continue;
        const before = sheet?.getCellRaw(Number(row), Number(column));
        if (before?.t === CellValueType.STRING && isRealNum(before.v))
          // One object may stand for every cell of a selection.
          cells[Number(column)] = { ...cell, t: before.t };
      }
  });
}
