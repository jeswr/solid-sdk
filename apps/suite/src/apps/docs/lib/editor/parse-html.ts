// AUTHORED-BY Codex
import { type ParseOptions, DOMParser as SchemaDOMParser } from "@tiptap/pm/model";
import { type Extensions, getSchema, type JSONContent } from "@tiptap/react";
import { footnotesFromHtml, takeFootnotes } from "./footnotes";

const inertDocuments = new WeakMap<Document, Document>();

/** Parse fragments in an empty, scripting-disabled document shared by this page's imports. */
export function parseHtmlDocument(source: string) {
  // A fresh DOMParser document per fragment makes jsdom allocate selector
  // engines/listeners per import. Cache only the empty owner document; each
  // detached root is fresh and never attaches untrusted nodes to the page.
  let inert = inertDocuments.get(document);
  if (!inert) {
    inert = new window.DOMParser().parseFromString("", "text/html");
    inertDocuments.set(document, inert);
  }
  const root = inert.createElement("html");
  root.innerHTML = source;
  // The HTML fragment parser's html context always supplies both head and body.
  return {
    head: root.firstElementChild as HTMLHeadElement,
    body: root.lastElementChild as HTMLBodyElement,
  };
}

/**
 * Parse the intact DOM: generateJSON strips whitespace-only nodes between marks. Notes after the
 * text come back as `footnotes` beside the content.
 */
export function parseDocumentHtml(
  source: string,
  extensions: Extensions,
  options: ParseOptions = {},
): JSONContent {
  const dom = parseHtmlDocument(source);
  const parser = SchemaDOMParser.fromSchema(getSchema(extensions));
  const taken = takeFootnotes(dom.body);
  const json = parser.parse(dom.body, options).toJSON() as JSONContent;
  if (!taken.size) return json;
  const footnotes = footnotesFromHtml(taken, (html) =>
    parser.parse(parseHtmlDocument(html).body).toJSON(),
  );
  return { ...json, footnotes };
}
