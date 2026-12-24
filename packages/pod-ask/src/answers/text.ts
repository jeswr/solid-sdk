// AUTHORED-BY Claude Opus 5.6
/** Ranked excerpts, for questions that none of the structured answers understand. */
import { quote, result, titleOf } from "../phrases.js";
import { stemmed } from "../words.js";
import { type Answerer, during, inPeriod, nameWords, typed } from "./common.js";
import { excerptOf, LIMIT, linesOf, prose } from "./passage.js";

/** Below this share of the question's words, weighed by how rare they are, nothing is shown. */
const ENOUGH = 0.6;

/** "What is in the packing list?", "What does the launch plan say?": how a text begins. */
export const contents: Answerer = ({ corpus, reading }) => {
  const { full, subject, mentions } = reading;
  const reads =
    /\bwhat (?:is|was|did i put) (?:in|on(?! (?:in|at)\b))\b|\bwhat (?:does|did) .+ say$|^(?:read|open|show)(?: me)?\b|\bcontents? of\b|\bsummar\w+\b|\bwhat (?:should|do|must) (?:i|we) (?:need to )?pack\b|\bwhat are my\b/u;
  if (!reads.test(full.replace(/[?.! ]+$/u, "")) || reading.period || !subject.length)
    return undefined;
  // "Open day" is a name, not an order to open something.
  if (nameWords(corpus, reading).has("open")) return undefined;
  if (mentions.length && /\bsay\b/u.test(full)) return undefined;
  const drop = stemmed("read open content summary summarise summarize");
  const terms = subject.filter((term) => !drop.has(term));
  const names = new Set(mentions.flatMap(({ stems }) => stems));
  const [first, ...others] = corpus.entries
    .filter(
      ({ item, title, side, body }) =>
        ["note", "document", "sheet", "slides", "recipe", "journal"].includes(item.kind) &&
        item.text &&
        terms.length > 0 &&
        terms.some((term) => title.has(term)) &&
        terms.every(
          (term) => title.has(term) || (names.has(term) && (side.has(term) || body.has(term))),
        ),
    )
    .sort((a, b) => a.title.size - b.title.size);
  if (!first) return undefined;
  const lines = linesOf(first);
  const text = first.item.kind === "sheet" ? lines.join("; ") : prose(lines);
  return result(
    "excerpt",
    `${quote(titleOf(first.item))} ${text.length > LIMIT ? "starts" : "says"}: ${quote(text, LIMIT)}`,
    [first, ...others.slice(0, 3)],
    `What is in ${quote(typed(reading, terms), 80)}`,
  );
};

export const excerpt: Answerer = ({ corpus, reading }) => {
  const { period, kind, mentions } = reading;
  // The verbs dropped as filler can still find the right line ("bring", "agree").
  const terms = reading.subject;
  // Recipes may be kept as notes: only look for a kind of thing that this pod has.
  const wanted = corpus.entries.some(({ item }) => kind?.kinds.includes(item.kind))
    ? kind?.kinds
    : undefined;
  if (!terms.length) return undefined;
  const counted = /\bhow (?:much|many)\b/u.test(reading.full);
  const ranked = corpus.entries
    .filter(
      (entry) =>
        (!period ||
          inPeriod(entry.date, period) ||
          entry.spans.some(({ start }) => inPeriod(start, period))) &&
        (!wanted || wanted.includes(entry.item.kind)),
    )
    .map((entry) => ({
      entry,
      coverage: corpus.relevance(entry, terms).coverage,
      // An amount is more likely to be in a table than in a sentence.
      score: corpus.bm25(entry, terms) * (counted && entry.item.kind === "sheet" ? 1.6 : 1),
    }))
    // A question about Maya is not answered by a text that never names her.
    .filter(
      ({ entry, coverage }) =>
        coverage >= ENOUGH &&
        (entry.item.kind !== "contact" || !!entry.item.text) &&
        mentions.every(({ stems }) => corpus.relevance(entry, stems).all),
    )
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
    `The closest text about ${quote(typed(reading, terms), 120)}${during(period)}`,
  );
};
