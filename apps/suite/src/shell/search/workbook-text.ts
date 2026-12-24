// AUTHORED-BY Claude Opus 5.6
/**
 * The words in a spreadsheet's cells. Sheets keeps them in `workbook.json`, next to the document
 * that names the spreadsheet, so search reads the two together.
 */
import { readCappedText } from "@/apps/sheets/lib/versions/capped";

/** A cell takes far more room in the file than its words do. */
const MAX_WORKBOOK_BYTES = 2 * 1024 * 1024;

type Json = { [key: string]: unknown };
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null;
const valuesOf = (value: unknown) => (isObject(value) ? Object.values(value) : []);

/** What a cell holds. Formatted text is kept in a small document of its own. */
function cellText(cell: unknown): string {
  if (!isObject(cell)) return "";
  if (isObject(cell.p) && isObject(cell.p.body) && typeof cell.p.body.dataStream === "string")
    return cell.p.body.dataStream;
  return typeof cell.v === "string" || typeof cell.v === "number" ? String(cell.v) : "";
}

/** The names of the sheets, then the words and then the numbers in their cells, each once. */
export function workbookText(json: string, max: number): string {
  const workbook: unknown = JSON.parse(json);
  const words = new Set<string>();
  const numbers = new Set<string>();
  let length = 0;
  const add = (value: unknown) => {
    const text = typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
    // Numbers come last: a table can hold thousands, which would leave no room for the words.
    const found = text && Number.isFinite(Number(text)) ? numbers : words;
    if (!text || found.has(text) || (found === numbers && numbers.size >= max)) return;
    found.add(text);
    if (found === words) length += text.length;
  };
  const text = () => [...words, ...numbers].join(" · ").slice(0, max);
  const sheets = isObject(workbook) ? valuesOf(workbook.sheets) : [];
  for (const sheet of sheets) if (isObject(sheet)) add(sheet.name);
  for (const sheet of sheets)
    for (const row of isObject(sheet) ? valuesOf(sheet.cellData) : [])
      for (const cell of valuesOf(row)) {
        if (length >= max) return text();
        add(cellText(cell));
      }
  return text();
}

/** Read those words from storage. Fails when the file can't be read or is too large. */
export async function readWorkbookText(
  snapshot: string,
  max: number,
  fetch: typeof globalThis.fetch,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(snapshot, { headers: { Accept: "application/json" }, signal });
  if (!response.ok) throw new Error(`Spreadsheet read failed (${response.status})`);
  return workbookText(await readCappedText(response, MAX_WORKBOOK_BYTES), max);
}
