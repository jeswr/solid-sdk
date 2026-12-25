// AUTHORED-BY Claude Opus 5.6
/** What the journal says about how the days were. */
import { longDay } from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import { amountOf, clean, listed, quote, result, timesText, titleOf } from "../phrases.js";
import { stem, stemmed } from "../words.js";
import { type Answerer, about, asks, during, inPeriod } from "./common.js";

const FEELING = /\b(?:mood|moods|feel|feels|feeling|felt)\b/gu;
/** "How was I feeling on Monday?", "Which days was I in a bad mood?" */
export const mood: Answerer = ({ corpus, reading, claims }) => {
  const { full, period, past, mentions } = reading;
  // "How many good days did I have?" names a mood that the journal has.
  const days = /\b(\p{L}+) days?\b/u.exec(full)?.[1];
  const byMood =
    !!days &&
    corpus.entries.some(({ item }) => fact(item, "mood")?.value.toLowerCase() === days) &&
    claims.says(/\b(?:how many|days?|have|had)\b/gu);
  if (
    (full.search(FEELING) < 0 && !byMood) ||
    mentions.length ||
    // "What album did I put on when work felt noisy?" asks for an album.
    /^(?:what|which) (?!mood|days?\b|is\b|was\b|were\b|am\b|are\b|do\b|did\b)/u.test(full) ||
    !/\b(?:how|what|which|when|was|were|am|have|list|show)\b/u.test(full) ||
    /\b(?:do|does|should|would|will) (?!i feel(?:ing)?\W*$)/u.test(full)
  )
    return undefined;
  const valued = corpus.entries.flatMap((entry) => {
    const value = fact(entry.item, "mood")?.value;
    return value && entry.date
      ? [{ entry, day: entry.date.day, value: clean(value, 40).toLowerCase() }]
      : [];
  });
  if (!valued.length) return undefined;
  const known = new Set(valued.map(({ value }) => stem(value)));
  const drop = stemmed(
    "mood feel feeling felt day days entry entries journal overall generally lately",
  );
  const wanted = reading.terms.filter((term) => known.has(term));
  const terms = reading.terms.filter((term) => !drop.has(term) && !known.has(term));
  // "How did I feel about the move?" needs an entry about the move.
  const about_ = valued.filter(({ entry }) => corpus.relevance(entry, terms).all);
  const found = about_
    .filter(({ entry }) => !period || inPeriod(entry.date, period))
    .filter(({ value }) => !wanted.length || wanted.includes(stem(value)))
    .sort((a, b) => b.day.localeCompare(a.day));
  claims.says(FEELING);
  claims.says(/\b(?:days?|entr(?:y|ies)|overall|generally|lately|last|recently)\b/gu);
  claims.terms([...terms, ...wanted]);
  claims.period();
  const { today } = corpus.calendar;
  const understood = `Mood in your journal${wanted.length ? `: ${wanted.join(", ")}` : ""}${terms.length ? about(reading, terms) : ""}${during(period)}`;
  const [first] = found;
  if (!first) {
    if (terms.length) return undefined;
    return result(
      "not-found",
      `No journal entry${period ? ` ${period.label}` : ""} has ${wanted.length ? "that" : "a"} mood.`,
      [],
      understood,
    );
  }
  const entries: Entry[] = found.map(({ entry }) => entry);
  const line = ({ entry, day }: (typeof found)[number]) =>
    `${quote(titleOf(entry.item), 80)} on ${longDay(day, today)}`;
  const latest = `Your journal says ${quote(first.value)} for ${line(first)}.`;
  const single =
    found.length === 1 ||
    (!period &&
      !terms.length &&
      !wanted.length &&
      !/\bhave\b/u.test(full) &&
      (past || /\bhow am\b|\blast\b/u.test(full)));
  if (wanted.length && found.length > 1)
    return result(
      "list",
      `${amountOf(found.length, "journal entry", "journal entries").replace(/^./u, (letter) => letter.toUpperCase())} say ${quote(first.value)}: ${listed(found.map(line), 5)}.`,
      entries,
      understood,
    );
  if (single)
    return result("fact", latest, terms.length ? entries : entries.slice(0, 1), understood);
  const counts = new Map<string, number>();
  for (const { value } of found) counts.set(value, (counts.get(value) ?? 0) + 1);
  const tally = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([value, count]) => `${quote(value)} ${timesText(count)}`);
  return result(
    "list",
    `Your journal says ${listed(tally, 6)}${period ? ` ${period.label}` : ""}. The latest: ${quote(first.value)}, for ${line(first)}.`,
    entries,
    understood,
  );
};

const GOOD = ["great", "amazing", "wonderful", "happy", "good"];
const BAD = ["awful", "terrible", "bad", "sad", "low", "stressed", "tired"];
/** "What was my best day this month?", by what the journal says of the days. */
export const bestDay: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    /^(?:what|which|when) was (?:my|the) (best|happiest|worst|saddest) day$|^when was i (?:the )?(happiest|saddest)$/u,
  );
  if (!match) return undefined;
  const { period } = reading;
  const worst = /worst|saddest/u.test(match[1] ?? match[2] ?? "");
  const entries = corpus.entries.filter(
    (entry) => entry.date && fact(entry.item, "mood") && (!period || inPeriod(entry.date, period)),
  );
  const understood = `The ${worst ? "worst" : "best"} mood in your journal${during(period)}`;
  const moodOf = ({ item }: Entry) => fact(item, "mood")?.value.toLowerCase() ?? "";
  const word = (worst ? BAD : GOOD).find((one) => entries.some((entry) => moodOf(entry) === one));
  const lead = `I can't tell which day was ${worst ? "worst" : "best"}`;
  if (!word)
    return result(
      "not-found",
      `${lead}: no journal entry${period ? ` ${period.label}` : ""} says ${worst ? "that a day was bad" : "that a day was good"}.`,
      [],
      understood,
    );
  const found = entries
    .filter((entry) => moodOf(entry) === word)
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const { today } = corpus.calendar;
  return result(
    "list",
    `${lead}, but your journal says ${quote(word)} for ${listed(
      found.map(
        (entry) => `${quote(titleOf(entry.item), 80)} on ${longDay(entry.date?.day ?? "", today)}`,
      ),
      5,
    )}.`,
    found,
    understood,
  );
};
