// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { IWorkbookData } from "@univerjs/core";
import { zipSync } from "fflate";
import { extractOfficeParts, readXlsx } from "@/apps/sheets/lib/xlsx/read";

export const OFFICE_LIMIT = 8 * 1024 * 1024;
export type OfficeKind = "docx" | "xlsx" | "pptx";
const maxText = 100_000;
function xml(bytes: Uint8Array | undefined) {
  if (!bytes) throw new Error("Missing part");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("Unsupported declarations");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Invalid XML");
  return doc;
}

/** One more than the highest row or column in use. */
const lengthOf = (cells: object | undefined): number =>
  Object.keys(cells ?? {}).reduce((length, key) => Math.max(length, Number(key) + 1), 0);

/** A preview shows the start of a file; a search looks at all that its text limit allows. */
export interface OfficeBounds {
  readonly sheets: number;
  readonly rows: number;
  readonly slides: number;
  readonly columns: number;
  /** Characters of one cell. */
  readonly cell: number;
}
const PREVIEW: OfficeBounds = { sheets: 5, rows: 100, slides: 30, columns: 26, cell: 512 };

/** No downloaded HTML, embedded media, formula evaluation, editing or external relationships. */
export async function officePreview(kind: OfficeKind, data: Uint8Array): Promise<string> {
  return (await officeWords(kind, data, PREVIEW)).text;
}

/** The same within other bounds, with whether that is all of the file's text. */
export async function officeWords(
  kind: OfficeKind,
  data: Uint8Array,
  bounds: OfficeBounds,
): Promise<{ text: string; complete: boolean }> {
  if (data.byteLength > OFFICE_LIMIT) throw new Error("Too large");
  let result = "";
  let complete = true;
  if (kind === "xlsx") {
    const book = readXlsx(data, { title: "Preview" }) as unknown as IWorkbookData;
    complete = book.sheetOrder.length <= bounds.sheets;
    for (const id of book.sheetOrder.slice(0, bounds.sheets)) {
      const sheet = book.sheets[id];
      if (!sheet) continue;
      result += `${sheet.name}\n`;
      if (lengthOf(sheet.cellData) > bounds.rows) complete = false;
      for (let r = 0; r < bounds.rows && result.length < maxText; r++) {
        const row = sheet.cellData?.[r];
        if (!row) continue;
        const width = lengthOf(row);
        if (width > bounds.columns) complete = false;
        const cells = Array.from({ length: Math.min(width, bounds.columns) }, (_, column) => {
          const cell = row[column];
          const value = String(cell?.v ?? cell?.f ?? "");
          if (value.length > bounds.cell) complete = false;
          return value.slice(0, bounds.cell);
        });
        result += `${r + 1}\t${cells.join("\t").trimEnd()}\n`;
      }
    }
  } else {
    const slide = /^ppt\/slides\/slide[1-9]\d{0,4}\.xml$/;
    const parts = extractOfficeParts(
      data,
      (name) =>
        name === "[Content_Types].xml" ||
        (kind === "docx" ? name === "word/document.xml" : slide.test(name)),
      { total: 0, limit: 4 * 1024 * 1024 },
    );
    const types = xml(parts.files.get("[Content_Types].xml"));
    if (/macroEnabled/i.test(types.documentElement.outerHTML))
      throw new Error("Unsupported macros");
    if (kind === "docx") {
      const part = parts.files.get("word/document.xml");
      if (!part || xml(part).documentElement.localName !== "document")
        throw new Error("Missing document");
      // Mammoth receives only the bounded main part. The original archive and its
      // external links, images and embedded objects never reach the converter.
      const onlyText = zipSync({ "word/document.xml": part }, { level: 0 });
      const mammoth = await import("mammoth/mammoth.browser");
      result = (
        await mammoth.default.extractRawText({ arrayBuffer: Uint8Array.from(onlyText).buffer })
      ).value;
    } else {
      const names = [...parts.files.keys()]
        .filter((name) => slide.test(name))
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      complete = names.length <= bounds.slides;
      for (const name of names.slice(0, bounds.slides)) {
        const doc = xml(parts.files.get(name));
        if (doc.documentElement.localName !== "sld") throw new Error("Invalid slide");
        result += `Slide ${name.match(/\d+/)?.[0]}\n`;
        for (const run of doc.getElementsByTagNameNS(
          "http://schemas.openxmlformats.org/drawingml/2006/main",
          "t",
        )) {
          result += `${run.textContent}\n`;
          if (result.length >= maxText) break;
        }
        if (result.length >= maxText) break;
      }
    }
  }
  if (!result.trim()) throw new Error("No readable text");
  return {
    text: result.slice(0, maxText).trimEnd(),
    complete: complete && result.length < maxText,
  };
}
