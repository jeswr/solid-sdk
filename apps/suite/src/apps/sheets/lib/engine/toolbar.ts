// AUTHORED-BY Claude Opus 5.6
/** What the engine's toolbar and suggestions put first, in the order people reach for it. */
import type { MenuConfig } from "@univerjs/preset-sheets-core";
import { dateLocale, subscribeDateLocale } from "@/lib/dates";
import type { NumberFormat } from "./commands";

const hidden = { hidden: true };

/**
 * Number formats and the filter used to sit behind "More tools", under buttons few people press.
 * Cells can't be locked in a pod: whoever may edit the file may edit all of it, so nothing offers
 * to protect a range.
 */
export const toolbarMenu: MenuConfig = {
  "ribbon.start.number": { order: 0.5 },
  "ribbon.data": { order: 0.5 },
  "ribbon.data.organization": { order: 0 },
  "ribbon.formulas": { order: 0.7 },
  // Edit has these, by the names and keys every other app uses.
  "sheet.menu.paste": hidden,
  "sheet.command.set-range-font-increase": hidden,
  "sheet.command.set-range-font-decrease": hidden,
  "sheet.command.set-shrink-to-fit": hidden,
  // Every kind of function is in "More functions", under the first button.
  ...Object.fromEntries(
    [
      "financial",
      "logical",
      "text",
      "date",
      "lookup",
      "math",
      "statistical",
      "engineering",
      "information",
      "database",
    ].map((kind) => [`formula-ui.operation.insert-function.${kind}`, hidden]),
  ),
  "sheets-formula-ui.operation.calculation-options": hidden,
  "sheet.contextMenu.permission": hidden,
  "sheet.command.add-range-protection-from-toolbar": hidden,
  "sheet.command.add-range-protection-from-sheet-bar": hidden,
  "sheet.command.delete-worksheet-protection-from-sheet-bar": hidden,
  "sheet.command.change-sheet-protection-from-sheet-bar": hidden,
  "sheet.command.view-sheet-permission-from-sheet-bar": hidden,
};

const EURO = /^(AT|BE|CY|DE|EE|ES|FI|FR|GR|HR|IE|IT|LT|LU|LV|MT|NL|PT|SI|SK|XK|MC|SM|VA|AD|ME)$/;

/** The money of the reader's own country, among the formats the Format menu names. */
export function localCurrency(locale = dateLocale()): NumberFormat {
  const { region } = new Intl.Locale(locale ?? new Intl.NumberFormat().resolvedOptions().locale);
  if (region === "GB" || region === "GG" || region === "JE" || region === "IM")
    return "Currency (£)";
  return region && EURO.test(region) ? "Currency (€)" : "Currency ($)";
}

/** The functions most formulas use, most used first. */
const COMMON = (
  "SUM AVERAGE COUNT COUNTA IF MAX MIN VLOOKUP XLOOKUP IFERROR SUMIF SUMIFS COUNTIF COUNTIFS " +
  "AVERAGEIF ROUND TODAY DATE FILTER SORT UNIQUE INDEX MATCH CONCATENATE TEXT LEFT RIGHT AND OR"
).split(" ");

interface Suggestion {
  name: string;
}
/** The engine's list of functions that start with, or hold, what somebody has typed. */
export interface FunctionSearch<T extends Suggestion = Suggestion> {
  getSearchListByNameFirstLetter(text: string): T[];
  getSearchListByName(text: string): T[];
}

/**
 * It lists them by the alphabet, so that "=su" and Tab wrote SUBTOTAL. A word that is whole by
 * itself (TRUE, or a name in the spreadsheet) has none: Enter after "=Rate" made it "=RATE(".
 */
export function commonFirst<T extends Suggestion>(
  search: FunctionSearch<T>,
  isName: (word: string) => boolean = () => false,
): void {
  for (const method of ["getSearchListByNameFirstLetter", "getSearchListByName"] as const) {
    const find = search[method].bind(search);
    search[method] = (text) => {
      const typed = text.trim().toUpperCase();
      if (method === "getSearchListByNameFirstLetter")
        if (typed === "TRUE" || typed === "FALSE" || isName(typed)) return [];
      const rank = ({ name }: T) => {
        if (name.toUpperCase() === typed) return -1;
        const at = COMMON.indexOf(name);
        return at < 0 ? COMMON.length : at;
      };
      return find(text).sort((a, b) => rank(a) - rank(b));
    };
  }
}

/** Shows that money on the toolbar's button, which would otherwise be a dollar for everybody. */
export function showCurrency(container: HTMLElement): { dispose(): void } {
  const show = () =>
    container.style.setProperty("--sht-currency", `"${localCurrency().slice(-2, -1)}"`);
  show();
  return { dispose: subscribeDateLocale(show) };
}
