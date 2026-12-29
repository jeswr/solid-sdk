// AUTHORED-BY Claude Opus 5.6
/**
 * Text a spreadsheet application would read as a formula when it opens a CSV file: a leading tab
 * or CR, or `=`, `+`, `-`, `@` or `|` (full-width forms included) after any spaces.
 */
const FORMULA_START = /^(?:[\t\r]|\s*[=+\-@|＝＋－＠])/;

/** For a CSV file a person downloads: a `'` prefix keeps such text as text (OWASP guidance). */
export function csvPlainText(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}
