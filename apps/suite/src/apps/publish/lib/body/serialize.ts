// AUTHORED-BY Claude Opus 5.6
/**
 * The editor's blocks back to Markdown. Blocks nobody touched keep their own source, byte for
 * byte, so editing one paragraph changes one paragraph of the stored text. Columns are one block:
 * a change in one of them writes the others anew too, with the same meaning.
 */
import type { JSONContent } from "@tiptap/react";
import { type OpenedBody, openBody, type SourcePiece } from "./parse";
import { isBeside, isList, plain, tidy } from "./tidy";

type Marks = NonNullable<JSONContent["marks"]>;
const DELIMITERS: Record<string, readonly [plain: string, tag: string]> = {
  bold: ["**", "strong"],
  italic: ["*", "em"],
  strike: ["~~", "s"],
};
/** Outermost first; code is always innermost, as nothing inside it is formatted. */
const ORDER = ["link", "bold", "italic", "strike"];

function escapeText(text: string): string {
  return (
    text
      .replace(/[\\`*[\]<~]/g, "\\$&")
      .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
      .replace(/&(?=#?[a-z\d]+;)/gi, "\\&")
      // Words that would turn into links by themselves.
      .replace(/\b(https?|ftp)(?=:\/\/)/gi, "$1\\")
      .replace(/\bwww(?=\.)/gi, "$&\\")
      .replace(/(?<=[\w.+-])@(?=\w)/g, "\\@")
  );
}
/** Characters that mean something only at the start of a line. */
function escapeLine(line: string): string {
  return line
    .replace(/^(?=#{1,6}(?:\s|$)|[-+](?:\s|$)|>|-{2,}\s*$|=+\s*$|-[ -]+$)/, "\\")
    .replace(/^(\d{1,9})(?=[.)](?:\s|$))/, "$1\\");
}
function codeSpan(text: string): string {
  const fence = "`".repeat(longestRun(text) + 1);
  const pad = /^`|`$|^ .* $/.test(text) ? " " : "";
  return fence + pad + text + pad + fence;
}
const longestRun = (text: string) =>
  Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
const quoted = (title: string) => ` "${title.replace(/["\\]/g, "\\$&").replace(/&/g, "&amp;")}"`;
function destination(url: string): string {
  const safe = url.replace(/&(?=#?[a-z\d]+;)/gi, "&amp;");
  return /[\s()<>\\]/.test(safe) || !safe
    ? `<${safe.replace(/[<>\\]/g, "\\$&").replace(/\n/g, "%0A")}>`
    : safe;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function inline(nodes: readonly JSONContent[], tags: boolean): string {
  let output = "";
  for (let index = 0; index < nodes.length; ) {
    const node = nodes[index] as JSONContent;
    const marks = (node.marks ?? []) as Marks;
    const type = ORDER.find((name) => marks.some((mark) => mark.type === name));
    if (!type) {
      if (node.type === "hardBreak") output += "\\\n";
      else output += marks.length ? codeSpan(node.text as string) : escapeText(node.text as string);
      index++;
      continue;
    }
    const mark = marks.find((entry) => entry.type === type) as Marks[number];
    let end = index;
    const inner: JSONContent[] = [];
    for (; end < nodes.length; end++) {
      const next = nodes[end] as JSONContent;
      if (!next.marks?.some((entry) => same(entry, mark))) break;
      inner.push({ ...next, marks: next.marks.filter((entry) => entry.type !== type) });
    }
    index = end;
    // Spaces at the edges stay outside: Markdown would show the stars instead.
    const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inline(inner, tags)) as string[];
    output += before;
    if (words) {
      const delimiter = DELIMITERS[type];
      if (!delimiter)
        // Straight after a "!", a link would become a picture.
        output = `${output.replace(/!$/, "\\!")}[${words}](${destination(mark.attrs?.href)}${mark.attrs?.title ? quoted(mark.attrs.title) : ""})`;
      else if (tags) output += `<${delimiter[1]}>${words}</${delimiter[1]}>`;
      else output += delimiter[0] + words + delimiter[0];
    }
    output += after;
  }
  return output;
}
function lines(node: JSONContent, tags: boolean): string {
  return inline(node.content ?? [], tags)
    .split("\n")
    .map((line) => escapeLine(line.trimStart()))
    .join("\n");
}
const indent = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`);
function list(node: JSONContent, tags: boolean, other: boolean): string {
  // `tidy` has given every list, item, heading and quotation its content.
  const items = node.content as JSONContent[];
  const tight = items.every((item) =>
    (item.content as JSONContent[]).every((child, index) => (index === 0 ? true : isList(child))),
  );
  let number = Number(node.attrs?.start);
  return items
    .map((item) => {
      const marker =
        node.type === "bulletList" ? (other ? "* " : "- ") : `${number++}${other ? ")" : "."} `;
      const text = blocks(item.content as JSONContent[], tags, tight ? "\n" : "\n\n");
      return `${marker}${indent(text, " ".repeat(marker.length))}`.trimEnd();
    })
    .join(tight ? "\n" : "\n\n");
}
const RULES: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };
/** The first row is the headings, and says how each column is lined up. */
function table(node: JSONContent, tags: boolean): string {
  const rows = (node.content as JSONContent[]).map((row) => row.content as JSONContent[]);
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  // Code can't have a backslash straight before a "|" in a table: the cell would end there.
  const readable = (child: JSONContent): JSONContent =>
    child.text?.includes("\\|")
      ? { ...child, marks: ((child.marks ?? []) as Marks).filter(({ type }) => type !== "code") }
      : child;
  const words = (cell: JSONContent) =>
    inline((cell.content?.[0]?.content ?? []).map(readable), tags)
      .replace(/\\\n/g, "<br>")
      .replace(/\|/g, "\\|");
  const [headings, ...others] = rows.map((cells) => line(cells.map(words)));
  const rule = line((rows[0] as JSONContent[]).map((cell) => RULES[cell.attrs?.align] ?? "---"));
  return [headings, rule, ...others].join("\n");
}
function write(node: JSONContent, tags: boolean, otherMarker = false): string {
  switch (node.type) {
    case "heading":
      return `${"#".repeat(node.attrs?.level)} ${inline(
        // A heading is one line.
        (node.content as JSONContent[]).map((child) =>
          child.type === "hardBreak" ? { type: "text", text: " " } : child,
        ),
        tags,
      )
        .replace(/(^|\s)(#+)$/, "$1\\$2")
        .trim()}`;
    case "horizontalRule":
      return "---";
    case "blockquote":
      return blocks(node.content as JSONContent[], tags)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "codeBlock": {
      const text = plain(node);
      const fence = "`".repeat(Math.max(3, longestRun(text) + 1));
      return `${fence}${String(node.attrs?.language ?? "").replace(/[`\n]/g, "")}\n${text}\n${fence}`;
    }
    case "bulletList":
    case "orderedList":
      return list(node, tags, otherMarker);
    case "table":
      return table(node, tags);
    case "columns":
      // HTML around ordinary Markdown: any other reader shows the columns one under the other.
      return `<div class="columns">\n${(node.content as JSONContent[])
        .map((column) => `<div>\n\n${blocks(column.content as JSONContent[], tags)}\n\n</div>`)
        .join("\n")}\n</div>`;
    case "picture": {
      const { src, alt, title } = node.attrs as Record<"src" | "alt" | "title", string>;
      return `![${escapeText(alt.replace(/\n+/g, " "))}](${destination(src)}${title ? quoted(title.replace(/\n+/g, " ")) : ""})`;
    }
    case "source": {
      const text = plain(node).trimEnd();
      // A list kept as source (a checklist) changes its bullets rather than join the one before.
      return otherMarker ? text.replace(/^-(?=\s)/gm, "*").replace(/^(\d+)\./gm, "$1)") : text;
    }
    default:
      return lines(node, tags);
  }
}
function blocks(nodes: readonly JSONContent[], tags: boolean, gap = "\n\n"): string {
  let marker: string | undefined;
  return nodes
    .map((node) => {
      // Two lists of a kind in a row would become one, so every other one changes its marker. A
      // list kept as source counts as well.
      const text = write(node, tags);
      const kept = marker !== undefined && ".-".includes(marker) && markerOf(text) === marker;
      const written = kept ? write(node, tags, true) : text;
      marker = isList(node) || node.type === "source" ? markerOf(written) : undefined;
      return written;
    })
    .map((text, index) => {
      if (!index) return text;
      return text && (isBeside(nodes[index]) ? "\n" : gap) + text;
    })
    .join("");
}
/** A block without the formatting of its spaces, which moves when Markdown is written. */
function visible(node: JSONContent): JSONContent[] {
  if (node.type === "text")
    return (node.text as string)
      .split(/(\s+)/)
      .filter(Boolean)
      .map((text) => ({ type: "text", text, marks: text.trim() ? (node.marks ?? []) : [] }));
  return [{ ...node, content: (node.content ?? []).flatMap(visible) }];
}
/** One block on its own: ** where Markdown reads it back the same way, HTML tags where not. */
function canonical(node: JSONContent, otherMarker: boolean): string {
  const text = write(node, false, otherMarker);
  if (node.type === "source" || same(openBody(text).content.flatMap(visible), visible(node)))
    return text;
  return write(node, true, otherMarker);
}
/** The character that tells one list from the next: its bullet, or what follows its number. */
const markerOf = (source: string) =>
  /^\s{0,3}([-*+]|\d{1,9}[.)])(?:\s|$)/.exec(source)?.[1]?.at(-1);

/** The whole body as Markdown. `opened` is what the editor started from. */
export function closeBody(content: readonly JSONContent[], opened: OpenedBody): string {
  const nodes = tidy(content);
  const keys = nodes.map((node) => JSON.stringify(node));
  const original = opened.pieces.flatMap((piece) => piece.blocks);
  if (same(keys, original)) return opened.markdown;
  // Links may lean on definitions elsewhere in the text; without them, spell each link out.
  const definitions = opened.pieces.filter((piece) => piece.kind === "definition");
  const intact = definitions.every((piece) => keys.includes(piece.blocks[0] as string));
  const used = new Set<SourcePiece>();
  const matches = (piece: SourcePiece, at: number) =>
    !used.has(piece) && piece.blocks.every((key, offset) => keys[at + offset] === key);
  let output = "";
  let previous: { piece: SourcePiece | undefined; source: string } | undefined;
  for (let at = 0; at < nodes.length; ) {
    const following = previous?.piece && opened.pieces[opened.pieces.indexOf(previous.piece) + 1];
    let piece: SourcePiece | undefined;
    if (following && matches(following, at)) piece = following;
    else if (intact || keys[at]?.startsWith('{"type":"source"'))
      piece = opened.pieces.find((candidate) => matches(candidate, at));
    if (!intact && piece?.kind !== "definition" && nodes[at]?.type !== "source") piece = undefined;
    const inPlace = piece !== undefined && piece === following;
    const marker = previous && markerOf(previous.source);
    // Away from its old neighbours, an indented block or a list could join the one before it.
    if (
      piece &&
      !inPlace &&
      previous &&
      (/^(?: {4}|\t)/.test(piece.source) || (marker && markerOf(piece.source) === marker))
    )
      piece = undefined;
    const node = nodes[at] as JSONContent;
    const source =
      piece?.source ??
      canonical(
        node,
        marker !== undefined &&
          ".-".includes(marker) &&
          (isList(node) || markerOf(plain(node)) === marker),
      );
    const apart = isBeside(node) ? "\n" : "\n\n";
    output += previous ? (inPlace ? previous.piece?.gap : apart) + source : source;
    previous = { piece, source };
    if (piece) used.add(piece);
    at += piece?.blocks.length ?? 1;
  }
  return output;
}
