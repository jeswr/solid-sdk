// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

/** Sentence punctuation that ends prose, not a URL (int10 590-F15). */
const TRAILING = /[.,;:!?'"]+$/;

/** Split trailing punctuation and unbalanced closing brackets off a matched URL. */
function splitTrailing(match: string): [url: string, rest: string] {
  let url = match;
  for (;;) {
    const punctuation = url.match(TRAILING)?.[0];
    if (punctuation) {
      url = url.slice(0, -punctuation.length);
      continue;
    }
    const close = url.at(-1);
    const open = close === ")" ? "(" : close === "]" ? "[" : undefined;
    if (!open || url.split(open).length >= url.split(close as string).length) break;
    url = url.slice(0, -1);
  }
  return [url, match.slice(url.length)];
}

export function plainTextLinks(text: string) {
  const seen = new Map<string, number>();
  return text.split(/(https?:\/\/[^\s<>]+)/gi).flatMap((part) => {
    if (!/^https?:\/\//i.test(part)) return [part];
    const [candidate, rest] = splitTrailing(part);
    const occurrence = (seen.get(candidate) ?? 0) + 1;
    seen.set(candidate, occurrence);
    try {
      const url = new URL(candidate);
      // A URL with userinfo shows a host it does not open (`https://trusted@other/`).
      if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password)
        return [
          <a
            key={`${candidate}-${occurrence}`}
            href={url.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {candidate}
          </a>,
          ...(rest ? [rest] : []),
        ];
    } catch {
      /* Malformed URLs remain text. */
    }
    return [part];
  });
}
