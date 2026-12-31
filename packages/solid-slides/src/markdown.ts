// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { Marked } from "marked";
import sanitizeHtml from "sanitize-html";
import { type Deck, newDeck, newSlide, normaliseLineEndings, type Slide } from "./deck.js";
import { buildDeck, parseDeck } from "./model.js";
import { contrast, isColour } from "./palette.js";

// A private parser: extensions registered on marked's shared one must not change this output.
const marked = new Marked();

/** Without an explicit text colour, keep words readable on any highlight, in any theme. */
export const inkOnHighlight = (colour: string) =>
  contrast("#ffffff", colour) > contrast("#000000", colour) ? "#ffffff" : "#000000";

/** Rebuild the only two styles a slide can store. Never forward a declaration from the file. */
const colourTag: sanitizeHtml.Transformer = (tagName, { style }): sanitizeHtml.Tag => {
  const highlight = tagName === "mark";
  const prefix = highlight ? "background-color:" : "color:";
  const value = style?.startsWith(prefix) ? style.slice(prefix.length) : undefined;
  if (!isColour(value)) return { tagName: "span", attribs: {} };
  return {
    tagName,
    attribs: {
      style: highlight
        ? `background-color:${value};color:${inkOnHighlight(value)}`
        : `color:${value}`,
    },
  };
};

/** An inert preview with no images, arbitrary CSS or executable URLs. */
export function renderSlideMarkdown(text: string): string {
  return sanitizeHtml(marked.parse(text, { async: false, gfm: true }), {
    allowedTags: [
      "p",
      "br",
      "strong",
      "em",
      "del",
      "ul",
      "ol",
      "li",
      "blockquote",
      "code",
      "pre",
      "h1",
      "h2",
      "h3",
      "hr",
      "a",
      "span",
      "mark",
    ],
    allowedAttributes: {
      a: ["href", "title", "rel"],
      ol: ["start"],
      span: ["style"],
      mark: ["style"],
    },
    allowedSchemes: ["https", "http", "mailto"],
    allowProtocolRelative: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer" }),
      span: colourTag,
      mark: colourTag,
    },
  });
}
const META = "<!-- solid-slides ";
const VALIDATION_URL = "https://slides.invalid/validation.ttl";
/** Serialisable drafts are validated through generated entities, with explicit Date revival. */
export function decodeDeck(value: string): Deck {
  const data = JSON.parse(value);
  const candidate = { ...data, created: new Date(data.created), modified: new Date(data.modified) };
  const result = parseDeck(VALIDATION_URL, buildDeck(VALIDATION_URL, candidate));
  if (!result) throw new TypeError("Invalid presentation");
  return result;
}
/** The line that holds a slide's title: its first main heading, or a smaller one it starts with. */
function titleLine(lines: readonly string[], exported: boolean): number {
  const main = lines.findIndex((line) => /^# /.test(line));
  if (main >= 0 || exported) return main;
  const first = lines.findIndex((line) => line.trim());
  return /^#{2,6} /.test(lines[first] ?? "") ? first : -1;
}
/** Conventional Markdown has no front matter. Only a line exactly --- splits slides. */
export function deckFromMarkdown(markdown: string, now = new Date()): Deck {
  const chunks = markdown.replace(/\r\n?/g, "\n").split(/^---$/m);
  const deck = newDeck("Untitled presentation", now);
  let hasDeckMetadata = false;
  deck.slides = chunks.map((chunk, index) => {
    const cleanChunk = chunk.replace(/^\n/, "").replace(/\n$/, "");
    let lines = cleanChunk.split("\n");
    let metadata: Partial<Slide> = {};
    let exported = false;
    const metaLine = lines[0];
    if (metaLine?.startsWith(META) && metaLine.endsWith(" -->")) {
      try {
        const parsed = JSON.parse(decodeURIComponent(metaLine.slice(META.length, -4)));
        if (
          parsed &&
          typeof parsed === "object" &&
          parsed.slide &&
          typeof parsed.slide === "object"
        ) {
          metadata = parsed.slide;
          if (index === 0 && parsed.deck) {
            hasDeckMetadata = true;
            const d = parsed.deck;
            Object.assign(deck, {
              name: d.name,
              description: d.description,
              theme: d.theme,
              fonts: d.fonts,
              accent: d.accent,
              transition: d.transition,
              aspectRatio: d.aspectRatio,
              created: new Date(d.created),
              modified: new Date(d.modified),
            });
          }
          lines = (index === 0 ? chunk : chunk.replace(/^\n/, "")).split("\n").slice(1);
          if (index < chunks.length - 1) lines.pop();
          exported = true;
        }
      } catch {
        /* An invalid comment remains ordinary Markdown. */
      }
    }
    const notesAt = lines.findIndex((line) => line === "???" || /^Note:(?: |$)/.test(line));
    const bodyLines = notesAt < 0 ? lines : lines.slice(0, notesAt);
    const titleAt = titleLine(bodyLines, exported);
    const title =
      titleAt < 0 ? "" : (bodyLines.splice(titleAt, 1)[0] as string).replace(/^#+ /, "");
    const noteLines =
      notesAt < 0
        ? []
        : [lines[notesAt]?.replace(/^(?:\?\?\?|Note: ?)/, "") ?? "", ...lines.slice(notesAt + 1)];
    const restore = (text: string) =>
      exported ? text.replace(/^\\(?=---$|\?\?\?$|Note:|# |\\)/gm, "") : text;
    return {
      ...newSlide(`slide-${index + 1}`),
      ...metadata,
      position: index,
      layout: metadata.layout ?? (index === 0 ? "title" : "title-and-body"),
      // A heading is one line: an exported multi-line title travels in the metadata.
      title: exported && typeof metadata.title === "string" ? metadata.title : restore(title),
      body: restore(
        bodyLines
          .join("\n")
          .replace(/^\n/, "")
          .replace(exported ? /\n$/ : /\n+$/, ""),
      ),
      notes: restore(noteLines.join("\n").replace(/^\n/, "")),
    };
  });
  if (!hasDeckMetadata) deck.name = deck.slides[0]?.title || deck.name;
  return decodeDeck(JSON.stringify(deck));
}
export function deckToMarkdown(deck: Deck): string {
  if (!deck.slides.length) throw new TypeError("Add a slide before exporting Markdown");
  const protect = (text: string) => text.replace(/^(?=---$|\?\?\?$|Note:|# |\\)/gm, "\\");
  const { slides, ...fields } = normaliseLineEndings(deck);
  return slides
    .map((slide, index) => {
      const { title = "", body = "", notes = "", ...rest } = slide;
      const multiline = title.includes("\n");
      const metadata = encodeURIComponent(
        JSON.stringify({
          slide: multiline ? { ...rest, title } : rest,
          ...(index === 0 ? { deck: fields } : {}),
        }),
      );
      const heading = protect(multiline ? title.replaceAll("\n", " ") : title);
      return `${META}${metadata} -->\n# ${heading}\n\n${protect(body)}\n\n???\n${protect(notes)}`;
    })
    .join("\n---\n");
}
