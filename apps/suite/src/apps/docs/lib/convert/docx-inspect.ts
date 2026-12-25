// AUTHORED-BY Claude Opus 5.6
import { type SaxesAttributeNS, SaxesParser, type SaxesTagNS } from "saxes";
import { WORD } from "./docx-xml";
import { reportKept, reportSkipped, type SkippedItem } from "./skipped";

const VML = "urn:schemas-microsoft-com:vml";
const OFFICE = "urn:schemas-microsoft-com:office:office";
const MATH = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/main";
const WORD_DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";

/** Deeper than any document somebody wrote; reading further takes minutes and then fails. */
const MAX_DEPTH = 400;

/** A file Docs can't import, with a message to show the person as it is. */
export class DocxImportError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DocxImportError";
  }
}

/** Marks a picture's width in CSS pixels, which mammoth drops, at the start of its description. */
const widthMark = (width: number) => `\uE000${width}\uE000`;
export const WIDTH_MARK = /^\uE000(\d+)\uE000/;
const EMU_PER_PIXEL = 9525;

/** What Word calls the box around a table of contents that it keeps up to date. */
export const DOCX_CONTENTS = "Table of Contents";
/** Stands alone in a paragraph where a table of contents was: ours lists the headings itself. */
export const CONTENTS_MARK = "\uE001contents\uE001";

/** Word elements to leave out, contents included, with what to tell the person about them. */
const DROPPED: Record<string, [label: string, kept: boolean] | null> = {
  del: ["Tracked changes accepted", true],
  moveFrom: ["Tracked changes accepted", true],
  commentReference: ["Comments", false],
  commentRangeStart: null,
  commentRangeEnd: null,
  // The reading aid above East Asian text; the text itself is kept.
  rt: null,
  rubyPr: null,
};
const COUNTED: Record<string, string> = {
  ins: "Tracked changes accepted",
  moveTo: "Tracked changes accepted",
  footnoteReference: "Footnotes moved to the end",
  endnoteReference: "Endnotes moved to the end",
};
/** Wrappers mammoth doesn't know and would drop together with the text inside them. */
const UNWRAPPED: Record<string, readonly string[]> = {
  [WORD]: ["fldSimple", "ruby", "rubyBase"],
  [VML]: ["oval", "line", "arc", "curve", "polyline"],
  [MATH]: ["oMathPara"],
};
/** An equation made only of these reads the same as plain text. */
const PLAIN_MATH = new Set(["oMath", "r", "t", "rPr", "sty", "scr", "nor", "lit", "ctrlPr"]);

type Edit = [start: number, end: number, text: string];
interface Scope {
  edits: Edit[];
  notes: SkippedItem[];
}
interface Alternate {
  opening: Edit;
  choices: (Scope & { start: number; opened: number; end: number })[];
  fallback: boolean;
}

const escaped = (value: string) =>
  value.replace(/[&<>"\t\r\n]/g, (char) => `&#${char.charCodeAt(0)};`);
const attribute = (tag: SaxesTagNS, name: string) =>
  (tag.attributes[name] as SaxesAttributeNS | undefined)?.value;

/**
 * Prepare OOXML for mammoth: accept tracked changes, keep the text it would drop (fields, text
 * boxes, simple equations), mark picture sizes, and count what can't be kept.
 */
export function stripUnsupported(xml: string): { xml: string; skipped: SkippedItem[] } {
  const parser = new SaxesParser({ xmlns: true });
  const scopes: Scope[] = [{ edits: [], notes: [] }];
  const scope = () => scopes.at(-1) as Scope;
  const alternates: Alternate[] = [];
  const pictures: { found: boolean }[] = [];
  const boxes: { start: number; edits: number; contents: boolean }[] = [];
  /** The names of the elements around the current one, itself included. */
  const names: string[] = [];
  let depth = 0;
  let dropping: { start: number; depth: number } | undefined;
  let equation:
    | {
        start: number;
        depth: number;
        text: string;
        plain: boolean;
        inText: boolean;
        /** How deep the deleted part is that is being passed over. */
        deleted?: number | undefined;
      }
    | undefined;
  let pictureWidth = 0;
  const lost = (label: string) => reportSkipped(scope().notes, label);
  parser.on("opentag", (tag) => {
    depth++;
    const parent = names.at(-1);
    names.push(tag.local);
    if (depth > MAX_DEPTH)
      throw new DocxImportError(
        "This document has too many tables or boxes inside one another to import.",
      );
    if (dropping) return;
    const end = parser.position;
    const start = xml.lastIndexOf("<", end - 1);
    const { uri, local } = tag;
    const drop = () => {
      dropping = { start, depth };
    };
    if (equation) {
      if (equation.deleted) return;
      if (uri === WORD && (local === "del" || local === "moveFrom")) {
        reportKept(scope().notes, "Tracked changes accepted");
        equation.deleted = depth;
        return;
      }
      if (uri !== WORD && !(uri === MATH && PLAIN_MATH.has(local))) equation.plain = false;
      equation.inText = local === "t";
      return;
    }
    if (uri === WORD) {
      if (local in DROPPED) {
        const note = DROPPED[local];
        if (note) (note[1] ? reportKept : reportSkipped)(scope().notes, note[0]);
        // There it says that the row or paragraph itself was deleted, which mammoth acts on.
        if (local !== "del" || (parent !== "trPr" && parent !== "rPr")) drop();
        return;
      }
      if (COUNTED[local]) reportKept(scope().notes, COUNTED[local]);
      if (local === "txbxContent") {
        reportKept(scope().notes, "Text boxes moved into the text");
        for (const picture of pictures) picture.found = true;
      }
      if (local === "sdt") boxes.push({ start, edits: scope().edits.length, contents: false });
      const box = boxes.at(-1);
      if (box && (local === "docPartGallery" || local === "alias"))
        box.contents ||= attribute(tag, "w:val") === DOCX_CONTENTS;
      if (local === "pict" || local === "drawing") pictures.push({ found: false });
    } else if (uri === MATH && local === "oMath") {
      equation = { start, depth, text: "", plain: true, inText: false };
    } else if (uri === COMPATIBILITY) {
      if (local === "AlternateContent")
        alternates.push({ opening: [start, end, ""], choices: [], fallback: false });
      const alternate = alternates.at(-1);
      if (alternate && local === "Fallback") alternate.fallback = true;
      if (alternate && local === "Choice") {
        const choice = { edits: [], notes: [], start, opened: end, end };
        alternate.choices.push(choice);
        scopes.push(choice);
      }
    } else if (uri === OFFICE && local === "OLEObject") lost("Embedded files");
    else if ((uri === DRAWING && local === "blip") || (uri === VML && local === "imagedata"))
      for (const picture of pictures) picture.found = true;
    else if (uri === DRAWING && local === "graphicData") {
      const kind = /(chart|diagram)/.exec(String(attribute(tag, "uri")))?.[1];
      if (kind) {
        lost(kind === "chart" ? "Charts" : "Diagrams");
        for (const picture of pictures) picture.found = true;
      }
    } else if (uri === WORD_DRAWING && local === "extent")
      pictureWidth = Math.round(Number(attribute(tag, "cx")) / EMU_PER_PIXEL) || 0;
    else if (uri === WORD_DRAWING && local === "docPr" && pictureWidth > 0) {
      // mammoth uses the description, or the title when there is none, as the alt text.
      const alt = attribute(tag, "descr")?.trim()
        ? attribute(tag, "descr")
        : attribute(tag, "title");
      const others = Object.values(tag.attributes)
        .filter((item) => item.name !== "descr")
        .map((item) => ` ${item.name}="${escaped(item.value)}"`);
      const text = `<${tag.name}${others.join("")} descr="${escaped(widthMark(pictureWidth) + (alt ?? ""))}"${tag.isSelfClosing ? "/" : ""}>`;
      scope().edits.push([start, end, text]);
      pictureWidth = 0;
    }
    if (uri === VML && attribute(tag, "o:hr")) for (const picture of pictures) picture.found = true;
    if (UNWRAPPED[uri]?.includes(local)) scope().edits.push([start, end, ""]);
  });
  parser.on("text", (text) => {
    if (equation?.inText) equation.text += text;
  });
  parser.on("closetag", (tag) => {
    names.pop();
    const end = parser.position;
    // A self-closing tag has no end tag of its own to edit.
    const start = tag.isSelfClosing ? end : xml.lastIndexOf("<", end - 1);
    if (dropping) {
      if (dropping.depth === depth) {
        scope().edits.push([dropping.start, end, ""]);
        dropping = undefined;
      }
    } else if (equation) {
      equation.inText = false;
      if (equation.deleted === depth) equation.deleted = undefined;
      if (equation.depth === depth) {
        if (!equation.plain) lost("Equations");
        const text = equation.plain ? equation.text : "[Equation]";
        scope().edits.push([
          equation.start,
          end,
          `<w:r xmlns:w="${WORD}"><w:t xml:space="preserve">${escaped(text)}</w:t></w:r>`,
        ]);
        equation = undefined;
      }
    } else if (tag.uri === WORD && tag.local === "sdt") {
      const box = boxes.pop() as (typeof boxes)[number];
      if (box.contents) {
        // Nothing inside it is kept, so neither are the changes made there.
        scope().edits.length = box.edits;
        scope().edits.push([
          box.start,
          end,
          `<w:p xmlns:w="${WORD}"><w:r><w:t>${CONTENTS_MARK}</w:t></w:r></w:p>`,
        ]);
      }
    } else if (tag.uri === WORD && (tag.local === "pict" || tag.local === "drawing")) {
      if (!pictures.pop()?.found) lost("Drawn shapes");
    } else if (tag.uri === COMPATIBILITY && tag.local === "Choice" && scopes.length > 1) {
      (scopes.pop() as Alternate["choices"][number]).end = end;
    } else if (tag.uri === COMPATIBILITY && tag.local === "AlternateContent") {
      const { opening, choices, fallback } = alternates.pop() as Alternate;
      // Mammoth reads only the plain fallback. Without one, unwrap the first choice.
      if (!fallback) scope().edits.push(opening, [start, end, ""]);
      choices.forEach((choice, index) => {
        if (fallback || index > 0) {
          scope().edits.push([choice.start, choice.end, ""]);
          return;
        }
        const closing = xml.lastIndexOf("<", choice.end - 1);
        scope().edits.push([choice.start, choice.opened, ""], ...choice.edits);
        if (closing >= choice.opened) scope().edits.push([closing, choice.end, ""]);
        // With only the modern form of a text box, its text is out of mammoth's reach.
        for (const note of choice.notes)
          if (note.label === "Text boxes moved into the text")
            reportSkipped(scope().notes, "Text boxes", note.count);
          else (note.kept ? reportKept : reportSkipped)(scope().notes, note.label, note.count);
      });
    }
    if (UNWRAPPED[tag.uri]?.includes(tag.local) && start < end && !dropping && !equation)
      scope().edits.push([start, end, ""]);
    depth--;
  });
  parser.write(xml).close();
  const { edits, notes } = scopes[0] as Scope;
  edits.sort((a, b) => a[0] - b[0]);
  const parts: string[] = [];
  let position = 0;
  for (const [start, end, text] of edits) {
    parts.push(xml.slice(position, start), text);
    position = end;
  }
  parts.push(xml.slice(position));
  return { xml: parts.join(""), skipped: notes };
}
