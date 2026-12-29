// AUTHORED-BY Claude Opus 5.6
/** An event whose day the calendar has wrong, because somebody has since written that it moved. */
import { addDays, daysBetween, isDay, MONTHS, onDay, WEEKDAYS, weekday } from "../calendar.js";
import { type Corpus, type Entry, isDraft, type Span } from "../corpus.js";
import type { PodAnswer } from "../items.js";
import { clean, isOver, quote, titleOf, whenOf } from "../phrases.js";
import { fold, isStop, stem, stemmed, stems, words } from "../words.js";
import { ended, linesOf } from "./passage.js";
import { CANCELLED } from "./shifts.js";
import { isWary } from "./wary.js";

/** How old a message can be when neither its day nor the event says which was first. */
const RECENT = 60;
const ASKS_WHEN =
  /\b(?:when|what (?:time|day|date)|which (?:day|date)|how (?:long|soon|many (?:days|weeks|hours))|next|has|what(?:'s| is| do i have| have i got)|is|are|am|do i have|have i got)\b/u;

/** "Where is it?" and "Who is coming?" have their own answer, whatever the day is. */
const ASKS_ELSE = /^(?:and )?(?:where|who|whose|how much|why|how do)\b/u;

const THINGS = "(?:appointment|booking|slot|visit|session|reservation|date|time|day|it|this)";
const DONE =
  "(?:moved|rescheduled|rearranged|re-arranged|postponed|cancell?ed|called off|pushed back|put back|brought forward|changed)";
const DO =
  "(?:move|reschedule|rearrange|re-arrange|postpone|cancel|call off|push back|put back|bring forward|change)";
const CHANGES = new RegExp(
  [
    // "We've had to move your check-up", "I've moved our lunch".
    `\\b(?:(?:we|i|they)(?:'ve| have|'re| are|'m| am)? |^(?:sorry,? )?)(?:now |just |unfortunately |sadly )?(?:had to|have to|having to|need to|been forced to) ${DO}\\b`,
    `\\b(?:we|i|they)(?:'ve| have) (?:now |just |unfortunately |sadly )?${DONE}\\b`,
    // "Your check-up has been moved", "Lunch is cancelled".
    `(?:\\b(?:has|have|is|was)|'s) (?:now |unfortunately |sadly |also )?(?:been |had to be |being )?(?:now )?${DONE}\\b`,
    // "Your new slot is", "New time: 3pm".
    "\\b(?:new|revised) (?:appointment |booking )?(?:appointment|booking|slot|time|date|day)(?: (?:is|will be)\\b|:)",
    "\\b(?:is|will) now (?:be )?(?:on|at)\\b",
  ].join("|"),
  "u",
);
/** A whole title such as "Cancelled: dentist check-up" or "Your appointment is rescheduled". */
const TITLED =
  /^(?:(?:re|fwd?): ?)?(?:cancell?ed|rescheduled|postponed) ?[:–-]|^(?:your |the )?[^,;?]{2,60} (?:cancell?ed|rescheduled|postponed)$/u;
const ENDS_IT = /\b(?:cancel|cancell?ed|called off|call off)\b/u;
/** What makes a sentence a condition or a rumour, and not news, before or after the change. */
const UNSURE =
  /\b(?:if|unless|whether|might|wonder(?:ing)?|perhaps|maybe|once|whenever|heard|think|hope|hoping)\b/u;
/** "Is cancelled if it snows" and "has been moved, I think" are no news either. */
const HINGES =
  /\b(?:unless|only if|or so|supposedly|apparently)\b|\bif\b(?! (?:that|this|it) (?:does not|doesn't|isn't|is not|suits|works)\b)|\b(?:i|we) (?:think|heard|hear|believe|guess|hope|suppose)\b/u;
/** "We could do 20 January" offers a day and says of none that it is the new one. */
const OFFERS =
  /\b(?:can|could|would|should|shall|may (?!\d)|want|like to|if|whether|perhaps|maybe)\b/u;
/** "The one that was cancelled" is some other one, and "may have been cancelled" is a guess. */
const WHICH_WAS = /\b(?:that|which|who|any|may|could|would|should|must) ?$/u;
const AFTER_ALL =
  /\b(?:back on|going ahead|goes ahead|go ahead|as planned|as normal|as before|after all|ignore (?:my|our|the) (?:last|previous|earlier))\b/u;
const ADVERT = /\d ?% off\b|\b(?:sale|discount|voucher|special offer|offers|prize)\b/u;
/** Title words that many events have, so sharing one shows nothing. */
const PLAIN = stemmed(
  "appointment meeting call lunch dinner breakfast coffee drinks visit session catch up booking class lesson party event review check time day date slot trip",
);

interface Told {
  /** ISO days that a sentence can mean: "Thursday" can be this one or the next. */
  readonly days: readonly string[];
  readonly at: number;
  readonly end: number;
}
const MONTH = MONTHS.map((month) => `${month.slice(0, 3)}(?:${month.slice(3) || "y"})?`).join("|");
const DATES = new RegExp(
  [
    "\\b(?<iso>\\d{4}-\\d{2}-\\d{2})\\b",
    `\\b(?<day>\\d{1,2})(?:st|nd|rd|th)?(?: of)? (?<month>${MONTH}|sept)\\b(?:,? (?<year>20\\d\\d)\\b)?`,
    `\\b(?<month2>${MONTH}|sept) (?<day2>\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d)(?:,? (?<year2>20\\d\\d)\\b)?`,
    "\\b(?<day3>\\d{1,2})/(?<month3>\\d{1,2})(?:/(?<year3>(?:20)?\\d\\d))?\\b",
    "\\bthe (?<day4>\\d{1,2})(?:st|nd|rd|th)\\b",
    `\\b(?<week>${WEEKDAYS.join("|")}|mon|tues?|wed|thur?s?|fri|sat|sun)\\b`,
    "\\b(?<near>today|tonight|tomorrow)\\b",
  ].join("|"),
  "gu",
);
const TIMES =
  /(?<![£$€\d.:/])\b(?<hour>\d{1,2})(?:[:.](?<minute>[0-5]\d))? ?(?<half>[ap])\.?m\b|(?<![£$€\d.:/])\b(?<hour2>\d{1,2})[:.](?<minute2>[0-5]\d)\b(?![./]?\d)|\b(?<noon>noon|midday)\b/gu;

const two = (value: number) => String(value).padStart(2, "0");
/** The day of this month nearest to when it was written, looking ahead. */
function dayOf(sent: string, date: string, month: number, year?: string): string[] {
  const own = Number(sent.slice(0, 4));
  const years = year ? [Number(year.length === 2 ? `20${year}` : year)] : [own - 1, own, own + 1];
  const days = years.map((one) => `${one}-${two(month)}-${two(Number(date))}`).filter(isDay);
  if (year) return days;
  const ahead = days.find((day) => daysBetween(sent, day) >= -30);
  return ahead ? [ahead] : [];
}
/** The days in a sentence, as somebody meant them who wrote it on `sent`. */
function daysIn(text: string, sent: string): Told[] {
  const found: Told[] = [];
  for (const match of text.matchAll(DATES)) {
    const got = match.groups ?? {};
    const at = match.index;
    const end = at + match[0].length;
    let days: string[] = [];
    const date = got.day ?? got.day2 ?? got.day3;
    const name = got.month ?? got.month2;
    if (got.iso) days = [got.iso];
    else if (date)
      days = dayOf(
        sent,
        date,
        name ? MONTHS.findIndex((one) => one.startsWith(name.slice(0, 3))) + 1 : Number(got.month3),
        got.year ?? got.year2 ?? got.year3,
      );
    else if (got.day4) {
      const month = Number(sent.slice(5, 7));
      days = [month, (month % 12) + 1]
        .flatMap((one) => dayOf(sent, got.day4 as string, one))
        .filter((day) => day >= sent)
        .slice(0, 1);
    } else if (got.near) days = [addDays(sent, got.near === "tomorrow" ? 1 : 0)];
    else if (got.week) {
      const wanted = WEEKDAYS.findIndex((one) => one.startsWith((got.week as string).slice(0, 3)));
      const away = (wanted - weekday(sent) + 7) % 7;
      days = [addDays(sent, away), addDays(sent, away + 7)];
    }
    if (!days.length) continue;
    // "Wednesday 20 January" is one day.
    const before = found.at(-1);
    if (
      before &&
      !got.week &&
      before.days.length > 1 &&
      /^,? (?:the )?$/u.test(text.slice(before.end, at))
    )
      found.pop();
    found.push({ days, at, end });
  }
  return found;
}
/** The local "HH:MM" of each time: "9.10am", "14:30", "noon". */
const timesIn = (text: string): { time: string; at: number }[] =>
  [...text.matchAll(TIMES)].flatMap((match) => {
    const got = match.groups ?? {};
    if (got.noon) return [{ time: "12:00", at: match.index }];
    const hour = Number(got.hour ?? got.hour2);
    const on = got.half ? (hour % 12) + (got.half === "p" ? 12 : 0) : hour;
    return on < 24
      ? [{ time: `${two(on)}:${got.minute ?? got.minute2 ?? "00"}`, at: match.index }]
      : [];
  });

const plain = (text: string) => fold(text).replace(/’/gu, "'").replace(/\s+/gu, " ").trim();
/** The line above an earlier message that an email programme has put under the answer to it. */
const EARLIER = /^(?:on .{3,120}\bwrote:$|-{2,} ?(?:original|forwarded) message|_{10,}$)/iu;
/** "Your check-up is not cancelled" takes back what the title of the same email still says. */
const DENIED =
  /\b(?:not|never|isn't|hasn't|wasn't) (?:now |actually |been |being )*(?:cancell?ed|called off|moved|postponed|rescheduled)\b/u;
/** The sentences of a message, without what it quotes of an earlier one. */
const sentencesOf = (entry: Entry): string[] => {
  const lines = linesOf(entry);
  const quoted = lines.findIndex((line) => EARLIER.test(line));
  return lines
    .slice(0, quoted < 0 ? undefined : quoted)
    .filter((line) => !line.startsWith(">"))
    .flatMap((line) =>
      line
        .split(/(?<=[.!?…])(?<!\b(?:Dr|Mr|Mrs|Ms|St|No)\.) /u)
        .map((sentence) => sentence.slice(0, 600)),
    );
};

/** The words that say which event this is, and those that any event could have. */
function namesOf({ item }: Entry) {
  const all = [
    ...new Set(
      words(fold(item.title))
        .filter((word) => !isStop(word))
        .map(stem),
    ),
  ];
  return { all, own: all.filter((term) => !PLAIN.has(term)) };
}
/** "Dentist" and "Dental" are the same place. */
const alike = (one: string, other: string) =>
  one === other ||
  (one.length > 5 &&
    other.length > 5 &&
    one.slice(0, 4) === other.slice(0, 4) &&
    /^dent/u.test(one));

/** Somebody who has to do with this event: at its place, invited to it or named in its title. */
function isFromIt(message: Entry, { item }: Entry, corpus: Corpus): boolean {
  const from = message.item.from ?? "";
  const sender = corpus.person(from);
  if (sender && item.people?.some((name) => corpus.person(name)?.name === sender.name)) return true;
  const own = stems(clean(from, 80).replace(/<.*$/u, "")).filter(
    (term) => !isStop(term) && !PLAIN.has(term),
  );
  const place = new Set(stems(`${item.title} ${item.location ?? ""}`));
  const shared = own.filter((term) => place.has(term));
  return shared.length > 0 && shared.length * 2 > own.length;
}
function isAbout(message: Entry, event: Entry, corpus: Corpus): boolean {
  const { all, own } = namesOf(event);
  const { title, text = "", from = "" } = message.item;
  const said = stems(`${title}. ${text.slice(0, 20_000)}. ${from}`);
  const has = (term: string) => said.some((word) => alike(word, term));
  if (all.length && own.length && all.every(has)) return true;
  if (!isFromIt(message, event, corpus)) return false;
  // The right people can write about something else too.
  return all.some(has) || said.some((word) => ["appointment", "booking", "slot"].includes(word));
}

interface News {
  readonly said: string;
  readonly isOff: boolean;
  readonly old: readonly Told[];
  readonly now: readonly Told[];
  readonly times: readonly string[];
}
/** "I've moved my check-up", of the one who writes, or "Ella's check-up has been moved". */
function isTheirs(sentences: readonly string[], event: Entry, message: Entry): boolean {
  const { all } = namesOf(event);
  const known = new Set([...all, ...stems(message.item.from ?? "")]);
  return sentences.some((sentence) => {
    const said = sentence.split(/[^\p{L}\p{N}']+/u);
    return said.some((word, at) => {
      const owner = /^(\p{L}{3,})'s$/u.exec(word)?.[1];
      const isOther =
        /^(?:my|his|her|their)$/u.test(word) ||
        (!!owner &&
          !isStop(owner) &&
          !/^(?:today|here|there|what|who|let)$/u.test(owner) &&
          !known.has(stem(owner)));
      return (
        isOther &&
        said
          .slice(at + 1, at + 4)
          .some((next) => all.includes(stem(next)) || /^(?:appointment|booking|slot)$/u.test(next))
      );
    });
  });
}
/** What a message says of a change to this event, if it says so outright. */
function newsIn(message: Entry, event: Entry, isFrom: boolean): News | "on" | undefined {
  const typed = [clean(message.item.title, 200), ...sentencesOf(message)];
  const sentences = typed.map(plain);
  const { all } = namesOf(event);
  const named = (text: string) =>
    stems(text).some((word) => all.some((term) => alike(word, term))) ||
    new RegExp(`\\b${THINGS}\\b`, "u").test(text);
  if (isTheirs(sentences, event, message)) return undefined;
  const sent = message.date?.day as string;
  const changes = sentences.flatMap((text, index) => {
    if (text.endsWith("?") || ADVERT.test(text) || !named(text)) return [];
    // "The dentist strike has been called off" is no news of a visit to the dentist.
    const own = new Set(stems(`${text} ${message.item.from ?? ""}`));
    if (
      !/\b(?:your|our|we|i|it|new)\b/u.test(text) &&
      !all.every((term) => own.has(term)) &&
      !(index > 0 && isFrom)
    )
      return [];
    if (index === 0 && message.item.kind === "email" && TITLED.test(text) && !UNSURE.test(text))
      return [{ index, at: 0 }];
    // A chat has the name of the chat as its title.
    if (index === 0 && message.item.kind === "chat" && sentences.length > 1) return [];
    const found = CHANGES.exec(text);
    if (!found) return [];
    const before = text.slice(0, found.index);
    if (
      UNSURE.test(before) ||
      HINGES.test(text.slice(found.index)) ||
      (WHICH_WAS.test(before) && !/^(?:we|i|they)\b/u.test(found[0]))
    )
      return [];
    // "Our phone number has changed" and "I've changed the menu" are about no time.
    if (
      /\bchanged?\b/u.test(found[0]) &&
      !/\b(?:date|time|day|slot)\b/u.test(text) &&
      !daysIn(text, sent).length &&
      !timesIn(text).length
    )
      return [];
    return [{ index, at: found.index }];
  });
  if (sentences.some((text) => AFTER_ALL.test(text) && !/\bnot\b|n't\b|\?$/u.test(text)))
    return "on";
  const denied = sentences.some((text, index) => index > 0 && DENIED.test(text) && named(text));
  // The body says more than the title does.
  const first = changes.find(({ index }) => index > 0) ?? (denied ? undefined : changes[0]);
  if (!first) return denied ? "on" : undefined;
  const old: Told[] = [];
  const now: Told[] = [];
  const times: string[] = [];
  let last = first.index;
  sentences.forEach((text, index) => {
    const change = changes.find((one) => one.index === index);
    const days = daysIn(text, sent);
    const isOnlyOff = ENDS_IT.test(text) && !/\bnew\b|\bnow\b|\bto\b.*\bto\b|\bmoved\b/u.test(text);
    const isBefore = (at: number, end: number) =>
      (!!change && index > 0 && at < change.at) ||
      /\b(?:from|instead of|rather than|not|originally|was)(?: on| at)?(?: the| \w+day)?(?: at)? $/u.test(
        text.slice(0, at),
      ) ||
      (days.some((one) => one.at > end) &&
        /^(?:,? (?:at )?[\d:.apm]+)? to /u.test(text.slice(end)));
    if (index < first.index) {
      // "You have a check-up on 4 March" says which one the rest is about.
      if (named(text)) old.push(...days);
      return;
    }
    const isNew = change || /\b(?:new|now|instead|moved)\b/u.test(text) || now.length === 0;
    for (const one of days)
      if ((isOnlyOff && change) || isBefore(one.at, one.end)) old.push(one);
      else if (isNew && index <= first.index + 3 && !text.endsWith("?") && !OFFERS.test(text)) {
        now.push(one);
        last = Math.max(last, index);
      }
    if ((change && !isOnlyOff) || (isNew && index === last))
      times.push(...timesIn(text).flatMap(({ time, at }) => (isBefore(at, at + 5) ? [] : [time])));
  });
  const shown = typed.slice(first.index, last + 1).join(" ");
  const gap = `${typed[first.index]} … ${typed[last]}`;
  return {
    said: shown.length > 300 && last > first.index + 1 ? gap : shown,
    isOff: changes.some(({ index }) => ENDS_IT.test(sentences[index] ?? "")),
    old,
    now,
    times,
  };
}

const means = (told: readonly Told[], day: string) => told.some(({ days }) => days.includes(day));

/** The newest message that says that this event is not when the calendar has it. */
function changeOf(event: Entry, span: Span, corpus: Corpus) {
  const { now, today } = corpus.calendar;
  const { day, time } = span.start;
  const isAhead = (one: Entry) =>
    ["event", "booking", "trip"].includes(one.item.kind) &&
    !CANCELLED.test(one.item.title) &&
    one.spans.some((other) => !isOver(other, corpus));
  const messages = corpus.entries
    .filter(
      (entry) =>
        (entry.item.kind === "email" || entry.item.kind === "chat") &&
        !!entry.item.from &&
        !!entry.date &&
        entry.date.at <= now.at &&
        !isDraft(entry) &&
        !corpus.isOwner(entry.item.from) &&
        (event.date
          ? entry.date.at > event.date.at
          : daysBetween(entry.date.day, today) <= RECENT) &&
        isAbout(entry, event, corpus) &&
        !isWary(entry.item, corpus),
    )
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  for (const message of messages) {
    const news = newsIn(message, event, isFromIt(message, event, corpus));
    if (news === "on") return undefined;
    if (!news) continue;
    const isNamed = means(news.old, day);
    // It is about the one of another day.
    if (news.old.length && !isNamed) continue;
    // One lesson that is off says nothing about the others.
    if (event.spans.length > 1 && !isNamed) continue;
    const others = corpus.entries.filter(
      (one) => one !== event && isAhead(one) && isAbout(message, one, corpus),
    );
    if (others.some((one) => one.spans.some(({ start }) => means(news.now, start.day))))
      return undefined;
    if (others.length && !isNamed) continue;
    if (news.now.length) {
      if (news.now.every(({ days }) => days.every((one) => one < today))) continue;
      // The calendar has been changed already.
      if (means(news.now, day) && (!time || !news.times.length || news.times.includes(time)))
        return undefined;
    } else if (news.times.length) {
      if (time && news.times.includes(time)) return undefined;
    } else {
      // It names no other time, so an event that was changed since may have the right one.
      const changed = corpus.calendar.read(event.item.modified);
      if (!news.isOff && changed && changed.at > (message.date?.at ?? 0)) return undefined;
    }
    return { message, said: news.said };
  }
  return undefined;
}

/**
 * An answer that rests on one event to come, with what somebody has since written about it: "We've
 * had to move your check-up" makes the day in the calendar wrong. It is quoted and not worked out.
 */
export function superseded(question: string, answer: PodAnswer, corpus: Corpus): PodAnswer {
  // "Is it still on?" is what this answers, so nothing of that question is left over.
  const { unchecked, ...checked } = answer;
  if (unchecked?.some((word) => plain(word) !== "still")) return answer;
  if (!answer.sources.length || answer.kind === "total") return answer;
  const asked = plain(answer.asked ?? question);
  if (!ASKS_WHEN.test(asked) || ASKS_ELSE.test(asked)) return answer;
  const [item, ...more] = answer.sources.filter(({ kind }) =>
    ["event", "booking", "trip"].includes(kind),
  );
  if (item?.kind !== "event" || more.length || CANCELLED.test(item.title)) return answer;
  const event = corpus.entryOf(item);
  const at = corpus.calendar.read(answer.times?.[item.url]?.start)?.at;
  const span =
    event?.spans.find(({ start }) => start.at === at) ??
    event?.spans.find((one) => !isOver(one, corpus));
  if (!event || !span || isOver(span, corpus)) return answer;
  const change = changeOf(event, span, corpus);
  if (!change || answer.sources.includes(change.message.item)) return answer;
  const { message, said } = change;
  const { today } = corpus.calendar;
  const wrote = `${clean(message.item.from ?? "", 80)} wrote ${onDay(message.date?.day ?? today, today)}: ${quote(said, 320)}`;
  const alone = answer.sources.length === 1;
  return {
    ...checked,
    kind: "excerpt",
    text: ended(
      alone
        ? `Your calendar says ${quote(titleOf(item), 80)} is ${whenOf(span, corpus)}, but ${wrote}`
        : `${answer.text} But ${wrote}`,
    ),
    sources: [...answer.sources, message.item],
  };
}
