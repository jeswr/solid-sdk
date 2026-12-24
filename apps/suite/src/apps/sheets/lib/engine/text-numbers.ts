// AUTHORED-BY Claude Opus 5.6
/**
 * A number kept as text is not added up, so its cell has a green corner and an offer to turn it
 * into a number. The engine marks times and dates typed as text too, which made a plain rota look
 * full of mistakes: those are left alone.
 */
import {
  CellValueType,
  type ICellData,
  IConfigService,
  type Injector,
  InterceptorEffectEnum,
  isRealNum,
  isTextFormat,
  type Nullable,
  type Workbook,
} from "@univerjs/core";
import { INTERCEPTOR_POINT, type SheetInterceptorService } from "@univerjs/sheets";

/** The engine's own settings, which its preset does not let an app choose. */
const SETTINGS = "sheets-ui.config";
const MARK = { size: 6, color: "#409f11" };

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
