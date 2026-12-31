// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Markdown to the editor's blocks, keeping each block's own source beside it. */
import type { JSONContent } from "@tiptap/react";
import { Marked, type MarkedToken, type Token, type Tokens } from "marked";
import { bodySchema, MAX_SIDE_BY_SIDE } from "./schema";
import { tidy } from "./tidy";

const marked = new Marked({ gfm: true });

/** Consecutive editor blocks that came from one piece of Markdown. */
export interface SourcePiece {
  /** The blocks as the editor's schema writes them, for comparing. */
  blocks: string[];
  source: string;
  /** The blank space that followed it. */
  gap: string;
  kind: "definition" | "text";
}
export interface OpenedBody {
  markdown: string;
  content: JSONContent[];
  pieces: SourcePiece[];
}
/** Thrown inside one block only: that block is then kept as its source. */
class NoControls extends Error {}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};
function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z\d]*);/gi, (_match, name: string) => {
    if (!name.startsWith("#")) {
      const value = NAMED[name];
      if (value === undefined) throw new NoControls();
      return value;
    }
    const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw new NoControls();
    return String.fromCodePoint(code);
  });
}
type Mark = { type: string; attrs?: Record<string, unknown> };
const TAGS: Record<string, string> = {
  strong: "bold",
  b: "bold",
  em: "italic",
  i: "italic",
  s: "strike",
  del: "strike",
};
function inline(tokens: readonly Token[], outer: readonly Mark[] = []): JSONContent[] {
  // Marks opened by HTML tags, which the serialiser uses where ** cannot do the job.
  const open: Mark[] = [];
  const nodes = tokens.flatMap((entry): JSONContent[] => {
    const token = entry as MarkedToken;
    const marks = [...outer, ...open];
    const text = (value: string, extra: Mark[] = []): JSONContent[] => [
      { type: "text", text: value, marks: unique([...marks, ...extra]) },
    ];
    switch (token.type) {
      case "text":
        // A line break in the source is a space to a reader.
        return text(decode(token.text).replace(/[ \t]*\n[ \t]*/g, " "));
      case "escape":
        return text(token.text);
      case "strong":
        return inline(token.tokens, [...marks, { type: "bold" }]);
      case "em":
        return inline(token.tokens, [...marks, { type: "italic" }]);
      case "del":
        return inline(token.tokens, [...marks, { type: "strike" }]);
      case "codespan":
        return text(token.text, [{ type: "code" }]);
      case "br":
        return [{ type: "hardBreak" }];
      case "link": {
        if (marks.some((mark) => mark.type === "link")) throw new NoControls();
        const attrs = {
          href: decode(token.href),
          title: token.title ? decode(token.title) : null,
        };
        return inline(token.tokens, [...marks, { type: "link", attrs }]);
      }
      case "html": {
        const tag = /^<(\/?)([a-z]+)\s*(\/?)>$/i.exec(token.raw);
        const name = tag?.[2]?.toLowerCase() as string;
        if (name === "br") return [{ type: "hardBreak" }];
        const type = TAGS[name];
        if (!type) throw new NoControls();
        if (tag?.[1]) {
          if (open.pop()?.type !== type) throw new NoControls();
        } else open.push({ type });
        return [];
      }
      default:
        throw new NoControls();
    }
  });
  if (open.length) throw new NoControls();
  return nodes;
}
function unique(marks: Mark[]): Mark[] {
  return marks.filter((mark, index) => marks.findIndex((m) => m.type === mark.type) === index);
}
/** A line holding pictures and nothing else. */
function pictures(tokens: readonly Token[]): JSONContent[] | undefined {
  const parts = tokens.filter((t) => t.type !== "br" && !(t.type === "text" && !t.raw.trim()));
  if (!parts.length || parts.some((part) => part.type !== "image")) return undefined;
  return (parts as Tokens.Image[]).map((image, index) => ({
    type: "picture",
    attrs: {
      src: decode(image.href),
      alt: inline(marked.Lexer.lexInline(altSource(image)))
        .map((node) => node.text ?? " ")
        .join(""),
      title: image.title ? decode(image.title) : "",
      beside: index > 0,
    },
  }));
}
/** The description as written, before Marked removes its escapes. */
function altSource(image: Tokens.Image): string {
  let depth = 0;
  const end = [...image.raw.matchAll(/\\[\s\S]|[[\]]/g)].find(([found]) => {
    if (found === "[") depth++;
    return found === "]" && --depth === 0;
  });
  return image.raw.slice(2, end?.index);
}
function paragraph(tokens: readonly Token[]): JSONContent {
  return { type: "paragraph", content: inline(tokens) };
}
function block(entry: Token): JSONContent[] {
  const token = entry as MarkedToken;
  switch (token.type) {
    case "space":
      return [];
    case "paragraph":
      return pictures(token.tokens) ?? [paragraph(token.tokens)];
    // The text of a list item that has no blank lines around it.
    case "text":
      return [paragraph(token.tokens as Token[])];
    case "heading":
      return [{ type: "heading", attrs: { level: token.depth }, content: inline(token.tokens) }];
    case "hr":
      return [{ type: "horizontalRule" }];
    case "blockquote": {
      const content = token.tokens.flatMap(block);
      return [{ type: "blockquote", content: content.length ? content : [{ type: "paragraph" }] }];
    }
    case "code":
      return [
        {
          type: "codeBlock",
          attrs: { language: token.lang || null },
          content: token.text ? [{ type: "text", text: token.text }] : [],
        },
      ];
    case "list": {
      const items = token.items.map((item) => {
        if (item.task) throw new NoControls();
        const content = item.tokens.flatMap(block);
        if (!content.length) content.push({ type: "paragraph" });
        if (content[0]?.type !== "paragraph") throw new NoControls();
        return { type: "listItem", content };
      });
      return [
        token.ordered
          ? { type: "orderedList", attrs: { start: Number(token.start) }, content: items }
          : { type: "bulletList", content: items },
      ];
    }
    default:
      throw new NoControls();
  }
}
/** One block as the schema writes it: default attributes filled in and marks in schema order. */
export function normalised(node: JSONContent): JSONContent {
  return bodySchema.nodeFromJSON(node).toJSON() as JSONContent;
}
/** Only a table that stands on its own: inside a list or a quotation it stays as its source. */
function table(token: Tokens.Table, inColumn: boolean): JSONContent {
  const { header, rows } = token;
  const lines = source(token).split("\n");
  // A change to either column rewrites both. Keep other spellings as
  // source until their author explicitly chooses to edit the cells.
  if (inColumn && !/^\|(?: :?---:? \|)+$/.test(lines[1] as string)) throw new NoControls();
  // Marked drops the ends of over-wide rows. Count separators before that
  // can happen, ignoring escaped characters and the optional edge pipes.
  for (const line of lines.slice(2)) {
    const words = line
      .trim()
      .replace(/\\./g, "_")
      .replace(/^\||\|$/g, "");
    if (words.split("|").length > header.length) throw new NoControls();
  }
  const row = (cells: readonly Tokens.TableCell[], type: string) => ({
    type: "tableRow",
    content: cells.map(({ tokens, align }) => ({
      type,
      attrs: { align },
      content: [paragraph(tokens)],
    })),
  });
  return {
    type: "table",
    content: [row(header, "tableHeader"), ...rows.map((cells) => row(cells, "tableCell"))],
  };
}
function blocksOf(token: Token, inColumn = false): JSONContent[] {
  try {
    const blocks = tidy(
      token.type === "table" ? [table(token as Tokens.Table, inColumn)] : block(token),
    );
    if (!blocks.length) throw new NoControls();
    for (const node of blocks) bodySchema.nodeFromJSON(node).check();
    return blocks.map(normalised);
  } catch {
    // Whatever cannot be shown with controls is still the author's: keep its exact source.
    return [normalised({ type: "source", content: [{ type: "text", text: source(token) }] })];
  }
}
/** What stands before, between and after columns, each a piece of HTML of its own. */
const SIDES = {
  open: '<div class="columns">\n<div>',
  next: "</div>\n<div>",
  close: "</div>\n</div>",
};
const side = (token: Token) => (token.type === "html" ? source(token).trim() : undefined);
/** The columns that start at a token, exactly as `serialize.ts` writes them, and their length. */
function columns(tokens: readonly Token[]): { node: JSONContent; length: number } | undefined {
  const sides: JSONContent[][] = [[]];
  for (const [index, token] of tokens.entries()) {
    const mark = side(token);
    if (index === 0 || token.type === "space") continue;
    // Columns inside columns have no controls, and links elsewhere may lean on a definition.
    if (mark === SIDES.open || token.type === "def") return undefined;
    if (mark === SIDES.next) sides.push([]);
    else if (mark !== SIDES.close) sides.at(-1)?.push(...blocksOf(token, true));
    else {
      const [node] = tidy([
        { type: "columns", content: sides.map((content) => ({ type: "column", content })) },
      ]);
      const fits = sides.length > 1 && sides.length <= MAX_SIDE_BY_SIDE;
      return node && fits ? { node: normalised(node), length: index + 1 } : undefined;
    }
  }
  return undefined;
}
const source = (token: Token) => token.raw.replace(/\n+$/, "");
export function openBody(markdown: string): OpenedBody {
  const pieces: SourcePiece[] = [];
  const content: JSONContent[] = [];
  const tokens = marked.lexer(markdown) as Token[];
  for (let at = 0; at < tokens.length; ) {
    const beside = side(tokens[at] as Token) === SIDES.open ? columns(tokens.slice(at)) : undefined;
    const taken = tokens.slice(at, at + (beside?.length ?? 1));
    at += taken.length;
    const token = beside
      ? { type: "columns", raw: taken.map(({ raw }) => raw).join("") }
      : (taken[0] as Token);
    const last = pieces.at(-1);
    if (!source(token).trim()) {
      if (last) last.gap += token.raw;
      continue;
    }
    const blocks = beside ? [beside.node] : blocksOf(token);
    content.push(...blocks);
    pieces.push({
      blocks: blocks.map((node) => JSON.stringify(node)),
      source: source(token),
      gap: token.raw.slice(source(token).length),
      kind: token.type === "def" ? "definition" : "text",
    });
  }
  return { markdown, content, pieces };
}
/** Pasted plain text that was written as Markdown, such as a post from another blog. */
export function looksLikeMarkdown(text: string): boolean {
  if (
    text.includes("|") &&
    text.includes("\n") &&
    marked.lexer(text).some(({ type }) => type === "table")
  )
    return true;
  return /^(?:#{1,6} \S|[-*+] \S|\d{1,3}[.)] \S|> |```|!\[)|\*\*\S|\[[^\]\n]+\]\([^)\s]+\)/m.test(
    text,
  );
}
