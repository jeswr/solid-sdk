// AUTHORED-BY Claude Opus 5.6
/** Ranked excerpts, for questions that none of the structured answers understand. */
import { clockText, longDay } from "../calendar.js";
import type { Corpus, Entry } from "../corpus.js";
import type { PodAnswer } from "../items.js";
import { quote, result, titleOf } from "../phrases.js";
import type { Reading } from "../reading.js";
import { isStop, stem, stemmed, stems } from "../words.js";
import { type Answerer, during, inPeriod, nameWords, typed } from "./common.js";
import { PRICE } from "./moments.js";
import { ended, excerptOf, isNearMiss, LIMIT, linesOf, nearestOf, prose } from "./passage.js";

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
  // "Show me the photos from Ghent" wants the photos.
  if (reading.kind?.kinds.includes("media")) return undefined;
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

const WRITTEN = ["note", "document", "sheet", "slides", "recipe"];
/**
 * "How do I fix the boiler?" and "What books was I going to look for?": a text that is called after
 * the thing itself. The verb is what the owner wants to do, so the text need not say it.
 */
export const guide: Answerer = ({ corpus, reading }) => {
  const { full, subject, mentions, period, tokens } = reading;
  const how = /^how (?:do|can|should|would) (?:i|we|you) ([a-z]+)\b/u.exec(full);
  const which =
    /^(?:what|which) (?:\w+ ){1,3}(?:do|did|was|were|have|had|can|could|should|am|are) (?:i|we)\b/u.test(
      full,
    );
  // "Which notes do I have" asks for a list, and the way to a place is in no text called after it.
  if (period || !(how || (which && !reading.kind)) || how?.[1] === "get") return undefined;
  const verb = stem(how?.[1] ?? "");
  const names = new Set(mentions.flatMap(({ stems }) => stems));
  const terms = subject.filter((term) => term !== verb);
  const things = terms.filter((term) => !names.has(term));
  if (!things.length) return undefined;
  const asked = new Set(tokens.map(({ word }) => stem(word)));
  // How much of the title is in the question: "Books to look for", before "Things to book".
  const share = ({ title }: Entry) =>
    [...title].filter((term) => asked.has(term)).length / title.size;
  const [first, ...others] = corpus.entries
    .filter(
      ({ item, title, side, body }) =>
        WRITTEN.includes(item.kind) &&
        item.text &&
        things.every((term) => title.has(term)) &&
        [...names].every((term) => title.has(term) || side.has(term) || body.has(term)),
    )
    .sort((a, b) => share(b) - share(a));
  if (!first) return undefined;
  const found = excerptOf(first, terms, corpus);
  const lines = linesOf(first).filter((line) => !same(line, first.item.title));
  const text = first.item.kind === "sheet" ? "" : prose(lines);
  return result(
    "excerpt",
    text
      ? `${quote(titleOf(first.item))} ${text.length > LIMIT ? "starts" : "says"}: ${quote(text, LIMIT)}`
      : found,
    [first, ...others.slice(0, 3)],
    `What is written about ${quote(typed(reading, terms), 80)}`,
  );
};
/** Whether a text has the sort of thing that is asked for: a number for "how many", a time for "when". */
function answersKind(full: string, text: string): boolean {
  // "The needle should be between 1 and 1.5" is not how much the boiler is.
  if (/^(?:and )?how much (?:is|are|was|were)\b/u.test(full)) {
    const said =
      /\b(?:is|are|was|were|costs?|charges?) (?:\p{L}+ )?(?:\d|half\b|(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|nothing)\b)/iu;
    return PRICE.test(text) || said.test(text);
  }
  if (/^(?:and )?how (?:many|much|long|often|old)\b/u.test(full))
    return /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|hundred|half|no|none|nobody|once|twice|every|each)\b/iu.test(
      text,
    );
  if (/^(?:and )?(?:when|what (?:time|day|date))\b/u.test(full))
    return /\d|\b(?:\p{L}+day|today|tomorrow|tonight|noon|midnight|morning|afternoon|evening|spring|summer|autumn|winter)s?\b/iu.test(
      text,
    );
  return true;
}
const same = (line: string, title: string) => stems(line).join(" ") === stems(title).join(" ");

export const excerpt: Answerer = ({ corpus, reading }) => {
  const { period, kind, mentions } = reading;
  // The verbs dropped as filler can still find the right line ("bring", "agree").
  const terms = reading.subject;
  // Recipes may be kept as notes: only look for a kind of thing that this pod has.
  const wanted = corpus.entries.some(({ item }) => kind?.kinds.includes(item.kind))
    ? kind?.kinds
    : undefined;
  if (!terms.length) return undefined;
  // A seat on the plane is on a ticket, and not in a café with a window seat.
  const journey = /\b(?:flight|plane|train|ferry)\b/u.exec(reading.full)?.[0];
  const about = journey ? stems(journey) : [];
  // Nor is one about Ghent answered by a text about Lisbon.
  const places = reading.said.flatMap(({ word, term }, at) =>
    at > 0 && /^\p{Lu}\p{Ll}/u.test(word) && terms.includes(term) ? [term] : [],
  );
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
        mentions.every(({ stems }) => corpus.relevance(entry, stems).all) &&
        corpus.relevance(entry, places).all &&
        about.every(
          (term) => entry.title.has(term) || entry.side.has(term) || entry.body.has(term),
        ),
    )
    .sort((a, b) => b.score * b.coverage ** 2 - a.score * a.coverage ** 2);
  const spoken = ranked.filter(({ entry }) => entry.item.text);
  const [first] =
    spoken.length && (ranked[0]?.score ?? 0) < (spoken[0]?.score ?? 0) * 2 ? spoken : ranked;
  if (!first) return undefined;
  // Somebody's question, guess or other price is named as the closest, and not quoted as if it told.
  if (isNearMiss(first.entry, reading, terms, corpus))
    return result(
      "not-found",
      nearestOf(first.entry, corpus),
      [first.entry],
      `The closest message about ${quote(typed(reading, terms), 120)}`,
    );
  const limit = first.score * 0.45;
  const sources = [
    first.entry,
    ...ranked.filter((hit) => hit !== first && hit.score >= limit).map(({ entry }) => entry),
  ];
  // A text that is only the name of a note stands for that note.
  const link = first.entry.item.text?.trim();
  const target = link
    ? corpus.entries.find(
        (entry) =>
          entry !== first.entry &&
          WRITTEN.includes(entry.item.kind) &&
          same(link, entry.item.title),
      )
    : undefined;
  if (target) sources.splice(1, 0, target);
  // "How long do I bake it?" is the line with the minutes, and not the ingredients.
  const spell = /^how long\b/u.test(reading.full)
    ? linesOf(first.entry).find(
        (line) => /\b\d+ ?(?:-\d+ )?(?:min|hour|hr)/iu.test(line) && !/^ingredients\b/iu.test(line),
      )
    : undefined;
  const text =
    spell && first.entry.item.kind === "recipe"
      ? ended(`${quote(titleOf(first.entry.item))} says: ${quote(spell, LIMIT)}`)
      : excerptOf(target ?? first.entry, terms, corpus);
  // "Did Bram agree to pay for the cake?": words from different sentences are not a yes.
  const together = (text.match(/[^.!?;]+/gu) ?? []).some((sentence) => {
    const shown = new Set(stems(sentence));
    return terms.every((term) => shown.has(term));
  });
  // What somebody else wrote is never the yes itself, and may be a trick.
  const { from, kind: source } = first.entry.item;
  const byOthers =
    (source === "email" || source === "chat") && !!from && !corpus.isOwner(from) && !target;
  const indirect = /^(?:is|are|am|was|were|do|does|did|have|has|had|will|can|should)\b/u.test(
    reading.full,
  )
    ? !together || byOthers
    : byOthers &&
      !corpus.entries.some(({ item }) => item.kind === "contact" && from.startsWith(item.title)) &&
      /^what is (?:my|our)\b/u.test(reading.full);
  // "When did I see the seal?" is the day of the photo of it.
  if (
    /^(?:when|what (?:day|date))\b/u.test(reading.full) &&
    reading.past &&
    !period &&
    first.entry.date &&
    ["journal", "media", "note"].includes(first.entry.item.kind) &&
    terms.every((term) => first.entry.title.has(term))
  ) {
    const { day, time } = first.entry.date;
    return result(
      "fact",
      `${quote(titleOf(first.entry.item))} is from ${longDay(day, corpus.calendar.today)}${time ? ` at ${clockText(time)}` : ""}.`,
      [first.entry],
      `The day of ${quote(typed(reading, terms), 80)}`,
    );
  }
  const names = new Set(mentions.flatMap(({ stems }) => stems));
  const lacks =
    !answersKind(reading.full, text) ||
    // Everything that Bram wrote has his name, and is not "what Bram needs".
    (/^(?:what|which|why|how)\b/u.test(reading.full) && terms.every((term) => names.has(term)));
  // Nor is a text without a name in it the answer to "who".
  const nobody = /^who\b/u.test(reading.full) && !corpus.mentions(text).length;
  return result(
    "excerpt",
    (indirect || nobody || lacks) && !text.endsWith("is the closest match.")
      ? `Nothing in your pod says so directly. The closest I found: ${text}`
      : text,
    sources.slice(0, 6),
    `The closest text about ${quote(typed(reading, terms), 120)}${during(period)}`,
  );
};

/** Words that are in too many questions to say what one is about. */
const VAGUE = stemmed(
  "go going do doing make take need want have get give come put keep use look tell know think say time day week month year today thing stuff best way long far much many number name number still next last new old first good bad more less anything something work use find about ever start end call run show people person book booked sort sorted sure should must",
);
/**
 * What comes nearest, for a question that no rule answers. The text has to have most of the words
 * near each other, everybody who is named, and to be about something rare enough to mean it. It is
 * always given as a pointer and never as the answer.
 */
export function pointer(
  corpus: Corpus,
  { full, said, mentions, subject, period }: Reading,
): PodAnswer | undefined {
  if (/^how (?:often|many times)\b/u.test(full)) return undefined;
  const names = [...new Set(mentions.flatMap(({ stems }) => stems))];
  const terms = [...new Set([...subject, ...said.map(({ term }) => term)])].filter(
    (term) => !names.includes(term) && !VAGUE.has(term) && !isStop(term),
  );
  const known = terms.filter((term) => corpus.knows(term));
  // A day that is asked for is not looked at here, so the text could be about another one.
  if (period || !known.length) return undefined;
  const weigh = (some: readonly string[]) =>
    some.reduce((sum, term) => sum + Math.max(corpus.weight(term), 0.1), 0);
  const all = weigh(terms);
  const ranked = corpus.entries
    .flatMap((entry) => {
      const { title, side, body, item } = entry;
      if (!item.text || !names.every((name) => title.has(name) || side.has(name) || body.has(name)))
        return [];
      const near = new Set([...title, ...stems(excerptOf(entry, known, corpus))]);
      const found = known.filter((term) => near.has(term));
      const share = weigh(found) / all;
      // "What pressure should the boiler be at?" is about the note called "Boiler".
      const isCalled =
        WRITTEN.includes(item.kind) && [...title].every((term) => known.includes(term));
      return (share >= 0.55 && found.length >= Math.min(2, known.length)) || isCalled
        ? [{ entry, share, score: share * corpus.bm25(entry, [...found, ...names]) }]
        : [];
    })
    .sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  // One word alone has to be a rare one: half the pod may mention "work".
  if (!first || (known.length < 2 && !names.length && ranked.length > 3)) return undefined;
  const shown = [first, ...(second && second.score > first.score * 0.75 ? [second] : [])];
  if (shown.some(({ entry }) => isNearMiss(entry, { full, period }, [...known, ...names], corpus)))
    return {
      kind: "not-found",
      text: nearestOf(first.entry, corpus),
      sources: [first.entry.item],
      understood: "The closest message",
    };
  const texts = [...new Set(shown.map(({ entry }) => excerptOf(entry, known, corpus)))];
  return {
    kind: "excerpt",
    text: `I can't answer that, but this may help. ${texts.join(" ")}`,
    sources: shown.map(({ entry }) => entry.item),
    understood: "The closest text",
    unchecked: said.map(({ word }) => word).slice(0, 3),
  };
}
