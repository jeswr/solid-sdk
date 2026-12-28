// AUTHORED-BY Claude Opus 5.6
import { validLink } from "../../../docs/lib/editor/logic";
import { escapeHtml } from "../ui/capture";

/** Drop any user name and password a saved link carried; they never go into a note. */
export function withoutCredentials(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.username && !parsed.password) return url;
    parsed.username = "";
    parsed.password = "";
    return parsed.href;
  } catch {
    return url;
  }
}

const BLOCK = /^(?:p|div|h[1-6]|ul|ol|li|blockquote)$/;

/** Marks in the order the editor writes them. */
const MARKS: readonly [tag: string, has: (element: HTMLElement) => boolean][] = [
  [
    "strong",
    (el) => /^(?:b|strong)$/.test(el.localName) || /^(?:bold|[6-9]00)$/.test(el.style.fontWeight),
  ],
  ["em", (el) => /^(?:i|em)$/.test(el.localName) || el.style.fontStyle === "italic"],
  ["u", (el) => el.localName === "u" || /underline/.test(decoration(el))],
  ["s", (el) => /^(?:s|strike|del)$/.test(el.localName) || /line-through/.test(decoration(el))],
];
const decoration = ({ style }: HTMLElement) =>
  `${style.textDecoration} ${style.textDecorationLine}`;

/** Words with their formatting; nothing else of the element is carried over. */
function inlineHtml(node: Node, marks: ReadonlySet<string>): string {
  if (node.nodeType === 3) {
    const text = node.textContent as string;
    const tags = MARKS.map(([tag]) => tag).filter((tag) => marks.has(tag));
    return (
      tags.map((tag) => `<${tag}>`).join("") +
      escapeHtml(text) +
      tags
        .reverse()
        .map((tag) => `</${tag}>`)
        .join("")
    );
  }
  if (node.nodeType !== 1) return "";
  const element = node as HTMLElement;
  if (element.localName === "br") return "<br>";
  const link =
    element.localName === "a"
      ? validLink(withoutCredentials(String(element.getAttribute("href"))))
      : null;
  const own = new Set(marks);
  // A link is underlined as it is.
  for (const [tag, has] of MARKS) if (has(element) && !(link && tag === "u")) own.add(tag);
  const inner = [...element.childNodes].map((child) => inlineHtml(child, own)).join("");
  return link && inner ? `<a href="${escapeHtml(link)}">${inner}</a>` : inner;
}

const isBlock = (node: Node) => node.nodeType === 1 && BLOCK.test((node as Element).localName);

function blocksHtml(parent: Element): string {
  let html = "";
  let line = "";
  const end = () => {
    if (line.trim()) html += `<p>${line}</p>`;
    line = "";
  };
  for (const node of parent.childNodes) {
    if (!isBlock(node)) {
      line += inlineHtml(node, new Set());
      continue;
    }
    end();
    const element = node as Element;
    const { localName } = element;
    if (localName === "ul" || localName === "ol") {
      const items = [...element.children]
        .map((item) => blocksHtml(item))
        // An item starts with a paragraph, whatever is nested in it.
        .map((item) => `<li>${item.startsWith("<p>") ? item : `<p></p>${item}`}</li>`)
        .join("");
      if (items) html += `<${localName}>${items}</${localName}>`;
    } else if (/^h[1-6]$/.test(localName)) {
      const heading = Math.min(3, Number(localName[1]));
      html += `<h${heading}>${inlineHtml(element, new Set())}</h${heading}>`;
    } else if ([...element.childNodes].some(isBlock)) html += blocksHtml(element);
    else html += `<p>${inlineHtml(element, new Set()).replace(/<br>$/, "")}</p>`;
  }
  end();
  return html;
}

const letters = (text: string) => text.replace(/[\s\p{Cf}]+/gu, "");

/** The parsed page, when it says exactly what the plain text says. Parsing runs and loads nothing. */
function sameWords(html: string | undefined, text: string): HTMLElement | undefined {
  if (!html || typeof window === "undefined") return undefined;
  const { body } = new window.DOMParser().parseFromString(html, "text/html");
  return letters(body.textContent as string) === letters(text) ? body : undefined;
}

/**
 * A Keep note's formatted text as the note body Notes keeps: headings, lists, links, bold, italic,
 * underline and strikethrough. Undefined when it has no formatting, or doesn't say the same as the
 * note's plain text; the plain text is then imported as before.
 */
export function keepRichHtml(html: string | undefined, text: string): string | undefined {
  const body = sameWords(html, text);
  const result = body && blocksHtml(body);
  return result && /<(?:strong|em|u|s|a|h\d|ul|ol)\b/.test(result) ? result : undefined;
}

/** The same for one checklist item, which is a single line. */
export function keepRichItem(html: string | undefined, text: string): string | undefined {
  const body = sameWords(html, text);
  const result = body && inlineHtml(body, new Set());
  return result && /<(?:strong|em|u|s|a)\b/.test(result) ? result : undefined;
}
