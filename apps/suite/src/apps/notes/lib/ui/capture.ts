// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { type ChecklistItem, captureLines } from "../capture";
import { countsUp } from "./capture-text";
import { levelRows } from "./task-tree";

export const NOTE_TITLE_LIMIT = 200;

/** Fit the document's UTF-16 title limit without splitting a visible character. */
export function captureTitle(line: string, limit = NOTE_TITLE_LIMIT): string {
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

/** A title that needs shortening stays in full in its own paragraph, including list markers. */
export function fitNoteTitle(title: string, body: string) {
  const short = captureTitle(title);
  return { title: short, body: short === title ? body : `<p>${escapeHtml(title)}</p>${body}` };
}

/**
 * What was typed as a title and lines of text. Without a title, a first line that can be one
 * becomes the title and leaves the text, so nothing is said twice. A line that is too long, or
 * that starts a list, stays in the text.
 */
function titleAndLines<T extends string | ChecklistItem>(title: string, lines: T[]) {
  const given = title.trim();
  if (given) return { title: given, lines };
  const first = typeof lines[0] === "string" && lines[0].trim();
  if (!first || captureTitle(first) !== first || !linesHtml([first]).startsWith("<p>"))
    return { title: "", lines };
  return { title: first, lines: lines.slice(1) };
}

/** Instructions between checklist sections must still be between them when reopened. */
function orderedHtml(lines: readonly (string | ChecklistItem)[]) {
  const prose: string[] = [];
  const tasks: ChecklistItem[] = [];
  let html = "";
  for (const line of lines) {
    if (typeof line === "string") {
      if (tasks.length) html += taskListHtml(tasks.splice(0));
      prose.push(line);
    } else {
      if (prose.length) html += linesHtml(prose.splice(0));
      tasks.push(line);
    }
  }
  return html + linesHtml(prose) + taskListHtml(tasks);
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
  // Ticked items of a list that became text can still be set in under others.
  const lines =
    items ?? (text.trim() ? captureLines(text.replace(/^[ \t]+(?=(?:- )?\[[ x]\] )/gm, "")) : []);
  const note = titleAndLines(
    title,
    lines.filter((line) => (typeof line === "string" ? line : line.text).trim()),
  );
  return fitNoteTitle(note.title, orderedHtml(note.lines) + pictures);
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
    return fitNoteTitle(
      note.title,
      note.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("") + imagesHtml(images),
    );
  }
}
