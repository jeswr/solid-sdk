// AUTHORED-BY Claude Opus 5.6
/**
 * Small edits to a stored note by the words the assistant sees. Only the characters concerned
 * change in the source, so pictures, formatting and anything unknown around them stay. After
 * each edit the text is read again; if it is not exactly what was asked for, nothing is saved.
 */
import { EverydayToolError } from "./error.js";
import { quoted } from "./result.js";
import {
  escapeHtml,
  fold,
  htmlLines,
  htmlToText,
  type TextLine,
  textToNoteHtml,
  visible,
  walkHtml,
} from "./text.js";

const cannot = () =>
  new EverydayToolError(
    "That part of the note is laid out in a way that can't be changed safely here, so nothing was saved. Ask the person to edit it in the Notes app, or add to the end with append.",
  );

/** Refuse unless the edit reads back as exactly these lines. */
function checked(html: string, lines: readonly string[]): string {
  const expected = lines.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (htmlToText(html) !== expected.join("\n")) throw cannot();
  return html;
}
function read(html: string): TextLine[] {
  const lines = htmlLines(html);
  if (lines.map((line) => line.text).join("\n") !== htmlToText(html)) throw cannot();
  return lines;
}

interface Element {
  name: string;
  start: number;
  /** After the opening tag, and before the closing one. */
  inner: number;
  outer: number;
  end: number;
  depth: number;
}
const VOID = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);
/** Every element of well-formed source; undefined when tags do not match up. */
function elements(html: string): Element[] | undefined {
  const open: Element[] = [];
  const found: Element[] = [];
  let sound = true;
  walkHtml(html, {
    text() {},
    tag(name, closing, start, end) {
      if (VOID.has(name)) return;
      if (!closing) {
        const element = { name, start, inner: end, outer: -1, end: -1, depth: open.length };
        open.push(element);
        found.push(element);
        return;
      }
      const last = open.pop();
      if (last?.name !== name) sound = false;
      else Object.assign(last, { outer: start, end });
    },
  });
  return sound && !open.length ? found : undefined;
}

const HOLDS_MORE = /<(?:img|picture|video|audio|table|hr|iframe|object|embed|svg|canvas|input)\b/i;
const REMOVABLE = /^(?:p|h[1-6]|li|ul|ol|blockquote|pre|div)$/;

/** Take out what an edit left empty around `at`: a paragraph, a list item, a list of none. */
function removeEmpty(html: string, at: number): string {
  const around = elements(html)?.filter((element) => element.inner <= at && at <= element.outer);
  if (!around) throw cannot();
  const empty = around.find((element) => {
    const inside = html.slice(element.inner, element.outer);
    // The tick box is part of the item it belongs to.
    const more = inside.replace(/<input\b[^>]*type="?checkbox[^>]*>/gi, "");
    return REMOVABLE.test(element.name) && !htmlToText(inside) && !HOLDS_MORE.test(more);
  });
  if (empty) return html.slice(0, empty.start) + html.slice(empty.end);
  // One of several lines in a paragraph: its line break goes with it.
  const before = html.slice(0, at);
  const cut = before.replace(/<br\s*\/?>$/i, "");
  return cut + (cut === before ? html.slice(at).replace(/^<br\s*\/?>/i, "") : html.slice(at));
}

const MARKER = /^- (?:\[([ xX])\] )?/;
const bare = (line: TextLine) => line.text.slice(line.marker);

/** Replace words that occur exactly once; an empty replacement removes them, or the whole line. */
export function replaceText(html: string, find: string, replacement: string): string {
  let wanted = visible(find)
    .replace(/[ \t]+/g, " ")
    .trim();
  let next = visible(replacement)
    .replace(/[ \t]+/g, " ")
    .trim();
  if (wanted.includes("\n") || next.includes("\n"))
    throw new EverydayToolError(
      "find and replace work on one line at a time. Use a separate call for each line, or append to add lines at the end.",
    );
  const lines = read(html);
  // Copied with its bullet or tick box, which the source does not hold as text.
  const mark = MARKER.exec(wanted);
  if (mark && !lines.some((line) => bare(line).includes(wanted))) {
    wanted = wanted.slice(mark[0].length);
    const other = MARKER.exec(next);
    next = other ? next.slice(other[0].length) : next;
    if (other?.[1] && mark[1] && (other[1] === " ") !== (mark[1] === " "))
      throw new EverydayToolError("To tick or untick an item, use tick or untick.");
  }
  if (!wanted) throw new EverydayToolError("find is empty. Give the words to change.");
  const whole = lines.filter((line) => bare(line) === wanted);
  const places = (whole.length === 1 ? whole : lines).flatMap((line) => {
    const found: { line: TextLine; at: number }[] = [];
    for (let at = line.marker; ; at++) {
      at = line.text.indexOf(wanted, at);
      if (at < 0) return found;
      found.push({ line, at });
    }
  });
  const [place] = places;
  if (!place)
    throw new EverydayToolError(
      `The note does not contain ${quoted(wanted)}. Read it with notes_read and copy the words exactly.`,
    );
  if (places.length > 1)
    throw new EverydayToolError(
      `${quoted(wanted)} is in the note ${places.length} times. Include more of the words around the one meant.`,
    );
  const { line, at } = place;
  const end = at + wanted.length;
  const start = line.from[at] as number;
  let out = html.slice(0, start) + escapeHtml(next);
  const here = out.length;
  let done = start;
  for (let unit = at; unit < end; unit++) {
    const [from, to] = [line.from[unit] as number, line.to[unit] as number];
    if (to <= done) continue;
    // Between two characters there may be tags, which stay, or spaces that were never shown.
    if (unit > at) out += html.slice(done, from).replace(/^[^<]*$/, "");
    done = to;
  }
  out += html.slice(done);
  const text = line.text.slice(0, at) + next + line.text.slice(end);
  const left = text.slice(line.marker).trim();
  if (!left) out = removeEmpty(out, here);
  return checked(
    out,
    lines.map((each) => (each === line ? (left ? text : "") : each.text)),
  );
}

/** Tick or untick one item of a checklist, by its text. */
export function tickItem(html: string, item: string, on: boolean): string {
  const lines = read(html);
  const items = lines.filter((line) => line.marker === 6);
  const wanted = fold(item.replace(/^\s*- /, "").replace(/^\[[ xX]\] /, ""));
  const exact = items.filter((line) => fold(bare(line)) === wanted);
  const found =
    exact.length || !wanted ? exact : items.filter((line) => fold(bare(line)).includes(wanted));
  const [line] = found;
  if (!line)
    throw new EverydayToolError(
      items.length
        ? `There is no checklist item ${quoted(item)} in this note. Read it with notes_read and copy the item.`
        : "This note has no checklist, so there is nothing to tick.",
    );
  if (found.length > 1)
    throw new EverydayToolError(
      `${found.length} checklist items fit ${quoted(item)}: ${found
        .map((each) => quoted(bare(each)))
        .slice(0, 5)
        .join(", ")}. Give the whole text of the one meant.`,
    );
  const boxed = `- [${on ? "x" : " "}] `;
  if (line.text.startsWith(boxed)) return html;
  const text = line.from[line.marker] as number;
  const head = html
    .slice(line.item, text)
    .replace(/^(<li\b[^>]*?\sdata-checked=)(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${on}"`)
    .replace(/<input\b[^>]*>/i, (box) => {
      const plain = box.replace(/\s+checked(?:=(?:"[^"]*"|'[^']*'|[^\s/>]+))?/i, "");
      return on ? plain.replace(/\s*(\/?)>$/, ' checked="checked"$1>') : plain;
    });
  const marked = /^<li\b[^>]*data-checked=/i.test(head)
    ? head
    : head.replace(/^<li\b/i, `<li data-checked="${on}"`);
  return checked(
    html.slice(0, line.item) + marked + html.slice(text),
    lines.map((each) => (each === line ? boxed + bare(line) : each.text)),
  );
}

const TASKS = /^<ul data-type="taskList">([\s\S]*)<\/ul>$/;

/** Add text at the end; items join the list the note ends with. */
export function appendText(html: string, text: string): string {
  const added = textToNoteHtml(text);
  if (!added) throw new EverydayToolError("append is empty. Give the text to add.");
  const lines = [...read(html).map((line) => line.text), ...htmlToText(added).split("\n")];
  // Editors keep an empty paragraph after a list, to type in.
  const body = html.replace(/(?:\s*<p>(?:<br\s*\/?>)?<\/p>)+\s*$/i, "");
  const last = elements(body)
    ?.filter((element) => element.depth === 0)
    .at(-1);
  const own = last && last.end === body.trimEnd().length ? last : undefined;
  if (own && /^[uo]l$/.test(own.name)) {
    const tasks = /data-type="?tasklist/i.test(body.slice(own.start, own.inner));
    const bullets = visible(text)
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => /^\s*(?:[-*•]|\d+[.)])\s+(\S.*)$/.exec(line)?.[1]);
    const items = tasks
      ? TASKS.exec(added)?.[1]
      : bullets.every((item) => item && !/^\[[ xX]\]/.test(item))
        ? bullets.map((item) => `<li><p>${escapeHtml((item as string).trim())}</p></li>`).join("")
        : undefined;
    if (items !== undefined && !items.includes("</ul><"))
      return checked(
        body.slice(0, own.outer) + items + body.slice(own.outer),
        tasks
          ? lines
          : [
              ...read(html).map((line) => line.text),
              ...bullets.map((item) => `- ${(item as string).trim()}`),
            ],
      );
  }
  return checked(html + added, lines);
}
