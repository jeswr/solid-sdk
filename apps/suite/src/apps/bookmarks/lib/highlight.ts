// AUTHORED-BY Claude Opus 5.6
/** The words of a search, longest first so "gardens" is marked whole rather than as "garden". */
export function searchTerms(search: string): string[] {
  return [...new Set(search.toLocaleLowerCase("en-GB").split(/\s+/).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
}
function matcher(terms: readonly string[]): RegExp {
  return new RegExp(
    `(${terms.map((term) => term.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|")})`,
    "giu",
  );
}
/** Split text into the parts a search matched and the parts between them. */
export function highlightParts(
  text: string,
  terms: readonly string[],
): { text: string; at: number; hit: boolean }[] {
  if (!terms.length) return [{ text, at: 0, hit: false }];
  let at = 0;
  return text
    .split(matcher(terms))
    .map((part, index) => {
      const start = at;
      at += part.length;
      return { text: part, at: start, hit: index % 2 === 1 };
    })
    .filter((part) => part.text);
}
/** An excerpt that starts near the first match, so a result shows why it was found. */
export function matchExcerpt(text: string, terms: readonly string[], limit: number): string {
  const first = terms.length ? text.search(matcher(terms)) : -1;
  let start = first > limit / 2 ? first - Math.floor(limit / 4) : 0;
  // Begin at a word.
  if (start) start = text.indexOf(" ", start) + 1;
  const cut = Array.from(text.slice(start));
  const end = cut.length > limit;
  return `${start ? "…" : ""}${end ? `${cut.slice(0, limit).join("").trimEnd()}…` : cut.join("")}`;
}
