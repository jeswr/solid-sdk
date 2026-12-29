// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex
import sanitizeHtml from "sanitize-html";
import { normaliseDestination, normaliseImageDestination } from "../editor/destination";
import { sanitiseStyles } from "../editor/styles";
import { reportSkipped, type SkippedItem } from "./skipped";

/** What one `<figure>` holds, recorded while it streams through the sanitiser. */
interface FigureShape {
  images: number;
  captions: number;
  /** Any other element, text outside the caption, or an image in the wrong place. */
  other: boolean;
}
type FigureRole = "figure" | "link" | "caption" | "inside";
interface OpenTag {
  figure?: FigureShape | undefined;
  role?: FigureRole | undefined;
}

/**
 * Tracks figure structure so a figure is kept only in the editor's own shape: exactly one
 * image (optionally wrapped in a link) and at most one figcaption. The editor's figure
 * parse rule turns any figure holding an image into one image node, so any other figure
 * (two images, a table, a paragraph) is unwrapped with its children kept (review M7).
 */
function figureShapes() {
  const open: OpenTag[] = [];
  let closed: FigureShape | undefined;
  return {
    onOpenTag(name: string) {
      const parent = open.at(-1);
      const figure = parent?.figure;
      if (name === "figure") {
        if (figure) figure.other = true;
        open.push({ figure: { images: 0, captions: 0, other: false }, role: "figure" });
        return;
      }
      let role: FigureRole | undefined;
      if (figure) {
        const at = parent?.role;
        if (name === "img") {
          ++figure.images;
          if (at !== "figure" && at !== "link") figure.other = true;
        } else if (at === "figure" && name === "a") role = "link";
        else if (at === "figure" && name === "figcaption") {
          ++figure.captions;
          role = "caption";
        } else if (at === "caption" || at === "inside") role = "inside";
        else figure.other = true;
      }
      open.push({ figure, role: role ?? (figure ? "inside" : undefined) });
    },
    onCloseTag() {
      // htmlparser2 balances its open and close events, implied closes included.
      const top = open.pop();
      if (top?.role === "figure") closed = top.figure;
    },
    text(text: string) {
      const top = open.at(-1);
      if (top?.figure && (top.role === "figure" || top.role === "link") && text.trim())
        top.figure.other = true;
      return text;
    },
    /** Called right after onCloseTag for the same figure. */
    keep() {
      const shape = closed;
      closed = undefined;
      return !!shape && shape.images === 1 && shape.captions <= 1 && !shape.other;
    },
  };
}

/** Only supported HTML and allowlisted document styles, without active content. */
export function sanitiseImport(html: string, skipped: SkippedItem[] = []): string {
  const figures = figureShapes();
  const allowedTags = [
    "p",
    "span",
    "h1",
    "h2",
    "h3",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "strike",
    "ins",
    "del",
    "sub",
    "sup",
    "mark",
    "code",
    "pre",
    "blockquote",
    "ul",
    "ol",
    "li",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "hr",
    "br",
    "a",
    "img",
    // The editor's own image figures: an aligned and/or captioned image (DOC-04). Any other
    // figure is unwrapped by exclusiveFilter below.
    "figure",
    "figcaption",
  ];
  const allowedAttributes: Record<string, string[]> = {
    a: ["href", "title", "data-chip", "data-chip-kind", "data-chip-label"],
    img: ["src", "alt", "width", "height"],
    th: ["colspan", "rowspan", "colwidth"],
    td: ["colspan", "rowspan", "colwidth"],
    ol: ["start", "type", "data-list-type"],
    ul: ["data-type"],
    hr: ["data-kind"],
    li: ["data-type", "data-checked"],
    // The suite's own indent marker; the editor validates its level on parse.
    ...Object.fromEntries(["p", "h1", "h2", "h3"].map((tag) => [tag, ["data-indent"]])),
  };
  return sanitizeHtml(html, {
    allowedTags,
    allowedAttributes: { ...allowedAttributes, "*": ["style"] },
    // Values have already passed the stricter shared document-style allowlist.
    parseStyleAttributes: false,
    transformTags: {
      "*": (tagName, attribs) => {
        if (
          (tagName === "ins" || tagName === "del") &&
          Object.keys(attribs).some((key) => key.startsWith("data-suggestion-"))
        ) {
          // A span with no attributes unwraps the external revision semantics,
          // retaining text without importing authorship or a strike mark.
          return { tagName: "span", attribs: {} };
        }
        if (/^h[4-6]$/.test(tagName)) tagName = "h3";
        if (!allowedTags.includes(tagName)) reportSkipped(skipped, "Unsupported HTML");
        const style = sanitiseStyles(attribs.style ?? "");
        delete attribs.style;
        // The editor restores this pair on links, including the ones in
        // imported Word notes. Strip it without reporting lost formatting.
        if (
          tagName === "a" &&
          attribs.target === "_blank" &&
          attribs.rel === "noopener noreferrer"
        ) {
          delete attribs.target;
          delete attribs.rel;
        }
        for (const key of Object.keys(attribs)) {
          if (!(allowedAttributes[tagName] ?? []).includes(key)) {
            delete attribs[key];
            reportSkipped(skipped, "Unsupported attributes");
          }
        }
        if (style) attribs.style = style;
        for (const key of ["src", "href"]) {
          const url = attribs[key];
          if (url === undefined) continue;
          const destination =
            key === "src" ? normaliseImageDestination(url) : normaliseDestination(url);
          if (!destination) {
            delete attribs[key];
            reportSkipped(skipped, "Unsafe URLs");
          } else attribs[key] = destination;
        }
        return { tagName, attribs };
      },
    },
    allowedSchemes: ["https", "http", "mailto"],
    allowedSchemesByTag: { img: ["https", "http"] },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    onOpenTag: (name) => figures.onOpenTag(name),
    onCloseTag: () => figures.onCloseTag(),
    textFilter: (text) => figures.text(text),
    exclusiveFilter: (frame) => (frame.tag === "figure" && !figures.keep() ? "excludeTag" : false),
  });
}
