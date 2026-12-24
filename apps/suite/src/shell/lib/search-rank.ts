// AUTHORED-BY Claude Opus 5.6
import { tokenize } from "@/lib/search";
import type { SearchResult } from "./search-results";

const words = (text: string) => tokenize(text.toWellFormed()).map(({ term }) => term);

/** How well a title answers what was typed: 3 it is the title, 2 its start, 1 all its words. */
function titleMatch(title: readonly string[], query: readonly string[]): 0 | 1 | 2 | 3 {
  const whole = title.join(" ");
  const typed = query.join(" ");
  if (whole === typed) return 3;
  if (whole.startsWith(typed)) return 2;
  const last = query.length - 1;
  // The last word may still be half typed.
  return query.every((word, index) =>
    title.some((term) => (index === last ? term.startsWith(word) : term === word)),
  )
    ? 1
    : 0;
}

/**
 * The order to show results in: what is called exactly that, then what starts with it, then what
 * has all the words in its title. People come first among equals, and then the latest change.
 * Matches in the text alone keep the order they came in, which is by relevance.
 */
export function rankResults(query: string, results: readonly SearchResult[]): SearchResult[] {
  const typed = words(query);
  if (!typed.length) return [...results];
  return results
    .map((result, position) => ({
      result,
      position,
      match: titleMatch(words(result.title), typed),
      person: Number(result.type === "person"),
      at: result.modified?.getTime() ?? 0,
    }))
    .sort(
      (a, b) =>
        b.match - a.match ||
        (a.match ? b.person - a.person || b.at - a.at : 0) ||
        a.position - b.position,
    )
    .map(({ result }) => result);
}
