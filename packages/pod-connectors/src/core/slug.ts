// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2 (bounded slugify)
/**
 * Deterministic, URI-safe fragment ids for imported records.
 *
 * Export rows rarely carry a stable id, so we derive a fragment from the
 * record's natural key (title+date, order id, …). The fragment must be
 * URI-safe (AGENTS.md: a `:` in a name breaks ACL matching) and stable across
 * re-imports (idempotency). We slugify the readable part for debuggability and
 * append a short FNV-1a hash of the full key to keep distinct records distinct.
 */

/** The longest slug kept. */
const SLUG_LENGTH = 48;
/** UTF-16 units of the input folded per step (one more when a surrogate pair straddles the end). */
const SLUG_PIECE = 1024;

/**
 * Lowercase, hyphenated, ASCII-only slug of up to 48 chars (may be empty).
 *
 * The result is that of folding the whole input (NFKD, combining accents U+0300 to U+036F
 * removed, lowercase, every other run replaced by one hyphen, hyphens trimmed) and keeping 48
 * characters. The input is folded a bounded piece at a time and reading stops once 48
 * characters are kept, so a label costs no more memory than one piece however long it is, and
 * no more time than the part of it that reaches the slug (a label that never yields 48
 * characters is read to its end). Folding in pieces gives the same characters as folding the
 * whole: NFKD decomposes each code point on its own and only reorders combining marks, which
 * are all removed or all hyphenated wherever they stand, and lowercasing depends on a
 * neighbour only for Greek sigma, which is hyphenated in both forms. A piece never ends inside
 * a surrogate pair.
 */
export function slugify(input: string): string {
  let out = "";
  let gap = false;
  for (let at = 0; at < input.length && out.length < SLUG_LENGTH; ) {
    let end = at + SLUG_PIECE;
    // Keep a surrogate pair whole. Past the end `charCodeAt` gives NaN, which is in no range.
    const low = input.charCodeAt(end);
    if (low >= 0xdc00 && low <= 0xdfff) {
      const high = input.charCodeAt(end - 1);
      if (high >= 0xd800 && high <= 0xdbff) end++;
    }
    const piece = input
      .slice(at, end)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "") // strip combining accents
      .toLowerCase();
    at = end;
    for (let i = 0; i < piece.length; i++) {
      const code = piece.charCodeAt(i);
      if ((code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39)) {
        if (gap && out) out += "-";
        out += piece[i];
        gap = false;
      } else gap = true;
    }
  }
  // A kept hyphen always has a letter or digit after it, so only the cut can leave one last.
  return out.slice(0, SLUG_LENGTH).replace(/-$/, "");
}

/** FNV-1a (32-bit) hex of a string — a stable short discriminator. */
export function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * A stable fragment id for a record: a readable slug of `label` plus a hash of
 * `key` (defaults to `label`). Always non-empty and URI-safe.
 */
export function recordFragment(label: string, key: string = label): string {
  const base = slugify(label);
  const hash = fnv1a(key);
  return base ? `${base}-${hash}` : hash;
}

/**
 * SHA-256 of a string's UTF-8 bytes as hex, truncated to 128 bits (32 hex digits): a
 * discriminator for keys an attacker controls, where a 32-bit hash collides on demand.
 */
export async function sha256Hex32(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest).subarray(0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** {@link recordFragment} with a 128-bit SHA-256 discriminator instead of 32-bit FNV-1a. */
export async function strongRecordFragment(label: string, key: string = label): Promise<string> {
  const base = slugify(label);
  const hash = await sha256Hex32(key);
  return base ? `${base}-${hash}` : hash;
}

/** Link a source id under a trusted static base; malformed Unicode has no URL. */
export function sourceItemUrl(base: string, id: string | undefined): string | undefined {
  if (!id) return undefined;
  try {
    return `${base}${encodeURIComponent(id)}`;
  } catch {
    return undefined;
  }
}
