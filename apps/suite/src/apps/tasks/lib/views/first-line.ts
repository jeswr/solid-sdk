// AUTHORED-BY Claude Opus 5.6
/** The first words of a description, without their Markdown signs, for a one-line preview. */
export function firstLine(description: string | undefined): string {
  for (const raw of (description ?? "").split("\n", 20)) {
    const line = raw
      .slice(0, 300)
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|```.*$)/, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|~~|`)/g, "")
      .trim();
    if (line && !/^[-*_]{3,}$/.test(line)) return line;
  }
  return "";
}
