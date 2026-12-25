// AUTHORED-BY Claude Opus 5.6
/**
 * Whether "12/01/2027" means 12 January or 1 December. The engine always reads the month first, so
 * somebody who writes the day first got another date without a word, or plain text after the 12th.
 * It now follows the reader's language and region, as dates do in the rest of the suite.
 */
import { numfmt } from "@univerjs/core";
import type { ISheetClipboardService } from "@univerjs/preset-sheets-core";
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

/**
 * The order in which the editor shows a cell of this format, or undefined where it names the month,
 * puts the year first (read the same way in both orders) or isn't a date. `value`: the cell's own.
 */
export function formatMonthFirst(pattern: string, value = 0): boolean | undefined {
  // The editor completes some formats: a cell of "mm/yyyy" opens as mm/dd/yyyy.
  const shown = numfmt.getDateTimeEditPattern(pattern, value) ?? pattern;
  const bare = shown.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  if (/y+[-/. ]m+[-/. ]d/i.test(bare)) return undefined;
  if (/d+[-/. ]m{1,2}(?!m)/i.test(bare)) return false;
  return /(?<!m)m{1,2}[-/. ]d+/i.test(bare) ? true : undefined;
}

/** A day and month with no year, which the engine takes month first whatever the order. */
const SHORT = /^\s*(\d{1,2})([/-])(\d{1,2})\s*$/;
/**
 * A short date with this year, so that the order of its numbers counts. Anything that is no date
 * day first, such as marks of 15/20, stays as it was written. The engine has to be reading day
 * first when this is called.
 */
const withYear = (text: string) => {
  const dated = text.replace(SHORT, (_, first, sign, second) =>
    [first, second, new Date().getFullYear()].join(sign),
  );
  return dated !== text && numfmt.parseDate(dated, { locale: LANGUAGE }) ? dated : text;
};

/** The day number of a date written the way the reader writes dates, or undefined. */
export function dayNumber(text: string): number | undefined {
  const dayFirst = !monthFirst(dateLocale());
  const found = numfmt.parseDate(dayFirst ? withYear(text) : text, { locale: LANGUAGE });
  return found ? Math.trunc(Number(found.v)) : undefined;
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
      const own = formatMonthFirst(pattern, Number(edited?.v) || 0) ?? order;
      if (own !== order) {
        read(own);
        // The engine reads this cell before the call that brought it here returns.
        queueMicrotask(() => read(order));
      }
      const text = String(value?.v ?? "");
      const cell =
        value && SHORT.test(text) && !own && !value.p && pattern !== "@"
          ? { ...value, v: withYear(text) }
          : value;
      return next(cell);
    },
  });
  return () => {
    unsubscribe();
    typed();
  };
}

/** The order that a copied Excel table's own formats show, where they all agree. */
function tableMonthFirst(html: string): boolean | undefined {
  const orders = new Set<boolean>();
  for (const [, format] of html.matchAll(/mso-number-format\s*:\s*("[^"]*"|[^;}]+)/gi)) {
    const pattern = (format as string)
      .replace(/^"|"$/g, "")
      .replace(/\\[0-9a-f]{4}/gi, "")
      .replaceAll("\\", "");
    const order = /[dy]/i.test(pattern) ? formatMonthFirst(pattern) : undefined;
    if (order !== undefined) orders.add(order);
  }
  return orders.size === 1 ? orders.has(true) : undefined;
}

type Clipboard = Pick<ISheetClipboardService, "legacyPaste" | "paste">;

/**
 * Dates in cells that are pasted. A table from Excel names its formats, so its dates are read in
 * their own order. Short dates in any other text are read as if typed. `asText`: whether the cell
 * that is pasted into keeps what it is given as text.
 */
export function followPastedDates(clipboard: Clipboard, asText: () => boolean): () => void {
  const { legacyPaste, paste } = clipboard;
  const inOrder = async (order: boolean, work: () => Promise<boolean>) => {
    read(order);
    try {
      return await work();
    } finally {
      read(monthFirst(dateLocale()));
    }
  };
  const orderOf = (html: string) => tableMonthFirst(html) ?? monthFirst(dateLocale());
  const dated = (text: string, order: boolean) =>
    order || asText()
      ? text
      : text
          .split(/(\r?\n|\t)/)
          .map(withYear)
          .join("");
  const datedHtml = (html: string, order: boolean) =>
    order || /mso-number-format/i.test(html) || asText()
      ? html
      : html.replace(/(<td[^>]*>)([^<]*)(?=<\/td>)/gi, (_, open, text) => open + withYear(text));
  const plain = "text/plain";
  const table = "text/html";
  clipboard.legacyPaste = (html, text, ...rest) => {
    const order = orderOf(html ?? "");
    return inOrder(order, () =>
      legacyPaste.call(
        clipboard,
        html && datedHtml(html, order),
        text && dated(text, order),
        ...rest,
      ),
    );
  };
  // The menu's Paste hands over a clipboard item instead of its text.
  clipboard.paste = async (item, ...rest) => {
    const textOf = async (type: string) =>
      item.types.includes(type) ? (await item.getType(type)).text() : "";
    const html = await textOf(table);
    const text = await textOf(plain);
    const order = orderOf(html);
    const shown: Record<string, string> = {
      [table]: datedHtml(html, order),
      [plain]: dated(text, order),
    };
    const given = {
      types: item.types,
      getType: async (type: string) =>
        shown[type] === undefined ? item.getType(type) : new Blob([shown[type]], { type }),
    } as ClipboardItem;
    return inOrder(order, () => paste.call(clipboard, given, ...rest));
  };
  return () => {
    clipboard.legacyPaste = legacyPaste;
    clipboard.paste = paste;
  };
}
