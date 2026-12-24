// AUTHORED-BY Claude Opus 5.6
/** Times and changes that somebody wrote about, where the calendar has only something of like name. */
import { onDay } from "../calendar.js";
import { type Entry, fact, isDraft, passages } from "../corpus.js";
import { clean, isOver, quote, result, titleOf, whenOf } from "../phrases.js";
import { normalise, stems } from "../words.js";
import { type Answerer, asks, during, having, occurrence, overlaps } from "./common.js";
import { ended } from "./passage.js";
import { CANCELLED } from "./shifts.js";
import { isWary } from "./wary.js";

const TIMED =
  /\b\d{1,2}[:.]\d\d\b|\b\d{1,2} ?(?:am|pm|o['’]clock)\b|\b(?:noon|midnight|half past)\b|\b\d{1,3} (?:minutes|mins|hours?)\b|\b\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/iu;
/** What is asked of a thing, and the words in which a notice says it. */
const SAID = [
  ["finish|end|break up|be over|over", /\b(?:finish\w*|ends?|ending|breaks? up|until)\b/iu],
  ["close|shut", /\b(?:clos(?:es?|ed|ing)|shuts?|open\b.*\b(?:to|until|till)|[-–])\b/iu],
  ["open", /\bopen(?:s|ing)?\b/iu],
  ["start|begin", /\b(?:starts?|begins?|starting|beginning|from)\b/iu],
  ["back", /\b(?:back|returns?|reopens?|restarts?|starts?)\b/iu],
] as const;
const ASKED = new RegExp(
  `^(?:what time|when|what day) (?:do|does|did|is|are|will) (?:the |my |our )?(.{2,40}?) (${SAID.map(([words]) => words).join("|")})(?:e?s)?$`,
  "u",
);
const BACK =
  /^when (?:do|does|are|is|will) .{1,30}? (?:(?:have to |need to )?(?:go(?:es|ing)?|be) )?back (?:to|at|in) (school|nursery|college|uni|university|work)$|^when does (school|nursery|college|uni|university) (?:start|open) again$/u;

const BACK_WITH =
  /^when (?:do|does|must|should|are|is) .{2,30}? (?:(?:need|have|supposed|due) to )?(?:be )?back (?:with|to|at) (.{2,30})$/u;
/** "When do the kids need to be back with Claire?" is what Claire wrote. */
export const backWith: Answerer = (context) => {
  const { corpus, reading } = context;
  const [mention, another] = reading.mentions;
  if (
    !mention ||
    another ||
    reading.period ||
    !/\b(?:need|have|supposed|due|must|should)\b/u.test(reading.full)
  )
    return undefined;
  if (!asks(context, BACK_WITH)) return undefined;
  const names = mention.people.map(({ name }) => name);
  const [best] = corpus.entries
    .filter(
      ({ item }) =>
        (item.kind === "email" || item.kind === "chat") &&
        !!item.from &&
        names.includes(corpus.person(item.from)?.name ?? ""),
    )
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0))
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "").find(
        (one) => /\b(?:back|return\w*)\b/iu.test(one) && TIMED.test(one),
      );
      return line ? [{ entry, line }] : [];
    });
  if (!best) return undefined;
  const { entry, line } = best;
  return result(
    "excerpt",
    ended(
      `${clean(entry.item.from ?? "", 80)} wrote${entry.date ? ` ${onDay(entry.date.day, corpus.calendar.today)}` : ""}: ${quote(line, 280)}`,
    ),
    [entry],
    `What ${clean(names[0] ?? "", 60)} wrote about being back`,
  );
};

/** "When does school finish?" is in the letter about the end of term, not in "School disco". */
export const saidWhen: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.mentions.length || reading.period) return undefined;
  const text = reading.text.trim().replace(/[\s?.!,]+$/u, "");
  const back = BACK.exec(text);
  const match = back ?? ASKED.exec(text);
  if (!match) return undefined;
  const said = (match[1] ?? match[2] ?? "").replace(/-/gu, " ");
  const verb = back ? "back" : (match[2] ?? "");
  const says = SAID.find(([all]) => all.split("|").includes(verb))?.[1];
  const terms = corpus.stemsOf(said);
  if (!says || !terms.length) return undefined;
  const named = having(corpus, terms).some(
    ({ entry: { item, title } }) =>
      ["event", "booking", "trip", "place"].includes(item.kind) &&
      terms.every((term) => title.has(term)) &&
      // "School disco" is no school, and "Blood pressure check" is no check in.
      (terms.length > 1 || normalise(item.title).replace(/-/gu, " ").endsWith(said)),
  );
  if (named && !back) return undefined;
  const [best] = corpus.entries
    .filter(
      (entry) =>
        ["email", "chat", "note", "document", "contact"].includes(entry.item.kind) &&
        !corpus.isOwner(entry.item.from) &&
        !isDraft(entry) &&
        !isWary(entry.item, corpus),
    )
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "")
        .flatMap((one) => one.split(/(?<=[.!?])\s+(?=\p{Lu})/u))
        .filter((one) => says.test(one) && TIMED.test(one))
        .map((one) => {
          const own = new Set(stems(one));
          return { one, score: terms.filter((term) => own.has(term)).length };
        })
        .sort((a, b) => b.score - a.score)[0];
      const about = (term: string) =>
        entry.title.has(term) || entry.side.has(term) || entry.body.has(term);
      return line && terms.every(about) && (line.score || back || entry.item.kind === "contact")
        ? [{ entry, ...line }]
        : [];
    })
    .sort((a, b) => b.score - a.score || (b.entry.date?.at ?? 0) - (a.entry.date?.at ?? 0));
  if (!best) return undefined;
  context.claims.all();
  const { entry, one } = best;
  const { item } = entry;
  const day = entry.date ? ` ${onDay(entry.date.day, corpus.calendar.today)}` : "";
  const lead =
    item.kind === "email" || item.kind === "chat"
      ? `${clean(item.from ?? "Someone", 80)} wrote in ${quote(titleOf(item), 100)}${day}:`
      : `${quote(titleOf(item), 100)} says:`;
  return result(
    "excerpt",
    ended(`${lead} ${quote(one, 280)}`),
    [entry],
    `What is written about when ${quote(said, 40)} ${back ? "is back" : `${verb}s`}`,
  );
};

const HAS =
  /^who (?:has|have|has got|is having|gets) (?:the |my |our )?(.{2,30})$|^(?:do|have|am|will) i (?:have|got|having|get) (?:the |my )?(kids|children|boys|girls)$/u;
const GET_BACK = /^when do (?:i|we) (?:get|have) (?:the |my |our )?(.{2,30}?) back$/u;
/** "Kids at Claire's" says who has them, and until when. */
const WITH =
  /^(?:the )?(.{2,30}?) (?:at|with) (?:my |their )?(\p{L}[\p{L}'’ -]{1,40}?)(?:['’]s?)?$/iu;
export const whoHas: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period } = reading;
  const text = reading.text.trim().replace(/[\s?.!,]+$/u, "");
  const back = GET_BACK.test(text);
  const pattern = back ? GET_BACK : HAS;
  const [, one, two] = pattern.exec(text) ?? [];
  const terms = stems(one ?? two ?? "");
  if (!terms.length || (!back && !period)) return undefined;
  const found = corpus.entries
    .flatMap((entry) => {
      const [, whom = "", where = ""] = WITH.exec(entry.item.title) ?? [];
      const own = stems(whom);
      if (
        entry.item.kind !== "event" ||
        own.length !== terms.length ||
        !terms.every((term) => own.includes(term)) ||
        !corpus.person(where)
      )
        return [];
      return entry.spans
        .filter((span) => (period ? overlaps(span, period) : !isOver(span, corpus)))
        .map((span) => ({ entry, span }));
    })
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const [first] = found;
  if (!first || !asks(context, pattern)) return undefined;
  const title = quote(titleOf(first.entry.item), 80);
  const { today } = corpus.calendar;
  return result(
    "fact",
    back
      ? `${title} ends ${onDay(first.span.lastDay, today)}.`
      : `${title} is ${whenOf(first.span, corpus)}. Your calendar doesn't say who has them on the other days.`,
    found.slice(0, 3).map(({ entry }) => entry),
    `Who ${quote(one ?? two ?? "", 30)} are with${during(period)}`,
    [first],
  );
};

const IS_OFF =
  /^(?:is|was|are|were|has|have) (?:the |my |our )?(?!(?:anything|something|any)\b)(.{2,40}?) (?:been )?(?:cancell?ed|called off|postponed|moved|rescheduled)$/u;
const OFF_WORDS = /\b(?:cancel\w*|called off|postpon\w*|moved|reschedul\w*)\b/iu;
/** "Is book club cancelled?", from its title, its text, or what somebody wrote. */
export const isOff: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period } = reading;
  const [, said = ""] = IS_OFF.exec(reading.text.trim().replace(/[\s?.!,]+$/u, "")) ?? [];
  const terms = corpus.stemsOf(said);
  if (!terms.length) return undefined;
  const past = /^(?:was|were)\b/u.test(reading.text.trim());
  const marked = (entry: Entry) =>
    CANCELLED.test(entry.item.title) || OFF_WORDS.test(fact(entry.item, "status")?.value ?? "");
  const events = having(corpus, terms, ["event", "booking", "trip"])
    .map(({ entry }) => entry)
    .filter(({ title }) => terms.every((term) => title.has(term)))
    .flatMap((entry) => {
      const span = occurrence(entry, corpus, past, period);
      return span ? [{ entry, span }] : [];
    })
    .filter(({ span }) => !!period || past === isOver(span, corpus) || past)
    .sort((a, b) => (a.span.start.at - b.span.start.at) * (past ? -1 : 1));
  const event =
    events.find(({ entry }) => marked(entry)) ??
    events.find(({ entry }) => OFF_WORDS.test(entry.item.text ?? "")) ??
    events[0];
  if (!event) return undefined;
  const written = corpus.entries
    .filter(({ item }) => ["email", "chat", "note"].includes(item.kind) && !isWary(item, corpus))
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "").find((one) => OFF_WORDS.test(one));
      const own = new Set(stems(`${entry.item.title} ${line ?? ""}`));
      return line && terms.every((term) => own.has(term)) ? [{ entry, line }] : [];
    })
    .sort((a, b) => (b.entry.date?.at ?? 0) - (a.entry.date?.at ?? 0))[0];
  context.claims.all();
  const { entry, span } = event;
  const title = quote(titleOf(entry.item), 80);
  const when = whenOf(span, corpus);
  const understood = `Whether ${quote(said, 40)} is off`;
  if (marked(entry))
    return result(
      "fact",
      `${title}, ${when}, is marked as ${/postpon/iu.test(entry.item.title) ? "postponed" : "cancelled"} in your calendar.`,
      [entry],
      understood,
      [event],
    );
  const note = passages(entry.item.text ?? "").find((one) => OFF_WORDS.test(one));
  if (note)
    return result(
      "excerpt",
      ended(`${title}, ${when}, says: ${quote(note, 200)}`),
      [entry],
      understood,
      [event],
    );
  return result(
    written ? "excerpt" : "fact",
    written
      ? ended(
          `${title} is still in your calendar, ${when}. But ${written.entry.item.kind === "note" ? `${quote(titleOf(written.entry.item), 80)} says` : `${clean(written.entry.item.from ?? "somebody", 80)} wrote`}${written.entry.date ? ` ${onDay(written.entry.date.day, corpus.calendar.today)}` : ""}: ${quote(written.line, 200)}`,
        )
      : `Nothing in your pod says so. ${title} is in your calendar, ${when}.`,
    written ? [entry, written.entry] : [entry],
    understood,
    [event],
  );
};
