// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
/** Inert Netscape bookmark interchange. No imported markup is rendered or fetched. */
import type { BookmarkData } from "./bookmark.js";
import { httpIriOrUndefined, isHttpIri } from "./iri.js";

interface Token {
  name: string;
  end?: boolean;
  text?: string;
  attrs?: Record<string, string>;
}
interface HtmlNode {
  nodeType: number;
  nodeValue: string | null;
  nodeName: string;
  childNodes: ArrayLike<HtmlNode>;
  attributes?: ArrayLike<{ name: string; value: string }>;
}
interface HtmlParser {
  parseFromString(html: string, type: "text/html"): { body: HtmlNode };
}
const named: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "©",
  reg: "®",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  euro: "€",
  pound: "£",
};
// HTML's Latin-1 names are common in older browser exports which predate UTF-8.
const latinNames =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(
    " ",
  );
for (const [index, name] of latinNames.entries()) named[name] = String.fromCodePoint(160 + index);
function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, key: string) => {
    if (!key.startsWith("#")) return Object.hasOwn(named, key) ? (named[key] as string) : whole;
    const value =
      key[1]?.toLowerCase() === "x" ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
      ? String.fromCodePoint(value)
      : "�";
  });
}
function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (value) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[value] as string,
  );
}
const allowed = new Set(["a", "h1", "h3", "dl", "dd", "dt", "p", "br"]);
const attributes = new Set([
  "href",
  "add_date",
  "time_added",
  "tags",
  "description",
  "notes",
  "archived",
  "personal_toolbar_folder",
  "unfiled_bookmarks_folder",
]);
/** Folders that a browser or Raindrop always has: they say where a link was, not what it is. */
const ROOTS = new Set([
  "bookmarks bar",
  "bookmarks toolbar",
  "bookmarks menu",
  "other bookmarks",
  "mobile bookmarks",
  "synced bookmarks",
  "favorites bar",
  "favourites bar",
  "other favorites",
  "other favourites",
  "unsorted",
]);

/** Tolerates missing closing tags, mixed case and quoted '>' characters. */
function tokenize(html: string, decodeEntities: boolean): Token[] | undefined {
  const tokens: Token[] = [];
  let index = 0;
  let ignored: string | undefined;
  while (index < html.length) {
    if (tokens.length >= 100_000) return undefined;
    if (html.startsWith("<!--", index)) {
      const end = html.indexOf("-->", index + 4);
      index = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[index] !== "<" || !/[a-z/!]/i.test(html[index + 1] ?? "")) {
      const next = html.indexOf("<", index + 1);
      const end = next < 0 ? html.length : next;
      if (!ignored)
        tokens.push({
          name: "#text",
          text: decodeEntities ? decode(html.slice(index, end)) : html.slice(index, end),
        });
      index = end;
      continue;
    }
    let end = index + 1;
    let quote = "";
    for (; end < html.length; end++) {
      const char = html[end];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === ">") break;
    }
    const raw = html.slice(index + 1, end);
    index = end + 1;
    const match = /^\s*(\/?)\s*([\w-]+)/.exec(raw);
    if (!match) continue;
    const name = (match[2] as string).toLowerCase();
    const closing = match[1] === "/";
    if (ignored) {
      if (closing && name === ignored) ignored = undefined;
      continue;
    }
    if (["script", "style", "iframe", "template"].includes(name) && !closing) {
      ignored = name;
      continue;
    }
    if (!allowed.has(name)) continue;
    const attrs: Record<string, string> = Object.create(null);
    const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    pattern.lastIndex = match[0].length;
    for (let attr = pattern.exec(raw); attr; attr = pattern.exec(raw)) {
      const key = (attr[1] as string).toLowerCase();
      if (attributes.has(key) && attrs[key] === undefined)
        attrs[key] = decodeEntities
          ? decode(attr[2] ?? attr[3] ?? attr[4] ?? "")
          : (attr[2] ?? attr[3] ?? attr[4] ?? "");
    }
    tokens.push({ name, end: closing, attrs });
  }
  return tokens;
}

function parseTokens(html: string): Token[] | undefined {
  const Parser = (globalThis as unknown as { DOMParser?: new () => HtmlParser }).DOMParser;
  const tokens = tokenize(html, !Parser);
  if (!tokens) return undefined;
  if (!Parser) return tokens;
  // Only known inert tags/attributes reach DOMParser: no images, styles or executable HTML.
  // Preserve entity references for the platform's complete HTML entity decoder.
  const inertText = (text: string) => escapeHtml(text).replace(/&amp;/g, "&");
  const safe = tokens
    .map((token) =>
      token.text !== undefined
        ? inertText(token.text)
        : `<${token.end ? "/" : ""}${token.name}${
            token.end
              ? ""
              : Object.entries(token.attrs ?? {})
                  .map(([key, value]) => ` ${key}="${inertText(value)}"`)
                  .join("")
          }>`,
    )
    .join("");
  const document = new Parser().parseFromString(safe, "text/html");
  const normalized: Token[] = [];
  const visit = (node: HtmlNode, depth = 0) => {
    if (depth > 128) throw new RangeError("Bookmark folders are nested too deeply");
    if (node.nodeType === 3) {
      normalized.push({ name: "#text", text: node.nodeValue ?? "" });
      return;
    }
    const name = node.nodeName.toLowerCase();
    const attrs = Object.fromEntries(
      Array.from(node.attributes ?? [], (attr) => [attr.name, attr.value]),
    );
    if (allowed.has(name)) normalized.push({ name, attrs });
    for (const child of Array.from(node.childNodes)) visit(child, depth + 1);
    if (allowed.has(name)) normalized.push({ name, end: true });
  };
  visit(document.body);
  return normalized;
}

export interface NetscapeImport {
  bookmarks: BookmarkData[];
  /** Invalid or non-http(s) links; the caller can explain omissions. */
  skipped: number;
  /** Input or expanded metadata budget exceeded. No partial bookmarks are returned. */
  error?: "file-too-large";
}

const MAX_IMPORT_BYTES = 10_000_000;
const MAX_FIELD_BYTES = 16_384;
const MAX_BOOKMARK_BYTES = 131_072;

/** Folders become tags, except those every browser has. Invalid dates are omitted; unsafe/missing URLs are skipped. */
export function parseNetscapeBookmarks(html: string): NetscapeImport {
  const tooLarge: NetscapeImport = { bookmarks: [], skipped: 0, error: "file-too-large" };
  const encode = new TextEncoder();
  const bytes = (value: string) => encode.encode(value).byteLength;
  if (html.length > MAX_IMPORT_BYTES || bytes(html) > MAX_IMPORT_BYTES) return tooLarge;
  const tokens = parseTokens(html);
  if (!tokens) return tooLarge;
  const result: NetscapeImport = { bookmarks: [], skipped: 0 };
  const folders: (string | undefined)[] = [];
  let folder: string | undefined;
  /** Pocket's export has no folders, but a heading over the links already read. */
  let archive = false;
  let capture: { name: string; text: string; attrs: Record<string, string> } | undefined;
  let previous: BookmarkData | undefined;
  let previousBytes = 0;
  let expandedBytes = 0;
  const finish = () => {
    if (!capture) return true;
    const { name, text, attrs } = capture;
    capture = undefined;
    if (name === "h1") {
      archive = text.trim() === "Read Archive";
      return true;
    }
    if (name === "h3") {
      previous = undefined;
      folder = text.trim();
      if (
        ROOTS.has(folder.toLowerCase()) ||
        attrs.personal_toolbar_folder === "true" ||
        attrs.unfiled_bookmarks_folder === "true"
      )
        folder = undefined;
      return bytes(folder ?? "") <= MAX_FIELD_BYTES;
    }
    if (name === "dd") {
      if (previous && !previous.description) {
        const description = text.trim();
        const length = bytes(description);
        if (
          length > MAX_FIELD_BYTES ||
          previousBytes + length > MAX_BOOKMARK_BYTES ||
          expandedBytes + length > MAX_IMPORT_BYTES
        )
          return false;
        previous.description = description || undefined;
        previousBytes += length;
        expandedBytes += length;
      }
      return true;
    }
    previous = undefined;
    if (bytes(attrs.href ?? "") > MAX_FIELD_BYTES || bytes(attrs.tags ?? "") > MAX_BOOKMARK_BYTES)
      return false;
    const url = httpIriOrUndefined(attrs.href?.trim());
    if (!url) {
      result.skipped++;
      return true;
    }
    const tags = [
      ...new Set([
        ...folders.filter((tag): tag is string => Boolean(tag)),
        ...(attrs.tags ?? "")
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      ]),
    ].sort();
    const added = attrs.add_date ?? attrs.time_added ?? "";
    const seconds = /^\d+$/.test(added) ? Number(added) : Number.NaN;
    const created = new Date(seconds * 1000);
    const title = text.trim() || new URL(url).host;
    previousBytes = 0;
    for (const field of [url, title, attrs.description ?? "", attrs.notes ?? "", ...tags]) {
      const length = bytes(field);
      if (length > MAX_FIELD_BYTES) return false;
      previousBytes += length;
    }
    expandedBytes += previousBytes;
    if (previousBytes > MAX_BOOKMARK_BYTES || expandedBytes > MAX_IMPORT_BYTES) return false;
    previous = {
      url,
      title,
      tags,
      ...(Number.isNaN(created.getTime()) ? {} : { created }),
      ...(attrs.description ? { description: attrs.description } : {}),
      ...(attrs.notes ? { notes: attrs.notes } : {}),
      archived: archive || attrs.archived === "1",
    };
    result.bookmarks.push(previous);
    return true;
  };
  for (const token of tokens) {
    if (token.text !== undefined) {
      if (capture) capture.text += token.text;
      continue;
    }
    if (["a", "h1", "h3", "dd", "dl", "dt"].includes(token.name) && !token.end && !finish())
      return tooLarge;
    if (token.end && token.name === capture?.name && !finish()) return tooLarge;
    if (!token.end && ["a", "h1", "h3", "dd"].includes(token.name))
      capture = { name: token.name, text: "", attrs: token.attrs ?? {} };
    if (token.name === "br" && !token.end && capture) capture.text += "\n";
    if (token.name === "dl") {
      if (token.end) {
        if (!finish()) return tooLarge;
        folders.pop();
      } else {
        if (folders.length >= 128) throw new RangeError("Bookmark folders are nested too deeply");
        folders.push(folder);
        folder = undefined;
      }
    }
  }
  return finish() ? result : tooLarge;
}

/** A portable flat export; TAGS preserves folder tags. Extra attributes preserve app fields. */
export function serializeNetscapeBookmarks(bookmarks: readonly BookmarkData[]): string {
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>",
  ];
  for (const bookmark of bookmarks) {
    if (!isHttpIri(bookmark.url)) throw new TypeError("Only http(s) bookmarks can be exported");
    const attrs: Record<string, string> = { HREF: bookmark.url };
    if (bookmark.created) {
      if (!Number.isFinite(bookmark.created.getTime()) || bookmark.created.getTime() < 0)
        throw new TypeError("Invalid bookmark creation date");
      attrs.ADD_DATE = String(Math.floor(bookmark.created.getTime() / 1000));
    }
    if (bookmark.tags?.length) attrs.TAGS = bookmark.tags.join(",");
    if (bookmark.description) attrs.DESCRIPTION = bookmark.description;
    if (bookmark.notes) attrs.NOTES = bookmark.notes;
    if (bookmark.archived) attrs.ARCHIVED = "1";
    lines.push(
      `    <DT><A ${Object.entries(attrs)
        .map(([key, value]) => `${key}="${escapeHtml(value)}"`)
        .join(" ")}>${escapeHtml(bookmark.title || new URL(bookmark.url).host)}</A>`,
    );
    if (bookmark.description) lines.push(`    <DD>${escapeHtml(bookmark.description)}`);
  }
  return `${lines.join("\n")}\n</DL><p>\n`;
}
