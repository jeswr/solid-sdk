// AUTHORED-BY Claude Opus 5.6
/** Markdown as safe HTML for a preview: words and structure only. */
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

const KEPT = [
  ...["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "blockquote", "pre", "code"],
  ...["ul", "ol", "li", "strong", "em", "del", "a", "span"],
  ...["table", "thead", "tbody", "tr", "th", "td"],
];

export function markdownHtml(source: string): string {
  const html = marked.parse(source, { async: false, gfm: true });
  return sanitizeHtml(html, {
    allowedTags: KEPT,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      ol: ["start"],
      span: ["class"],
      th: ["align"],
      td: ["align"],
    },
    allowedClasses: { span: ["drv-md-box", "drv-md-done", "drv-md-image"] },
    allowedSchemes: ["http", "https", "mailto"],
    // A relative link would open a page of this site, not the file it names.
    allowProtocolRelative: false,
    transformTags: {
      a: (_tag, { href, title }) => ({
        tagName: "a",
        attribs: {
          ...(href && /^(?:https?|mailto):/i.test(href) ? { href } : {}),
          ...(title ? { title } : {}),
          target: "_blank",
          rel: "noopener noreferrer",
        },
      }),
      // Loading a picture would tell its site that the file was opened. Its description stays.
      img: (_tag, { alt }) => ({
        tagName: "span",
        attribs: { class: "drv-md-image" },
        text: alt || "Picture",
      }),
      input: (_tag, attribs) => ({
        tagName: "span",
        attribs: { class: "checked" in attribs ? "drv-md-box drv-md-done" : "drv-md-box" },
        text: "checked" in attribs ? "☑" : "☐",
      }),
    },
  }).trim();
}
