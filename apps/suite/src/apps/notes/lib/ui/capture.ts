// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { type ChecklistItem, parseQuickCapture } from "../capture";
import { countsUp } from "./capture-text";
import { levelRows } from "./task-tree";

/** Fit the document's UTF-16 title limit without splitting a visible character. */
export function captureTitle(line: string, limit = 200): string {
  if (line.length <= limit) return line;
  let prefix = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
    line,
  )) {
    if (prefix.length + segment.length > limit - 1) break;
    prefix += segment;
  }
  const boundaries = [...prefix.matchAll(/\s+/gu)];
  const boundary = boundaries.at(-1)?.index;
  if (boundary !== undefined && boundary > 0 && boundary >= prefix.length - 40)
    prefix = prefix.slice(0, boundary);
  return `${prefix.trimEnd()}…`;
}

export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string,
  );
}
/** An item whose words come with inline formatting has them ready as safe HTML. */
type ListItem = ChecklistItem & { readonly html?: string | undefined };
export function taskListHtml(items: readonly ListItem[]): string {
  if (!items.length) return "";
  const nested = buildTree(levelRows(items.map((item) => ({ item, depth: item.indent ?? 0 }))));
  return treeHtml(nested);
}
interface ItemNode {
  item: ListItem;
  children: ItemNode[];
}
function buildTree(rows: readonly { item: ListItem; depth: number }[]): ItemNode[] {
  const root: ItemNode[] = [];
  const levels = [root];
  for (const { item, depth } of rows) {
    const node: ItemNode = { item, children: [] };
    (levels[depth] as ItemNode[]).push(node);
    levels[depth + 1] = node.children;
  }
  return root;
}
function treeHtml(nodes: readonly ItemNode[]): string {
  if (!nodes.length) return "";
  return `<ul data-type="taskList">${nodes.map(({ item, children }) => `<li data-type="taskItem" data-checked="${item.checked}"><label><input type="checkbox"${item.checked ? ' checked="checked"' : ""}><span></span></label><div><p>${item.html ?? escapeHtml(item.text)}</p>${treeHtml(children)}</div></li>`).join("")}</ul>`;
}
export interface CaptureImage {
  src: string;
  alt: string;
  /** Set while only this device has the picture (`offline/pictures.ts`). */
  picture?: string | undefined;
  /** It is a recording, and `alt` says its name and length (`recordings.ts`). */
  voice?: true | undefined;
}

const ITEM = /^\s*(?:([-*•])|(\d{1,4})[.)]) (.*\S.*)$/;

/**
 * Plain lines as paragraphs; runs of `- ` lines, or of numbered lines counting up from 1, become
 * the lists they look like. "1984. A novel" on its own stays a line.
 */
function linesHtml(lines: readonly string[]): string {
  let html = "";
  let open = "";
  let count = 0;
  for (const line of lines) {
    const [, bullet, number, text = ""] = ITEM.exec(line) ?? [];
    count = countsUp(Number(number ?? 0), count) ? Number(number) : 0;
    const list = bullet ? "ul" : count ? "ol" : "";
    if (list !== open) html += `${open && `</${open}>`}${list && `<${list}>`}`;
    open = list;
    html += list ? `<li><p>${escapeHtml(text)}</p></li>` : `<p>${escapeHtml(line)}</p>`;
  }
  return html + (open && `</${open}>`);
}

export const imagesHtml = (images: readonly CaptureImage[]) =>
  images.map(({ src, alt }) => `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`).join("");

/**
 * What was typed as a title and lines of text. Without a title, a first line that can be one
 * becomes the title and leaves the text, so nothing is said twice. A line that is too long, or
 * that starts a list, stays in the text.
 */
function titleAndLines(title: string, lines: string[]): { title: string; lines: string[] } {
  const given = title.trim();
  if (given) {
    const short = captureTitle(given);
    return { title: short, lines: short === given ? lines : [given, ...lines] };
  }
  const first = lines[0]?.trim();
  if (!first || captureTitle(first) !== first || !linesHtml([first]).startsWith("<p>"))
    return { title: "", lines };
  return { title: first, lines: lines.slice(1) };
}

/** Undefined when there is nothing to keep. Throws on checkbox markers it can't read. */
export function captureToNote(
  title: string,
  text: string,
  items?: readonly ChecklistItem[],
  images: readonly CaptureImage[] = [],
) {
  const pictures = imagesHtml(images);
  const listed = items?.some((item) => item.text.trim());
  if (!title.trim() && !(items ? listed : text.trim()))
    return pictures ? { title: "", body: pictures } : undefined;
  if (items)
    return {
      title: title.trim(),
      body: taskListHtml(items.filter((item) => item.text.trim())) + pictures,
    };
  // Ticked items of a list that became text can still be set in under others.
  const flat = text.replace(/^[ \t]+(?=(?:- )?\[[ x]\] )/gm, "");
  // Under a title of its own the first line is text like any other.
  const parsed = flat.trim()
    ? parseQuickCapture(title.trim() ? `\n${flat}` : flat)
    : { title: "", body: "", items: [] };
  const typed = `${parsed.title}\n${parsed.body}`.split("\n").filter((line) => line.trim());
  const note = titleAndLines(title, typed);
  return { title: note.title, body: linesHtml(note.lines) + taskListHtml(parsed.items) + pictures };
}

/** The same, for text that can no longer be corrected: what can't be read stays as typed. */
export function recoveredNote(
  title: string,
  text: string,
  items?: readonly ChecklistItem[],
  images: readonly CaptureImage[] = [],
) {
  try {
    return captureToNote(title, text, items, images);
  } catch {
    const note = titleAndLines(
      title,
      text.split(/\r?\n|\r/).filter((line) => line.trim()),
    );
    return {
      title: note.title,
      body: note.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("") + imagesHtml(images),
    };
  }
}
