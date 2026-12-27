// AUTHORED-BY Claude Opus 5.6
import Highlight from "@tiptap/extension-highlight";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { generateHTML, getSchema, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { updateYFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import { Doc, XmlFragment } from "yjs";
import { normaliseImageLink } from "../../editor/image-link";
import { protectiveLinkRel } from "../../editor/link-rel";
import { compatibleCodeExtensions } from "./code-mark";
import { normaliseDestination, normaliseImageDestination } from "./destination";
import {
  footnoteHref,
  footnoteId,
  FOOTNOTE_ID as ID,
  jsonFootnotes,
  newFootnoteId,
  SIGN,
  SIGN_RUN,
  signOf,
  tidySigns,
} from "./footnote-signs";
import { validLink } from "./logic";

export * from "./footnote-signs";

/** The paragraphs of each note, by the name its sign has. */
export type Footnotes = Record<string, JSONContent[]>;
export const EMPTY_NOTE: JSONContent[] = [{ type: "paragraph" }];
export const noteIn = (notes: Footnotes, id: string) =>
  Object.hasOwn(notes, id) ? (notes[id] as JSONContent[]) : undefined;

/** The notes that a document's JSON brings with it, beside its content. */
export const footnotesOf = (json: JSONContent): Footnotes => (json.footnotes as Footnotes) ?? {};

const NOTE_MARKS = new Set([
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "subscript",
  "superscript",
  "highlight",
]);
/** What a note can hold: paragraphs of words with basic formatting and links. */
export const noteExtensions = [
  StarterKit.configure({
    blockquote: false,
    bulletList: false,
    code: false,
    codeBlock: false,
    dropcursor: false,
    gapcursor: false,
    heading: false,
    horizontalRule: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    trailingNode: false,
    undoRedo: false,
    link: {
      openOnClick: false,
      HTMLAttributes: { rel: "noopener noreferrer" },
      isAllowedUri: (url) => validLink(url) !== null,
    },
  }),
  ...compatibleCodeExtensions,
  Subscript,
  Superscript,
  Highlight,
];
export const noteSchema = getSchema(noteExtensions);
export const noteDocument = (content: JSONContent[]): JSONContent => ({ type: "doc", content });

/** What a note keeps of anything written elsewhere: its paragraphs, in the order they are read. */
export function normaliseNote(content: readonly JSONContent[] = []): JSONContent[] {
  const inline = (node: JSONContent): JSONContent[] => {
    if (node.type === "hardBreak") return [{ type: "hardBreak" }];
    if (node.type === "chip")
      return node.attrs?.label ? [{ type: "text", text: String(node.attrs.label) }] : [];
    if (node.type === "image") {
      // A note can hold links but cannot display an image. Keep the words
      // even when its source is a relative or otherwise unusable address.
      const { src, alt, title, caption, link } = node.attrs ?? {};
      const href = normaliseImageDestination(String(src));
      const [label, ...details] = [
        ...new Set([alt, title, caption].filter((part) => typeof part === "string" && part.trim())),
      ];
      const target = normaliseImageLink(
        link ?? node.marks?.find((mark) => mark.type === "link")?.attrs,
      );
      if (!label && !href && !target) return [];
      const picture = inline({
        type: "text",
        text: (label || "Picture") + details.map((part) => ` (${part})`).join(""),
        ...(href && { marks: [{ type: "link", attrs: { href } }] }),
      });
      if (target?.href && target.href !== href) {
        picture.push(
          { type: "text", text: " " },
          ...inline({
            type: "text",
            text: target.title || target.href,
            marks: [{ type: "link", attrs: target }],
          }),
        );
      }
      return picture;
    }
    if (node.text === undefined) return (node.content ?? []).flatMap(inline);
    // A note has no notes of its own.
    const text = signOf(node.marks) ? node.text.replace(SIGN_RUN, "") : node.text;
    if (!text) return [];
    const marks = (node.marks ?? []).flatMap((mark) => {
      if (mark.type !== "link") return NOTE_MARKS.has(mark.type) ? [{ type: mark.type }] : [];
      const href = !footnoteId(mark.attrs?.href) && normaliseDestination(String(mark.attrs?.href));
      return href
        ? [{ type: "link", attrs: { href, rel: protectiveLinkRel(mark.attrs?.rel) } }]
        : [];
    });
    return [{ type: "text", text, ...(marks.length ? { marks } : {}) }];
  };
  const paragraphs = (node: JSONContent): JSONContent[] => {
    const parts = node.content ?? [];
    if (
      node.type !== "image" &&
      !parts.some((part) => part.text !== undefined || /^(?:chip|hardBreak)$/.test(`${part.type}`))
    )
      return node.type === "paragraph" && !parts.length
        ? [{ type: "paragraph" }]
        : parts.flatMap(paragraphs);
    const words = node.type === "image" ? inline(node) : parts.flatMap(inline);
    return [{ type: "paragraph", ...(words.length ? { content: words } : {}) }];
  };
  const kept = content.flatMap(paragraphs);
  return noteSchema.nodeFromJSON(noteDocument(kept.length ? kept : EMPTY_NOTE)).toJSON().content;
}

export const footnoteMap = (doc: Doc) => doc.getMap("footnotes");
/** Undefined for a sign whose note never came with it. */
export function readNote(doc: Doc, id: string): JSONContent[] | undefined {
  const note = footnoteMap(doc).get(id);
  return note instanceof XmlFragment
    ? normaliseNote((yXmlFragmentToProsemirrorJSON(note) as JSONContent).content)
    : undefined;
}
/** The note as it is shared, made when it isn't there. */
export function sharedNote(doc: Doc, id: string): XmlFragment {
  const note = footnoteMap(doc).get(id);
  if (note instanceof XmlFragment) return note;
  const made = new XmlFragment();
  footnoteMap(doc).set(id, made);
  return made;
}
export function writeNote(doc: Doc, id: string, content: readonly JSONContent[]) {
  doc.transact(() =>
    updateYFragment(
      doc,
      sharedNote(doc, id),
      noteSchema.nodeFromJSON(noteDocument(normaliseNote(content))),
      { mapping: new Map(), isOMark: new Map() },
    ),
  );
}
export function writeFootnotes(doc: Doc, notes: Footnotes) {
  doc.transact(() => {
    for (const [id, content] of Object.entries(notes)) writeNote(doc, id, content);
  });
}
/** A document's JSON with the notes its signs name. A note without a sign stays behind. */
export function withFootnotes(json: JSONContent, doc: Doc): JSONContent {
  const ids = new Set(jsonFootnotes(tidySigns(json)));
  if (!ids.size) return json;
  const notes = [...ids].flatMap((id) => {
    const content = readNote(doc, id);
    return content ? [[id, content] as const] : [];
  });
  return { ...tidySigns(json), footnotes: Object.fromEntries(notes) };
}

const LINKED = new RegExp(
  `<a\\b[^>]*\\bhref="https://footnote\\.invalid/#(${ID})"[^>]*>([\\s\\S]*?)</a>`,
  "g",
);
/**
 * Numbers the signs of a document's HTML and puts the notes after it, linked both ways, as any
 * browser or older tab can show them. `takeFootnotes` reads them back.
 */
export function embedFootnotes(html: string, notes: Footnotes | Doc): string {
  const numbers = new Map<string, number>();
  const body = html.replace(LINKED, (_, id: string, words: string) => {
    if (!words.includes(SIGN)) return words;
    const known = numbers.has(id);
    if (!known) numbers.set(id, numbers.size + 1);
    return words.replace(SIGN_RUN, (run) =>
      Array.from(
        run,
        (_, index) =>
          `<sup><a${known || index ? "" : ` id="fnref-${id}"`} href="#fn-${id}" role="doc-noteref">${numbers.get(id)}</a></sup>`,
      ).join(""),
    );
  });
  const items = [...numbers.keys()].flatMap((id) => {
    const content = notes instanceof Doc ? readNote(notes, id) : noteIn(notes, id);
    if (!content) return [];
    const back = `<a href="#fnref-${id}" role="doc-backlink" aria-label="Back to the text">↩</a>`;
    const words = generateHTML(noteDocument(content), noteExtensions);
    return [`<li id="fn-${id}">${words.replace(/<\/p>$/, ` ${back}</p>`)}</li>`];
  });
  if (!items.length) return body;
  return `${body}<section data-footnotes="" role="doc-endnotes"><hr><ol>${items.join("")}</ol></section>`;
}

const OWN = new RegExp(`^fn-(${ID})$`);
const target = (anchor: Element) => {
  const name = (anchor.getAttribute("href") as string).slice(1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};
const names = (element: Element | null) =>
  [element?.id, element?.getAttribute("name")].filter((name): name is string => !!name);
/** The element that holds a note, from the place in it that its sign links to. */
const noteAround = (place: Element) =>
  place.closest("li,aside,[style*='mso-element:footnote' i],[style*='mso-element:endnote' i]") ??
  place.closest("p,div") ??
  place;
// A number and its link can each be superscript in the file. Never lift an
// adjoining picture or a paragraph just because it contributes no text.
function onlyChildOf(child: Element, parent: Element) {
  return parent.childElementCount === 1 && parent.textContent === child.textContent;
}
function raisedSign(link: Element) {
  let sign = link;
  while (sign.parentElement?.tagName === "SUP" && onlyChildOf(sign, sign.parentElement))
    sign = sign.parentElement;
  return sign;
}
// Only a repeated marker or a short return sign belongs to the numbering.
// Keep prose that links back to the same place, including in an actual note.
const returnSign = /^(?:back|[↩↵↑⇧⤴][\uFE0E\uFE0F]?)$/iu;
const marker = /^\[?(?:\p{N}+|[ivxlcdm]+|[*†‡§]+)\]?$/iu;
/**
 * Takes the notes out of HTML from here, Word, Google Docs, GitHub or Pandoc, and leaves our
 * signs where they were linked from. All of them link a number to a later part of the page
 * which links back to it. The values are the notes' own HTML.
 */
export function takeFootnotes(root: Element | DocumentFragment): Map<string, string> {
  const taken = new Map<string, string>();
  const anchors = [...root.querySelectorAll('a[href^="#"]')];
  if (!anchors.length) return taken;
  const places = new Map<string, Element>();
  for (const element of root.querySelectorAll("[id],[name]"))
    for (const name of names(element)) if (!places.has(name)) places.set(name, element);
  const notes = new Map<Element, string>();
  const signs: [Element, string][] = [];
  const back: Element[] = [];
  for (const anchor of anchors) {
    if (!marker.test(anchor.textContent.trim()) || anchor.querySelector("img,br")) continue;
    const name = target(anchor);
    const own = anchor.getAttribute("role") === "doc-noteref" ? OWN.exec(name)?.[1] : undefined;
    const place = places.get(name);
    // A numbered table of contents can have reciprocal links too. Require
    // some indication that the number or the target really denotes a note.
    if (
      !anchor.closest(
        'sup, [role="doc-noteref"], [data-footnote-ref], .footnote-ref, [style*="mso-footnote-id" i]',
      ) &&
      !anchor.querySelector("sup") &&
      !place?.closest(
        '[role="doc-endnote"], [role="doc-footnote"], [role="doc-endnotes"], [data-footnotes], .footnotes, [style*="mso-element:footnote" i], [style*="mso-element:endnote" i]',
      )
    )
      continue;
    const note = place && noteAround(place);
    if (note?.querySelector("img,table,hr,video,audio")) continue;
    const from = [...names(anchor), ...names(anchor.parentElement)];
    const returns =
      note && anchor.compareDocumentPosition(note) & 4 /* follows */
        ? [...note.querySelectorAll('a[href^="#"]')].filter((link) => {
            if (!from.includes(target(link)) || link.querySelector("img,br")) return false;
            const words = link.textContent.trim();
            return returnSign.test(words) || words === anchor.textContent.trim();
          })
        : [];
    if (note && (returns.length || notes.has(note))) {
      const id = notes.get(note) ?? own ?? newFootnoteId();
      notes.set(note, id);
      signs.push([anchor, id]);
      back.push(...returns);
    } else if (own) signs.push([anchor, own]);
  }
  for (const [anchor, id] of signs) {
    const sign = anchor.ownerDocument.createElement("a");
    sign.href = footnoteHref(id);
    sign.textContent = SIGN;
    raisedSign(anchor).replaceWith(sign);
  }
  for (const link of back) raisedSign(link).remove();
  for (const [note, id] of notes) {
    // What set the number or the arrow apart from the words goes with it.
    taken.set(
      id,
      note.innerHTML
        .replace(/^((?:\s*<(?:p|span)\b[^>]*>)*)(?:\s|&nbsp;)+/, "$1")
        .replace(/(?:\s|&nbsp;)+((?:<\/(?:p|span)>\s*)*)$/, "$1")
        .replace(/(?<=[\s\S])<p[^>]*><\/p>$/, ""),
    );
    let empty = note;
    while (
      empty.parentElement &&
      empty.parentElement !== root &&
      onlyChildOf(empty, empty.parentElement)
    )
      empty = empty.parentElement;
    const line = empty.previousElementSibling;
    if (line?.tagName === "HR" && !line.hasAttribute("data-kind") && !empty.nextElementSibling)
      line.remove();
    const wrapper = empty.parentElement;
    empty.remove();
    if (
      wrapper?.matches("section[data-footnotes]") &&
      !wrapper.childElementCount &&
      !wrapper.textContent.trim()
    )
      wrapper.remove();
  }
  return taken;
}
/** Read the notes that were taken from a page. */
export function footnotesFromHtml(
  taken: ReadonlyMap<string, string>,
  parse: (html: string) => JSONContent,
): Footnotes {
  return Object.fromEntries(
    [...taken].map(([id, html]) => [id, normaliseNote(parse(html).content)]),
  );
}

/** For a page that only shows a document: the notes as a numbered list after a line. */
export function footnotesAsList(json: JSONContent): JSONContent {
  const { footnotes: _, ...document } = json;
  const ids = [...new Set(jsonFootnotes(document))];
  if (!ids.length) return document;
  return {
    ...document,
    content: [
      ...(document.content ?? []),
      { type: "horizontalRule" },
      {
        type: "orderedList",
        content: ids.map((id) => ({
          type: "listItem",
          content: noteIn(footnotesOf(json), id) ?? EMPTY_NOTE,
        })),
      },
    ],
  };
}
