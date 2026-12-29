// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2 (linear start-tag and attribute scans, batched entity decoding)
/**
 * A minimal, dependency-free reader for the *flat, attribute-only* XML that
 * Apple Health's `export.xml` is built from. It is **not** a general XML
 * parser: it extracts elements with a given tag name and returns their
 * attributes as a string map. That is all the Health export needs (`<Workout
 * .../>`, `<Record .../>` are attribute-only, self-closing or with simple
 * children we ignore), and it avoids bundling a parser for an untrusted,
 * potentially huge file.
 *
 * Security: input is untrusted text. We never resolve entities beyond the five
 * predefined XML ones, never follow DOCTYPE/external entities (a classic XXE
 * vector — we simply ignore DOCTYPE), and only ever return inert strings.
 */

/** One extracted element: its attributes as a (decoded) string map. */
import { DamagedExportError } from "./errors.js";
export type XmlAttrs = Readonly<Record<string, string>>;

const DECODE: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** One entity or character reference at the scan position. */
const REFERENCE = /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/y;
/** Decoded pieces are joined in batches, so the pieces of a long text cost no more than it. */
const DECODE_BATCH = 4096;

/**
 * Decode the five predefined XML entities plus numeric character refs.
 *
 * One forward scan from `&` to `&`, with the result built in bounded batches: a text made of
 * millions of references costs about its own size to decode (a global `replace` with a
 * callback keeps one match record per reference alive until it finishes: gigabytes for a
 * 64 MiB text).
 */
export function decodeXmlEntities(s: string): string {
  let amp = s.indexOf("&");
  if (amp < 0) return s;
  const batches: string[] = [];
  let pieces: string[] = [];
  let from = 0;
  while (amp >= 0) {
    REFERENCE.lastIndex = amp;
    const match = REFERENCE.exec(s);
    if (match) {
      pieces.push(s.slice(from, amp), reference(match[0], match[1] as string));
      from = REFERENCE.lastIndex;
      if (pieces.length >= DECODE_BATCH) {
        batches.push(pieces.join(""));
        pieces = [];
      }
    }
    amp = s.indexOf("&", match ? from : amp + 1);
  }
  pieces.push(s.slice(from));
  return batches.join("") + pieces.join("");
}

/** What one reference stands for, or the reference itself when it is not a valid one. */
function reference(whole: string, body: string): string {
  if (body[0] === "#") {
    const code =
      body[1] === "x" || body[1] === "X"
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
    // References to anything XML 1.0 does not allow as a character (NUL, other C0
    // controls, surrogates, U+FFFE/U+FFFF, beyond U+10FFFF) stay literal, like any
    // other invalid reference, instead of decoding or throwing RangeError.
    return isXmlChar(code) ? String.fromCodePoint(code) : whole;
  }
  return Object.hasOwn(DECODE, body) ? (DECODE[body] as string) : whole;
}

/** XML 1.0 `Char`: tab, LF, CR, U+0020–U+D7FF, U+E000–U+FFFD and U+10000–U+10FFFF. */
function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

/**
 * Yield the attribute maps of every `<tag …>` (self-closing or open) element.
 * Open/close nesting is ignored — only the start tag's attributes are read,
 * which is exactly the Apple Health shape. Bounded by `limit`.
 */
export function* extractElements(
  xml: string,
  tag: string,
  limit = Number.POSITIVE_INFINITY,
): Generator<XmlAttrs> {
  const needle = `<${tag}`;
  let from = 0;
  let count = 0;
  while (count < limit) {
    const open = nextStartTag(xml, needle, from);
    if (!open) return;
    yield parseAttrs(xml.slice(open.attrs, open.attrsEnd));
    from = open.end;
    count++;
  }
}

/** Whitespace as the `\s` of a regular expression reads it, one character at a time. */
const SPACE = /\s/;

interface StartTag {
  /** The attribute chunk: from just after the tag name to the closing `>` (a `/` included). */
  readonly attrs: number;
  readonly attrsEnd: number;
  /** Offset just past the tag's `>`. */
  readonly end: number;
  readonly selfClosing: boolean;
}

/**
 * The first `<tag>`, `<tag/>` or `<tag` + whitespace + anything up to the next `>`, at or after
 * `from`: what the pattern `<tag((?:\s[^>]*)?)/?>` matched, found without a regular
 * expression. Each candidate costs a constant number of steps plus one search for `>`, and
 * the scan stops at the first candidate that has no `>` after it (no later one can have one),
 * so the whole iteration is linear in the input however many unterminated tags it holds.
 */
function nextStartTag(xml: string, needle: string, from: number): StartTag | undefined {
  let at = xml.indexOf(needle, from);
  while (at >= 0) {
    const attrs = at + needle.length;
    const next = xml.charAt(attrs);
    if (SPACE.test(next)) {
      const close = xml.indexOf(">", attrs);
      if (close < 0) return undefined;
      return { attrs, attrsEnd: close, end: close + 1, selfClosing: xml[close - 1] === "/" };
    }
    if (next === ">") return { attrs, attrsEnd: attrs, end: attrs + 1, selfClosing: false };
    if (next === "/" && xml[attrs + 1] === ">")
      return { attrs, attrsEnd: attrs, end: attrs + 2, selfClosing: true };
    at = xml.indexOf(needle, at + 1);
  }
  return undefined;
}

/** One extracted element with its raw inner markup (`""` when self-closing). */
export interface XmlBlock {
  readonly attrs: XmlAttrs;
  /** Everything between `<tag …>` and `</tag>`, verbatim (still encoded). */
  readonly inner: string;
}

/**
 * Yield every `<tag …>…</tag>` (or self-closing `<tag …/>`) element as
 * attributes + raw inner markup. The close tag is found by linear scan, so a
 * tag must not nest inside itself — true of the GPX/TCX shapes we read
 * (`trk`, `trkpt`, `Activity`, `Lap`, `Trackpoint`). Same security posture as
 * {@link extractElements}: untrusted text in, inert strings out, DOCTYPE and
 * external entities ignored. Bounded by `limit`.
 */
export function* extractBlocks(
  xml: string,
  tag: string,
  limit = Number.POSITIVE_INFINITY,
): Generator<XmlBlock> {
  const needle = `<${tag}`;
  const close = `</${tag}>`;
  let from = 0;
  let count = 0;
  while (count < limit) {
    const open = nextStartTag(xml, needle, from);
    if (!open) return;
    const attrs = parseAttrs(xml.slice(open.attrs, open.attrsEnd));
    from = open.end;
    if (open.selfClosing) {
      yield { attrs, inner: "" };
      count++;
      continue;
    }
    const end = xml.indexOf(close, from);
    if (end === -1) {
      // Truncated/hostile input: take the rest rather than scanning forever.
      yield { attrs, inner: xml.slice(from) };
      return;
    }
    yield { attrs, inner: xml.slice(from, end) };
    from = end + close.length;
    count++;
  }
}

/**
 * The decoded text content of the **first** `<tag>…</tag>` in `xml`, trimmed —
 * for simple leaf elements (`<name>`, `<time>`, `<DistanceMeters>`).
 * `undefined` when the tag is absent or holds markup rather than text.
 */
export function firstTagText(xml: string, tag: string): string | undefined {
  for (const block of extractBlocks(xml, tag, 1)) {
    const inner = block.inner.trim();
    if (inner.includes("<")) return undefined; // not a leaf element
    const text = decodeXmlEntities(inner).trim();
    return text.length > 0 ? text : undefined;
  }
  return undefined;
}

/** The next attribute name at or after the scan position: one class, then one greedy run. */
const ATTR_NAME = /[A-Za-z_:][\w:.-]*/g;
/** `=` and the opening quote that must follow a name directly (whitespace allowed around `=`). */
const ATTR_EQUALS = /\s*=\s*(["'])/y;

/**
 * Which attribute names {@link parseAttrs} keeps: a `Set` of names, or anything else that
 * answers `has` (a caller that compares names without case wraps its set).
 */
export type AttrFilter = Pick<ReadonlySet<string>, "has">;

/**
 * Every `name="value"` and `name='value'` in `chunk` (the last of a repeated name wins), with
 * entity-decoded values. Text that is not an attribute is stepped over. With `only`, just the
 * attributes of those names are kept (and decoded): a caller that needs two attributes does
 * not pay for a map of every attribute a hostile tag carries. The adapters that call this
 * directly (Apple Health, GPX, Pocket) pass `only`; `extractElements` and `extractBlocks` in
 * this file do not, and return every attribute of each start tag they match. Without `only`
 * the map has one entry per distinct name in the chunk, so pass a bounded chunk.
 *
 * Linear in the chunk. A name that no quoted value follows is passed in one step, because no
 * attribute can start inside it: every later start in the same name reaches the same failure.
 * A search for a closing quote fails at most once per quote character, since a failure means
 * no later value can open with that quote.
 */
export function parseAttrs(chunk: string, only?: AttrFilter): XmlAttrs {
  const out: Record<string, string> = {};
  let at = 0;
  for (;;) {
    ATTR_NAME.lastIndex = at;
    const name = ATTR_NAME.exec(chunk);
    if (!name) return out;
    at = ATTR_NAME.lastIndex;
    ATTR_EQUALS.lastIndex = at;
    const equals = ATTR_EQUALS.exec(chunk);
    if (!equals) continue;
    const value = ATTR_EQUALS.lastIndex;
    const close = chunk.indexOf(equals[1] as string, value);
    if (close < 0) continue; // the quote never closes
    if (!only || only.has(name[0])) out[name[0]] = decodeXmlEntities(chunk.slice(value, close));
    at = close + 1;
  }
}

/** Bounded nested XML for activity exports. No DTDs, entities, external I/O or DOM.
 * Tokens retain at most 64 Ki characters, nesting at most 64 elements. Callers
 * bound event counts separately. QNames are balanced before exposing local names.
 */
export type XmlEvent =
  | { kind: "start"; name: string; attrs: XmlAttrs }
  | { kind: "end"; name: string }
  | { kind: "text"; text: string };

/** `onScan` runs once per {@link XML_SCAN_CHARGE_CHARS} characters scanned, including
 * comment and attribute text, so callers can charge work that yields few events.
 */
export const XML_SCAN_CHARGE_CHARS = 512;
export interface XmlEventOptions {
  readonly onScan?: () => void;
}
export async function* xmlEvents(
  chunks: AsyncIterable<string>,
  options: XmlEventOptions = {},
): AsyncGenerator<XmlEvent> {
  const { onScan } = options;
  let scanned = 0;
  const stack: string[] = [];
  let token: string[] = [];
  let markup = false;
  let quote = "";
  let prefix = "";
  let ending = "";
  let special = "";
  let root = false;
  const textEvent = (): XmlEvent => {
    const text = decodeXmlEntities(token.join(""));
    token = [];
    if (!stack.length && text.trim()) throw new Error("Text outside XML root.");
    return { kind: "text", text };
  };
  for await (const chunk of chunks) {
    for (const char of chunk) {
      if (onScan && ++scanned === XML_SCAN_CHARGE_CHARS) {
        scanned = 0;
        onScan();
      }
      if (!markup) {
        if (char !== "<") {
          token.push(char);
          if (token.length > 65536) throw new Error("XML text limit exceeded.");
          continue;
        }
        if (token.length) yield textEvent();
        markup = true;
        prefix = "<";
        token = ["<"];
        continue;
      }
      if (prefix.length < 9) prefix += char;
      ending = (ending + char).slice(-3);
      if (special) {
        if (ending === special) {
          special = "";
          markup = false;
          token = [];
          prefix = "";
          ending = "";
        }
        continue;
      }
      token.push(char);
      if (token.length > 65536) throw new Error("XML tag limit exceeded.");
      if (prefix === "<!--") {
        special = "-->";
        token = [];
        continue;
      }
      // Activity values never require CDATA; reject declarations fail closed.
      if (prefix.length >= 4 && prefix.startsWith("<!"))
        throw new Error("XML declarations are unsupported.");
      if (quote) {
        if (char === quote) quote = "";
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      if (char !== ">") continue;
      const raw = token.join("");
      token = [];
      markup = false;
      prefix = "";
      ending = "";
      if (raw.startsWith("<?")) {
        if (root || !/^<\?xml\s[^<>]*\?>$/.test(raw)) throw new Error("Invalid XML instruction.");
        continue;
      }
      const match = /^<(\/)?([A-Za-z_][\w.:-]*)([\s\S]*?)(\/?)>$/.exec(raw);
      if (!match) throw new Error("Invalid XML element.");
      const [, close, qname, attributes = "", self] = match;
      const name = (qname as string).split(":").at(-1) as string;
      if (close) {
        if (attributes.trim() || self || stack.pop() !== qname)
          throw new Error("Mismatched XML element.");
        yield { kind: "end", name };
      } else {
        if (!stack.length) {
          if (root) throw new Error("Multiple XML roots.");
          root = true;
        }
        if (stack.length >= 64) throw new Error("XML depth limit exceeded.");
        const attrs = strictAttrs(attributes);
        stack.push(qname as string);
        yield { kind: "start", name, attrs };
        if (self) {
          stack.pop();
          yield { kind: "end", name };
        }
      }
    }
  }
  if (markup || stack.length || !root) throw new DamagedExportError("Incomplete XML document.");
  if (token.length) yield textEvent();
}

/** Linear, strict attribute scanning for nested XML. The older flat reader's
 * permissive regex is deliberately not used on activity-file markup.
 */
function strictAttrs(raw: string): XmlAttrs {
  const attrs: Record<string, string> = Object.create(null);
  let i = 0;
  while (i < raw.length) {
    if (!/\s/.test(raw[i] as string)) throw new Error("Invalid XML attribute boundary.");
    while (i < raw.length && /\s/.test(raw[i] as string)) i++;
    if (i === raw.length) break;
    const start = i;
    if (!/[A-Za-z_:]/.test(raw[i] as string)) throw new Error("Invalid XML attribute name.");
    while (i < raw.length && /[\w:.-]/.test(raw[i] as string)) i++;
    const name = raw.slice(start, i);
    while (i < raw.length && /\s/.test(raw[i] as string)) i++;
    if (raw[i++] !== "=") throw new Error("Invalid XML attribute assignment.");
    while (i < raw.length && /\s/.test(raw[i] as string)) i++;
    const quote = raw[i++];
    if (quote !== '"' && quote !== "'") throw new Error("Invalid XML attribute quote.");
    const valueStart = i;
    while (i < raw.length && raw[i] !== quote) {
      if (raw[i] === "<") throw new Error("Invalid XML attribute content.");
      i++;
    }
    if (i === raw.length || Object.hasOwn(attrs, name))
      throw new Error("Invalid or duplicate XML attribute.");
    attrs[name] = decodeXmlEntities(raw.slice(valueStart, i++));
  }
  return attrs;
}
