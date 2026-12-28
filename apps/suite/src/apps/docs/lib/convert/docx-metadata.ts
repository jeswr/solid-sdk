// AUTHORED-BY Codex
import type { readNumbering } from "./docx-numbering";
import { docxStyles } from "./docx-styles";
import { WORD } from "./docx-xml";

export type DocxBlockMetadata = { styleId: string | null } & (
  | { type: "paragraph"; numbering: ReturnType<typeof readNumbering>[number]; css: string }
  | { type: "table"; indent: number; widths: number[] | undefined }
);

const wordChild = (element: Element | undefined, name: string) =>
  Array.from(element?.children ?? []).find(
    (child) => child.namespaceURI === WORD && child.localName === name,
  );
const isOn = (element: Element | undefined) =>
  !!element && !/^(?:0|false|off)$/.test(element.getAttributeNS(WORD, "val") ?? "");

/** The text of an A4 page between its margins, in twentieths of a point. */
const PAGE_TWIPS = 9026;
/**
 * A table's column widths in CSS pixels, when they say something: columns that share the page
 * equally are what the editor draws anyway, on any screen.
 */
function columnWidths(table: Element, room: number): number[] | undefined {
  const widths = Array.from(wordChild(table, "tblGrid")?.children ?? [])
    .filter((child) => child.localName === "gridCol")
    .map((child) => Number(child.getAttributeNS(WORD, "w")));
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (!widths.length || !widths.every((width) => width > 0)) return undefined;
  const equal = widths.every((width) => Math.abs(width * widths.length - total) < total * 0.05);
  if (equal && total > room * 0.9) return undefined;
  const scale = Math.min(1, room / total) / 15;
  return widths.map((width) => Math.max(32, Math.round(width * scale)));
}

/** Carry identity through Mammoth, which can drop entire cells and their blocks. */
export function identifyDocxBlocks(
  body: string,
  styles: string,
  numbering: ReturnType<typeof readNumbering>,
  /** The width of the text on this file's paper. */
  room = PAGE_TWIPS,
) {
  const parser = new DOMParser();
  const document = parser.parseFromString(body, "application/xml");
  const definitions = parser.parseFromString(
    styles || `<w:styles xmlns:w="${WORD}"/>`,
    "application/xml",
  );
  const originalStyles = {
    paragraph: new Map<string, Element>(),
    table: new Map<string, Element>(),
  };
  const formatting = docxStyles(document, definitions);
  for (const style of definitions.getElementsByTagNameNS(WORD, "style")) {
    const id = style.getAttributeNS(WORD, "styleId");
    const type = style.getAttributeNS(WORD, "type");
    // Match Mammoth's per-kind, first-definition lookup. An absent/empty
    // reference never applies a style, including definitions without an ID.
    if (id && (type === "paragraph" || type === "table") && !originalStyles[type].has(id))
      originalStyles[type].set(id, style);
  }
  const blocks = new Map<string, DocxBlockMetadata>();
  const prefix = `SuiteImport${crypto.randomUUID()}`;
  let paragraphIndex = 0;
  for (const element of Array.from(document.getElementsByTagNameNS(WORD, "*"))) {
    if (element.localName !== "p" && element.localName !== "tbl") continue;
    const paragraph = element.localName === "p";
    const propertiesName = paragraph ? "pPr" : "tblPr";
    const styleName = paragraph ? "pStyle" : "tblStyle";
    let properties = Array.from(element.children).find(
      (child) => child.namespaceURI === WORD && child.localName === propertiesName,
    );
    if (!properties) {
      properties = document.createElementNS(WORD, `w:${propertiesName}`);
      element.prepend(properties);
    }
    let style = Array.from(properties.children).find(
      (child) => child.namespaceURI === WORD && child.localName === styleName,
    );
    const styleId = style?.getAttributeNS(WORD, "val") ?? null;
    const id = `${prefix}${blocks.size}`;
    const indent = Array.from(properties.children).find(
      (child) => child.namespaceURI === WORD && child.localName === "tblInd",
    );
    blocks.set(id, {
      styleId,
      ...(paragraph
        ? {
            type: "paragraph",
            numbering: numbering[paragraphIndex++] as ReturnType<typeof readNumbering>[number],
            css: formatting.paragraph(element),
          }
        : {
            type: "table",
            indent: Number(indent?.getAttributeNS(WORD, "w") ?? 0),
            widths: columnWidths(element, room),
          }),
    });
    if (paragraph) {
      const styled = wordChild(originalStyles.paragraph.get(styleId ?? ""), "pPr");
      const pageBreak = () => {
        const run = document.createElementNS(WORD, "w:r");
        const mark = document.createElementNS(WORD, "w:br");
        mark.setAttributeNS(WORD, "w:type", "page");
        run.append(mark);
        return run;
      };
      const before =
        wordChild(properties, "pageBreakBefore") ?? wordChild(styled, "pageBreakBefore");
      if (isOn(before) && paragraphIndex > 1) properties.after(pageBreak());
      // A section starts a new page unless it says that it carries on.
      const section = wordChild(properties, "sectPr");
      const kind = wordChild(section, "type")?.getAttributeNS(WORD, "val");
      if (section && kind !== "continuous" && kind !== "nextColumn") element.append(pageBreak());
    }
    if (!style) {
      style = document.createElementNS(WORD, `w:${styleName}`);
      properties.prepend(style);
    }
    style.setAttributeNS(WORD, "w:val", id);
    // Mammoth reads only the style name here. Retain it while using a unique
    // style ID as an internal carrier, then restore the original ID on its AST.
    const alias = definitions.createElementNS(WORD, "w:style");
    alias.setAttributeNS(WORD, "w:styleId", id);
    alias.setAttributeNS(WORD, "w:type", paragraph ? "paragraph" : "table");
    const original = styleId
      ? originalStyles[paragraph ? "paragraph" : "table"].get(styleId)
      : undefined;
    const name = paragraph
      ? formatting.styleName(styleId)
      : original?.getElementsByTagNameNS(WORD, "name")[0];
    if (name) alias.append(name.cloneNode(true));
    definitions.documentElement.append(alias);
  }
  const serializer = new XMLSerializer();
  return {
    xml: serializer.serializeToString(document),
    styles: serializer.serializeToString(definitions),
    blocks,
    runs: formatting.runs,
  };
}
