// AUTHORED-BY Claude Opus 5.6
import type { ICellData } from "@univerjs/core";

/**
 * Loading a picture from the web tells its host who is looking at a spreadsheet and when, and
 * whoever shares the spreadsheet chooses that address. So a spreadsheet never loads one: only
 * pictures held in the file itself are drawn.
 */
const inFile = (source: string) => /^data:image\//i.test(source);

/** The address of the first web picture anywhere in a value. The engine reads every one from `source`. */
export function webPicture(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  for (const [key, item] of Object.entries(value)) {
    if (key === "source" && typeof item === "string") {
      if (item && !inFile(item)) return item;
      continue;
    }
    const found = webPicture(item);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Text can be filled with a picture in any style: drop that fill, and keep the rest of the style. */
export function dropPictureFills<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  const fields = value as Record<string, unknown>;
  for (const [key, item] of Object.entries(fields)) {
    if (key === "textFill" && webPicture(item) !== undefined) delete fields[key];
    else dropPictureFills(item);
  }
  return value;
}

/** The same for the rules and table designs a workbook keeps as JSON text. */
export function dropResourceFills(resources: unknown): void {
  if (!Array.isArray(resources)) return;
  for (const resource of resources as { data?: unknown }[]) {
    if (typeof resource?.data !== "string") continue;
    try {
      const data: unknown = JSON.parse(resource.data);
      const before = JSON.stringify(data);
      const after = JSON.stringify(dropPictureFills(data));
      if (after !== before) resource.data = after;
    } catch {
      // Not JSON: the engine can't read it as a style either.
    }
  }
}

/** A cell's own style, without a web picture as its text fill. */
export function safeCellStyle(style: ICellData["s"]): ICellData["s"] {
  return webPicture(style) === undefined ? style : dropPictureFills(structuredClone(style));
}
