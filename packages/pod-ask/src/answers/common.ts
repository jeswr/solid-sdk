// AUTHORED-BY Claude Opus 5.6
import { type Moment, WEEKDAYS } from "../calendar.js";
import type { Claims } from "../claims.js";
import type { Corpus, Entry, Span } from "../corpus.js";
import type { PodAnswer, PodItemKind } from "../items.js";
import type { Period } from "../period.js";
import { clean, isOver, quote } from "../phrases.js";
import type { Reading } from "../reading.js";
import { isStop } from "../words.js";

export interface Question {
  readonly corpus: Corpus;
  readonly reading: Reading;
}
export interface Context extends Question {
  /** Where an answerer marks the words of the question that it applied. */
  readonly claims: Claims;
}
export type Answerer = (context: Context) => PodAnswer | undefined;

/**
 * Whether the whole question, without its time words, says this. Every word of it then counts as
 * read, so the caller has to use whatever the pattern captures and the period, if there is one.
 */
export function asks({ reading, claims }: Context, pattern: RegExp): RegExpExecArray | undefined {
  const text = reading.text
    .replace(/\s+/gu, " ")
    .replace(/[\s?.!,]+$/u, "")
    .trim();
  const match = text.length <= 200 ? pattern.exec(text) : null;
  if (!match || match[0].length !== text.length) return undefined;
  claims.all();
  return match;
}

/** The words of the question behind these terms, as they were typed. */
export const typed = ({ said }: Reading, terms: readonly string[]): string =>
  clean(
    said
      .filter(({ term }) => terms.includes(term))
      .map(({ word }) => word)
      .join(" "),
    120,
  );
export const about = (reading: Reading, terms: readonly string[] = reading.subject): string => {
  const subject = typed(reading, terms);
  return subject ? ` about ${quote(subject)}` : "";
};
export const during = (period: Period | undefined): string => (period ? `, ${period.label}` : "");

/** "On Fridays", "every weekend": days that come back, which no single period holds. */
export const REPEATED = new RegExp(
  `\\b(?:${WEEKDAYS.join("|")}|weekend|weekday)s\\b|\\b(?:each|every|per|an?) (?:${WEEKDAYS.join("|")}|weekend|weekday)\\b`,
  "iu",
);

export function inPeriod(moment: Moment | undefined, period: Period): boolean {
  if (!moment) return false;
  if ((period.from && moment.day < period.from) || (period.to && moment.day > period.to))
    return false;
  return (
    !moment.time ||
    ((!period.fromTime || moment.time >= period.fromTime) &&
      (!period.toTime || moment.time <= period.toTime))
  );
}
export function overlaps(span: Span, period: Period): boolean {
  if (period.from && span.lastDay < period.from) return false;
  if (period.to && span.start.day > period.to) return false;
  const { from, to, fromTime, toTime } = period;
  if (!fromTime || !toTime || !span.start.time) return true;
  // As written, "2026-12-24T14:00" sorts by time.
  const starts = `${span.start.day}T${span.start.time}`;
  const { end } = span;
  return (
    starts <= `${to}T${toTime}` &&
    (end?.time && end.at > span.start.at
      ? `${end.day}T${end.time}` > `${from}T${fromTime}`
      : starts >= `${from}T${fromTime}`)
  );
}

/** The occurrence a question means: the coming one, or the one just gone. */
export function occurrence(
  entry: Entry,
  corpus: Corpus,
  past: boolean,
  period?: Period,
): Span | undefined {
  const spans = period ? entry.spans.filter((span) => overlaps(span, period)) : entry.spans;
  const { now, today } = corpus.calendar;
  const begun = (span: Span) =>
    span.start.time ? span.start.at <= now.at : span.start.day <= today;
  return past
    ? (spans.findLast(begun) ?? spans[0])
    : (spans.find((span) => !isOver(span, corpus)) ?? spans.at(-1));
}

/** Every entry that has all the words, with how well it has them. Nothing here is a guess. */
export function having(
  corpus: Corpus,
  terms: readonly string[],
  kinds?: readonly PodItemKind[],
): { entry: Entry; score: number }[] {
  return corpus.entries
    .filter(({ item }) => !kinds || kinds.includes(item.kind))
    .flatMap((entry) => {
      const { all, score } = corpus.relevance(entry, terms);
      return all ? [{ entry, score }] : [];
    });
}

/** "Do I still need to book flights?" asks whether it is left to do, not whether it is done. */
export const STILL_TO_DO =
  /^(?:do|does) .+? still (?:need\b|have to\b)|^(?:is|are) .+ still to do\b/u;

/** "Open" and "day" when the question has them side by side as some title has them. */
export function nameWords(corpus: Corpus, { tokens, termOf }: Reading): ReadonlySet<string> {
  return new Set(
    tokens.slice(1).flatMap((token, at) => {
      const before = tokens[at] as (typeof tokens)[number];
      if (isStop(before.word) || isStop(token.word)) return [];
      const pair = [termOf(before), termOf(token)] as const;
      return corpus.inTitle(...pair) ? pair : [];
    }),
  );
}
