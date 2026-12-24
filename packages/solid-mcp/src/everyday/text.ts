// AUTHORED-BY Claude Opus 5.6
/** Plain-text handling for pod content that is about to be shown to a model. */

/**
 * Characters a person cannot see, which could hide text from them while a model still reads it:
 * control characters (except tab and newline), direction overrides, zero-width marks, Unicode
 * tags and supplementary variation selectors. Joiners used by emoji and scripts are kept.
 */
const HIDDEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are removed on purpose.
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/gu;

export function visible(value: string): string {
  return value
    .replace(/\p{Surrogate}/gu, "\ufffd")
    .replace(/\r\n?/g, "\n")
    .replace(HIDDEN, "");
}

/** Cut without splitting a surrogate pair, marking that something was left out. */
export function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).replace(/[\ud800-\udbff]$/u, "")}…`;
}

/** A title, name or other short field: visible characters on one line. */
export function line(value: string | undefined, max = 200): string {
  return cut(
    visible(value ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    max,
  );
}

/** Longer text with its line breaks kept. */
export function block(value: string | undefined, max: number): string | undefined {
  const text = visible(value ?? "").trim();
  return text ? cut(text, max) : undefined;
}

/** Compare names the way a person would: ignoring case, accents and spacing. */
export function fold(value: string): string {
  return visible(value)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Every word of the query, in any order. */
export function words(query: string): string[] {
  return [...new Set(fold(query).split(" ").filter(Boolean))].slice(0, 20);
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function entities(value: string): string {
  return value.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (match, name: string) => {
    if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? match;
    const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : "";
  });
}

/**
 * Tag and attribute names in lower case, with every character still at its own position: a full
 * toLowerCase() turns "İ" into two characters, so each position after one would be off.
 */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

const BREAKS = new Set(
  "address article blockquote br div dd dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li ol p pre section table td th tr ul".split(
    " ",
  ),
);
/** Elements whose contents are never text the person wrote to be read. */
const SKIPPED = new Set(["script", "style", "template", "noscript", "iframe", "object", "svg"]);

/**
 * The readable text of a note or document body, in one pass over the input. Comments, scripts
 * and attributes are dropped; list items and ticked boxes keep a plain marker.
 */
export function htmlToText(html: string): string {
  const out: string[] = [];
  let at = 0;
  // A checklist item wraps its text in blocks of its own, which must not separate it from its box.
  let marker = "";
  const lower = asciiLower(html);
  const push = (value: string) => {
    const text = entities(value).replace(/\s+/g, " ");
    if (!text) return;
    if (marker && !text.trim()) return;
    out.push(marker, text);
    marker = "";
  };
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      push(html.slice(at));
      break;
    }
    if (open > at) push(html.slice(at, open));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const tag = /^<(\/?)([a-z][a-z\d]*)/.exec(lower.slice(open, open + 24));
    if (!tag) {
      push("<");
      at = open + 1;
      continue;
    }
    const end = tagEnd(html, open);
    if (end < 0) {
      push(html.slice(open));
      break;
    }
    const [, closing, name] = tag as unknown as [string, string, string];
    at = end + 1;
    if (SKIPPED.has(name)) {
      if (closing || html[end - 1] === "/") continue;
      const close = lower.indexOf(`</${name}`, at);
      if (close < 0) break;
      at = close;
      continue;
    }
    if (!BREAKS.has(name) || (marker && name !== "li")) continue;
    out.push("\n");
    if (name === "li") {
      const attributes = lower.slice(open, Math.min(end, open + 500));
      marker = closing
        ? ""
        : /data-type="?taskitem/.test(attributes)
          ? `- [${/data-checked="?true/.test(attributes) ? "x" : " "}] `
          : "- ";
    }
  }
  return visible(out.join(""))
    .split("\n")
    .map((part) => part.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** The closing `>` of a tag, ignoring any inside quoted attribute values. */
function tagEnd(html: string, open: number): number {
  let quote = "";
  for (let at = open + 1; at < html.length; at++) {
    const char = html[at] as string;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return at;
  }
  return -1;
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string,
  );
}

/** Plain text as the Notes app stores a captured note: paragraphs, and `- [ ]` lines as a checklist. */
export function textToNoteHtml(text: string): string {
  const out: string[] = [];
  let items: string[] = [];
  const flush = () => {
    if (items.length) out.push(`<ul data-type="taskList">${items.join("")}</ul>`);
    items = [];
  };
  for (const raw of visible(text).split("\n")) {
    const item = /^\s*(?:[-*] )?\[([ xX])\] (.*\S)\s*$/.exec(raw);
    if (item) {
      const checked = item[1] !== " ";
      items.push(
        `<li data-type="taskItem" data-checked="${checked}"><label><input type="checkbox"${checked ? ' checked="checked"' : ""}><span></span></label><div><p>${escapeHtml(item[2] as string)}</p></div></li>`,
      );
      continue;
    }
    flush();
    if (raw.trim()) out.push(`<p>${escapeHtml(raw.trimEnd())}</p>`);
  }
  flush();
  return out.join("");
}

/** A short passage around the first word found, for a search result. */
export function excerpt(text: string, query: readonly string[], max = 200): string {
  const flat = line(text, Number.MAX_SAFE_INTEGER);
  // "İ" is the one character that toLowerCase() makes longer, which would shift what follows.
  const lower = flat.replace(/\u0130/g, "i").toLowerCase();
  const found = query.map((word) => lower.indexOf(word)).filter((at) => at >= 0);
  const first = found.length ? Math.min(...found) : 0;
  const start = first > max / 2 ? first - 60 : 0;
  const part = flat.slice(start).replace(/^[\udc00-\udfff]/u, "");
  return `${start ? "…" : ""}${cut(part, max)}`;
}
