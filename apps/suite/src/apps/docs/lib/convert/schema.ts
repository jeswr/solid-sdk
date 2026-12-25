// AUTHORED-BY Codex

import { type ChipKind, chipIri, chipKinds } from "@jeswr/suite-sdk/chips";
import { Mark } from "@tiptap/pm/model";
import { getSchema, type JSONContent } from "@tiptap/react";
import { baseExtensions } from "../../editor/extensions";
import { normaliseImageLink } from "../../editor/image-link";
import { protectiveLinkRel } from "../../editor/link-rel";
import { normaliseDestination, normaliseImageDestination } from "../editor/destination";
import { type Footnotes, footnotesFromHtml, takeFootnotes } from "../editor/footnotes";
import { normaliseHtmlLists } from "../editor/html-lists";
import { ruleKind } from "../editor/page-parts";
import { parseDocumentHtml, parseHtmlDocument } from "../editor/parse-html";
import { sanitiseStyleAttrs } from "../editor/styles";
import { normaliseHtmlTableSpans, normaliseTableSpan } from "../editor/table-spans";
import { sanitiseImport } from "./sanitise";
import { reportSkipped, type SkippedItem } from "./skipped";

export const importSchema = getSchema(baseExtensions(globalThis.fetch));

/** Apply the same URL policy to mapped imports and embedded document payloads. */
export function normaliseDestinations(node: JSONContent, skipped: SkippedItem[]): JSONContent {
  const result = { ...node };
  if (
    node.type === "chip" &&
    (!chipIri(String(node.attrs?.iri ?? "")) || !chipKinds.includes(node.attrs?.kind as ChipKind))
  ) {
    reportSkipped(skipped, "Unsafe chip");
    return { type: "text", text: String(node.attrs?.label ?? "") };
  }
  if (node.marks)
    result.marks = node.marks.flatMap((mark) => {
      if (mark.type !== "link") return [mark];
      const href = normaliseDestination(String(mark.attrs?.href ?? ""));
      if (href)
        return [
          { ...mark, attrs: { ...mark.attrs, href, rel: protectiveLinkRel(mark.attrs?.rel) } },
        ];
      reportSkipped(skipped, "Unsafe URLs");
      return [];
    });
  if (node.type === "image") {
    const src = normaliseImageDestination(String(node.attrs?.src ?? ""));
    if (!src) {
      reportSkipped(skipped, "Unsafe URLs");
      return { type: "paragraph" };
    }
    result.attrs = { ...node.attrs, src };
    if (node.attrs?.link != null) {
      result.attrs.link = normaliseImageLink(node.attrs.link);
      if (!result.attrs.link) reportSkipped(skipped, "Unsafe URLs");
    }
  }
  if (node.content)
    result.content = node.content.map((child) => normaliseDestinations(child, skipped));
  return result;
}

/** The single boundary between mapped imports and editor/snapshot content. */
export function normaliseImport(json: JSONContent, skipped: SkippedItem[] = []) {
  function map(node: JSONContent): JSONContent[] {
    const type = importSchema.nodes[String(node.type)];
    if (!type) {
      reportSkipped(skipped, "Unsupported nodes");
      return [];
    }
    const attrs = sanitiseStyleAttrs({ ...node.attrs });
    delete attrs.suggestionBreaks;
    if (node.type === "image") {
      const link = node.marks?.find((mark) => mark.type === "link");
      if (link) attrs.link = normaliseImageLink(link.attrs);
    }
    if (node.type === "tableCell" || node.type === "tableHeader") {
      const widths: unknown = attrs.colwidth;
      if (
        widths != null &&
        !(
          Array.isArray(widths) &&
          widths.length === (normaliseTableSpan(attrs.colspan ?? 1) ?? 1) &&
          widths.every((width) => Number.isInteger(width) && width >= 0 && width <= 5000)
        )
      )
        attrs.colwidth = null;
      // ProseMirror's schema checks content, but not numeric attributes. Both
      // row/column spans reach renderers that allocate/iterate by their value.
      for (const key of ["colspan", "rowspan"]) {
        if (!(key in attrs)) continue;
        const span = normaliseTableSpan(attrs[key]);
        if (span !== null) attrs[key] = span;
        else {
          attrs[key] = 1;
          reportSkipped(skipped, "Invalid table spans");
        }
      }
    }
    if (node.type === "horizontalRule") attrs.kind = ruleKind(attrs.kind);
    if (node.type === "heading") {
      const level = Number(attrs.level);
      attrs.level = Number.isFinite(level) ? Math.min(3, Math.max(1, Math.round(level))) : 1;
    }
    const defaults = type.spec.attrs ?? {};
    for (const key of Object.keys(attrs)) {
      if (!(key in defaults)) {
        delete attrs[key];
        reportSkipped(skipped, "Unsupported attributes");
      }
    }
    if (
      "textAlign" in attrs &&
      !([null, "left", "center", "right", "justify"] as unknown[]).includes(attrs.textAlign)
    ) {
      attrs.textAlign = null;
      reportSkipped(skipped, "Unsupported alignment");
    }
    const marks = (node.marks ?? [])
      .map((mark) =>
        mark.type === "textStyle"
          ? { ...mark, attrs: sanitiseStyleAttrs({ ...mark.attrs }) }
          : mark,
      )
      .filter((mark) => {
        // Imported files can't carry pending suggestions: their author attributes
        // are whatever the file says. Pending text is kept as ordinary text.
        if (
          mark.type === "comment" ||
          mark.type === "suggestionInsert" ||
          mark.type === "suggestionDelete"
        )
          return false;
        if (importSchema.marks[mark.type]) return true;
        reportSkipped(skipped, "Unsupported marks");
        return false;
      });
    const mapped: JSONContent = {
      ...node,
      attrs,
      ...(node.marks ? { marks } : {}),
      ...(node.content ? { content: node.content.flatMap(map) } : {}),
    };
    try {
      // JSON marks are an unordered multiset from importers. Canonicalize with
      // the schema's rank/exclusion rules before check() can reject the text.
      // Lifted block wrappers cannot carry marks. Image links have a dedicated
      // attribute so link parsing cannot accidentally mark a whole paragraph.
      if (mapped.marks)
        mapped.marks = type.isInline
          ? mapped.marks
              .reduce((set, mark) => importSchema.markFromJSON(mark).addToSet(set), Mark.none)
              .map((mark) => mark.toJSON())
          : [];
      const parsed = importSchema.nodeFromJSON(mapped);
      parsed.check();
      return [parsed.toJSON() as JSONContent];
    } catch {
      reportSkipped(skipped, "Invalid content");
      return [];
    }
  }
  const mapped = map(normaliseDestinations(json, skipped))[0];
  if (mapped && mapped.type !== "doc") reportSkipped(skipped, "Invalid document root");
  const parsed = importSchema.nodeFromJSON(
    mapped?.type === "doc" && mapped.content?.length
      ? mapped
      : { type: "doc", content: [{ type: "paragraph" }] },
  );
  parsed.check();
  const result = parsed.toJSON() as JSONContent;
  return { json: result, skipped };
}

/** A standalone web page: browsers need the charset to read non-ASCII text from a file. */
export function htmlDocument(body: string, title: string) {
  const name = (title || "Untitled document")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${name}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

export function importHtml(source: string, skipped: SkippedItem[] = []) {
  // All six HTML heading levels have the same meaning as Markdown/DOCX levels.
  const fragment = document.createElement("template");
  // A whole page (such as the suite's own export) contributes only its body, so the
  // title and metadata never become document text.
  fragment.innerHTML = /<(?:!doctype|html|head|body)[\s>]/i.test(source)
    ? parseHtmlDocument(source).body.innerHTML
    : source;
  const taken = takeFootnotes(fragment.content);
  normaliseHtmlLists(fragment.content);
  const html = sanitiseImport(fragment.innerHTML, skipped);
  const dom = parseHtmlDocument(html);
  normaliseHtmlTableSpans(dom.body, () => reportSkipped(skipped, "Invalid table spans"));
  normaliseHtmlLists(dom.body);
  const extensions = baseExtensions(globalThis.fetch);
  const parsed = normaliseImport(parseDocumentHtml(dom.body.innerHTML, extensions), skipped);
  if (taken.size)
    parsed.json.footnotes = footnotesFromHtml(taken, (note) =>
      parseDocumentHtml(sanitiseImport(note, skipped), extensions),
    ) satisfies Footnotes;
  return parsed;
}

export function importPlainText(source: string) {
  return normaliseImport({
    type: "doc",
    content: source
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => ({
        type: "paragraph",
        ...(line ? { content: [{ type: "text", text: line }] } : {}),
      })),
  });
}
