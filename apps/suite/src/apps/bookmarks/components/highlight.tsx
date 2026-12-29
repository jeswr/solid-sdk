// AUTHORED-BY Claude Opus 5.6
import { highlightParts } from "../lib/highlight";

/** Text with the words of a search marked. */
export function Highlight({ text, terms }: { text: string; terms: readonly string[] }) {
  return highlightParts(text, terms).map((part) =>
    part.hit ? <mark key={part.at}>{part.text}</mark> : part.text,
  );
}
