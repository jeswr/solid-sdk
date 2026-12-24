// AUTHORED-BY Claude Opus 5.6
// Text of one column split over several.

/** A separator by name, or any other text. */
export type Separator = "auto" | "," | ";" | "\t" | " " | (string & {});
export type SplitPart = string | number;

/** The separator that most cells hold, the same number of times in as many as can be. */
export function findSeparator(texts: readonly string[]): string {
  const filled = texts.filter((text) => text.trim());
  let best = " ";
  let score = 0;
  for (const separator of ["\t", ";", ",", "|", " "]) {
    const counts = new Map<number, number>();
    for (const text of filled) {
      const parts = splitText(text, separator).length;
      if (parts > 1) counts.set(parts, (counts.get(parts) ?? 0) + 1);
    }
    const cells = [...counts.values()].reduce((sum, count) => sum + count, 0);
    // Spaces are in most text, so they count only where nothing else is found.
    const points = cells + Math.max(0, ...counts.values());
    if (points > score && (separator !== " " || score === 0)) {
      best = separator;
      score = points;
    }
  }
  return best;
}

/** One cell's parts. Text in double quotes stays together, as in a CSV file. */
export function splitText(text: string, separator: string): string[] {
  if (!separator) return [text.trim()];
  const source = separator === " " ? text.trim().replace(/\s+/g, " ") : text;
  const parts: string[] = [];
  let part = "";
  let at = 0;
  while (at < source.length) {
    const quoted = part.trim() === "" && /^"((?:[^"]|"")*)"/.exec(source.slice(at));
    const after = quoted ? source.slice(at + quoted[0].length).trimStart() : "";
    if (quoted && (after === "" || after.startsWith(separator) || separator === " ")) {
      part = (quoted[1] as string).replaceAll('""', '"');
      at += quoted[0].length;
    } else if (source.startsWith(separator, at)) {
      parts.push(part);
      part = "";
      at += separator.length;
    } else part += source[at++];
  }
  return [...parts, part].map((each) => each.trim());
}

/** Plain numbers become numbers; 007 and 1.50 are written as they were. */
export function partValue(part: string): SplitPart {
  const number = Number(part);
  return part !== "" && String(number) === part && Number.isFinite(number) ? number : part;
}
