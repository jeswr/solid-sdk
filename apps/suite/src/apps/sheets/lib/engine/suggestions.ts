// AUTHORED-BY Claude Opus 5.6
/** The functions that the engine suggests while a formula is typed, commonest first. */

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

/** It lists them by the alphabet, so that "=su" and Tab wrote SUBTOTAL. */
export function commonFirst<T extends Suggestion>(search: FunctionSearch<T>): void {
  for (const method of ["getSearchListByNameFirstLetter", "getSearchListByName"] as const) {
    const find = search[method].bind(search);
    search[method] = (text) => {
      const typed = text.trim().toUpperCase();
      const rank = ({ name }: T) => {
        if (name.toUpperCase() === typed) return -1;
        const at = COMMON.indexOf(name);
        return at < 0 ? COMMON.length : at;
      };
      return find(text).sort((a, b) => rank(a) - rank(b));
    };
  }
}
