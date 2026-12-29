// AUTHORED-BY Claude Opus 5.6
/** JSON laid out for reading. */
const TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g;
/** Deeper than this, the indent would outgrow the text. */
const MAX_DEPTH = 64;

/**
 * Stored JSON is often one long line. Only the space between its parts changes: every number,
 * string and repeated key stays as it was written. Text that is not whole JSON is left alone.
 */
export function indentJson(text: string): string {
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  const out: string[] = [];
  let depth = 0;
  let previous = "";
  const line = () => out.push("\n", "  ".repeat(depth));
  for (const [token] of text.matchAll(TOKENS)) {
    const closing = token === "}" || token === "]";
    const opened = previous === "{" || previous === "[";
    if (closing) depth -= 1;
    if (depth > MAX_DEPTH) return text;
    // An empty object or list stays on its line.
    if ((opened && !closing) || (closing && !opened) || previous === ",") line();
    out.push(token === ":" ? ": " : token);
    if (token === "{" || token === "[") depth += 1;
    previous = token;
  }
  return out.join("");
}
