// AUTHORED-BY Claude Opus 5.6
/** Ranked excerpts, for questions that none of the structured answers understand. */
import { type Corpus, type Entry, passages } from "../corpus.js";
import { clean, quote, result, titleOf } from "../phrases.js";
import { stems } from "../words.js";
import { type Answerer, about, during, inPeriod } from "./common.js";
import { said1 } from "./messages.js";

/** Below this share of the question's words, weighed by how rare they are, nothing is shown. */
const ENOUGH = 0.6;
const LIMIT = 300;
const GREETING = /^(?:hi|hello|hey|dear)\b.{0,40}$/iu;

/** The lines of an entry that answer best: the closest match, with the next lines when it is short. */
export function bestPassage(entry: Entry, terms: readonly string[], corpus: Corpus): string {
  const lines = passages(entry.item.text ?? "").filter((line) => !GREETING.test(line));
  if (!lines.length) return "";
  let best = 0;
  let top = 0;
  lines.forEach((line, index) => {
    const found = new Set(stems(line));
    // A line that repeats the title says less than one that adds to it.
    const score = terms.reduce(
      (sum, term) =>
        sum + (found.has(term) ? corpus.weight(term) * (entry.title.has(term) ? 0.4 : 1) : 0),
      0,
    );
    if (score > top) {
      top = score;
      best = index;
    }
  });
  let text = lines[best] as string;
  for (let index = best + 1; index < lines.length; index++) {
    const line = lines[index] as string;
    if ((top > 0 && text.length > 90 && !text.endsWith(":")) || text.length + line.length > LIMIT)
      break;
    text += /[.!?:;,]$/u.test(text) ? ` ${line}` : `. ${line}`;
  }
  return text;
}

export function excerptOf(entry: Entry, terms: readonly string[], corpus: Corpus): string {
  const { item } = entry;
  const line = bestPassage(entry, terms, corpus);
  if ((item.kind === "email" || item.kind === "chat") && item.from)
    return said1(entry, terms, corpus);
  const title = titleOf(item);
  if (!line) return `${quote(title)} is the closest match.`;
  if (item.kind === "contact") return `${clean(title, 100)}: ${quote(line, LIMIT + 60)}`;
  return `${quote(title)} says: ${quote(line, LIMIT + 60)}`;
}

export const excerpt: Answerer = ({ corpus, reading }) => {
  const { period, kind } = reading;
  // The verbs dropped as filler can still find the right line ("bring", "agree").
  const terms = reading.subject;
  if (!terms.length) return undefined;
  const ranked = corpus.entries
    .filter(
      (entry) =>
        (!period ||
          inPeriod(entry.date, period) ||
          entry.spans.some(({ start }) => inPeriod(start, period))) &&
        (!kind || kind.kinds.includes(entry.item.kind)),
    )
    .map((entry) => ({
      entry,
      coverage: corpus.relevance(entry, terms).coverage,
      score: corpus.bm25(entry, terms),
    }))
    .filter(({ coverage }) => coverage >= ENOUGH)
    .sort((a, b) => b.score * b.coverage ** 2 - a.score * a.coverage ** 2);
  const spoken = ranked.filter(({ entry }) => entry.item.text);
  const [first] =
    spoken.length && (ranked[0]?.score ?? 0) < (spoken[0]?.score ?? 0) * 2 ? spoken : ranked;
  if (!first) return undefined;
  const limit = first.score * 0.45;
  const sources = [
    first.entry,
    ...ranked.filter((hit) => hit !== first && hit.score >= limit).map(({ entry }) => entry),
  ];
  return result(
    "excerpt",
    excerptOf(first.entry, terms, corpus),
    sources.slice(0, 6),
    `Text${about(reading)}${during(period)}`,
  );
};
