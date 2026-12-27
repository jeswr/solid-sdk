// AUTHORED-BY GPT-6.3 Astra
/** Copied cells are displayed values. No formula, style, link or remote picture travels with them. */
import type { Deck, Slide, SlideObject } from "@jeswr/solid-slides";
import { validateTable } from "../../sheets/lib/csv/model";
import { parseCsv } from "../../sheets/lib/csv/parse";
import { slideHeight } from "./design";
import { freePlace, middleOf } from "./objects";
import { type TextNode, writeSlideBlock } from "./text/markdown";

// Bound how much work a single paste can ask of the table layout. When a rectangular table
// can't be made, the ordinary paste still takes the original text in full.
const LIMITS = { maxCodeUnits: 100_000, maxCells: 2000, maxRows: 500, maxColumns: 50 };
export function tabularText(text: string): string[][] | undefined {
  if (!text.includes("\t")) return;
  try {
    const rows = parseCsv(text, { delimiter: "\t", limits: LIMITS });
    validateTable(rows, LIMITS);
    return (rows[0] as string[]).length > 1 ? rows : undefined;
  } catch {
    return;
  }
}

/** A standalone HTML table on the canvas. Keep the incoming HTML inert, including any images. */
export function tableOnClipboard(data: Pick<DataTransfer, "getData">): string[][] | undefined {
  const plain = tabularText(data.getData("text/plain"));
  if (plain) return plain;
  const html = data.getData("text/html");
  if (html.length > LIMITS.maxCodeUnits || !/<table[\s>]/i.test(html)) return;
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  for (const skip of root.querySelectorAll("style,script,template,iframe,object,svg"))
    skip.remove();
  const tables = root.querySelectorAll("table");
  const table = tables[0];
  if (
    !table ||
    tables.length !== 1 ||
    !table.rows.length ||
    root.textContent?.trim() !== table.textContent?.trim()
  )
    return;
  for (const br of table.querySelectorAll("br")) br.replaceWith("\n");
  const rows = Array.from(table.rows, (row) => Array.from(row.cells, (cell) => cell.textContent));
  try {
    validateTable(rows, LIMITS);
    return rows;
  } catch {
    return;
  }
}

export function cellTable(rows: readonly string[][]): TextNode {
  return {
    type: "table",
    content: rows.map((row, y) => ({
      type: "tableRow",
      content: row.map((value) => ({
        type: y ? "tableCell" : "tableHeader",
        content: [
          {
            type: "paragraph",
            content: value
              .split(/\r\n?|\n/)
              .flatMap((text, at) => [
                ...(at ? [{ type: "hardBreak" }] : []),
                ...(text ? [{ type: "text", text }] : []),
              ]),
          },
        ],
      })),
    })),
  };
}

/** On a blank slide the table lives in a movable text box, with room for the rows. */
export function tableBox(
  slide: Slide,
  aspectRatio: Deck["aspectRatio"],
  rows = Array.from({ length: 3 }, () => ["", "", ""]),
): SlideObject {
  const width = Math.min(832, Math.max(384, (rows[0] as string[]).length * 196));
  const height = Math.min(slideHeight(aspectRatio) - 96, rows.length * 48 + 16);
  const text = writeSlideBlock(cellTable(rows)) as string;
  return {
    id: crypto.randomUUID(),
    ...freePlace({ width, height }, middleOf({ aspectRatio }), slide.objects ?? []),
    text,
    textSize: 24,
  };
}
