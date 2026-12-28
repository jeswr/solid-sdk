// AUTHORED-BY Codex

import { generateHTML } from "@tiptap/react";
import mammoth from "mammoth/mammoth.browser";
import { baseExtensions } from "../../editor/extensions";
import { normaliseImageDestination } from "../editor/destination";
import { embedFootnotes, footnotesFromHtml, noteExtensions } from "../editor/footnotes";
import { imageAlignment } from "../editor/image-figure";
import { sheetPixels } from "../editor/paper";
import { parseDocumentHtml } from "../editor/parse-html";
import { indentLevel as blockIndent, INDENT_STEP_PT } from "../editor/styles";
import { DocxImportError, stripUnsupported } from "./docx-inspect";
import { readMargins } from "./docx-margins";
import { type DocxBlockMetadata, identifyDocxBlocks } from "./docx-metadata";
import { readNumbering } from "./docx-numbering";
import { docxParts, openDocx, readable, readWordPart, TOO_LARGE } from "./docx-parts";
import { embeddedDocument } from "./docx-payload";
import { type QuoteAncestor, quotePaths, readQuoteStyle } from "./docx-quotes";
import { PAGE_BREAK_CLASS, pictureType, reportMessage, tidyDocx } from "./docx-tidy";
import { readXml, WORD } from "./docx-xml";
import { MAX_IMPORT_BYTES } from "./import-file";
import { sanitiseImport } from "./sanitise";
import { DOCX_FORMATTING_WARNING, reportSkipped } from "./skipped";

export type { SkippedItem } from "./skipped";
export { MAX_IMPORT_BYTES, stripUnsupported };

/** Marks a Caption-style paragraph in Mammoth's HTML until figures() consumes it. */
const CAPTION_CLASS = "suite-docx-caption";
const paragraphStyles = new Map<string, string>([
  ["Horizontal Rule", "hr:fresh"],
  ["Title", "h1:fresh"],
  ...[1, 2, 3, 4, 5, 6].map((level): [string, string] => [
    `Heading ${level}`,
    `h${Math.min(level, 3)}:fresh`,
  ]),
  ["Quote", "blockquote:fresh > p:fresh"],
  ["Intense Quote", "blockquote:fresh > p:fresh"],
  ["Code", "pre:separator('\n')"],
  // The suite marks indented paragraphs so they never read as a list continuation.
  ["Indented", "p:fresh"],
  // Word's built-in caption style; figures() attaches it to the image before it.
  ["Caption", `p.${CAPTION_CLASS}:fresh`],
]);
// Mammoth's style-name matching is case insensitive, including Word's built-in names.
const paragraphPaths = new Map(
  Array.from(paragraphStyles, ([name, path]): [string, string] => [name.toLowerCase(), path]),
);
export const DOCX_STYLE_MAP = [
  // Suite exports one paragraph per code block; fresh keeps adjacent blocks separate.
  "p.Code => pre:fresh",
  // The task parser consumes the marker, preserving any label text in the same run.
  "r[style-name='Task Marker'] =>",
  "r[style-name='Inline Code'] => code",
  "u => u",
  `br[type='page'] => br.${PAGE_BREAK_CLASS}`,
  "highlight => mark",
  ...Array.from(paragraphStyles, ([name, path]) => `p[style-name='${name}'] => ${path}`),
];
export interface ImportProgress {
  completed: number;
  total: number;
}
export interface DocxImportOptions {
  uploadImage: (data: ArrayBuffer, contentType: string) => Promise<string>;
  progress: (progress: ImportProgress) => void;
}

interface DocxElement {
  type: string;
  value?: string;
  children?: DocxElement[];
  styleId?: string | null;
  styleName?: string | null;
  numbering?: { level: string; isOrdered: boolean } | null;
  indent?: { start: string | null };
}

/** Visible task edits override stale paragraph styles, regardless of Word's run boundaries. */
function taskChecked(paragraph: DocxElement, styleName: string | undefined) {
  if (styleName !== "task checked" && styleName !== "task unchecked") return undefined;
  const texts: { value: string }[] = [];
  function visit(element: DocxElement) {
    if (element.type === "text") texts.push(element as { value: string });
    else for (const child of element.children ?? []) visit(child);
  }
  visit(paragraph);
  const marker = texts
    .map((text) => text.value)
    .join("")
    .match(/^[☐☑] ?/);
  if (!marker) return styleName === "task checked";
  // Remove just the leading marker and one separator, never literal checkboxes in the label.
  let remaining = marker[0].length;
  for (const text of texts) {
    const value = text.value;
    text.value = value.slice(remaining);
    remaining -= Math.min(remaining, value.length);
  }
  return marker[0].startsWith("☑");
}

/** Build paths using the actual ancestors, including task-list/item attributes. */
function mapLists(
  document: DocxElement,
  styleMap: string[],
  blocks: ReadonlyMap<string, DocxBlockMetadata>,
  runs: ReadonlyMap<string, { styleId: string | null; css: string }>,
) {
  // Mammoth tries every rule for every paragraph and run, so equal rules are shared:
  // one each would take minutes for a book.
  const rules = new Map<string, string>();
  const rule = (kind: "p" | "table" | "r", path: string) => {
    const key = `${kind} => ${path}`;
    let id = rules.get(key);
    if (id === undefined) {
      id = `Suite${kind === "r" ? "Text" : "List"}${styleMap.length}`;
      rules.set(key, id);
      // Mammoth uses the first matching rule. Every generated list/continuation
      // path must precede presets while retaining the paragraph's block style.
      styleMap.unshift(`${kind}.${id} => ${path}`);
    }
    return id;
  };
  function container(element: DocxElement) {
    const ancestors: { path: string; key: string; list: string }[] = [];
    let previousQuotes: readonly QuoteAncestor[] = [];
    for (const child of element.children ?? []) {
      const identity = blocks.get(child.styleId ?? "");
      if (identity) child.styleId = identity.styleId;
      const metadata = identity?.type === "paragraph" ? identity.numbering : undefined;
      if (child.type === "paragraph" && metadata) {
        // Use the same effective style/direct numbering as the counter. Explicit
        // numId=0 suppresses inherited numbering, including Mammoth's fallback.
        if (metadata.id === "0") child.numbering = null;
        else if (metadata.numbering) child.numbering = metadata.numbering;
      }
      const quoted = readQuoteStyle(child.styleName ?? "");
      const quotes = quoted?.quotes ?? [];
      const precedingQuotes = previousQuotes;
      previousQuotes = quotes;
      const styleName = (quoted?.style ?? child.styleName)?.toLowerCase();
      const continuationStyle = styleName?.match(/^list continuation(?: (.+))?$/);
      const blockStyle = continuationStyle ? continuationStyle[1] : styleName;
      const checked = child.type === "paragraph" ? taskChecked(child, styleName) : undefined;
      const task = checked !== undefined;
      const table = child.type === "table";
      const indentLevel = Math.round(
        (table ? (identity?.type === "table" ? identity.indent : 0) : Number(child.indent?.start)) /
          720 -
          1 -
          quotes.length,
      );
      const continuation =
        (child.type === "paragraph" || table) &&
        !child.numbering &&
        !task &&
        // Semantic block styles are boundaries unless explicitly marked as a
        // list continuation. A standalone Quote has the same half-inch indent.
        (table ||
          continuationStyle ||
          (!paragraphPaths.has(styleName ?? "") && child.styleId !== "Code")) &&
        indentLevel >= 0 &&
        ancestors.length > 0;
      const widths = identity?.type === "table" ? identity.widths : undefined;
      const tablePath = widths ? `table[data-widths='${widths.join(",")}']:fresh` : "table:fresh";
      const paragraphCss = identity?.type === "paragraph" ? identity.css : "";
      let css = paragraphCss;
      const mappedStyle = (ancestors: string[]) => {
        let block = table
          ? tablePath
          : child.styleId === "Code" ||
              child.styleId === "ListContinuationCode" ||
              (quoted && blockStyle === "code")
            ? "pre:fresh"
            : quoted && blockStyle === "quote"
              ? "p:fresh"
              : (paragraphPaths.get(blockStyle ?? "") ?? "p:fresh");
        if (css) block = block.replace(/(p|h[1-3]):fresh$/, `$1[style='${css}']:fresh`);
        child.styleId = rule(
          table ? "table" : "p",
          [...quotePaths(ancestors, quotes, precedingQuotes), block].join(" > "),
        );
      };
      if (continuation) {
        ancestors.length = Math.min(indentLevel + 1, ancestors.length);
        mappedStyle(ancestors.map((ancestor) => ancestor.path));
        // Cell contents start their own ancestry while the outer list survives.
        if (table) container(child);
        continue;
      }
      if (child.type === "paragraph" && (task || child.numbering)) {
        // Suite task markers use half-inch indentation instead of Word numbering.
        const level = Math.min(
          8,
          Math.max(
            0,
            Math.round(
              Number(
                child.numbering?.level ?? Number(child.indent?.start) / 720 - 1 - quotes.length,
              ) || 0,
            ),
          ),
        );
        const kind = task ? "taskList" : child.numbering?.isOrdered ? "orderedList" : "bulletList";
        const key = `${kind}:${task ? "" : (metadata?.id ?? "")}`;
        // A document may start at an indented level without supplying its parents.
        const depth = Math.min(level, ancestors.length);
        const previous = ancestors[depth];
        const list =
          previous?.key === key
            ? previous.list
            : task
              ? "ul[data-type='taskList']"
              : child.numbering?.isOrdered
                ? `ol[start='${metadata?.start ?? 1}']${metadata?.listType ? `[type='${metadata.listType}']` : ""}`
                : "ul";
        const item = task ? `li[data-type='taskItem'][data-checked='${checked}']` : "li";
        const fresh = ancestors[depth]?.key === key ? "" : ":fresh";
        mappedStyle([
          ...ancestors.slice(0, depth).map((ancestor) => ancestor.path),
          `${list}${fresh} > ${item}:fresh`,
        ]);
        ancestors.length = depth;
        ancestors.push({ path: `${list} > ${item}`, key, list });
      } else {
        ancestors.length = 0;
        // Outside lists, left indentation beyond the quote's own is the block's indent.
        const indent =
          child.type === "paragraph" && !continuationStyle
            ? blockIndent(Math.round(Number(child.indent?.start) / 720) - quotes.length)
            : null;
        if (indent)
          css = [paragraphCss, `margin-left: ${indent * INDENT_STEP_PT}pt`]
            .filter(Boolean)
            .join("; ");
        // A Word edit may remove the list that introduced this continuation.
        if (quoted || (child.type === "paragraph" && continuationStyle) || css || widths)
          mappedStyle([]);
        container(child);
      }
    }
  }
  function styleRuns(element: DocxElement) {
    if (element.type === "run") {
      const formatting = runs.get(element.styleId ?? "");
      if (formatting && element.styleName !== "Task Marker")
        element.styleId = rule("r", `span[style='${formatting.css}']`);
    }
    for (const child of element.children ?? []) styleRuns(child);
  }
  styleRuns(document);
  container(document);
  return document;
}

export async function importDocx(data: ArrayBuffer, options: DocxImportOptions) {
  if (data.byteLength > MAX_IMPORT_BYTES) throw new Error("Choose a file of 50 MB or less");
  const archive = await openDocx(data);
  const embedded = await embeddedDocument(archive);
  if (embedded) {
    const { json, images } = embedded;
    options.progress({ completed: 0, total: images.length });
    for (const [index, image] of images.entries()) {
      const { url } = await uploadImage(image, options);
      image.node.attrs = { ...image.node.attrs, src: url };
      options.progress({ completed: index + 1, total: images.length });
    }
    return {
      json,
      html: generateHTML(json, baseExtensions(globalThis.fetch)),
      skipped: embedded.skipped,
    };
  }
  const { inspected, identified, page, room } = await readable(async () => {
    const parts = await docxParts(archive);
    const document = await readWordPart(archive, parts.document);
    const inspected = stripUnsupported(document);
    const body = readXml(inspected.xml);
    const page = await readMargins(archive, parts, body, inspected.skipped);
    const paper = page.paper && sheetPixels(page);
    const room = paper ? paper.width - paper.left - paper.right : undefined;
    reportSkipped(inspected.skipped, DOCX_FORMATTING_WARNING);
    const styles = archive.exists(parts.styles) ? await readWordPart(archive, parts.styles) : "";
    const numbering = readNumbering(
      body,
      archive.exists(parts.numbering)
        ? await readWordPart(archive, parts.numbering)
        : `<w:numbering xmlns:w="${WORD}"/>`,
      styles,
    );
    const identified = identifyDocxBlocks(inspected.xml, styles, numbering, room && room * 15);
    archive.write(parts.document, identified.xml);
    archive.write(parts.styles, identified.styles);
    return { inspected, identified, page, room };
  });
  const { images, take } = pictures();
  const styleMap = [...DOCX_STYLE_MAP];
  const result = await readable(async () =>
    mammoth.convertToHtml(
      { arrayBuffer: await archive.toArrayBuffer() },
      {
        styleMap,
        transformDocument: (document: DocxElement) =>
          mapLists(document, styleMap, identified.blocks, identified.runs),
        includeEmbeddedStyleMap: false,
        externalFileAccess: false,
        ignoreEmptyParagraphs: false,
        convertImage: mammoth.images.imgElement(async (image) => ({
          src: await take(image),
        })),
      },
    ),
  );
  for (const message of result.messages) reportMessage(inspected.skipped, message);
  if (images.tooLarge) throw new DocxImportError(TOO_LARGE);
  let html = result.value;
  options.progress({ completed: 0, total: images.length });
  for (const [index, image] of images.entries()) {
    const contentType = pictureType(image.data, image.contentType);
    if (contentType) {
      const { src } = await uploadImage({ data: image.data, contentType }, options);
      html = html.replaceAll(image.placeholder, src);
    } else {
      // One Windows drawing must not stop the rest of the document from being imported.
      html = html.replaceAll(new RegExp(`<img [^>]*${image.placeholder}[^>]*>`, "g"), () => {
        reportSkipped(inspected.skipped, "Pictures in a format browsers can't show");
        return "";
      });
    }
    options.progress({ completed: index + 1, total: images.length });
  }
  const notes = new Map<string, string>();
  const tidied = tidyDocx(html, inspected.skipped, room && room * 0.99, notes);
  const footnotes = footnotesFromHtml(notes, (note) =>
    parseDocumentHtml(sanitiseImport(note, inspected.skipped), noteExtensions),
  );
  return {
    html: embedFootnotes(sanitiseImport(figures(tidied), inspected.skipped), footnotes),
    skipped: inspected.skipped,
    page,
  };
}

/** The image of a paragraph that holds one image (optionally linked) and no text. */
function soleImage(paragraph: Element | null): Element | null {
  if (paragraph?.tagName !== "P" || paragraph.textContent?.trim()) return null;
  const [only, ...rest] = paragraph.children;
  if (!only || rest.length) return null;
  if (only.tagName === "IMG") return only;
  const [image, ...others] = only.children;
  return only.tagName === "A" && image?.tagName === "IMG" && !others.length ? only : null;
}

/**
 * Turn image paragraphs back into the editor's figures (sst-eb46): a left, centre or right
 * aligned image paragraph keeps its alignment, and a Caption-style paragraph right after an
 * image becomes its caption. A caption with no image before it stays an ordinary paragraph.
 */
export function figures(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const paragraph of [...template.content.querySelectorAll("p")]) {
    const captioned = paragraph.classList.contains(CAPTION_CLASS);
    if (captioned) {
      paragraph.classList.remove(CAPTION_CLASS);
      if (!paragraph.classList.length) paragraph.removeAttribute("class");
    }
    const host = captioned ? paragraph.previousElementSibling : paragraph;
    const image = soleImage(host);
    if (!host || !image) continue;
    const align = imageAlignment((host as HTMLElement).style?.textAlign);
    // An image with a caption after it waits for that caption; one with neither stays as is.
    if (!captioned && (host.nextElementSibling?.classList.contains(CAPTION_CLASS) || !align))
      continue;
    const figure = template.ownerDocument.createElement("figure");
    if (align) figure.setAttribute("style", `text-align: ${align}`);
    figure.append(image);
    if (captioned) {
      const caption = template.ownerDocument.createElement("figcaption");
      caption.textContent = paragraph.textContent;
      figure.append(caption);
      paragraph.remove();
    }
    host.replaceWith(figure);
  }
  return template.innerHTML;
}

interface Picture {
  data: ArrayBuffer;
  contentType: string;
  placeholder: string;
}
/** What is unpacked for the pictures, each use counted: one small file can draw one a thousand times. */
const MAX_PICTURE_BYTES = 512 * 1024 * 1024;

/** Reads the pictures one after another, and keeps each once, however often it is drawn. */
function pictures() {
  const images: Picture[] & { tooLarge?: boolean } = [];
  const known = new Map<string, Picture>();
  let read = 0;
  let last: Promise<unknown> = Promise.resolve();
  const next = async (image: {
    contentType: string;
    readAsArrayBuffer(): Promise<ArrayBuffer>;
  }) => {
    if (read > MAX_PICTURE_BYTES) {
      images.tooLarge = true;
      throw new Error("Too many pictures");
    }
    const data = await image.readAsArrayBuffer();
    read += data.byteLength;
    const id = String(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
    let picture = known.get(id);
    if (!picture) {
      const placeholder = `https://docs.invalid/import-image/${images.length}/end`;
      picture = { data, contentType: image.contentType, placeholder };
      known.set(id, picture);
      images.push(picture);
    }
    return picture.placeholder;
  };
  const take = (image: Parameters<typeof next>[0]) => {
    // Mammoth asks for all of them at once.
    const taken = last.then(() => next(image));
    last = taken.catch(() => {});
    return taken;
  };
  return { images, take };
}

async function uploadImage(
  image: { data: ArrayBuffer; contentType: string },
  options: DocxImportOptions,
) {
  const url = normaliseImageDestination(await options.uploadImage(image.data, image.contentType));
  if (!url) throw new Error("Invalid uploaded image URL");
  // JSON keeps the normalized URL; only the HTML replacement needs entity escaping.
  return { url, src: url.replaceAll("&", "&amp;") };
}
