// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
/**
 * Content-line folding for the iCalendar (RFC 5545 §3.1) and vCard (RFC 6350
 * §3.2) serialisers. The spec limit is **75 octets** (UTF-8 bytes), not
 * characters — a naive char-length fold would emit over-long lines for
 * non-ASCII titles/names and hurt interoperability with real clients. This
 * folds on UTF-8 byte boundaries (never mid-code-point) with a CRLF + a single
 * leading space for each continuation. Shared so both serialisers fold
 * identically (DRY).
 */

/** UTF-8 byte length of a single code point (`String.fromCodePoint`-able). */
function codePointBytes(cp: number): number {
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

/**
 * Fold one logical content line to a maximum of 75 octets per physical line,
 * continuing with `CRLF + " "`. Folds only on code-point boundaries so multi-
 * byte characters are never split. The continuation's leading space counts
 * toward that line's 75-octet budget (so a continuation carries up to 74 octets
 * of payload), matching how unfolders strip exactly one leading space.
 */
export function foldContentLine(line: string): string {
  const cps = Array.from(line); // split into code points (surrogate-safe)
  const out: string[] = [];
  let buf = "";
  let bytes = 0;
  let budget = 75; // first physical line has no leading space

  for (const ch of cps) {
    const cb = codePointBytes(ch.codePointAt(0) as number);
    if (bytes + cb > budget) {
      out.push(buf);
      buf = ch;
      bytes = cb;
      budget = 74; // continuation lines spend one octet on the leading space
    } else {
      buf += ch;
      bytes += cb;
    }
  }
  out.push(buf);
  return out.length === 1 ? out[0] : out.map((p, i) => (i === 0 ? p : ` ${p}`)).join("\r\n");
}

/** Split an iCalendar or vCard content line at the first unquoted colon.
 * A quoted parameter (such as an ALTREP URI) may contain both delimiters.
 * Keep parameter values in their original case, including charset names.
 * vCard 2.1 also allows bare flags alongside named parameters.
 */
export function splitContentLine(line: string): {
  name: string;
  params: Map<string, string>;
  flags: Set<string>;
  value: string;
} | undefined {
  let quoted = false;
  let start = 0;
  let name = "";
  const params = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    if (quoted || (ch !== ":" && ch !== ";")) continue;
    const token = line.slice(start, i);
    if (start === 0) {
      name = token.trim().toUpperCase();
    } else {
      const equals = token.indexOf("=");
      if (equals > 0) {
        const key = token.slice(0, equals).trim().toUpperCase();
        const value = token.slice(equals + 1).trim().replace(/^"(.*)"$/, "$1");
        params.set(key, value);
      } else if (equals === -1 && token.trim()) {
        flags.add(token.trim().toUpperCase());
      }
    }
    if (ch === ":") return { name, params, flags, value: line.slice(i + 1) };
    start = i + 1;
  }
  return undefined;
}
