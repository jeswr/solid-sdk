// AUTHORED-BY Claude Opus 5.6
/** Days compared with each other, and the last time that something was done. */
import { addDays, daysBetween, longDay, onDay } from "../calendar.js";
import type { Entry } from "../corpus.js";
import type { PodItemKind } from "../items.js";
import { amountOf, appName, listed, quote, result, titleOf } from "../phrases.js";
import { normalise, stem, words } from "../words.js";
import { type Answerer, having, occurrence, overlaps, typed } from "./common.js";
import { excerptOf } from "./passage.js";

/** "What is my busiest day next week?" and "Which days am I free?" */
export const busiest: Answerer = ({ corpus, reading, claims }) => {
  const { full, period, past } = reading;
  const { today } = corpus.calendar;
  const free =
    /\b(?:which|what) days?\b.*\bfree\b|\bfree days?\b|\b(?:which|what) days? .*\bnothing (?:on|planned)\b/u.test(
      full,
    );
  const quiet = /\b(?:quietest|least busy|emptiest) day\b/u.test(full);
  if (!free && !quiet && !/\b(?:busiest|fullest|most busy) day\b/u.test(full)) return undefined;
  const label = period?.label ?? (past ? "in the last seven days" : "in the next seven days");
  const from = period?.from ?? addDays(today, past ? -7 : 0);
  // Nobody is free on the days of this week that are over.
  const start = free && !past && from < today ? today : from;
  // "Since October" runs until today.
  const to = period?.to ?? (period?.from && start < today ? today : addDays(start, 6));
  // A list of free days is only of use for a month or two, and nobody's busiest day needs a decade.
  if (daysBetween(start, to) >= (free ? 62 : 800)) return undefined;
  const days: { day: string; entries: Entry[] }[] = [];
  for (let day = start; day <= to; day = addDays(day, 1))
    days.push({
      day,
      entries: corpus.entries.filter(
        ({ item, spans }) =>
          ["event", "trip"].includes(item.kind) &&
          spans.some((span) => overlaps(span, { from: day, to: day, label: "" })),
      ),
    });
  if (!days.length) return undefined;
  claims.period();
  claims.says(
    /\b(?:busiest|fullest|quietest|emptiest|most|least|busy|days?|free|nothing|planned)\b/gu,
  );
  const understood = `${free ? "Days with nothing" : quiet ? "The day with the least" : "The day with the most"} in your calendar, ${label}`;
  const names = (some: typeof days) =>
    listed(
      some.map(({ day }) => longDay(day, today)),
      14,
    );
  if (free) {
    const empty = days.filter(({ entries }) => !entries.length);
    return result(
      empty.length ? "list" : "not-found",
      empty.length
        ? `Nothing is in your calendar on ${names(empty)}.`
        : `Every day has something in your calendar ${label}.`,
      [],
      understood,
    );
  }
  const sizes = days.map(({ entries }) => entries.length);
  const best = quiet ? Math.min(...sizes) : Math.max(...sizes);
  if (!best && !quiet)
    return result("not-found", `You have nothing in your calendar ${label}.`, [], understood);
  const tied = days.filter(({ entries }) => entries.length === best);
  const sources = [...new Set(tied.flatMap(({ entries }) => entries))];
  return result(
    "fact",
    `${names(tied)}${tied.length > 1 ? ", each" : ""} with ${best ? amountOf(best, "thing") : "nothing"} in your calendar${
      sources.length
        ? `: ${listed(
            sources.map(({ item }) => quote(titleOf(item), 80)),
            6,
          )}`
        : ""
    }.`,
    sources,
    understood,
  );
};

const KEPT: readonly PodItemKind[] = ["event", "trip", "booking", "place", "journal", "media"];
/** "When did I last play the piano?": the latest thing called that, whatever the verb was. */
export const lastTime: Answerer = ({ corpus, reading, claims }) => {
  const [, said, other] =
    /\bwhen (?:did|have) (?:i|we) last ([a-z]+)\b|\blast time (?:i|we) ([a-z]+)\b/u.exec(
      reading.full,
    ) ?? [];
  const verb = said ?? other;
  if (!verb || reading.period) return undefined;
  const dropped = reading.tokens
    .filter(({ word }) => word === verb)
    .map((token) => reading.termOf(token));
  const terms = reading.subject.filter((term) => !dropped.includes(term));
  if (!terms.length) return undefined;
  const seeing = reading.mentions.length > 0 && /^(?:see|meet|speak|talk|visit)$/u.test(verb);
  // "Ask Alex about the pots" does not say that Alex was there.
  const present = ({ item }: Entry) => {
    const said = words(normalise(item.text ?? "")).map(stem);
    return said.some(
      (word, at) =>
        terms.includes(word) &&
        !/^(?:ask|call|tell|email|text|messag|writ|for|to|about)$/u.test(said[at - 1] ?? ""),
    );
  };
  const { now, today } = corpus.calendar;
  const [last] = having(corpus, terms, KEPT)
    .flatMap(({ entry }) => {
      const when = entry.spans.length ? occurrence(entry, corpus, true)?.start : entry.date;
      return when && when.at <= now.at && terms.every((term) => entry.title.has(term))
        ? [{ entry, when }]
        : when && when.at <= now.at && seeing && entry.item.kind === "journal" && present(entry)
          ? [{ entry, when }]
          : [];
    })
    .sort((a, b) => b.when.at - a.when.at);
  if (!last) return undefined;
  claims.says(new RegExp(`\\b(?:last|time|${verb})\\b`, "gu"));
  claims.terms(terms);
  return result(
    "fact",
    seeing
      ? `The latest I can find is in ${appName(last.entry.item.app)}, ${onDay(last.when.day, today)}: ${excerptOf(last.entry, terms, corpus)}`
      : `The latest I can find is ${quote(titleOf(last.entry.item), 80)} in ${appName(last.entry.item.app)}, ${onDay(last.when.day, today)}.`,
    [last.entry],
    `The last time of ${quote(typed(reading, terms), 80)}`,
  );
};
