// AUTHORED-BY Claude Opus 5.6
import { type PageSetup, pageSetup } from "../editor/page-setup";
import { paperOf, SIDES } from "../editor/paper";
import { type DocxArchive, readWordPart } from "./docx-parts";
import { child, descendants, readXml, type XmlElement } from "./docx-xml";
import { reportSkipped, type SkippedItem } from "./skipped";

/** Where Word fills in the number of the page, and how many there are. */
const PAGE = "\uE002";
const PAGES = "\uE003";
const NUMBER = new RegExp(
  `(?:page\\s*)?${PAGE}(?:\\s*(?:of|/)\\s*${PAGES}|(\\s*/?\\s*)${PAGES})?`,
  "i",
);
const fieldMark = (instruction: string) =>
  /^\s*PAGE\b/i.test(instruction)
    ? PAGE
    : /^\s*(?:NUM|SECTION)PAGES\b/i.test(instruction)
      ? PAGES
      : undefined;

/** One line of text with a tab where Word has one, and marks for the page numbers. */
function marginLine(root: XmlElement): string {
  let line = "";
  /** The fields around what is being read: their instruction, and whether their result is shown. */
  const fields: { instruction: string; result: boolean; mark?: string | undefined }[] = [];
  const visit = (node: XmlElement) => {
    const field = fields.at(-1);
    switch (node.name) {
      case "fldChar": {
        const type = node.attrs.fldCharType;
        if (type === "begin") fields.push({ instruction: "", result: false });
        else if (type === "end") fields.pop();
        else if (field) {
          field.result = true;
          field.mark = fieldMark(field.instruction);
          line += field.mark ?? "";
        }
        return;
      }
      case "instrText":
        if (field) field.instruction += node.text;
        return;
      case "fldSimple": {
        const mark = fieldMark(String(node.attrs.instr));
        if (mark) {
          line += mark;
          return;
        }
        break;
      }
      case "t":
        // What Word last put in a page number says nothing about the page being printed.
        if (!field || (field.result && !field.mark)) line += node.text;
        return;
      case "tab":
      case "ptab":
        line += "\t";
        return;
      case "tabs":
      case "del":
        return;
    }
    if (node.name.endsWith(":Fallback")) return;
    for (const inner of node.children) visit(inner);
    if (node.name === "p") line += " ";
  };
  visit(root);
  return line.trimEnd();
}
/** The words without the number, or the punctuation that set it apart. */
const words = (line: string) =>
  line
    .replace(NUMBER, "\t")
    .replaceAll(PAGE, "")
    .replaceAll(PAGES, "")
    .replace(/\s+/gu, " ")
    .replace(/^[\s|•–—-]+|[\s|•–—-]+$/gu, "");

interface Margin {
  text: string;
  total: boolean;
  numbered: boolean;
  right: boolean;
  line: string;
  picture: boolean;
}
async function readMargin(archive: DocxArchive, path: string): Promise<Margin> {
  const root = readXml(await readWordPart(archive, path));
  const line = marginLine(root);
  const number = NUMBER.exec(line);
  const aligned = descendants(root, "pPr").map((style) => child(style, "jc")?.attrs.val);
  return {
    line,
    text: words(line),
    numbered: !!number,
    total: !!number?.[0].includes(PAGES),
    right:
      aligned.some((value) => value === "right" || value === "end") ||
      line.slice(0, number?.index).split("\t").length > 2,
    picture: ["drawing", "pict"].some((name) => descendants(root, name).length > 0),
  };
}

const MM_PER_TWIP = 25.4 / 1440;
const UNITS: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72 };
function length(value: string | undefined): number | undefined {
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(mm|cm|in|pt)?$/.exec(value ?? "");
  // A negative margin is one that the header may not push down.
  return match ? Math.abs(Number(match[1])) * (UNITS[match[2] ?? ""] ?? MM_PER_TWIP) : undefined;
}
/** The paper and margins of the last section, which earlier ones usually share. */
function readPaper(current: XmlElement[], skipped: SkippedItem[]): PageSetup {
  const sections = current.flatMap((section) => {
    const size = child(section, "pgSz");
    if (!size) return [];
    const width = length(size.attrs.w);
    const height = length(size.attrs.h);
    const margins = child(section, "pgMar");
    return [
      width && height
        ? pageSetup({
            ...paperOf(width, height),
            ...Object.fromEntries(
              SIDES.map((side) => [`margin${side}`, length(margins?.attrs[side.toLowerCase()])]),
            ),
          })
        : {},
    ];
  });
  const own = sections.at(-1) ?? {};
  if (sections.some((other) => JSON.stringify(other) !== JSON.stringify(own)))
    reportSkipped(skipped, "Pages of another size or with other margins");
  return own;
}

/**
 * The paper, header and footer of ordinary pages, as page setup. Pictures, and different ones for the
 * first page, even pages or other sections, are reported as left out.
 */
export async function readMargins(
  archive: DocxArchive,
  parts: { headers: string[]; footers: string[]; part: (id: string) => string | undefined },
  document: XmlElement,
  skipped: SkippedItem[],
): Promise<PageSetup> {
  const ordinary = new Map<string, string>();
  const special = new Set<string>();
  // The old settings in a tracked change are nested under the current ones.
  const current: XmlElement[] = [];
  const sections = (node: XmlElement) => {
    if (node.name === "sectPr") current.push(node);
    else node.children.forEach(sections);
  };
  sections(document);
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships:id";
  for (const section of current)
    for (const tag of section.children) {
      const kind = /^(header|footer)Reference$/.exec(tag.name)?.[1];
      if (!kind) continue;
      const path = parts.part(tag.attrs[rel] ?? "");
      if (!path) continue;
      if (tag.attrs.type === "first" || tag.attrs.type === "even") special.add(path);
      else ordinary.set(kind, path);
    }
  const read = async (kind: "header" | "footer", all: string[]) => {
    const margins = new Map<string, Margin>();
    for (const path of new Set(all)) margins.set(path, await readMargin(archive, path));
    const margin = margins.get(ordinary.get(kind) ?? all.find((path) => !special.has(path)) ?? "");
    for (const other of margins.values())
      if (other.picture || (other.line.trim() && other.line !== margin?.line))
        reportSkipped(skipped, "Headers and footers");
    return margin;
  };
  const header = await read("header", parts.headers);
  const footer = await read("footer", parts.footers);
  return pageSetup({
    ...readPaper(current, skipped),
    header: header?.text,
    footer: footer?.text,
    ...(footer?.numbered
      ? { numbers: footer.right ? "bottom-right" : "bottom-center", total: footer.total }
      : header?.numbered
        ? { numbers: "top-right", total: header.total }
        : {}),
  });
}
