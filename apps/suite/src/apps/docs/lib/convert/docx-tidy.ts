// AUTHORED-BY Claude Opus 5.6
import { normaliseDestination } from "../editor/destination";
import { WIDTH_MARK } from "./docx-inspect";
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

/** Turn mammoth's own HTML into what the editor keeps, before anything is sanitised away. */
export function tidyDocx(html: string, skipped: SkippedItem[]): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  const { content } = template;
  notes(content);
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
    if (width > 0 && width < PAGE_WIDTH) image.setAttribute("width", String(width));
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
