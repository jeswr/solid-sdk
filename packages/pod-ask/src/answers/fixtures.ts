// AUTHORED-BY Claude Opus 5.6
/** Matches that a team plays, which a calendar has as "Colts v Hartwell Juniors". */
import type { Corpus, Entry, Span } from "../corpus.js";
import { capital, clean, isOver, placeOf, quote, result, titleOf, whenOf } from "../phrases.js";
import { stems } from "../words.js";
import { type Answerer, asks, overlaps } from "./common.js";
import { CANCELLED } from "./shifts.js";

const VERSUS = /\s(?:v|vs|versus)\.?\s/iu;
const COURT =
  /\b(?:hearing|court|trial|case|tribunal)\b|\b(?:debate|talk|lecture|webinar|seminar|workshop|comparison|review|article|meeting)$|^(?:(?:online|team|zoom) )?(?:debate|talk|lecture|webinar|seminar|workshop|meeting|review)\b/iu;
const GAME = "(?:match|game|fixture)";
const OPPONENT =
  /^who (?:are|is|do|did|were|does) (?:(?:we|i)|(?:the )?(.{2,30}?)) (?:playing|play)(?: against)?(?: next)?$/u;
const WHERE = new RegExp(
  `^(where|when|what time) (?:is|was) (?:the |our |my )?(?:next |last )?${GAME}$`,
  "u",
);
const SCORE = new RegExp(
  `^what was the (?:score|result)(?: (?:of|in|for) (?:the )?(?:last )?${GAME})?(?: (?:against|with|v|vs|versus) (?:the )?(.{2,40}))?$|^did (?:the )?(?!we\\b|i\\b)(.{2,30}?) (?:win|lose|draw)$|^(?:did we (?:win|lose|draw|beat)|how did we (?:get on|do))(?: (?:the|our|last))*(?: ${GAME})?(?: ?(?:against|with|v|vs)?(?: the)? (.{2,40}))?$|^what was the (.{2,40}?) (?:score|result)$`,
  "u",
);
const PLAYED = new RegExp(
  `^(?:is|was) (?:the |our )?(?:(.{2,40}?) )?${GAME} (?:still )?(?:played|on|off|cancelled|called off|postponed|going ahead)$`,
  "u",
);

interface Fixture {
  readonly entry: Entry;
  readonly span: Span;
}
const fixturesOf = (corpus: Corpus): Fixture[] =>
  corpus.entries
    .filter(
      ({ item }) => item.kind === "event" && VERSUS.test(item.title) && !COURT.test(item.title),
    )
    .flatMap((entry) => entry.spans.map((span) => ({ entry, span })))
    .sort((a, b) => a.span.start.at - b.span.start.at);

export const fixtures: Answerer = (context) => {
  const { corpus, reading } = context;
  const text = reading.text.trim().replace(/[\s?.!,]+$/u, "");
  // "What was the result?" can be of a blood test.
  if (/^what was the result$/u.test(text)) return undefined;
  const which = [OPPONENT, WHERE, SCORE, PLAYED].find((pattern) => pattern.test(text));
  if (!which) return undefined;
  const all = fixturesOf(corpus);
  const { period } = reading;
  const said = which.exec(text);
  const past = which === SCORE || /\b(?:was|were|did|last)\b/u.test(text);
  const name =
    which === SCORE
      ? (said?.[1] ?? said?.[2] ?? said?.[3] ?? said?.[4])
      : which === PLAYED || which === OPPONENT
        ? said?.[1]
        : "";
  const terms = stems(name ?? "").filter((term) => !/^(?:the|last|next)$/u.test(term));
  // Two teams of one name have two matches, and the one nearest to now is meant.
  const own = all.filter(
    ({ entry, span }) =>
      terms.every((term) => entry.title.has(term)) &&
      (!period || overlaps(span, period)) &&
      (period ? true : past ? isOver(span, corpus) : !isOver(span, corpus)),
  );
  const isOff = ({ entry }: Fixture) => CANCELLED.test(entry.item.title);
  const played = own.filter((one) => which === PLAYED || !isOff(one));
  const found = played.at(past ? -1 : 0);
  if (!found || !asks(context, which)) return undefined;
  const { item } = found.entry;
  const title = quote(titleOf(item), 100);
  const when = whenOf(found.span, corpus);
  const note = item.text
    ? ` It says: ${quote(clean(item.text, 200))}.`.replace(/([.!?])”\.$/u, "$1”")
    : "";
  const over = isOver(found.span, corpus);
  const sources = [found.entry];
  const about = `The match ${title}`;
  if (which === PLAYED && isOff(found))
    return result(
      "fact",
      `${title} ${when} is marked as ${/postponed/iu.test(item.title) ? "postponed" : "cancelled"} in your calendar.${note}`,
      sources,
      about,
      [found],
    );
  if (which === SCORE && !item.text)
    return result(
      "not-found",
      `${title} was ${when}, but your calendar doesn't say how it ended.`,
      sources,
      about,
    );
  return result(
    "fact",
    `${capital(title)} ${over ? "was" : "is"} ${when}${placeOf(item)}.${note}${which === PLAYED && !/\b(?:cancell?ed|postponed|called off)\b/iu.test(item.title) ? " Your calendar doesn't mark it as cancelled." : ""}`,
    sources,
    about,
    [found],
  );
};
