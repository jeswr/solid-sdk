// AUTHORED-BY Claude Opus 5.6
/**
 * Whether "12/01/2027" means 12 January or 1 December. The engine always reads the month first, so
 * somebody who writes the day first got another date without a word, or plain text after the 12th.
 * It now follows the reader's language and region, as dates do in the rest of the suite.
 */
import { numfmt } from "@univerjs/core";
import { AFTER_CELL_EDIT, type SheetInterceptorService } from "@univerjs/sheets";
import { dateLocale, subscribeDateLocale } from "@/lib/dates";

/** The engine's own language is always English; only the order of a date's numbers changes. */
const LANGUAGE = "en";
/** The engine reads a cell at priority 0. */
const FIRST = 100;

export function monthFirst(locale: string | undefined): boolean {
  const parts = new Intl.DateTimeFormat(locale).formatToParts(0).map(({ type }) => type);
  return parts.indexOf("month") < parts.indexOf("day");
}

/** The order a cell's own format shows, or undefined where it names the month or isn't a date. */
export function formatMonthFirst(pattern: string): boolean | undefined {
  const bare = pattern.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  if (/d+[-/. ]m{1,2}(?!m)/i.test(bare)) return false;
  return /(?<!m)m{1,2}[-/. ]d+/i.test(bare) ? true : undefined;
}

const read = (preferMDY: boolean) => numfmt.addLocale({ group: ",", preferMDY }, LANGUAGE);

export function followDateOrder(
  interceptors: Pick<SheetInterceptorService, "writeCellInterceptor">,
): () => void {
  let order = monthFirst(dateLocale());
  const apply = () => {
    order = monthFirst(dateLocale());
    read(order);
  };
  apply();
  const unsubscribe = subscribeDateLocale(apply);
  const typed = interceptors.writeCellInterceptor.intercept(AFTER_CELL_EDIT, {
    priority: FIRST,
    handler: (value, context, next) => {
      const edited = context.worksheet.getCellRaw(context.row, context.col);
      const pattern = context.workbook.getStyles().getStyleByCell(edited)?.n?.pattern ?? "";
      // The editor shows a date in its cell's own order, so it is read back in that order.
      const own = formatMonthFirst(pattern) ?? order;
      // The engine takes a day and month without a year month first, whatever the order.
      const short = /^\s*(\d{1,2})\/(\d{1,2})\s*$/.exec(String(value?.v ?? ""));
      const cell =
        value && short && !own && !value.p && pattern !== "@"
          ? { ...value, v: `${short[1]}/${short[2]}/${new Date().getFullYear()}` }
          : value;
      if (own !== order) {
        read(own);
        // The engine reads this cell before the call that brought it here returns.
        queueMicrotask(() => read(order));
      }
      return next(cell);
    },
  });
  return () => {
    unsubscribe();
    typed();
  };
}
