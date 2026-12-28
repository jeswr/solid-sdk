// AUTHORED-BY Claude Opus 5.6
/** Times and changes that somebody wrote about, where the calendar has only something of like name. */
import { addDays, onDay } from "../calendar.js";
import { type Entry, fact, isDraft, passages } from "../corpus.js";
import { clean, isOver, quote, result, titleOf, whenOf } from "../phrases.js";
import { normalise, stems } from "../words.js";
import { type Answerer, asks, during, having, overlaps } from "./common.js";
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
/** "School finishes", but not "The school play starts". */
const isOf = (said: string, says: RegExp, line: string): boolean => {
  const last = said.split(" ").at(-1) ?? "";
  const at = line.toLowerCase().replace(/-/gu, " ").indexOf(`${last} `);
  if (at < 0) return false;
  const after = line
    .slice(at + last.length)
    .replace(/^ (?:of [\d.,%£$€]+ )?(?:(?:is|will|now|usually|always|also|hours|times|be) )*/u, "");
  return says.exec(after)?.index === 0 || after.search(says) === 1;
};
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
        (one) =>
          /\bback (?:with|by|at|to|home|on|before)\b|\b(?:bring|have|drop|return)\b.{0,30}\bback\b/iu.test(
            one,
          ) && TIMED.test(one),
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
  // "School" is also in the name of "Mill Lane School", who wrote.
  const isPerson = reading.mentions.some(
    ({ stems: [term = "", ...more], people }) =>
      more.length || people.some(({ name }) => stems(name).length < 2 || stems(name)[0] === term),
  );
  if (isPerson || reading.period) return undefined;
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
      (terms.length > 1 ||
        normalise(item.title)
          .replace(/-(?=\p{L})/gu, " ")
          .split(/\s*[:(,–|-]\s*|\s(?:with|at|for|in|and)\s/u)
          .some((part) => part.trim().endsWith(said))),
  );
  if (named && !back) return undefined;
  const [best] = corpus.entries
    .filter(
      (entry) =>
        ["email", "chat", "note", "document", "contact"].includes(entry.item.kind) &&
        !corpus.isOwner(entry.item.from) &&
        !isDraft(entry) &&
        !isWary(entry.item, corpus) &&
        // Last year's letter is about last year.
        (!entry.date ||
          !["email", "chat"].includes(entry.item.kind) ||
          entry.date.day >= addDays(corpus.calendar.today, -120)),
    )
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "")
        .flatMap((one) => one.split(/(?<=[.!?])\s+(?=\p{Lu})/u))
        .filter(
          (one) =>
            says.test(one) &&
            TIMED.test(one) &&
            !/\bnot\b|n['’]t\b/iu.test(one) &&
            (back || isOf(said, says, one)),
        )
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
    `What is written about when ${quote(said, 40)} ${back ? "is back" : `${verb.replace(/^be /u, "")}${/(?:sh|ch)$/u.test(verb) ? "es" : "s"}`}`,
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
        !(
          /^(?:kids|children|boys|girls|dogs?|cats?|car|van)$/iu.test(whom) || corpus.person(whom)
        ) ||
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
  /^(?:is|was|are|were|has|have) (?:the |my |our )?(?!(?:anything|something|any)\b)(.{2,40}?) (?:been )?(?:cancell?ed|called off|postponed|(moved|rescheduled))$/u;
/** "Is the match on?", which its own title can answer. */
const IS_ON =
  /^(?:is|are) (?:the |my |our )?(.{2,40}?) (?:still )?(?:on|going ahead|happening|taking place)$/u;
const OFF_WORDS =
  /\b(?:cancell?ed|called off|postponed|rescheduled)\b|\bmoved (?:to|from) (?:\d|next|the|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/iu;
const says = (one: string) =>
  OFF_WORDS.test(one) && !/\b(?:not|never|if|unless|once|when)\b|n['’]t\b/iu.test(one);
/** "Is book club cancelled?", from its title, its text, or what somebody wrote. */
export const isOff: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period } = reading;
  const text = reading.text.trim().replace(/[\s?.!,]+$/u, "");
  const on = IS_ON.exec(text);
  const [, said = "", moved] = on ?? IS_OFF.exec(text) ?? [];
  const terms = corpus.stemsOf(said);
  // "Has Josh moved?" is about where he lives.
  if (!terms.length || (moved && reading.mentions.length)) return undefined;
  const { today } = corpus.calendar;
  const marked = ({ item }: Entry) =>
    CANCELLED.test(item.title) || OFF_WORDS.test(fact(item, "status")?.value ?? "");
  const named = corpus.entries.filter(({ title }) => terms.every((term) => title.has(term)));
  // Something planned to cancel it is no event of that name, and doesn't say that it was done.
  const plan = named.find(({ item }) => /^cancel\b/iu.test(item.title));
  if (plan) {
    const [span] = plan.spans;
    if (plan.item.kind === "task" || !span) return undefined;
    context.claims.all();
    return result(
      "fact",
      `I can't tell. ${quote(titleOf(plan.item), 80)} is in your calendar, ${whenOf(span, corpus)}, but nothing in your pod says whether that was done.`,
      [plan],
      `Whether ${quote(said, 40)} is off`,
      [{ entry: plan, span }],
    );
  }
  const timed = named.filter(({ item }) => ["event", "booking", "trip"].includes(item.kind));
  // "Was the MOT moved?" can be about one that is still to come.
  const past =
    /^(?:was|were)\b/u.test(text) &&
    timed.some(({ spans }) => spans.some((span) => isOver(span, corpus)));
  const events = timed
    .flatMap((entry) =>
      entry.spans
        .filter((span) => (period ? overlaps(span, period) : past === isOver(span, corpus)))
        .map((span) => ({ entry, span })),
    )
    .sort((a, b) => (a.span.start.at - b.span.start.at) * (past ? -1 : 1));
  const [event] = events;
  if (!event) return undefined;
  const { entry, span } = event;
  if (moved && !normalise(entry.item.title).endsWith(said)) return undefined;
  if (on && !OFF_WORDS.test(entry.item.title)) return undefined;
  context.claims.all();
  const title = quote(titleOf(entry.item), 80);
  const when = whenOf(span, corpus);
  const understood = `Whether ${quote(said, 40)} is off`;
  const status = ({ item }: Entry) =>
    fact(item, "status")?.value.toLowerCase() ??
    (/postpon/iu.test(item.title) ? "postponed" : "cancelled");
  const off = events.find((one) => marked(one.entry));
  if (off && off !== event)
    return result(
      "fact",
      `${title}, ${when}, is not marked as cancelled in your calendar. ${quote(titleOf(off.entry.item), 80)}, ${whenOf(off.span, corpus)}, is.`,
      [entry, off.entry],
      understood,
      [event, off],
    );
  if (off) {
    const next = past ? undefined : events.find((one) => !marked(one.entry));
    return result(
      "fact",
      `${title}, ${when}, is marked as ${clean(status(entry), 30)} in your calendar.${next ? ` ${quote(titleOf(next.entry.item), 80)}, ${whenOf(next.span, corpus)}, is not.` : ""}`,
      [entry, ...(next ? [next.entry] : [])],
      understood,
      [event],
    );
  }
  // "Match cancelled due to frost" says so, and "Cancelled flight refund call" is about a flight.
  if (OFF_WORDS.test(entry.item.title.replace(/^\W*\p{L}+/u, "")))
    return result("fact", `Your calendar has ${title}, ${when}.`, [entry], understood, [event]);
  const lines = passages(entry.item.text ?? "");
  // "Cancelled unless the boiler is fixed" is for the reader to judge.
  const note = lines.find(says) ?? lines.find((one) => OFF_WORDS.test(one));
  if (note)
    return result(
      "excerpt",
      ended(`${title}, ${when}, says: ${quote(note, 200)}`),
      [entry],
      understood,
      [event],
    );
  // What was written long before it is about another one.
  const near = addDays(span.start.day < today ? span.start.day : today, -30);
  const name = [...entry.title].filter((term) => !/^\d/u.test(term));
  const [written] = corpus.entries
    .filter(
      ({ item, date }) =>
        ["email", "chat", "note"].includes(item.kind) &&
        !isWary(item, corpus) &&
        !!date &&
        date.day >= near &&
        date.day <= span.lastDay,
    )
    .flatMap((one) => {
      const line = passages(one.item.text ?? "").find(says);
      const own = new Set(stems(`${one.item.title} ${line ?? ""}`));
      return line && name.every((term) => own.has(term)) ? [{ entry: one, line }] : [];
    })
    .sort((a, b) => (b.entry.date?.at ?? 0) - (a.entry.date?.at ?? 0));
  if (!written)
    return result(
      "fact",
      `Nothing in your pod says so. ${title} is in your calendar, ${when}.`,
      [entry],
      understood,
      [event],
    );
  const { item } = written.entry;
  const who =
    item.kind === "note"
      ? `${quote(titleOf(item), 80)} says`
      : `${clean(item.from ?? "somebody", 80)} wrote`;
  return result(
    "excerpt",
    ended(
      `${title} is still in your calendar, ${when}. But ${who} ${onDay(written.entry.date?.day ?? today, today)}: ${quote(written.line, 200)}`,
    ),
    [entry, written.entry],
    understood,
    [event],
  );
};
