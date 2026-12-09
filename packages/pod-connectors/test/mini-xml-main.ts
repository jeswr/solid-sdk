// AUTHORED-BY Claude Fable 5.2
/**
 * TEST-ONLY reference: the flat XML reader of `src/core/mini-xml.ts` exactly as it stood before
 * its start-tag and attribute scans were made linear (regular expressions that re-scan an
 * unterminated tag or a long word from every position). The differential tests compare the
 * production reader against it; nothing in `src/` may import it.
 */
import { decodeXmlEntities, type XmlAttrs, type XmlBlock } from "../src/core/mini-xml.js";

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
  // Match `<Tag ...>` or `<Tag .../>`; capture the attribute chunk.
  const re = new RegExp(`<${escapeTag(tag)}((?:\\s[^>]*)?)/?>`, "g");
  let m: RegExpExecArray | null;
  let count = 0;
  // Bounded regex exec loop; assignments deliberately advance the parser.
  // biome-ignore lint/suspicious/noAssignInExpressions: standard regex exec iteration
  while (count < limit && (m = re.exec(xml)) !== null) {
    yield parseAttrs(m[1] as string);
    count++;
  }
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
  const open = new RegExp(`<${escapeTag(tag)}((?:\\s[^>]*)?)/?>`, "g");
  const close = `</${tag}>`;
  let count = 0;
  let m: RegExpExecArray | null;
  // Bounded regex exec loop; assignments deliberately advance the parser.
  // biome-ignore lint/suspicious/noAssignInExpressions: standard regex exec iteration
  while (count < limit && (m = open.exec(xml)) !== null) {
    const attrs = parseAttrs(m[1] as string);
    if (m[0].endsWith("/>")) {
      yield { attrs, inner: "" };
      count++;
      continue;
    }
    const end = xml.indexOf(close, open.lastIndex);
    if (end === -1) {
      // Truncated/hostile input: take the rest rather than scanning forever.
      yield { attrs, inner: xml.slice(open.lastIndex) };
      return;
    }
    yield { attrs, inner: xml.slice(open.lastIndex, end) };
    open.lastIndex = end + close.length;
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

const ATTR_RE = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"|([A-Za-z_:][\w:.-]*)\s*=\s*'([^']*)'/g;

export function parseAttrs(chunk: string): XmlAttrs {
  const out: Record<string, string> = {};
  let m: RegExpExecArray | null;
  // Bounded regex exec loop; assignments deliberately advance the parser.
  // biome-ignore lint/suspicious/noAssignInExpressions: standard regex exec iteration
  while ((m = ATTR_RE.exec(chunk)) !== null) {
    // Exactly one alternative matched: its name and value groups are both strings.
    out[(m[1] ?? m[3]) as string] = decodeXmlEntities((m[2] ?? m[4]) as string);
  }
  return out;
}

function escapeTag(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
