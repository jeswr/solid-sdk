// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Reading and writing CSV within limits. These are not part of what the package offers. */
import {
  MAX_CSV_COLUMNS,
  MAX_CSV_HEADER_CHARS,
  parseCsvRows,
} from "@jeswr/pod-connectors/core/csv";

export const MAX_IMPORT_ROWS = 5000;
/** A viewing history has a row for every episode ever watched. */
export const MAX_HISTORY_ROWS = 50_000;

export function number(raw: string | undefined): number | undefined {
  if (!raw?.trim()) return undefined;
  if (!/^\d+(?:\.\d+)?$/.test(raw.trim())) throw new TypeError("Invalid number");
  return Number(raw);
}
/** Frame one logical record at a time so limits apply before token and object allocation. */
export function* boundedRows(text: string, most = MAX_IMPORT_ROWS): Generator<string[], void> {
  const source = text.replace(/^\uFEFF/, "");
  let start = 0;
  let quoted = false;
  let columns = 1;
  let rows = 0;
  for (let i = 0; i <= source.length; i++) {
    const char = source[i];
    if (char === '"') quoted = !quoted;
    if (!quoted && char === "," && ++columns > MAX_CSV_COLUMNS)
      throw new TypeError("The CSV contains too many columns");
    if (char !== undefined && (quoted || (char !== "\r" && char !== "\n"))) continue;
    if (rows === 0 && i - start > MAX_CSV_HEADER_CHARS)
      throw new TypeError("The CSV header exceeds the import limit");
    const cells = parseCsvRows(source.slice(start, i))[0];
    if (cells) {
      if (++rows > most + 1)
        throw new TypeError(`Import up to ${most.toLocaleString("en-GB")} rows at a time`);
      yield cells;
    }
    if (char === "\r" && source[i + 1] === "\n") i++;
    start = i + 1;
    columns = 1;
  }
}
/** Spreadsheets run cells that start like a formula, so those get a leading apostrophe. */
export function cell(value: string | number | undefined): string {
  const text = value === undefined ? "" : String(value);
  const inert = /^[=+\-@\t\r\n']/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(inert) ? `"${inert.replaceAll('"', '""')}"` : inert;
}
