// AUTHORED-BY Claude Opus 5.6
import { normaliseDestination } from "../editor/destination";
import { normaliseTableSpan } from "../editor/table-spans";
import { CONTENTS_MARK, WIDTH_MARK } from "./docx-inspect";
import { reportSkipped, type SkippedItem } from "./skipped";

/** A picture this wide fills the page, which is how the editor shows one without a width. */
const PAGE_WIDTH = 600;

const PICTURES = "Pictures that couldn't be read";
/**
 * What a person needs to hear about mammoth's messages. The rest are about styles and drawing
 * details, which the general note that formatting may differ covers.
 */
const MESSAGES: readonly (readonly [RegExp, string | null])[] = [
  // Pictures in Windows formats are reported where their data is read.
  [/^Image of type|OLEObject/, null],
  [/w:sym element/, "Symbols"],
  [/image|imagedata/i, PICTURES],
];

/** Report what mammoth left out, without its file-format vocabulary. */
export function reportMessage(
  skipped: SkippedItem[],
  { type, message }: { type: string; message: string },
) {
  // Only reading a picture's data fails without failing the whole conversion.
  const label =
    type === "error" ? PICTURES : MESSAGES.find(([pattern]) => pattern.test(message))?.[1];
  if (label) reportSkipped(skipped, label);
}

/** Footnotes become numbered references and a list of notes at the end of the document. */
function notes(content: DocumentFragment) {
  for (const reference of content.querySelectorAll('sup > a[id*="note-ref-"]'))
    reference.replaceWith(reference.textContent as string);
  const list = [...content.children].findLast(
    (element) =>
      element.tagName === "OL" &&
      element.querySelector(':scope > li[id^="footnote-"], :scope > li[id^="endnote-"]'),
  );
  if (!list) return;
  for (const back of list.querySelectorAll('a[href*="note-ref-"]')) {
    // mammoth ends each note with a space and an arrow back to the text, in a paragraph.
    const space = back.previousSibling as Text;
    const paragraph = back.parentElement as Element;
    space.data = space.data.trimEnd();
    back.remove();
    if (!paragraph.innerHTML) paragraph.remove();
  }
  for (const item of list.children) item.removeAttribute("id");
  const document = content.ownerDocument;
  const heading = document.createElement("p");
  heading.append(document.createElement("strong"));
  (heading.firstElementChild as Element).textContent = "Notes";
  list.before(document.createElement("hr"), heading);
}

export const PAGE_BREAK_CLASS = "suite-page-break";

/** A break inside a paragraph comes between two paragraphs. A table has no pages of its own. */
function pageBreaks(content: DocumentFragment) {
  for (const mark of content.querySelectorAll(`br.${PAGE_BREAK_CLASS}`)) {
    const block = mark.closest("p,h1,h2,h3,pre");
    if (!block || mark.closest("table")) {
      mark.remove();
      continue;
    }
    const range = document.createRange();
    range.setStartAfter(mark);
    range.setEndAfter(block);
    const rest = range.extractContents();
    const line = document.createElement("hr");
    line.dataset.kind = "page-break";
    mark.remove();
    block.after(line, rest);
    // Word puts most breaks in a paragraph of their own, which would only add empty lines.
    for (const part of [block, line.nextElementSibling])
      if (part && !part.textContent && !part.querySelector("img")) part.remove();
  }
}

/** Every cell carries the widths of the columns it covers, counting cells from rows above. */
function tableWidths(table: HTMLTableElement) {
  const widths = (table.dataset.widths as string).split(",");
  delete table.dataset.widths;
  const covered = new Map<string, true>();
  [...table.rows].forEach((row, rowIndex) => {
    let column = 0;
    for (const cell of row.cells) {
      while (covered.has(`${rowIndex},${column}`)) column++;
      const across = normaliseTableSpan(cell.getAttribute("colspan") ?? 1) ?? 1;
      const down = normaliseTableSpan(cell.getAttribute("rowspan") ?? 1) ?? 1;
      const own = widths.slice(column, column + across);
      if (own.length === across) cell.setAttribute("colwidth", own.join(","));
      for (let below = 1; below < down; below++)
        for (let beside = 0; beside < across; beside++)
          covered.set(`${rowIndex + below},${column + beside}`, true);
      column += across;
    }
  });
}

/** Turn mammoth's own HTML into what the editor keeps, before anything is sanitised away. */
export function tidyDocx(html: string, skipped: SkippedItem[], room = PAGE_WIDTH): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  const { content } = template;
  notes(content);
  pageBreaks(content);
  for (const paragraph of content.querySelectorAll("p")) {
    if (paragraph.textContent !== CONTENTS_MARK) continue;
    const contents = document.createElement("hr");
    contents.dataset.kind = "contents";
    paragraph.replaceWith(contents);
  }
  for (const table of content.querySelectorAll<HTMLTableElement>("table[data-widths]"))
    tableWidths(table);
  for (const box of content.querySelectorAll('input[type="checkbox"]'))
    box.replaceWith(box.hasAttribute("checked") ? "☑" : "☐");
  for (const anchor of content.querySelectorAll("a")) {
    anchor.removeAttribute("target");
    const href = anchor.getAttribute("href");
    if (href !== null && normaliseDestination(href)) continue;
    // A bookmark's own marker has no address and no text.
    if (href !== null)
      reportSkipped(
        skipped,
        href.startsWith("#")
          ? "Links to places in the document"
          : "Links that aren't web or email addresses",
      );
    anchor.replaceWith(...anchor.childNodes);
  }
  for (const image of content.querySelectorAll("img")) {
    const alt = image.getAttribute("alt") ?? "";
    const width = Number(WIDTH_MARK.exec(alt)?.[1] ?? 0);
    const text = alt.replace(WIDTH_MARK, "");
    if (text) image.setAttribute("alt", text);
    else image.removeAttribute("alt");
    if (width > 0 && width < room) image.setAttribute("width", String(width));
  }
  return template.innerHTML;
}

const SHOWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

/** The type a picture's bytes say it is, or undefined for one that browsers can't show. */
export function pictureType(data: ArrayBuffer, declared: string): string | undefined {
  const bytes = new Uint8Array(data);
  const text = String.fromCharCode(...bytes.subarray(0, 12));
  if (text.startsWith("\x89PNG")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (text.startsWith("GIF8")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  if (text.startsWith("BM")) return "image/bmp";
  return SHOWN.has(declared) ? declared : undefined;
}
