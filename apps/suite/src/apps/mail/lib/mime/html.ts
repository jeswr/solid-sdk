// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import sanitizeHtml from "sanitize-html";
import { LAYOUT_ATTRIBUTES, safeLayout, safeStyle } from "./style";

function contentIdFromUrl(value: string): string | undefined {
  if (!/^cid:/i.test(value)) return undefined;
  try {
    // RFC 2392 URLs percent-encode addr-spec characters. Decode exactly once.
    return decodeURIComponent(value.slice(4)) || undefined;
  } catch {
    return undefined;
  }
}

/** An image on the web, as an address that is only ever requested over https and without a login. */
export function webImageUrl(value: string): string | undefined {
  if (!/^\s*https:\/\//i.test(value)) return undefined;
  try {
    const url = new URL(value.trim());
    return url.username || url.password ? undefined : url.href;
  } catch {
    return undefined;
  }
}

/** The full address of a link that leaves the message; anything else would open a page of ours. */
function linkTarget(value: string | undefined): string | undefined {
  try {
    const url = new URL((value ?? "").trim());
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** What the checks decide is always written here, never taken from the message. */
const DECIDED = new Set([
  "style",
  "data-quoted",
  "data-inline-cid",
  "data-web-image",
  ...LAYOUT_ATTRIBUTES,
]);
const QUOTE_CLASSES = new Set(["gmail_quote", "yahoo_quoted", "protonmail_quote"]);
/**
 * How mail programs mark the history under a reply: `own` for an element that holds it, `rest` for
 * one that starts it, with the history in what follows.
 */
function quoteMark(tag: string, attributes: Record<string, string>): "own" | "rest" | undefined {
  if (tag !== "div" && tag !== "blockquote") return undefined;
  const classes = (attributes.class ?? "").split(/\s+/);
  if (classes.includes("moz-cite-prefix") || /^(?:x_)*divRplyFwdMsg$/.test(attributes.id ?? ""))
    return "rest";
  const cited = tag === "blockquote" && attributes.type?.toLowerCase() === "cite";
  return cited || classes.some((name) => QUOTE_CLASSES.has(name)) ? "own" : undefined;
}

/**
 * Keep reading markup, a few checked styles and user-activated links only. No script, forms,
 * embedded documents, SVG, or load-bearing resource attributes survive. Where an image was is
 * inert metadata: `data-inline-cid` names one of the message's own files, `data-web-image` the
 * place of its address in `webImages`. The markup itself never holds an address to load.
 */
export function readMessageHtml(html: string): { html: string; webImages: string[] } {
  const webImages: string[] = [];
  const safe = sanitizeHtml(html, {
    allowedTags: [
      "a",
      "p",
      "div",
      "span",
      "br",
      "hr",
      "blockquote",
      "pre",
      "code",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "s",
      "sub",
      "sup",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "ul",
      "ol",
      "li",
      "dl",
      "dt",
      "dd",
      "table",
      "caption",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
      "img",
    ],
    allowedAttributes: {
      "*": ["style"],
      a: ["href", "title"],
      img: ["alt", "title", "width", "height", "data-inline-cid", "data-web-image"],
      div: ["align", "data-quoted"],
      blockquote: ["data-quoted"],
      p: ["align"],
      table: LAYOUT_ATTRIBUTES,
      tr: ["align", "valign", "bgcolor"],
      th: ["colspan", "rowspan", "scope", ...LAYOUT_ATTRIBUTES],
      td: ["colspan", "rowspan", ...LAYOUT_ATTRIBUTES],
    },
    allowedSchemes: ["https", "http", "mailto"],
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    nonTextTags: [
      "script",
      "style",
      "textarea",
      "option",
      "iframe",
      "object",
      "svg",
      "math",
      "template",
    ],
    transformTags: {
      "*": (tagName, attributes) => {
        const style = safeStyle(attributes.style);
        const quoted = quoteMark(tagName, attributes);
        const cid = tagName === "img" ? contentIdFromUrl(attributes.src ?? "") : undefined;
        const web = tagName === "img" ? webImageUrl(attributes.src ?? "") : undefined;
        const target = tagName === "a" ? linkTarget(attributes.href) : undefined;
        const attribs: Record<string, string> = {
          ...Object.fromEntries(Object.entries(attributes).filter(([name]) => !DECIDED.has(name))),
          ...(tagName === "img"
            ? { alt: attributes.alt ?? "", title: attributes.title ?? "" }
            : undefined),
          // Pointing at a link shows where it goes, never what the sender wrote about it.
          ...(tagName === "a" ? { href: target ?? "", title: target ?? "" } : undefined),
          ...safeLayout(attributes),
          ...(style ? { style } : undefined),
          ...(quoted ? { "data-quoted": quoted } : undefined),
          ...(cid ? { "data-inline-cid": cid } : undefined),
          ...(web ? { "data-web-image": String(webImages.push(web) - 1) } : undefined),
        };
        if (tagName === "a" && !target) {
          delete attribs.href;
          delete attribs.title;
        }
        return { tagName, attribs };
      },
    },
  });
  return { html: safe, webImages };
}

export const sanitizeMessageHtml = (html: string): string => readMessageHtml(html).html;
