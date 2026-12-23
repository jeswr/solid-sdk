// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { type ChecklistItem, parseQuickCapture } from "../capture";
import { levelRows } from "./task-tree";

/** Fit the document's UTF-16 title limit without splitting a visible character. */
export function captureTitle(line: string): string {
  if (line.length <= 200) return line;
  let prefix = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
    line,
  )) {
    if (prefix.length + segment.length > 199) break;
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
export function taskListHtml(items: readonly ChecklistItem[]): string {
  if (!items.length) return "";
  const nested = buildTree(levelRows(items.map((item) => ({ item, depth: item.indent ?? 0 }))));
  return treeHtml(nested);
}
interface ItemNode {
  item: ChecklistItem;
  children: ItemNode[];
}
function buildTree(rows: readonly { item: ChecklistItem; depth: number }[]): ItemNode[] {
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
  return `<ul data-type="taskList">${nodes.map(({ item, children }) => `<li data-type="taskItem" data-checked="${item.checked}"><label><input type="checkbox"${item.checked ? ' checked="checked"' : ""}><span></span></label><div><p>${escapeHtml(item.text)}</p>${treeHtml(children)}</div></li>`).join("")}</ul>`;
}
export interface CaptureImage {
  src: string;
  alt: string;
}

const ITEM = /^\s*(?:([-*•])|(\d{1,4})[.)]) (.*\S.*)$/;

/**
 * Plain lines as paragraphs; runs of `- ` lines, or of numbered lines counting from 1, become the
 * lists they look like. "1984. A novel" on its own stays a line.
 */
function linesHtml(lines: readonly string[]): string {
  let html = "";
  let open = "";
  for (const line of lines) {
    const [, bullet, number, text = ""] = ITEM.exec(line) ?? [];
    const list = bullet ? "ul" : number && (open === "ol" || number === "1") ? "ol" : "";
    if (list !== open) html += `${open && `</${open}>`}${list && `<${list}>`}`;
    open = list;
    html += list ? `<li><p>${escapeHtml(text)}</p></li>` : `<p>${escapeHtml(line)}</p>`;
  }
  return html + (open && `</${open}>`);
}

const imagesHtml = (images: readonly CaptureImage[]) =>
  images.map(({ src, alt }) => `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`).join("");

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
  const parsed = parseQuickCapture(title.trim() ? `${title}\n${text}` : text);
  // The list marker of a first line is not part of a name.
  const derived = title.trim()
    ? parsed.title
    : captureTitle(parsed.title.replace(/^\s*(?:[-*•]|1[.)]) (?=.*\S)/, ""));
  return {
    title: derived,
    body:
      linesHtml(
        (!title.trim() && parsed.title ? `${parsed.title}\n${parsed.body}` : parsed.body)
          .split("\n")
          .filter(Boolean),
      ) +
      taskListHtml(parsed.items) +
      pictures,
  };
}
