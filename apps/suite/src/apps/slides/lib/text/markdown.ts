// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * Slide text as the editor holds it, and as the Markdown a deck stores.
 *
 * A deck keeps Markdown, and `renderSlideMarkdown` decides what of it a slide shows. The editor
 * works on the same blocks: paragraphs, three heading levels, lists, quotes, code, rules and
 * tables with bold, italic, strikethrough, colour, highlights, code and links. Anything else a file may hold (raw
 * HTML, an image) becomes a `verbatim` block: shown as the slide shows it, and written back
 * unchanged.
 *
 * Writing is checked: each block is parsed again and compared, and written with HTML tags for its
 * marks where Markdown's own delimiters would not survive (bold text ending in a full stop right
 * before a letter, say).
 */
import { isColour } from "@jeswr/solid-slides";
import { Marked, type Token, type Tokens } from "marked";
import { joinTable, type Span, tableGrid } from "./table";

export interface TextMark {
  type: string;
  attrs?: Record<string, unknown>;
}
export interface TextNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: TextMark[];
  content?: TextNode[];
}
/** One top-level block, the Markdown it came from, and the blank space after it. */
export interface SourceBlock {
  node: TextNode;
  raw: string;
  gap: string;
}

// The model renders with a private parser too, so extensions elsewhere can't change either.
const marked = new Marked();
/** Markdown this editor does not model; the block that holds it is kept verbatim. */
class Unsupported extends Error {}
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};
const SAFE_LINK = /^(?:https?:|mailto:)/i;
/** Whether a slide shows this address as a working link. */
export function isSlideLink(href: string): boolean {
  return SAFE_LINK.test(href);
}

const named = new Map<string, string>(Object.entries(ENTITIES));
/** What the browser shows for a named character such as `&copy;`: itself, if it knows none. */
function namedCharacter(name: string): string {
  const known = named.get(name);
  if (known !== undefined) return known;
  const page = new DOMParser().parseFromString(`&${name};`, "text/html");
  const shown = page.body.textContent as string;
  named.set(name, shown);
  return shown;
}
function decode(text: string): string {
  return text.replace(/&(#\d{1,7}|#x[\da-f]{1,6}|\w+);/gi, (_whole, name: string) => {
    if (name.startsWith("#")) {
      const code = /^#x/i.test(name)
        ? Number.parseInt(name.slice(2), 16)
        : Number.parseInt(name.slice(1), 10);
      if (code < 1 || code > 0x10ffff) throw new Unsupported();
      return String.fromCodePoint(code);
    }
    return namedCharacter(name);
  });
}
const textNode = (text: string, marks: TextMark[]): TextNode[] =>
  text ? [{ type: "text", text, ...(marks.length ? { marks } : {}) }] : [];
const TAGS: Record<string, string> = {
  strong: "bold",
  em: "italic",
  del: "strike",
  span: "textColour",
  mark: "highlight",
};

function inlineNodes(tokens: Token[], outer: TextMark[]): TextNode[] {
  const nodes: TextNode[] = [];
  /** Marks opened by an HTML tag, which are siblings rather than parents of what they cover. */
  const open: TextMark[] = [];
  for (const token of tokens) {
    const marks = [...outer, ...open];
    const inside = (mark: TextMark) =>
      nodes.push(...inlineNodes((token as Tokens.Strong).tokens, [...marks, mark]));
    switch (token.type) {
      case "text":
        nodes.push(...textNode(decode((token as Tokens.Text).text).replace(/\n/g, " "), marks));
        break;
      case "escape":
        nodes.push(...textNode((token as Tokens.Escape).text, marks));
        break;
      case "strong":
        inside({ type: "bold" });
        break;
      case "em":
        inside({ type: "italic" });
        break;
      case "del":
        inside({ type: "strike" });
        break;
      case "codespan":
        nodes.push(...textNode((token as Tokens.Codespan).text, [...marks, { type: "code" }]));
        break;
      case "br":
        nodes.push({ type: "hardBreak" });
        break;
      case "link": {
        const { href, title } = token as Tokens.Link;
        const target = decode(href);
        if (!isSlideLink(target)) throw new Unsupported();
        inside({ type: "link", attrs: { href: target, title: title ? decode(title) : null } });
        break;
      }
      case "html": {
        // Only the two exact declarations the writer produces can become editing marks.
        // Unknown tags or mismatched pairs leave the entire original block intact.
        const colour =
          /^<span style="color:(#[a-fA-F0-9]{6})">$|^<mark style="background-color:(#[a-fA-F0-9]{6})">$/.exec(
            token.raw,
          );
        if (colour) {
          const type = colour[1] ? "textColour" : "highlight";
          if (marks.some((mark) => mark.type === type)) throw new Unsupported();
          open.push({ type, attrs: { colour: colour[1] ?? colour[2] } });
          break;
        }
        const tag = /^<(\/?)(strong|em|del|br|span|mark)>$/.exec(token.raw);
        if (!tag || (!tag[1] && (tag[2] === "span" || tag[2] === "mark"))) throw new Unsupported();
        const type = TAGS[tag[2] as string];
        if (!type) nodes.push({ type: "hardBreak" });
        else if (tag[1]) {
          if (open.pop()?.type !== type) throw new Unsupported();
        } else open.push({ type });
        break;
      }
      default:
        throw new Unsupported();
    }
  }
  if (open.length) throw new Unsupported();
  return nodes;
}

function blockNode(token: Token): TextNode {
  switch (token.type) {
    case "paragraph":
    // Inside a tight list a paragraph is a "text" token.
    case "text":
      return { type: "paragraph", content: inlineNodes((token as Tokens.Paragraph).tokens, []) };
    case "heading": {
      const { depth, tokens } = token as Tokens.Heading;
      if (depth > 3) throw new Unsupported();
      return { type: "heading", attrs: { level: depth }, content: inlineNodes(tokens, []) };
    }
    case "hr":
      return { type: "horizontalRule" };
    case "code": {
      const { text, lang } = token as Tokens.Code;
      return {
        type: "codeBlock",
        attrs: { language: lang || null },
        content: textNode(text, []),
      };
    }
    case "blockquote":
      return { type: "blockquote", content: blockNodes((token as Tokens.Blockquote).tokens) };
    case "list": {
      const { ordered, start, items } = token as Tokens.List;
      return {
        type: ordered ? "orderedList" : "bulletList",
        ...(ordered ? { attrs: { start: Number(start) } } : {}),
        content: items.map((item) => {
          if (item.task) throw new Unsupported();
          const content = blockNodes(item.tokens);
          // The editor's list items start with a line of text, which may be empty.
          if (content[0]?.type !== "paragraph") content.unshift({ type: "paragraph" });
          return { type: "listItem", content };
        }),
      };
    }
    default:
      throw new Unsupported();
  }
}
/** The words of a table's cell, without what the editor has no way to hold. */
function cellWords({ text }: Tokens.TableCell): TextNode[] {
  const { body } = new DOMParser().parseFromString(marked.parseInline(text) as string, "text/html");
  for (const element of body.querySelectorAll("script,style")) element.remove();
  for (const picture of body.querySelectorAll("img")) picture.replaceWith(picture.alt);
  return textNode((body.textContent as string).trim(), []);
}
const cellNodes = ({ tokens }: Tokens.TableCell) => inlineNodes(tokens, []);
function shownCell(cell: Tokens.TableCell): TextNode[] {
  try {
    return cellNodes(cell);
  } catch {
    return cellWords(cell);
  }
}
// An ordinary Markdown table still shows all the words in reading order.
// Older editors keep a table with unfamiliar inline HTML verbatim.
const SPAN = /^<!--sld-merge:([1-9]\d*)x([1-9]\d*)-->$/;
function tableNode({ header, rows }: Tokens.Table, words = cellNodes): TextNode {
  const spans: Span[] = [];
  const grid = [header, ...rows].map((cells, y) =>
    cells.map((cell, x) => {
      const first = cell.tokens[0];
      const span = first?.type === "html" && SPAN.exec(first.raw);
      if (span) spans.push({ x, y, colspan: Number(span[1]), rowspan: Number(span[2]) });
      const value = span
        ? { ...cell, tokens: cell.tokens.slice(1), text: cell.text.slice(span[0].length) }
        : cell;
      return {
        type: y ? "tableCell" : "tableHeader",
        ...(cell.align === "center" || cell.align === "right"
          ? { attrs: { align: cell.align } }
          : {}),
        content: [{ type: "paragraph", content: words(value) }],
      };
    }),
  );
  const table = joinTable(grid, spans);
  if (table) return table;
  // Keep an ambiguous table untouched. Show the contents of every position.
  if (words === cellNodes) throw new Unsupported();
  return joinTable(grid, []) as TextNode;
}
const blockNodes = (tokens: Token[]): TextNode[] =>
  tokens.filter((token) => token.type !== "space").map(blockNode);

/**
 * Splits Markdown into its top-level blocks. `lead`, then every block's `raw` and `gap` in order,
 * spell the original text exactly.
 */
export function parseSlideMarkdown(markdown: string): { lead: string; blocks: SourceBlock[] } {
  const source = markdown.replace(/\r\n?/g, "\n");
  let lead = "";
  const blocks: SourceBlock[] = [];
  for (const token of marked.lexer(source, { gfm: true })) {
    const body = token.type === "space" ? "" : token.raw.replace(/\n+$/, "");
    const space = token.raw.slice(body.length);
    const last = blocks.at(-1);
    if (!body) {
      if (last) last.gap += space;
      else lead += space;
      continue;
    }
    let node: TextNode;
    try {
      node = token.type === "table" ? tableNode(token as Tokens.Table) : blockNode(token);
    } catch {
      // Whatever the reason, keeping the block as written loses nothing.
      node = { type: "verbatim", attrs: { source: body } };
    }
    blocks.push({ node, raw: body, gap: space });
  }
  // The parser rewrites some white space (a tab, say). Then the text is kept whole.
  if (lead + blocks.map(({ raw, gap }) => raw + gap).join("") !== source)
    return {
      lead: "",
      blocks: [{ node: { type: "verbatim", attrs: { source } }, raw: source, gap: "" }],
    };
  return { lead, blocks };
}

/**
 * The table to show for a block kept as it was written, if it is one. A cell that holds something
 * the editor can't (a picture, say) shows its words.
 */
export function shownTable(source: string): TextNode | undefined {
  const [token, ...others] = marked.lexer(source, { gfm: true });
  return token?.type === "table" && !others.length
    ? tableNode(token as Tokens.Table, shownCell)
    : undefined;
}
/** A slide's text for showing it: Markdown for the model's renderer, and the tables between. */
export function slideParts(markdown: string): (string | TextNode)[] {
  const { blocks } = parseSlideMarkdown(markdown);
  const tables = blocks.map(({ node, raw }) => (node.type === "table" ? node : shownTable(raw)));
  if (!tables.some(Boolean)) return [markdown];
  const parts: (string | TextNode)[] = [];
  blocks.forEach(({ raw, gap }, at) => {
    const last = parts.at(-1);
    const table = tables[at];
    if (table) parts.push(table);
    else if (typeof last === "string") parts[parts.length - 1] = last + raw + gap;
    else parts.push(raw + gap);
  });
  // A link may name an address that is written in another part.
  const addresses = marked
    .lexer(markdown, { gfm: true })
    .flatMap((token) => (token.type === "def" ? [token.raw.trim()] : []));
  if (!addresses.length) return parts;
  return parts.map((part) =>
    typeof part === "string" ? `${part.trimEnd()}\n\n${addresses.join("\n")}` : part,
  );
}

// --- Writing ---------------------------------------------------------------------------------

type Style = "markdown" | "html";
const MARKS = ["link", "highlight", "textColour", "bold", "italic", "strike"] as const;
const DELIMITERS: Record<string, Record<Style, [string, string]>> = {
  bold: { markdown: ["**", "**"], html: ["<strong>", "</strong>"] },
  italic: { markdown: ["*", "*"], html: ["<em>", "</em>"] },
  strike: { markdown: ["~~", "~~"], html: ["<del>", "</del>"] },
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const word = /[\p{L}\p{N}]/u;

/** Backslash-escapes only what Markdown would otherwise read as something else. */
function escapeText(text: string): string {
  return text
    .replace(/[\\`*_[~<&!]/g, (char, at: number) => {
      const before = text[at - 1] ?? "";
      const after = text[at + 1] ?? "";
      const plain =
        (char === "*" && before === " " && after === " ") ||
        (char === "_" && word.test(before) && word.test(after)) ||
        (char === "<" && after !== "" && !/[a-z/!?]/i.test(after)) ||
        (char === "&" && !/^&(?:#\w+|\w+);/.test(text.slice(at))) ||
        (char === "!" && after !== "" && after !== "[");
      return plain ? char : `\\${char}`;
    })
    .replace(/(https?|ftp):\/\//gi, "$1\\://")
    .replace(/www\./gi, (match) => `${match.slice(0, -1)}\\.`)
    .replace(/([\w.+-])@(?=[\w-]+\.)/g, "$1\\@");
}
/** Escapes a line's first characters where they would start a heading, list, quote or rule. */
const escapeLineStart = (line: string) =>
  line
    .replace(/^(#{1,6}(?=\s|$)|>|[-+*](?=\s|$)|[-=]+\s*$)/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");

function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = /^`|`$|^ .* $/.test(text) ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}
/** Consecutive nodes that share (or lack) a mark, so its delimiters are written once. */
function groups(nodes: TextNode[], type: string): { mark?: TextMark; nodes: TextNode[] }[] {
  const result: { mark?: TextMark; nodes: TextNode[] }[] = [];
  for (const node of nodes) {
    const last = result.at(-1);
    const mark = node.marks?.find((entry) => entry.type === type);
    // A line break takes on the marks around it.
    if (last && (node.type === "hardBreak" || same(last.mark, mark))) last.nodes.push(node);
    else result.push({ ...(mark ? { mark } : {}), nodes: [node] });
  }
  return result;
}
function writeInline(nodes: TextNode[], style: Style, depth = 0): string {
  const type = MARKS[depth];
  if (!type)
    return nodes
      .map((node) => {
        if (node.type === "hardBreak") return style === "html" ? "<br>" : "  \n";
        const text = node.text as string;
        return node.marks?.some((mark) => mark.type === "code") ? codeSpan(text) : escapeText(text);
      })
      .join("");
  return groups(nodes, type)
    .map((group) => {
      const inner = writeInline(group.nodes, style, depth + 1);
      if (!group.mark) return inner;
      if (type === "textColour" || type === "highlight") {
        const colour = group.mark.attrs?.colour;
        if (typeof colour !== "string" || !isColour(colour)) return inner;
        // A break at the boundary belongs between the two colours. Keep actual highlighted spaces.
        const [, words, breaks] = /^([\s\S]*?)((?: {2}\n|<br>)*)$/.exec(inner) as string[];
        return type === "textColour"
          ? `<span style="color:${colour}">${words}</span>${breaks}`
          : `<mark style="background-color:${colour}">${words}</mark>${breaks}`;
      }
      if (type === "link") {
        const { href, title } = group.mark.attrs as { href: string; title: string | null };
        const [only, ...rest] = group.nodes;
        if (
          !title &&
          !rest.length &&
          only?.text === href &&
          only.marks?.length === 1 &&
          /^https?:\/\/[^\s<>]+$/.test(href)
        )
          return `<${href}>`;
        const target = /[\s()<>\\]/.test(href)
          ? `<${href.replace(/[<>\\\n]/g, (char) => encodeURIComponent(char))}>`
          : href;
        const words = title ? ` "${title.replace(/["\\]/g, "\\$&")}"` : "";
        // The parser drops backslashes before brackets in a link's text and then reads the text
        // again, so brackets there are written as entities.
        const label = inner.includes("\\[")
          ? inner.replace(/\\\[/g, "&#91;").replace(/\]/g, "&#93;")
          : inner.replace(/\]/g, "\\]");
        return `[${label.replace(/\b(https?)\\:\/\//gi, "$1://")}](${target}${words})`;
      }
      // Delimiters must touch the text they mark: spaces and breaks move outside.
      const [, start, middle, end] = /^((?:\s|<br>)*)([\s\S]*?)((?:\s|<br>)*)$/.exec(
        inner,
      ) as string[];
      const [opening, closing] = (DELIMITERS[type] as Record<Style, [string, string]>)[style];
      return middle ? `${start}${opening}${middle}${closing}${end}` : inner;
    })
    .join("");
}

const isEmpty = (node: TextNode): boolean =>
  node.type !== "horizontalRule" &&
  node.type !== "verbatim" &&
  node.type !== "text" &&
  node.type !== "codeBlock" &&
  !node.content?.length;
/** Only what Markdown carries: the editor adds attributes of its own (a link's target, say). */
const KEPT = ["href", "title", "level", "start", "language", "source", "colour"];
function carried<T extends { attrs?: Record<string, unknown> }>({
  attrs,
  ...rest
}: T): Omit<T, "attrs"> {
  const own = KEPT.flatMap((key) => (attrs && key in attrs ? [[key, attrs[key]]] : []));
  return own.length ? { ...rest, attrs: Object.fromEntries(own) } : rest;
}
/** What Markdown can hold of some text: no empty blocks, and no space at the edge of a line. */
function tidyInline(nodes: TextNode[]): TextNode[] {
  const result: TextNode[] = [];
  const order = (mark: TextMark) => [...MARKS, "code"].indexOf(mark.type as "link");
  for (const { marks: held, ...node } of nodes) {
    if (node.type === "hardBreak") {
      result.push({ type: "hardBreak" });
      continue;
    }
    const marks = [...(held ?? [])]
      .map((mark) => carried(mark) as TextMark)
      .sort((a, b) => order(a) - order(b));
    const last = result.at(-1);
    if (last?.type === "text" && same(last.marks ?? [], marks)) last.text += node.text as string;
    else result.push(...textNode(node.text as string, marks));
  }
  const code = (node: TextNode) => node.marks?.some((mark) => mark.type === "code");
  for (;;) {
    const trimmed = result.flatMap((node, at): TextNode[] => {
      if (node.type === "hardBreak") return at === 0 || at === result.length - 1 ? [] : [node];
      if (code(node)) return [node];
      let text = node.text as string;
      if (result[at - 1]?.type !== "text") text = text.replace(/^[ \t\n]+/, "");
      if (result[at + 1]?.type !== "text") text = text.replace(/[ \t\n]+$/, "");
      return textNode(text, node.marks ?? []);
    });
    if (same(trimmed, result)) return result;
    result.splice(0, result.length, ...trimmed);
  }
}
/** A column takes its alignment from the first cell that sets one. */
function tableColumns(grid: ReturnType<typeof tableGrid>) {
  const width = Math.max(...grid.map((cells) => cells.length));
  return Array.from({ length: width }, (_, x) => {
    const side = grid
      .map((cells) => {
        const slot = cells[x];
        return slot && !slot.dx && slot.cell.attrs?.align;
      })
      .find(Boolean);
    return side === "center" || side === "right" ? side : undefined;
  });
}
/** The first row holds headings, every row spans the same width, and a cell
 * contains lines of text. Leave extra positions empty in a ragged paste. */
function tidyTable(rows: readonly TextNode[]): TextNode {
  const grid = tableGrid(rows);
  const columns = tableColumns(grid);
  const regular = grid.every((row) => row.length === columns.length);
  return {
    type: "table",
    content: grid.map((cells, y) => ({
      type: "tableRow",
      content: columns.flatMap((align, x) => {
        const slot = cells[x];
        const covered = slot && (slot.dx || slot.dy);
        if (regular && covered) return [];
        const lines = covered ? [] : (slot?.cell.content ?? []);
        const text = lines.flatMap((line, at): TextNode[] => [
          ...(at ? [{ type: "hardBreak" }] : []),
          ...(line.content ?? []),
        ]);
        const attrs: TextNode["attrs"] = align ? { align } : {};
        if (slot && regular && (slot.colspan > 1 || slot.rowspan > 1)) {
          attrs.colspan = slot.colspan;
          attrs.rowspan = slot.rowspan;
        }
        return [
          {
            type: y ? "tableCell" : "tableHeader",
            ...(Object.keys(attrs).length ? { attrs } : {}),
            content: [{ type: "paragraph", content: tidyInline(text) }],
          },
        ];
      }),
    })),
  };
}
const RULES: Record<string, string> = { center: ":-:", right: "--:" };
function writeTable(rows: readonly TextNode[], style: Style): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const grid = tableGrid(rows);
  const [head, ...body] = grid.map((row) =>
    line(
      row.map(({ cell, dx, dy, colspan, rowspan }) => {
        if (dx || dy) return "";
        const marker = colspan > 1 || rowspan > 1 ? `<!--sld-merge:${colspan}x${rowspan}-->` : "";
        return (
          marker +
          writeInline(cell.content?.[0]?.content as TextNode[], style)
            .replace(/ *\n/g, "<br>")
            .replace(/\|/g, "\\|")
        );
      }),
    ),
  );
  const rules = tableColumns(grid).map((side) => RULES[side as string] ?? "---");
  return [head, line(rules), ...body].join("\n");
}
function tidy(node: TextNode): TextNode {
  if (node.type === "table") return tidyTable(node.content as TextNode[]);
  const { content = [], ...rest } = carried(node) as TextNode;
  if (["verbatim", "horizontalRule"].includes(node.type)) return rest;
  if (["paragraph", "heading"].includes(node.type))
    return { ...rest, content: tidyInline(content) };
  if (node.type === "codeBlock") return { ...rest, content };
  const children = content.map(tidy);
  if (node.type !== "listItem") return { ...rest, content: children.filter((c) => !isEmpty(c)) };
  // A list item keeps an empty first line only where the editor needs one: before a block that is
  // not a paragraph.
  const [first, ...others] = children;
  const filled = others.filter((child) => !isEmpty(child));
  if (!isEmpty(first as TextNode)) return { ...rest, content: [first as TextNode, ...filled] };
  return {
    ...rest,
    content:
      !filled.length || filled[0]?.type === "paragraph" ? filled : [first as TextNode, ...filled],
  };
}
/** The same words without code marks, for the few places Markdown can't put code. */
function withoutCode(node: TextNode): TextNode {
  const { marks, content, ...rest } = node;
  const others = marks?.filter((mark) => mark.type !== "code");
  return {
    ...rest,
    ...(others?.length ? { marks: others } : {}),
    ...(content ? { content: content.map(withoutCode) } : {}),
  };
}

/** For comparing: bold, italics and strikethrough make no difference to a space outside code. */
function visibly(node: TextNode): TextNode {
  const { content, ...rest } = node;
  if (!content || node.type === "codeBlock") return node;
  const pieces: TextNode[] = [];
  for (const child of content.map(visibly)) {
    const { text, marks = [] } = child;
    const plain = text === undefined || marks.some((mark) => mark.type === "code");
    for (const piece of plain
      ? [child]
      : (text.match(/\s+|\S+/g) as string[]).map((part) => ({
          type: "text",
          text: part,
          marks: /\s/.test(part)
            ? marks.filter((mark) => mark.type === "link" || mark.type === "highlight")
            : marks,
        }))) {
      const last = pieces.at(-1);
      if (last?.text !== undefined && piece.text !== undefined && same(last.marks, piece.marks))
        pieces.splice(-1, 1, { ...last, text: last.text + piece.text });
      else pieces.push(piece);
    }
  }
  return { ...rest, content: pieces };
}

const indent = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`);
/** The list marker a block starts with, so two lists in a row can use different ones. */
const markerOf = (written: string) => /^(?:([-+*])|\d{1,9}([.)]))(?:\s|$)/.exec(written);
function writeBlock(node: TextNode, style: Style, before: string | undefined): string {
  const content = node.content ?? [];
  switch (node.type) {
    case "paragraph":
      return writeInline(content, style).split("\n").map(escapeLineStart).join("\n");
    case "heading":
      return `${"#".repeat(node.attrs?.level as number)} ${writeInline(content, style)
        .replace(/ *\n/g, "<br>")
        .replace(/(#+)$/, "\\$1")}`;
    case "horizontalRule":
      return "---";
    case "codeBlock": {
      const text = content[0]?.text ?? "";
      const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
      const fence = "`".repeat(longest + 1);
      return `${fence}${node.attrs?.language ?? ""}\n${text}${text ? "\n" : ""}${fence}`;
    }
    case "blockquote":
      return writeBlocks(content, style).replace(/^/gm, "> ").replace(/^> $/gm, ">");
    case "bulletList":
    case "orderedList": {
      const ordered = node.type === "orderedList";
      const previous = before === undefined ? null : markerOf(before);
      const bullet = previous?.[1] === "-" ? "*" : "-";
      const point = previous?.[2] === "." ? ")" : ".";
      const start = ordered ? ((node.attrs?.start as number | undefined) ?? 1) : 1;
      return content
        .map((item, index) => {
          const marker = ordered ? `${start + index}${point}` : bullet;
          const [first, ...others] = item.content as TextNode[];
          const under = " ".repeat(marker.length + 1);
          if (!isEmpty(first as TextNode))
            return `${marker} ${indent(writeBlocks([first as TextNode, ...others], style, true), under)}`;
          const body = indent(writeBlocks(others, style), under);
          // A nested list starts under its own marker; other blocks sit right beside it.
          return LISTS.includes(others[0]?.type as string)
            ? `${marker}\n${under}${body}`
            : `${marker} ${body}`;
        })
        .join("\n");
    }
    case "table":
      return writeTable(content, style);
    default:
      return node.attrs?.source as string;
  }
}
const LISTS = ["bulletList", "orderedList"];
/** Blocks inside a quote or list item. A nested list directly follows its line in a tight item. */
function writeBlocks(nodes: TextNode[], style: Style, tight = false): string {
  let written = "";
  let last: string | undefined;
  for (const node of nodes) {
    const text = writeBlock(node, style, last);
    if (last !== undefined)
      written += tight && nodes.length === 2 && LISTS.includes(node.type) ? "\n" : "\n\n";
    written += text;
    last = text;
  }
  return written;
}

/**
 * One edited block as Markdown, or undefined when it holds nothing. `before` is the block written
 * just ahead of it, so that two separate lists do not run together.
 */
export function writeSlideBlock(block: TextNode, before?: string): string | undefined {
  const node = tidy(block);
  if (isEmpty(node)) return undefined;
  const plain = writeBlock(node, "markdown", before);
  const simpler = tidy(withoutCode(node));
  for (const [wanted, style] of [
    [node, "markdown"],
    [node, "html"],
    [simpler, "markdown"],
    [simpler, "html"],
  ] as const) {
    const written = writeBlock(wanted, style, before);
    const { blocks } = parseSlideMarkdown(written);
    if (
      blocks.length === 1 &&
      same(visibly(tidy((blocks[0] as SourceBlock).node)), visibly(wanted))
    )
      return written;
  }
  return plain;
}
